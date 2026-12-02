package com.jevon.personalos.sync

import com.google.gson.GsonBuilder
import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonNull
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.jevon.personalos.backup.BackupCodec
import com.jevon.personalos.backup.BackupData
import com.jevon.personalos.backup.checkedBackupText
import com.jevon.personalos.data.*
import java.nio.ByteBuffer
import java.util.Base64

internal enum class SyncKind(val wire: String) {
    ACCOUNT("accounts"), CATEGORY("categories"), ENTRY("entries"), BUDGET("budgets"),
    SUBSCRIPTION("subscriptions"), PAYMENT("subscriptionPayments"), EVENT("events"),
    REMINDER("reminders"), COMPLETION("reminderCompletions"), LIBRARY("libraryItems");

    companion object {
        fun parse(name: String) = entries.firstOrNull { it.wire == name }
            ?: throw IllegalArgumentException("Unknown sync record kind")
    }
}

internal data class SyncKey(val kind: SyncKind, val id: String)
internal data class SyncRecord(val key: SyncKey, val data: JsonObject?) {
    fun references(): Set<SyncKey> = buildSet {
        add(key)
        val payload = data ?: return@buildSet
        fun reference(field: String, kind: SyncKind) {
            payload.get(field)?.takeUnless { it.isJsonNull }?.let { add(SyncKey(kind, it.asString)) }
        }
        when (key.kind) {
            SyncKind.ENTRY -> {
                reference("fromAccountId", SyncKind.ACCOUNT)
                reference("toAccountId", SyncKind.ACCOUNT)
                reference("categoryId", SyncKind.CATEGORY)
            }
            SyncKind.BUDGET -> reference("categoryId", SyncKind.CATEGORY)
            SyncKind.SUBSCRIPTION -> {
                reference("accountId", SyncKind.ACCOUNT)
                reference("categoryId", SyncKind.CATEGORY)
            }
            SyncKind.PAYMENT -> {
                reference("subscriptionId", SyncKind.SUBSCRIPTION)
                reference("entryId", SyncKind.ENTRY)
            }
            SyncKind.COMPLETION -> reference("reminderId", SyncKind.REMINDER)
            else -> Unit
        }
        if (key.kind == SyncKind.LIBRARY && !payload.get("providerId").isJsonNull) {
            // The provider's uniqueness constraint relates distinct local IDs.
            add(SyncKey(SyncKind.LIBRARY, "provider:${payload.get("providerId").asString}"))
        }
        if (key.kind == SyncKind.BUDGET) {
            add(SyncKey(SyncKind.BUDGET, "scope:${payload.get("currencyCode").asString}:${payload.get("categoryId")}"))
        }
    }

    fun constraintKeys(): Set<SyncKey> = if (key.kind == SyncKind.LIBRARY || key.kind == SyncKind.BUDGET) {
        references().filterTo(mutableSetOf()) { it != key && it.kind == key.kind }
    } else emptySet()
}

internal data class SyncFootprint(val references: Set<SyncKey>, val writes: Set<SyncKey>) {
    fun overlaps(other: SyncFootprint) =
        writes.any { it in other.references } || other.writes.any { it in references }

    companion object {
        fun incoming(records: List<SyncRecord>) = SyncFootprint(
            records.flatMap { it.references() }.toSet(),
            records.flatMap { listOf(it.key) + it.constraintKeys() }.toSet(),
        )
    }
}

internal data class SyncChange(val cursor: Long, val commitCursor: Long, val revision: Long, val record: SyncRecord)
internal data class SyncPage(val cursor: Long, val through: Long, val more: Boolean, val changes: List<SyncChange>)
internal data class SyncReceipt(val operationId: String, val revision: Long, val cursor: Long)
internal class SyncRejected(val details: JsonObject) : Exception()

internal const val SYNC_MAX_OPERATIONS = 20
internal const val SYNC_MAX_BODY = 1024 * 1024

internal interface SyncRemote {
    suspend fun push(body: JsonObject): List<SyncReceipt>
    suspend fun pull(after: Long, through: Long?): SyncPage
    suspend fun summary(): DatasetSummary
}

internal fun interface SyncAuthorization {
    suspend fun authorize(binding: SyncBinding, action: suspend (SyncRemote) -> Unit)
}

internal fun completionKey(reminderId: String, revision: Long, day: Long): SyncKey {
    val encoded = Base64.getUrlEncoder().withoutPadding().encodeToString(reminderId.toByteArray(Charsets.UTF_8))
    return SyncKey(SyncKind.COMPLETION, "$encoded.$revision.$day")
}

internal fun SyncKey.completionIdentity(): Triple<String, Long, Long> {
    val parts = id.split('.')
    require(kind == SyncKind.COMPLETION && parts.size == 3)
    val reminder = Charsets.UTF_8.newDecoder().decode(
        ByteBuffer.wrap(Base64.getUrlDecoder().decode(parts[0])),
    ).toString()
    val revision = parts[1].toLong()
    val day = parts[2].toLong()
    require(completionKey(reminder, revision, day) == this && revision >= 0 && reminder.isNotBlank())
    return Triple(reminder, revision, day)
}

internal object SyncWire {
    private val gson = GsonBuilder().serializeNulls().create()
    private val amounts = setOf("amountMinor", "openingBalanceMinor", "limitMinor")

