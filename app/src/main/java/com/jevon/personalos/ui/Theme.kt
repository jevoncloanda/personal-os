package com.jevon.personalos.ui

import android.os.Build
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.jevon.personalos.R
import com.jevon.personalos.data.Settings
import com.jevon.personalos.data.ThemeMode

private val LightColors = lightColorScheme(
    primary = Color(0xFF111113), onPrimary = Color.White,
    primaryContainer = Color(0xFFEBEBE7), onPrimaryContainer = Color(0xFF111113),
    secondary = Color(0xFF3F3F46), onSecondary = Color.White,
    secondaryContainer = Color(0xFFEBEBE7), onSecondaryContainer = Color(0xFF111113),
    tertiary = Color(0xFF1E8E5A), onTertiary = Color.White,
    tertiaryContainer = Color(0xFFE2F3EA), onTertiaryContainer = Color(0xFF0D4A2E),
    surface = Color(0xFFF5F5F3), onSurface = Color(0xFF111113),
    background = Color(0xFFF5F5F3), onBackground = Color(0xFF111113),
    surfaceContainer = Color(0xFFFFFFFF), surfaceContainerLow = Color(0xFFEFEFEC),
    surfaceContainerLowest = Color(0xFFFFFFFF), surfaceContainerHigh = Color(0xFFEBEBE7),
    surfaceContainerHighest = Color(0xFFDFDFDA),
    surfaceBright = Color(0xFFFFFFFF), surfaceDim = Color(0xFFE5E5E0),
    surfaceVariant = Color(0xFFEBEBE7), onSurfaceVariant = Color(0xFF66666E),
    outline = Color(0xFFB5B5AE), outlineVariant = Color(0xFFDFDFDA),
    inverseSurface = Color(0xFF151517), inverseOnSurface = Color(0xFFF4F4F5), inversePrimary = Color(0xFFF4F4F5),
    error = Color(0xFFBE123C), onError = Color.White, errorContainer = Color(0xFFFDE8ED), onErrorContainer = Color(0xFFBE123C),
)

private val DarkColors = darkColorScheme(
    primary = Color(0xFFF4F4F5), onPrimary = Color(0xFF0A0A0B),
    primaryContainer = Color(0xFF1E1E22), onPrimaryContainer = Color(0xFFF4F4F5),
    secondary = Color(0xFFD4D4D8), onSecondary = Color(0xFF0A0A0B),
    secondaryContainer = Color(0xFF1E1E22), onSecondaryContainer = Color(0xFFF4F4F5),
    tertiary = Color(0xFF4ADE9F), onTertiary = Color(0xFF0A0A0B),
    tertiaryContainer = Color(0xFF122C21), onTertiaryContainer = Color(0xFF4ADE9F),
    surface = Color(0xFF0A0A0B), onSurface = Color(0xFFF4F4F5),
    background = Color(0xFF0A0A0B), onBackground = Color(0xFFF4F4F5),
    surfaceContainer = Color(0xFF151517), surfaceContainerLow = Color(0xFF111113),
    surfaceContainerLowest = Color(0xFF0A0A0B), surfaceContainerHigh = Color(0xFF1E1E22),
    surfaceContainerHighest = Color(0xFF26262B),
    surfaceBright = Color(0xFF2B2B31), surfaceDim = Color(0xFF0A0A0B),
    surfaceVariant = Color(0xFF1E1E22), onSurfaceVariant = Color(0xFF9A9AA3),
    outline = Color(0xFF3E3E46), outlineVariant = Color(0xFF26262B),
    inverseSurface = Color(0xFFF4F4F5), inverseOnSurface = Color(0xFF0A0A0B), inversePrimary = Color(0xFF111113),
    error = Color(0xFFF43F5E), onError = Color.White, errorContainer = Color(0xFF2C1219), onErrorContainer = Color(0xFFF43F5E),
)

// One bundled variable face, explicitly instantiated for Android 26+; no network font loading.
@OptIn(ExperimentalTextApi::class)
private val Inter = FontFamily(*listOf(400, 500, 600).map { weight ->
    Font(
        R.font.inter_variable,
        weight = FontWeight(weight),
        variationSettings = FontVariation.Settings(FontVariation.weight(weight), FontVariation.opticalSizing(14.sp)),
    )
}.toTypedArray())

