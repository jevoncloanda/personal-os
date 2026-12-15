package com.jevon.personalos.ui

import android.net.ConnectivityManager
import android.net.Network
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.jevon.personalos.cloud.CloudConnection
import com.jevon.personalos.cloud.CloudUiState
import com.jevon.personalos.cloud.CloudViewModel
import com.jevon.personalos.data.EntryEntity
import com.jevon.personalos.data.moneyInput
import com.jevon.personalos.sync.DatasetCounts
import com.jevon.personalos.sync.LinkChoice
import com.jevon.personalos.sync.LinkReview
import com.jevon.personalos.sync.SyncKind
import com.jevon.personalos.sync.SyncReviewItem
import com.jevon.personalos.sync.SyncState
import com.jevon.personalos.sync.SyncStatus
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

@Composable
internal fun CloudDatasetCard(
    status: SyncStatus,
    connection: CloudConnection?,
    ui: CloudUiState,
    model: CloudViewModel,
    openBackup: () -> Unit,
) {
    val binding = status.binding
    val matches = connection != null && binding?.userId == connection.userId &&
        binding.origin == connection.origin
    if (binding == null && connection == null) return

    var confirmLink by remember { mutableStateOf<LinkReview?>(null) }
    var confirmResolution by remember { mutableStateOf<Pair<SyncReviewItem, Boolean>?>(null) }
    val online = cloudNetworkAvailable()

    PorosCard(verticalSpacing = 12.dp) {
        CloudHeading("Dataset sync")
        when {
            binding == null -> {
                CloudDetail("Signed in · Dataset unlinked")
                CloudDetail("Review what’s on this device and in the cloud before connecting your records.")
                val review = ui.linkReview?.takeIf {
                    it.binding.userId == connection?.userId && it.binding.origin == connection?.origin
                }
                if (review != null) {
                    DatasetSummaryRow("This device", review.local)
                    DatasetSummaryRow("Cloud version", review.cloud)
                    when (review.choice) {
                        LinkChoice.RECONCILIATION_REQUIRED -> {
                            CloudDetail(
                                if (review.cloud.total > 0) "Both datasets have records. Reconciliation needs a separate recovery workflow."
                                else "This cloud account has prior sync history. Reconciliation needs a separate recovery workflow."
                            )
                            TextButton(onClick = openBackup) { Text("Open Backup & restore") }
                        }
                        else -> PorosPrimaryButton(
                            label = review.choice.action(),
                            onClick = { confirmLink = review },
                            enabled = !ui.busy,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                }
                PorosSecondaryButton(
                    label = if (review == null) "Review datasets" else "Check again",
                    onClick = model::inspectLink,
                    enabled = !ui.busy,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            !matches -> {
                CloudDetail(
                    if (connection == null) "Sign in to resume syncing your linked records."
                    else "Sign back in to the account that owns this dataset to resume sync."
                )
            }
            else -> {
                val initialization = status.initialization
                val headline = when {
                    initialization?.blocked == true -> "Setup needs attention"
                    status.state == SyncState.AUTHENTICATION_REQUIRED -> "Sign in again to sync"
                    status.state == SyncState.CONFLICT -> "Needs attention"
                    !online || status.state == SyncState.OFFLINE ->
                        if (status.pending > 0) "Offline with pending changes" else "Offline"
                    status.state == SyncState.RETRYABLE_ERROR -> "Sync paused · Try again"
                    initialization != null -> "Preparing initial synchronization"
                    status.state == SyncState.SYNCHRONIZING -> "Synchronizing"
                    status.state == SyncState.PENDING -> "Pending changes"
                    status.lastSuccessAt == null -> "Ready to synchronize"
                    else -> "Up to date"
                }
                Text(
                    headline, Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                    style = MaterialTheme.typography.titleMedium,
                )
                if (initialization?.blocked == true) {
                    CloudDetail("Cloud setup stopped during import. Your records and pending edits stay here. Export a backup before arranging recovery.")
                    TextButton(onClick = openBackup) { Text("Open Backup & restore") }
                } else if (initialization?.uploading == true) {
                    CloudDetail("Uploaded ${initialization.accepted} of ${initialization.total} records.")
                } else if (initialization != null) {
                    CloudDetail("Downloading cloud records. Changes appear as each complete set is saved.")
                }
                CloudDetail("Pending changes · ${status.pending}")
                CloudDetail("Conflicts needing review · ${status.conflicts}")
                val date = status.lastSuccessAt?.let { milliseconds ->
                    DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT)
                        .withZone(ZoneId.systemDefault()).format(Instant.ofEpochMilli(milliseconds))
                } ?: "Yet to sync"
                CloudDetail("Last synchronized · $date")
                PorosSecondaryButton(
                    label = "Sync now",
                    onClick = model::syncNow,
                    enabled = !ui.busy && status.state != SyncState.SYNCHRONIZING &&
                        initialization?.blocked != true,
                    modifier = Modifier.fillMaxWidth(),
                )
                if (status.conflicts > 0 || !ui.conflicts.isNullOrEmpty()) {
                    TextButton(onClick = model::reviewConflicts, enabled = !ui.busy) { Text("Review conflicts") }
                }
            }
        }
    }

    val conflicts = ui.conflicts
    if (matches && conflicts != null) {
        PorosCard(verticalSpacing = 12.dp) {
            CloudHeading("Review changes")
            if (conflicts.isEmpty()) CloudDetail("There are no conflicts to review.")
            conflicts.forEachIndexed { index, conflict ->
                if (index > 0) HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                ConflictVersions(conflict)
                if (conflict.resolvable) {
                    PorosSecondaryButton(
                        label = "Keep local changes",
                        onClick = { confirmResolution = conflict to true },
                        enabled = !ui.busy,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    PorosSecondaryButton(
                        label = "Use cloud version",
                        onClick = { confirmResolution = conflict to false },
                        enabled = !ui.busy,
                        modifier = Modifier.fillMaxWidth(),
                    )
                } else {
                    CloudDetail("Poros kept these changes for review. They need a recovery workflow that preserves related records.")
                }
            }
            TextButton(onClick = model::deferReview) { Text("Review later") }
        }
    }

    confirmLink?.takeIf { binding == null && it.binding.userId == connection?.userId &&
        it.binding.origin == connection?.origin }?.let { review ->
        val action = review.choice.action()
        AlertDialog(
            onDismissRequest = { confirmLink = null },
            title = { Text(action) },
            text = {
                Text(when (review.choice) {
                    LinkChoice.UPLOAD -> "Upload this device’s existing records to this cloud account. Your local copies stay available."
                    LinkChoice.DOWNLOAD -> "Download this account’s records to this device. Poros will connect this dataset to the signed-in account."
                    else -> "Connect this device to the signed-in cloud account for future records."
                })
            },
            confirmButton = {
                TextButton(onClick = {
                    confirmLink = null
                    model.startLink(review)
                }) { Text(action) }
            },
            dismissButton = { TextButton(onClick = { confirmLink = null }) { Text("Cancel") } },
        )
    }
    confirmResolution?.takeIf { matches }?.let { (item, keepLocal) ->
        val action = if (keepLocal) "Keep local changes" else "Use cloud version"
        AlertDialog(
            onDismissRequest = { confirmResolution = null },
            title = { Text(action) },
            text = { Text(if (keepLocal) "Queue this device’s expense details as a new change."
                else "Replace this device’s expense details with the cloud version.") },
            confirmButton = {
                TextButton(onClick = {
                    confirmResolution = null
                    model.resolve(item, keepLocal)
                }) { Text(action) }
            },
            dismissButton = { TextButton(onClick = { confirmResolution = null }) { Text("Review later") } },
        )
    }
}

private fun LinkChoice.action() = when (this) {
    LinkChoice.UPLOAD -> "Upload local records"
    LinkChoice.DOWNLOAD -> "Download cloud records"
    LinkChoice.CONNECT -> "Connect dataset"
    LinkChoice.RECONCILIATION_REQUIRED -> "Review datasets"
}

@Composable
private fun DatasetSummaryRow(label: String, counts: DatasetCounts) {
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(label, style = MaterialTheme.typography.titleMedium)
        if (counts.total == 0) CloudDetail("No records")
        else {
            val fields = listOf(
                counts.accounts to "accounts", counts.categories to "categories",
                counts.entries to "transactions", counts.budgets to "budgets",
                counts.subscriptions to "subscriptions", counts.payments to "payments",
                counts.events to "events", counts.reminders to "reminders",
                counts.completions to "completed occurrences", counts.library to "library items",
            )
            CloudDetail(fields.filter { it.first > 0 }.joinToString(" · ") { "${it.first} ${it.second}" })
        }
    }
}

@Composable
private fun ConflictVersions(item: SyncReviewItem) {
    val title = when (item.kind) {
        SyncKind.ENTRY -> "Expense or transaction"
        SyncKind.ACCOUNT -> "Money account"
        SyncKind.CATEGORY -> "Category"
        SyncKind.BUDGET -> "Budget"
        SyncKind.SUBSCRIPTION, SyncKind.PAYMENT -> "Subscription or payment"
        SyncKind.EVENT, SyncKind.REMINDER, SyncKind.COMPLETION -> "Schedule change"
        SyncKind.LIBRARY -> "Library item"
        null -> "Related changes"
    }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(title, style = MaterialTheme.typography.titleMedium)
        CloudDetail("This device")
        CloudDetail(item.local?.description() ?: item.localSummary ?: "Local change details are available after reconciliation.")
        CloudDetail("Cloud version")
        CloudDetail(item.cloud?.description() ?: item.cloudSummary ?: "Cloud change details are unavailable.")
    }
}

private fun EntryEntity.description(): String {
    val date = LocalDate.ofEpochDay(occurredOnEpochDay)
    val time = LocalTime.ofSecondOfDay(minuteOfDay * 60L)
    val amount = moneyInput(amountMinor, currencyCode)
    val whenRecorded = date.atTime(time)
        .format(DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT))
    return listOf("$currencyCode $amount", whenRecorded, note).filter { it.isNotBlank() }.joinToString("\n")
}

@Composable
private fun cloudNetworkAvailable(): Boolean {
    val context = LocalContext.current
    val manager = remember(context) { context.getSystemService(ConnectivityManager::class.java) }
    var available by remember(manager) { mutableStateOf(manager?.activeNetwork != null) }
    DisposableEffect(manager) {
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) { available = true }
            override fun onLost(network: Network) { available = manager?.activeNetwork != null }
        }
        manager?.registerDefaultNetworkCallback(callback)
        onDispose { manager?.unregisterNetworkCallback(callback) }
    }
    return available
}
