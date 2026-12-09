package com.katariasyntex.bizapp.native.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * Colours copied from apps/app/src/main/ui/globals.css (the five skins,
 * light and dark). Geometry follows design.md Section 2.0 phone values:
 * gutter 18dp below 768px, control height 44dp, large control 48dp,
 * icons 20dp, body text 15sp, page heading 28sp.
 */
object Dim {
    val gutter = 18.dp
    val space2 = 8.dp
    val space3 = 12.dp
    val space4 = 16.dp
    val space5 = 20.dp
    val space6 = 24.dp
    val controlH = 44.dp
    val controlHLg = 48.dp
    val iconSize = 20.dp
    val iconSizeSm = 16.dp
    val radiusControl = 14.dp // shape-xl
    val radiusSurface = 20.dp // shape-2xl
    val radiusOverlay = 28.dp // shape-3xl
    val radiusFull = 999.dp
    val surfacePad = 16.dp
    val phoneNavPeek = 56.dp
    val phoneNavMaxW = 320.dp
    val sheetIslandGap = 12.dp
}

enum class ColorMode { Light, Dark, System }

data class Skin(
    val id: String,
    val label: String,
    val light: Palette,
    val dark: Palette,
)

data class Palette(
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
)

private fun c(hex: Long) = Color(hex)

val SKINS: List<Skin> = listOf(
    Skin(
        "tokyo", "Tokyo",
        Palette(c(0xFFF3F4F8), c(0xFF171920), c(0xFFFFFFFF), c(0xFFFFFFFF), c(0xFF3C4BAF), c(0xFFFFFFFF), c(0xFFEDEFF4), c(0xFF434650), c(0xFF60636C), c(0xFFE4EBFF), c(0xFF354396), c(0xFFDDDEE4), c(0xFFA6A8AF), c(0xFFECEEF2)),
        Palette(c(0xFF101115), c(0xFFEEEFF3), c(0xFF181A1F), c(0xFF1F2025), c(0xFF889EF6), c(0xFF0F153E), c(0xFF292B30), c(0xFFD0D2D9), c(0xFFA5A7B0), c(0xFF222841), c(0xFFBACEFF), c(0xFF2D2F34), c(0xFF4E4F54), c(0xFF0C0D11)),
    ),
    Skin(
        "solar-blue", "Solar blue",
        Palette(c(0xFFF2F5F8), c(0xFF141A20), c(0xFFFFFFFF), c(0xFFFFFFFF), c(0xFF006EBE), c(0xFFFFFFFF), c(0xFFECF0F3), c(0xFF3F4750), c(0xFF5D646C), c(0xFFDBEEFF), c(0xFF004E8F), c(0xFFDBDFE4), c(0xFFA3A9AF), c(0xFFEBEEF2)),
        Palette(c(0xFF0F1215), c(0xFFECEFF3), c(0xFF171B1E), c(0xFF1D2125), c(0xFF6DB0F4), c(0xFF001B3A), c(0xFF282C2F), c(0xFFCED3D9), c(0xFFA2A8B0), c(0xFF172C40), c(0xFFA4D6FF), c(0xFF2C3033), c(0xFF4C5053), c(0xFF0B0E11)),
    ),
    Skin(
        "matcha", "Matcha",
        Palette(c(0xFFF2F5F2), c(0xFF151B16), c(0xFFFFFFFF), c(0xFFFFFFFF), c(0xFF396B41), c(0xFFFFFFFF), c(0xFFECF0ED), c(0xFF404941), c(0xFF5E665E), c(0xFFDFF2E1), c(0xFF2F5836), c(0xFFDBE0DC), c(0xFFA4AAA4), c(0xFFEBEFEB)),
        Palette(c(0xFF0F130F), c(0xFFEDF0ED), c(0xFF171B18), c(0xFF1D221E), c(0xFF84C38D), c(0xFF022209), c(0xFF282C29), c(0xFFCFD4CF), c(0xFFA2AAA3), c(0xFF1C301F), c(0xFFB0DFB6), c(0xFF2C302D), c(0xFF4D504D), c(0xFF0B0E0B)),
    ),
    Skin(
        "nord", "Nord",
        Palette(c(0xFFF0F5F9), c(0xFF111B21), c(0xFFFFFFFF), c(0xFFFFFFFF), c(0xFF3D667E), c(0xFFFFFFFF), c(0xFFEAF0F4), c(0xFF3A4952), c(0xFF58656E), c(0xFFDDEFFA), c(0xFF305265), c(0xFFD8E0E5), c(0xFFA0AAB0), c(0xFFE8EFF3)),
        Palette(c(0xFF0D1216), c(0xFFEBF0F3), c(0xFF151B1F), c(0xFF1A2226), c(0xFF8DB8D3), c(0xFF081D29), c(0xFF262C30), c(0xFFCBD4DA), c(0xFF9EAAB1), c(0xFF1A2D38), c(0xFFB6D6EB), c(0xFF2A3034), c(0xFF4B5054), c(0xFF090E11)),
    ),
    Skin(
        "graphite", "Graphite",
        Palette(c(0xFFF4F4F6), c(0xFF18191C), c(0xFFFFFFFF), c(0xFFFFFFFF), c(0xFF2A2B2E), c(0xFFFFFFFF), c(0xFFEEEFF1), c(0xFF45464A), c(0xFF626366), c(0xFFDFE2E7), c(0xFF202124), c(0xFFDEDFE0), c(0xFFA8A9AB), c(0xFFEDEEEF)),
        Palette(c(0xFF111213), c(0xFFEEEFF0), c(0xFF191A1C), c(0xFF202022), c(0xFFDDDEE1), c(0xFF1E1F21), c(0xFF2A2B2D), c(0xFFD1D2D5), c(0xFFA6A8AA), c(0xFF323438), c(0xFFF0F1F3), c(0xFF2E2F31), c(0xFF4E4F51), c(0xFF0D0D0E)),
    ),
)

