package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import com.nexusgrid.workspace.data.ApiError
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.Downloads
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

// Native versions of two purpose-built console views (frontend/src/consoles/Power.tsx and Enrol.tsx), batches 38 and 39.
// They call the console API directly (/app/api/console/<area>/…), exactly like the web views; 423 = console locked.

private suspend fun con(area: String, route: String) = Net.getObj("/app/api/console/$area/$route")

// ---------------------------------------------------------------- Power manager (batch 38)
private class PAct(val key: String, val label: String, val icon: androidx.compose.ui.graphics.vector.ImageVector, val tone: String, val what: String)
private val PACTS = mapOf(
    "start" to PAct("start", "Start", Icons.Rounded.PlayArrow, "", "Boots the machine."),
    "resume" to PAct("resume", "Resume", Icons.Rounded.PlayArrow, "", "Unfreezes it; programs carry on where they were."),
    "wake" to PAct("wake", "Wake up", Icons.Rounded.PowerSettingsNew, "", "Sends Wake-on-LAN through MeshCentral."),
    "shutdown" to PAct("shutdown", "Shut down", Icons.Rounded.PowerSettingsNew, "warn", "Asks the operating system to shut down cleanly (programs get to save). Up to 3 minutes."),
    "freeze" to PAct("freeze", "Freeze", Icons.Rounded.Pause, "warn", "Pauses it instantly in memory. Nothing runs and nobody can reach it until you resume it."),
    "reboot" to PAct("reboot", "Reboot", Icons.Rounded.Refresh, "warn", "Restarts it cleanly through the operating system."),
    "reset" to PAct("reset", "Hard reboot", Icons.Rounded.Bolt, "danger", "Restarts it immediately, like pressing the reset button. Unsaved work and open files can be lost."),
    "stop" to PAct("stop", "Hard stop", Icons.Rounded.Stop, "danger", "Cuts power immediately, like pulling the plug. Unsaved work and open files can be lost; databases may need recovery."),
)
private val KIND_LABEL = mapOf("host" to "Proxmox host", "vm" to "Virtual machine", "container" to "Container", "nas" to "Storage (TrueNAS)", "pc" to "Windows PC")
private fun gb(n: Double) = if (n <= 0) "—" else String.format(java.util.Locale.US, if (n > 1e11) "%.0f GB" else "%.1f GB", n / 1073741824)
private fun upFor(s: Long) = if (s <= 0) "—" else if (s > 86400) "${s / 86400} d ${(s % 86400) / 3600} h" else "${s / 3600} h ${(s % 3600) / 60} min"
private fun actionsFor(m: JSONObject): List<String> = when {
    m.optString("kind") == "host" || m.optString("kind") == "nas" -> listOf("reboot", "shutdown")
    m.optString("kind") == "pc" -> if (m.optString("status") == "running") listOf("reboot", "shutdown", "freeze", "stop") else listOf("wake")
    m.optString("status") != "running" -> listOf("start")
    m.optBoolean("paused") -> listOf("resume", "stop")
    else -> listOf("shutdown", "reboot", "freeze", "reset", "stop")
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun PowerPane(area: String, onLocked: () -> Unit) {
    val p = G.p; val scope = rememberCoroutineScope()
    var d by remember { mutableStateOf<JSONObject?>(null) }; var err by remember { mutableStateOf<String?>(null) }; var n by remember { mutableIntStateOf(0) }
    var q by remember { mutableStateOf("") }; var flt by remember { mutableStateOf("all") }
    var ask by remember { mutableStateOf<Pair<JSONObject, PAct>?>(null) }
    LaunchedEffect(n) {
        var first = true
        while (true) {
            try { d = con(area, "overview"); err = null }
            catch (e: ApiError) { if (e.code == 423) onLocked() else if (first) err = e.message } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (_: Exception) { if (first) err = "Can't reach the dashboard." }
            first = false; delay(15_000)
        }
    }
    when {
        err != null -> GError(err!!) { err = null; n++ }
        d == null -> GSkeleton(5)
        else -> {
            val dd = d!!
            val all = listOf("nodes", "nas", "guests", "pcs").flatMap { dd.optJSONArray(it)?.objs().orEmpty() }
            fun running(m: JSONObject) = m.optString("status") == "running"
            val shown = all.filter { m -> (flt == "all" || (when (flt) { "running" -> running(m) && !m.optBoolean("paused"); "stopped" -> !running(m); "frozen" -> m.optBoolean("paused"); else -> m.optString("kind") == flt }))
                && (q.isBlank() || "${m.optString("name")} ${m.optString("vmid")} ${m.optString("ip")} ${m.optJSONArray("tags")?.strs()?.joinToString(" ") ?: ""}".contains(q.trim(), true)) }
            val tiles = listOf(Triple("All", all.size, "all"), Triple("Running", all.count { running(it) && !it.optBoolean("paused") }, "running"), Triple("Stopped / offline", all.count { !running(it) }, "stopped"),
                Triple("Frozen", all.count { it.optBoolean("paused") }, "frozen"), Triple("VMs", all.count { it.optString("kind") == "vm" }, "vm"),
                Triple("Containers", all.count { it.optString("kind") == "container" }, "container"), Triple("PCs", all.count { it.optString("kind") == "pc" }, "pc"))
            val groups = listOf("Host" to "host", "Storage" to "nas", "Virtual machines" to "vm", "Containers" to "container", "Windows PCs" to "pc")
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                if (!dd.optBoolean("ready")) item { GCard(Modifier.fillMaxWidth()) { Text("Read-only for now.", style = G.text(14, FontWeight.Bold, p.warn))
                    GFaint("Power actions need a Proxmox token with power rights (pve-power.env), which hasn't been created yet. Containers and VMs are listed; PCs and TrueNAS already work.") } }
                item { Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    tiles.forEach { (l, v, f) -> val on = flt == f
                        Column(Modifier.widthIn(min = 92.dp).clip(RoundedCornerShape(16.dp)).background(if (on) p.accent.copy(alpha = .16f) else p.cardOnWall)
                            .border(1.dp, if (on) p.accent else p.line, RoundedCornerShape(16.dp)).clickable { flt = f }.padding(horizontal = 12.dp, vertical = 10.dp)) {
                            Text("$v", style = G.num(20, FontWeight.Bold, when (f) { "running" -> p.ok; "frozen" -> p.warn; else -> p.text }))
                            Text(l, style = G.text(12, FontWeight.Medium, p.muted)) } } } }
                item { Row(verticalAlignment = Alignment.CenterVertically) {
                    GSearch(q, { q = it }, "Find a machine, ID, IP or tag…", Modifier.weight(1f))
                    IconButton(onClick = { n++ }) { Icon(Icons.Rounded.Refresh, "Refresh", tint = p.muted) } } }
                item { Text("${shown.size} of ${all.size}", style = G.num(12, FontWeight.Medium, p.muted)) }
                groups.forEach { (title, kind) ->
                    val list = shown.filter { it.optString("kind") == kind }
                    if (list.isNotEmpty()) {
                        item { Text("$title · ${list.size}", style = G.text(13, FontWeight.Bold, p.muted), modifier = Modifier.padding(top = 6.dp)) }
                        items(list) { m -> PowerCard(m) { k -> ask = m to PACTS.getValue(k) } }
                    }
                }
            }
        }
    }
    ask?.let { (m, a) -> PowerConfirm(m, a, onClose = { ask = null }) { typed ->
        scope.launch {
            try { val r = Net.post("/app/api/console/$area/act", JSONObject().put("id", m.opt("id")).put("action", a.key).put("confirm", typed)); GToast.show(r.optString("message").ifBlank { "Done" }); ask = null; delay(2500); n++ }
            catch (e: ApiError) { if (e.code == 423) { ask = null; onLocked() } else GToast.show(e.message ?: "Failed") } catch (_: Exception) { GToast.show("Can't reach the dashboard.") }
        }
    } }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PowerCard(m: JSONObject, onAct: (String) -> Unit) {
    val p = G.p
    val running = m.optString("status") == "running"; val paused = m.optBoolean("paused"); val kind = m.optString("kind")
    val st = when { paused -> "Frozen" to Tone.Warn; running -> "Running" to Tone.Ok; m.optString("status") == "offline" -> "Offline" to Tone.Neutral; else -> m.optString("status").ifBlank { "—" } to Tone.Crit }
    GCard(Modifier.fillMaxWidth().then(if (m.optBoolean("quarantined")) Modifier.border(2.dp, p.crit, RoundedCornerShape(G.radius)) else Modifier)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(40.dp).clip(RoundedCornerShape(12.dp)).background(when { paused -> p.warn; running -> p.ok; else -> p.muted }.copy(alpha = .18f)), Alignment.Center) {
                Icon(when (kind) { "host" -> Icons.Rounded.Dns; "vm" -> Icons.Rounded.DesktopWindows; "container" -> Icons.Rounded.Inventory2; "nas" -> Icons.Rounded.Storage; else -> Icons.Rounded.Laptop }, null,
                    tint = when { paused -> p.warn; running -> p.ok; else -> p.muted }) }
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Text(m.optString("name"), style = G.text(15, FontWeight.SemiBold, p.text), maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(listOf(KIND_LABEL[kind], m.optString("vmid").takeIf { it.isNotBlank() }?.let { "ID $it" }, m.optString("ip"), m.optString("os")).filter { !it.isNullOrBlank() }.joinToString(" · "),
                    style = G.text(12, color = p.muted), maxLines = 2)
            }
            GBadge(st.first, st.second)
        }
        if (kind in setOf("vm", "container", "host") && running) {
            Spacer(Modifier.height(8.dp))
            val cpu = m.optDouble("cpu", 0.0); Meter(cpu, "CPU ${cpu.toInt()}%" + if (m.optInt("cores") > 0) " of ${m.optInt("cores")} cores" else "")
            val mx = m.optDouble("maxmem", 0.0); if (mx > 0) { Spacer(Modifier.height(4.dp)); val mem = m.optDouble("mem", 0.0); Meter(100 * mem / mx, "Memory ${gb(mem)} of ${gb(mx)}") }
        }
        Spacer(Modifier.height(4.dp))
        if (m.optLong("uptime") > 0) KvRow("Up for", upFor(m.optLong("uptime")))
        if (kind == "host") KvRow("Guests running", m.opt("guests_running"))
        if (kind == "pc") { KvRow("Signed in", m.optJSONArray("users")?.strs()?.joinToString(", ")?.ifBlank { "—" } ?: "—"); KvRow("Group", m.optString("group").ifBlank { "—" }) }
        if (kind == "vm") KvRow("Guest agent", if (m.optBoolean("agent")) "Yes" else "No")
        KvRow("Locked", m.optString("lock")); KvRow("Version", m.optString("version"))
        m.optJSONArray("tags")?.strs()?.takeIf { it.isNotEmpty() }?.let { KvRow("Tags", it.joinToString(", ")) }
        if (m.optBoolean("quarantined")) GBadge("Quarantined", Tone.Crit)
        Spacer(Modifier.height(8.dp))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            actionsFor(m).forEach { k -> val a = PACTS.getValue(k); GButton(a.label, small = true, primary = k in setOf("start", "resume", "wake"), icon = a.icon) { onAct(k) } }
        }
    }
}