private fun type(size: Int, line: Int, weight: FontWeight = FontWeight.Normal, tracking: Float = 0f, figures: Boolean = false) =
    TextStyle(
        fontFamily = Inter,
        fontSize = size.sp,
        lineHeight = line.sp,
        fontWeight = weight,
        letterSpacing = tracking.sp,
        fontFeatureSettings = if (figures) "tnum" else null,
    )

private val AppTypography = Typography(
    displayLarge = type(44, 52, FontWeight.SemiBold, -1.1f, true),
    displayMedium = type(38, 44, FontWeight.SemiBold, -1.0f, true),
    displaySmall = type(34, 40, FontWeight.SemiBold, -0.9f, true),
    headlineLarge = type(26, 32, FontWeight.SemiBold, -0.65f, true),
    headlineMedium = type(22, 28, FontWeight.SemiBold, -0.45f, true),
    headlineSmall = type(20, 26, FontWeight.SemiBold, -0.35f, true),
    titleLarge = type(18, 24, FontWeight.SemiBold, -0.25f, true),
    titleMedium = type(15, 21, FontWeight.SemiBold, -0.15f, true),
    titleSmall = type(14, 20, FontWeight.Medium, -0.1f, true),
    bodyLarge = type(15, 22),
    bodyMedium = type(14, 20),
    bodySmall = type(12, 17, tracking = 0.05f),
    labelLarge = type(14, 20, FontWeight.Medium, -0.05f),
    labelMedium = type(12, 16, FontWeight.Medium, 0.1f),
    labelSmall = type(11, 15, FontWeight.Medium, 0.15f),
)

@Immutable
data class Atmosphere(
    val sky: Color,
    val mist: Color,
    val ground: Color,
    val panel: Color,
    val border: Color,
    val positive: Color,
    val warning: Color,
    val signal: Color,
    val surfaceSecondary: Color,
    val isDark: Boolean,
)

private val DayAtmosphere = Atmosphere(
    sky = LightColors.background,
    mist = LightColors.background,
    ground = LightColors.background,
    panel = Color(0xFFFFFFFF),
    border = Color(0xFFDFDFDA),
    positive = Color(0xFF1E8E5A),
    warning = Color(0xFFC67D14),
    signal = Color(0xFFD93829),
    surfaceSecondary = Color(0xFFEBEBE7),
    isDark = false,
)

private val NightAtmosphere = Atmosphere(
    sky = DarkColors.background,
    mist = DarkColors.background,
    ground = DarkColors.background,
    panel = Color(0xFF151517),
    border = Color(0xFF26262B),
    positive = Color(0xFF4ADE9F),
    warning = Color(0xFFF5B14C),
    signal = Color(0xFFFF4B3A),
    surfaceSecondary = Color(0xFF1E1E22),
    isDark = true,
)

val LocalAtmosphere = staticCompositionLocalOf { DayAtmosphere }

@Composable
fun PersonalOsTheme(settings: Settings = Settings(), content: @Composable () -> Unit) {
    val dark = when (settings.theme) {
        ThemeMode.SYSTEM -> isSystemInDarkTheme()
        ThemeMode.LIGHT -> false
        ThemeMode.DARK -> true
    }
    val base = if (dark) DarkColors else LightColors
    val colors = if (settings.dynamicColor && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        val dynamic = if (dark) dynamicDarkColorScheme(LocalContext.current) else dynamicLightColorScheme(LocalContext.current)
        // Preserve opt-in wallpaper setting for secondary supporting tints without disturbing Swiss monochrome surfaces or primary actions.
        base.copy(
            secondary = dynamic.secondary,
            onSecondary = dynamic.onSecondary,
            secondaryContainer = dynamic.secondaryContainer,
            onSecondaryContainer = dynamic.onSecondaryContainer,
        )
    } else base
    CompositionLocalProvider(LocalAtmosphere provides if (dark) NightAtmosphere else DayAtmosphere) {
        MaterialTheme(
            colorScheme = colors,
            typography = AppTypography,
            shapes = Shapes(
                extraSmall = RoundedCornerShape(6.dp),
                small = RoundedCornerShape(8.dp),
                medium = RoundedCornerShape(10.dp),
                large = RoundedCornerShape(12.dp),
                extraLarge = RoundedCornerShape(16.dp),
            ),
            content = content,
        )
    }
}