    fun encode(value: Any): SyncRecord {
        val (kind, data) = when (value) {
            is AccountEntity -> SyncKind.ACCOUNT to BackupData(accounts = listOf(value))
            is CategoryEntity -> SyncKind.CATEGORY to BackupData(categories = listOf(value))
            is EntryEntity -> SyncKind.ENTRY to BackupData(entries = listOf(value))
            is BudgetEntity -> SyncKind.BUDGET to BackupData(budgets = listOf(value))
            is SubscriptionEntity -> SyncKind.SUBSCRIPTION to BackupData(subscriptions = listOf(value))
            is SubscriptionPaymentEntity -> SyncKind.PAYMENT to BackupData(payments = listOf(value))
            is EventEntity -> SyncKind.EVENT to BackupData(events = listOf(value))
            is ReminderEntity -> SyncKind.REMINDER to BackupData(reminders = listOf(value))
            is ReminderCompletionEntity -> SyncKind.COMPLETION to BackupData(completions = listOf(value))
            is LibraryItemEntity -> SyncKind.LIBRARY to BackupData(library = listOf(value))
            else -> error("Unsupported sync record")
        }
        val fields = BackupCodec.encodeRow(kind.wire, data).toMutableMap()
        val key = if (value is ReminderCompletionEntity) {
            completionKey(value.reminderId, value.revision, value.occurrenceEpochDay)
        } else {
            SyncKey(kind, fields.remove("id") as String)
        }
        amounts.forEach { if (it in fields) fields[it] = fields.getValue(it).toString() }
        return SyncRecord(key, gson.toJsonTree(fields).asJsonObject)
    }

    fun decode(record: SyncRecord): Any {
        validateKey(record.key)
        val fields = requireNotNull(record.data).entrySet().associate { (name, value) ->
            name to if (name in amounts) value.decimal() else native(value)
        }.toMutableMap()
        if (record.key.kind != SyncKind.COMPLETION) fields["id"] = record.key.id
        val rows = BackupCodec.decodeRow(record.key.kind.wire, fields)
        return when (record.key.kind) {
            SyncKind.ACCOUNT -> rows.accounts.single()
            SyncKind.CATEGORY -> rows.categories.single()
            SyncKind.ENTRY -> rows.entries.single()
            SyncKind.BUDGET -> rows.budgets.single()
            SyncKind.SUBSCRIPTION -> rows.subscriptions.single()
            SyncKind.PAYMENT -> rows.payments.single()
            SyncKind.EVENT -> rows.events.single()
            SyncKind.REMINDER -> rows.reminders.single()
            SyncKind.COMPLETION -> rows.completions.single().also {
                require(completionKey(it.reminderId, it.revision, it.occurrenceEpochDay) == record.key)
            }
            SyncKind.LIBRARY -> rows.library.single()
        }
    }

    fun validateKey(key: SyncKey) {
        if (key.kind == SyncKind.COMPLETION) {
            require(key.id.length <= 1100)
            val (reminderId) = key.completionIdentity()
            validateKey(SyncKey(SyncKind.REMINDER, reminderId))
        } else {
            require(key.id.isNotBlank() && key.id.length <= 200 && '\u0000' !in key.id)
            checkedBackupText(key.id)
        }
    }

    private fun native(value: JsonElement): Any? = when {
        value.isJsonNull -> null
        value.isJsonObject -> value.asJsonObject.entrySet().associate { it.key to native(it.value) }
        value.isJsonPrimitive -> value.asJsonPrimitive.let {
            when {
                it.isBoolean -> it.asBoolean
                it.isString -> checkedBackupText(it.asString).also { text -> require('\u0000' !in text) }
                else -> it.asString.toLong()
            }
        }
        else -> throw IllegalArgumentException("Invalid sync record data")
    }

    fun objectValue(value: String) = JsonParser.parseString(value).asJsonObject

    fun records(records: List<SyncRecord>) = JsonArray().apply {
        records.forEach { add(recordObject(it)) }
    }

    fun recordObject(record: SyncRecord) = JsonObject().apply {
        addProperty("kind", record.key.kind.wire)
        addProperty("id", record.key.id)
        add("data", record.data ?: JsonNull.INSTANCE)
    }

    fun storedRecord(value: JsonObject) = SyncRecord(
        SyncKey(SyncKind.parse(value.get("kind").asString), value.get("id").asString),
        value.get("data").takeUnless { it.isJsonNull }?.asJsonObject,
    )

    fun readPage(value: JsonObject): SyncPage = SyncPage(
        value.get("cursor").counter(),
        value.get("through").counter(),
        value.get("more").asJsonPrimitive.also { require(it.isBoolean) }.asBoolean,
        value.getAsJsonArray("changes").map {
            val row = it.asJsonObject
            val key = SyncKey(SyncKind.parse(row.get("kind").asString), row.get("recordId").asString)
            val data = row.get("data").takeUnless { element -> element.isJsonNull }?.asJsonObject
            validateKey(key)
            SyncChange(
                row.get("cursor").counter(), row.get("commitCursor").counter(),
                row.get("revision").counter().also { revision -> require(revision > 0) },
                SyncRecord(key, data),
            )
        },
    )

    fun readReceipts(value: JsonObject): List<SyncReceipt> = value.getAsJsonArray("results").map {
        val row = it.asJsonObject
        SyncReceipt(row.get("operationId").asString, row.get("revision").counter(), row.get("cursor").counter())
    }

    fun readSummary(value: JsonObject): DatasetSummary {
        val counts = mutableMapOf<SyncKind, Int>()
        for (element in value.getAsJsonArray("counts")) {
            val row = element.asJsonObject
            val kind = SyncKind.parse(row.get("kind").asString)
            val count = row.get("count").asJsonPrimitive
            require(count.isNumber)
            val size = count.asString.toInt()
            require(size > 0 && counts.put(kind, size) == null)
        }
        return DatasetSummary(value.get("cursor").counter(), DatasetCounts.from(counts))
    }

    private fun JsonElement.decimal(): Long {
        require(isJsonPrimitive && asJsonPrimitive.isString)
        return asString.toLong().also { require(it.toString() == asString) }
    }

    private fun JsonElement.counter() = decimal().also { require(it >= 0) }
}
