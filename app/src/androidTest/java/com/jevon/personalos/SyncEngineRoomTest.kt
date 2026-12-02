package com.jevon.personalos

import android.content.ContextWrapper
import androidx.room.Room
import androidx.room.withTransaction
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.google.gson.JsonObject
import com.jevon.personalos.cloud.CloudFailure
import com.jevon.personalos.cloud.CloudProblem
import com.jevon.personalos.cloud.CloudConnection
import com.jevon.personalos.cloud.KeystoreCloudStorage
import com.jevon.personalos.cloud.StoredCloudSession
import com.jevon.personalos.data.*
import com.jevon.personalos.sync.*
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.util.UUID
import java.io.File
import java.security.KeyStore

@RunWith(AndroidJUnit4::class)
class SyncEngineRoomTest {
    private val context get() = InstrumentationRegistry.getInstrumentation().targetContext
    private val binding = SyncBinding(datasetId = "test-only", origin = "test-origin", userId = "test-user")
    private val cash = AccountEntity("cash", "Cash", "IDR", type = "CASH")
    private val entry = EntryEntity("expense", EntryKind.EXPENSE, 123, "IDR", 20484, "cash")

    private fun engine(db: PersonalDatabase, remote: SyncRemote) =
        SyncEngine(db, SyncAuthorization { requested, action ->
            assertEquals(binding.datasetId, requested.datasetId)
            action(remote)
        })

    private suspend fun <T> PersonalDatabase.withOpen(action: suspend (PersonalDatabase) -> T): T =
        try {
            action(this)
        } finally {
            close()
        }

    @Test
    fun quickExpenseWriteAndUndoAreAtomicAndAnUncertainPushReusesItsReceipt() = runBlocking {
        Room.inMemoryDatabaseBuilder(context, PersonalDatabase::class.java).build().withOpen { db ->
            val local = db.personalDao()
            val sync = db.syncDao()
            local.saveAccount(cash, true)
            assertEquals(0, sync.pendingCount())
            sync.insertBinding(binding)
            local.saveAccount(cash.copy(id = "other"), true)

            try {
                db.withTransaction {
                    local.recordEntry(entry.copy(id = "rollback", fromAccountId = "other"))
                    error("Test rollback")
                }
            } catch (expected: IllegalStateException) {
                assertEquals("Test rollback", expected.message)
            }
            assertNull(local.findEntry("rollback"))
            assertEquals(1, sync.pendingCount())

            val recorded = entry.copy(fromAccountId = "other")
            local.recordEntry(recorded)
            local.saveEntry(recorded.copy(note = "corrected offline"), false)
            local.deleteEntry(recorded.id)
            assertNull(local.findEntry(recorded.id))
            assertEquals(4, sync.pendingCount())
            val remote = FakeSyncRemote().apply { offline = true }
            assertEquals(SyncRun.RETRY, engine(db, remote).run())
            remote.offline = false
            remote.loseOneReceipt = true
            assertEquals(SyncRun.RETRY, engine(db, remote).run())
            val immutable = requireNotNull(sync.interruptedPush()).body
            assertEquals(immutable, remote.firstPush)
            assertEquals(SyncRun.DONE, engine(db, remote).run())
            assertEquals(immutable, remote.retriedPush)
            assertEquals(listOf(1L, 2L, 3L),
                remote.changes.filter { it.record.key.id == entry.id }.map { it.revision })
            assertEquals(0, sync.pendingCount())
            assertEquals(4L, sync.binding()?.appliedCursor)
        }
    }

