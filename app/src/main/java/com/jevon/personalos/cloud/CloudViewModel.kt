package com.jevon.personalos.cloud

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.jevon.personalos.sync.DatasetLinking
import com.jevon.personalos.sync.LinkReview
import com.jevon.personalos.sync.LinkUnavailable
import com.jevon.personalos.sync.SyncEngine
import com.jevon.personalos.sync.SyncRejected
import com.jevon.personalos.sync.SyncReviewItem
import com.jevon.personalos.sync.SyncStatus
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

internal data class CloudUiState(
    val busy: Boolean = false,
    val error: String? = null,
    val notice: String? = null,
    val showingDevices: Boolean = false,
    val devices: List<CloudDevice>? = null,
    val linkReview: LinkReview? = null,
    val conflicts: List<SyncReviewItem>? = null,
    val calendar: CalendarSubscription? = null,
)

internal class CloudViewModel(
    private val sessions: CloudSessions,
    private val linking: DatasetLinking?,
    private val engine: SyncEngine?,
    private val scheduleSync: suspend () -> Unit,
) : ViewModel() {
    val session = sessions.state
    private val mutableUi = MutableStateFlow(CloudUiState())
    val ui = mutableUi.asStateFlow()
    private val mutableSync = MutableStateFlow<SyncStatus?>(null)
    val sync = mutableSync.asStateFlow()

    init {
        checkConnection()
        if (engine != null) viewModelScope.launch {
            engine.observe().collect { mutableSync.value = it }
        }
    }

    fun checkConnection() = act { sessions.checkConnection() }

    fun connect(email: String, password: String, name: String, create: Boolean) = act {
        val switched = sessions.connect(email.trim(), password, name.trim(), create)
        val notice = if (switched) {
            "Signed in to a different cloud account. Your records stay on this device."
        } else null
        mutableUi.update { it.copy(notice = notice, showingDevices = false, devices = null, calendar = null) }
    }

    fun manageDevices() {
        if (mutableUi.value.busy) return
        if (mutableUi.value.showingDevices) {
            mutableUi.update { it.copy(showingDevices = false, error = null, notice = null) }
        } else {
            mutableUi.update { it.copy(showingDevices = true) }
            loadDevices()
        }
    }

    fun loadDevices() = act {
        val devices = sessions.devices()
        mutableUi.update { it.copy(devices = devices) }
    }

    fun revoke(deviceId: String) = act {
        val notice = try {
            sessions.revokeDevice(deviceId)
            "Device session revoked."
        } catch (error: CloudFailure) {
            if (error.problem != CloudProblem.DEVICE_MISSING) throw error
            "That device session has already ended."
        }
        mutableUi.update {
            it.copy(notice = notice, devices = it.devices?.filterNot { device -> device.id == deviceId })
        }
    }

    fun signOut() = act {
        val notice = when (sessions.signOut()) {
            CloudSignOut.REMOTE_REVOKED -> "Signed out here. The server revoked this device session."
            CloudSignOut.LOCAL_ONLY -> "Signed out here. Remote revocation is unconfirmed."
        }
        mutableUi.update {
            it.copy(
                notice = notice, showingDevices = false, devices = null, linkReview = null,
                conflicts = null, calendar = null,
            )
        }
    }

    fun loadCalendar() = updateCalendar { cloud, token -> cloud.calendarSubscription(token) }

    fun saveCalendar(options: CalendarOptions) =
        updateCalendar { cloud, token -> cloud.saveCalendar(token, options) }

    fun regenerateCalendar() = updateCalendar { cloud, token -> cloud.regenerateCalendar(token) }

    fun disableCalendar() = updateCalendar { cloud, token -> cloud.disableCalendar(token) }

    private fun updateCalendar(request: suspend (CloudCalendarGateway, String) -> CalendarSubscription) = act {
        val subscription = sessions.calendarRequest(request)
        mutableUi.update { it.copy(calendar = subscription) }
    }

    fun inspectLink() = act {
        val connection = connectedAccount()
        mutableUi.update { it.copy(linkReview = null) }
        val review = checkNotNull(linking).inspect(connection.origin, connection.userId)
        mutableUi.update { it.copy(linkReview = review) }
    }

    fun startLink(review: LinkReview) = act {
        checkNotNull(linking).start(review)
        mutableUi.update { it.copy(linkReview = null) }
        scheduleSync()
    }

    fun syncNow() = act {
        connectedAccount()
        scheduleSync()
    }

    fun reviewConflicts() = act {
        val connection = connectedAccount()
        val items = checkNotNull(engine).review(connection.origin, connection.userId)
        mutableUi.update { it.copy(conflicts = items) }
    }

    fun deferReview() {
        mutableUi.update { it.copy(conflicts = null) }
    }

    fun resolve(item: SyncReviewItem, keepLocal: Boolean) = act {
        val connection = connectedAccount()
        val syncEngine = checkNotNull(engine)
        syncEngine.resolve(connection.origin, connection.userId, item, keepLocal)
        val items = syncEngine.review(connection.origin, connection.userId)
        mutableUi.update {
            it.copy(
                conflicts = items,
                notice = if (keepLocal) "Local change queued for sync." else "Cloud version saved on this device.",
            )
        }
        scheduleSync()
    }

    private fun connectedAccount() = session.value.connection
        ?: throw CloudFailure(CloudProblem.SESSION_ENDED)

    private fun act(action: suspend () -> Unit) {
        if (mutableUi.value.busy) return
        mutableUi.update { it.copy(busy = true, error = null, notice = null) }
        viewModelScope.launch {
            try {
                action()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                val description = when (error) {
                    is CloudFailure -> message(error)
                    is LinkUnavailable -> error.reason
                    is SyncRejected -> "Cloud setup is already in progress. Resume it on the device that started it."
                    else -> "Poros couldn't complete this action. Your local records are available."
                }
                mutableUi.update { it.copy(error = description) }
            } finally {
                mutableUi.update { it.copy(busy = false) }
            }
        }
    }

    private fun message(error: CloudFailure) = when (error.problem) {
        CloudProblem.OFFLINE -> "Poros Cloud is unreachable. You can keep using your local records."
        CloudProblem.TIMEOUT -> "The connection timed out. Try again."
        CloudProblem.UNAUTHORIZED -> "Email or password is incorrect."
        CloudProblem.REGISTRATION_CLOSED -> "This server has closed account creation."
        CloudProblem.REGISTRATION_FAILED -> "Account creation failed. Try signing in with that email."
        CloudProblem.INVALID_REQUEST -> "Check your details and try again."
        CloudProblem.DEVICE_MISSING -> "That device session has already ended."
        CloudProblem.RATE_LIMITED -> error.retryAfterSeconds?.let { "Too many requests. Try again in $it seconds." }
            ?: "Too many requests. Wait a moment and try again."
        CloudProblem.SERVER -> "Poros Cloud returned an unexpected response. Try again later."
        CloudProblem.WRONG_ENVIRONMENT -> "This server belongs to a different Poros Cloud environment."
        CloudProblem.SESSION_ENDED -> "Your device session has ended. Sign in again."
        CloudProblem.REFRESH_INTERRUPTED -> "Session renewal was interrupted. Sign in again to reconnect."
        CloudProblem.STORAGE -> "Secure session storage is unavailable. Try again before closing this screen."
        CloudProblem.UNAVAILABLE -> "Cloud connection is unavailable in this build."
    }
}
