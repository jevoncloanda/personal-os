package com.jevon.personalos.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat
import com.jevon.personalos.R

internal val LocalMarkDraftDirty = staticCompositionLocalOf<() -> Unit> { {} }
internal val LocalValidateFields = staticCompositionLocalOf { false }
internal val LocalEditorError = staticCompositionLocalOf<String?> { null }
internal val LocalEditorDirty = staticCompositionLocalOf { false }

@Composable
internal fun SectionTitle(title: String) {
    PorosSectionHeader(title)
}

@Composable
internal fun PorosMark(size: Dp = 36.dp) {
    val tones = LocalAtmosphere.current
    val shape = RoundedCornerShape(8.dp)
    Box(
        modifier = Modifier
            .size(size)
            .clip(shape)
            .background(tones.panel, shape)
            .border(1.dp, tones.border, shape)
            .padding(5.dp),
        contentAlignment = Alignment.Center,
    ) {
        Image(
            painter = painterResource(
                if (tones.isDark) R.drawable.ic_poros_mark_dark else R.drawable.ic_poros_mark_light,
            ),
            contentDescription = null,
            modifier = Modifier.fillMaxSize(),
        )
    }
}

/** Each Activity/Dialog window owns its bars; reapply after theme changes and focus returns. */
@Composable
internal fun SystemBarAppearance() {
    val view = LocalView.current
    val light = MaterialTheme.colorScheme.surface.luminance() > 0.5f
    val dialogWindow = generateSequence(view as android.view.View?) { it.parent as? android.view.View }
        .filterIsInstance<DialogWindowProvider>().firstOrNull()?.window
    val window = dialogWindow ?: run {
        var context = view.context
        while (context is android.content.ContextWrapper && context !is android.app.Activity) context = context.baseContext
        (context as? android.app.Activity)?.window
    }
    fun apply() {
        if (window != null) WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = light
            isAppearanceLightNavigationBars = light
        }
    }
    SideEffect { apply(); view.post { apply() } }
    DisposableEffect(view, window, light) {
        val update = Runnable { apply() }
        val listener = android.view.ViewTreeObserver.OnWindowFocusChangeListener { focused -> if (focused) view.post(update) }
        view.viewTreeObserver.addOnWindowFocusChangeListener(listener)
        view.post(update)
        onDispose {
            if (view.viewTreeObserver.isAlive) view.viewTreeObserver.removeOnWindowFocusChangeListener(listener)
            view.removeCallbacks(update)
        }
    }
}

@Composable
fun PorosBackground(modifier: Modifier = Modifier, content: @Composable BoxScope.() -> Unit) {
    CompositionLocalProvider(LocalContentColor provides MaterialTheme.colorScheme.onSurface) {
        Box(modifier.fillMaxSize().background(MaterialTheme.colorScheme.background), content = content)
    }
}

@Composable
internal fun PorosCard(
    modifier: Modifier = Modifier,
    contentPadding: Dp = 16.dp,
    verticalSpacing: Dp = 8.dp,
    content: @Composable ColumnScope.() -> Unit,
) {
    val tones = LocalAtmosphere.current
    val shape = RoundedCornerShape(10.dp)
    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(shape)
            .background(tones.panel, shape)
            .border(1.dp, tones.border, shape)
            .padding(contentPadding),
        verticalArrangement = Arrangement.spacedBy(verticalSpacing),
        content = content,
    )
}

@Composable
internal fun IconBadge(icon: ImageVector, positive: Boolean = false, modifier: Modifier = Modifier) {
    val tones = LocalAtmosphere.current
    val shape = RoundedCornerShape(6.dp)
    Box(
        modifier = modifier
            .size(34.dp)
            .clip(shape)
            .background(if (positive) tones.positive.copy(alpha = 0.12f) else tones.surfaceSecondary, shape)
            .border(1.dp, if (positive) tones.positive.copy(alpha = 0.28f) else tones.border, shape),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            icon,
            null,
            Modifier.size(17.dp),
            tint = if (positive) tones.positive else MaterialTheme.colorScheme.onSurface,
        )
    }
}

@Composable
internal fun LedgerRow(
    icon: ImageVector,
    title: String,
    detail: String,
    amount: String,
    positive: Boolean = false,
    dense: Boolean = false,
    onClick: () -> Unit,
) {
    val tones = LocalAtmosphere.current
    val largeText = LocalDensity.current.fontScale > 1.3f
    val shape = RoundedCornerShape(10.dp)
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(tones.panel, shape)
            .border(1.dp, tones.border, shape)
            .porosClickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = if (dense) 10.dp else 13.dp)
            .semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconBadge(icon, positive)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            if (largeText) {
                Text(title, style = MaterialTheme.typography.titleSmall)
                Text(
                    amount,
                    style = MaterialTheme.typography.titleMedium,
                    color = if (positive) tones.positive else MaterialTheme.colorScheme.onSurface,
                )
            } else Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(title, style = MaterialTheme.typography.titleSmall, modifier = Modifier.weight(1f))
                Text(
                    amount,
                    style = MaterialTheme.typography.titleSmall,
                    modifier = Modifier.widthIn(max = 170.dp),
                    color = if (positive) tones.positive else MaterialTheme.colorScheme.onSurface,
                )
            }
            Text(detail, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
internal fun PorosProgressBar(
    fraction: Float,
    color: androidx.compose.ui.graphics.Color,
    modifier: Modifier = Modifier,
    height: Dp = 5.dp,
) {
    val clamped = fraction.coerceIn(0f, 1f)
    val shape = RoundedCornerShape(2.dp)
    Box(
        modifier = modifier
            .fillMaxWidth()
            .height(height)
            .clip(shape)
            .background(LocalAtmosphere.current.surfaceSecondary, shape),
    ) {
        if (clamped > 0f) {
            Box(
                modifier = Modifier
                    .fillMaxWidth(clamped)
                    .fillMaxHeight()
                    .background(color, shape),
            )
        }
    }
}

@Composable
internal fun FinancialProgress(fraction: Float, over: Boolean, description: String) {
    val tones = LocalAtmosphere.current
    val barColor = when {
        over -> MaterialTheme.colorScheme.error
        fraction >= 0.85f -> tones.warning
        else -> tones.signal
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        PorosProgressBar(fraction = fraction, color = barColor, height = 6.dp)
        Text(
            description,
            style = MaterialTheme.typography.bodySmall,
            color = if (over) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}