/** Same confirmation as the web: says exactly what happens to which machine, and asks for its name for anything but start / resume / wake. */
@Composable
private fun PowerConfirm(m: JSONObject, a: PAct, onClose: () -> Unit, onRun: (String) -> Unit) {
    val p = G.p
    var typed by remember { mutableStateOf("") }; var busy by remember { mutableStateOf(false) }
    val needsName = a.key !in setOf("start", "resume", "wake")
    val name = m.optString("name"); val ok = !needsName || typed.trim().equals(name, true)
    GDialog("${a.label} · $name", onClose, footer = {
        GButton("Cancel", onClick = onClose)
        GButton(if (busy) "Sending…" else a.label, primary = a.tone != "danger", icon = a.icon) { if (ok && !busy) { busy = true; onRun(typed) } }
    }) {
        Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background((if (a.tone == "danger") p.crit else if (a.tone == "warn") p.warn else p.info).copy(alpha = .12f)).padding(10.dp)) {
            Icon(if (a.tone == "danger") Icons.Rounded.Warning else Icons.Rounded.Info, null, tint = if (a.tone == "danger") p.crit else p.info); Spacer(Modifier.width(8.dp))
            Text(a.what, style = G.text(13, color = p.text)) }
        KvRow("Machine", name); KvRow("Type", (KIND_LABEL[m.optString("kind")] ?: "") + (m.optString("vmid").takeIf { it.isNotBlank() }?.let { " · ID $it" } ?: ""))
        KvRow("Now", if (m.optBoolean("paused")) "Frozen" else m.optString("status")); if (m.optLong("uptime") > 0) KvRow("Up for", upFor(m.optLong("uptime"))); KvRow("Address", m.optString("ip"))
        if (m.optString("kind") == "pc") KvRow("Signed in", m.optJSONArray("users")?.strs()?.joinToString(", ")?.ifBlank { "nobody" } ?: "nobody")
        if (m.optString("kind") == "host") Text("This is the hypervisor: all ${m.optInt("guests_running")} running VMs and containers (ERP servers, domain controller, this dashboard…) go down with it.", style = G.text(13, FontWeight.SemiBold, p.crit))
        if (Regex("erp|dc|directory", RegexOption.IGNORE_CASE).containsMatchIn(name) && m.optString("kind") != "host") Text("This machine serves other people (ERP / sign-in). Expect them to be disconnected.", style = G.text(13, color = p.warn))
        if (name == "debian") Text("This container runs this dashboard — the app stops responding until it is back.", style = G.text(13, color = p.warn))
        if (needsName) { Text("Type $name to confirm", style = G.text(13, FontWeight.SemiBold, p.text)); SecretField(typed, { typed = it }, name, secret = false) }
    }
}

