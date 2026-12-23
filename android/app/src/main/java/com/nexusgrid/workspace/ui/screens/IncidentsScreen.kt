package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ReportProblem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

// Native version of the dashboard's Incidents (frontend/src/pages/Incidents.tsx). Backend: automations.py GET /app/api/automations/incidents
// (recorded by the Down watch automation); "Make a task" → POST /app/api/tasks/quick {title, desc}.
private fun dur(s: Double) = when { s < 90 -> "${s.toInt()} s"; s < 5400 -> "${(s / 60).toInt()} min"; s < 172800 -> String.format(java.util.Locale.UK, "%.1f h", s / 3600); else -> "${(s / 86400).toInt()} days" }
private val WHEN = DateTimeFormatter.ofPattern("d MMM, HH:mm")
private fun whenS(t: Double) = Instant.ofEpochSecond(t.toLong()).atZone(ZoneId.systemDefault()).format(WHEN)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun IncidentsScreen(nav: NativeNav) {
    val data = rememberLoad(every = 30_000) { Net.getObj("/app/api/automations/incidents") }
    val scope = rememberCoroutineScope()
    val made = remember { mutableStateMapOf<String, String>() }
    val d = data.value
    GPage("Incidents", "Everything that went down and came back — recorded automatically by Down watch.", Icons.Outlined.ReportProblem,
        Color(0xFFFF453A) to Color(0xFFFF9F0A), onBack = nav::back) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(3)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                val inc = d.optJSONArray("incidents")?.objs().orEmpty()
                val worst = d.optJSONArray("worst")?.let { a -> (0 until a.length()).mapNotNull { a.optJSONArray(it)?.let { p -> p.optString(0) to p.optInt(1) } } }.orEmpty()
                val now = System.currentTimeMillis() / 1000.0
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    item {
                        val avg = if (d.isNull("avg_min")) null else d.optDouble("avg_min")
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            GTile("Down now", d.optInt("open").toString(), modifier = Modifier.weight(1f), tone = if (d.optInt("open") > 0) Tone.Crit else Tone.Ok)
                            GTile("Last 30 days", d.optInt("month").toString(), modifier = Modifier.weight(1f))
                            GTile("Avg recovery", avg?.let { if (it < 90) "${it.toInt()} min" else String.format(java.util.Locale.UK, "%.1f h", it / 60) } ?: "—", modifier = Modifier.weight(1f))
                        }
                    }
                    if (worst.size > 1) item { GSection("Most frequent", worst.size) { worst.forEach { (n, c) -> GRow(n, trailing = { GBadge("$c×", Tone.Warn) }) } } }
                    item { Text("Timeline" + (if (!d.isNull("tracking_since") && d.optDouble("tracking_since") > 0) " · tracking since " + whenS(d.optDouble("tracking_since")) else ""), style = G.text(15, FontWeight.SemiBold, G.p.text)) }
                    if (inc.isEmpty()) item { GEmpty("No incidents recorded yet. Down watch checks every minute — make sure it is on under Automations.") }
                    itemsIndexed(inc) { i, x ->
                        val k = x.optString("id") + i; val up = !x.isNull("end"); val start = x.optDouble("start"); val end = if (up) x.optDouble("end") else null
                        GCard(Modifier.fillMaxWidth()) {
                            Row(verticalAlignment = Alignment.Top) {
                                Box(Modifier.padding(top = 6.dp).size(10.dp).clip(CircleShape).background(toneColor(if (up) Tone.Ok else Tone.Crit)))
                                Spacer(Modifier.width(10.dp))
                                Column(Modifier.weight(1f)) {
                                    Text(x.optString("name"), style = G.text(14, FontWeight.SemiBold, G.p.text))
                                    GFaint((x.optString("ip").takeIf { it.isNotBlank() }?.let { "$it · " } ?: "") + "down ${whenS(start)}" + (end?.let { " → back ${whenS(it)}" } ?: " — still down"))
                                    GFaint(if (end != null) "lasted " + dur(end - start) else "for " + dur(now - start))
                                }
                            }
                            Spacer(Modifier.height(8.dp))
                            GButton(made[k] ?: "Make a task", small = true) {
                                if (made[k] != null) return@GButton
                                val desc = "Down since ${whenS(start)}" + (end?.let { ", back ${whenS(it)}" } ?: " and still down") + ".\nAddress: ${x.optString("ip").ifBlank { "—" }}\nFrom the Incidents page."
                                scope.launch { runCatching { Net.post("/app/api/tasks/quick", JSONObject().put("title", "Follow up: ${x.optString("name")} was down").put("desc", desc)) }
                                    .onSuccess { made[k] = "Task made"; GToast.show("Task made") }.onFailure { GToast.show(it.message ?: "Failed") } }
                            }
                        }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
}
