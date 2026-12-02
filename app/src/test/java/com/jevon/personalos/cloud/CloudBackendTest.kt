package com.jevon.personalos.cloud

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.util.UUID

class CloudBackendTest {
    @Test
    fun devConnectionRestoresAndManagesRealDeviceSessions() = runBlocking {
        assumeTrue(System.getenv("POROS_CLOUD_INTEGRATION") == "true")
        val api = CloudHttpApi("http://127.0.0.1:3026", CloudEnvironment.DEVELOPMENT)
        val email = "${UUID.randomUUID()}@poros.test"
        val password = UUID.randomUUID().toString()
        val storage = MemoryCloudStorage()
        val initial = CloudSessions(api, storage) { 0L }
        initial.checkConnection()
        assertTrue(initial.state.value.registrationAllowed)
        assertFalse(initial.connect(email, password, "Test phone", create = true))
        val identity = checkNotNull(initial.state.value.connection)
        val firstRefresh = storage.value.refreshToken

        val restored = CloudSessions(api, storage) { 0L }
        restored.checkConnection()
        assertEquals(identity, restored.state.value.connection)
        assertNotEquals(firstRefresh, storage.value.refreshToken)

        val otherStorage = MemoryCloudStorage()
        val other = CloudSessions(api, otherStorage) { 0L }
        assertFalse(other.connect(email, password, "Test secondary device", create = false))
        val devices = restored.devices()
        assertEquals(identity.deviceId, devices.single { it.current }.id)
        val secondary = devices.single { !it.current }
        assertEquals("Test secondary device", secondary.deviceName)
        restored.revokeDevice(secondary.id)
        expectCloudFailure(CloudProblem.SESSION_ENDED) { other.checkConnection() }
        assertNull(otherStorage.value.refreshToken)
        assertEquals(listOf(identity.deviceId), restored.devices().map { it.id })
        assertEquals(CloudSignOut.REMOTE_REVOKED, restored.signOut())
        assertNull(storage.value.refreshToken)
        assertEquals(identity.userId, storage.value.lastConnection?.userId)
    }
}
