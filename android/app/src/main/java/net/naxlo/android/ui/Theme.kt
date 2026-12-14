package net.naxlo.android.ui

import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import net.naxlo.android.core.THEME_IDS

/**
 * The desktop design language, ported: near-black surfaces, one restrained
 * accent, and the same ten palettes the Windows/Linux/macOS editions ship.
 *
 * Ids, kinds and hexes mirror `src/shared/themes.ts` and
 * `src/renderer/src/styles/themes.css`; `dark` stays the default so the
 * shipped look is unchanged for anyone who never opens Settings.
 */

/** Surface values of one palette, as ARGB longs. */
private data class Surfaces(
    val day: Boolean,
    val bg: Long,
    val elevated: Long,
    val variant: Long,
    val text: Long,
    val dim: Long,
    val outline: Long,
    val error: Long
)

private val SURFACES: Map<String, Surfaces> = mapOf(
    /* ---- night family ------------------------------------------------ */
    "dark" to Surfaces(false, 0xFF05060A, 0xFF0A0C12, 0xFF12151C, 0xFFE9EDF3, 0xFF9AA5B4, 0xFF232A36, 0xFFF87171),
    "midnight" to Surfaces(false, 0xFF04060E, 0xFF0A1020, 0xFF121A30, 0xFFE6ECFF, 0xFF98A4C6, 0xFF232B45, 0xFFF87171),
    "graphite" to Surfaces(false, 0xFF07070A, 0xFF101014, 0xFF17171C, 0xFFECECEE, 0xFFA1A1A6, 0xFF2A2A30, 0xFFF87171),
    "noir" to Surfaces(false, 0xFF000000, 0xFF0B0B0B, 0xFF141414, 0xFFF4F4F4, 0xFFA8A8A8, 0xFF2C2C2C, 0xFFFF8A8A),
    "forest" to Surfaces(false, 0xFF040906, 0xFF0A130E, 0xFF111C15, 0xFFE6F2EA, 0xFF93A89C, 0xFF223028, 0xFFF87171),
    "ember" to Surfaces(false, 0xFF0A0705, 0xFF14100B, 0xFF1D1811, 0xFFF6ECE2, 0xFFB3A08D, 0xFF33291F, 0xFFF87171),
    "plum" to Surfaces(false, 0xFF08050D, 0xFF110B1A, 0xFF191126, 0xFFEFE8F7, 0xFFA79AB5, 0xFF2A2038, 0xFFF87171),
    /* ---- day family -------------------------------------------------- */
    "light" to Surfaces(true, 0xFFF4F6FA, 0xFFFFFFFF, 0xFFE8ECF3, 0xFF10151F, 0xFF4A5568, 0xFFC3CBD8, 0xFFB91C1C),
    "paper" to Surfaces(true, 0xFFF7F3EA, 0xFFFFFDF8, 0xFFEFE8DA, 0xFF23201A, 0xFF5D574C, 0xFFD6CDBB, 0xFFB3352F),
    "frost" to Surfaces(true, 0xFFEEF3F8, 0xFFFFFFFF, 0xFFE1E9F2, 0xFF0F1A26, 0xFF46586B, 0xFFC2CEDC, 0xFFC0392B),
    // The photo family ships as its palette on Android: the picker tile shows
    // the photograph, the surfaces take its darkest corner. The wallpaper
    // itself is a desktop feature for now.
    "skyline" to Surfaces(false, 0xFF070B14, 0xFF0D1420, 0xFF131C2B, 0xFFE8EEF8, 0xFF9DAAC2, 0xFF24304A, 0xFFF87171),
    "aurora" to Surfaces(false, 0xFF04100C, 0xFF0A1A14, 0xFF0F241C, 0xFFE4F5EC, 0xFF96AEA2, 0xFF1F3A2E, 0xFFF87171),
    "damavand" to Surfaces(false, 0xFF0A1220, 0xFF101A2C, 0xFF16233A, 0xFFE7EDF7, 0xFF9CA8BF, 0xFF263349, 0xFFF87171),
    "dune" to Surfaces(false, 0xFF120C07, 0xFF1C140C, 0xFF261C11, 0xFFF7ECDF, 0xFFB3A08D, 0xFF3A2C1C, 0xFFF87171),
    "caspian" to Surfaces(false, 0xFF060D13, 0xFF0B1620, 0xFF101F2C, 0xFFE4EDF4, 0xFF98A7B6, 0xFF1F3140, 0xFFF87171),
    "hyrcanian" to Surfaces(false, 0xFF08100A, 0xFF0E1A10, 0xFF142417, 0xFFE6F1E7, 0xFF98AC9C, 0xFF213626, 0xFFF87171)
)

/** Anything the vault holds that this build does not know becomes `dark`. */
fun normaliseTheme(theme: String): String = if (THEME_IDS.contains(theme)) theme else "dark"

private fun surfaces(theme: String): Surfaces = SURFACES.getValue(normaliseTheme(theme))

/** True for the three day palettes — they also flip the system bars. */
fun isDayTheme(theme: String): Boolean = surfaces(theme).day

/** Pre-paint colour of a theme; also what the status bar is set to. */
fun themeBackground(theme: String): Color = Color(surfaces(theme).bg)

/** Raised surface colour; used for the navigation bar. */
fun themeElevated(theme: String): Color = Color(surfaces(theme).elevated)

/** Swatch dot in the Settings picker, so the name is not the only hint. */
fun themeSwatch(theme: String): Color = Color(surfaces(theme).variant)

private fun schemeOf(values: Surfaces): ColorScheme {
    val base = if (values.day) lightColorScheme() else darkColorScheme()
    return base.copy(
        // The accent is not a per-theme choice on Android: cyan by day-contrast.
        primary = if (values.day) Color(0xFF0E7490) else Color(0xFF22D3EE),
        onPrimary = if (values.day) Color(0xFFFFFFFF) else Color(0xFF04252B),
        secondary = if (values.day) Color(0xFF0369A1) else Color(0xFF38BDF8),
        background = Color(values.bg),
        onBackground = Color(values.text),
        surface = Color(values.elevated),
        onSurface = Color(values.text),
        surfaceVariant = Color(values.variant),
        onSurfaceVariant = Color(values.dim),
        outline = Color(values.outline),
        error = Color(values.error)
    )
}

@Composable
fun NaxloTheme(theme: String = "dark", content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = schemeOf(surfaces(theme)), content = content)
}
