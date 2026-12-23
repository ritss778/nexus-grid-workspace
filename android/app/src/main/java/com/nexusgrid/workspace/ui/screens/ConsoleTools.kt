package com.nexusgrid.workspace.ui.screens

import android.content.Intent
import android.net.Uri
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
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.ApiError
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.WebCall
import com.nexusgrid.workspace.ui.WebCallError
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

// Batches 42–45: the console tools that were web-only — map views (native tile map), location history playback, Windows scripts,
// the Active Directory folder tree and AD password reset. Same API calls as the web tools (frontend/src/consoles/MapView, Playback,
// Scripts, TreeView, ADTools.PasswordReset); 423 from the console = locked (the unlock card comes back).

private fun openGeo(ctx: android.content.Context, lat: Double, lon: Double, label: String) =
    runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("geo:$lat,$lon?q=$lat,$lon(${Uri.encode(label)})")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
        .onFailure { GToast.show("No maps app on this phone") }

private fun conPath(area: String, route: String) = if (area == "nexus") "/app/api/launcher/geo/$route" else "/app/api/console/$area/$route"   // "nexus": our own location engine
private fun dur(s: Long) = if (s >= 3600) "${s / 3600} h ${(s % 3600) / 60} min" else "${s / 60} min"
private fun tfmt(t: Long) = java.time.Instant.ofEpochMilli(if (t in 1 until 100_000_000_000L) t * 1000 else t).atZone(java.time.ZoneId.systemDefault()).toLocalDateTime().toString().replace('T', ' ').take(16)

/** Route stats in plain words (the API gives metres, seconds and epoch-ms). */
@Composable
private fun StatRows(st: JSONObject) {
    if (st.optDouble("distance_m", 0.0) > 0) KvRow("Distance", "%.1f km".format(java.util.Locale.US, st.optDouble("distance_m") / 1000))
    if (st.optLong("moving_s") > 0) KvRow("Moving", dur(st.optLong("moving_s")))
    if (st.optDouble("max_kmh", 0.0) > 0) KvRow("Top speed", "${st.optDouble("max_kmh").toInt()} km/h")
    KvRow("Positions", st.optInt("points"))
    if (!st.isNull("avg_accuracy") && st.has("avg_accuracy")) KvRow("Accuracy", "± ${st.optDouble("avg_accuracy").toInt()} m")
    if (st.optLong("first") > 0) KvRow("From", tfmt(st.optLong("first")))
    if (st.optLong("last") > 0) KvRow("To", tfmt(st.optLong("last")))
}

