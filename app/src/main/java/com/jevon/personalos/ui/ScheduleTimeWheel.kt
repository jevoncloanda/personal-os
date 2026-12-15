package com.jevon.personalos.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.snapping.SnapPosition
import androidx.compose.foundation.gestures.snapping.rememberSnapFlingBehavior
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import java.time.Duration
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.util.Locale
import kotlin.math.abs

private const val WHEEL_CYCLES = 10_000
private val WHEEL_ITEM_HEIGHT = 40.dp
private val WHEEL_VIEWPORT_HEIGHT = 160.dp

internal fun parseWheelTime(raw: String): LocalTime? {
    val trimmed = raw.trim()
    val parts = trimmed.split(':')
    if (parts.size != 2) return null
    val hour = parts[0].toIntOrNull() ?: return null
    val minute = parts[1].toIntOrNull() ?: return null
    if (hour !in 0..23 || minute !in 0..59) return null
    return LocalTime.of(hour, minute)
}

internal fun formatWheelTime(hour: Int, minute: Int): String =
    "%02d:%02d".format(Locale.ROOT, hour.coerceIn(0, 23), minute.coerceIn(0, 59))

internal fun shiftEventEndForNewStart(
    oldStartDate: LocalDate,
    oldStartTime: LocalTime,
    oldEndDate: LocalDate,
    oldEndTime: LocalTime,
    newStartDate: LocalDate,
    newStartTime: LocalTime,
): Pair<LocalDate, LocalTime> {
    val oldStart = LocalDateTime.of(oldStartDate, oldStartTime)
    val oldEnd = LocalDateTime.of(oldEndDate, oldEndTime)
    val newStart = LocalDateTime.of(newStartDate, newStartTime)
    if (oldEnd.isAfter(newStart)) return oldEndDate to oldEndTime
    val priorDuration = Duration.between(oldStart, oldEnd)
    val preserved = if (!priorDuration.isNegative && !priorDuration.isZero) priorDuration else Duration.ofHours(1)
    val shiftedEnd = newStart.plus(preserved)
    return shiftedEnd.toLocalDate() to shiftedEnd.toLocalTime().withSecond(0).withNano(0)
}

internal fun nearestWheelIndex(currentIndex: Int, targetValue: Int, rangeSize: Int): Int {
    val currentValue = ((currentIndex % rangeSize) + rangeSize) % rangeSize
    val normalizedTarget = ((targetValue % rangeSize) + rangeSize) % rangeSize
    var delta = normalizedTarget - currentValue
    if (delta > rangeSize / 2) delta -= rangeSize
    if (delta < -(rangeSize / 2)) delta += rangeSize
    return (currentIndex + delta).coerceIn(0, WHEEL_CYCLES - 1)
}

