package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import org.json.JSONObject
import java.net.URLDecoder
import java.net.URLEncoder

// Native version of the dashboard's Device 360 (frontend/src/pages/Devices.tsx). Backend: devices.py GET /app/api/devices → {devices, errors} and
// GET /app/api/devices/{id} → {device, asset, owners, sources{fleet,tickets,history,maint}, vpn, network, ms}. IT staff and owners.
// /devices = directory (kind tiles, filters, search); /devices/<id> = one device joined across MDM, Snipe-IT, VPN, the scanner, people and tickets.
private data class DevKind(val icon: ImageVector, val c: Color, val label: String)
private val KIND = mapOf("windows" to DevKind(Icons.Outlined.Computer, Color(0xFF64D2FF), "Windows PC"), "android" to DevKind(Icons.Outlined.TabletAndroid, Color(0xFF30D158), "Android tablet"),
    "vpn" to DevKind(Icons.Outlined.VpnLock, Color(0xFF5E5CE6), "VPN device"), "asset" to DevKind(Icons.Outlined.Inventory2, Color(0xFFFFD60A), "Inventory item"))
private fun kindOf(x: JSONObject) = KIND[x.optString("kind")] ?: KIND.getValue("asset")
private fun JSONObject.n(k: String): Double? = if (!has(k) || isNull(k)) null else optDouble(k).takeIf { !it.isNaN() }
private fun gib(b: Double?) = b?.takeIf { it > 0 }?.let { "${(it / (1L shl 30)).toInt()} GB" } ?: "—"
private fun dur(s: Double?) = when { s == null || s <= 0 -> "—"; s > 86400 -> "${(s / 86400).toInt()} d ${((s % 86400) / 3600).toInt()} h"; else -> "${(s / 3600).toInt()} h ${((s % 3600) / 60).toInt()} min" }

@Composable
private fun DevIcon(x: JSONObject, size: Int = 44) {
    val k = kindOf(x)
    Box(Modifier.size(size.dp)) {
        Box(Modifier.fillMaxSize().clip(RoundedCornerShape((size / 3.5).dp)).background(k.c.copy(alpha = .2f)), contentAlignment = Alignment.Center) {
            Icon(if (x.optString("kind") == "windows" && x.optBoolean("server")) Icons.Outlined.Dns else k.icon, null, tint = k.c, modifier = Modifier.size((size * .55).dp)) }
        if (x.has("online") && !x.isNull("online")) Box(Modifier.align(Alignment.TopEnd).size(10.dp).clip(CircleShape).background(if (x.optBoolean("online")) toneColor(Tone.Ok) else G.p.muted))
    }
}