/** Simple dropdown picker used by the tools. */
@Composable
private fun Pick(label: String, opts: List<Pair<String, String>>, sel: String, onPick: (String) -> Unit) {
    val p = G.p; var open by remember { mutableStateOf(false) }
    Column {
        if (label.isNotBlank()) { Text(label, style = G.text(12, FontWeight.SemiBold, p.muted)); Spacer(Modifier.height(4.dp)) }
        Box {
            Row(Modifier.fillMaxWidth().defaultMinSize(minHeight = G.tap).clip(RoundedCornerShape(12.dp)).background(p.bg).border(1.dp, p.line, RoundedCornerShape(12.dp)).clickable { open = true }.padding(horizontal = 12.dp),
                verticalAlignment = Alignment.CenterVertically) {
                Text(opts.firstOrNull { it.first == sel }?.second ?: "— pick —", style = G.text(14, color = p.text), modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                Icon(Icons.Outlined.ArrowDropDown, null, tint = p.muted)
            }
            DropdownMenu(open, { open = false }, Modifier.heightIn(max = 380.dp)) { opts.forEach { (v, l) -> DropdownMenuItem(text = { Text(l, style = G.text(14)) }, onClick = { onPick(v); open = false }) } }
        }
    }
}

// ---------------------------------------------------------------- batch 42: map views (Android tablets, GPS trackers)
@Composable
internal fun MapPane(area: String, m: JSONObject, view: JSONObject, nav: NativeNav, onLocked: () -> Unit) {
    val p = G.p; val ctx = LocalContext.current; val scope = rememberCoroutineScope()
    val vkey = view.optString("key")
    var q by remember { mutableStateOf("") }; var flt by remember { mutableIntStateOf(0) }
    var d by remember { mutableStateOf<JSONObject?>(null) }; var err by remember { mutableStateOf<String?>(null) }; var n by remember { mutableIntStateOf(0) }
    var sel by remember { mutableStateOf<JSONObject?>(null) }; var focus by remember { mutableStateOf<Pair<Double, Double>?>(null) }
    var detail by remember { mutableStateOf<String?>(null) }
    var route by remember { mutableStateOf<JSONObject?>(null) }; var hours by remember { mutableIntStateOf(24) }; var busy by remember { mutableStateOf(false) }
    LaunchedEffect(q, flt, n) {
        if (q.isNotBlank()) delay(250)
        while (true) {
            try { d = WebCall.obj(nav, "list", area, vkey, JSONObject().put("q", q).put("flt", flt)); err = null }
            catch (e: WebCallError) { if (e.status == 423) onLocked() else if (d == null) err = e.message }
            delay(30_000)
        }
    }
    val rows = d?.optJSONArray("groups")?.objs().orEmpty().flatMap { it.optJSONArray("items")?.objs().orEmpty() }
    val placed = rows.filter { it.optJSONArray("geo")?.let { g -> g.optDouble(0) != 0.0 } == true }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item { GSearch(q, { q = it }, "Search ${view.optString("label").lowercase()}…", Modifier.fillMaxWidth()) }
        val filters = view.optJSONArray("filters")?.strs().orEmpty()
        if (filters.isNotEmpty()) item { Row(Modifier.horizontalScroll(rememberScrollState())) { GSegmented(listOf("0" to "All") + filters.mapIndexed { i, l -> "${i + 1}" to "$l ${d?.optJSONArray("counts")?.optInt(i) ?: ""}" }, "$flt") { flt = it.toInt() } } }
        item {
            val pts = route?.optJSONArray("points")?.let { a -> (0 until a.length()).mapNotNull { a.optJSONArray(it) }.map { it.optDouble(0) to it.optDouble(1) } }.orEmpty()
            GTileMap(placed.map { val g = it.optJSONArray("geo")!!; MapPin(g.optDouble(0), g.optDouble(1), it.optString("title"),
                when (it.optJSONArray("status")?.optString(1)) { "ok" -> p.ok; "warn" -> p.warn; "crit" -> p.crit; else -> p.accent }) }, pts, height = 320.dp, focus = focus) { i -> sel = placed[i] }
        }
        item { Text("${placed.size} on the map · ${rows.size - placed.size} without a position", style = G.num(12, FontWeight.Medium, p.muted)) }
        sel?.let { s -> item {
            GCard(Modifier.fillMaxWidth()) {
                Text(s.optString("title"), style = G.text(16, FontWeight.Bold, p.text)); if (s.optString("subtitle").isNotBlank()) GFaint(s.optString("subtitle"))
                s.optJSONArray("fields")?.let { a -> (0 until a.length()).mapNotNull { a.optJSONArray(it) }.forEach { f -> KvRow(f.optString(0), f.optString(1).takeIf { it != "—" }) } }
                Spacer(Modifier.height(8.dp))
                @OptIn(ExperimentalLayoutApi::class)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    GButton("Details", small = true, icon = Icons.Outlined.Info) { detail = s.optString("id") }
                    s.optJSONArray("geo")?.let { g -> GButton("Open in Maps", small = true, icon = Icons.AutoMirrored.Outlined.OpenInNew) { openGeo(ctx, g.optDouble(0), g.optDouble(1), s.optString("title")) } }
                    if (view.optBoolean("track")) GButton(if (busy) "Loading…" else "Route · last $hours h", small = true, primary = true, icon = Icons.Outlined.Route) {
                        busy = true
                        scope.launch { try { route = WebCall.obj(nav, "track", area, vkey, s.optString("id"), hours); if ((route?.optJSONArray("points")?.length() ?: 0) == 0) GToast.show("No positions in that time") }
                            catch (e: WebCallError) { if (e.status == 423) onLocked() else GToast.show(e.message ?: "Failed") }; busy = false } }
                }
                if (view.optBoolean("track")) { Spacer(Modifier.height(6.dp)); GSegmented(listOf("6" to "6 h", "24" to "24 h", "72" to "3 days", "168" to "7 days"), "$hours") { hours = it.toInt() } }
                route?.optJSONObject("stats")?.let { st -> Spacer(Modifier.height(6.dp)); StatRows(st) }
            }
        } }
        when {
            err != null && d == null -> item { GError(err!!) { err = null; n++ } }
            d == null -> item { GSkeleton(3) }
            else -> items(rows) { r -> GRow(r.optString("title"), r.optString("subtitle"), onClick = {
                sel = r; r.optJSONArray("geo")?.let { g -> if (g.optDouble(0) != 0.0) focus = g.optDouble(0) to g.optDouble(1) } },
                trailing = { r.optJSONArray("status")?.let { s -> GBadge(s.optString(0), toneOf(s.optString(1))) } }) }
        }
    }
    detail?.let { id -> DetailSheet(area, view, id, nav, (col(m.optJSONArray("color")?.optString(0), p.accent) to col(m.optJSONArray("color")?.optString(1), p.accent2)), onLocked,
        onClose = { detail = null }, onStep = { detail = it }, onAction = { _ -> GToast.show("Actions are in the list view"); detail = null }) }
}

