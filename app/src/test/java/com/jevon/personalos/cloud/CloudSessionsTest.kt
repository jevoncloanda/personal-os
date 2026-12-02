package com.jevon.personalos.cloud

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

internal class MemoryCloudStorage(var value: StoredCloudSession = StoredCloudSession()) : CloudSessionStorage {
    override suspend fun read() = value
    override suspend fun write(state: StoredCloudSession) { value = state }
}

private class TestCloud : CloudGateway {
    override val origin = "development|http://127.0.0.1:3026"
    override val environment = CloudEnvironment.DEVELOPMENT
    var reportedEnvironment = environment
    var registrationAllowed = true
    var capabilityFailure: CloudFailure? = null
    var refreshCount = 0
    var loginCount = 0
    var logoutCount = 0
    var user = CloudUser("user-a", "alice@poros.test")
    var onRefresh: suspend (String) -> CloudTokens = { newTokens }
    var onDevices: (String) -> Unit = {}

    override suspend fun capabilities(): CloudCapabilities {
        capabilityFailure?.let { throw it }
        return CloudCapabilities(reportedEnvironment, registrationAllowed)
    }

    override suspend fun login(email: String, password: String, deviceName: String): CloudTokens {
        loginCount++
        return newTokens
    }

    override suspend fun register(email: String, password: String, deviceName: String) =
        login(email, password, deviceName)

    override suspend fun refresh(refreshToken: String): CloudTokens {
        refreshCount++
        return onRefresh(refreshToken)
    }

    override suspend fun logout(accessToken: String) { logoutCount++ }
    override suspend fun currentUser(accessToken: String) = user

    override suspend fun devices(accessToken: String): List<CloudDevice> {
        onDevices(accessToken)
        return emptyList()
    }

    override suspend fun revokeDevice(accessToken: String, deviceId: String) {}

    fun saved() = StoredCloudSession(
        CloudConnection(origin, user.id, user.email, "device-a", "Phone"), "existing-refresh",
    )

    private val newTokens get() = CloudTokens("new-access", "new-refresh", 600, "device-a")
}

internal suspend fun expectCloudFailure(problem: CloudProblem, block: suspend () -> Unit) {
    try {
        block()
        throw AssertionError("Expected cloud failure ${problem.name}")
    } catch (error: CloudFailure) {
        assertEquals(problem, error.problem)
    }
}

class CloudSessionsTest {
    @Test
    fun concurrentRestorePersistsRotationBeforeEitherRequestUsesTheNewAccessToken() = runBlocking {
        val api = TestCloud()
        val storage = MemoryCloudStorage(api.saved())
        val sessions = CloudSessions(api, storage) { 0L }
        val entered = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        api.onRefresh = { token ->
            assertEquals("existing-refresh", token)
            assertNull(storage.value.refreshToken)
            assertTrue(storage.value.requiresSignIn)
            entered.complete(Unit)
            release.await()
            CloudTokens("new-access", "new-refresh", 600, "device-a")
        }
        api.onDevices = { token ->
            assertEquals("new-access", token)
            assertEquals("new-refresh", storage.value.refreshToken)
            assertFalse(storage.value.requiresSignIn)
        }

        val first = async { sessions.devices() }
        try {
            withTimeout(3_000) { entered.await() }
            val second = async { sessions.devices() }
            release.complete(Unit)
            first.await()
            second.await()
        } finally {
            release.complete(Unit)
        }
        assertEquals(1, api.refreshCount)
        assertEquals(CloudStatus.CONNECTED, sessions.state.value.status)
    }

    @Test
    fun anOfflinePreflightPreservesTheSessionButAnAmbiguousRotationRequiresSignInAfterRestart() = runBlocking {
        val api = TestCloud()
        val storage = MemoryCloudStorage(api.saved())
        val sessions = CloudSessions(api, storage) { 0L }
        api.capabilityFailure = CloudFailure(CloudProblem.OFFLINE)
        expectCloudFailure(CloudProblem.OFFLINE) { sessions.checkConnection() }
        assertEquals("existing-refresh", storage.value.refreshToken)
        assertEquals(CloudStatus.SAVED, sessions.state.value.status)

        api.capabilityFailure = null
        api.onRefresh = { throw CloudFailure(CloudProblem.TIMEOUT) }
        expectCloudFailure(CloudProblem.REFRESH_INTERRUPTED) { sessions.checkConnection() }
        assertNull(storage.value.refreshToken)
        val restored = CloudSessions(api, storage) { 0L }
        restored.checkConnection()
        assertEquals(CloudStatus.SIGN_IN_REQUIRED, restored.state.value.status)
        assertEquals(1, api.refreshCount)
    }

    @Test
    fun explicitRateLimitKeepsTheUnconsumedRefreshToken() = runBlocking {
        val api = TestCloud()
        val storage = MemoryCloudStorage(api.saved())
        val sessions = CloudSessions(api, storage) { 0L }
        api.onRefresh = { throw CloudFailure(CloudProblem.RATE_LIMITED, 30) }
        expectCloudFailure(CloudProblem.RATE_LIMITED) { sessions.checkConnection() }
        assertEquals("existing-refresh", storage.value.refreshToken)
        assertEquals(CloudStatus.SAVED, sessions.state.value.status)
        assertEquals(1, api.refreshCount)
    }

    @Test
    fun wrongEnvironmentAndClosedSignupStopBeforeSendingCredentials() = runBlocking {
        val api = TestCloud()
        val sessions = CloudSessions(api, MemoryCloudStorage()) { 0L }
        api.reportedEnvironment = CloudEnvironment.PRODUCTION
        expectCloudFailure(CloudProblem.WRONG_ENVIRONMENT) {
            sessions.connect("alice@poros.test", "test-password", "Phone", create = false)
        }
        api.reportedEnvironment = CloudEnvironment.DEVELOPMENT
        api.registrationAllowed = false
        expectCloudFailure(CloudProblem.REGISTRATION_CLOSED) {
            sessions.connect("alice@poros.test", "test-password", "Phone", create = true)
        }
        assertFalse(sessions.state.value.registrationAllowed)
        assertEquals(0, api.loginCount)
    }

    @Test
    fun offlineSignOutRemovesCredentialsAndRetainsThePreviousIdentityForExplicitLinking() = runBlocking {
        val api = TestCloud()
        val storage = MemoryCloudStorage(api.saved())
        val sessions = CloudSessions(api, storage) { 0L }
        api.capabilityFailure = CloudFailure(CloudProblem.OFFLINE)
        assertEquals(CloudSignOut.LOCAL_ONLY, sessions.signOut())
        assertNull(storage.value.refreshToken)
        assertNotNull(storage.value.lastConnection)
        assertEquals("user-a", storage.value.lastConnection?.userId)
        assertEquals(CloudStatus.DISCONNECTED, sessions.state.value.status)
        assertEquals(0, api.refreshCount)
        assertEquals(0, api.logoutCount)

        api.capabilityFailure = null
        api.user = CloudUser("user-b", "bob@poros.test")
        assertTrue(sessions.connect("bob@poros.test", "test-password", "Phone", create = false))
        assertEquals("user-b", sessions.state.value.connection?.userId)
    }
}
