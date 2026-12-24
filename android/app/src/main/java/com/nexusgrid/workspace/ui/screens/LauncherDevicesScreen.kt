package com.nexusgrid.workspace.ui.screens

import android.content.Intent
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.PhonelinkSetup
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.Downloads
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder

// Native version of the dashboard's KILO-Workspace launcher devices (frontend/src/pages/admin/LauncherDevices.tsx + LauncherExtras.tsx) — IT's management page
// for this very app. Backend: launcher.py GET /app/api/launcher/devices {devices, defaults, apk_ready}, /catalog {controls}, /devices/{id}/locations?hours,
// PUT /devices/{id} and PUT /defaults (label, kiosk_mode, admin_pin, permissions, controls, app_mode, app_rules, required_apps, track_location, location_interval),
// DELETE /devices/{id} (also revokes its token and forgets its locations). Owners see it read-only (PINs masked, no locations) — the server enforces that.
private val CTL = mapOf("hide" to "Hide", "view" to "View", "change" to "Change", "block" to "Block", "allow" to "Allow")
private val APPST = listOf("" to "Default", "show" to "Show", "hide" to "Hide", "block" to "Block", "remove" to "Remove")

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LauncherDevicesScreen(nav: NativeNav) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val data = rememberLoad(every = 30_000) { Net.getObj("/app/api/launcher/devices") }
    val cat = rememberLoad { runCatching { Net.getObj("/app/api/launcher/catalog").optJSONArray("controls")?.objs().orEmpty() }.getOrDefault(emptyList()) }
    var sel by remember { mutableStateOf<String?>(null) }; var del by remember { mutableStateOf<JSONObject?>(null) }
    BackHandler(enabled = sel != null) { sel = null }
    val d = data.value; val devs = d?.optJSONArray("devices")?.objs().orEmpty(); val defs = d?.optJSONObject("defaults") ?: JSONObject()
    val readOnly = defs.optString("admin_pin") == "****"
    fun put(path: String, patch: JSONObject, ok: String) = scope.launch { runCatching { Net.put(path, patch) }.onSuccess { GToast.show(ok) }.onFailure { GToast.show(it.message ?: "Failed") }; data.reload() }
    val dev = sel?.let { id -> if (id == "__defaults") null else devs.firstOrNull { it.optString("device_id") == id } }
    GPage(when { sel == "__defaults" -> "Defaults for new devices"; dev != null -> dev.optString("label").ifBlank { dev.optString("device_id") }; else -> "KILO-Workspace launcher devices" },
        if (dev != null) "${dev.optString("manufacturer")} ${dev.optString("model")} · Android ${dev.optString("os_version")} · KILO-Workspace ${dev.optString("app_version")}" else "Phones and tablets running the KILO-Workspace app — kiosk, exit PIN, controls, apps and location.",
        Icons.Outlined.PhonelinkSetup, Color(0xFF34C759) to Color(0xFF0A84FF), onBack = { if (sel != null) sel = null else nav.back() }) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(3)
            sel == "__defaults" -> PolicyEditor(defs, null, cat.value.orEmpty(), readOnly) { patch, ok -> put("/app/api/launcher/defaults", patch, ok) }
            dev != null -> PolicyEditor(dev, defs, cat.value.orEmpty(), readOnly, onDelete = { del = dev },
                onHistory = { nav.open("/manage/launcher-map?tab=history&device=" + URLEncoder.encode(dev.optString("device_id"), "UTF-8")) }, nav = nav) { patch, ok -> put("/app/api/launcher/devices/" + URLEncoder.encode(dev.optString("device_id"), "UTF-8").replace("+", "%20"), patch, ok) }
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    item { GSection("Install the app") {
                        GFaint("Standard: KILO-Workspace is the home screen and can be Device Owner. Headwind: for phones managed by Headwind MDM (upload it there as the kiosk app).")
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            GButton("Download standard APK", small = true, primary = true) { Downloads.fetch(ctx, "/app/api/launcher/apk", d.optString("apk_name").ifBlank { "NexusWorkspace.apk" })?.let { GToast.show(it) } }
                            if (d.optBoolean("apk_hmdm_ready")) GButton("Headwind APK", small = true) { Downloads.fetch(ctx, "/app/api/launcher/apk/hmdm", d.optString("apk_hmdm_name").ifBlank { "NexusWorkspace-Headwind.apk" })?.let { GToast.show(it) } }
                        }
                    } }
                    if (!readOnly) item { Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        GCard(Modifier.weight(1f), onClick = { nav.open("/manage/launcher-enrol") }) { Text("Enrolment QR", style = G.text(15, FontWeight.SemiBold, G.p.text)); GFaint("Reset → 6 taps → scan") }
                        GCard(Modifier.weight(1f), onClick = { nav.open("/manage/launcher-map") }) { Text("Map & geofences", style = G.text(15, FontWeight.SemiBold, G.p.text)); GFaint("Live, routes, alerts") }
                    } }
                    item { GCard(Modifier.fillMaxWidth(), onClick = { sel = "__defaults" }) {
                        Text("Defaults for new devices", style = G.text(15, FontWeight.SemiBold, G.p.text))
                        GFaint("Kiosk ${if (defs.optBoolean("kiosk_mode")) "on" else "off"} · location sharing ${if (defs.optBoolean("track_location")) "on" else "off"} · ${defs.optJSONObject("controls")?.length() ?: 0} control rules · ${defs.optJSONObject("app_rules")?.length() ?: 0} app rules")
                    } }
                    item { Text("Devices · ${devs.size}", style = G.text(15, FontWeight.SemiBold, G.p.text)) }
                    if (devs.isEmpty()) item { GEmpty("No device has enrolled yet. Install the app, sign in, and it appears here.") }
                    devs.forEach { x -> item(key = x.optString("device_id")) {
                        GCard(Modifier.fillMaxWidth(), onClick = { sel = x.optString("device_id") }) {
                            Row { Text(x.optString("label").ifBlank { x.optString("device_id") }, style = G.text(14, FontWeight.SemiBold, G.p.text), modifier = Modifier.weight(1f)); GFaint(agoAny(x.opt("last_seen"))) }
                            GFaint("${x.optString("manufacturer")} ${x.optString("model")} · KILO-Workspace ${x.optString("app_version")}" + (x.optString("enrolled_by").takeIf { it.isNotBlank() }?.let { " · enrolled by $it" } ?: ""))
                            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                if (x.optBoolean("kiosk_mode")) GBadge("kiosk", Tone.Info); if (x.optBoolean("is_device_owner")) GBadge("device owner", Tone.Ok)
                                if (x.optBoolean("is_default_launcher")) GBadge("home app"); if (x.has("battery") && !x.isNull("battery")) GBadge("${x.optInt("battery")}%", if (x.optInt("battery") < 20) Tone.Crit else Tone.Neutral)
                                x.optString("mdm").takeIf { it.isNotBlank() && it != "null" }?.let { GBadge(it) }; if (x.optBoolean("track_location")) GBadge("📍")
                            }
                        }
                    } }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
    del?.let { x -> GConfirm("Remove ${x.optString("label").ifBlank { x.optString("device_id") }}?", "Its device token stops working and its location history is forgotten. If someone is still signed in on it, it enrols again on its next sync.", "Remove", danger = true, onDismiss = { del = null }) {
        del = null; sel = null; scope.launch { runCatching { Net.delete("/app/api/launcher/devices/" + URLEncoder.encode(x.optString("device_id"), "UTF-8").replace("+", "%20")) }.onSuccess { GToast.show("Removed") }.onFailure { GToast.show(it.message ?: "Failed") }; data.reload() } } }
}

