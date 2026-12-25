package com.katariasyntex.bizapp.threads.core.designsystem

import android.app.Activity
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat
import com.katariasyntex.bizapp.threads.R
import com.katariasyntex.bizapp.threads.core.data.ThemeMode

@Immutable
data class ThreadsColors(
    val isDark: Boolean,
    val background: Color,
    val foreground: Color,
    val card: Color,
    val popover: Color,
    val primary: Color,
    val onPrimary: Color,
    val muted: Color,
    val secondaryForeground: Color,
    val mutedForeground: Color,
    val accent: Color,
    val accentForeground: Color,
    val border: Color,
    val input: Color,
    val sidebar: Color,
    val destructive: Color,
    val onDestructive: Color,
    val success: Color,
    val warning: Color,
    val info: Color,
    val update: Color,
    val destructiveSoft: Color,
    val successSoft: Color,
    val warningSoft: Color,
    val infoSoft: Color,
    val updateSoft: Color,
    val scrim: Color,
)

val LightThreadsColors = ThreadsColors(
    isDark = false,
    background = Color(0xFFF5F6FA),
    foreground = Color(0xFF171920),
    card = Color(0xFFFFFFFF),
    popover = Color(0xFFFFFFFF),
    primary = Color(0xFF3C4BAF),
    onPrimary = Color(0xFFFFFFFF),
    muted = Color(0xFFEDEFF4),
    secondaryForeground = Color(0xFF434650),
    mutedForeground = Color(0xFF60636C),
    accent = Color(0xFFE4EBFF),
    accentForeground = Color(0xFF354396),
    border = Color(0xFFE1E3EA),
    input = Color(0xFF81838B),
    sidebar = Color(0xFFEEF0F5),
    destructive = Color(0xFFAD2E3E),
    onDestructive = Color(0xFFFFFFFF),
    success = Color(0xFF1F6644),
    warning = Color(0xFF7C5608),
    info = Color(0xFF2A6496),
    update = Color(0xFF6B46B5),
    destructiveSoft = Color(0xFFFDF5F6),
    successSoft = Color(0xFFF4F8F6),
    warningSoft = Color(0xFFF8F5EE),
    infoSoft = Color(0xFFF4F7FA),
    updateSoft = Color(0xFFF6F4FA),
    scrim = Color(0x75110F1C),
)

val DarkThreadsColors = ThreadsColors(
    isDark = true,
    background = Color(0xFF0E1015),
    foreground = Color(0xFFEEEFF3),
    card = Color(0xFF1D1F26),
    popover = Color(0xFF292C35),
    primary = Color(0xFF889EF6),
    onPrimary = Color(0xFF0F153E),
    muted = Color(0xFF20232C),
    secondaryForeground = Color(0xFFD0D2D9),
    mutedForeground = Color(0xFFADB2BF),
    accent = Color(0xFF282F4D),
    accentForeground = Color(0xFFBACEFF),
    border = Color(0xFF2C303C),
    input = Color(0xFF717276),
    sidebar = Color(0xFF0B0C10),
    destructive = Color(0xFFFF9A9F),
    onDestructive = Color(0xFF230A0D),
    success = Color(0xFF8ED9B0),
    warning = Color(0xFFEFC278),
    info = Color(0xFF8CC2F0),
    update = Color(0xFFC3A8F5),
    destructiveSoft = Color(0xFF403138),
    successSoft = Color(0xFF2D3939),
    warningSoft = Color(0xFF3D3732),
    infoSoft = Color(0xFF2D3642),
    updateSoft = Color(0xFF343243),
    scrim = Color(0xB8020308),
)

val LocalThreadsColors = staticCompositionLocalOf { LightThreadsColors }
val LocalTextScale = staticCompositionLocalOf { 1f }

val InterFamily = FontFamily(
    Font(R.font.inter_variable, weight = FontWeight.Normal),
    Font(R.font.inter_variable, weight = FontWeight.Medium),
    Font(R.font.inter_variable, weight = FontWeight.SemiBold),
    Font(R.font.inter_variable, weight = FontWeight.Bold),
)

val ComfortaaFamily = FontFamily(
    Font(R.font.comfortaa_variable, weight = FontWeight.Medium),
    Font(R.font.comfortaa_variable, weight = FontWeight.SemiBold),
    Font(R.font.comfortaa_variable, weight = FontWeight.Bold),
)

