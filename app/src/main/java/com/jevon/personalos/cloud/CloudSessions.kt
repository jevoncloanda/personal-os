package com.jevon.personalos.cloud

import com.google.gson.JsonObject
import com.jevon.personalos.sync.SyncBinding
import com.jevon.personalos.sync.SyncRemote
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

internal enum class CloudStatus { LOADING, UNAVAILABLE, DISCONNECTED, SIGN_IN_REQUIRED, SAVED, CONNECTED }
internal enum class CloudSignOut { LOCAL_ONLY, REMOTE_REVOKED }

internal data class CloudStatusState(
    val status: CloudStatus = CloudStatus.LOADING,
    val connection: CloudConnection? = null,
    val registrationAllowed: Boolean = false,
    val calendarSubscriptions: Boolean = false,
)

internal class CloudSessions(
    private val api: CloudGateway?,
    private val storage: CloudSessionStorage,
    private val elapsedMillis: () -> Long,
) {
    private class Access(val token: String, val expiresAt: Long)

    private val mutex = Mutex()
    private val mutableState = MutableStateFlow(CloudStatusState())
    val state = mutableState.asStateFlow()

    private var loaded = false
    private var saved = StoredCloudSession()
    private var access: Access? = null

    suspend fun checkConnection() = mutex.withLock {
        val cloud = load() ?: return@withLock
        showStoredConnection()
        val connection = mutableState.value.connection
        if (connection == null) {
            verifyEnvironment(cloud)
        } else {
            val user = authenticated(cloud, cloud::currentUser)
            if (user.id != connection.userId) expire(CloudProblem.SESSION_ENDED)
        }
    }

    suspend fun connect(email: String, password: String, name: String, create: Boolean): Boolean =
        mutex.withLock {
            val cloud = load() ?: throw CloudFailure(CloudProblem.UNAVAILABLE)
            if (saved.refreshToken != null) throw CloudFailure(CloudProblem.INVALID_REQUEST)
            val capabilities = verifyEnvironment(cloud)
            if (create && !capabilities.registrationAllowed) {
                throw CloudFailure(CloudProblem.REGISTRATION_CLOSED)
            }
            val tokens = if (create) cloud.register(email, password, name)
                else cloud.login(email, password, name)
            val user = cloud.currentUser(tokens.accessToken)
            val connection = CloudConnection(cloud.origin, user.id, user.email, tokens.deviceId, name)
            val switched = saved.lastConnection?.let {
                it.origin != cloud.origin || it.userId != user.id
            } ?: false
            withContext(NonCancellable) {
                persist(StoredCloudSession(connection, tokens.refreshToken))
                setAccess(tokens)
                showStoredConnection(verified = true)
            }
            switched
        }

    suspend fun devices(): List<CloudDevice> = mutex.withLock {
        val cloud = load() ?: throw CloudFailure(CloudProblem.UNAVAILABLE)
        authenticated(cloud, cloud::devices)
    }

    suspend fun revokeDevice(deviceId: String) = mutex.withLock {
        val cloud = load() ?: throw CloudFailure(CloudProblem.UNAVAILABLE)
        if (saved.lastConnection?.deviceId == deviceId) throw CloudFailure(CloudProblem.INVALID_REQUEST)
        authenticated(cloud) { cloud.revokeDevice(it, deviceId) }
    }

    suspend fun calendarRequest(
        request: suspend (CloudCalendarGateway, String) -> CalendarSubscription,
    ): CalendarSubscription = mutex.withLock {
        val cloud = load() as? CloudCalendarGateway ?: throw CloudFailure(CloudProblem.UNAVAILABLE)
        authenticated(cloud) { token ->
            if (!mutableState.value.calendarSubscriptions) throw CloudFailure(CloudProblem.UNAVAILABLE)
            request(cloud, token)
        }
    }

    internal suspend fun authorizeSync(binding: SyncBinding, action: suspend (SyncRemote) -> Unit) =
        mutex.withLock {
            val cloud = load() as? CloudSyncGateway ?: throw CloudFailure(CloudProblem.UNAVAILABLE)
            val connection = saved.lastConnection
            if (saved.refreshToken == null || connection == null || connection.userId != binding.userId ||
                connection.origin != binding.origin || cloud.origin != binding.origin
            ) {
                throw CloudFailure(CloudProblem.SESSION_ENDED)
            }
            action(object : SyncRemote {
                override suspend fun push(body: JsonObject) = authenticated(cloud) { cloud.push(it, body) }
                override suspend fun pull(after: Long, through: Long?) =
                    authenticated(cloud) { cloud.pull(it, after, through) }
                override suspend fun summary() = authenticated(cloud, cloud::summary)
            })
        }

    suspend fun signOut(): CloudSignOut = mutex.withLock {
        val cloud = load() ?: throw CloudFailure(CloudProblem.UNAVAILABLE)
        val connection = saved.lastConnection
        val refresh = saved.refreshToken
        val current = usableAccess()
        withContext(NonCancellable) {
            persist(StoredCloudSession(connection))
            access = null
            showStoredConnection()

            if (connection == null || refresh == null) return@withContext CloudSignOut.LOCAL_ONLY
            try {
                verifyEnvironment(cloud)
                if (current != null) {
                    try {
                        cloud.logout(current.token)
                        return@withContext CloudSignOut.REMOTE_REVOKED
                    } catch (error: CloudFailure) {
                        if (error.problem != CloudProblem.UNAUTHORIZED) throw error
                    }
                }
                val replacement = cloud.refresh(refresh)
                if (replacement.deviceId != connection.deviceId) {
                    return@withContext CloudSignOut.LOCAL_ONLY
                }
                cloud.logout(replacement.accessToken)
                CloudSignOut.REMOTE_REVOKED
            } catch (_: CloudFailure) {
                CloudSignOut.LOCAL_ONLY
            }
        }
    }

    private suspend fun load(): CloudGateway? {
        if (api == null) {
            mutableState.value = CloudStatusState(CloudStatus.UNAVAILABLE)
            return null
        }
        if (!loaded) {
            saved = try {
                storage.read()
            } catch (error: CloudFailure) {
                mutableState.value = CloudStatusState(CloudStatus.DISCONNECTED)
                throw error
            }
            if (saved.refreshToken != null && saved.lastConnection?.origin != api.origin) {
                persist(StoredCloudSession(saved.lastConnection, requiresSignIn = true))
            }
            loaded = true
            showStoredConnection()
        }
        return api
    }

    private suspend fun verifyEnvironment(cloud: CloudGateway): CloudCapabilities {
        val capabilities = try {
            cloud.capabilities().also {
                if (it.environment != cloud.environment) {
                    throw CloudFailure(CloudProblem.WRONG_ENVIRONMENT)
                }
            }
        } catch (error: CloudFailure) {
            mutableState.value = mutableState.value.copy(
                registrationAllowed = false, calendarSubscriptions = false,
            )
            throw error
        }
        mutableState.value = mutableState.value.copy(
            registrationAllowed = capabilities.registrationAllowed,
            calendarSubscriptions = capabilities.calendarSubscriptions,
        )
        return capabilities
    }

    private suspend fun <T> authenticated(cloud: CloudGateway, request: suspend (String) -> T): T {
        if (saved.refreshToken == null) throw CloudFailure(CloudProblem.SESSION_ENDED)
        showStoredConnection()
        verifyEnvironment(cloud)
        val cached = usableAccess()
        val token = cached ?: rotate(cloud)
        val result = try {
            request(token.token)
        } catch (error: CloudFailure) {
            if (error.problem != CloudProblem.UNAUTHORIZED) throw error
            if (cached == null) expire(CloudProblem.SESSION_ENDED)
            try {
                request(rotate(cloud).token)
            } catch (retryError: CloudFailure) {
                if (retryError.problem == CloudProblem.UNAUTHORIZED) expire(CloudProblem.SESSION_ENDED)
                throw retryError
            }
        }
        showStoredConnection(verified = true)
        return result
    }

    private suspend fun rotate(cloud: CloudGateway): Access = withContext(NonCancellable) {
        val previous = saved
        val refresh = previous.refreshToken ?: throw CloudFailure(CloudProblem.SESSION_ENDED)
        val connection = checkNotNull(previous.lastConnection)

        // The old token must be unavailable on disk before the request can consume it.
        persist(StoredCloudSession(connection, requiresSignIn = true))
        access = null
        val tokens = try {
            cloud.refresh(refresh)
        } catch (error: CloudFailure) {
            if (error.problem == CloudProblem.RATE_LIMITED) {
                // The backend's route rate limit returns 429 before running rotation.
                try {
                    persist(previous)
                } finally {
                    showStoredConnection()
                }
                throw error
            }
            showStoredConnection()
            val problem = if (error.problem == CloudProblem.UNAUTHORIZED) CloudProblem.SESSION_ENDED
                else CloudProblem.REFRESH_INTERRUPTED
            throw CloudFailure(problem)
        }
        if (tokens.deviceId != connection.deviceId || tokens.refreshToken == refresh) {
            showStoredConnection()
            throw CloudFailure(CloudProblem.REFRESH_INTERRUPTED)
        }
        try {
            persist(StoredCloudSession(connection, tokens.refreshToken))
        } catch (_: CloudFailure) {
            showStoredConnection()
            throw CloudFailure(CloudProblem.REFRESH_INTERRUPTED)
        }
        setAccess(tokens)
    }

    private suspend fun expire(problem: CloudProblem): Nothing = withContext(NonCancellable) {
        access = null
        persist(StoredCloudSession(saved.lastConnection, requiresSignIn = true))
        showStoredConnection()
        throw CloudFailure(problem)
    }

    private fun usableAccess(): Access? = access?.takeIf { elapsedMillis() < it.expiresAt }

    private fun setAccess(tokens: CloudTokens): Access {
        val seconds = tokens.expiresIn - minOf(tokens.expiresIn / 10, 30)
        return Access(tokens.accessToken, elapsedMillis() + seconds * 1_000L).also { access = it }
    }

    private suspend fun persist(value: StoredCloudSession) {
        storage.write(value)
        saved = value
    }

    private fun showStoredConnection(verified: Boolean = false) {
        val connection = saved.lastConnection.takeIf { saved.refreshToken != null }
        val status = when {
            connection != null && verified -> CloudStatus.CONNECTED
            connection != null -> CloudStatus.SAVED
            saved.requiresSignIn -> CloudStatus.SIGN_IN_REQUIRED
            else -> CloudStatus.DISCONNECTED
        }
        mutableState.value = mutableState.value.copy(status = status, connection = connection)
    }
}