@Composable
fun DevicesScreen(path: String, nav: NativeNav) {
    val id = path.substringBefore('?').removePrefix("/devices").trim('/').takeIf { it.isNotBlank() }?.let { URLDecoder.decode(it, "UTF-8") }
    if (id == null) DeviceDirectory(nav) else DeviceDetail(id, nav)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DeviceDirectory(nav: NativeNav) {
    val data = rememberLoad { Net.getObj("/app/api/devices") }
    var q by remember { mutableStateOf("") }; var k by remember { mutableStateOf("all") }; var f by remember { mutableStateOf("all") }
    val all = data.value?.optJSONArray("devices")?.objs().orEmpty()
    val shown = all.filter { x ->
        (k == "all" || x.optString("kind") == k) && when (f) {
            "online" -> x.optBoolean("online"); "offline" -> x.has("online") && !x.isNull("online") && !x.optBoolean("online")
            "nosnipe" -> x.optString("kind") !in setOf("asset", "vpn") && x.optJSONObject("links")?.opt("asset").let { it == null || it == JSONObject.NULL || it == false || it == "" }
            "issues" -> x.optInt("issues") > 0 || (x.n("disk_free_pct") ?: 100.0) < 15 || (x.n("battery") ?: 100.0) < 20
            else -> true } &&
        (q.isBlank() || listOf("name", "model", "serial", "user", "ip", "asset_tag", "os").joinToString(" ") { x.optString(it) }.contains(q.trim(), true))
    }.sortedWith(compareByDescending<JSONObject> { it.optBoolean("online") }.thenBy { it.optString("name").lowercase() })
    GPage("Devices", "Every computer, tablet, VPN device and inventory item — open one to see it across MDM, VPN, Snipe-IT, the network, its owner and tickets",
        Icons.Outlined.Devices, Color(0xFF64D2FF) to Color(0xFFFFD60A), onBack = nav::back) {
        when {
            data.value == null && data.error != null -> GError(data.error, data.reload)
            data.value == null -> GSkeleton(5)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    item {
                        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            KIND.forEach { (key, kd) ->
                                val n = all.count { it.optString("kind") == key }; val on = all.count { it.optString("kind") == key && it.optBoolean("online") }
                                GCard(Modifier.width(150.dp), onClick = { k = if (k == key) "all" else key }) {
                                    Row(verticalAlignment = Alignment.CenterVertically) { Icon(kd.icon, null, tint = kd.c, modifier = Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)); GFaint(kd.label + "s") }
                                    Text("$n", style = G.text(22, FontWeight.Bold, if (k == key) G.p.accent else G.p.text))
                                    GFaint(if (key == "asset") "not managed by MDM" else "$on online")
                                }
                            }
                        }
                    }
                    data.value!!.optJSONObject("errors")?.takeIf { it.length() > 0 }?.let { e ->
                        item { GFaint("Some services didn't answer: " + e.keys().asSequence().joinToString(" · ") { "$it (${e.optString(it)})" }) } }
                    item { GSearch(q, { q = it }, "Search name, serial, tag, user, IP, model…", Modifier.fillMaxWidth()) }
                    item { Row(Modifier.horizontalScroll(rememberScrollState())) { GSegmented(listOf("all" to "All", "online" to "Online", "offline" to "Offline", "issues" to "Needs attention", "nosnipe" to "Not in Snipe-IT"), f) { f = it } } }
                    item { GFaint("${shown.size} shown") }
                    items(shown.take(300), key = { it.optString("id") }) { x ->
                        GCard(Modifier.fillMaxWidth(), onClick = { nav.open("/devices/" + URLEncoder.encode(x.optString("id"), "UTF-8").replace("+", "%20")) }) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                DevIcon(x); Spacer(Modifier.width(12.dp))
                                Column(Modifier.weight(1f)) {
                                    Text(x.optString("name"), style = G.text(14, FontWeight.SemiBold, G.p.text))
                                    GFaint(listOf(x.optString("model"), x.optString("os")).filter { it.isNotBlank() && it != "null" }.joinToString(" · ").ifBlank { kindOf(x).label })
                                    @OptIn(ExperimentalLayoutApi::class)
                                    FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                        x.optString("user").takeIf { it.isNotBlank() && it != "null" }?.let { GBadge(it) }
                                        x.optString("asset_tag").takeIf { it.isNotBlank() && it != "null" }?.let { GBadge(it, Tone.Info) }
                                        x.n("disk_free_pct")?.takeIf { it < 15 }?.let { GBadge("disk ${it.toInt()}% free", Tone.Crit) }
                                        x.n("battery")?.let { GBadge("${it.toInt()}%", if (it < 20) Tone.Crit else Tone.Neutral) }
                                        if (x.optInt("issues") > 0) GBadge("${x.optInt("issues")} issue(s)", Tone.Warn)
                                    }
                                }
                            }
                        }
                    }
                    if (shown.size > 300) item { GFaint("${shown.size - 300} more — narrow the search.") }
                    if (shown.isEmpty()) item { GEmpty("Nothing matches.") }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DeviceDetail(id: String, nav: NativeNav) {
    val ctx = LocalContext.current
    val data = rememberLoad(key = id) { Net.getObj("/app/api/devices/" + URLEncoder.encode(id, "UTF-8").replace("+", "%20")) }
    var swq by remember { mutableStateOf("") }
    val d = data.value; val v = d?.optJSONObject("device")
    GPage(v?.optString("name") ?: "Device", v?.let { listOf(kindOf(it).label, it.optString("model"), it.optString("os")).filter { s -> s.isNotBlank() && s != "null" }.joinToString(" · ") } ?: "",
        v?.let { kindOf(it).icon } ?: Icons.Outlined.Devices, (v?.let { kindOf(it).c } ?: Color(0xFF64D2FF)) to Color(0xFF5E5CE6), onBack = nav::back) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(4)
            v == null -> Column(Modifier.padding(14.dp)) { GEmpty("Device not found.") }
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                val a = d.optJSONObject("asset"); val s = d.optJSONObject("sources") ?: JSONObject(); val fl = s.optJSONObject("fleet")?.optJSONObject("data") ?: JSONObject()
                val owners = d.optJSONArray("owners")?.objs().orEmpty(); val pols = fl.optJSONArray("policies")?.objs().orEmpty(); val failing = pols.filter { it.optString("response") == "fail" }
                val links = v.optJSONObject("links") ?: JSONObject()
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    item {
                        GCard(Modifier.fillMaxWidth()) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                DevIcon(v, 56); Spacer(Modifier.width(12.dp))
                                Column(Modifier.weight(1f)) {
                                    Text(v.optString("name"), style = G.text(18, FontWeight.Bold, G.p.text))
                                    @OptIn(ExperimentalLayoutApi::class)
                                    FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                        if (v.has("online") && !v.isNull("online")) GBadge(if (v.optBoolean("online")) "online" else "offline" + (agoAny(v.opt("seen")).takeIf { it.isNotBlank() }?.let { " · seen $it" } ?: ""), if (v.optBoolean("online")) Tone.Ok else Tone.Neutral)
                                        a?.let { GBadge("${it.optString("tag")} · ${it.optString("status")}", Tone.Info) }
                                        if (failing.isNotEmpty()) GBadge("${failing.size} failing", Tone.Warn)
                                        if (fl.optInt("vuln_count") > 0) GBadge("${fl.optInt("vuln_count")} CVE", Tone.Crit)
                                    }
                                }
                            }
                            Spacer(Modifier.height(8.dp))
                            KvRow("Serial", v.optString("serial").ifBlank { a?.optString("serial") ?: "" }, true)
                            KvRow("IP", v.optString("ip") + (v.optString("public_ip").takeIf { it.isNotBlank() && it != "null" }?.let { " · $it" } ?: ""), true)
                            KvRow(if (v.optString("kind") == "android") "Battery" else "Disk free", if (v.optString("kind") == "android") v.n("battery")?.let { "${it.toInt()}%" } else v.n("disk_free_pct")?.let { "${it.toInt()}% · ${v.opt("disk_free_gb")} GB" })
                            KvRow("Group", v.optString("group")); KvRow("MDM", v.optString("mdm"))
                            Spacer(Modifier.height(6.dp))
                            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                links.optString("desktop").takeIf { it.isNotBlank() && it != "null" }?.let { u -> GButton("Remote desktop", small = true, primary = true) { openLink(ctx, nav, if (u.startsWith("/")) Net.BASE + u else u) } }
                                links.optString("terminal").takeIf { it.isNotBlank() && it != "null" }?.let { u -> GButton("Terminal", small = true) { openLink(ctx, nav, if (u.startsWith("/")) Net.BASE + u else u) } }
                                if (v.optString("kind") == "windows") GButton("Windows MDM", small = true) { nav.open("/consoles/mdm?q=" + URLEncoder.encode(v.optString("name"), "UTF-8")) }
                                if (v.optString("kind") == "android") GButton("Android MDM", small = true) { nav.open("/consoles/android?q=" + URLEncoder.encode(v.optString("name"), "UTF-8")) }
                                a?.optString("url")?.takeIf { it.isNotBlank() }?.let { u -> GButton("Snipe-IT", small = true) { openLink(ctx, nav, u) } }
                                GButton("New ticket", small = true) { nav.open("/tickets?new=ticket") }
                            }
                        }
                    }
                    if (v.optString("kind") == "windows") item {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            GTile("Memory", gib(v.n("memory")), fl.optInt("cores").takeIf { it > 0 }?.let { "$it cores" } ?: v.optString("cpu"), Modifier.weight(1f))
                            GTile("Up for", dur(v.n("uptime_s")), agoAny(fl.opt("restarted")).takeIf { it.isNotBlank() }?.let { "restarted $it" } ?: "", Modifier.weight(1f))
                            GTile("Policies", "${pols.count { it.optString("response") == "pass" }}/${pols.size}", if (pols.isEmpty()) "none assigned" else if (failing.isNotEmpty()) "${failing.size} failing" else "all passing", Modifier.weight(1f), if (failing.isNotEmpty()) Tone.Warn else Tone.Neutral)
                        }
                    }
                    item {
                        GSection("Inventory (Snipe-IT)") {
                            if (a == null) GFaint("Not in Snipe-IT" + if (v.optString("kind") in setOf("windows", "android")) " — register it from Assets → Not registered." else ".")
                            else listOf("Asset tag" to a.opt("tag"), "Status" to a.opt("status"), "Category" to a.opt("category"), "Model" to "${a.optString("manufacturer")} ${a.optString("model")}".trim(),
                                "Assigned to" to a.opt("assigned"), "Location" to a.opt("location"), "Purchased" to a.opt("purchase_date"), "Cost" to a.opt("purchase_cost"), "Book value" to a.opt("book_value"),
                                "Warranty until" to a.opt("warranty_expires"), "Next audit" to a.opt("next_audit")).forEach { (l, x) -> KvRow(l, x) }
                        }
                    }
                    item {
                        GSection("People", owners.size) {
                            if (owners.isEmpty()) GFaint("No person linked" + (v.optJSONArray("users")?.takeIf { it.length() > 0 }?.let { u -> " (signs in: ${(0 until u.length()).joinToString(", ") { u.optString(it) }})" } ?: "") + ".")
                            owners.forEach { o -> GRow(o.optString("name"), listOf(o.optString("title"), if (o.optString("seen_as") != o.optString("username")) "seen as ${o.optString("seen_as")}" else "").filter { it.isNotBlank() && it != "null" }.joinToString(" · "),
                                onClick = { nav.open("/people/" + o.optString("username")) }, leading = { GAvatar(o.optString("name"), o.optString("username"), null, 34.dp) }) }
                        }
                    }
                    item {
                        val tl = (s.optJSONObject("history")?.optJSONArray("data")?.objs().orEmpty().map { Triple(it.optString("at"), "${it.optString("action")}${it.optString("target").takeIf { t -> t.isNotBlank() }?.let { t -> " → $t" } ?: ""}", "Snipe-IT · ${it.optString("by")}") } +
                            fl.optJSONArray("activities")?.objs().orEmpty().map { Triple(it.optString("at"), it.optString("type").replace("_", " "), "Fleet · ${it.optString("actor")}") } +
                            s.optJSONObject("maint")?.optJSONArray("data")?.objs().orEmpty().map { Triple(it.optString("start"), "Maintenance: ${it.optString("title")}", "Maintenance · ${it.optString("supplier")}") })
                            .filter { it.first.isNotBlank() && it.first != "null" }.sortedByDescending { it.first }.take(30)
                        GSection("History", tl.size) { if (tl.isEmpty()) GFaint("No history yet."); tl.forEach { (at, what, src) -> GRow(what, "$src · ${agoAny(at)}") } }
                    }
                    item {
                        val tk = s.optJSONObject("tickets")
                        GSection("Tickets mentioning it") {
                            when { tk == null -> GFaint("—"); !tk.optBoolean("ok") -> GFaint("Unavailable right now — ${tk.optString("error")}")
                                else -> { val ts = tk.optJSONArray("data")?.objs().orEmpty(); if (ts.isEmpty()) GFaint("No tickets mention it.")
                                    ts.forEach { t -> GRow(t.optString("title"), "#${t.optString("number")} · ${t.optString("customer")} · ${agoAny(t.opt("updated"))}", onClick = { nav.open("/tickets?t=${t.opt("id")}") }, trailing = { GBadge(t.optString("state")) }) } } }
                        }
                    }
                    item {
                        val net = d.optJSONObject("network"); val vpn = d.optJSONObject("vpn")
                        GSection("Network") {
                            KvRow("IP", v.opt("ip"), true); KvRow("Public IP", v.opt("public_ip"), true); KvRow("MAC", fl.optString("mac").ifBlank { net?.optString("mac") ?: "" }, true)
                            KvRow("Vendor", net?.opt("vendor")); KvRow("DNS name", net?.opt("dns"), true)
                            net?.let { KvRow("Seen by scanner", "${agoAny(it.opt("first"))} → ${agoAny(it.opt("last"))}") }
                            vpn?.let { KvRow("VPN", "${it.optString("name")} · ${it.optJSONArray("ips")?.optString(0) ?: ""} · ${if (it.optBoolean("online")) "online" else "offline"}") }
                            KvRow("Time zone", fl.opt("timezone"))
                        }
                    }
                    if (v.optString("kind") == "windows") {
                        item {
                            GSection("Security & policies") {
                                v.optJSONArray("av")?.objs().orEmpty().forEach { x -> GRow(x.optString("name"), "${if (x.optBoolean("on")) "on" else "OFF"} · ${if (x.optBoolean("updated")) "up to date" else "out of date"}",
                                    trailing = { GBadge(if (x.optBoolean("on") && x.optBoolean("updated")) "ok" else "check", if (x.optBoolean("on") && x.optBoolean("updated")) Tone.Ok else Tone.Crit) }) }
                                pols.forEach { p -> GRow(p.optString("name"), if (p.optString("response") == "fail") p.optString("resolution") else "", trailing = { GBadge(p.optString("response").ifBlank { "—" }, when (p.optString("response")) { "pass" -> Tone.Ok; "fail" -> Tone.Crit; else -> Tone.Neutral }) }) }
                                fl.optJSONArray("vulns")?.takeIf { it.length() > 0 }?.let { c -> GFaint("CVEs: " + (0 until minOf(12, c.length())).joinToString(", ") { c.optString(it) } + if (fl.optInt("vuln_count") > 12) " +${fl.optInt("vuln_count") - 12}" else "") }
                                if (pols.isEmpty() && (v.optJSONArray("av")?.length() ?: 0) == 0) GFaint("Nothing reported.")
                            }
                        }
                        item {
                            val sw = fl.optJSONArray("software")?.objs().orEmpty().filter { swq.isBlank() || it.optString("name").contains(swq.trim(), true) }
                            GSection("Software · ${fl.optInt("software_count")}") {
                                GSearch(swq, { swq = it }, "Search programs…", Modifier.fillMaxWidth())
                                sw.take(40).forEach { x -> GRow(x.optString("name"), x.optString("version"), trailing = { if (x.optInt("vulns") > 0) GBadge("${x.optInt("vulns")} CVE", Tone.Crit) }) }
                            }
                        }
                    }
                    if (v.optString("kind") == "android") item {
                        GSection("Tablet") { listOf("Phone" to v.opt("phone"), "IMEI" to v.opt("imei"), "Configuration" to v.opt("config"), "Kiosk" to (if (v.optBoolean("kiosk")) "yes" else "no"),
                            "Apps" to v.opt("apps"), "Public IP" to v.opt("public_ip"), "Last contact" to agoAny(v.opt("seen"))).forEach { (l, x) -> KvRow(l, x) } }
                    }
                    item { GFaint("Joined from ${s.length() + 4} services in ${d.opt("ms")} ms" + (d.optJSONObject("service_errors")?.takeIf { it.length() > 0 }?.let { " · unavailable: " + it.keys().asSequence().joinToString(", ") } ?: "")) }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
}