@Composable
internal fun InlineTimeWheelField(
    label: String,
    value: String,
    expanded: Boolean,
    enabled: Boolean,
    onToggleExpand: () -> Unit,
    onChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    placeholder: String = "Add time",
    onClear: (() -> Unit)? = null,
) {
    val tones = LocalAtmosphere.current
    val dirty = LocalMarkDraftDirty.current
    var showTypeDialog by rememberSaveable { mutableStateOf(false) }
    val parsed = parseWheelTime(value)
    val displayValue = parsed?.let { formatWheelTime(it.hour, it.minute) } ?: placeholder
    val activeTime = parsed ?: LocalTime.of(9, 0)

    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val shape = RoundedCornerShape(8.dp)
    val bg by animateColorAsState(
        targetValue = if (pressed && enabled) tones.surfaceSecondary else tones.panel,
        animationSpec = tween(100),
        label = "timeRowBg",
    )
    val borderColor by animateColorAsState(
        targetValue = if (expanded) MaterialTheme.colorScheme.primary else tones.border,
        animationSpec = tween(120),
        label = "timeRowBorder",
    )

    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Row(
                modifier = Modifier
                    .weight(1f)
                    .heightIn(min = 52.dp)
                    .clip(shape)
                    .graphicsLayer { alpha = if (enabled) 1f else 0.38f }
                    .background(bg, shape)
                    .border(1.dp, borderColor, shape)
                    .clickable(
                        interactionSource = interaction,
                        indication = null,
                        enabled = enabled,
                        role = Role.Button,
                        onClick = onToggleExpand,
                    )
                    .padding(horizontal = 14.dp, vertical = 12.dp)
                    .semantics {
                        contentDescription = "$label, $displayValue"
                        stateDescription = if (expanded) "Expanded" else "Collapsed"
                    },
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(
                    AppIcons.Clock,
                    null,
                    Modifier.size(17.dp),
                    tint = if (expanded) tones.signal else MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Text(
                    label,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.weight(1f),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    displayValue,
                    style = MaterialTheme.typography.bodyMedium.copy(
                        fontWeight = if (parsed != null) FontWeight.SemiBold else FontWeight.Medium,
                        fontFeatureSettings = "tnum",
                    ),
                    color = if (parsed != null) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Icon(
                    AppIcons.ExpandMore,
                    null,
                    Modifier.size(16.dp).rotate(if (expanded) 180f else 0f),
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            if (onClear != null && parsed != null) {
                PorosIconButton(
                    icon = AppIcons.Close,
                    contentDescription = "Remove ${label.lowercase(Locale.ROOT)}",
                    enabled = enabled,
                    bordered = true,
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    onClick = {
                        dirty()
                        onClear()
                    },
                )
            }
        }

        AnimatedVisibility(
            visible = expanded && enabled,
            enter = expandVertically(animationSpec = tween(160)) + fadeIn(animationSpec = tween(120)),
            exit = shrinkVertically(animationSpec = tween(140)) + fadeOut(animationSpec = tween(100)),
        ) {
            PorosWheelTimePicker(
                hour = activeTime.hour,
                minute = activeTime.minute,
                enabled = enabled,
                onTimeChange = { nextHour, nextMinute ->
                    val formatted = formatWheelTime(nextHour, nextMinute)
                    if (formatted != value) {
                        dirty()
                        onChange(formatted)
                    }
                },
                onOpenTypeDialog = { showTypeDialog = true },
            )
        }
    }

    if (showTypeDialog) {
        TypeTimeDialog(
            label = label,
            initial = formatWheelTime(activeTime.hour, activeTime.minute),
            onDismiss = { showTypeDialog = false },
            onConfirm = { typed ->
                dirty()
                onChange(typed)
                showTypeDialog = false
            },
        )
    }
}

@Composable
internal fun PorosWheelTimePicker(
    hour: Int,
    minute: Int,
    enabled: Boolean,
    onTimeChange: (Int, Int) -> Unit,
    onOpenTypeDialog: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val tones = LocalAtmosphere.current
    val shape = RoundedCornerShape(10.dp)
    val wheelScrollConsumer = remember {
        object : NestedScrollConnection {
            override fun onPostScroll(
                consumed: Offset,
                available: Offset,
                source: NestedScrollSource,
            ): Offset = Offset(0f, available.y)

            override suspend fun onPostFling(consumed: Velocity, available: Velocity): Velocity =
                Velocity(0f, available.y)
        }
    }

    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(shape)
            .background(tones.panel, shape)
            .border(1.dp, tones.border, shape)
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(
                "24H TIME",
                style = PorosMicroLabelStyle.copy(letterSpacing = 0.10.em),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Box(
                modifier = Modifier
                    .heightIn(min = 36.dp)
                    .porosClickable(enabled = enabled, role = Role.Button, onClick = onOpenTypeDialog)
                    .padding(horizontal = 6.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    "Type time",
                    style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Medium),
                    color = MaterialTheme.colorScheme.onSurface,
                )
            }
        }

        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(WHEEL_VIEWPORT_HEIGHT)
                .nestedScroll(wheelScrollConsumer),
            contentAlignment = Alignment.Center,
        ) {
            // Centered hairline selection rail
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(WHEEL_ITEM_HEIGHT)
                    .background(tones.surfaceSecondary.copy(alpha = 0.55f)),
                verticalArrangement = Arrangement.SpaceBetween,
            ) {
                Box(Modifier.fillMaxWidth().height(1.dp).background(tones.border))
                Box(Modifier.fillMaxWidth().height(1.dp).background(tones.border))
            }

            Row(
                modifier = Modifier.fillMaxSize(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.Center,
            ) {
                WheelDrum(
                    rangeSize = 24,
                    value = hour.coerceIn(0, 23),
                    enabled = enabled,
                    label = "Hour",
                    onValueChange = { nextHour -> onTimeChange(nextHour, minute.coerceIn(0, 59)) },
                    onTapActive = onOpenTypeDialog,
                    modifier = Modifier.width(88.dp).fillMaxHeight(),
                )
                Text(
                    ":",
                    style = MaterialTheme.typography.headlineMedium.copy(
                        fontSize = 24.sp,
                        fontWeight = FontWeight.SemiBold,
                        fontFeatureSettings = "tnum",
                    ),
                    color = tones.signal,
                    modifier = Modifier.padding(horizontal = 8.dp),
                )
                WheelDrum(
                    rangeSize = 60,
                    value = minute.coerceIn(0, 59),
                    enabled = enabled,
                    label = "Minute",
                    onValueChange = { nextMinute -> onTimeChange(hour.coerceIn(0, 23), nextMinute) },
                    onTapActive = onOpenTypeDialog,
                    modifier = Modifier.width(88.dp).fillMaxHeight(),
                )
            }

            // Soft edge fades so peeking +/-2 neighbor rows dissolve cleanly into the drum frame
            Box(
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .fillMaxWidth()
                    .height(30.dp)
                    .background(Brush.verticalGradient(listOf(tones.panel, tones.panel.copy(alpha = 0f)))),
            )
            Box(
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .height(30.dp)
                    .background(Brush.verticalGradient(listOf(tones.panel.copy(alpha = 0f), tones.panel))),
            )
        }
    }
}

