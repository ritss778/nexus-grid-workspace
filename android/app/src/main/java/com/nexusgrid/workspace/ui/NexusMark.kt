package com.nexusgrid.workspace.ui

import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.Dp
import androidx.compose.foundation.layout.size

/**
 * The NEXUS-GRID mark — same drawing as the web (frontend/src/icons/NexusMark.tsx, 64-unit grid): a "G" made of one arc and a
 * bar with a spark, on a tile filled with the theme's own accent colours (DashPalette.markA → markB).
 */
@Composable
fun NexusMark(p: DashPalette, size: Dp, modifier: Modifier = Modifier) {
    Canvas(modifier.size(size)) {
        val u = this.size.minDimension / 64f
        drawRoundRect(Brush.linearGradient(listOf(p.markA, p.markB), Offset.Zero, Offset(this.size.width, this.size.height)),
            topLeft = Offset(2 * u, 2 * u), size = Size(60 * u, 60 * u), cornerRadius = CornerRadius(18 * u))
        val st = Stroke(width = 7 * u, cap = StrokeCap.Round)
        // arc of radius 15 round (32,32): from -39° (upper right) counter-clockwise to +8°, i.e. a 313° sweep
        drawArc(Color.White, startAngle = -39f, sweepAngle = -313f, useCenter = false,
            topLeft = Offset(17 * u, 17 * u), size = Size(30 * u, 30 * u), style = st)
        drawLine(Color.White, Offset(46.85f * u, 34.09f * u), Offset(33 * u, 34.09f * u), strokeWidth = 7 * u, cap = StrokeCap.Round)
        drawCircle(Color.White, radius = 3.6f * u, center = Offset(49 * u, 15 * u))
    }
}
