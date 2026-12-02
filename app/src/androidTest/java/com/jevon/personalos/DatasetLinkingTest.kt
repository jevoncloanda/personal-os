package com.jevon.personalos

import androidx.room.Room
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.google.gson.JsonObject
import com.jevon.personalos.cloud.CloudEnvironment
import com.jevon.personalos.cloud.CloudFailure
import com.jevon.personalos.cloud.CloudHttpApi
import com.jevon.personalos.cloud.CloudProblem
import com.jevon.personalos.cloud.CloudSessionStorage
import com.jevon.personalos.cloud.CloudSessions
import com.jevon.personalos.cloud.CloudSignOut
import com.jevon.personalos.cloud.StoredCloudSession
import com.jevon.personalos.data.AccountEntity
import com.jevon.personalos.data.BudgetEntity
import com.jevon.personalos.data.CategoryEntity
import com.jevon.personalos.data.EntryEntity
import com.jevon.personalos.data.EntryKind
import com.jevon.personalos.data.PersonalDatabase
import com.jevon.personalos.sync.DatasetLinking
import com.jevon.personalos.sync.LinkChoice
import com.jevon.personalos.sync.SyncAuthorization
import com.jevon.personalos.sync.SyncEngine
import com.jevon.personalos.sync.SyncRemote
import com.jevon.personalos.sync.SyncRun
import com.jevon.personalos.sync.SyncWire
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.time.LocalDate
import java.util.UUID

@RunWith(AndroidJUnit4::class)
class DatasetLinkingTest {
    private class SessionFixture : CloudSessionStorage {
        private var stored = StoredCloudSession()
        override suspend fun read() = stored
        override suspend fun write(state: StoredCloudSession) { stored = state }
    }

