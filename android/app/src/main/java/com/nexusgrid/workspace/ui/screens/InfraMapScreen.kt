package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AccountTree
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import org.json.JSONObject

// Native version of the dashboard's Infrastructure map (frontend/src/pages/InfraMap.tsx) as a phone-sized "groups" view: every node by group with
// live status, CPU / RAM, tags, domain state and maintenance; tap a node for its details, the services it runs, linked runbooks and its link.
// Batch 50: the wiring diagram is native too ("Flow map", InfraFlow.kt). Data: /app/api/infra every 15 s, /app/api/runbooks.
private val DOM = mapOf("joined" to ("Domain joined" to Tone.Ok), "pending" to ("Join pending" to Tone.Warn), "dc" to ("Domain controller" to Tone.Info), "windows" to ("Windows · not joined (by policy)" to Tone.Neutral))
private fun JSONObject.m(k: String): Double? = optJSONObject("metrics")?.let { if (!it.has(k) || it.isNull(k)) null else it.optDouble(k).takeIf { v -> !v.isNaN() } }
private fun upFor(s: Double?) = when { s == null -> "—"; s > 172800 -> "${(s / 86400).toInt()} days"; s > 7200 -> "${(s / 3600).toInt()} h"; else -> "${(s / 60).toInt()} min" }
private fun stTone(s: String) = when (s) { "up" -> Tone.Ok; "down" -> Tone.Crit; else -> Tone.Warn }