/** One policy (a device, or the defaults when [inherited] is null): every setting saves at once, like the web page. */
@Composable
private fun PolicyEditor(p: JSONObject, inherited: JSONObject?, catalog: List<JSONObject>, readOnly: Boolean, onDelete: (() -> Unit)? = null, onHistory: (() -> Unit)? = null, nav: NativeNav? = null, save: (JSONObject, String) -> Unit) {
    val ctx = LocalContext.current
    val isDev = inherited != null
    var pin by remember(p.optString("admin_pin")) { mutableStateOf(p.optString("admin_pin")) }; var label by remember(p.optString("label")) { mutableStateOf(p.optString("label")) }
    var aq by remember { mutableStateOf("") }; var sys by remember { mutableStateOf(false) }; var extra by remember { mutableStateOf("") }
    var hours by remember { mutableStateOf("24") }
    val locs = rememberLoad(key = p.optString("device_id") + hours) { if (isDev && !readOnly && p.optBoolean("track_location")) runCatching {
        Net.getObj("/app/api/launcher/devices/" + URLEncoder.encode(p.optString("device_id"), "UTF-8").replace("+", "%20") + "/locations?hours=$hours").optJSONArray("points")?.objs().orEmpty() }.getOrDefault(emptyList()) else emptyList() }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (readOnly) item { GEmpty("Read-only for your account: exit PINs and locations are hidden.") }
        if (isDev) item { GCard(Modifier.fillMaxWidth()) {
            KvRow("Device id", p.optString("device_id"), true); KvRow("Last seen", agoAny(p.opt("last_seen"))); KvRow("Wi-Fi", p.opt("wifi_ssid")); KvRow("Battery", p.opt("battery")?.takeIf { it != JSONObject.NULL }?.let { "$it%" })
            KvRow("Device owner", if (p.optBoolean("is_device_owner")) "yes" else "no"); KvRow("Home app", if (p.optBoolean("is_default_launcher")) "yes" else "no"); KvRow("Enrolled by", p.opt("enrolled_by"))
            if (!readOnly) { Spacer(Modifier.height(6.dp)); Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                GField("Name", label, { label = it.take(100) }, modifier = Modifier.weight(1f)); GButton("Save", small = true) { if (label.isNotBlank()) save(JSONObject().put("label", label.trim()), "Renamed") } } }
            onDelete?.let { if (!readOnly) { Spacer(Modifier.height(6.dp)); GButton("Remove this device", small = true, onClick = it) } }
        } }
        if (!readOnly) item { GSection(if (isDev) "Remote support" else "Remote support & system panel") {
            if (isDev) {
                val id = URLEncoder.encode(p.optString("device_id"), "UTF-8").replace("+", "%20"); val nm = Uri.encode(p.optString("label"))
                val scope = rememberCoroutineScope(); var msg by remember { mutableStateOf("") }
                fun cmd(op: String, text: String = "") = scope.launch { runCatching { Net.post("/app/api/launcher/devices/$id/command", JSONObject().put("op", op).put("text", text)) }
                    .onSuccess { GToast.show(it.optString("message").ifBlank { "Sent" }) }.onFailure { GToast.show(it.message ?: "Failed") } }
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    GButton("View screen", small = true, primary = true) { nav?.open("/manage/launcher-screen?device=$id&name=$nm") }
                    if (p.optBoolean("remote_control")) GButton("View & control", small = true) { nav?.open("/manage/launcher-screen?device=$id&control=1&name=$nm") }
                    GButton("Ring", small = true) { cmd("ring") }; GButton("Locate now", small = true) { cmd("locate") }
                    GButton("Lock", small = true) { cmd("lock") }; GButton("Refresh policy", small = true) { cmd("sync") }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    GField("Message to show on the phone", msg, { msg = it.take(300) }, modifier = Modifier.weight(1f))
                    GButton("Send", small = true) { if (msg.isNotBlank()) { cmd("message", msg.trim()); msg = "" } }
                }
                GFaint("Screen sharing: the person taps Start in Android's prompt; a notification with Stop shows while you watch. Sessions are logged.")
            }
            GSwitch("Hide Android's status bar, notification panel and quick settings (managed phones; notifications show in KILO-Workspace's control centre)", p.optBoolean("hide_status_bar"), enabled = !readOnly) {
                save(JSONObject().put("hide_status_bar", it), if (it) "Android's panel will be hidden" else "Android's panel is back") }
            GSwitch("Allow IT to tap and type during a screen share", p.optBoolean("remote_control"), enabled = !readOnly) { save(JSONObject().put("remote_control", it), "Saved") }
        } }
        item { GSection("Kiosk & exit PIN") {
            GSwitch("Kiosk mode (locks the phone to KILO-Workspace and allowed apps — needs Device Owner)", p.optBoolean("kiosk_mode"), enabled = !readOnly) { save(JSONObject().put("kiosk_mode", it), if (it) "Kiosk on" else "Kiosk off") }
            if (!isDev) GSwitch("Block the system notification panel", p.optJSONObject("permissions")?.optBoolean("block_system_panel") == true, enabled = !readOnly) {
                save(JSONObject().put("permissions", JSONObject(p.optJSONObject("permissions")?.toString() ?: "{}").put("block_system_panel", it)), "Saved") }
            if (!readOnly) Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                GField("Exit PIN (to leave the launcher)", pin, { pin = it.filter(Char::isDigit).take(12) }, modifier = Modifier.weight(1f))
                GButton("Set PIN", small = true) { if (pin.length >= 4) save(JSONObject().put("admin_pin", pin), "PIN updated — the device gets it on its next sync") else GToast.show("At least 4 digits") }
            }
        } }
        item { GSection("Location sharing") {
            GSwitch(if (isDev) "Share this device's location with IT (with an on-screen notice)" else "Location sharing for new devices", p.optBoolean("track_location"), enabled = !readOnly) { save(JSONObject().put("track_location", it), if (it) "Location sharing on" else "Location sharing off") }
            if (p.optBoolean("track_location")) GChoice("While still, one position every", listOf("5" to "5 min", "15" to "15 min", "30" to "30 min", "60" to "1 hour", "240" to "4 hours"), p.optInt("location_interval", 15).toString()) { v -> if (!readOnly) save(JSONObject().put("location_interval", v.toInt()), "Saved") }
            if (p.optBoolean("track_location")) GChoice("While moving, one position every", listOf("10" to "10 s", "30" to "30 s", "60" to "1 min", "120" to "2 min", "300" to "5 min"),
                p.optInt("track_seconds", 30).toString()) { v -> if (!readOnly) save(JSONObject().put("track_seconds", v.toInt()), "Saved — the phone switches on its next sync") }
            if (isDev && !readOnly && p.optBoolean("track_location")) onHistory?.let { GButton("History & routes (playback, stops, trips)", small = true, onClick = it) }
            if (isDev && !readOnly) {
                p.optJSONObject("last_location")?.let { l -> GRow("Last position · ${agoAny(l.opt("t"))}", "${l.optDouble("lat")}, ${l.optDouble("lon")} · ±${l.optInt("acc")} m", onClick = {
                    runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("geo:${l.optDouble("lat")},${l.optDouble("lon")}?q=${l.optDouble("lat")},${l.optDouble("lon")}(${Uri.encode(p.optString("label"))})")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } }) }
                if (p.optBoolean("track_location")) { GSegmented(listOf("24" to "24 h", "72" to "3 days", "168" to "7 days"), hours) { hours = it }
                    val pts = locs.value.orEmpty(); GFaint("${pts.size} positions in this period" + (pts.lastOrNull()?.let { " · newest ${agoAny(it.opt("t"))}" } ?: "")) }
            }
        } }
        item { GSection("What people may see and change") {
            if (catalog.isEmpty()) GFaint("Loading the controls…")
            catalog.groupBy { it.optString("group") }.forEach { (g, list) ->
                Text(g, style = G.text(13, FontWeight.SemiBold, G.p.muted)); if (g.startsWith("System")) GFaint("Enforced by Android only when KILO-Workspace is Device Owner.")
                list.forEach { c ->
                    val own = p.optJSONObject("controls")?.optString(c.optString("key")) ?: ""; val base = inherited?.optJSONObject("controls")?.optString(c.optString("key"))?.ifBlank { null } ?: c.optString("default")
                    val levels = c.optJSONArray("levels")?.let { a -> (0 until a.length()).map { a.optString(it) } }.orEmpty()
                    Column(Modifier.padding(vertical = 4.dp)) {
                        Text(c.optString("label"), style = G.text(13, color = G.p.text))
                        val opts = (if (isDev) listOf("" to "Default · ${CTL[base] ?: base}") else emptyList()) + levels.map { it to (CTL[it] ?: it) }
                        Row(Modifier.horizontalScroll(rememberScrollState())) { GSegmented(opts, if (isDev) own else own.ifBlank { base }) { v -> if (!readOnly) save(JSONObject().put("controls", JSONObject().put(c.optString("key"), v)), "Saved") } }
                    }
                }
            }
        } }
        item { GSection("Apps") {
            val mode = p.optString("app_mode").ifBlank { if (isDev) "inherit" else "all" }
            GChoice("Mode", (if (isDev) listOf("inherit" to "Same as default") else emptyList()) + listOf("all" to "All apps (except hidden / blocked)", "allowlist" to "Only apps marked Show"), mode) { v -> if (!readOnly) save(JSONObject().put("app_mode", v), "Saved") }
            val rules = p.optJSONObject("app_rules") ?: JSONObject()
            val inv = p.optJSONArray("inventory")?.objs().orEmpty().associateBy { it.optString("pkg") }.toMutableMap()
            rules.keys().forEach { k -> if (k !in inv) inv[k] = JSONObject().put("pkg", k).put("label", k) }
            val list = inv.values.filter { a -> (sys || !a.optBoolean("system") || rules.has(a.optString("pkg"))) && (aq.isBlank() || (a.optString("label") + " " + a.optString("pkg")).contains(aq.trim(), true)) }.sortedBy { it.optString("label").lowercase() }
            GSearch(aq, { aq = it }, "Find an app…", Modifier.fillMaxWidth()); GSwitch("Show system apps", sys) { sys = it }
            if (list.isEmpty()) GFaint(if (isDev) "No apps reported yet — the device sends its app list on the next sync." else "Rules added here apply to every device.")
            list.take(150).forEach { a -> Column(Modifier.padding(vertical = 4.dp)) {
                Text(a.optString("label"), style = G.text(13, FontWeight.Medium, G.p.text)); GFaint(a.optString("pkg") + (a.optString("version").takeIf { it.isNotBlank() }?.let { " · $it" } ?: "") + if (a.optBoolean("system")) " · system" else "")
                Row(Modifier.horizontalScroll(rememberScrollState())) { GSegmented(APPST, rules.optString(a.optString("pkg"))) { v -> if (!readOnly) save(JSONObject().put("app_rules", JSONObject().put(a.optString("pkg"), v)), "Saved") } }
            } }
            if (!readOnly) Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                GField("", extra, { extra = it.trim() }, "Package name, e.g. com.facebook.katana", modifier = Modifier.weight(1f))
                GButton("Block it", small = true) { if (Regex("^[A-Za-z0-9_.]{2,160}$").matches(extra)) { save(JSONObject().put("app_rules", JSONObject().put(extra, "block")), "Blocked $extra"); extra = "" } }
            }
        } }
        item { GSection("Apps IT asks people to install") {
            val req = p.optJSONArray("required_apps")?.objs().orEmpty()
            if (req.isEmpty()) GFaint("None.")
            req.forEachIndexed { i, r -> GRow(r.optString("name").ifBlank { r.optString("pkg") }, r.optString("pkg") + (r.optString("url").takeIf { it.isNotBlank() }?.let { " · APK link" } ?: " · Play Store"),
                trailing = { if (!readOnly) GButton("Remove", small = true) { save(JSONObject().put("required_apps", JSONArray(req.filterIndexed { j, _ -> j != i })), "Removed") } }) }
            if (!readOnly) { var pkg by remember { mutableStateOf("") }; var nm by remember { mutableStateOf("") }; var url by remember { mutableStateOf("") }
                GField("Package", pkg, { pkg = it.trim() }, "com.example.app"); GField("Name", nm, { nm = it }); GField("APK link (optional, https://)", url, { url = it.trim() })
                GButton("Add", small = true) { if (Regex("^[A-Za-z0-9_.]{2,160}$").matches(pkg)) { save(JSONObject().put("required_apps", JSONArray(req + JSONObject().put("pkg", pkg).put("name", nm.ifBlank { pkg }).put("url", url))), "Added"); pkg = ""; nm = ""; url = "" } else GToast.show("Enter a package name") } }
        } }
        item { Spacer(Modifier.height(80.dp)) }
    }
}
