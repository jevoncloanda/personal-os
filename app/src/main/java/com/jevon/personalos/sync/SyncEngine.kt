package com.jevon.personalos.sync

import android.database.sqlite.SQLiteConstraintException
import android.database.sqlite.SQLiteException
import androidx.room.withTransaction
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.jevon.personalos.cloud.CloudFailure
import com.jevon.personalos.cloud.CloudProblem
import com.jevon.personalos.data.PersonalDatabase
import com.jevon.personalos.data.EntryEntity
import com.jevon.personalos.data.EntryKind
import com.jevon.personalos.data.currencyDigits
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.time.DateTimeException

internal enum class SyncRun { DONE, MORE, RETRY, AUTHENTICATION_REQUIRED }
internal enum class SyncState {
    IDLE, PENDING, SYNCHRONIZING, AUTHENTICATION_REQUIRED, OFFLINE, RETRYABLE_ERROR, CONFLICT,
}
internal data class SyncStatus(
    val state: SyncState,
    val lastSuccessAt: Long?,
    val binding: SyncBinding?,
    val initialization: SyncInitialization?,
    val pending: Int,
    val conflicts: Int,
)

internal data class SyncReviewItem(
    val sequence: Long?,
    val commitCursor: Long?,
    val kind: SyncKind?,
    val local: EntryEntity? = null,
    val cloud: EntryEntity? = null,
    val resolvable: Boolean = false,
    val localSummary: String? = null,
    val cloudSummary: String? = null,
)