    @Test
    fun partialIncomingGroupAndItsCursorSurviveClosingTheDatabase() = runBlocking {
        val name = "poros-sync-fixture-${UUID.randomUUID()}.db"
        val remote = FakeSyncRemote().apply {
            pageSize = 1
            changes += SyncChange(1, 2, 1, SyncWire.encode(cash))
            changes += SyncChange(2, 2, 1, SyncWire.encode(entry))
        }
        try {
            Room.databaseBuilder(context, PersonalDatabase::class.java, name).build().withOpen { db ->
                db.syncDao().insertBinding(binding)
                assertEquals(SyncRun.MORE, engine(db, remote).run(maxSteps = 1))
                assertTrue(db.personalDao().balances().isEmpty())
                assertEquals(1L, db.syncDao().binding()?.scannedCursor)
                assertEquals(0L, db.syncDao().binding()?.appliedCursor)
                assertEquals(2L, db.syncDao().binding()?.through)
            }
            Room.databaseBuilder(context, PersonalDatabase::class.java, name).build().withOpen { db ->
                assertEquals(SyncRun.DONE, engine(db, remote).run())
                assertEquals(entry, db.personalDao().findEntry(entry.id))
                assertEquals(-123L, db.personalDao().balances().single().balance)
                assertEquals(2L, db.syncDao().binding()?.appliedCursor)
                assertEquals(0, db.syncDao().pendingCount())
            }
        } finally {
            context.deleteDatabase(name)
        }
        Unit
    }

    @Test
    fun conflictingLocalIntentAndRemoteGroupAreRetainedWhileOtherGroupsProceed() = runBlocking {
        Room.inMemoryDatabaseBuilder(context, PersonalDatabase::class.java).build().withOpen { db ->
            db.syncDao().insertBinding(binding)
            db.personalDao().saveAccount(cash, true)
            db.personalDao().saveCategory(CategoryEntity("unrelated", "Unrelated"), true)
            val remote = FakeSyncRemote().apply {
                changes += SyncChange(1, 1, 1, SyncWire.encode(cash.copy(name = "Other device")))
            }
            val engine = engine(db, remote)
            assertEquals(SyncRun.DONE, engine.run())
            assertEquals("Cash", db.personalDao().balances().single().account.name)
            assertEquals(2, db.syncDao().conflictCount())
            assertEquals("Other device",
                db.syncDao().incomingGroup(1).single().record().data?.get("name")?.asString)
            assertEquals("unrelated", remote.changes.last().record.key.id)
            assertEquals(2L, db.syncDao().binding()?.scannedCursor)
            assertEquals(0L, db.syncDao().binding()?.appliedCursor)
            assertEquals(SyncState.CONFLICT, engine.status().state)
        }
    }

    @Test
    fun subscriptionPaymentCorrectionAndUndoCaptureOnlyTheirCompoundActions() = runBlocking {
        Room.inMemoryDatabaseBuilder(context, PersonalDatabase::class.java).build().withOpen { db ->
            val local = db.personalDao()
            db.syncDao().insertBinding(binding)
            local.saveAccount(cash, true)
            val plan = SubscriptionEntity(
                "plan", "Plan", 123, "IDR", 20484, recurrence = Recurrence(Frequency.MONTHLY, 1, 20484),
                accountId = "cash",
            )
            local.saveSubscription(plan, true)
            local.recordSubscriptionPayment(plan.id, plan.nextDueEpochDay, entry)
            val payment = local.paymentsFor(plan.id).single()
            local.correctSubscriptionPayment(payment.id, entry.copy(amountMinor = 42))
            local.undoSubscriptionPayment(payment.id)

            assertNull(local.findEntry(entry.id))
            assertTrue(local.paymentsFor(plan.id).isEmpty())
            assertEquals(plan.nextDueEpochDay, local.subscription(plan.id)?.nextDueEpochDay)
            assertEquals(5, db.syncDao().pendingCount())
            val bodies = (3L..5L).map { sequence ->
                val group = requireNotNull(db.syncDao().outboxGroup(sequence))
                SyncWire.objectValue(group.body).getAsJsonArray("operations").single().asJsonObject
            }
            assertEquals(listOf("record", "correct", "undo"), bodies.map { it.get("action").asString })
            assertEquals("1", bodies[0].get("expectedSubscriptionRevision").asString)
            assertEquals("1", bodies[1].get("expectedEntryRevision").asString)
            assertEquals("2", bodies[2].get("expectedEntryRevision").asString)
        }
    }

