package com.nexusgrid.workspace.ui.kit

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.CenterFocusStrong
import androidx.compose.material.icons.outlined.Remove
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import kotlin.math.*

/**
 * A native slippy map on the dashboard's own cached tile proxy (/tiles/streets | dark+darklabels, the same tiles the web's Leaflet maps use).
 * Fits all markers and the route on open; drag to pan, double-tap or +/- to zoom, tap a marker to pick it. No map SDK, no API key.
 */
data class MapPin(val lat: Double, val lon: Double, val label: String = "", val color: Color = Color(0xFF0A84FF))

private const val TS = 256.0
private fun wx(lon: Double, z: Int) = (lon + 180) / 360 * TS * (1 shl z)
private fun wy(lat: Double, z: Int): Double { val r = Math.toRadians(lat.coerceIn(-85.0, 85.0)); return (1 - ln(tan(r) + 1 / cos(r)) / PI) / 2 * TS * (1 shl z) }

@Composable
fun GTileMap(pins: List<MapPin>, route: List<Pair<Double, Double>> = emptyList(), modifier: Modifier = Modifier, height: Dp = 280.dp,
             focus: Pair<Double, Double>? = null, onPick: (Int) -> Unit = {}) {
    val p = G.p; val dens = LocalDensity.current
    val scale = dens.density / 2f                                       // one 256-px tile drawn at 128 dp: sharp and light
    val pts = (pins.map { it.lat to it.lon } + route).filter { it.first != 0.0 || it.second != 0.0 }
    BoxWithConstraints(modifier.fillMaxWidth().height(height).clip(RoundedCornerShape(G.radius)).background(if (p.dark) Color(0xFF1B1F27) else Color(0xFFE8ECF2)).border(1.dp, p.line, RoundedCornerShape(G.radius))) {
        val wPx = constraints.maxWidth / scale; val hPx = constraints.maxHeight / scale       // in tile pixels
        fun fit(): Triple<Int, Double, Double> {
            if (pts.isEmpty()) return Triple(2, wx(0.0, 2), wy(20.0, 2))                  // default view when nothing is placed yet
            for (z in 17 downTo 2) {
                val xs = pts.map { wx(it.second, z) }; val ys = pts.map { wy(it.first, z) }
                if (xs.max() - xs.min() <= wPx * .8 && ys.max() - ys.min() <= hPx * .8 || z == 2) return Triple(if (pts.size == 1) min(z, 15) else z, (xs.max() + xs.min()) / 2, (ys.max() + ys.min()) / 2)
            }
            return Triple(2, 0.0, 0.0)
        }
        var view by remember(pts) { mutableStateOf(fit()) }
        LaunchedEffect(focus) { focus?.let { (la, lo) -> val z = max(view.first, 14); view = Triple(z, wx(lo, z), wy(la, z)) } }
        val (z, cx, cy) = view
        val left = cx - wPx / 2; val top = cy - hPx / 2
        val n = 1 shl z
        val layers = if (p.dark) listOf("dark", "darklabels") else listOf("streets")
        val tile = with(dens) { (TS * scale).toFloat().toDp() }
        Box(Modifier.fillMaxSize()
            .pointerInput(z) { detectDragGestures { ch, d -> ch.consume(); view = Triple(view.first, view.second - d.x / scale, view.third - d.y / scale) } }
            .pointerInput(pins, z, cx, cy) { detectTapGestures(onDoubleTap = { o -> if (z < 18) view = Triple(z + 1, (left + o.x / scale) * 2, (top + o.y / scale) * 2) },
                onTap = { o -> val hit = pins.indices.minByOrNull { i -> hypot(wx(pins[i].lon, z) - left - o.x / scale, wy(pins[i].lat, z) - top - o.y / scale) }
                    if (hit != null && hypot(wx(pins[hit].lon, z) - left - o.x / scale, wy(pins[hit].lat, z) - top - o.y / scale) < 22 / scale * dens.density) onPick(hit) }) }) {
            for (tx in floor(left / TS).toInt()..floor((left + wPx) / TS).toInt()) for (ty in floor(top / TS).toInt()..floor((top + hPx) / TS).toInt()) {
                if (ty < 0 || ty >= n) continue
                val x = ((tx % n) + n) % n
                val off = IntOffset(((tx * TS - left) * scale).roundToInt(), ((ty * TS - top) * scale).roundToInt())
                layers.forEach { l -> coil3.compose.AsyncImage("${Net.BASE}/tiles/$l/$z/$x/$ty", null, Modifier.offset { off }.size(tile), contentScale = ContentScale.FillBounds) }
            }
            Canvas(Modifier.fillMaxSize()) {
                fun at(la: Double, lo: Double) = Offset(((wx(lo, z) - left) * scale).toFloat(), ((wy(la, z) - top) * scale).toFloat())
                if (route.size > 1) { val path = Path(); route.forEachIndexed { i, (la, lo) -> val o = at(la, lo); if (i == 0) path.moveTo(o.x, o.y) else path.lineTo(o.x, o.y) }
                    drawPath(path, p.accent, style = Stroke(4.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round)) }
                pins.forEach { pin -> val o = at(pin.lat, pin.lon)
                    drawCircle(Color.White, 9.dp.toPx(), o); drawCircle(pin.color, 6.5.dp.toPx(), o) }
            }
        }
        Column(Modifier.align(Alignment.TopEnd).padding(6.dp).clip(RoundedCornerShape(12.dp)).background(p.card.copy(alpha = .92f))) {
            IconButton(onClick = { if (z < 18) view = Triple(z + 1, cx * 2, cy * 2) }) { Icon(Icons.Outlined.Add, "Zoom in", tint = p.text) }
            IconButton(onClick = { if (z > 2) view = Triple(z - 1, cx / 2, cy / 2) }) { Icon(Icons.Outlined.Remove, "Zoom out", tint = p.text) }
            IconButton(onClick = { view = fit() }) { Icon(Icons.Outlined.CenterFocusStrong, "Fit everything", tint = p.text) }
        }
        Text("© OpenStreetMap · CARTO", style = G.text(9, color = p.muted), modifier = Modifier.align(Alignment.BottomEnd).padding(4.dp))
    }
}