internal class SyncEngine(
    private val database: PersonalDatabase,
    private val authorization: SyncAuthorization,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private val dao = database.syncDao()
    private val mutex = Mutex()
    private val running = MutableStateFlow(false)

    fun observe() = database.invalidationTracker.createFlow(
        "sync_binding", "sync_initialization", "sync_outbox", "sync_inbox",
    ).combine(running) { _, _ -> status() }

    suspend fun status(): SyncStatus = database.withTransaction {
        val binding = dao.binding()
        val initialization = dao.initialization()
        val pending = dao.pendingCount()
        val conflicts = dao.conflictCount()
        val state = when {
            running.value -> SyncState.SYNCHRONIZING
            binding == null -> SyncState.IDLE
            binding.problem == AUTH -> SyncState.AUTHENTICATION_REQUIRED
            conflicts > 0 -> SyncState.CONFLICT
            binding.problem == OFFLINE -> SyncState.OFFLINE
            binding.problem == RETRY -> SyncState.RETRYABLE_ERROR
            pending > 0 || binding.through != null -> SyncState.PENDING
            else -> SyncState.IDLE
        }
        SyncStatus(state, binding?.lastSuccessAt, binding, initialization, pending, conflicts)
    }

    suspend fun run(maxSteps: Int = 12): SyncRun = mutex.withLock {
        val binding = dao.binding() ?: return@withLock SyncRun.DONE
        var pullNeeded = true
        running.value = true
        try {
            repeat(maxSteps) {
                if (dao.initialization()?.blocked == true) return@withLock SyncRun.DONE
                var finished = false
                authorization.authorize(binding) { remote ->
                    checkBinding(binding)
                    val initialization = dao.initialization()
                    if (initialization?.uploading == true) {
                        uploadInitial(binding, initialization, remote)
                        pullNeeded = true
                        return@authorize
                    }
                    val interrupted = dao.interruptedPush()
                    if (interrupted != null) {
                        // Resolve an uncertain receipt before consuming the corresponding feed.
                        send(binding, remote, interrupted)
                        pullNeeded = true
                        return@authorize
                    }

                    drain(binding)
                    val state = checkBinding(binding)
                    if (pullNeeded || state.through != null) {
                        val page = remote.pull(state.scannedCursor, state.through)
                        stage(binding, state, page)
                        drain(binding)
                        pullNeeded = page.more
                        if (!pullNeeded && nextUpload(binding) == null) finished = true
                    } else {
                        val group = nextUpload(binding)
                        if (group == null) finished = true else {
                            send(binding, remote, group)
                            pullNeeded = true
                        }
                    }
                    if (finished) {
                        database.withTransaction {
                            checkBinding(binding)
                            if (dao.initialization() == null) dao.successful(now())
                            else dao.setProblem(null)
                        }
                    }
                }
                if (finished) return@withLock SyncRun.DONE
            }
            SyncRun.MORE
        } catch (error: CancellationException) {
            throw error
        } catch (error: CloudFailure) {
            val authRequired = error.problem in setOf(
                CloudProblem.SESSION_ENDED, CloudProblem.UNAVAILABLE, CloudProblem.WRONG_ENVIRONMENT,
                CloudProblem.REFRESH_INTERRUPTED, CloudProblem.UNAUTHORIZED,
            )
            recordProblem(binding, when {
                authRequired -> AUTH
                error.problem == CloudProblem.OFFLINE -> OFFLINE
                else -> RETRY
            })
            if (authRequired) SyncRun.AUTHENTICATION_REQUIRED else SyncRun.RETRY
        } catch (_: Exception) {
            recordProblem(binding, RETRY)
            SyncRun.RETRY
        } finally {
            running.value = false
        }
    }

    private suspend fun uploadInitial(
        binding: SyncBinding,
        initialization: SyncInitialization,
        remote: SyncRemote,
    ) {
        val batch = dao.firstInitialBatch()
        val body = batch?.let { SyncWire.objectValue(it.body) }
            ?: initializationBody(initialization.id, complete = true)
        val ids = body.getAsJsonArray("operations").map { it.asJsonObject.get("operationId").asString }
        val results = try {
            remote.push(body)
        } catch (_: SyncRejected) {
            database.withTransaction {
                checkBinding(binding)
                dao.blockInitialization()
            }
            return
        }
        require(results.map { it.operationId } == ids)
        results.forEachIndexed { index, receipt ->
            require(receipt.revision == 1L && receipt.cursor == initialization.accepted + index + 1)
        }
        database.withTransaction {
            checkBinding(binding)
            check(dao.initialization() == initialization)
            if (batch != null) {
                dao.acceptInitial(results.last().cursor)
                dao.removeInitialBatch(batch.position)
            } else {
                check(initialization.accepted == initialization.total.toLong())
                // The last own receipt is stable even when finalization is replayed after a newer push.
                dao.scanned(initialization.accepted, null)
                dao.applied(initialization.accepted)
                dao.completeInitialization()
            }
        }
    }

    suspend fun review(origin: String, userId: String): List<SyncReviewItem> {
        val binding = ownedBinding(origin, userId)
        var items: List<SyncReviewItem> = emptyList()
        authorization.authorize(binding) {
            items = database.withTransaction {
                checkBinding(binding)
                reviewItems()
            }
        }
        return items
    }

    suspend fun resolve(origin: String, userId: String, item: SyncReviewItem, keepLocal: Boolean) =
        mutex.withLock {
            val binding = ownedBinding(origin, userId)
            authorization.authorize(binding) {
                database.withTransaction {
                    checkBinding(binding)
                    val current = reviewItems().firstOrNull {
                        it.sequence == item.sequence && it.commitCursor == item.commitCursor
                    }
                    if (current == null || !current.resolvable || current != item) {
                        throw LinkUnavailable("This conflict changed. Review it again before making a choice.")
                    }
                    val commit = checkNotNull(current.commitCursor)
                    dao.removeGroup(checkNotNull(current.sequence))
                    apply(binding, commit, preserveLocal = keepLocal)
                    if (dao.incomingGroup(commit).isNotEmpty()) {
                        throw LinkUnavailable("Related records need review before this change can be resolved.")
                    }
                    if (keepLocal) database.personalDao().capturePut(
                        checkNotNull(current.local), checkNotNull(current.cloud),
                    )
                }
            }
        }

    private suspend fun ownedBinding(origin: String, userId: String): SyncBinding {
        val binding = dao.binding()
        if (binding == null || binding.origin != origin || binding.userId != userId) {
            throw CloudFailure(CloudProblem.SESSION_ENDED)
        }
        return binding
    }

    private suspend fun reviewItems(): List<SyncReviewItem> {
        val binding = checkNotNull(dao.binding())
        val blocked = dao.blockedBefore(Long.MAX_VALUE).groupBy { it.commitCursor }
        val refs = dao.outboxRefs().groupBy { it.sequence }
        val paired = mutableSetOf<Long>()
        val items = dao.rejectedGroups().map { group ->
            val effects = JsonParser.parseString(group.effects).asJsonArray.map {
                SyncWire.storedRecord(it.asJsonObject)
            }
            val effect = effects.singleOrNull()
            val key = effect?.key
            val keys = effects.map { it.key }.toSet()
            val matching = blocked.values.filter { rows -> rows.any { it.record().key in keys } }
            val incoming = matching.singleOrNull()
            val row = incoming?.singleOrNull()
            val commit = incoming?.firstOrNull()?.commitCursor
            if (commit != null) paired.add(commit)
            val local = expense(effect)
            val cloud = expense(row?.record())
            val operation = SyncWire.objectValue(group.body).getAsJsonArray("operations")
                .singleOrNull()?.asJsonObject
            val possible = local != null && cloud != null && row != null &&
                group.ackCursor == null && binding.through == null &&
                operation?.get("action")?.asString == "put" &&
                operation.get("expectedRevision")?.isJsonNull == false &&
                local.copy(amountMinor = cloud.amountMinor, occurredOnEpochDay = cloud.occurredOnEpochDay,
                    minuteOfDay = cloud.minuteOfDay, note = cloud.note) == cloud &&
                dao.serverRevision(row.kind, row.recordId)?.revision == row.revision - 1 &&
                database.personalDao().syncEntryIsUnlinked(local.id) &&
                database.personalDao().findEntry(local.id) == local &&
                refs.none { (sequence, entries) ->
                    sequence != group.sequence && footprint(entries).overlaps(SyncFootprint.incoming(listOf(row.record())))
                } && blocked.none { (cursor, rows) ->
                    cursor != commit && SyncFootprint.incoming(rows.map(SyncInboxChange::record))
                        .overlaps(SyncFootprint.incoming(listOf(row.record())))
                }
            SyncReviewItem(
                group.sequence, commit, key?.kind, local, cloud, possible,
                summarizeChanges(effects), incoming?.map(SyncInboxChange::record)?.let(::summarizeChanges),
            )
        }
        return items + blocked.filterKeys { it !in paired }.map { (commit, rows) ->
            val row = rows.singleOrNull()
            SyncReviewItem(
                null, commit, row?.record()?.key?.kind, cloud = expense(row?.record()),
                cloudSummary = summarizeChanges(rows.map(SyncInboxChange::record)),
            )
        }
    }

    private fun summarizeChanges(records: List<SyncRecord>): String? {
        val labels = records.take(3).map { record ->
            val data = record.data ?: return@map "Removed"
            fun field(name: String): String? = data.get(name)
                ?.takeIf { it.isJsonPrimitive }?.asString?.takeIf { it.isNotBlank() }
            when (record.key.kind) {
                SyncKind.ACCOUNT, SyncKind.CATEGORY, SyncKind.BUDGET, SyncKind.SUBSCRIPTION ->
                    field("name") ?: "Updated"
                SyncKind.EVENT, SyncKind.REMINDER, SyncKind.LIBRARY -> field("title") ?: "Updated"
                SyncKind.PAYMENT -> "Subscription payment updated"
                SyncKind.COMPLETION -> "Reminder occurrence updated"
                SyncKind.ENTRY -> runCatching {
                    val entry = SyncWire.decode(record) as EntryEntity
                    val amount = com.jevon.personalos.data.moneyInput(entry.amountMinor, entry.currencyCode)
                    "${entry.currencyCode} $amount"
                }.getOrDefault("Transaction updated")
            }
        }
        return (labels + listOfNotNull((records.size - labels.size).takeIf { it > 0 }?.let {
            "$it more related changes"
        })).joinToString("\n").takeIf { it.isNotEmpty() }
    }

    private fun expense(record: SyncRecord?): EntryEntity? {
        if (record?.key?.kind != SyncKind.ENTRY || record.data == null) return null
        return runCatching {
            (SyncWire.decode(record) as EntryEntity).takeIf {
                currencyDigits(it.currencyCode)
                java.time.LocalDate.ofEpochDay(it.occurredOnEpochDay)
                it.kind == EntryKind.EXPENSE && it.minuteOfDay in 0..1439
            }
        }.getOrNull()
    }

    private suspend fun checkBinding(expected: SyncBinding): SyncBinding {
        val actual = dao.binding()
        if (actual == null || actual.datasetId != expected.datasetId ||
            actual.userId != expected.userId || actual.origin != expected.origin
        ) throw CloudFailure(CloudProblem.SESSION_ENDED)
        return actual
    }

    private suspend fun recordProblem(binding: SyncBinding, problem: String) {
        database.withTransaction {
            if (dao.binding()?.datasetId == binding.datasetId) dao.setProblem(problem)
        }
    }

    private suspend fun send(binding: SyncBinding, remote: SyncRemote, group: SyncOutboxGroup) {
        val state = database.withTransaction {
            val current = checkBinding(binding)
            check(dao.markAttempted(group.sequence) == 1)
            current
        }
        val body = SyncWire.objectValue(group.body)
        val ids = body.getAsJsonArray("operations").map { it.asJsonObject.get("operationId").asString }
        try {
            val results = remote.push(body)
            require(results.map { it.operationId } == ids)
            require(results.all { it.revision > 0 && it.cursor > state.scannedCursor })
            require(results.zipWithNext().all { (first, second) -> second.cursor >= first.cursor })
            database.withTransaction {
                checkBinding(binding)
                check(dao.acknowledge(group.sequence, results.last().cursor) == 1)
            }
        } catch (rejected: SyncRejected) {
            database.withTransaction {
                checkBinding(binding)
                dao.reject(group.sequence, rejected.details.toString())
            }
        }
    }

    private suspend fun nextUpload(binding: SyncBinding): SyncOutboxGroup? = database.withTransaction {
        checkBinding(binding)
        val blocked = dao.blockedBefore(Long.MAX_VALUE).groupBy { it.commitCursor }.values
        while (true) {
            val candidate = dao.nextPush() ?: return@withTransaction null
            val refs = footprint(dao.refs(candidate.sequence))
            val barrier = blocked.firstOrNull { refs.overlaps(SyncFootprint.incoming(it.map(SyncInboxChange::record))) }
                ?: return@withTransaction candidate
            dao.reject(candidate.sequence, conflict("depends_on_unresolved_incoming_group", barrier.first().commitCursor))
        }
        @Suppress("UNREACHABLE_CODE")
        null
    }

    private suspend fun stage(binding: SyncBinding, prior: SyncBinding, page: SyncPage) {
        database.withTransaction {
            val state = checkBinding(binding)
            check(state.scannedCursor == prior.scannedCursor && state.through == prior.through)
            require(state.through == null || page.through == state.through)
            require(page.through >= page.cursor && page.more == (page.cursor < page.through))
            var cursor = state.scannedCursor
            var commit = dao.stagedCommit(cursor) ?: cursor
            val staged = page.changes.map { change ->
                require(change.cursor == Math.addExact(cursor, 1L))
                require(change.commitCursor in change.cursor..page.through)
                if (commit > cursor) require(change.commitCursor == commit)
                cursor = change.cursor
                commit = change.commitCursor
                val record = change.record
                SyncInboxChange(
                    cursor, commit, record.key.kind.wire, record.key.id,
                    change.revision, record.data?.toString(),
                )
            }
            require(page.cursor == cursor && (!page.more || staged.isNotEmpty()))
            if (staged.isNotEmpty()) dao.stage(staged)
            dao.scanned(cursor, page.through.takeIf { page.more })
            updateApplied(cursor)
        }
    }

    private suspend fun drain(binding: SyncBinding) {
        val groups = dao.completeGroups(checkBinding(binding).scannedCursor)
        for (commit in groups) {
            try {
                database.withTransaction { apply(binding, commit) }
            } catch (_: SQLiteConstraintException) {
                retainIncoming(binding, commit, "local_constraint")
            } catch (error: SQLiteException) {
                if (error.message?.contains("integer overflow", ignoreCase = true) != true) throw error
                retainIncoming(binding, commit, "local_constraint")
            } catch (_: ArithmeticException) {
                retainIncoming(binding, commit, "local_constraint")
            } catch (_: DateTimeException) {
                retainIncoming(binding, commit, "invalid_domain_value")
            } catch (_: IllegalArgumentException) {
                retainIncoming(binding, commit, "invalid_domain_value")
            }
        }
    }

    private suspend fun apply(binding: SyncBinding, commit: Long, preserveLocal: Boolean = false) {
        val state = checkBinding(binding)
        val rows = dao.incomingGroup(commit)
        require(rows.isNotEmpty() && rows.last().cursor == commit)
        val records = rows.map { it.record() }
        val own = dao.acknowledgedGroup(commit)
        if (own != null) {
            val versionRefs = dao.refs(own.sequence).filter { it.nextRevision != null }.associateBy { it.key() }
            val expected = JsonParser.parseString(own.effects).asJsonArray
                .map { SyncWire.storedRecord(it.asJsonObject) }.associateBy { it.key }
            val absolute = rows.zip(records).associate { (row, record) -> record.key to row.revision }
            val exact = rows.size == expected.size && records.associateBy { it.key } == expected &&
                versionRefs.mapValues { it.value.nextRevision } == absolute
            if (!exact) {
                dao.reject(own.sequence, conflict("server_effects_differ", commit))
                dao.blockIncoming(commit, "server_effects_differ")
                return
            }
            // The optimistic copies are already displayed and may have further local edits.
            dao.removeGroup(own.sequence)
        } else {
            val incoming = SyncFootprint.incoming(records)
            val earlier = dao.blockedBefore(commit).groupBy { it.commitCursor }.values
            if (earlier.any { incoming.overlaps(SyncFootprint.incoming(it.map(SyncInboxChange::record))) }) {
                dao.blockIncoming(commit, "depends_on_unresolved_incoming_group")
                return
            }
            val local = dao.outboxRefs().groupBy { it.sequence }.filterValues { refs ->
                incoming.overlaps(footprint(refs))
            }
            if (local.isNotEmpty()) {
                dao.blockIncoming(commit, "overlaps_local_intent")
                for (sequence in local.keys) {
                    val group = dao.outboxGroup(sequence)
                    if (group != null && !group.attempted) {
                        dao.reject(sequence, conflict("overlaps_incoming_group", commit))
                    }
                }
                return
            }
        }

        val revisions = mutableMapOf<SyncKey, SyncRevision>()
        for ((change, record) in rows.zip(records)) {
            val key = record.key
            val previous = revisions[key] ?: dao.serverRevision(key.kind.wire, key.id)
            require(change.revision == Math.addExact(previous?.revision ?: 0, 1L))
            if (own == null && !preserveLocal) database.syncApplyDao().apply(record)
            revisions[key] = SyncRevision(key.kind.wire, key.id, change.revision, record.data == null)
        }
        if (own == null && records.any { it.key.kind == SyncKind.ENTRY || it.key.kind == SyncKind.ACCOUNT }) {
            database.personalDao().checkArithmetic()
        }
        dao.writeRevisions(revisions.values.toList())
        dao.removeIncoming(commit)
        updateApplied(state.scannedCursor)
    }

    private suspend fun updateApplied(scanned: Long) {
        val applied = dao.firstStagedCursor()?.minus(1) ?: scanned
        dao.applied(applied)
        val initialization = dao.initialization()
        if (initialization != null && !initialization.uploading && applied >= initialization.targetCursor) {
            dao.completeInitialization()
        }
    }

    private suspend fun retainIncoming(binding: SyncBinding, commit: Long, problem: String) {
        database.withTransaction {
            checkBinding(binding)
            dao.blockIncoming(commit, problem)
            dao.acknowledgedGroup(commit)?.let { dao.reject(it.sequence, conflict(problem, commit)) }
        }
    }

    private fun conflict(error: String, commit: Long) = JsonObject().apply {
        addProperty("error", error)
        addProperty("commitCursor", commit.toString())
    }.toString()

    private fun footprint(refs: List<SyncOutboxRef>) = SyncFootprint(
        refs.map { it.key() }.toSet(), refs.filter { it.writes }.map { it.key() }.toSet(),
    )

    private companion object {
        const val AUTH = "authentication_required"
        const val RETRY = "retryable_error"
        const val OFFLINE = "offline"
    }
}
