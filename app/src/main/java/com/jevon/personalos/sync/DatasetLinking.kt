package com.jevon.personalos.sync

import androidx.room.withTransaction
import com.google.gson.JsonArray
import com.google.gson.JsonNull
import com.google.gson.JsonObject
import com.jevon.personalos.backup.BackupStore
import com.jevon.personalos.data.PersonalDatabase
import com.jevon.personalos.data.defaultCategories
import java.util.UUID

internal data class DatasetCounts(
    val accounts: Int,
    val categories: Int,
    val entries: Int,
    val budgets: Int,
    val subscriptions: Int,
    val payments: Int,
    val events: Int,
    val reminders: Int,
    val completions: Int,
    val library: Int,
) {
    val total get() = accounts + categories + entries + budgets + subscriptions +
        payments + events + reminders + completions + library

    companion object {
        fun from(counts: Map<SyncKind, Int>): DatasetCounts {
            fun count(kind: SyncKind) = counts[kind] ?: 0
            return DatasetCounts(
                count(SyncKind.ACCOUNT), count(SyncKind.CATEGORY), count(SyncKind.ENTRY),
                count(SyncKind.BUDGET), count(SyncKind.SUBSCRIPTION), count(SyncKind.PAYMENT),
                count(SyncKind.EVENT), count(SyncKind.REMINDER), count(SyncKind.COMPLETION),
                count(SyncKind.LIBRARY),
            )
        }
    }
}

internal data class DatasetSummary(val cursor: Long, val counts: DatasetCounts)

internal enum class LinkChoice { UPLOAD, DOWNLOAD, CONNECT, RECONCILIATION_REQUIRED }

internal data class LinkReview(
    val binding: SyncBinding,
    val local: DatasetCounts,
    val cloud: DatasetCounts,
    val cloudCursor: Long,
) {
    val choice get() = when {
        local.total > 0 && cloudCursor > 0 -> LinkChoice.RECONCILIATION_REQUIRED
        local.total > 0 -> LinkChoice.UPLOAD
        cloudCursor > 0 -> LinkChoice.DOWNLOAD
        else -> LinkChoice.CONNECT
    }
}

internal class LinkUnavailable(val reason: String) : Exception()

internal class DatasetLinking(
    private val database: PersonalDatabase,
    private val authorization: SyncAuthorization,
) {
    private val dao = database.syncDao()

    suspend fun inspect(origin: String, userId: String): LinkReview {
        val binding = SyncBinding(datasetId = UUID.randomUUID().toString(), origin = origin, userId = userId)
        val local = database.withTransaction {
            requireUnbound()
            localCounts()
        }
        var summary: DatasetSummary? = null
        authorization.authorize(binding) { summary = it.summary() }
        val cloud = checkNotNull(summary)
        return LinkReview(binding, local, cloud.counts, cloud.cursor)
    }

    suspend fun start(review: LinkReview) {
        if (review.choice == LinkChoice.RECONCILIATION_REQUIRED) {
            throw LinkUnavailable("This device and the cloud both have records. Keep an export of your local data before reconciling.")
        }
        authorization.authorize(review.binding) {
            database.withTransaction {
                requireUnbound()
                if (localCounts() != review.local) {
                    throw LinkUnavailable("The records on this device changed. Review both datasets again.")
                }
                if (review.choice == LinkChoice.DOWNLOAD) {
                    // The only rows allowed here are unchanged starter categories, with no references.
                    database.backupDao().clearCategories()
                    dao.insertBinding(review.binding.copy(through = review.cloudCursor))
                    dao.insertInitialization(SyncInitialization(
                        id = review.binding.datasetId, uploading = false, total = review.cloud.total,
                        targetCursor = review.cloudCursor,
                    ))
                } else {
                    prepareUpload(review.binding)
                }
            }
        }
    }

    private suspend fun prepareUpload(binding: SyncBinding) {
        val snapshot = BackupStore(database).snapshot()
        snapshot.validate()
        val records = buildList {
            listOf(snapshot.accounts, snapshot.categories, snapshot.entries, snapshot.budgets,
                snapshot.subscriptions, snapshot.payments, snapshot.events, snapshot.reminders,
                snapshot.completions, snapshot.library).forEach { rows ->
                rows.forEach { add(SyncWire.encode(it)) }
            }
        }
        // A truly empty client can bind without reserving a server import ID.
        if (records.isEmpty()) {
            dao.insertBinding(binding)
            return
        }
        val batches = buildInitialBatches(binding.datasetId, records)
        dao.insertBinding(binding)
        dao.insertInitialization(SyncInitialization(
            id = binding.datasetId, uploading = true, total = records.size,
        ))
        if (batches.isNotEmpty()) dao.insertInitialBatches(batches)
        // Every snapshot row is written once by import. Local edits can now anchor to version 1.
        if (records.isNotEmpty()) dao.writeRevisions(records.map {
            SyncRevision(it.key.kind.wire, it.key.id, revision = 1, deleted = false)
        })
    }

    private suspend fun localCounts(): DatasetCounts {
        val counts = database.backupDao().datasetCounts()
        if (counts.total != counts.categories || counts.categories > defaultCategories.size) return counts
        val categories = database.backupDao().categories()
        return if (categories.all { it in defaultCategories }) counts.copy(categories = 0) else counts
    }

    private suspend fun requireUnbound() {
        if (dao.binding() != null) throw LinkUnavailable("This device already has a linked dataset.")
    }
}

internal fun initializationBody(id: String, operations: JsonArray = JsonArray(), complete: Boolean) =
    JsonObject().apply {
        add("operations", operations)
        add("initialization", JsonObject().apply {
            addProperty("id", id)
            addProperty("complete", complete)
        })
    }

private fun buildInitialBatches(id: String, records: List<SyncRecord>): List<SyncInitialBatch> {
    val result = mutableListOf<SyncInitialBatch>()
    var staged = JsonArray()
    var bytes = initializationBody(id, complete = false).toString().toByteArray(Charsets.UTF_8).size
    fun store() {
        result.add(SyncInitialBatch(result.size, initializationBody(id, staged, complete = false).toString()))
        staged = JsonArray()
        bytes = initializationBody(id, complete = false).toString().toByteArray(Charsets.UTF_8).size
    }
    for (record in records) {
        SyncWire.decode(record)
        val operation = JsonObject().apply {
            addProperty("operationId", UUID.randomUUID().toString())
            addProperty("kind", record.key.kind.wire)
            addProperty("id", record.key.id)
            val payment = record.key.kind == SyncKind.PAYMENT
            addProperty("action", if (payment) "import" else "put")
            if (!payment) add("expectedRevision", JsonNull.INSTANCE)
            add("data", requireNotNull(record.data))
        }
        val size = operation.toString().toByteArray(Charsets.UTF_8).size + 1
        if (staged.size() == SYNC_MAX_OPERATIONS || bytes + size > SYNC_MAX_BODY) {
            require(staged.size() > 0)
            store()
        }
        require(bytes + size <= SYNC_MAX_BODY)
        staged.add(operation)
        bytes += size
    }
    if (staged.size() > 0) store()
    return result
}
