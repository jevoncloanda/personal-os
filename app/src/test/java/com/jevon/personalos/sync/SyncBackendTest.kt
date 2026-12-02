package com.jevon.personalos.sync

import com.google.gson.JsonArray
import com.google.gson.JsonNull
import com.google.gson.JsonObject
import com.jevon.personalos.cloud.CloudEnvironment
import com.jevon.personalos.cloud.CloudHttpApi
import com.jevon.personalos.cloud.CloudProblem
import com.jevon.personalos.cloud.CloudSessions
import com.jevon.personalos.cloud.MemoryCloudStorage
import com.jevon.personalos.cloud.expectCloudFailure
import com.jevon.personalos.data.AccountEntity
import com.jevon.personalos.data.EntryEntity
import com.jevon.personalos.data.EntryKind
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.util.UUID

class SyncBackendTest {
    @Test
    fun androidTransportRetriesAnAtomicGroupAndChecksTheBoundUserBeforeRequests() = runBlocking {
        assumeTrue(System.getenv("POROS_SYNC_INTEGRATION") == "true")
        val api = CloudHttpApi("http://127.0.0.1:3026", CloudEnvironment.DEVELOPMENT)
        val sessions = CloudSessions(api, MemoryCloudStorage()) { 0L }
        sessions.connect("${UUID.randomUUID()}@poros.test", UUID.randomUUID().toString(), "Sync test", true)
        val user = checkNotNull(sessions.state.value.connection)
        val binding = SyncBinding(datasetId = "disposable", origin = user.origin, userId = user.userId)
        try {
            expectCloudFailure(CloudProblem.SESSION_ENDED) {
                sessions.authorizeSync(binding.copy(userId = UUID.randomUUID().toString())) {
                    throw AssertionError("Wrong account received a sync transport")
                }
            }
            val account = AccountEntity("cash", "Cash", "IDR", type = "CASH")
            val entry = EntryEntity("entry", EntryKind.EXPENSE, 9_007_199_254_740_993, "IDR", 20484, "cash")
            val operations = JsonArray()
            listOf(account, entry).map(SyncWire::encode).forEach { record ->
                operations.add(putDraft(record, true).body.apply {
                    addProperty("operationId", UUID.randomUUID().toString())
                    addProperty("kind", record.key.kind.wire)
                    addProperty("id", record.key.id)
                    add("expectedRevision", JsonNull.INSTANCE)
                })
            }
            val body = JsonObject().apply { add("operations", operations) }
            sessions.authorizeSync(binding) { remote ->
                assertEquals(0, remote.summary().counts.total)
                val receipts = remote.push(body)
                assertEquals(receipts, remote.push(SyncWire.objectValue(body.toString())))
                val summary = remote.summary()
                assertEquals(1, summary.counts.entries)
                assertEquals(2L, summary.cursor)
                val page = remote.pull(0, null)
                assertFalse(page.more)
                assertEquals(2L, page.cursor)
                assertEquals(listOf(2L, 2L), page.changes.map { it.commitCursor })
                assertEquals(entry, SyncWire.decode(page.changes.last().record))
            }
        } finally {
            sessions.signOut()
        }
        Unit
    }
}
