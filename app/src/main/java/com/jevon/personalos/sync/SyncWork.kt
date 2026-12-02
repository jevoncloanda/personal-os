package com.jevon.personalos.sync

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.jevon.personalos.PersonalOsApplication
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import java.util.concurrent.TimeUnit

internal class SyncWork(private val app: PersonalOsApplication) {
    @OptIn(FlowPreview::class)
    fun observe(scope: CoroutineScope) {
        scope.launch {
            schedule()
            var newest = 0L
            app.database.syncDao().observeOutboxSequence().debounce(250).collect { sequence ->
                if (sequence != null && sequence > newest) {
                    newest = sequence
                    schedule(append = true)
                }
            }
        }
        scope.launch {
            app.cloudSessions.state.map { state ->
                state.connection?.let { it.userId to it.origin }
            }.distinctUntilChanged().collect { identity ->
                val binding = if (identity != null) app.database.syncDao().binding() else null
                if (binding != null && identity == (binding.userId to binding.origin)) {
                    schedule(append = true)
                }
            }
        }
    }

    /** Also used for foreground and internal manual requests. */
    suspend fun schedule(append: Boolean = false) {
        if (!app.database.syncDao().syncBound()) return
        val request = OneTimeWorkRequestBuilder<PorosSyncWorker>()
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .build()
        val policy = if (append) ExistingWorkPolicy.APPEND_OR_REPLACE else ExistingWorkPolicy.KEEP
        WorkManager.getInstance(app).enqueueUniqueWork("poros-cloud-sync", policy, request)
    }
}

class PorosSyncWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val app = applicationContext as PersonalOsApplication
        return when (app.syncEngine.run()) {
            SyncRun.DONE, SyncRun.AUTHENTICATION_REQUIRED -> Result.success()
            SyncRun.RETRY -> if (runAttemptCount < 3) Result.retry() else Result.success()
            SyncRun.MORE -> {
                app.syncWork.schedule(append = true)
                Result.success()
            }
        }
    }
}
