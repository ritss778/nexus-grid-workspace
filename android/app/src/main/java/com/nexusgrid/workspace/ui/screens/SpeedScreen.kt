package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.NetworkCheck
import androidx.compose.material.icons.outlined.PlayArrow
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
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

// Native version of the dashboard's Internet speed (frontend/src/pages/Speed.tsx). Backend: extras.py GET /app/api/speed
// → {latest, history[{t,ok,down,up,ping,server,isp,error}], avg{down,up,ping:{d7}}, every, server, tests, failures_7d, running}; POST /run (IT staff).
// The test itself runs on the server (nexus-speedtest), not on the phone.
private val DOWN = Color(0xFF0A84FF); private val UP = Color(0xFF30D158)
private val DT = DateTimeFormatter.ofPattern("EEE d MMM, HH:mm")
private fun dt(t: Long) = Instant.ofEpochSecond(t).atZone(ZoneId.systemDefault()).format(DT)
private fun f0(v: Double) = String.format(Locale.UK, "%.0f", v)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SpeedScreen(nav: NativeNav) {
    val scope = rememberCoroutineScope()
    val data = rememberLoad(every = 60_000) { Net.getObj("/app/api/speed") }
    var days by remember { mutableStateOf("7") }; var busy by remember { mutableStateOf(false) }
    val d = data.value
    GPage("Internet speed", d?.let { "Speed tests to ${it.optString("server").ifBlank { "the nearest test server" }} every ${it.optString("every")} — slow days and ISP problems are on record." } ?: "",
        Icons.Outlined.NetworkCheck, Color(0xFF30D158) to Color(0xFF64D2FF), onBack = nav::back,
        actions = { GButton(if (d?.optBoolean("running") == true) "Running…" else if (busy) "Starting…" else "Run a test now", small = true, primary = true, icon = Icons.Outlined.PlayArrow) {
            if (busy || d?.optBoolean("running") == true) return@GButton; busy = true
            scope.launch { runCatching { Net.post("/app/api/speed/run") }.onSuccess { GToast.show(it.optString("message")) }.onFailure { GToast.show(it.message ?: "Failed") }; busy = false; delay(70_000); data.reload() }
        } }) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(3)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                val l = d.optJSONObject("latest"); val avg = d.optJSONObject("avg") ?: JSONObject()
                val hist = d.optJSONArray("history")?.objs().orEmpty()
                val now = System.currentTimeMillis() / 1000; val pts = hist.filter { it.optBoolean("ok") && now - it.optLong("t") < days.toLong() * 86400 }
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    item {
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            val down = l?.optDouble("down")
                            GTile("Download Mbit/s", down?.let(::f0) ?: "—", "7-day avg ${avg.optJSONObject("down")?.opt("d7") ?: "—"}", Modifier.weight(1f),
                                when { down == null -> Tone.Neutral; down >= 100 -> Tone.Ok; down >= 50 -> Tone.Warn; else -> Tone.Crit })
                            GTile("Upload Mbit/s", l?.optDouble("up")?.let(::f0) ?: "—", "7-day avg ${avg.optJSONObject("up")?.opt("d7") ?: "—"}", Modifier.weight(1f))
                        }
                    }
                    item {
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            GTile("Ping ms", l?.optDouble("ping")?.let(::f0) ?: "—", "7-day avg ${avg.optJSONObject("ping")?.opt("d7") ?: "—"}", Modifier.weight(1f), if ((l?.optDouble("ping") ?: 0.0) > 60) Tone.Warn else Tone.Neutral)
                            GTile("Last test", l?.let { dt(it.optLong("t")) } ?: "never", "${d.optInt("tests")} tests · ${d.optInt("failures_7d")} failed in 7 d", Modifier.weight(1f))
                        }
                    }
                    item {
                        GSection("Speed over time · Mbit/s") {
                            GSegmented(listOf("1" to "24 h", "7" to "7 days", "30" to "30 days"), days) { days = it }
                            Spacer(Modifier.height(8.dp))
                            if (pts.size < 2) GFaint("Not enough tests yet in this range — one runs every 3 hours.")
                            else {
                                val grid = G.p.line
                                Canvas(Modifier.fillMaxWidth().height(180.dp)) {
                                    val t0 = pts.first().optLong("t").toFloat(); val t1 = pts.last().optLong("t").toFloat().coerceAtLeast(t0 + 1)
                                    val max = (pts.maxOf { maxOf(it.optDouble("down"), it.optDouble("up")) } * 1.1).toFloat().coerceAtLeast(1f)
                                    for (i in 0..4) { val y = size.height - size.height * i / 4f; drawLine(grid, Offset(0f, y), Offset(size.width, y), 1f) }
                                    listOf("down" to DOWN, "up" to UP).forEach { (k, c) ->
                                        val path = Path(); pts.forEachIndexed { i, p ->
                                            val x = (p.optLong("t") - t0) / (t1 - t0) * size.width; val y = size.height - (p.optDouble(k).toFloat() / max) * size.height
                                            if (i == 0) path.moveTo(x, y) else path.lineTo(x, y) }
                                        drawPath(path, c, style = Stroke(2.dp.toPx(), join = StrokeJoin.Round))
                                    }
                                }
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Box(Modifier.size(10.dp).clip(CircleShape).background(DOWN)); GFaint("  Download   ")
                                    Box(Modifier.size(10.dp).clip(CircleShape).background(UP)); GFaint("  Upload")
                                }
                            }
                        }
                    }
                    item { Text("Recent tests · newest first", style = G.text(15, FontWeight.SemiBold, G.p.text)) }
                    items(hist.takeLast(40).reversed(), key = { "t" + it.optLong("t") }) { r ->
                        GCard(Modifier.fillMaxWidth(), padding = PaddingValues(horizontal = 14.dp, vertical = 10.dp)) {
                            GFaint(dt(r.optLong("t")))
                            if (r.optBoolean("ok")) Text("↓ ${String.format(Locale.UK, "%.1f", r.optDouble("down"))}  ↑ ${String.format(Locale.UK, "%.1f", r.optDouble("up"))} Mbit/s · ${f0(r.optDouble("ping"))} ms · ${r.optString("server")}",
                                style = G.text(13, color = G.p.text))
                            else Text("Failed: ${r.optString("error")}", style = G.text(13, color = toneColor(Tone.Crit)))
                        }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
}