/** Extra semantic colours that are not part of the Material scheme. */
data class KatariaColors(
    val mutedForeground: Color,
    val secondaryForeground: Color,
    val accent: Color,
    val accentForeground: Color,
    val border: Color,
    val inputEdge: Color,
    val sidebar: Color,
    val destructive: Color,
    val success: Color,
    val warning: Color,
    val info: Color,
    val isDark: Boolean,
    val card: Color,
    val popover: Color,
    val muted: Color,
) {
    /** Translucent solid for floating circles - no live backdrop blur,
     *  so it stays fast on cheap phones while looking the same. */
    val glass: Color get() = if (isDark) popover.copy(alpha = 0.85f) else card.copy(alpha = 0.80f)
    val phoneBar: Color get() = if (isDark) popover.copy(alpha = 0.92f) else card.copy(alpha = 0.94f)
}

val LocalKataria = staticCompositionLocalOf<KatariaColors> {
    error("KatariaColors not provided")
}

@Composable
fun KatariaTheme(
    skin: Skin,
    mode: ColorMode,
    textScale: Float = 1f,
    content: @Composable () -> Unit,
) {
    val systemDark = isSystemInDarkTheme()
    val dark = when (mode) {
        ColorMode.Light -> false
        ColorMode.Dark -> true
        ColorMode.System -> systemDark
    }
    val p = if (dark) skin.dark else skin.light
    val scheme = if (dark) {
        darkColorScheme(
            primary = p.primary, onPrimary = p.onPrimary,
            background = p.background, onBackground = p.foreground,
            surface = p.card, onSurface = p.foreground,
            surfaceVariant = p.muted, onSurfaceVariant = p.secondaryForeground,
            secondary = p.muted, onSecondary = p.secondaryForeground,
            tertiary = p.accent, onTertiary = p.accentForeground,
            outline = p.border, outlineVariant = p.border,
            error = if (dark) c(0xFFFF9A9F) else c(0xFFB73545),
            onError = if (dark) c(0xFF230A0D) else c(0xFFFFFFFF),
            surfaceContainer = p.popover,
            surfaceContainerHigh = p.popover,
            surfaceContainerLow = p.background,
            surfaceContainerHighest = p.muted,
            surfaceContainerLowest = p.background,
        )
    } else {
        lightColorScheme(
            primary = p.primary, onPrimary = p.onPrimary,
            background = p.background, onBackground = p.foreground,
            surface = p.card, onSurface = p.foreground,
            surfaceVariant = p.muted, onSurfaceVariant = p.secondaryForeground,
            secondary = p.muted, onSecondary = p.secondaryForeground,
            tertiary = p.accent, onTertiary = p.accentForeground,
            outline = p.border, outlineVariant = p.border,
            error = c(0xFFB73545), onError = c(0xFFFFFFFF),
            surfaceContainer = p.popover,
            surfaceContainerHigh = p.popover,
            surfaceContainerLow = p.background,
            surfaceContainerHighest = p.muted,
            surfaceContainerLowest = p.background,
        )
    }
    val extra = KatariaColors(
        mutedForeground = p.mutedForeground,
        secondaryForeground = p.secondaryForeground,
        accent = p.accent,
        accentForeground = p.accentForeground,
        border = p.border,
        inputEdge = p.input,
        sidebar = p.sidebar,
        destructive = if (dark) c(0xFFFF9A9F) else c(0xFFB73545),
        success = if (dark) c(0xFF8ED9B0) else c(0xFF27724E),
        warning = if (dark) c(0xFFEFC278) else c(0xFF89600E),
        info = if (dark) c(0xFF8CC2F0) else c(0xFF2A6496),
        isDark = dark,
        card = p.card,
        popover = p.popover,
        muted = p.muted,
    )
    val typography = Typography(
        bodyLarge = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.Normal, fontSize = (15 * textScale).sp, lineHeight = (22 * textScale).sp),
        bodyMedium = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.Normal, fontSize = (15 * textScale).sp, lineHeight = (22 * textScale).sp),
        bodySmall = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.Normal, fontSize = (13 * textScale).sp, lineHeight = (18 * textScale).sp),
        titleLarge = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.SemiBold, fontSize = (28 * textScale).sp, lineHeight = (34 * textScale).sp, letterSpacing = (-0.02 * textScale).sp),
        titleMedium = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.SemiBold, fontSize = (16 * textScale).sp, lineHeight = (22 * textScale).sp),
        titleSmall = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.SemiBold, fontSize = (15 * textScale).sp, lineHeight = (20 * textScale).sp),
        labelLarge = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.SemiBold, fontSize = (15 * textScale).sp, lineHeight = (20 * textScale).sp),
        labelMedium = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.Medium, fontSize = (13 * textScale).sp, lineHeight = (18 * textScale).sp),
        labelSmall = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.Medium, fontSize = (12 * textScale).sp, lineHeight = (16 * textScale).sp),
    )
    CompositionLocalProvider(LocalKataria provides extra) {
        MaterialTheme(colorScheme = scheme, typography = typography, content = content)
    }
}

