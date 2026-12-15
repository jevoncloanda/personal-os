package com.jevon.personalos.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import com.jevon.personalos.data.*
import com.jevon.personalos.today.*
import java.math.BigInteger
import java.time.*
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

@Composable
fun TodayScreen(
    state: TodayState,
    retry: () -> Unit,
    open: (String) -> Unit,
    selectBudget: ((String?) -> Unit)? = null,
    complete: ((com.jevon.personalos.schedule.ReminderOccurrence) -> Unit)? = null,
) {
    var choosing by rememberSaveable { mutableStateOf(false) }
    when (state) {
        TodayState.Loading -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            CircularProgressIndicator(
                Modifier.size(28.dp).semantics { contentDescription = "Loading today" },
                strokeWidth = 2.dp,
            )
        }
        TodayState.Error -> Column(Modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.Center) {
            Text("Today couldn’t load", style = MaterialTheme.typography.titleLarge)
            Text(
                "Your local data has not been changed. Try opening it again.",
                Modifier.padding(vertical = 12.dp),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            PorosPrimaryButton("Try again", retry)
        }
        is TodayState.Ready -> {
            TodayBody(state.content, open, complete, if (selectBudget == null) null else { { choosing = true } })
            if (choosing && selectBudget != null) {
                TodayBudgetPicker(state.content, selectBudget, { open("money-budgets") }) { choosing = false }
            }
        }
    }
}

@Composable
internal fun TodayBudgetPicker(
    content: TodayContent,
    select: (String?) -> Unit,
    manage: () -> Unit,
    dismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = dismiss,
        containerColor = LocalAtmosphere.current.panel,
        shape = RoundedCornerShape(12.dp),
        title = { Text("Today budget", style = MaterialTheme.typography.titleLarge) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    "Choose an overall budget for ${YearMonth.from(content.date)}. Automatic uses ${content.preferredCurrency} only.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                if (content.requestedBudgetId != null && content.eligibleBudgets.none { it.id == content.requestedBudgetId }) {
                    Text(
                        "Your saved choice is no longer eligible this month. The automatic fallback is shown.",
                        style = MaterialTheme.typography.bodySmall,
                        color = LocalAtmosphere.current.warning,
                    )
                }
                val options = listOf<String?>(null) + content.eligibleBudgets
                    .sortedWith(compareBy<BudgetEntity> { it.currencyCode != content.preferredCurrency }.thenBy { it.id })
                    .map { it.id }
                PorosGroupedPanel {
                    options.forEachIndexed { index, id ->
                        if (index > 0) PorosDivider()
                        val budget = content.eligibleBudgets.firstOrNull { it.id == id }
                        val selected = id == content.requestedBudgetId
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = 48.dp)
                                .porosClickable(role = Role.RadioButton) { select(id); dismiss() }
                                .padding(horizontal = 12.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            PorosRadio(selected = selected)
                            Text(
                                budget?.let { "${it.name} · ${it.currencyCode}" } ?: "Automatic · ${content.preferredCurrency}",
                                style = MaterialTheme.typography.bodyMedium,
                            )
                        }
                    }
                }
            }
        },
        confirmButton = { PorosTextAction("Manage budgets", { dismiss(); manage() }) },
        dismissButton = { PorosTextAction("Close", dismiss, color = MaterialTheme.colorScheme.onSurfaceVariant) },
    )
}

@Composable
private fun TodayBody(
    content: TodayContent,
    open: (String) -> Unit,
    complete: ((com.jevon.personalos.schedule.ReminderOccurrence) -> Unit)?,
    choose: (() -> Unit)?,
) {
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val expanded = maxWidth >= 720.dp
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp).padding(top = 12.dp, bottom = 92.dp),
            verticalArrangement = Arrangement.spacedBy(20.dp),
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(
                    content.date.format(DateTimeFormatter.ofPattern("EEEE, d MMM yyyy")).uppercase(),
                    style = PorosMicroLabelStyle.copy(letterSpacing = 0.09.em, fontFeatureSettings = "tnum"),
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Text(
                    when (content.now.hour) {
                        in 5..11 -> "Good morning."
                        in 12..16 -> "Good afternoon."
                        else -> "Good evening."
                    },
                    style = MaterialTheme.typography.headlineLarge,
                    modifier = Modifier.semantics { heading() },
                )
            }
            if (expanded) {
                Row(horizontalArrangement = Arrangement.spacedBy(24.dp)) {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(18.dp)) {
                        TodayAgenda(content, open, complete)
                    }
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(18.dp)) {
                        TodayMoneyAndLibrary(content, open, complete, choose)
                    }
                }
            } else {
                TodayAgenda(content, open, complete)
                TodayMoneyAndLibrary(content, open, complete, choose)
            }
        }
    }
}