@Composable
private fun WheelDrum(
    rangeSize: Int,
    value: Int,
    enabled: Boolean,
    label: String,
    onValueChange: (Int) -> Unit,
    onTapActive: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val scope = rememberCoroutineScope()
    val haptics = LocalHapticFeedback.current
    val itemHeightPx = with(LocalDensity.current) { WHEEL_ITEM_HEIGHT.toPx() }
    val baseIndex = remember(rangeSize) {
        val mid = WHEEL_CYCLES / 2
        mid - (mid % rangeSize)
    }
    val listState = rememberLazyListState(
        initialFirstVisibleItemIndex = baseIndex + value.coerceIn(0, rangeSize - 1),
    )
    val snapBehavior = rememberSnapFlingBehavior(
        lazyListState = listState,
        snapPosition = SnapPosition.Start,
    )
    val currentValue by rememberUpdatedState(value)
    val currentOnValueChange by rememberUpdatedState(onValueChange)

    val centeredIndex by remember(listState, itemHeightPx) {
        derivedStateOf {
            val offsetRatio = if (itemHeightPx > 0f) listState.firstVisibleItemScrollOffset / itemHeightPx else 0f
            val idx = listState.firstVisibleItemIndex + if (offsetRatio >= 0.5f) 1 else 0
            idx.coerceIn(0, WHEEL_CYCLES - 1)
        }
    }
    val centeredValue by remember(centeredIndex, rangeSize) {
        derivedStateOf { centeredIndex % rangeSize }
    }

    var initialized by remember { mutableStateOf(false) }
    LaunchedEffect(centeredValue) {
        if (!initialized) {
            initialized = true
            return@LaunchedEffect
        }
        if (listState.isScrollInProgress) {
            haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
        }
        if (centeredValue != currentValue) {
            currentOnValueChange(centeredValue)
        }
    }

    LaunchedEffect(value) {
        if (!listState.isScrollInProgress && centeredValue != value) {
            val target = nearestWheelIndex(centeredIndex, value, rangeSize)
            if (abs(target - centeredIndex) <= 10) {
                listState.animateScrollToItem(target)
            } else {
                listState.scrollToItem(target)
            }
        }
    }

    val verticalPadding = (WHEEL_VIEWPORT_HEIGHT - WHEEL_ITEM_HEIGHT) / 2
    LazyColumn(
        state = listState,
        flingBehavior = snapBehavior,
        userScrollEnabled = enabled,
        contentPadding = PaddingValues(vertical = verticalPadding),
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = modifier.semantics {
            contentDescription = "$label wheel, %02d".format(Locale.ROOT, value)
        },
    ) {
        items(WHEEL_CYCLES) { index ->
            val itemValue = index % rangeSize
            val distance = abs(index - centeredIndex)
            val isActive = distance == 0
            val textAlpha = when (distance) {
                0 -> 1f
                1 -> 0.52f
                else -> 0.22f
            }
            val textSize = when (distance) {
                0 -> 24.sp
                1 -> 18.sp
                else -> 15.sp
            }
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(WHEEL_ITEM_HEIGHT)
                    .clickable(
                        interactionSource = remember { MutableInteractionSource() },
                        indication = null,
                        enabled = enabled,
                    ) {
                        if (isActive) {
                            onTapActive()
                        } else {
                            scope.launch { listState.animateScrollToItem(index) }
                        }
                    },
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = "%02d".format(Locale.ROOT, itemValue),
                    style = MaterialTheme.typography.titleLarge.copy(
                        fontSize = textSize,
                        fontWeight = if (isActive) FontWeight.SemiBold else FontWeight.Normal,
                        fontFeatureSettings = "tnum",
                        textAlign = TextAlign.Center,
                    ),
                    color = (if (isActive) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant)
                        .copy(alpha = textAlpha),
                    maxLines = 1,
                )
            }
        }
    }
}

@Composable
private fun TypeTimeDialog(
    label: String,
    initial: String,
    onDismiss: () -> Unit,
    onConfirm: (String) -> Unit,
) {
    var input by rememberSaveable(initial) { mutableStateOf(initial) }
    val parsed = parseWheelTime(input)
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = LocalAtmosphere.current.panel,
        title = { Text(label, style = MaterialTheme.typography.titleLarge) },
        text = {
            PorosTextField(
                label = "Time (HH:mm)",
                value = input,
                onValueChange = { input = it },
                placeholder = "07:35",
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Text),
                autoFocus = true,
                error = if (parsed == null) "Enter 24-hour time like 07:35 or 19:00." else null,
            )
        },
        confirmButton = {
            PorosTextAction(
                label = "Use time",
                enabled = parsed != null,
                onClick = {
                    parsed?.let { onConfirm(formatWheelTime(it.hour, it.minute)) }
                },
            )
        },
        dismissButton = {
            PorosTextAction(
                label = "Cancel",
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                onClick = onDismiss,
            )
        },
    )
}