// ---------------------------------------------------------------- Enrol: Windows, Android, VPN (batch 39)
@Composable
private fun CopyBtn(text: String, label: String = "Copy") {
    val clip = LocalClipboardManager.current
    GButton(label, small = true, icon = Icons.Rounded.ContentCopy) { clip.setText(AnnotatedString(text)); GToast.show("Copied") }
}

@Composable
private fun Steps(vararg lines: String) {
    val p = G.p
    lines.forEachIndexed { i, l -> Row(Modifier.padding(vertical = 4.dp)) {
        Box(Modifier.size(22.dp).clip(CircleShape).background(p.accent.copy(alpha = .16f)), Alignment.Center) { Text("${i + 1}", style = G.num(12, FontWeight.Bold, p.ink)) }
        Spacer(Modifier.width(8.dp)); Text(l, style = G.text(13, color = p.text), modifier = Modifier.weight(1f)) } }
}

@Composable
private fun Code(text: String) {
    val p = G.p
    Text(text, style = G.text(12, color = p.text).copy(fontFamily = FontFamily.Monospace), modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp).clip(RoundedCornerShape(10.dp)).background(p.bg)
        .border(1.dp, p.line, RoundedCornerShape(10.dp)).horizontalScroll(rememberScrollState()).padding(10.dp))
}