// ---------------------------------------------------------------- batch 43: location history playback (Android → Location → History & routes)
@Composable
internal fun PlaybackPane(area: String, initial: String = "", onLocked: () -> Unit) {
    val p = G.p; val ctx = LocalContext.current; val scope = rememberCoroutineScope()
    val devs = rememberLoad(area) { try { Net.getObj(conPath(area, "locations")).optJSONArray("rows")?.objs().orEmpty().filter { it.optString("state") != "unlinked" }.sortedByDescending { it.optDouble("fix") } }
        catch (e: ApiError) { if (e.code == 423) onLocked(); throw e } }
    var num by remember { mutableStateOf(initial) }; var range by remember { mutableIntStateOf(24) }
    var tr by remember { mutableStateOf<JSONObject?>(null) }; var busy by remember { mutableStateOf(false) }; var err by remember { mutableStateOf("") }
    var i by remember { mutableIntStateOf(0) }; var playing by remember { mutableStateOf(false) }; var focus by remember { mutableStateOf<Pair<Double, Double>?>(null) }
    LaunchedEffect(devs.value) { if (num.isBlank()) devs.value?.let { r -> (r.firstOrNull { it.optDouble("lat") != 0.0 && it.optString("state") != "nogps" } ?: r.firstOrNull())?.let { num = it.optString("number") } } }
    val pts = tr?.optJSONArray("points")?.let { a -> (0 until a.length()).mapNotNull { a.optJSONArray(it) } }.orEmpty()
    LaunchedEffect(playing) { while (playing && pts.isNotEmpty()) { delay(80); if (i >= pts.size - 1) playing = false else i = minOf(pts.size - 1, i + maxOf(1, pts.size / 400)) } }   // any route plays in ~30 s
    val load: () -> Unit = {
        busy = true; err = ""; playing = false
        scope.launch {
            try {
                var qs = "number=${Uri.encode(num)}"
                qs += if (range == -1) { val d0 = java.time.LocalDate.now().atStartOfDay(java.time.ZoneId.systemDefault()).toInstant(); "&from=${d0}&to=${java.time.Instant.now()}" } else "&hours=$range"
                tr = Net.getObj(conPath(area, "track?$qs")); i = 0
            } catch (e: ApiError) { if (e.code == 423) onLocked() else err = e.message ?: "Failed"; tr = null } catch (_: Exception) { err = "Can't reach the dashboard."; tr = null }
            busy = false
        }
    }
    when {
        devs.error != null -> GError(devs.error!!) { devs.reload() }
        devs.value == null -> GSkeleton(3)
        else -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            item { GCard(Modifier.fillMaxWidth()) {
                Pick("Device", devs.value!!.map { it.optString("number") to "${it.optString("name").ifBlank { it.optString("number") }} · ${it.optString("state")}" }, num) { num = it; tr = null }
                Spacer(Modifier.height(8.dp))
                Row(Modifier.horizontalScroll(rememberScrollState())) { GSegmented(listOf("1" to "1 h", "6" to "6 h", "-1" to "Today", "24" to "24 h", "72" to "3 days", "168" to "7 days", "744" to "31 days"), "$range") { range = it.toInt() } }
                Spacer(Modifier.height(8.dp))
                GButton(if (busy) "Loading…" else "Show the route", primary = true, icon = Icons.Outlined.Route) { if (num.isNotBlank() && !busy) load() }
                if (err.isNotBlank()) Text(err, style = G.text(13, color = p.crit))
            } }
            tr?.let { t ->
                val stops = t.optJSONArray("stops")?.objs().orEmpty()
                item { GTileMap(stops.map { MapPin(it.optDouble("lat"), it.optDouble("lon"), it.optString("address"), p.warn) } +
                        listOfNotNull(pts.getOrNull(i)?.let { MapPin(it.optDouble(0), it.optDouble(1), "Now", p.accent) }),
                    pts.map { it.optDouble(0) to it.optDouble(1) }, height = 340.dp, focus = focus) { k -> if (k < stops.size) focus = stops[k].optDouble("lat") to stops[k].optDouble("lon") } }
                if (pts.isEmpty()) item { GEmpty("No positions in this time. Pick a longer range.") }
                else item { GCard(Modifier.fillMaxWidth()) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        IconButton(onClick = { if (i >= pts.size - 1) i = 0; playing = !playing }) { Icon(if (playing) Icons.Outlined.Pause else Icons.Outlined.PlayArrow, "Play", tint = p.ink) }
                        Slider(i.toFloat(), { i = it.toInt(); playing = false }, valueRange = 0f..(pts.size - 1).coerceAtLeast(1).toFloat(), modifier = Modifier.weight(1f),
                            colors = SliderDefaults.colors(thumbColor = p.accent, activeTrackColor = p.accent))
                    }
                    pts.getOrNull(i)?.let { pt -> Text("${tfmt(pt.optLong(2))} · ${i + 1} of ${pts.size}", style = G.num(12, FontWeight.Medium, p.muted)) }
                    t.optJSONObject("stats")?.let { st -> StatRows(st) }
                } }
                val trips = t.optJSONArray("trips")?.objs().orEmpty()
                if (trips.isNotEmpty()) item { GSection("Trips", trips.size) { trips.forEach { x -> GRow("${tfmt(x.optLong("start"))} → ${tfmt(x.optLong("end")).takeLast(5)}",
                    "${"%.1f".format(java.util.Locale.US, x.optDouble("distance_m") / 1000)} km · avg ${x.optInt("avg_kmh")} km/h · max ${x.optInt("max_kmh")} km/h") } } }
                if (stops.isNotEmpty()) item { GSection("Stops", stops.size) { stops.forEach { s -> GRow("Stopped ${dur(s.optLong("duration_s"))}", listOfNotNull(s.optString("address").takeIf { it.isNotBlank() }, tfmt(s.optLong("start"))).joinToString(" · "),
                    onClick = { focus = s.optDouble("lat") to s.optDouble("lon") }, trailing = { IconButton(onClick = { openGeo(ctx, s.optDouble("lat"), s.optDouble("lon"), "Stop") }) { Icon(Icons.AutoMirrored.Outlined.OpenInNew, "Open in Maps", tint = p.muted) } }) } } }
            }
        }
    }
}

