package com.jevon.personalos.widget

import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.GlanceModifier
import androidx.glance.appwidget.cornerRadius
import androidx.glance.background
import androidx.glance.layout.*
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider
import com.jevon.personalos.R

internal val widgetFrameRadius = 18.dp
internal val widgetPanelRadius = 10.dp

@Composable
internal fun WidgetTitle(title: String, compact: Boolean = false, accentDot: Boolean = true) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        if (accentDot && !compact) {
            Box(
                GlanceModifier.size(6.dp)
                    .background(ColorProvider(R.color.widget_accent))
                    .cornerRadius(3.dp),
            ) {}
            Spacer(GlanceModifier.width(6.dp))
        }
        Text(
            text = title,
            maxLines = 1,
            style = TextStyle(
                color = ColorProvider(if (compact) R.color.widget_muted else R.color.widget_text),
                fontSize = if (compact) 11.sp else 13.sp,
                fontWeight = FontWeight.Bold,
            ),
        )
    }
}