    @Test
    fun twoIsolatedClientsResumeLinkingAndResolveExpenseConflicts() = runBlocking {
        assumeTrue(InstrumentationRegistry.getArguments().getString("porosCloudFixture") == "true")
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val firstName = "poros-link-fixture-${UUID.randomUUID()}.db"
        fun openFirst() = Room.databaseBuilder(context, PersonalDatabase::class.java, firstName).build()
        var first = openFirst()
        val second = Room.inMemoryDatabaseBuilder(context, PersonalDatabase::class.java).build()
        val api = CloudHttpApi("http://127.0.0.1:3026", CloudEnvironment.DEVELOPMENT)
        val sessionA = CloudSessions(api, SessionFixture(), android.os.SystemClock::elapsedRealtime)
        val sessionB = CloudSessions(api, SessionFixture(), android.os.SystemClock::elapsedRealtime)
        val email = "${UUID.randomUUID()}@poros.test"
        val password = UUID.randomUUID().toString()
        val monthStart = LocalDate.of(2026, 1, 1).toEpochDay()
        val amount = EntryEntity(
            "expense", EntryKind.EXPENSE, 200, "IDR", monthStart + 1,
            fromAccountId = "cash", categoryId = "food",
        )
        val authorizationA = SyncAuthorization(sessionA::authorizeSync)
        val authorizationB = SyncAuthorization(sessionB::authorizeSync)
        try {
            sessionA.connect(email, password, "First fixture", create = true)
            val owner = checkNotNull(sessionA.state.value.connection)
            val dao = first.personalDao()
            dao.saveAccount(AccountEntity("cash", "Cash", "IDR", type = "CASH"), create = true)
            dao.saveCategory(CategoryEntity("food", "Food", "EXPENSE"), create = true)
            dao.saveBudget(
                BudgetEntity("month", "January", "IDR", 1000, monthStart, monthStart + 31, "food"),
                create = true,
            )
            dao.recordEntry(amount.copy(id = "older", amountMinor = 100))
            val initial = DatasetLinking(first, authorizationA).inspect(owner.origin, owner.userId)
            assertEquals(LinkChoice.UPLOAD, initial.choice)
            assertEquals(1, initial.local.entries)
            assertEquals(0, initial.cloud.total)
            assertNull(first.syncDao().binding())
            DatasetLinking(first, authorizationA).start(initial)

            var firstBody: String? = null
            val interrupted = SyncAuthorization { binding, action ->
                sessionA.authorizeSync(binding) { remote ->
                    action(object : SyncRemote by remote {
                        override suspend fun push(body: JsonObject) = remote.push(body).also {
                            if (firstBody == null) {
                                firstBody = body.toString()
                                throw CloudFailure(CloudProblem.TIMEOUT)
                            }
                        }
                    })
                }
            }
            assertEquals(SyncRun.RETRY, SyncEngine(first, interrupted).run())
            assertEquals(firstBody, first.syncDao().firstInitialBatch()?.body)
            // This local write completes while the server is waiting for the import to resume.
            dao.recordEntry(amount)
            assertEquals(amount, dao.findEntry(amount.id))
            assertEquals(1, first.syncDao().pendingCount())
            first.close()
            first = openFirst()
            val engineA = SyncEngine(first, authorizationA)
            assertEquals(SyncRun.DONE, engineA.run())
            assertNull(first.syncDao().initialization())

            sessionB.connect(email, password, "Second fixture", create = false)
            second.personalDao().ensureDefaultCategories()
            val download = DatasetLinking(second, authorizationB).inspect(owner.origin, owner.userId)
            assertEquals(LinkChoice.DOWNLOAD, download.choice)
            assertEquals(0, download.local.total)
            assertEquals(2, download.cloud.entries)
            DatasetLinking(second, authorizationB).start(download)
            val engineB = SyncEngine(second, authorizationB)
            assertEquals(SyncRun.DONE, engineB.run())
            assertEquals(2, second.personalDao().entryCount(monthStart, monthStart + 31))
            assertEquals(listOf("food"), second.personalDao().categories().map { it.id })
            assertEquals(700L, remaining(second, monthStart))

            first.personalDao().saveEntry(amount.copy(amountMinor = 220), create = false)
            second.personalDao().saveEntry(amount.copy(amountMinor = 230), create = false)
            assertEquals(SyncRun.DONE, engineA.run())
            assertEquals(SyncRun.DONE, engineB.run())
            val review = engineB.review(owner.origin, owner.userId).single()
            assertTrue(review.resolvable)
            assertEquals(220L, review.cloud?.amountMinor)
            assertEquals(230L, review.local?.amountMinor)
            val oldId = operation(second.syncDao().outboxGroup(checkNotNull(review.sequence))!!.body)
                .get("operationId").asString
            engineB.resolve(owner.origin, owner.userId, review, keepLocal = true)
            val replacement = operation(checkNotNull(second.syncDao().nextPush()).body)
            assertNotEquals(oldId, replacement.get("operationId").asString)
            assertEquals("2", replacement.get("expectedRevision").asString)
            assertEquals(SyncRun.DONE, engineB.run())
            assertEquals(SyncRun.DONE, engineA.run())
            assertEquals(670L, remaining(first, monthStart))

            first.personalDao().saveEntry(amount.copy(amountMinor = 240), create = false)
            second.personalDao().saveEntry(amount.copy(amountMinor = 250), create = false)
            assertEquals(SyncRun.DONE, engineA.run())
            assertEquals(SyncRun.DONE, engineB.run())
            engineB.resolve(owner.origin, owner.userId, engineB.review(owner.origin, owner.userId).single(),
                keepLocal = false)
            assertEquals(660L, remaining(second, monthStart))
            assertEquals(0, second.syncDao().pendingCount())

            assertEquals(CloudSignOut.REMOTE_REVOKED, sessionB.signOut())
            second.personalDao().saveEntry(amount.copy(amountMinor = 245), create = false)
            assertEquals(SyncRun.AUTHENTICATION_REQUIRED, engineB.run())
            assertEquals(1, second.syncDao().pendingCount())
            assertNotNull(second.syncDao().binding())
            sessionB.connect("${UUID.randomUUID()}@poros.test", UUID.randomUUID().toString(),
                "Different owner", create = true)
            val wrong = checkNotNull(sessionB.state.value.connection)
            assertEquals(SyncRun.AUTHENTICATION_REQUIRED, engineB.run())
            val wrongBinding = checkNotNull(second.syncDao().binding()).copy(userId = wrong.userId)
            sessionB.authorizeSync(wrongBinding) { remote ->
                assertEquals(0, remote.summary().counts.total)
            }
            val empty = Room.inMemoryDatabaseBuilder(context, PersonalDatabase::class.java).build()
            try {
                val linking = DatasetLinking(empty, authorizationB)
                val emptyReview = linking.inspect(wrong.origin, wrong.userId)
                assertEquals(LinkChoice.CONNECT, emptyReview.choice)
                linking.start(emptyReview)
                assertEquals(SyncRun.DONE, SyncEngine(empty, authorizationB).run())
                sessionB.authorizeSync(wrongBinding) { remote -> assertEquals(0L, remote.summary().cursor) }
            } finally {
                empty.close()
            }
            assertEquals(1, second.syncDao().pendingCount())
            assertEquals(owner.userId, second.syncDao().binding()?.userId)
            sessionB.signOut()
            sessionB.connect(email, password, "Second fixture", create = false)
            assertEquals(SyncRun.DONE, engineB.run())
            assertEquals(SyncRun.DONE, engineA.run())
            assertEquals(655L, remaining(first, monthStart))
            assertEquals(2, first.personalDao().entryCount(monthStart, monthStart + 31))
        } finally {
            try {
                sessionA.signOut()
                sessionB.signOut()
            } finally {
                first.close()
                second.close()
                context.deleteDatabase(firstName)
            }
        }
        Unit
    }

    private suspend fun remaining(db: PersonalDatabase, month: Long): Long {
        val projection = db.personalDao().budgetProjections(month, month + 31).single()
        return projection.budget.limitMinor - projection.spent
    }

    private fun operation(body: String) =
        SyncWire.objectValue(body).getAsJsonArray("operations").single().asJsonObject
}