// ---------------------------------------------------------------- batch 44: Windows scripts (Windows MDM → Scripts)
private data class RunRes(val name: String, val key: String, val state: String, val out: String = "", val exec: String = "")

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ScriptsPane(area: String, level: String, nav: NativeNav, onLocked: () -> Unit) {
    val p = G.p; val scope = rememberCoroutineScope(); val clip = LocalClipboardManager.current
    val can = level == "full"
    val devs = rememberLoad(area) { try { val s = Net.get(conPath(area, "devices")).trim(); if (s.startsWith("[")) JSONArray(s).objs() else JSONObject(s).optJSONArray("devices")?.objs().orEmpty() }
        catch (e: ApiError) { if (e.code == 423) onLocked(); throw e } }
    val fleetLib = rememberLoad(area) { runCatching { JSONArray(Net.get(conPath(area, "list?kind=scripts"))).objs() }.getOrDefault(emptyList()) }
    val tmpl = rememberLoad(area) { runCatching { WebCall.arr(nav, "scriptTemplates").objs() }.getOrDefault(emptyList()) }
    var team by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
    LaunchedEffect(Unit) { runCatching { team = Net.getObj("/app/api/live/snippets").optJSONArray("snippets")?.objs().orEmpty() } }
    var lib by remember { mutableStateOf("templates") }; var lq by remember { mutableStateOf("") }
    var lang by remember { mutableStateOf("powershell") }; var code by remember { mutableStateOf("") }; var name by remember { mutableStateOf("") }; var fleetId by remember { mutableStateOf<Int?>(null) }
    var via by remember { mutableStateOf("mesh") }; var dq by remember { mutableStateOf("") }; var dflt by remember { mutableStateOf("online") }
    var sel by remember { mutableStateOf(setOf<String>()) }; var confirm by remember { mutableStateOf(false) }; var running by remember { mutableStateOf(false) }
    val results = remember { mutableStateListOf<RunRes>() }; var open by remember { mutableStateOf<String?>(null) }
    val pcs = devs.value.orEmpty().filter { if (via == "mesh") it.optJSONObject("mesh") != null else it.optJSONObject("fleet") != null }
    val shown = pcs.filter { d -> (when (dflt) { "online" -> d.optBoolean("online"); "offline" -> !d.optBoolean("online"); "selected" -> d.optString("key") in sel; else -> true }) &&
        (dq.isBlank() || "${d.optString("name")} ${d.optJSONObject("mesh")?.optJSONArray("users")?.strs()?.joinToString(" ") ?: ""} ${d.optJSONObject("fleet")?.optString("os") ?: ""} ${d.optJSONObject("mesh")?.optString("group") ?: ""}".contains(dq.trim(), true)) }
    val chosen = pcs.filter { it.optString("key") in sel }
    fun upd(key: String, f: (RunRes) -> RunRes) { val i = results.indexOfFirst { it.key == key }; if (i >= 0) results[i] = f(results[i]) }
    val run: () -> Unit = {
        confirm = false; running = true; results.clear(); results.addAll(chosen.map { RunRes(it.optString("name"), it.optString("key"), "running") })
        val targets = chosen.toList(); val snapCode = code; val snapLang = lang; val snapVia = via; val snapFleet = fleetId
        scope.launch {
            try {
                if (snapVia == "mesh") coroutineScope {
                    targets.chunked(20).map { ch -> async {
                        try {
                            val r = Net.post(conPath(area, "mesh/run"), JSONObject().put("nodeids", JSONArray(ch.map { it.optJSONObject("mesh")!!.optString("id") }))
                                .put("shell", if (snapLang == "batch") "cmd" else "powershell").put("cmds", if (snapLang == "batch" && !Regex("^\\s*@echo off", RegexOption.IGNORE_CASE).containsMatchIn(snapCode)) "@echo off\r\n$snapCode" else snapCode))
                            val res = r.optJSONObject("results") ?: JSONObject()
                            ch.forEach { d -> val id = d.optJSONObject("mesh")!!.optString("id"); val tail = id.substringAfterLast('/')
                                val x = res.optJSONObject(id) ?: res.keys().asSequence().firstOrNull { it.endsWith(tail) }?.let { res.optJSONObject(it) }
                                upd(d.optString("key")) { o -> if (x?.has("error") == true && x.optString("error").isNotBlank()) o.copy(state = "err", out = x.optString("error")) else o.copy(state = "ok", out = x?.optString("output") ?: "") } }
                        } catch (e: ApiError) { if (e.code == 423) onLocked(); ch.forEach { d -> upd(d.optString("key")) { it.copy(state = "err", out = e.message ?: "Failed") } } }
                    } }.awaitAll()
                } else {
                    val body = JSONObject().put("host_ids", JSONArray(targets.map { it.optJSONObject("fleet")!!.opt("id") }))
                    if (snapFleet != null && snapCode.isBlank()) body.put("script_id", snapFleet) else body.put("contents", snapCode)
                    val r = Net.post(conPath(area, "fleet/script/run"), body)
                    val runs = r.optJSONArray("runs")?.objs().orEmpty()
                    runs.forEach { x -> targets.firstOrNull { it.optJSONObject("fleet")?.opt("id")?.toString() == x.opt("host_id")?.toString() }?.let { d ->
                        upd(d.optString("key")) { o -> if (x.optString("error").isNotBlank()) o.copy(state = "err", out = x.optString("error")) else o.copy(state = "queued", exec = x.optString("exec"), out = "Waiting for the PC…") } } }
                    val t0 = System.currentTimeMillis()
                    while (System.currentTimeMillis() - t0 < 600_000 && results.any { it.state == "queued" }) {          // poll queued runs for up to 10 minutes
                        delay(4000)
                        results.filter { it.state == "queued" && it.exec.isNotBlank() }.forEach { q -> runCatching { Net.getObj(conPath(area, "list?kind=script_result&exec=${q.exec}")) }.getOrNull()?.let { s ->
                            if (!s.optBoolean("pending")) upd(q.key) { it.copy(state = if (s.optInt("exit_code", -1) == 0) "ok" else "err", out = s.optString("output").ifBlank { s.optString("message") }) } } }
                    }
                }
            } catch (e: ApiError) { if (e.code == 423) onLocked() else GToast.show(e.message ?: "Failed") } catch (e: Exception) { GToast.show(e.message ?: "Failed") }
            running = false
        }
    }
    when {
        devs.error != null -> GError(devs.error!!) { devs.reload() }
        devs.value == null -> GSkeleton(4)
        else -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            // library
            item { GSection("Script library") {
                Row(Modifier.horizontalScroll(rememberScrollState())) { GSegmented(listOf("templates" to "Ready-made", "team" to "Team · ${team.size}", "fleet" to "Fleet · ${fleetLib.value?.size ?: 0}"), lib) { lib = it } }
                Spacer(Modifier.height(8.dp)); GSearch(lq, { lq = it }, "Find a script…", Modifier.fillMaxWidth()); Spacer(Modifier.height(6.dp))
                val list = when (lib) { "team" -> team; "fleet" -> fleetLib.value.orEmpty(); else -> tmpl.value.orEmpty() }.filter { lq.isBlank() || "${it.optString("name")} ${it.optString("note")}".contains(lq.trim(), true) }
                Column(Modifier.heightIn(max = 320.dp).verticalScrollable()) {
                    list.forEach { s -> GRow(s.optString("name"), if (lib == "fleet") "Fleet library" else s.optString("note").ifBlank { s.optString("by").takeIf { it.isNotBlank() }?.let { "by $it" } ?: "" },
                        onClick = {
                            name = s.optString("name"); lang = if (lib == "fleet") "powershell" else s.optString("lang", "powershell"); if (lang == "batch") via = "mesh"
                            if (lib == "fleet") { fleetId = s.optInt("id"); code = "Loading…"; scope.launch { code = runCatching { Net.getObj(conPath(area, "list?kind=script&id=${s.optInt("id")}")).optString("contents") }.getOrElse { GToast.show("Couldn't load the script"); "" } } }
                            else { fleetId = null; code = s.optString("code") }
                        }, leading = { GBadge(if (lib != "fleet" && s.optString("lang") == "batch") "BAT" else "PS", Tone.Info) },
                        trailing = if (lib == "team" && can) ({ IconButton(onClick = { scope.launch { runCatching { team = Net.put("/app/api/live/snippets", JSONObject().put("snippets", JSONArray(team.filter { it.optString("id") != s.optString("id") }))).optJSONArray("snippets")?.objs().orEmpty(); GToast.show("Deleted") }.onFailure { GToast.show(it.message ?: "Failed") } } }) { Icon(Icons.Outlined.Delete, "Delete", tint = p.muted) } }) else null)
                    }
                    if (list.isEmpty()) GFaint(if (lib == "team") "Nothing saved yet — write a script and press Save to library." else "No script matches.")
                }
            } }
            // editor
            item { GCard(Modifier.fillMaxWidth()) {
                GSegmented(listOf("powershell" to "PowerShell", "batch" to "Batch (cmd)"), lang) { lang = it; if (it == "batch") via = "mesh" }
                Spacer(Modifier.height(8.dp)); GField("Script name (to save it)", name, { name = it })
                Spacer(Modifier.height(8.dp))
                Box(Modifier.fillMaxWidth().heightIn(min = 160.dp).clip(RoundedCornerShape(12.dp)).background(p.bg).border(1.dp, p.line, RoundedCornerShape(12.dp)).padding(10.dp)) {
                    if (code.isEmpty()) Text(if (lang == "batch") "REM batch commands, one per line" else "# PowerShell", style = G.text(13, color = p.muted).copy(fontFamily = FontFamily.Monospace))
                    BasicTextField(code, { code = it; fleetId = null }, textStyle = G.text(13, color = p.text).copy(fontFamily = FontFamily.Monospace), cursorBrush = SolidColor(p.accent), modifier = Modifier.fillMaxWidth())
                }
                Spacer(Modifier.height(8.dp))
                GSegmented(listOf("mesh" to "Instant", "fleet" to "Queued"), via) { if (it == "fleet" && lang == "batch") GToast.show("Fleet runs PowerShell only") else via = it }
                GFaint(if (via == "mesh") "MeshCentral · online PCs · output in seconds (60 s max) · runs as SYSTEM" else "Fleet · PowerShell · waits for offline PCs · result kept")
                Spacer(Modifier.height(8.dp))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (can) GButton("Save to library", small = true, icon = Icons.Outlined.Star) {
                        if (name.isBlank() || code.isBlank()) { GToast.show("Give it a name and some code first"); return@GButton }
                        val ex = team.firstOrNull { it.optString("name") == name.trim() }
                        val n = JSONObject().put("id", ex?.optString("id") ?: "").put("name", name.trim()).put("lang", lang).put("code", code).put("by", (Net.auth.value as? com.nexusgrid.workspace.data.Auth.SignedIn)?.me?.username ?: "").put("at", System.currentTimeMillis() / 1000)
                        scope.launch { runCatching { team = Net.put("/app/api/live/snippets", JSONObject().put("snippets", JSONArray(if (ex != null) team.map { if (it == ex) n else it } else team + n))).optJSONArray("snippets")?.objs().orEmpty()
                            GToast.show(if (ex != null) "Updated in the team library" else "Saved to the team library") }.onFailure { GToast.show(it.message ?: "Failed") } }
                    }
                    GButton(if (running) "Running…" else "Run on ${chosen.size} PC${if (chosen.size == 1) "" else "s"}", small = true, primary = true, icon = Icons.Outlined.PlayArrow) {
                        when { !can -> GToast.show("Running scripts needs full access to Windows MDM."); code.isBlank() || code.startsWith("Loading") -> GToast.show("Write or pick a script first")
                            chosen.isEmpty() -> GToast.show("Choose at least one PC below"); !running -> confirm = true }
                    }
                }
                if (!can) GFaint("Running scripts needs full access to Windows MDM.")
            } }
            // results
            if (results.isNotEmpty()) item { GCard(Modifier.fillMaxWidth()) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Results", style = G.text(15, FontWeight.Bold, p.text), modifier = Modifier.weight(1f))
                    GBadge("${results.count { it.state == "ok" }} done", Tone.Ok); Spacer(Modifier.width(4.dp))
                    results.count { it.state == "err" }.takeIf { it > 0 }?.let { GBadge("$it failed", Tone.Crit); Spacer(Modifier.width(4.dp)) }
                    results.count { it.state == "running" || it.state == "queued" }.takeIf { it > 0 }?.let { GBadge("$it waiting", Tone.Info) }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(vertical = 6.dp)) {
                    GButton("Copy all", small = true, icon = Icons.Outlined.ContentCopy) { clip.setText(AnnotatedString(results.joinToString("\n\n") { "=== ${it.name} (${it.state})\n${it.out}" })); GToast.show("Copied") }
                    GButton("Select failed", small = true) { sel = results.filter { it.state == "err" }.map { it.key }.toSet() }
                }
                results.forEach { r -> Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).clickable { open = if (open == r.key) null else r.key }.padding(vertical = 6.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(9.dp).clip(CircleShape).background(when (r.state) { "ok" -> p.ok; "err" -> p.crit; else -> p.info })); Spacer(Modifier.width(8.dp))
                        Text(r.name, style = G.text(14, FontWeight.SemiBold, p.text), modifier = Modifier.weight(1f))
                        Text(when (r.state) { "running" -> "running…"; "queued" -> "queued"; "ok" -> "done"; else -> "failed" }, style = G.text(12, color = p.muted))
                    }
                    if (open == r.key || results.size == 1) Text(r.out.ifBlank { "(no output)" }, style = G.text(12, color = p.text).copy(fontFamily = FontFamily.Monospace),
                        modifier = Modifier.fillMaxWidth().padding(top = 6.dp).clip(RoundedCornerShape(8.dp)).background(p.bg).horizontalScroll(rememberScrollState()).padding(8.dp))
                } }
            } }
            // target PCs
            item { GSection("Target PCs · ${pcs.size} with ${if (via == "mesh") "the remote agent" else "Fleet"}") {
                GSearch(dq, { dq = it }, "Name, user, group, Windows…", Modifier.fillMaxWidth()); Spacer(Modifier.height(6.dp))
                Row(Modifier.horizontalScroll(rememberScrollState())) { GSegmented(listOf("online" to "Online", "all" to "All", "offline" to "Offline", "selected" to "Chosen ${sel.size}"), dflt) { dflt = it } }
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(vertical = 6.dp)) {
                    GButton("Choose shown", small = true) { sel = sel + shown.map { it.optString("key") } }; GButton("Clear", small = true) { sel = emptySet() } }
                shown.take(300).forEach { d -> val k = d.optString("key")
                    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).clickable { sel = if (k in sel) sel - k else sel + k }.padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(k in sel, { sel = if (k in sel) sel - k else sel + k })
                        Box(Modifier.size(8.dp).clip(CircleShape).background(if (d.optBoolean("online")) p.ok else p.muted)); Spacer(Modifier.width(8.dp))
                        Column(Modifier.weight(1f)) { Text(d.optString("name"), style = G.text(14, FontWeight.SemiBold, p.text))
                            Text(listOfNotNull(d.optJSONObject("mesh")?.optJSONArray("users")?.strs()?.joinToString(", ")?.takeIf { it.isNotBlank() },
                                (d.optJSONObject("mesh")?.optString("group") ?: d.optJSONObject("fleet")?.optString("os"))?.takeIf { it.isNotBlank() }).joinToString(" · ").ifBlank { "—" }, style = G.text(12, color = p.muted), maxLines = 1) }
                    } }
                if (shown.isEmpty()) GFaint("No PC matches.")
            } }
        }
    }
    if (confirm) GDialog("Run “${name.ifBlank { "script" }}” on ${chosen.size} PC${if (chosen.size > 1) "s" else ""}?", { confirm = false }, footer = {
        GButton("Cancel") { confirm = false }; GButton("Run now", primary = true, icon = Icons.Outlined.PlayArrow) { run() } }) {
        KvRow("Language", if (lang == "batch") "Batch (cmd)" else "PowerShell"); KvRow("How", if (via == "mesh") "Instant (MeshCentral)" else "Queued (Fleet)"); KvRow("Runs as", "SYSTEM (full rights)")
        GFaint(chosen.take(20).joinToString(", ") { it.optString("name") } + (if (chosen.size > 20) " and ${chosen.size - 20} more" else "") +
            (if (via == "mesh" && chosen.any { !it.optBoolean("online") }) " · ${chosen.count { !it.optBoolean("online") }} offline PC(s) will be skipped" else ""))
        Text(code, style = G.text(12, color = p.text).copy(fontFamily = FontFamily.Monospace), modifier = Modifier.fillMaxWidth().heightIn(max = 220.dp).clip(RoundedCornerShape(8.dp)).background(p.bg).padding(8.dp))
    }
}

