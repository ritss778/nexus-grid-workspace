package com.nexusgrid.workspace.ui.screens

import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Assessment
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import org.json.JSONObject
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

// Native version of the dashboard's Estate report (frontend/src/pages/EstateReport.tsx): one summary for owners and managers, built from the
// read-only APIs /app/api/infra, /automations/incidents, /reliability and /maintenance (the last three are optional, like on the web page).
// "Print / PDF" becomes Share (any app: mail, WhatsApp, Drive…) and Copy as text — the same text the web page copies.
private fun dur(m: Double?) = when { m == null -> "—"; m < 90 -> "${m.toInt()} min"; else -> String.format(Locale.UK, "%.1f h", m / 60) }
private fun strs(o: JSONObject?, k: String) = o?.optJSONArray(k)?.let { a -> (0 until a.length()).map { a.optString(it) } }.orEmpty()

@Suppress("DEPRECATION")
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun EstateReportScreen(nav: NativeNav) {
    val ctx = LocalContext.current
    val clip = LocalClipboardManager.current
    val data = rememberLoad(every = 60_000) {
        coroutineScope {
            val inf = async { Net.getObj("/app/api/infra") }
            val inc = async { runCatching { Net.getObj("/app/api/automations/incidents") }.getOrNull() }
            val rel = async { runCatching { Net.getObj("/app/api/reliability") }.getOrNull() }
            val mt = async { runCatching { Net.getObj("/app/api/maintenance") }.getOrNull() }
            listOf(inf.await(), inc.await(), rel.await(), mt.await())
        }
    }
    val today = LocalDate.now().format(DateTimeFormatter.ofPattern("EEEE d MMMM yyyy", Locale.UK))
    GPage("Estate report", today, Icons.Outlined.Assessment, Color(0xFF0A84FF) to Color(0xFF5E5CE6), onBack = nav::back) {
        val v = data.value
        when {
            v == null && data.error != null -> GError(data.error, data.reload)
            v == null -> GSkeleton(3)
            else -> {
                val (inf, inc, rel, mt) = v; inf!!
                val nodes = inf.optJSONArray("nodes")?.objs().orEmpty(); val pools = inf.optJSONArray("pools")?.objs().orEmpty()
                val srv = nodes.filter { it.optString("kind") in setOf("ct", "vm") }; val down = nodes.filter { it.optString("status") == "down" && it.optString("kind") != "pool" }
                val svc = nodes.filter { it.optString("kind") == "svc" }
                val dom = inf.optJSONObject("domain"); val joined = strs(dom, "joined"); val pending = strs(dom, "pending"); val windows = strs(dom, "windows")
                val now = System.currentTimeMillis() / 1000
                val planned = mt?.optJSONArray("windows")?.objs().orEmpty().filter { it.optLong("end") > now }
                val avg = inc?.let { if (it.isNull("avg_min")) null else it.optDouble("avg_min") }
                val worst = inc?.optJSONArray("worst")?.let { a -> (0 until a.length()).mapNotNull { a.optJSONArray(it)?.let { p -> p.optString(0) to p.optInt(1) } } }.orEmpty()
                val bk = rel?.optJSONObject("backups")
                val text = listOfNotNull("NEXUS-GRID estate report — $today", "",
                    "Servers: ${srv.count { it.optString("status") == "up" }} of ${srv.size} up. Services: ${svc.count { it.optString("status") == "up" }} of ${svc.size} up.",
                    if (down.isNotEmpty()) "Down now: " + down.joinToString(", ") { it.optString("label") } else "Nothing is down.",
                    inc?.let { "Incidents (30 days): ${it.optInt("month")}; average recovery ${dur(avg)}." },
                    rel?.let { "Safety score ${it.optInt("score")}/100; ${bk?.optInt("covered") ?: 0}/${bk?.optInt("total") ?: 0} machines backed up." },
                    "Storage: " + pools.joinToString(", ") { "${it.optString("name")} ${if (it.has("pct")) it.optDouble("pct").toInt().toString() else "?"}%" },
                    "Linux joined to the domain: ${joined.size} of ${joined.size + pending.size}" + (if (pending.isNotEmpty()) " (waiting: ${pending.joinToString(", ")})" else "") + ". Windows servers (not joined by policy): ${windows.joinToString(", ")}.",
                    if (planned.isNotEmpty()) "Planned work: " + planned.joinToString("; ") { it.optString("title") } else "No maintenance planned.").joinToString("\n")
                PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        item {
                            @OptIn(ExperimentalLayoutApi::class)
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                GButton("Share", primary = true, icon = Icons.Outlined.Share) {
                                    runCatching { ctx.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_SUBJECT, "NEXUS-GRID estate report — $today")
                                        .putExtra(Intent.EXTRA_TEXT, text), "Share the estate report").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }.onFailure { GToast.show("Sharing is not available here") }
                                }
                                GButton("Copy as text", icon = Icons.Outlined.ContentCopy) { clip.setText(AnnotatedString(text)); GToast.show("Copied") }
                            }
                        }
                        item {
                            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                GTile(if (down.isEmpty()) "Nothing down" else "Down now", if (down.isEmpty()) "All up" else "${down.size}", modifier = Modifier.weight(1f), tone = if (down.isEmpty()) Tone.Ok else Tone.Crit)
                                GTile("Servers up", "${srv.count { it.optString("status") == "up" }}/${srv.size}", modifier = Modifier.weight(1f))
                            }
                        }
                        item {
                            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                GTile("Safety score", rel?.optInt("score")?.toString() ?: "—", modifier = Modifier.weight(1f))
                                GTile("Incidents 30 d", inc?.optInt("month")?.toString() ?: "—", modifier = Modifier.weight(1f))
                                GTile("Avg recovery", if (inc != null) dur(avg) else "—", modifier = Modifier.weight(1f))
                            }
                        }
                        item {
                            GSection("Needs attention", down.size) {
                                if (down.isEmpty()) GFaint("Nothing is down.")
                                down.forEach { n -> GRow(n.optString("label"), listOf(n.optString("desc"), n.optString("ip")).filter { it.isNotBlank() }.joinToString(" · "),
                                    leading = { Box(Modifier.size(10.dp).clip(CircleShape).background(toneColor(Tone.Crit))) }) }
                            }
                        }
                        item {
                            GSection("Storage") {
                                pools.forEach { p ->
                                    val pct = if (p.has("pct") && !p.isNull("pct")) p.optDouble("pct") else null
                                    val c = when { (pct ?: 0.0) > 90 -> toneColor(Tone.Crit); (pct ?: 0.0) > 75 -> toneColor(Tone.Warn); else -> toneColor(Tone.Ok) }
                                    Row(Modifier.padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                                        Text(p.optString("name"), style = G.text(13, color = G.p.text), modifier = Modifier.width(120.dp))
                                        Box(Modifier.weight(1f).height(8.dp).clip(RoundedCornerShape(4.dp)).background(G.p.line)) {
                                            Box(Modifier.fillMaxWidth(((pct ?: 0.0) / 100).toFloat().coerceIn(0f, 1f)).fillMaxHeight().background(c)) }
                                        Text(pct?.let { " ${it.toInt()}%" } ?: " ?%", style = G.text(13, FontWeight.SemiBold, G.p.text))
                                    }
                                }
                            }
                        }
                        item {
                            GSection("Domain") {
                                Text("${joined.size} Linux machines joined" + if (pending.isNotEmpty()) ", ${pending.size} waiting: ${pending.joinToString(", ")}." else ".", style = G.text(14, color = G.p.text))
                                GFaint("Windows servers are not joined by policy: ${windows.joinToString(", ")}.")
                            }
                        }
                        item {
                            GSection("Backups") {
                                if (rel == null) GFaint("Not available.")
                                else Text("${bk?.optInt("covered")}/${bk?.optInt("total")} machines covered. Average uptime (30 days): ${rel.optJSONObject("summary")?.opt("avg30") ?: "—"}%.", style = G.text(14, color = G.p.text))
                            }
                        }
                        item {
                            GSection("Planned work", planned.size) {
                                if (planned.isEmpty()) GFaint("No maintenance planned.")
                                val f = DateTimeFormatter.ofPattern("d MMM HH:mm")
                                planned.forEach { w -> GRow(w.optString("title"), Instant.ofEpochSecond(w.optLong("start")).atZone(ZoneId.systemDefault()).format(f) + " → " +
                                    Instant.ofEpochSecond(w.optLong("end")).atZone(ZoneId.systemDefault()).format(f)) }
                            }
                        }
                        item {
                            GSection("Most frequent problems · 30 days") {
                                if (worst.isEmpty()) GFaint("No repeat problems.")
                                worst.forEach { (n, c) -> GRow(n, trailing = { GBadge("$c×", Tone.Warn) }) }
                            }
                        }
                        item { Spacer(Modifier.height(80.dp)) }
                    }
                }
            }
        }
    }
}
