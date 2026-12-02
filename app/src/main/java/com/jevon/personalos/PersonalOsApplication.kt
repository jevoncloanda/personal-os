package com.jevon.personalos

import android.app.Application
import android.os.SystemClock
import androidx.room.Room
import com.jevon.personalos.data.PersonalDatabase
import com.jevon.personalos.data.SettingsStore
import com.jevon.personalos.cloud.CloudEnvironment
import com.jevon.personalos.cloud.CloudHttpApi
import com.jevon.personalos.cloud.CloudSessions
import com.jevon.personalos.cloud.KeystoreCloudStorage
import com.jevon.personalos.sync.SyncAuthorization
import com.jevon.personalos.sync.DatasetLinking
import com.jevon.personalos.sync.SyncEngine
import com.jevon.personalos.sync.SyncWork
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.flow.catch
import androidx.glance.appwidget.updateAll

class PersonalOsApplication : Application() {
    internal val syncWork by lazy { SyncWork(this) }
    private val syncAuthorization by lazy {
        SyncAuthorization { binding, action -> cloudSessions.authorizeSync(binding, action) }
    }
    internal val syncEngine by lazy { SyncEngine(database, syncAuthorization) }
    internal val datasetLinking by lazy { DatasetLinking(database, syncAuthorization) }
    internal val cloudSessions by lazy {
        val environment = if (BuildConfig.DEBUG) {
            CloudEnvironment.DEVELOPMENT
        } else {
            CloudEnvironment.PRODUCTION
        }
        val api = BuildConfig.POROS_CLOUD_URL.takeIf { it.isNotEmpty() }?.let {
            CloudHttpApi(it, environment)
        }
        CloudSessions(
            api, KeystoreCloudStorage(this), SystemClock::elapsedRealtime,
        )
    }
    val quickExpenses by lazy { com.jevon.personalos.widget.QuickExpenseStore(this) }
    val quickExpenseRecorder by lazy {
        com.jevon.personalos.widget.QuickExpenseRecorder(database, quickExpenses)
    }
    val alerts by lazy { com.jevon.personalos.alerts.LocalAlerts(this,database) }
    private val alertScope=kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.SupervisorJob()+kotlinx.coroutines.Dispatchers.IO)
    @OptIn(kotlinx.coroutines.FlowPreview::class)
    override fun onCreate() {
        super.onCreate()
        alerts.createChannels()
        alertScope.launchAlerts()
        syncWork.observe(alertScope)
        com.jevon.personalos.widget.DashboardRefresh.observe(this, alertScope)
        alertScope.launch {
            database.invalidationTracker.createFlow("accounts", "categories", "entries")
                .debounce(200)
                .collect {
                    try {
                        com.jevon.personalos.widget.QuickExpenseWidget().updateAll(this@PersonalOsApplication)
                    } catch (error: kotlinx.coroutines.CancellationException) {
                        throw error
                    } catch (_: Exception) {
                        // Launcher updates can be retried by its refresh action or next database change.
                    }
                }
        }
    }
    @OptIn(kotlinx.coroutines.FlowPreview::class)
    private fun kotlinx.coroutines.CoroutineScope.launchAlerts() = launch {
        database.invalidationTracker.createFlow("events","reminders","reminder_completions","alert_preferences","subscriptions","subscription_payments")
            .debounce(150).catch { alerts.reconcile() }.collect { alerts.reconcile() }
    }
    val database by lazy {
        Room.databaseBuilder(this, PersonalDatabase::class.java, "personal-os.db").addMigrations(PersonalDatabase.MIGRATION_1_2, PersonalDatabase.MIGRATION_2_3, PersonalDatabase.MIGRATION_3_4, PersonalDatabase.MIGRATION_4_5).build()
    }
    val settings by lazy { SettingsStore(this) }
}