@Composable
private fun EnrolCard(title: String, sub: String, icon: androidx.compose.ui.graphics.vector.ImageVector, c1: Color, c2: Color, content: @Composable ColumnScope.() -> Unit) {
    GCard(Modifier.fillMaxWidth()) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(40.dp).clip(RoundedCornerShape(12.dp)).background(androidx.compose.ui.graphics.Brush.linearGradient(listOf(c1, c2))), Alignment.Center) { Icon(icon, null, tint = Color.White) }
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) { Text(title, style = G.text(15, FontWeight.Bold, G.p.text)); Text(sub, style = G.text(12, color = G.p.muted)) }
        }
        Spacer(Modifier.height(8.dp)); content()
    }
}

@Composable
internal fun EnrolPane(area: String, kind: String, level: String, onLocked: () -> Unit) {
    when (kind) { "android" -> AndroidEnrol(area, onLocked); "vpn" -> VpnEnrol(area, level, onLocked); else -> WindowsEnrol(area, onLocked) }
}

private suspend fun <T> lockable(onLocked: () -> Unit, block: suspend () -> T): T = try { block() } catch (e: ApiError) { if (e.code == 423) onLocked(); throw e }

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun WindowsEnrol(area: String, onLocked: () -> Unit) {
    val p = G.p; val ctx = LocalContext.current
    val e = rememberLoad(area) { lockable(onLocked) { con(area, "list?kind=enroll") } }
    val groups = rememberLoad(area) { runCatching {
        val g = Net.get("/app/api/console/$area/mesh/groups").trim()
        val gs = if (g.startsWith("[")) JSONArray(g).objs() else JSONObject(g).optJSONArray("groups")?.objs().orEmpty()
        gs.map { x -> runCatching { val a = con(area, "list?kind=mesh_agent&group=${java.net.URLEncoder.encode(x.optString("id"), "UTF-8")}"); a.keys().forEach { k -> x.put(k, a.get(k)) }; x }.getOrDefault(x) }
    }.getOrDefault(emptyList()) }
    val devs = rememberLoad(area) { runCatching { val s = Net.get("/app/api/console/$area/devices").trim(); if (s.startsWith("[")) JSONArray(s).objs() else JSONObject(s).optJSONArray("devices")?.objs().orEmpty() }.getOrDefault(emptyList()) }
    var show by remember { mutableStateOf(false) }
    when {
        e.error != null -> GError(e.error!!) { e.reload() }
        e.value == null -> GSkeleton(4)
        else -> {
            val en = e.value!!; val secret = en.optJSONArray("secrets")?.optJSONObject(0)?.optString("secret") ?: ""
            val cmd = "fleetctl package --type=msi --fleet-desktop --enable-scripts --fleet-url=${en.optString("fleet_url")} --enroll-secret=$secret"
            val viaHome = { u: String -> u }      // MeshCentral is served through this site
            val noMesh = devs.value.orEmpty().filter { it.optBoolean("fleet") && !it.optBoolean("mesh") }; val noFleet = devs.value.orEmpty().filter { it.optBoolean("mesh") && !it.optBoolean("fleet") }
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                item { EnrolCard("Fleet agent", "Inventory, scripts, policies, vulnerabilities", Icons.Rounded.Shield, Color(0xFF64D2FF), Color(0xFF0A84FF)) {
                    Steps("On any PC with fleetctl, build the installer:")
                    Code("fleetctl package --type=msi --fleet-desktop --enable-scripts ^\n  --fleet-url=${en.optString("fleet_url")} ^\n  --enroll-secret=${if (show) secret else "••••••••••••••••"}")
                    Steps("Deploy the MSI by Group Policy, by hand, or with Fleet itself. The PC appears under Devices within a few minutes.")
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        GButton(if (show) "Hide secret" else "Show secret", small = true, icon = Icons.Rounded.Visibility) { show = !show }; CopyBtn(cmd, "Copy command") }
                } }
                item { EnrolCard("Windows MDM", "Free, built into Windows — needs the Fleet agent first", Icons.Rounded.Laptop, Color(0xFF5CF08A), Color(0xFF00B37E)) {
                    Steps("On the PC open Settings → Accounts → Access work or school.", "Choose Enroll only in device management.", "Server address:")
                    Code(en.optString("mdm_url")); CopyBtn(en.optString("mdm_url"), "Copy server address")
                } }
                items(groups.value.orEmpty()) { g -> EnrolCard("Remote control agent · ${g.optString("name")}", "MeshCentral — remote desktop, terminal, files", Icons.Rounded.DesktopWindows, Color(0xFF5EF0E0), Color(0xFF0A9FD8)) {
                    Steps("Download the agent on the PC.", "Run it as administrator and choose Install.", "It joins the ${g.optString("name")} group and shows as Remote ready.")
                    val x64 = g.optString("windows_x64"); val x86 = g.optString("windows_x86")
                    if (x64.isBlank()) GFaint("Agent links unavailable.")
                    else FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        GButton("Windows 64-bit", small = true, primary = true, icon = Icons.Rounded.Download) { Downloads.fetch(ctx, viaHome(x64), "meshagent64-${g.optString("name")}.exe")?.let { GToast.show(it) } }
                        if (x86.isNotBlank()) GButton("32-bit", small = true, icon = Icons.Rounded.Download) { Downloads.fetch(ctx, viaHome(x86), "meshagent32-${g.optString("name")}.exe")?.let { GToast.show(it) } }
                        CopyBtn(com.nexusgrid.workspace.data.Net.BASE + viaHome(x64), "Copy link")
                    }
                } }
                item { EnrolCard("Missing an agent", "Matched by computer name", Icons.Rounded.Warning, Color(0xFFFF9F0A), Color(0xFFFF453A)) {
                    Text("No remote-control agent · ${noMesh.size}", style = G.text(13, FontWeight.Bold, p.text))
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) { noMesh.forEach { GBadge(it.optString("name"), if (it.optBoolean("online")) Tone.Ok else Tone.Neutral) } }
                    if (noMesh.isEmpty()) GFaint("Every Fleet PC has it.") else GFaint("Tip: Devices → select these PCs → Run script → install-meshagent.ps1.")
                    Spacer(Modifier.height(8.dp))
                    Text("No Fleet agent · ${noFleet.size}", style = G.text(13, FontWeight.Bold, p.text))
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) { noFleet.forEach { GBadge(it.optString("name"), if (it.optBoolean("online")) Tone.Ok else Tone.Neutral) } }
                    if (noFleet.isEmpty()) GFaint("Every MeshCentral PC has it.")
                } }
            }
        }
    }
}