@Composable
private fun TodayAgenda(
    content: TodayContent,
    open: (String) -> Unit,
    complete: ((com.jevon.personalos.schedule.ReminderOccurrence) -> Unit)?,
) {
    val imminent = content.events.filter {
        it.startsAtMillis <= content.now.plusHours(1).toInstant().toEpochMilli()
    }
    val dated = content.reminders.filter { it.dueAtMillis != null }
    if (imminent.isEmpty() && dated.isEmpty()) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            PorosSectionHeader("Priorities", actionLabel = "Schedule", onAction = { open("schedule") })
            Text(
                "Nothing urgent today.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        return
    }
    if (imminent.isNotEmpty()) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            PorosSectionHeader("Now & next", meta = imminent.size.toString(), actionLabel = "Schedule", onAction = { open("schedule") })
            PorosGroupedPanel {
                imminent.forEachIndexed { index, event ->
                    if (index > 0) PorosDivider()
                    TodayEventRow(event, content, open, urgent = true)
                }
            }
        }
    }
    if (dated.isNotEmpty()) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            PorosSectionHeader("Action priorities", meta = dated.size.toString(), actionLabel = "Schedule", onAction = { open("schedule") })
            PorosGroupedPanel {
                TodayReminderRows(content, dated, complete, open)
            }
        }
    }
}

