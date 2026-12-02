package com.jevon.personalos.sync

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.Query
import com.google.gson.JsonArray
import com.google.gson.JsonNull
import com.google.gson.JsonObject
import com.jevon.personalos.data.EntryEntity
import com.jevon.personalos.data.SubscriptionPaymentEntity
import java.util.UUID

internal enum class Expectation { CREATE, LIVE, COMPLETE }
internal data class Expected(val field: String?, val key: SyncKey, val state: Expectation)
internal data class SyncDraft(val key: SyncKey, val body: JsonObject, val expected: List<Expected>)

internal fun putDraft(record: SyncRecord, create: Boolean): SyncDraft {
    val expectation = when {
        !create -> Expectation.LIVE
        record.key.kind == SyncKind.COMPLETION -> Expectation.COMPLETE
        else -> Expectation.CREATE
    }
    return SyncDraft(record.key, JsonObject().apply {
        addProperty("action", "put")
        add("data", requireNotNull(record.data))
    }, listOf(Expected("expectedRevision", record.key, expectation)))
}

internal fun deleteDraft(record: SyncRecord) = SyncDraft(
    record.key, JsonObject().apply { addProperty("action", "delete") },
    listOf(Expected("expectedRevision", record.key, Expectation.LIVE)),
)

internal fun paymentDraft(
    action: String,
    payment: SubscriptionPaymentEntity,
    expense: EntryEntity? = null,
): SyncDraft {
    val record = SyncWire.encode(payment)
    val entry = SyncKey(SyncKind.ENTRY, payment.entryId)
    val subscription = SyncKey(SyncKind.SUBSCRIPTION, payment.subscriptionId)
    val expected = when (action) {
        "record" -> listOf(
            Expected(null, record.key, Expectation.CREATE),
            Expected(null, entry, Expectation.CREATE),
            Expected("expectedSubscriptionRevision", subscription, Expectation.LIVE),
        )
        "correct" -> listOf(
            Expected("expectedRevision", record.key, Expectation.LIVE),
            Expected("expectedEntryRevision", entry, Expectation.LIVE),
        )
        "undo" -> listOf(
            Expected("expectedRevision", record.key, Expectation.LIVE),
            Expected("expectedEntryRevision", entry, Expectation.LIVE),
            Expected("expectedSubscriptionRevision", subscription, Expectation.LIVE),
        )
        else -> error("Unsupported payment action")
    }
    return SyncDraft(record.key, JsonObject().apply {
        addProperty("action", action)
        if (action == "record") add("data", record.data)
        expense?.let { add("expense", SyncWire.encode(it).data) }
    }, expected)
}

@Dao
abstract class SyncCaptureDao {
    @Query("SELECT * FROM sync_binding WHERE slot = 1")
    internal abstract suspend fun binding(): SyncBinding?

    @Query("SELECT EXISTS(SELECT 1 FROM sync_binding WHERE slot = 1)")
    internal abstract suspend fun syncBound(): Boolean

    @Query("SELECT EXISTS(SELECT 1 FROM sync_initialization WHERE uploading = 0)")
    internal abstract suspend fun downloadingInitialData(): Boolean

    @Query("SELECT * FROM sync_revisions WHERE kind = :kind AND recordId = :id")
    internal abstract suspend fun serverRevision(kind: String, id: String): SyncRevision?

    @Query("SELECT * FROM sync_outbox_refs WHERE kind = :kind AND recordId = :id AND nextRevision IS NOT NULL ORDER BY sequence DESC LIMIT 1")
    internal abstract suspend fun projectedRevision(kind: String, id: String): SyncOutboxRef?

    @Insert internal abstract suspend fun insertGroup(group: SyncOutboxGroup): Long
    @Insert internal abstract suspend fun insertReferences(references: List<SyncOutboxRef>)

    internal suspend fun capturePut(value: Any, before: Any?, request: Any = value) {
        if (!syncBound()) return
        val current = SyncWire.encode(value)
        val old = before?.let(SyncWire::encode)
        if (current == old) return
        captureGroup(listOf(putDraft(SyncWire.encode(request), before == null)), listOf(current), listOfNotNull(old))
    }

    internal suspend fun captureDelete(value: Any?) {
        if (value == null || !syncBound()) return
        val prior = SyncWire.encode(value)
        captureGroup(listOf(deleteDraft(prior)), listOf(prior.copy(data = null)), listOf(prior))
    }

    /** Called inside the same Room transaction as the existing domain write. */
    internal suspend fun captureGroup(
        drafts: List<SyncDraft>,
        effects: List<SyncRecord>,
        reads: List<SyncRecord> = emptyList(),
    ) {
        if (drafts.isEmpty() || !syncBound()) return
        val references = buildSet {
            (effects + reads).forEach { addAll(it.references()) }
            drafts.forEach { draft ->
                add(draft.key)
                draft.expected.forEach { add(it.key) }
            }
        }
        val versions = mutableMapOf<SyncKey, Pair<Long, Boolean>>()
        val expectedKeys = (effects.map { it.key } + drafts.flatMap { it.expected.map(Expected::key) }).toSet()
        for (key in expectedKeys) {
            val projected = projectedRevision(key.kind.wire, key.id)
            val server = if (projected == null) serverRevision(key.kind.wire, key.id) else null
            if (projected?.nextRevision != null) versions[key] = projected.nextRevision to projected.deleted
            else if (server != null) versions[key] = server.revision to server.deleted
        }

        var conflict: String? = null
        val operations = JsonArray()
        for (draft in drafts) {
            val body = draft.body.deepCopy()
            body.addProperty("operationId", UUID.randomUUID().toString())
            body.addProperty("kind", draft.key.kind.wire)
            body.addProperty("id", draft.key.id)
            for (expected in draft.expected) {
                val version = versions[expected.key]
                val allowed = when (expected.state) {
                    Expectation.CREATE -> version == null
                    Expectation.LIVE -> version != null && !version.second
                    Expectation.COMPLETE -> version == null || version.second
                }
                if (!allowed) conflict = "missing_or_incompatible_baseline"
                expected.field?.let { field ->
                    if (version == null) body.add(field, JsonNull.INSTANCE)
                    else body.addProperty(field, version.first.toString())
                }
            }
            operations.add(body)
        }
        val body = JsonObject().apply { add("operations", operations) }.toString()
        if (drafts.size > SYNC_MAX_OPERATIONS || body.toByteArray(Charsets.UTF_8).size > SYNC_MAX_BODY) {
            conflict = "group_exceeds_server_limit"
        }
        try {
            (effects + reads).forEach { record ->
                SyncWire.validateKey(record.key)
                if (record.data != null) SyncWire.decode(record)
            }
        } catch (_: IllegalArgumentException) {
            conflict = "unsupported_local_record"
        }
        val sequence = insertGroup(SyncOutboxGroup(
            groupId = UUID.randomUUID().toString(),
            body = body,
            effects = SyncWire.records(effects).toString(),
            conflict = conflict,
        ))
        val byKey = effects.associateBy { it.key }
        val constraints = (effects + reads).filter { it.key in byKey }
            .flatMap { it.constraintKeys() }.toSet()
        insertReferences(references.map { key ->
            val effect = byKey[key]
            val previous = versions[key]?.first ?: 0
            SyncOutboxRef(
                sequence, key.kind.wire, key.id,
                if (effect != null && previous < Long.MAX_VALUE) previous + 1 else null,
                effect != null && effect.data == null,
                effect != null || key in constraints,
            )
        })
    }
}