@Composable
private fun Modifier.verticalScrollable(): Modifier = this.then(Modifier.verticalScroll(rememberScrollState()))

// ---------------------------------------------------------------- batch 45: Active Directory folder tree
@Composable
internal fun TreePane(area: String, m: JSONObject, nav: NativeNav, onLocked: () -> Unit) {
    val p = G.p
    val views = m.optJSONArray("views")?.objs().orEmpty()
    val tree = rememberLoad(area) { try { WebCall.obj(nav, "tree", area) } catch (e: WebCallError) { if (e.status == 423) onLocked(); throw Exception(e.message) } }
    var cur by remember { mutableStateOf("") }; var q by remember { mutableStateOf("") }
    var items by remember { mutableStateOf<List<JSONObject>?>(null) }; var detail by remember { mutableStateOf<Pair<JSONObject, String>?>(null) }
    val t = tree.value
    val nodes = t?.optJSONArray("nodes")?.objs().orEmpty()
    val byDn = nodes.associateBy { it.optString("dn").lowercase() }
    LaunchedEffect(t) { if (t != null && cur.isBlank()) cur = t.optString("root") }
    LaunchedEffect(cur) { if (cur.isBlank()) return@LaunchedEffect; items = null
        items = try { WebCall.arr(nav, "treeList", area, cur).objs() } catch (e: WebCallError) { if (e.status == 423) onLocked(); emptyList() } }
    when {
        tree.error != null -> GError(tree.error!!) { tree.reload() }
        t == null -> GSkeleton(4)
        else -> {
            val crumbs = generateSequence(byDn[cur.lowercase()]) { byDn[it.optString("parent").lowercase()] }.toList().reversed()
            val kids = nodes.filter { it.optString("parent").equals(cur, true) }.sortedBy { it.optString("name").lowercase() }
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                item { Row(Modifier.horizontalScroll(rememberScrollState()), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.defaultMinSize(minHeight = 48.dp).clip(CircleShape).clickable { cur = t.optString("root") }.padding(horizontal = 10.dp, vertical = 8.dp), contentAlignment = Alignment.Center) {
                        Text(t.optString("domain").ifBlank { "Domain" }, style = G.text(13, FontWeight.SemiBold, p.ink))
                    }
                    crumbs.forEach { c -> Text("›", style = G.text(13, color = p.muted)); Box(Modifier.defaultMinSize(minHeight = 48.dp).clip(CircleShape).clickable { cur = c.optString("dn") }.padding(horizontal = 10.dp, vertical = 8.dp), contentAlignment = Alignment.Center) {
                        Text(c.optString("name"), style = G.text(13, FontWeight.SemiBold, if (c == crumbs.last()) p.text else p.ink))
                    } }
                } }
                item { GSearch(q, { q = it }, "Filter this folder…", Modifier.fillMaxWidth()) }
                if (kids.isNotEmpty()) item { GSection("Folders", kids.size) { kids.filter { q.isBlank() || it.optString("name").contains(q.trim(), true) }.forEach { k ->
                    GRow(k.optString("name"), k.optString("description").ifBlank { k.optString("kind") }, onClick = { cur = k.optString("dn"); q = "" },
                        leading = { Icon(Icons.Outlined.Folder, null, tint = p.warn) }, trailing = { nodes.count { it.optString("parent").equals(k.optString("dn"), true) }.takeIf { it > 0 }?.let { GBadge("$it") } }) } } }
                when (val l = items) {
                    null -> item { GSkeleton(2) }
                    else -> { val f = l.filter { q.isBlank() || "${it.optString("title")} ${it.optString("subtitle")}".contains(q.trim(), true) }
                        item { GSection("In this folder", f.size) {
                            if (f.isEmpty()) GFaint("Nothing here.")
                            f.forEach { o -> GRow(o.optString("title"), o.optString("subtitle"), onClick = { views.firstOrNull { it.optString("key") == o.optString("view") }?.let { v -> detail = v to o.optString("id") } },
                                leading = { Icon(conIcon(o.optString("icon")), null, tint = p.ink) }, trailing = { o.optJSONArray("status")?.let { s -> GBadge(s.optString(0), toneOf(s.optString(1))) } }) }
                        } } }
                }
            }
        }
    }
    detail?.let { (v, id) -> var act by remember(id) { mutableStateOf<JSONObject?>(null) }
        DetailSheet(area, v, id, nav, (col(m.optJSONArray("color")?.optString(0), p.accent) to col(m.optJSONArray("color")?.optString(1), p.accent2)), onLocked,
            onClose = { detail = null }, onStep = {}, onAction = { a -> act = a })
        act?.let { a -> ActionRunner(area, v.optString("key"), a, listOf(id), nav, onLocked, onClose = { act = null }, onDone = { act = null; detail = null }) } }
}