// Headwind's QR address is often plain http on the office network: show it through the dashboard instead, like the web
private fun qrSrc(u: String): String = Regex("/rest/public/qr/([A-Za-z0-9]+)").find(u)?.let { "${Net.BASE}/app/api/live/mdm-qr/${it.groupValues[1]}" } ?: u

@Composable
private fun AndroidEnrol(area: String, onLocked: () -> Unit) {
    val p = G.p
    val c = rememberLoad(area) { lockable(onLocked) { con(area, "configs").optJSONArray("configs")?.objs().orEmpty() } }
    var big by remember { mutableStateOf<JSONObject?>(null) }
    when {
        c.error != null -> GError(c.error!!) { c.reload() }
        c.value == null -> GSkeleton(3)
        else -> {
            val qr = c.value!!.filter { it.optString("qr").isNotBlank() }
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                item { EnrolCard("Enrol a tablet or phone", "Headwind MDM — the device becomes fully managed (device owner)", Icons.Rounded.Smartphone, Color(0xFFD4FF5A), Color(0xFF32D74B)) {
                    Steps("Optional: add the device first (Devices → Add device) to choose its name. Otherwise it registers with its own ID.",
                        "Factory-reset the device. On the first welcome screen, tap six times on the same spot to open the QR scanner.",
                        "Connect to Wi-Fi when asked, then scan the QR code of the configuration it should get (below).",
                        "The device downloads the NEXUS-GRID launcher and shows under Devices within a few minutes.")
                } }
                items(qr) { x -> EnrolCard(x.optString("name"), "${x.optInt("devices")} device(s) · " + (listOfNotNull("kiosk".takeIf { x.optBoolean("kioskMode") }, "GPS".takeIf { x.optBoolean("gps") },
                        "auto-update".takeIf { x.optBoolean("autoUpdate") }).joinToString(" · ").ifBlank { x.optString("description") }), Icons.Rounded.QrCode2, Color(0xFF5CF08A), Color(0xFF00A86B)) {
                    Box(Modifier.fillMaxWidth(), Alignment.Center) {
                        Box(Modifier.clip(RoundedCornerShape(12.dp)).background(Color.White).clickable { big = x }.padding(10.dp)) {
                            coil3.compose.AsyncImage(qrSrc(x.optString("qr")), "QR code for ${x.optString("name")}", Modifier.size(200.dp)) } }
                    Spacer(Modifier.height(8.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { GButton("Full screen", small = true, primary = true, icon = Icons.Rounded.Fullscreen) { big = x }; CopyBtn(x.optString("qr"), "Copy link") }
                } }
                if (qr.isEmpty()) item { GCard(Modifier.fillMaxWidth()) { GFaint("No configuration has an enrolment QR code yet. Create one in the Headwind web console (Overview → Original web console).") } }
            }
        }
    }
    big?.let { x -> Dialog(onDismissRequest = { big = null }) {
        Column(Modifier.clip(RoundedCornerShape(24.dp)).background(Color.White).padding(20.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(x.optString("name"), style = G.text(18, FontWeight.Bold, Color(0xFF0F172A)))
            Spacer(Modifier.height(10.dp))
            coil3.compose.AsyncImage(qrSrc(x.optString("qr")), "QR code for ${x.optString("name")}", Modifier.size(300.dp))
            Text("Factory-reset → tap the welcome screen six times → scan.", style = G.text(13, color = Color(0xFF475569)))
            Spacer(Modifier.height(10.dp)); GButton("Close") { big = null }
        }
    } }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun VpnEnrol(area: String, level: String, onLocked: () -> Unit) {
    val p = G.p; val scope = rememberCoroutineScope()
    val users = rememberLoad(area) { lockable(onLocked) { con(area, "users").optJSONArray("users")?.objs().orEmpty() } }
    val server = rememberLoad(area) { runCatching { con(area, "overview").optString("server") }.getOrNull()?.ifBlank { null } ?: "https://vpn.example.com" }
    var uid by remember { mutableStateOf("") }; var days by remember { mutableStateOf("7") }; var reusable by remember { mutableStateOf(false) }; var ephemeral by remember { mutableStateOf(false) }
    var tags by remember { mutableStateOf("") }; var key by remember { mutableStateOf<JSONObject?>(null) }; var busy by remember { mutableStateOf(false) }; var os by remember { mutableStateOf("windows") }
    LaunchedEffect(users.value) { if (uid.isBlank()) users.value?.firstOrNull()?.let { uid = it.optString("id") } }
    val can = level == "modify" || level == "full"
    when {
        users.error != null -> GError(users.error!!) { users.reload() }
        users.value == null -> GSkeleton(3)
        else -> {
            val srv = server.value ?: "https://vpn.example.com"; val k = key?.optString("key") ?: "<key>"
            val cmd = mapOf(
                "windows" to ("tailscale up --login-server $srv --authkey $k" to listOf("Install Tailscale for Windows from tailscale.com/download.", "Open PowerShell as administrator and run the command below.", "The PC appears under Machines.")),
                "linux" to ("curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale up --login-server $srv --authkey $k" to listOf("Run on the server or PC as a user with sudo.", "It appears under Machines.")),
                "android" to (srv to listOf("Install Tailscale from the Play Store.", "Open it → ⋮ → Change server → enter the address below.", "Sign in with the key when asked, or approve the device here.")),
                "mac" to ("tailscale up --login-server $srv --authkey $k" to listOf("Install Tailscale (standalone, not App Store) and open Terminal.", "Run the command below.")))
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                item { EnrolCard("1 · Create an enrolment key", "Headscale pre-auth key — the device joins without a sign-in", Icons.Rounded.Key, Color(0xFF5E5CE6), Color(0xFFBF5AF2)) {
                    if (!can) GFaint("You have read access — ask an admin for a key.")
                    else Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        GChoiceMenu("For user", users.value!!.map { it.optString("id") to "${it.optString("display").ifBlank { it.optString("name") }} · ${it.optInt("nodes")} machine(s)" }, uid) { uid = it }
                        GChoice("Valid for", listOf("1", "7", "30", "90", "365").map { it to "$it day${if (it == "1") "" else "s"}" }, days) { days = it }
                        GField("Tags", tags, { tags = it }, "e.g. server, reception")
                        GSwitch("Reusable (many devices)", reusable) { reusable = it }
                        GSwitch("Ephemeral (removed when offline)", ephemeral) { ephemeral = it }
                        GButton(if (busy) "Creating…" else "Create key", primary = true, icon = Icons.Rounded.Add) {
                            if (uid.isBlank() || busy) return@GButton
                            busy = true
                            scope.launch {
                                try { key = Net.post("/app/api/console/$area/key/add", JSONObject().put("user_id", uid).put("days", days.toInt()).put("reusable", reusable).put("ephemeral", ephemeral)
                                    .put("tags", JSONArray(tags.split(Regex("[\\s,]+")).filter { it.isNotBlank() }))); GToast.show("Enrolment key created") }
                                catch (e: ApiError) { if (e.code == 423) onLocked() else GToast.show(e.message ?: "Failed") } catch (_: Exception) { GToast.show("Can't reach the dashboard.") }
                                busy = false
                            }
                        }
                    }
                    key?.let { kk -> Spacer(Modifier.height(10.dp)); Text("Key — shown once", style = G.text(13, FontWeight.Bold, p.text)); Code(kk.optString("key"))
                        Row(verticalAlignment = Alignment.CenterVertically) { CopyBtn(kk.optString("key"), "Copy key"); Spacer(Modifier.width(8.dp)); GFaint("expires ${kk.optString("expiry").take(10)}") } }
                } }
                item { EnrolCard("2 · Connect the device", "Server $srv", Icons.Rounded.Hub, Color(0xFF64D2FF), Color(0xFF5E5CE6)) {
                    GSegmented(listOf("windows" to "Windows", "android" to "Android", "linux" to "Linux", "mac" to "macOS"), os) { os = it }
                    Spacer(Modifier.height(8.dp))
                    val (c, steps) = cmd.getValue(os); Steps(*steps.toTypedArray()); Code(c); CopyBtn(c)
                    if (key == null && os != "android") GFaint("Create a key first — it fills in the command.")
                } }
            }
        }
    }
}

/** Pick one of many (a dropdown), for long option lists. */
@Composable
private fun GChoiceMenu(label: String, opts: List<Pair<String, String>>, sel: String, onPick: (String) -> Unit) {
    val p = G.p; var open by remember { mutableStateOf(false) }
    Column {
        Text(label, style = G.text(12, FontWeight.SemiBold, p.muted)); Spacer(Modifier.height(4.dp))
        Box {
            Row(Modifier.fillMaxWidth().defaultMinSize(minHeight = G.tap).clip(RoundedCornerShape(12.dp)).background(p.bg).border(1.dp, p.line, RoundedCornerShape(12.dp)).clickable { open = true }.padding(horizontal = 12.dp),
                verticalAlignment = Alignment.CenterVertically) {
                Text(opts.firstOrNull { it.first == sel }?.second ?: "— pick —", style = G.text(14, color = p.text), modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                Icon(Icons.Rounded.ArrowDropDown, null, tint = p.muted)
            }
            DropdownMenu(open, { open = false }, Modifier.heightIn(max = 360.dp)) { opts.forEach { (v, l) -> DropdownMenuItem(text = { Text(l, style = G.text(14)) }, onClick = { onPick(v); open = false }) } }
        }
    }
}
