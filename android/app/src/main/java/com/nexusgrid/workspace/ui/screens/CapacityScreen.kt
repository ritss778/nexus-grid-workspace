package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Storage
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import org.json.JSONObject
import java.util.Locale

// Native version of the dashboard's Capacity planner (frontend/src/pages/Capacity.tsx). Backend: infra.py GET /app/api/infra/capacity
// → {pools[{name,size,used,pct,per_day,days_to_full,history[[t,used]]}]} (Prometheus, straight-line trend over 14 days). Read-only.
private fun gb(b: Double?) = when { b == null -> "—"; b >= 1e12 -> String.format(Locale.UK, "%.2f TB", b / 1e12); b >= 1e11 -> "${(b / 1e9).toInt()} GB"; else -> String.format(Locale.UK, "%.1f GB", b / 1e9) }
private fun whenFull(d: Double) = when { d > 3650 -> "not in the foreseeable future"; d > 365 -> String.format(Locale.UK, "in about %.1f years", d / 365); d > 60 -> "in about ${(d / 30).toInt()} months"; else -> "in about ${d.toInt()} days" }
private fun JSONObject.num(k: String): Double? = if (isNull(k) || !has(k)) null else optDouble(k).takeIf { !it.isNaN() }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CapacityScreen(nav: NativeNav) {
    val data = rememberLoad(every = 120_000) { Net.getObj("/app/api/infra/capacity") }
    val pools = data.value?.optJSONArray("pools")?.objs().orEmpty()
    val first = pools.firstOrNull { (it.num("days_to_full") ?: 99999.0) < 3650 }
    GPage("Capacity planner", first?.let { "${it.optString("name")} is the next to fill: ${whenFull(it.num("days_to_full")!!)}." } ?: "No storage pool is on course to fill up.",
        Icons.Rounded.Storage, Color(0xFFFF9F0A) to Color(0xFF30D158), onBack = nav::back) {
        when {
            data.value == null && data.error != null -> GError(data.error, data.reload)
            data.value == null -> GSkeleton(3)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    items(pools, key = { it.optString("name") }) { p ->
                        val pct = p.num("pct"); val dtf = p.num("days_to_full"); val perDay = p.num("per_day")
                        val tone = when { (pct ?: 0.0) > 90 || (dtf ?: 9999.0) < 14 -> Color(0xFFFF453A); (pct ?: 0.0) > 75 || (dtf ?: 9999.0) < 60 -> Color(0xFFFF9F0A); else -> Color(0xFF30D158) }
                        val cap = p.num("size"); val used = p.num("used")
                        GCard(Modifier.fillMaxWidth()) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(p.optString("name"), style = G.text(15, FontWeight.SemiBold, G.p.text), modifier = Modifier.weight(1f))
                                Text(pct?.let { "${it.toInt()}%" } ?: "?%", style = G.text(18, FontWeight.Bold, tone))
                            }
                            Spacer(Modifier.height(8.dp))
                            Box(Modifier.fillMaxWidth().height(10.dp).clip(RoundedCornerShape(5.dp)).background(G.p.line)) {
                                Box(Modifier.fillMaxWidth(((pct ?: 0.0) / 100).toFloat().coerceIn(0f, 1f)).fillMaxHeight().clip(RoundedCornerShape(5.dp)).background(tone))
                            }
                            Spacer(Modifier.height(6.dp))
                            GFaint("${gb(used)} of ${gb(cap)} · ${gb(if (cap != null && used != null) cap - used else null)} free")
                            val h = p.optJSONArray("history")?.let { a -> (0 until a.length()).mapNotNull { a.optJSONArray(it)?.optDouble(1)?.takeIf { v -> !v.isNaN() } } }.orEmpty()
                            if (h.size >= 2) {
                                Spacer(Modifier.height(8.dp))
                                Canvas(Modifier.fillMaxWidth().height(64.dp)) {
                                    val lo = h.min(); val r = (h.max() - lo).takeIf { it > 0 } ?: 1.0
                                    val pts = h.mapIndexed { i, v -> Offset(i / (h.size - 1f) * size.width, (size.height - 4 - (v - lo) / r * (size.height - 8)).toFloat()) }
                                    val line = Path().apply { pts.forEachIndexed { i, o -> if (i == 0) moveTo(o.x, o.y) else lineTo(o.x, o.y) } }
                                    val fill = Path().apply { addPath(line); lineTo(size.width, size.height); lineTo(0f, size.height); close() }
                                    drawPath(fill, tone.copy(alpha = .18f)); drawPath(line, tone, style = Stroke(width = 2.4.dp.toPx(), join = StrokeJoin.Round))
                                }
                                GFaint("last 30 days")
                            }
                            Spacer(Modifier.height(6.dp))
                            Text(when { perDay == null -> "Not enough history yet."; perDay <= 1e6 -> "Not growing — stable."
                                else -> "Growing ${gb(perDay)} a day." + (dtf?.let { " Full ${whenFull(it)}." } ?: "") }, style = G.text(13, color = G.p.text))
                        }
                    }
                    if (pools.isEmpty()) item { GCard(Modifier.fillMaxWidth()) { GFaint("No storage pools reported yet.") } }
                    item { GFaint("Forecast = straight-line trend over the last 14 days. Big one-off changes (a new VM, a deleted backup) shift it, so treat it as a guide.") }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
}
