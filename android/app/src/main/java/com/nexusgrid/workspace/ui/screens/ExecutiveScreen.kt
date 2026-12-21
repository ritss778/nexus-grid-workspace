package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Speed
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.ViewInAr
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Auth
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import org.json.JSONObject
import java.net.URLEncoder
import java.util.Locale

// Native version of the dashboard's Executive overview (frontend/src/pages/Enterprise.tsx → ExecutiveOverview). Data: /app/api/infra (nodes),
// /app/api/reliability (safety score), /app/api/live/alerts (with the bell's dismissals, via NativeNav.js), Prometheus backup / restore-test ages
// (/app/api/prom/query). Each source is optional. Note: /api/infra has no score or service totals — they are worked out here, as the web page now does.
private fun age(sec: Double?) = when { sec == null -> "—"; sec < 3600 -> "${(sec / 60).toInt()}m ago"; else -> String.format(Locale.UK, "%.1fh ago", sec / 3600) }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ExecutiveScreen(nav: NativeNav) {
    val me = (Net.auth.collectAsState().value as? Auth.SignedIn)?.me
    val canAlerts = me?.can("feature:alerts") == true
    suspend fun prom(q: String) = runCatching { Net.getObj("/app/api/prom/query?query=" + URLEncoder.encode(q, "UTF-8")).optJSONObject("data")?.optJSONArray("result")?.optJSONObject(0)?.optJSONArray("value")?.optString(1)?.toDoubleOrNull() }.getOrNull()
    val data = rememberLoad(every = 30_000) {
        coroutineScope {
            val inf = async { runCatching { Net.getObj("/app/api/infra") }.getOrNull() }
            val rel = async { runCatching { Net.getObj("/app/api/reliability") }.getOrNull() }
            val al = async { if (canAlerts) runCatching { Net.getObj("/app/api/live/alerts") }.getOrNull() else null }
            val bk = async { prom("time() - nexus_backup_last_success_timestamp_seconds") }
            val rt = async { prom("time() - nexus_restore_test_last_success_timestamp_seconds") }
            listOf(inf.await(), rel.await(), al.await(), bk.await(), rt.await())
        }
    }
    var bell by remember { mutableStateOf(BellState(JSONObject())) }
    LaunchedEffect(data.value) { nav.js("localStorage.getItem('ga-notify')") { bell = BellState.parse(it) } }
    GPage("Executive overview", "Estate health, backup posture and active operational risks", Icons.Outlined.Speed, Color(0xFF38E8FF) to Color(0xFF8B5CF6), onBack = nav::back, actions = {   // the web's header buttons
            GButton("Compliance", small = true, icon = Icons.Outlined.Shield) { nav.open("/compliance") }
            GButton("Estate report", small = true, icon = Icons.Outlined.Description) { nav.open("/report") }
            GButton("Estate 3D", small = true, primary = true, icon = Icons.Outlined.ViewInAr) { nav.open("/estate3d") } }) {
        val v = data.value
        when {
            v == null && data.error != null -> GError(data.error, data.reload)
            v == null -> GSkeleton(4)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                val inf = v[0] as JSONObject?; val rel = v[1] as JSONObject?; val al = v[2] as JSONObject?; val bk = v[3] as Double?; val rt = v[4] as Double?
                val nodes = inf?.optJSONArray("nodes")?.objs().orEmpty(); val svc = nodes.filter { it.optString("kind") == "svc" }; val svcUp = svc.count { it.optString("status") != "down" }
                val score = rel?.optInt("score")
                val visible = al?.optJSONArray("items")?.objs().orEmpty().filter { !bell.hidden(it) }
                val crit = visible.count { it.optString("sev") == "critical" }; val warn = visible.count { it.optString("sev") == "warning" }
                val rank = mapOf("critical" to 0, "warning" to 1, "info" to 2)
                val top = visible.sortedBy { rank[it.optString("sev")] ?: 9 }.take(8)
                val groups = nodes.filter { it.optString("kind") !in setOf("pool") }.groupBy { it.optString("site").ifBlank { it.optString("group").ifBlank { it.optString("kind").ifBlank { "core" } } } }
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    item {
                        GCard(Modifier.fillMaxWidth(), onClick = { nav.open("/reliability") }) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                val tone = when { score == null -> G.p.muted; score >= 85 -> Color(0xFF30D158); score >= 65 -> Color(0xFFFF9F0A); else -> Color(0xFFFF453A) }; val track = G.p.line
                                Box(Modifier.size(82.dp), contentAlignment = Alignment.Center) {
                                    Canvas(Modifier.fillMaxSize()) { drawArc(track, -90f, 360f, false, style = Stroke(8.dp.toPx())); drawArc(tone, -90f, 360f * (score ?: 0) / 100f, false, style = Stroke(8.dp.toPx(), cap = StrokeCap.Round)) }
                                    Text(score?.toString() ?: "—", style = G.text(22, FontWeight.Bold, G.p.text))
                                }
                                Spacer(Modifier.width(14.dp))
                                Column {
                                    GFaint("Estate safety score")
                                    Text(when { score == null -> "—"; score >= 85 -> "Healthy"; score >= 65 -> "Degraded"; else -> "At risk" }, style = G.text(20, FontWeight.Bold, G.p.text))
                                    GFaint("Backups, uptime, certificates and capacity")
                                }
                            }
                        }
                    }
                    item {
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            GTile("Monitored services", if (inf != null) "$svcUp/${svc.size}" else "—", "probed endpoints online", Modifier.weight(1f), if (svcUp == svc.size) Tone.Ok else Tone.Warn)
                            GTile("Active risks", if (al != null) "${crit + warn}" else "—", "$crit critical · $warn warnings", Modifier.weight(1f), when { crit > 0 -> Tone.Crit; warn > 0 -> Tone.Warn; else -> Tone.Ok })
                        }
                    }
                    item { GTile("Backup & DR test", age(bk), "restore verified ${age(rt)}", Modifier.fillMaxWidth(), if (bk != null && bk < 93600) Tone.Ok else Tone.Warn) }
                    if (canAlerts) item {
                        GSection("Priority risk queue", top.size) {
                            if (top.isEmpty()) Text("No active critical or warning alerts.", style = G.text(14, FontWeight.Medium, toneColor(Tone.Ok)))
                            top.forEach { a -> GRow(a.optString("title"), a.optString("cat"), onClick = { val l = a.optString("link"); if (l.startsWith("/")) nav.open(l) else nav.open("/alerts") },
                                trailing = { GBadge(a.optString("sev"), when (a.optString("sev")) { "critical" -> Tone.Crit; "warning" -> Tone.Warn; else -> Tone.Info }) }) }
                        }
                    }
                    item {
                        GSection("Estate segments", groups.size) {
                            if (groups.isEmpty()) GFaint("No telemetry available.")
                            groups.entries.sortedBy { it.key }.forEach { (k, ns) -> val up = ns.count { it.optString("status") != "down" }
                                GRow(k.uppercase(), if (up == ns.size) "All nodes online" else "Attention needed", trailing = { GBadge("$up/${ns.size}", if (up == ns.size) Tone.Ok else Tone.Warn) }) }
                        }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
}
