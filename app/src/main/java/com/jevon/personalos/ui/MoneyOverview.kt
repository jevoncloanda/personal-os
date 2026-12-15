package com.jevon.personalos.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.jevon.personalos.data.*
import com.jevon.personalos.money.*
import com.jevon.personalos.today.formatMoney
import java.math.BigInteger
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.DateTimeFormatter

@Composable
internal fun BalanceHeader(
    data: MoneySnapshot,
    currency: String,
    choose: (String) -> Unit,
    create: () -> Unit,
    add: (String) -> Unit,
) {
    val balances = activeCurrencyBalances(data.accounts)
    val selected = balances.firstOrNull { it.code == currency }
    val balance = selected?.minor ?: BigInteger.ZERO
    PorosCard(contentPadding = 16.dp, verticalSpacing = 14.dp) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            CurrencyPicker(currency, balances.map { it.code }, choose)
            Spacer(Modifier.weight(1f))
            if (selected == null) {
                PorosTextAction("Create account", create)
            }
        }
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(
                "TOTAL BALANCE · $currency",
                style = PorosMicroLabelStyle,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Text(
                formatMoney(balance, currency),
                style = MaterialTheme.typography.displaySmall,
                color = if (balance.signum() < 0) MaterialTheme.colorScheme.error
                else MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.semantics {
                    contentDescription = "$currency total balance ${formatMoney(balance, currency)}"
                    heading()
                },
            )
            val count = selected?.count ?: 0
            Text(
                "$count active ${if (count == 1) "account" else "accounts"} · all recorded dates",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        MoneyActions(add)
    }
}

