package com.jevon.personalos.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.os.PersistableBundle
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.jevon.personalos.cloud.CloudUiState
import com.jevon.personalos.cloud.CloudViewModel

private enum class CalendarChange { REGENERATE, DISABLE }

@Composable
internal fun CloudCalendarCard(userId: String, ui: CloudUiState, model: CloudViewModel) {
    val context = LocalContext.current
    var expanded by remember(userId) { mutableStateOf(false) }
    val current = ui.calendar
    var choice by remember(userId, current) { mutableStateOf(current?.options) }
    var confirm by remember(userId, current) { mutableStateOf<CalendarChange?>(null) }
    var copied by remember(userId, current) { mutableStateOf(false) }

    PorosCard(verticalSpacing = 12.dp) {
        CloudHeading("Calendar integration")
        CloudDetail("Subscribe in another calendar app. Anyone with the private URL can read the records you include.")
        if (!expanded) {
            OutlinedButton(
                onClick = { expanded = true; model.loadCalendar() },
                enabled = !ui.busy,
                modifier = Modifier.fillMaxWidth(),
            ) { Text("Manage calendar subscription") }
        } else if (current == null) {
            if (ui.busy) CloudDetail("Loading calendar settings…")
            else TextButton(onClick = model::loadCalendar) { Text("Retry calendar settings") }
        } else {
            CloudDetail(if (current.enabled) "Subscription enabled" else "Subscription disabled")
            val options = choice ?: current.options
            CalendarToggle("Events", options.includeEvents, !ui.busy) {
                choice = options.copy(includeEvents = it)
            }
            CalendarToggle("Reminders", options.includeReminders, !ui.busy) {
                choice = options.copy(includeReminders = it)
            }
            CalendarToggle("Subscription renewals", options.includeRenewals, !ui.busy) {
                choice = options.copy(includeRenewals = it)
            }
            if (!current.enabled || options != current.options) {
                Button(
                    onClick = { model.saveCalendar(options) },
                    enabled = !ui.busy,
                    modifier = Modifier.fillMaxWidth(),
                ) { Text(if (current.enabled) "Save calendar settings" else "Enable calendar subscription") }
            }
            current.feedUrl?.let { url ->
                OutlinedButton(
                    onClick = {
                        val clip = ClipData.newPlainText("Poros calendar subscription", url)
                        clip.description.extras = PersistableBundle().apply {
                            // Android 13 recognizes this key and hides the clipboard preview.
                            putBoolean("android.content.extra.IS_SENSITIVE", true)
                        }
                        context.getSystemService(ClipboardManager::class.java).setPrimaryClip(clip)
                        copied = true
                    },
                    enabled = !ui.busy,
                    modifier = Modifier.fillMaxWidth(),
                ) { Text("Copy subscription URL") }
                if (copied) CloudDetail("Private calendar URL copied.")
                TextButton(onClick = { confirm = CalendarChange.REGENERATE }, enabled = !ui.busy) {
                    Text("Regenerate URL")
                }
                TextButton(onClick = { confirm = CalendarChange.DISABLE }, enabled = !ui.busy) {
                    Text("Disable subscription")
                }
            }
        }
    }
    confirm?.let { action ->
        val regenerating = action == CalendarChange.REGENERATE
        val title = if (regenerating) "Regenerate URL" else "Disable subscription"
        AlertDialog(
            onDismissRequest = { confirm = null },
            title = { Text(title) },
            text = {
                Text(
                    if (regenerating) "The old URL stops working. Add the new URL in each calendar app."
                    else "The current URL stops working. Calendar apps may keep records they already downloaded.",
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    confirm = null
                    if (regenerating) model.regenerateCalendar() else model.disableCalendar()
                }) { Text(title) }
            },
            dismissButton = { TextButton(onClick = { confirm = null }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun CalendarToggle(label: String, checked: Boolean, enabled: Boolean, change: (Boolean) -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label)
        Switch(
            checked = checked,
            onCheckedChange = change,
            enabled = enabled,
            modifier = Modifier.semantics { contentDescription = label },
        )
    }
}