@Composable
private fun TodayEventRow(
    event: EventEntity,
    content: TodayContent,
    open: (String) -> Unit,
    urgent: Boolean,
) {
    val tones = LocalAtmosphere.current
    val start = Instant.ofEpochMilli(event.startsAtMillis).atZone(content.now.zone)
    val ongoing = event.startsAtMillis <= content.now.toInstant().toEpochMilli()
    val nominal = content.scheduleEvents.firstOrNull {
        it.event.id == event.id && it.start == event.startsAtMillis
    }?.day
    val route = "event/${android.net.Uri.encode(event.id)}${nominal?.let { "?day=$it" }.orEmpty()}"
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .porosClickable(role = Role.Button) { open(route) }
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (urgent) Box(Modifier.size(6.dp).background(tones.signal, CircleShape))
                Text(
                    when {
                        ongoing -> "HAPPENING NOW"
                        urgent -> "STARTING SOON"
                        start.toLocalDate() == content.date -> "TODAY"
                        else -> start.format(DateTimeFormatter.ofPattern("EEE, d MMM")).uppercase()
                    },
                    style = PorosMicroLabelStyle,
                    color = if (urgent) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Text(
                if (event.allDay) "All day" else start.format(DateTimeFormatter.ofPattern("HH:mm")),
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onSurface,
            )
        }
        Text(event.title, style = MaterialTheme.typography.titleMedium)
        if (event.location.isNotBlank()) {
            Text(
                event.location,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
private fun TodayReminderRows(
    content: TodayContent,
    reminders: List<ReminderEntity>,
    complete: ((com.jevon.personalos.schedule.ReminderOccurrence) -> Unit)?,
    open: (String) -> Unit,
) {
    reminders.forEachIndexed { index, reminder ->
        if (index > 0) PorosDivider()
        val occurrence = content.scheduleReminders.firstOrNull {
            it.reminder.id == reminder.id && it.due == reminder.dueAtMillis
        }
        val due = reminder.dueAtMillis?.let { Instant.ofEpochMilli(it).atZone(content.now.zone) }
        val overdue = due != null && if (reminder.dateOnly) due.toLocalDate() < content.date
        else due.isBefore(content.now)
        val detail = when {
            due == null -> "No due date"
            overdue -> "Overdue · ${due.format(DateTimeFormatter.ofPattern("d MMM"))}"
            reminder.dateOnly -> "Due today"
            else -> "Today · ${due.format(DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT))}"
        }
        Row(
            modifier = Modifier.fillMaxWidth().padding(start = 4.dp, end = 12.dp, top = 4.dp, bottom = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (occurrence != null && complete != null) {
                PorosCheckbox(
                    checked = occurrence.completed,
                    onCheckedChange = { complete(occurrence) },
                    circular = true,
                    overdue = overdue,
                    modifier = Modifier.semantics {
                        contentDescription = "${if (occurrence.completed) "Reopen" else "Complete"} ${reminder.title} ${occurrence.day?.let { LocalDate.ofEpochDay(it) } ?: "undated"}"
                    },
                )
            } else {
                PorosCheckbox(
                    checked = false,
                    onCheckedChange = null,
                    circular = true,
                    overdue = overdue,
                    modifier = Modifier.padding(horizontal = 10.dp),
                )
            }
            Row(
                modifier = Modifier
                    .weight(1f)
                    .heightIn(min = 48.dp)
                    .porosClickable(role = Role.Button) {
                        val day = occurrence?.day?.let { "?day=$it" }.orEmpty()
                        open("reminder/${android.net.Uri.encode(reminder.id)}$day")
                    }
                    .padding(horizontal = 6.dp, vertical = 8.dp)
                    .semantics(mergeDescendants = true) {},
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(reminder.title, style = MaterialTheme.typography.titleSmall)
                    Text(
                        detail,
                        style = MaterialTheme.typography.bodySmall,
                        color = if (overdue) MaterialTheme.colorScheme.error
                        else MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                Icon(AppIcons.ChevronRight, null, Modifier.size(16.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun TodayMoneyAndLibrary(
    content: TodayContent,
    open: (String) -> Unit,
    complete: ((com.jevon.personalos.schedule.ReminderOccurrence) -> Unit)?,
    choose: (() -> Unit)?,
) {
    TodayFinances(content, open, choose)
    val later = content.events.filter {
        it.startsAtMillis > content.now.plusHours(1).toInstant().toEpochMilli()
    }
    if (later.isNotEmpty()) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            PorosSectionHeader("Coming up", meta = later.size.toString(), actionLabel = "Schedule", onAction = { open("schedule") })
            PorosGroupedPanel {
                later.forEachIndexed { index, event ->
                    if (index > 0) PorosDivider()
                    TodayEventRow(event, content, open, urgent = false)
                }
            }
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        PorosSectionHeader(
            "Upcoming payments",
            meta = if (content.subscriptions.isNotEmpty()) content.subscriptions.size.toString() else null,
            actionLabel = "Subscriptions",
            onAction = { open("subscriptions") },
        )
        if (content.subscriptions.isEmpty()) {
            Text(
                "No renewals in the next 7 days.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        } else {
            PorosGroupedPanel {
                content.subscriptions.forEachIndexed { index, sub ->
                    if (index > 0) PorosDivider()
                    TodayPaymentRow(sub, content.date) { open("subscription/${sub.id}") }
                }
            }
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        PorosSectionHeader(
            "Currently enjoying",
            meta = if (content.library.isNotEmpty()) content.library.size.toString() else null,
            actionLabel = "Library",
            onAction = { open("library") },
        )
        if (content.library.isEmpty()) {
            Text(
                "Your active titles will appear here.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        } else {
            PorosGroupedPanel {
                content.library.forEachIndexed { index, item ->
                    if (index > 0) PorosDivider()
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .porosClickable(role = Role.Button) { open("library/${android.net.Uri.encode(item.id)}") }
                            .padding(14.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        LibraryCover(item, Modifier.size(44.dp))
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(item.title, style = MaterialTheme.typography.titleSmall)
                            if (item.subtitle.isNotBlank()) {
                                Text(
                                    item.subtitle,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                            LibraryProgress(item, compact = true)
                        }
                        Icon(AppIcons.ChevronRight, null, Modifier.size(16.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }
    }
    val undated = content.reminders.filter { it.dueAtMillis == null }
    if (undated.isNotEmpty()) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            PorosSectionHeader("When you have a moment", meta = undated.size.toString(), actionLabel = "Schedule", onAction = { open("schedule") })
            PorosGroupedPanel {
                TodayReminderRows(content, undated, complete, open)
            }
        }
    }
}

@Composable
private fun TodayFinances(content: TodayContent, open: (String) -> Unit, choose: (() -> Unit)?) {
    val summary = content.budget
    val tones = LocalAtmosphere.current
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        PorosSectionHeader("Monthly finances", actionLabel = "Money", onAction = { open("money") })
        PorosGroupedPanel {
            if (summary == null) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("No ${content.preferredCurrency} budget this month", style = MaterialTheme.typography.titleSmall)
                    Text(
                        "Choose an overall monthly budget to track spending here.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    PorosSecondaryButton("Manage budgets", { open("money-budgets") })
                }
            } else {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(
                                "${summary.budget.name} · ${summary.budget.currencyCode}",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            Text(
                                formatMoney(summary.spentMinor, summary.budget.currencyCode),
                                style = MaterialTheme.typography.displaySmall,
                            )
                        }
                        if (choose != null) {
                            PorosIconButton(
                                icon = AppIcons.ExpandMore,
                                contentDescription = "Choose Today budget",
                                onClick = choose,
                                bordered = true,
                                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                    val remaining = summary.remainingMinor
                    val barColor = when {
                        remaining < 0 -> MaterialTheme.colorScheme.error
                        summary.fraction >= 0.85f -> tones.warning
                        else -> tones.signal
                    }
                    PorosProgressBar(fraction = summary.fraction, color = barColor, height = 6.dp)
                    Row(
                        Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            "${formatMoney(BigInteger.valueOf(remaining).abs(), summary.budget.currencyCode)} ${if (remaining < 0) "over budget" else "remaining"}",
                            style = MaterialTheme.typography.labelMedium.copy(fontFeatureSettings = "tnum"),
                            color = if (remaining < 0) MaterialTheme.colorScheme.error else tones.positive,
                        )
                        val daysLeft = java.time.temporal.ChronoUnit.DAYS.between(
                            content.date,
                            content.date.withDayOfMonth(content.date.lengthOfMonth()),
                        )
                        Text(
                            "$daysLeft days left",
                            style = MaterialTheme.typography.bodySmall.copy(fontFeatureSettings = "tnum"),
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
                PorosDivider()
                Row(
                    Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text("Budget limit", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Text(
                        formatMoney(summary.budget.limitMinor, summary.budget.currencyCode),
                        style = MaterialTheme.typography.labelLarge.copy(fontFeatureSettings = "tnum"),
                    )
                }
            }
        }
    }
}

@Composable
private fun TodayPaymentRow(item: SubscriptionEntity, date: LocalDate, open: () -> Unit) {
    val due = LocalDate.ofEpochDay(item.nextDueEpochDay)
    val whenDue = when {
        due < date -> "Overdue · ${due.format(DateTimeFormatter.ofPattern("d MMM"))}"
        due == date -> "Due today"
        due == date.plusDays(1) -> "Tomorrow, ${due.format(DateTimeFormatter.ofPattern("d MMM"))}"
        else -> due.format(DateTimeFormatter.ofPattern("EEE, d MMM"))
    }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .porosClickable(role = Role.Button, onClick = open)
            .padding(horizontal = 14.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconBadge(AppIcons.Autorenew)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(item.name, style = MaterialTheme.typography.titleSmall)
            Text(
                whenDue,
                style = MaterialTheme.typography.bodySmall,
                color = if (due <= date.plusDays(1)) MaterialTheme.colorScheme.error
                else MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                formatMoney(item.amountMinor, item.currencyCode),
                style = MaterialTheme.typography.titleSmall,
            )
            Text(
                item.currencyCode,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
internal fun SectionHeading(title: String, action: String, onClick: () -> Unit) {
    PorosSectionHeader(title = title, actionLabel = action, onAction = onClick)
}

@Composable
internal fun EmptyMessage(title: String, description: String) {
    Column(Modifier.fillMaxWidth().padding(vertical = 8.dp).semantics(mergeDescendants = true) {}) {
        Text(title, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium)
        Text(description, Modifier.padding(top = 4.dp), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Preview(showBackground = true)
@Composable
private fun EmptyTodayPreview() {
    PersonalOsTheme(Settings(dynamicColor = false)) {
        Surface {
            TodayScreen(TodayState.Ready(Snapshot().forToday(ZonedDateTime.parse("2026-10-22T09:00:00+07:00[Asia/Jakarta]"))), {}, {})
        }
    }
}