@Composable
private fun CurrencyPicker(code: String, currencies: List<String>, select: (String) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    val tones = LocalAtmosphere.current
    val shape = RoundedCornerShape(8.dp)
    Box {
        Row(
            modifier = Modifier
                .heightIn(min = 48.dp)
                .clip(shape)
                .background(tones.panel, shape)
                .border(1.dp, tones.border, shape)
                .porosClickable(enabled = currencies.isNotEmpty(), role = Role.Button) { expanded = true }
                .padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Text(
                code,
                style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold),
                color = MaterialTheme.colorScheme.onSurface,
            )
            Icon(AppIcons.ExpandMore, null, Modifier.size(16.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        DropdownMenu(
            expanded = expanded,
            onDismissRequest = { expanded = false },
            containerColor = tones.panel,
        ) {
            currencies.forEach { currency ->
                DropdownMenuItem(
                    text = { Text(currency, style = MaterialTheme.typography.bodyMedium) },
                    onClick = {
                        expanded = false
                        select(currency)
                    },
                )
            }
        }
    }
}

internal fun monthLabel(month: YearMonth): String = month.format(DateTimeFormatter.ofPattern("LLLL uuuu"))

@Composable
internal fun MonthSelector(month: YearMonth, previous: () -> Unit, next: () -> Unit) {
    Row(
        Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        PorosIconButton(AppIcons.ChevronLeft, "Previous month", previous, bordered = true)
        Text(monthLabel(month), style = MaterialTheme.typography.titleMedium)
        PorosIconButton(AppIcons.ChevronRight, "Next month", next, bordered = true)
    }
}

internal fun LazyListScope.moneyOverview(
    data: MoneySnapshot,
    currency: String,
    currencies: List<String>,
    chooseCurrency: (String) -> Unit,
    month: YearMonth,
    addExpense: () -> Unit,
    edit: (String, String?) -> Unit,
    section: (String) -> Unit,
    changeMonth: (YearMonth) -> Unit,
    subscriptions: () -> Unit,
) {
    item {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            MonthSelector(month, { changeMonth(month.minusMonths(1)) }, {
                changeMonth(month.plusMonths(1))
            })
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                CurrencyPicker(currency, currencies, chooseCurrency)
                PorosPrimaryButton("Add expense", addExpense, icon = AppIcons.Add)
            }
        }
    }
    val budgets = data.budgets.filter { it.budget.currencyCode == currency }
    val overall = budgets.filter { it.budget.categoryId == null }.take(1)
    val categories = budgets.filter { it.budget.categoryId != null }.take(3)
    item {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            PorosSectionHeader(
                title = "Monthly budget",
                meta = month.format(DateTimeFormatter.ofPattern("MMM yyyy")),
                actionLabel = if (budgets.isEmpty()) "Create" else "Manage",
                onAction = { if (budgets.isEmpty()) edit("budget", null) else section("Budgets") },
            )
            PorosGroupedPanel {
                if (budgets.isEmpty()) {
                    Text(
                        "No $currency budget this month.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(16.dp),
                    )
                } else {
                    val shown = overall + categories
                    shown.forEachIndexed { index, value ->
                        if (index > 0) PorosDivider()
                        MoneyBudgetGauge(value, data.categories) { edit("budget", value.budget.id) }
                    }
                }
            }
        }
    }
    val slices = spendingSlices(data.categorySpending, data.categories, currency)
    if (slices.isNotEmpty()) item {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            PorosSectionHeader(
                title = "Where it went",
                meta = currency,
            )
            PorosCard(contentPadding = 16.dp, verticalSpacing = 12.dp) {
                slices.forEach { slice ->
                    Column(
                        Modifier.semantics(mergeDescendants = true) {},
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text(slice.label, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                            Text(formatMoney(slice.amount, currency), style = MaterialTheme.typography.titleSmall)
                        }
                        PorosProgressBar(
                            fraction = slice.fraction,
                            color = MaterialTheme.colorScheme.onSurface,
                            height = 4.dp,
                        )
                    }
                }
            }
        }
    }
    item {
        PorosSelectionRow(
            label = "Manage subscriptions",
            value = "Plans",
            detail = "Recurring plans & payment history",
            icon = AppIcons.Autorenew,
            onClick = subscriptions,
        )
    }
    item {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            PorosSectionHeader("Recent expenses", actionLabel = "View all", onAction = { section("History") })
            PorosGroupedPanel {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .porosClickable(role = Role.Button) { section("History") }
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        "Search & filter history",
                        Modifier.weight(1f),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Icon(AppIcons.ChevronRight, null, Modifier.size(16.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                if (data.recent.isEmpty()) {
                    PorosDivider()
                    Text(
                        "Recorded expenses will appear here.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(16.dp),
                    )
                } else {
                    val today = LocalDate.now()
                    data.recent.groupBy { it.occurredOnEpochDay }.forEach { (day, entries) ->
                        PorosDivider()
                        val date = LocalDate.ofEpochDay(day)
                        Text(
                            when (date) {
                                today -> "TODAY"
                                today.minusDays(1) -> "YESTERDAY"
                                else -> date.format(DateTimeFormatter.ofPattern("EEE, d MMM")).uppercase()
                            },
                            style = PorosMicroLabelStyle,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier
                                .fillMaxWidth()
                                .background(LocalAtmosphere.current.surfaceSecondary.copy(alpha = 0.45f))
                                .padding(horizontal = 14.dp, vertical = 6.dp)
                                .semantics { heading() },
                        )
                        entries.forEachIndexed { idx, entry ->
                            if (idx > 0) PorosDivider()
                            Box(Modifier.padding(horizontal = 14.dp)) {
                                EntryRow(entry, data, overview = true) { edit("entry", entry.id) }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun MoneyCashFlow(data: MoneySnapshot, currency: String) {
    val spent = data.totals.firstOrNull {
        it.currencyCode == currency && it.kind == EntryKind.EXPENSE
    }?.amount ?: 0L
    val income = data.totals.firstOrNull {
        it.currencyCode == currency && it.kind == EntryKind.INCOME
    }?.amount ?: 0L
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        if (maxWidth < 320.dp || LocalDensity.current.fontScale > 1.3f) {
            PorosGroupedPanel {
                CashFlowCell("Income", income, currency, positive = true)
                PorosDivider()
                CashFlowCell("Expenses", spent, currency, positive = false)
            }
        } else {
            PorosGroupedPanel {
                Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
                    Box(Modifier.weight(1f)) { CashFlowCell("Income", income, currency, positive = true) }
                    Box(Modifier.width(1.dp).fillMaxHeight().background(LocalAtmosphere.current.border))
                    Box(Modifier.weight(1f)) { CashFlowCell("Expenses", spent, currency, positive = false) }
                }
            }
        }
    }
}

@Composable
private fun CashFlowCell(
    title: String,
    amount: Long,
    currency: String,
    positive: Boolean,
) {
    val tones = LocalAtmosphere.current
    val color = if (positive) tones.positive else MaterialTheme.colorScheme.error
    Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(title.uppercase(), Modifier.weight(1f), style = PorosMicroLabelStyle, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Icon(if (positive) AppIcons.SouthWest else AppIcons.NorthEast, null, Modifier.size(15.dp), tint = color)
        }
        Text(formatMoney(amount, currency), style = MaterialTheme.typography.titleLarge, color = color)
        Text("$currency · recorded", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun MoneyBudgetGauge(
    value: BudgetProjection,
    categories: List<CategoryEntity>,
    edit: () -> Unit,
) {
    val budget = value.budget
    val summary = value.summary()
    val remaining = summary.remainingMinor
    val overall = budget.categoryId == null
    val tones = LocalAtmosphere.current
    val color = when {
        remaining < 0 -> MaterialTheme.colorScheme.error
        summary.fraction >= 0.85f -> tones.warning
        overall -> tones.signal
        else -> MaterialTheme.colorScheme.onSurface
    }
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .porosClickable(role = Role.Button, onClick = edit)
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(budget.name, Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
            Text(
                if (remaining < 0) "Over budget" else "${(summary.fraction * 100).toInt()}% used",
                style = MaterialTheme.typography.labelMedium.copy(fontFeatureSettings = "tnum"),
                color = if (remaining < 0 || summary.fraction >= 0.85f) color else MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        Text(
            if (overall) "Overall monthly budget" else categories.firstOrNull { it.id == budget.categoryId }?.name ?: "Category limit",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        PorosProgressBar(fraction = summary.fraction, color = color, height = if (overall) 6.dp else 4.dp)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.Bottom) {
            Text(
                "Spent ${formatMoney(value.spent, budget.currencyCode)} of ${formatMoney(budget.limitMinor, budget.currencyCode)}",
                style = MaterialTheme.typography.bodySmall.copy(fontFeatureSettings = "tnum"),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.weight(1f),
            )
            Text(
                "${formatMoney(BigInteger.valueOf(remaining).abs(), budget.currencyCode)} " +
                    when {
                        remaining < 0 -> "over"
                        value.spent == 0L -> "unspent"
                        else -> "left"
                    },
                style = if (overall) MaterialTheme.typography.titleSmall else MaterialTheme.typography.labelMedium,
                color = if (remaining < 0) MaterialTheme.colorScheme.error else tones.positive,
            )
        }
    }
}

@Composable
internal fun MoneyLedgerRow(
    icon: ImageVector,
    title: String,
    detail: String,
    amount: String,
    positive: Boolean,
    open: () -> Unit,
) {
    val largeText = LocalDensity.current.fontScale > 1.3f
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .porosClickable(role = Role.Button, onClick = open)
            .padding(vertical = 10.dp)
            .semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconBadge(icon, positive)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            if (largeText) {
                Text(title, style = MaterialTheme.typography.titleSmall)
                Text(
                    amount,
                    style = MaterialTheme.typography.titleSmall,
                    color = if (positive) LocalAtmosphere.current.positive else MaterialTheme.colorScheme.onSurface,
                )
            } else Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(title, Modifier.weight(1f), style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Text(
                    amount,
                    Modifier.widthIn(max = 140.dp),
                    style = MaterialTheme.typography.titleSmall,
                    color = if (positive) LocalAtmosphere.current.positive else MaterialTheme.colorScheme.onSurface,
                )
            }
            Text(
                detail,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = if (largeText) Int.MAX_VALUE else 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
private fun MoneyActions(add: (String) -> Unit) {
    val actions = listOf(
        Triple("EXPENSE", "Add Expense", AppIcons.Add),
        Triple("INCOME", "Income", AppIcons.SouthWest),
        Triple("TRANSFER", "Transfer", AppIcons.SwapHoriz),
    )
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        if (maxWidth >= 300.dp && LocalDensity.current.fontScale <= 1.15f) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                actions.forEach { (kind, label, icon) ->
                    val mod = Modifier.weight(if (kind == "EXPENSE") 1.35f else 1f)
                    if (kind == "EXPENSE") PorosPrimaryButton(label, { add(kind) }, mod, icon = icon)
                    else PorosSecondaryButton(label, { add(kind) }, mod, icon = icon)
                }
            }
        } else FlowRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            actions.forEach { (kind, label, icon) ->
                if (kind == "EXPENSE") PorosPrimaryButton(label, { add(kind) }, icon = icon)
                else PorosSecondaryButton(label, { add(kind) }, icon = icon)
            }
        }
    }
}
