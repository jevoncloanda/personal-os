package com.jevon.personalos.ui

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp

private data class QuickAction(val label: String, val route: String, val icon: ImageVector)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun QuickAddSheet(dismiss: () -> Unit, open: (String) -> Unit) {
    val tones = LocalAtmosphere.current
    val primary = listOf(
        QuickAction("Expense", "EXPENSE", AppIcons.Payments),
        QuickAction("Reminder", "new-reminder", AppIcons.Notifications),
        QuickAction("Event", "new-event", AppIcons.CalendarMonth),
    )
    val other = listOf(
        QuickAction("Income", "INCOME", AppIcons.SouthWest),
        QuickAction("Transfer", "TRANSFER", AppIcons.SwapHoriz),
        QuickAction("Subscription", "subscription/new", AppIcons.Autorenew),
        QuickAction("Library", "library/new", AppIcons.MenuBook),
    )
    ModalBottomSheet(
        onDismissRequest = dismiss,
        containerColor = MaterialTheme.colorScheme.background,
        shape = RoundedCornerShape(topStart = 14.dp, topEnd = 14.dp),
        dragHandle = {
            Box(
                Modifier.fillMaxWidth().padding(top = 10.dp, bottom = 6.dp),
                contentAlignment = Alignment.Center,
            ) {
                Box(Modifier.size(width = 32.dp, height = 3.dp).background(tones.border, RoundedCornerShape(2.dp)))
            }
        },
    ) {
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val stacked = maxWidth < 320.dp || LocalDensity.current.fontScale > 1.3f
            Column(
                Modifier.verticalScroll(rememberScrollState()).navigationBarsPadding()
                    .padding(horizontal = 16.dp).padding(bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text("Quick add", Modifier.weight(1f), style = MaterialTheme.typography.titleLarge)
                    PorosIconButton(
                        icon = AppIcons.Close,
                        contentDescription = "Close Quick add",
                        onClick = dismiss,
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                    maxItemsInEachRow = if (stacked) 1 else 3,
                ) {
                    primary.forEach { action ->
                        QuickPrimaryAction(action, stacked, Modifier.weight(1f), open)
                    }
                }
                PorosSectionHeader("More ways to add")
                PorosGroupedPanel {
                    other.forEachIndexed { index, action ->
                        if (index > 0) PorosDivider()
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = 52.dp)
                                .porosClickable(role = Role.Button) { open(action.route) }
                                .padding(horizontal = 14.dp, vertical = 10.dp),
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            IconBadge(action.icon, positive = action.route == "INCOME")
                            Text(action.label, Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
                            Icon(AppIcons.ChevronRight, null, Modifier.size(16.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun QuickPrimaryAction(
    action: QuickAction,
    stacked: Boolean,
    modifier: Modifier,
    open: (String) -> Unit,
) {
    val tones = LocalAtmosphere.current
    val expense = action.route == "EXPENSE"
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val baseBg = if (expense) MaterialTheme.colorScheme.primary else tones.panel
    val bg by animateColorAsState(
        targetValue = if (pressed) {
            if (expense) baseBg.copy(alpha = 0.82f) else tones.surfaceSecondary
        } else baseBg,
        animationSpec = tween(100),
        label = "qaTileBg",
    )
    val fg = if (expense) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface
    val shape = RoundedCornerShape(8.dp)
    val iconTint = when (action.route) {
        "EXPENSE" -> MaterialTheme.colorScheme.onPrimary
        "new-reminder" -> tones.warning
        else -> MaterialTheme.colorScheme.onSurface
    }
    val boxMod = modifier
        .clip(shape)
        .background(bg, shape)
        .then(if (expense) Modifier else Modifier.border(1.dp, tones.border, shape))
        .clickable(
            interactionSource = interaction,
            indication = null,
            role = Role.Button,
            onClick = { open(action.route) },
        )
    if (stacked) {
        Row(
            modifier = boxMod.padding(14.dp).heightIn(min = 48.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(action.icon, null, Modifier.size(19.dp), tint = iconTint)
            Text(action.label, Modifier.weight(1f), style = MaterialTheme.typography.titleSmall, color = fg)
        }
    } else {
        Column(
            modifier = boxMod.padding(12.dp).heightIn(min = 82.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterVertically),
        ) {
            Icon(action.icon, null, Modifier.size(20.dp), tint = iconTint)
            Text(
                action.label,
                style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold),
                color = fg,
                textAlign = TextAlign.Center,
            )
        }
    }
}