// ---------------------------------------------------------------- batch 45: AD password reset (custom action "adpassword")
private fun genPw(): String {
    val r = java.security.SecureRandom()
    val a = "ABCDEFGHJKLMNPQRSTUVWXYZ"; val b = "abcdefghijkmnpqrstuvwxyz"; val c = "23456789"; val d = "!@#$%*-_+?"
    fun x(s: String) = s[r.nextInt(s.length)]
    return listOf(x(a), x(a), x(b), x(b), x(b), x(b), x(c), x(c), x(d), x(b), x(a), x(c), x(b), x(d)).shuffled(r).joinToString("")
}
private fun strength(p: String): Int = listOf(p.length >= 8, p.length >= 12, p.any { it.isUpperCase() } && p.any { it.isLowerCase() }, p.any { it.isDigit() }, p.any { !it.isLetterOrDigit() }).count { it }

@Composable
internal fun PasswordResetDialog(area: String, vkey: String, id: String, nav: NativeNav, onLocked: () -> Unit, onClose: () -> Unit, onDone: () -> Unit) {
    val p = G.p; val scope = rememberCoroutineScope(); val clip = LocalClipboardManager.current
    var u by remember { mutableStateOf<JSONObject?>(null) }
    var pw by remember { mutableStateOf(genPw()) }; var must by remember { mutableStateOf(true) }; var unlock by remember { mutableStateOf(true) }
    var busy by remember { mutableStateOf(false) }; var err by remember { mutableStateOf("") }; var done by remember { mutableStateOf(false) }
    LaunchedEffect(id) { try { u = WebCall.obj(nav, "adUser", area, vkey, id) } catch (e: WebCallError) { if (e.status == 423) { onClose(); onLocked() } else err = e.message ?: "Failed" } }
    val name = u?.optString("name") ?: ""
    GDialog("Reset password · $name", onClose, footer = {
        if (done) { GButton("Copy password", icon = Icons.Outlined.ContentCopy) { clip.setText(AnnotatedString(pw)); GToast.show("Password copied") }; GButton("Done", primary = true) { onDone() } }
        else { GButton("Cancel", onClick = onClose); GButton(if (busy) "Resetting…" else "Reset password", primary = true, icon = Icons.Outlined.Key) {
            if (busy || pw.length < 8 || u == null) return@GButton
            busy = true; err = ""
            scope.launch { try { WebCall.obj(nav, "adPassword", area, vkey, id, pw, must, unlock); done = true } catch (e: WebCallError) { if (e.status == 423) { onClose(); onLocked() } else err = e.message ?: "Failed" }; busy = false }
        } }
    }) {
        if (done) {
            Text("The password of $name (${u?.optString("sam")}) was reset${if (unlock) " and the account unlocked" else ""}.${if (must) " They must choose a new one at their next sign-in." else ""}", style = G.text(14, color = p.text))
            Text(pw, style = G.text(20, FontWeight.Bold, p.text).copy(fontFamily = FontFamily.Monospace), modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(p.bg).padding(14.dp))
            GFaint("Give it to them in person or by phone — not by e-mail. It isn't stored anywhere.")
        } else {
            if (u == null && err.isBlank()) GSkeleton(1)
            u?.let { KvRow("User", name); KvRow("Sign-in", it.optString("sam")); KvRow("Status", if (it.optBoolean("locked")) "Locked" else if (it.optBoolean("disabled")) "Disabled" else "Active") }
            Text("New password", style = G.text(12, FontWeight.SemiBold, p.muted))
            SecretField(pw, { pw = it }, "New password", secret = false)
            val s = strength(pw)
            Box(Modifier.fillMaxWidth().height(6.dp).clip(CircleShape).background(p.line)) { Box(Modifier.fillMaxWidth(s / 5f).fillMaxHeight().clip(CircleShape).background(if (s < 3) p.crit else if (s < 4) p.warn else p.ok)) }
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { GButton("Generate", small = true, icon = Icons.Outlined.Refresh) { pw = genPw() }; GButton("Copy", small = true, icon = Icons.Outlined.ContentCopy) { clip.setText(AnnotatedString(pw)); GToast.show("Password copied") } }
            GFaint("Domain policy: at least 12 characters with upper case, lower case, a digit and a symbol; not one of the last 24.")
            GSwitch("User must change the password at next sign-in", must) { must = it }
            GSwitch("Unlock the account" + if (u?.optBoolean("locked") == true) " (it is locked now)" else "", unlock) { unlock = it }
        }
        if (err.isNotBlank()) Text(err, style = G.text(13, color = p.crit))
    }
}