@Composable
private fun Meter(label: String, v: Double?) {
    if (v == null) return
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, style = G.text(11, color = G.p.muted), modifier = Modifier.width(34.dp))
        Box(Modifier.weight(1f).height(6.dp).clip(RoundedCornerShape(3.dp)).background(G.p.line)) {
            Box(Modifier.fillMaxWidth(v.toFloat().coerceIn(0f, 1f)).fillMaxHeight().background(when { v > .9 -> toneColor(Tone.Crit); v > .75 -> toneColor(Tone.Warn); else -> toneColor(Tone.Ok) })) }
        Text(" ${(v * 100).toInt()}%", style = G.text(11, FontWeight.SemiBold, G.p.text))
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun InfraMapScreen(nav: NativeNav) {
    val ctx = LocalContext.current
    val data = rememberLoad(every = 15_000) { Net.getObj("/app/api/infra") }
    val rb = rememberLoad { runCatching { Net.getObj("/app/api/runbooks").optJSONArray("runbooks")?.objs().orEmpty() }.getOrDefault(emptyList()) }
    var view by remember { mutableStateOf("map") }
    var q by remember { mutableStateOf("") }; var gf by remember { mutableStateOf("all") }; var bad by remember { mutableStateOf(false) }; var sel by remember { mutableStateOf<String?>(null) }
    val d = data.value
    val c = d?.optJSONObject("counts") ?: JSONObject()
    GPage("Infrastructure map", "${c.optInt("up")} up · ${c.optInt("down")} down — internet, network, host, every container and VM, live", Icons.Outlined.AccountTree,
        Color(0xFF64D2FF) to Color(0xFF5E5CE6), onBack = nav::back, actions = { GButton("3D view", small = true) { nav.open("/estate3d") } }) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(4)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                val groups = d.optJSONArray("groups")?.objs().orEmpty(); val nodes = d.optJSONArray("nodes")?.objs().orEmpty(); val edges = d.optJSONArray("edges")?.objs().orEmpty()
                val by = nodes.associateBy { it.optString("id") }
                val tags = { n: JSONObject -> n.optJSONArray("tags")?.let { a -> (0 until a.length()).map { a.optString(it) } }.orEmpty() }
                val match = { n: JSONObject -> (gf == "all" || n.optString("group") == gf) && (!bad || n.optString("status") != "up") &&
                    (q.isBlank() || (n.optString("label") + " " + n.optString("desc") + " " + n.optString("ip") + " " + tags(n).joinToString(" ")).contains(q.trim(), true)) }
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    d.optJSONObject("cloudflare")?.let { cf -> item { GCard(Modifier.fillMaxWidth()) {
                        Text("Cloudflare · ${cf.optString("zone")}", style = G.text(14, FontWeight.SemiBold, G.p.text))
                        GFaint("Tunnel ${cf.optString("tunnel")} · ${cf.optInt("connections")} connections (${cf.optJSONArray("colos")?.let { a -> (0 until a.length()).joinToString(", ") { a.optString(it) } } ?: ""}) · ${cf.optInt("apps")} Access apps · ${cf.optInt("dns_records")} DNS records, ${cf.optInt("proxied")} proxied")
                    } } }
                    item { GSearch(q, { q = it }, "Find a machine, IP, tag…", Modifier.fillMaxWidth()) }
                    item {
                        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                            GSegmented(listOf("all" to "All") + groups.map { it.optString("key") to it.optString("name") }, gf) { gf = it }
                        }
                    }
                    item { GSwitch("Only problems", bad) { bad = it } }
                    item { GSegmented(listOf("map" to "Flow map", "groups" to "By purpose"), view) { view = it } }
                    if (view == "map") {
                        item { GCard(Modifier.fillMaxWidth(), padding = PaddingValues(12.dp)) { InfraFlowMap(d, match, sel) { sel = it } } }
                        sel?.let { by[it] }?.let { n -> item {
                            GCard(Modifier.fillMaxWidth()) {
                                Row(verticalAlignment = Alignment.CenterVertically) { Text(n.optString("label"), style = G.text(16, FontWeight.Bold, G.p.text), modifier = Modifier.weight(1f)); GBadge(n.optString("status"), stTone(n.optString("status"))) }
                                n.optString("desc").takeIf { it.isNotBlank() && it != "null" }?.let { GFaint(it) }
                                KvRow("IP", n.opt("ip"), true); Meter("CPU", n.m("cpu")); Meter("RAM", n.m("mem"))
                                val rel = edges.filter { (it.optString("a") == n.optString("id") || it.optString("b") == n.optString("id")) }
                                if (rel.isNotEmpty()) { Text("Connections", style = G.text(13, FontWeight.SemiBold, G.p.text), modifier = Modifier.padding(top = 6.dp))
                                    rel.forEach { e -> val other = by[if (e.optString("a") == n.optString("id")) e.optString("b") else e.optString("a")]
                                        other?.let { o -> GRow(o.optString("label"), e.optString("kind") + if (e.optString("a") == n.optString("id")) " →" else " ←", onClick = { sel = o.optString("id") },
                                            trailing = { GBadge(o.optString("status"), stTone(o.optString("status"))) }) } } }
                                GButton("All details", small = true) { view = "groups" }
                            }
                        } }
                    } else groups.forEach { g ->
                        val list = nodes.filter { it.optString("group") == g.optString("key") && match(it) }
                        if (list.isNotEmpty()) item(key = "g" + g.optString("key")) {
                            GSection(g.optString("name"), list.size) {
                                GFaint(g.optString("desc"))
                                list.forEach { n ->
                                    val open = sel == n.optString("id")
                                    Column(Modifier.fillMaxWidth().padding(vertical = 4.dp).clip(RoundedCornerShape(14.dp)).background(if (open) G.p.accent.copy(alpha = .1f) else Color.Transparent)) {
                                        GRow(n.optString("label"), n.optString("ip").ifBlank { n.optString("desc") }, onClick = { sel = if (open) null else n.optString("id") },
                                            leading = { Box(Modifier.size(12.dp).clip(CircleShape).background(col(g.optString("color"), G.p.accent))) },
                                            trailing = { Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                                if (n.optString("maint").isNotBlank() && n.optString("maint") != "null") GBadge("🔧", Tone.Warn)
                                                n.optString("vmid").takeIf { it.isNotBlank() && it != "null" }?.let { GBadge("${if (n.optString("kind") == "vm") "VM" else "CT"} $it") }
                                                GBadge(n.optString("status"), stTone(n.optString("status"))) } })
                                        Column(Modifier.padding(horizontal = 12.dp)) { Meter("CPU", n.m("cpu")); Meter("RAM", n.m("mem")) }
                                        if (open) Column(Modifier.padding(12.dp)) {
                                            n.optString("desc").takeIf { it.isNotBlank() && it != "null" }?.let { Text(it, style = G.text(13, color = G.p.text)) }
                                            KvRow("Kind", n.optString("kind")); KvRow("IP", n.opt("ip"), true); KvRow("Up for", n.m("uptime")?.let(::upFor))
                                            KvRow("Disk", n.m("disk")?.let { "${(it * 100).toInt()}%" })
                                            n.optString("domain").let { DOM[it] }?.let { (l, t) -> Row { GBadge(l, t) } }
                                            n.optString("maint").takeIf { it.isNotBlank() && it != "null" }?.let { KvRow("Maintenance", it) }
                                            if (tags(n).isNotEmpty()) GFaint(tags(n).joinToString(" ") { "#$it" })
                                            n.optJSONObject("meta")?.let { mt -> mt.keys().forEach { k -> KvRow(k, mt.opt(k)) } }
                                            val svcs = edges.filter { it.optString("a") == n.optString("id") && it.optString("kind") == "serves" }.mapNotNull { by[it.optString("b")] }
                                            if (svcs.isNotEmpty()) { Text("Runs", style = G.text(13, FontWeight.SemiBold, G.p.text)); svcs.forEach { s -> GRow(s.optString("label"), s.optString("desc"), trailing = { GBadge(s.optString("status"), stTone(s.optString("status"))) }) } }
                                            val books = rb.value.orEmpty().filter { r -> r.optJSONArray("targets")?.let { a -> (0 until a.length()).any { a.optString(it) == n.optString("id") } } == true }
                                            if (books.isNotEmpty()) { Text("Runbooks", style = G.text(13, FontWeight.SemiBold, G.p.text)); books.forEach { b -> GRow(b.optString("title"), onClick = { nav.open("/runbooks?open=" + b.optString("id")) }) } }
                                            n.optString("link").takeIf { it.isNotBlank() && it != "null" }?.let { l -> GButton("Open", small = true) { if (l.startsWith("/")) nav.open(l) else openLink(ctx, nav, l) } }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    d.optJSONArray("pools")?.objs()?.takeIf { it.isNotEmpty() }?.let { pools -> item {
                        GSection("Storage pools", pools.size) { pools.forEach { p -> Column(Modifier.padding(vertical = 3.dp)) { Text(p.optString("name"), style = G.text(13, FontWeight.SemiBold, G.p.text)); Meter("Used", p.optDouble("pct").takeIf { !it.isNaN() }?.let { it / 100 }) } } }
                    } }
                    item { GFaint("Updated ${agoAny(d.opt("generated"))} · refreshes every 15 seconds") }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
}
