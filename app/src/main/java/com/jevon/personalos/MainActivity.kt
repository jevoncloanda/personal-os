package com.jevon.personalos

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.jevon.personalos.today.TodayViewModel
import com.jevon.personalos.ui.PersonalOsApp
import com.jevon.personalos.ui.PersonalOsTheme
import androidx.compose.runtime.*
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.launch
import android.content.Intent
import com.jevon.personalos.schedule.RecordTarget
import com.jevon.personalos.alerts.recordTarget

class MainActivity : ComponentActivity() {
    private var record by mutableStateOf<RecordTarget?>(null)
    private var widgetDestination by mutableStateOf<String?>(null)
    private var widgetQuickReturn by mutableStateOf(false)
    private fun readWidgetDestination(intent: Intent?): String? =
        intent?.getStringExtra("widgetDestination")?.takeIf {
            it in setOf("today", "money-budgets", "schedule", "subscriptions", "new-reminder", "new-event")
        }
    private fun readWidgetQuickReturn(intent: Intent?): Boolean =
        intent?.getBooleanExtra("widgetQuickReturn", false) == true
    private fun readTarget(intent:Intent?)=intent?.recordTarget()
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        record = readTarget(intent)
        widgetDestination = readWidgetDestination(intent)
        widgetQuickReturn = readWidgetQuickReturn(intent)
    }
    override fun onResume() {
        super.onResume()
        val app = application as PersonalOsApplication
        lifecycleScope.launch { app.alerts.reconcile() }
        lifecycleScope.launch { app.syncWork.schedule() }
    }
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        record=readTarget(intent)
        widgetDestination = readWidgetDestination(intent)
        widgetQuickReturn = readWidgetQuickReturn(intent)
        setContent {
            val model: TodayViewModel = viewModel()
            val settings = model.settings.collectAsStateWithLifecycle().value
            PersonalOsTheme(settings) {
                PersonalOsApp(
                    model = model,
                    settings = settings,
                    externalTarget = record,
                    externalDestination = widgetDestination,
                    externalQuickReturn = widgetQuickReturn,
                    onReturnToLauncher = { moveTaskToBack(true) },
                ) {
                    record = null
                    widgetDestination = null
                    widgetQuickReturn = false
                    intent?.removeExtra("widgetDestination")
                    intent?.removeExtra("widgetQuickReturn")
                }
            }
        }
    }
}
