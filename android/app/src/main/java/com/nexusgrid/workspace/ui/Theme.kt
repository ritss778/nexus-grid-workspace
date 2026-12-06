package com.nexusgrid.workspace.ui

import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.MaterialExpressiveTheme
import androidx.compose.material3.MotionScheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp

/**
 * NEXUS-GRID's native screens use the dashboard's own palette (theme preset + accent chosen in the dashboard),
 * not the phone's wallpaper colours, so the launcher, quick settings and dialogs look like the same app.
 */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun NexusTheme(content: @Composable () -> Unit) {
    val p by DashTheme.palette.collectAsState()
    val mix = { a: Color, b: Color, f: Float -> lerp(a, b, f) }
    val base = if (p.dark) darkColorScheme() else lightColorScheme()
    val scheme = base.copy(
        primary = p.accent, onPrimary = p.onAccent,
        primaryContainer = mix(p.card, p.accent, if (p.dark) .32f else .16f), onPrimaryContainer = if (p.dark) Color.White else mix(p.accent, Color.Black, .35f),
        secondary = p.accent2, onSecondary = p.onAccent, secondaryContainer = mix(p.card, p.accent2, .16f), onSecondaryContainer = p.text,
        tertiary = p.accent2,
        background = p.bg, onBackground = p.text,
        surface = p.bg, onSurface = p.text, surfaceVariant = mix(p.bg, p.card, .5f), onSurfaceVariant = p.muted,
        surfaceContainerLowest = p.card, surfaceContainerLow = mix(p.card, p.bg, .25f), surfaceContainer = mix(p.card, p.bg, .45f),
        surfaceContainerHigh = mix(p.card, p.bg, .7f), surfaceContainerHighest = mix(p.bg, p.line, .45f),
        outline = p.line, outlineVariant = mix(p.line, p.bg, .4f),
        error = p.crit, tertiaryContainer = mix(p.card, p.accent2, .16f),
    )
    // springy expressive motion in Full / Balanced, calmer standard motion when the dashboard is set to Light effects or Lite smoothness
    MaterialExpressiveTheme(colorScheme = scheme, motionScheme = if (p.motion) MotionScheme.expressive() else MotionScheme.standard(), content = content)
}
