package com.jevon.personalos.cloud

import com.google.gson.JsonObject
import com.jevon.personalos.sync.DatasetSummary
import com.jevon.personalos.sync.SyncPage
import com.jevon.personalos.sync.SyncReceipt
import java.time.Instant

internal enum class CloudEnvironment(val wireValue: String) {
    DEVELOPMENT("development"),
    PRODUCTION("production"),
}

internal enum class CloudProblem {
    OFFLINE,
    TIMEOUT,
    UNAUTHORIZED,
    REGISTRATION_CLOSED,
    REGISTRATION_FAILED,
    INVALID_REQUEST,
    DEVICE_MISSING,
    RATE_LIMITED,
    SERVER,
    WRONG_ENVIRONMENT,
    SESSION_ENDED,
    REFRESH_INTERRUPTED,
    STORAGE,
    UNAVAILABLE,
}

internal class CloudFailure(
    val problem: CloudProblem,
    val retryAfterSeconds: Int? = null,
) : Exception()

internal class CloudTokens(
    val accessToken: String,
    val refreshToken: String,
    val expiresIn: Int,
    val deviceId: String,
)

internal data class CloudCapabilities(
    val environment: CloudEnvironment,
    val registrationAllowed: Boolean,
    val calendarSubscriptions: Boolean = false,
)

internal data class CalendarOptions(
    val includeEvents: Boolean,
    val includeReminders: Boolean,
    val includeRenewals: Boolean,
)

internal class CalendarSubscription(val options: CalendarOptions, val feedUrl: String?) {
    val enabled get() = feedUrl != null
}

internal data class CloudUser(val id: String, val email: String)

internal data class CloudDevice(
    val id: String,
    val deviceName: String,
    val lastUsedAt: Instant,
    val expiresAt: Instant,
    val current: Boolean,
)

internal data class CloudConnection(
    val origin: String,
    val userId: String,
    val email: String,
    val deviceId: String,
    val deviceName: String,
)

internal interface CloudGateway {
    val origin: String
    val environment: CloudEnvironment
    suspend fun capabilities(): CloudCapabilities
    suspend fun login(email: String, password: String, deviceName: String): CloudTokens
    suspend fun register(email: String, password: String, deviceName: String): CloudTokens
    suspend fun refresh(refreshToken: String): CloudTokens
    suspend fun logout(accessToken: String)
    suspend fun currentUser(accessToken: String): CloudUser
    suspend fun devices(accessToken: String): List<CloudDevice>
    suspend fun revokeDevice(accessToken: String, deviceId: String)
}

internal interface CloudSyncGateway : CloudGateway {
    suspend fun push(accessToken: String, body: JsonObject): List<SyncReceipt>
    suspend fun pull(accessToken: String, after: Long, through: Long?): SyncPage
    suspend fun summary(accessToken: String): DatasetSummary
}

internal interface CloudCalendarGateway : CloudGateway {
    suspend fun calendarSubscription(accessToken: String): CalendarSubscription
    suspend fun saveCalendar(accessToken: String, options: CalendarOptions): CalendarSubscription
    suspend fun regenerateCalendar(accessToken: String): CalendarSubscription
    suspend fun disableCalendar(accessToken: String): CalendarSubscription
}

internal class StoredCloudSession(
    val lastConnection: CloudConnection? = null,
    val refreshToken: String? = null,
    val requiresSignIn: Boolean = false,
)

internal interface CloudSessionStorage {
    suspend fun read(): StoredCloudSession
    suspend fun write(state: StoredCloudSession)
}