fun threadsTypography(scale: Float): Typography {
    fun size(value: Float) = (value * scale).sp
    fun heading(weight: FontWeight, value: Float, line: Float) = TextStyle(
        fontFamily = ComfortaaFamily,
        fontWeight = weight,
        fontSize = size(value),
        lineHeight = size(line),
    )
    fun body(weight: FontWeight, value: Float, line: Float) = TextStyle(
        fontFamily = InterFamily,
        fontWeight = weight,
        fontSize = size(value),
        lineHeight = size(line),
    )
    return Typography(
        displayLarge = heading(FontWeight.Bold, 34f, 42f),
        displayMedium = heading(FontWeight.Bold, 30f, 38f),
        displaySmall = heading(FontWeight.Bold, 28f, 36f),
        headlineLarge = heading(FontWeight.Bold, 28f, 36f),
        headlineMedium = heading(FontWeight.SemiBold, 24f, 32f),
        headlineSmall = heading(FontWeight.SemiBold, 20f, 28f),
        titleLarge = heading(FontWeight.SemiBold, 20f, 26f),
        titleMedium = heading(FontWeight.SemiBold, 16f, 22f),
        titleSmall = heading(FontWeight.Medium, 14f, 20f),
        bodyLarge = body(FontWeight.Normal, 15f, 22f),
        bodyMedium = body(FontWeight.Normal, 14f, 20f),
        bodySmall = body(FontWeight.Normal, 13f, 18f),
        labelLarge = body(FontWeight.SemiBold, 14f, 20f),
        labelMedium = body(FontWeight.Medium, 13f, 18f),
        labelSmall = body(FontWeight.Medium, 12f, 16f),
    )
}

private fun ThreadsColors.toColorScheme(): ColorScheme {
    val base = if (isDark) darkColorScheme() else lightColorScheme()
    return base.copy(
        primary = primary,
        onPrimary = onPrimary,
        primaryContainer = accent,
        onPrimaryContainer = accentForeground,
        secondary = secondaryForeground,
        onSecondary = background,
        secondaryContainer = muted,
        onSecondaryContainer = foreground,
        tertiary = info,
        onTertiary = background,
        tertiaryContainer = infoSoft,
        onTertiaryContainer = info,
        background = background,
        onBackground = foreground,
        surface = card,
        onSurface = foreground,
        surfaceVariant = muted,
        onSurfaceVariant = mutedForeground,
        surfaceTint = primary,
        inverseSurface = foreground,
        inverseOnSurface = background,
        inversePrimary = primary,
        error = destructive,
        onError = onDestructive,
        errorContainer = destructiveSoft,
        onErrorContainer = destructive,
        outline = input,
        outlineVariant = border,
        scrim = scrim,
        surfaceBright = card,
        surfaceDim = background,
        surfaceContainer = card,
        surfaceContainerHigh = popover,
        surfaceContainerHighest = popover,
        surfaceContainerLow = background,
        surfaceContainerLowest = background,
    )
}

@Composable
fun ThreadsTheme(
    themeMode: ThemeMode,
    textSize: Int,
    content: @Composable () -> Unit,
) {
    val dark = when (themeMode) {
        ThemeMode.System -> isSystemInDarkTheme()
        ThemeMode.Light -> false
        ThemeMode.Dark -> true
    }
    val colors = if (dark) DarkThreadsColors else LightThreadsColors
    val scale = (textSize / 16f).coerceIn(0.75f, 1.25f)
    val typography = remember(scale) { threadsTypography(scale) }
    val colorScheme = remember(colors) { colors.toColorScheme() }
    val shapes = remember {
        Shapes(
            extraSmall = RoundedCornerShape(4.dp),
            small = RoundedCornerShape(8.dp),
            medium = RoundedCornerShape(12.dp),
            large = RoundedCornerShape(20.dp),
            extraLarge = RoundedCornerShape(28.dp),
        )
    }
    val view = LocalView.current
    if (!view.isInEditMode) {
        SideEffect {
            val window = (view.context as? Activity)?.window
            if (window != null) {
                val controller = WindowCompat.getInsetsController(window, view)
                controller.isAppearanceLightStatusBars = !dark
                controller.isAppearanceLightNavigationBars = !dark
            }
        }
    }
    CompositionLocalProvider(
        LocalThreadsColors provides colors,
        LocalTextScale provides scale,
    ) {
        MaterialTheme(
            colorScheme = colorScheme,
            typography = typography,
            shapes = shapes,
            content = content,
        )
    }
}

object ThreadsMotion {
    val Emphasized = androidx.compose.animation.core.CubicBezierEasing(0.2f, 0f, 0f, 1f)
    val Standard = androidx.compose.animation.core.CubicBezierEasing(0.2f, 0f, 0f, 1f)
    val Exit = androidx.compose.animation.core.CubicBezierEasing(0.4f, 0f, 1f, 1f)
    const val NAVIGATION_MS = 220
    const val ENTER_MS = 180
    const val EXIT_MS = 100
    const val DIALOG_MS = 200
}