    @Test
    fun secondaryIdentityConflictRollsBackTheEntireIncomingGroup() = runBlocking {
        Room.inMemoryDatabaseBuilder(context, PersonalDatabase::class.java).build().withOpen { db ->
            val existing = LibraryItemEntity(
                "local", "Existing book", LibraryKind.BOOK, LibraryStatus.PLANNED,
                updatedAtMillis = 1, provider = "openlibrary", providerId = "/works/OL123W",
            )
            db.personalDao().saveLibrary(existing, true)
            db.syncDao().insertBinding(binding)
            val remote = FakeSyncRemote().apply {
                val category = CategoryEntity("remote", "Incoming category")
                changes += SyncChange(1, 2, 1, SyncWire.encode(category))
                changes += SyncChange(2, 2, 1, SyncWire.encode(existing.copy(id = "remote-book")))
            }

            val engine = engine(db, remote)
            assertEquals(SyncRun.DONE, engine.run())
            assertEquals(existing, db.personalDao().libraryItem(existing.id))
            assertNull(db.personalDao().libraryItem("remote-book"))
            assertTrue(db.personalDao().categories().isEmpty())
            assertEquals(2L, db.syncDao().binding()?.scannedCursor)
            assertEquals(0L, db.syncDao().binding()?.appliedCursor)
            assertEquals(SyncState.CONFLICT, engine.status().state)
        }
    }

    @Test
    fun isolatedKeystoreSessionCanBeRestoredByANewStore() = runBlocking {
        val fixture = "poros-sync-fixture-${UUID.randomUUID()}"
        val directory = File(context.cacheDir, fixture).apply { check(mkdir()) }
        val alias = "${context.packageName}.$fixture"
        val isolated = object : ContextWrapper(context) {
            override fun getPackageName() = alias
            override fun getNoBackupFilesDir() = directory
        }
        val connection = CloudConnection(
            "test-origin", UUID.randomUUID().toString(), "fixture@poros.test",
            UUID.randomUUID().toString(), "Fixture",
        )
        val refresh = "r".repeat(43)
        try {
            KeystoreCloudStorage(isolated).write(StoredCloudSession(connection, refresh))
            val restored = KeystoreCloudStorage(isolated).read()
            assertEquals(connection, restored.lastConnection)
            assertTrue(refresh == restored.refreshToken)
            assertFalse(File(directory, "poros-cloud-session").readBytes().toString(Charsets.ISO_8859_1)
                .contains(refresh))
        } finally {
            KeyStore.getInstance("AndroidKeyStore").apply {
                load(null)
                deleteEntry("$alias.cloud-session.v1")
            }
            directory.deleteRecursively()
        }
        Unit
    }

    private class FakeSyncRemote : SyncRemote {
        var offline = false
        var loseOneReceipt = false
        var firstPush: String? = null
        var retriedPush: String? = null
        var pageSize = 10
        val changes = mutableListOf<SyncChange>()
        private val receipts = mutableMapOf<String, SyncReceipt>()

        override suspend fun push(body: JsonObject): List<SyncReceipt> {
            val operations = body.getAsJsonArray("operations").map { it.asJsonObject }
            val commit = changes.size.toLong() + operations.size
            val result = operations.map {
                val id = it.get("operationId").asString
                receipts[id]?.also { retriedPush = body.toString() } ?: run {
                    val key = SyncKey(SyncKind.parse(it.get("kind").asString), it.get("id").asString)
                    val data = it.get("data")?.asJsonObject
                    val revision = (changes.lastOrNull { change -> change.record.key == key }?.revision ?: 0) + 1
                    val cursor = changes.size.toLong() + 1
                    changes += SyncChange(cursor, commit, revision, SyncRecord(key, data))
                    SyncReceipt(id, revision, cursor).also { receipt -> receipts[id] = receipt }
                }
            }
            if (loseOneReceipt) {
                loseOneReceipt = false
                firstPush = body.toString()
                throw CloudFailure(CloudProblem.TIMEOUT)
            }
            return result
        }

        override suspend fun pull(after: Long, through: Long?): SyncPage {
            if (offline) throw CloudFailure(CloudProblem.OFFLINE)
            val limit = through ?: changes.size.toLong()
            val page = changes.filter { it.cursor > after && it.cursor <= limit }.take(pageSize)
            val cursor = page.lastOrNull()?.cursor ?: after
            return SyncPage(cursor, limit, cursor < limit, page)
        }

        override suspend fun summary(): DatasetSummary {
            val latest = changes.associateBy { it.record.key }.values
                .filter { it.record.data != null }
            return DatasetSummary(changes.size.toLong(), DatasetCounts.from(
                latest.groupingBy { it.record.key.kind }.eachCount(),
            ))
        }
    }
}
