package com.nexusgrid.workspace.ui.screens

import android.graphics.BitmapFactory
import android.net.Uri
import android.util.Base64
import androidx.compose.foundation.Image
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
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.ArrowForward
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.nexusgrid.workspace.data.ApiError
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.WebCall
import com.nexusgrid.workspace.ui.WebCallError
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

/*
 * Native IT consoles (/consoles/<area>, batches 34–39). The ~30 consoles are described by code in frontend/src/consoles/specs.ts;
 * this screen asks the dashboard page underneath to run that same spec (window.GA_CON in frontend/src/lib/consoleBridge.ts, via WebCall)
 * and draws the result natively: Overview, every list view (search, filters, sort, group, cards, live refresh), details with extra panels,
 * actions with their forms and confirmations, on/off switches, bulk actions, Activity. Power manager and Enrol are native too (ConsoleCustom.kt).
 * Purpose-built web tools (scripts, recording playback, Group Policy, AD tree, map, remote desktop / terminal windows, the AD user wizard)
 * open the web console at that view with one tap. Server-side permissions are unchanged: every call is the same API the web page makes.
 */

internal fun JSONArray.strs(): List<String> = (0 until length()).map { optString(it) }
internal fun toneOf(t: String?) = when (t) { "ok" -> Tone.Ok; "warn" -> Tone.Warn; "crit" -> Tone.Crit; "info" -> Tone.Info; else -> Tone.Neutral }

/** The web console icon names (lucide-style) → Material icons. */
internal fun conIcon(n: String?): ImageVector = when (n?.lowercase()) {
    "server", "servers" -> Icons.Outlined.Dns; "monitor", "screen" -> Icons.Outlined.DesktopWindows; "laptop", "computer" -> Icons.Outlined.Laptop
    "user", "user-round" -> Icons.Outlined.Person; "users", "group", "team" -> Icons.Outlined.Group; "folder", "folder-tree" -> Icons.Outlined.Folder
    "folder-plus" -> Icons.Outlined.CreateNewFolder; "printer", "print" -> Icons.Outlined.Print; "wifi", "wifi-off" -> Icons.Outlined.Wifi
    "shield", "shield-check", "security" -> Icons.Outlined.Shield; "key", "key-round", "lock" -> Icons.Outlined.Key; "unlock" -> Icons.Outlined.LockOpen
    "globe", "cloud" -> Icons.Outlined.Public; "network", "router" -> Icons.Outlined.Hub; "vpn" -> Icons.Outlined.VpnKey; "signal" -> Icons.Outlined.SignalCellularAlt
    "hard-drive", "database", "storage", "disc" -> Icons.Outlined.Storage; "box", "package", "container" -> Icons.Outlined.Inventory2; "cpu" -> Icons.Outlined.Memory
    "smartphone", "tablet", "phone", "devices" -> Icons.Outlined.Smartphone; "phone-call" -> Icons.Outlined.Call; "phone-off" -> Icons.Outlined.PhoneDisabled
    "file", "file-text", "files" -> Icons.Outlined.Description; "file-code", "code" -> Icons.Outlined.Code; "clipboard-list", "clipboard" -> Icons.Outlined.Assignment
    "clipboard-check" -> Icons.Outlined.FactCheck; "list", "tasks" -> Icons.Outlined.Checklist; "layers" -> Icons.Outlined.Layers
    "camera", "video", "cctv" -> Icons.Outlined.Videocam; "eye" -> Icons.Outlined.Visibility; "activity", "heart-pulse" -> Icons.Outlined.MonitorHeart
    "terminal" -> Icons.Outlined.Terminal; "power" -> Icons.Outlined.PowerSettingsNew; "zap", "bolt" -> Icons.Outlined.Bolt; "play" -> Icons.Outlined.PlayArrow
    "pause" -> Icons.Outlined.Pause; "refresh", "rotate-cw" -> Icons.Outlined.Refresh; "trash", "trash-2", "eraser" -> Icons.Outlined.Delete
    "plus", "user-plus" -> Icons.Outlined.Add; "download" -> Icons.Outlined.Download; "upload" -> Icons.Outlined.Upload; "copy" -> Icons.Outlined.ContentCopy
    "edit", "pencil" -> Icons.Outlined.Edit; "search", "scan" -> Icons.Outlined.Search; "qr", "qr-code" -> Icons.Outlined.QrCode2
    "mail", "at" -> Icons.Outlined.Mail; "message" -> Icons.Outlined.Chat; "send" -> Icons.Outlined.Send; "inbox" -> Icons.Outlined.Inbox
    "bell" -> Icons.Outlined.Notifications; "bot", "sparkles", "brain" -> Icons.Outlined.AutoAwesome; "map", "map-pin", "maps" -> Icons.Outlined.Place
    "route" -> Icons.Outlined.Route; "radar" -> Icons.Outlined.Radar; "certificate", "badge-check", "badge" -> Icons.Outlined.Verified
    "history", "clock" -> Icons.Outlined.History; "calendar", "calendar-clock" -> Icons.Outlined.CalendarMonth; "cake" -> Icons.Outlined.Cake
    "dashboard", "layout-dashboard", "layout-grid", "grid" -> Icons.Outlined.GridView; "gauge", "overview" -> Icons.Outlined.Speed
    "chart", "trend-up" -> Icons.Outlined.TrendingUp; "flame", "firewall" -> Icons.Outlined.LocalFireDepartment; "home" -> Icons.Outlined.Home
    "settings", "sliders" -> Icons.Outlined.Tune; "wrench", "tools" -> Icons.Outlined.Build; "star" -> Icons.Outlined.Star; "sun" -> Icons.Outlined.LightMode
    "plane", "travel" -> Icons.Outlined.Flight; "car" -> Icons.Outlined.DirectionsCar; "truck", "fleet" -> Icons.Outlined.LocalShipping
    "building", "factory", "plant" -> Icons.Outlined.Factory; "news", "newspaper" -> Icons.Outlined.Newspaper; "book", "book-open", "knowledge" -> Icons.Outlined.MenuBook
    "ticket" -> Icons.Outlined.ConfirmationNumber; "tag" -> Icons.Outlined.Tag; "pin" -> Icons.Outlined.PushPin; "link" -> Icons.Outlined.Link
    "archive" -> Icons.Outlined.Archive; "filter" -> Icons.Outlined.FilterList; "swap" -> Icons.Outlined.SwapHoriz; "leave" -> Icons.Outlined.EventBusy
    "share" -> Icons.Outlined.Share; "external", "external-link", "out" -> Icons.AutoMirrored.Outlined.OpenInNew; "check" -> Icons.Outlined.Check
    "alert", "alert-triangle", "danger" -> Icons.Outlined.Warning; "x" -> Icons.Outlined.Close; "arrow-right" -> Icons.AutoMirrored.Outlined.ArrowForward
    "arrow-up" -> Icons.Outlined.North; "chevron" -> Icons.Outlined.ExpandMore
    else -> Icons.Outlined.Widgets
}

/** Console colours: the spec's two gradient colours. */
private fun conColors(meta: JSONObject?): Pair<Color, Color> {
    val c = meta?.optJSONArray("color")
    return col(c?.optString(0), Color(0xFF64D2FF)) to col(c?.optString(1), Color(0xFF5E5CE6))
}

@Composable
fun ConsoleScreen(path: String, nav: NativeNav) {
    val area = path.substringBefore('?').trimEnd('/').substringAfterLast('/')
    val qv = runCatching { Uri.parse("https://x$path").getQueryParameter("v") }.getOrNull()
    val scope = rememberCoroutineScope()
    var tick by remember { mutableIntStateOf(0) }
    var meta by remember { mutableStateOf<JSONObject?>(null) }
    var locked by remember { mutableStateOf<Boolean?>(null) }
    var err by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(area, tick) {
        err = null
        try {
            if (meta == null) meta = WebCall.obj(nav, "meta", area)
            if (meta?.optString("level") == "none") return@LaunchedEffect
            locked = !Net.getObj("/app/api/console/$area/state").optBoolean("unlocked")
        } catch (e: WebCallError) { err = e.message } catch (e: ApiError) { err = e.message } catch (_: Exception) { err = "Can't reach the dashboard. Check the connection." }
    }
    val m = meta
    val (c1, c2) = conColors(m)
    val onLocked = { locked = true; GToast.show("Locked — confirm your password again.") }
    GPage(m?.optString("title") ?: "Control centre", m?.let { "${it.optString("sub")} · ${it.optString("level")}" } ?: "", conIcon(m?.optString("icon")), c1 to c2, onBack = nav::back,
        actions = { if (locked == false) IconButton(onClick = { scope.launch { runCatching { Net.post("/app/api/console/lock") }; locked = true; GToast.show("Every control centre is locked") } }) {
            Icon(Icons.Outlined.Lock, "Lock every control centre", tint = G.p.muted) } }) {
        when {
            err != null -> GError(err!!) { tick++ }
            m == null || locked == null -> if (m?.optString("level") == "none") NoAccess() else GSkeleton(5)
            m.optString("level") == "none" -> NoAccess()
            locked == true -> UnlockCard(m.optString("title")) { locked = false }
            else -> ConsoleBody(area, m, qv, nav, onLocked)
        }
    }
}

@Composable private fun NoAccess() = Column(Modifier.padding(14.dp)) { GEmpty("You don't have access to this console.") }

/** Same as the web UnlockPrompt: the person's own password, sent to /api/console/unlock (30 minutes, every console). */
@Composable
internal fun UnlockCard(label: String, onDone: () -> Unit) {
    val p = G.p; val scope = rememberCoroutineScope()
    var pw by remember { mutableStateOf("") }; var busy by remember { mutableStateOf(false) }; var e by remember { mutableStateOf("") }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(14.dp)) {
        GCard(Modifier.fillMaxWidth()) {
            Icon(Icons.Outlined.Lock, null, Modifier.size(34.dp), tint = p.ink)
            Spacer(Modifier.height(8.dp))
            Text("Unlock $label", style = G.text(18, FontWeight.Bold, p.text))
            Spacer(Modifier.height(6.dp))
            GFaint("Control centres make changes with your own AD permissions. Confirm your password to continue. It stays unlocked for 30 minutes of activity, for every control centre.")
            Spacer(Modifier.height(12.dp))
            SecretField(pw, { pw = it }, "Your password")
            if (e.isNotBlank()) { Spacer(Modifier.height(6.dp)); Text(e, style = G.text(13, color = p.crit)) }
            Spacer(Modifier.height(12.dp))
            GButton(if (busy) "Checking…" else "Unlock", primary = true, icon = Icons.Outlined.LockOpen) {
                if (pw.isBlank() || busy) return@GButton
                busy = true; e = ""
                scope.launch {
                    try { Net.post("/app/api/console/unlock", JSONObject().put("password", pw)); pw = ""; onDone() }
                    catch (x: ApiError) { e = x.message ?: "Wrong password" } catch (_: Exception) { e = "Can't reach the dashboard." }
                    busy = false
                }
            }
        }
    }
}

@Composable
internal fun SecretField(value: String, onChange: (String) -> Unit, placeholder: String, secret: Boolean = true) {
    val p = G.p
    Box(Modifier.fillMaxWidth().defaultMinSize(minHeight = G.tap).clip(RoundedCornerShape(12.dp)).background(p.bg).border(1.dp, p.line, RoundedCornerShape(12.dp)).padding(horizontal = 12.dp, vertical = 12.dp),
        contentAlignment = Alignment.CenterStart) {
        if (value.isEmpty()) Text(placeholder, style = G.text(14, color = p.muted))
        BasicTextField(value, onChange, singleLine = true, textStyle = G.text(15, color = p.text), cursorBrush = SolidColor(p.accent),
            visualTransformation = if (secret) PasswordVisualTransformation() else VisualTransformation.None,
            keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(keyboardType = if (secret) KeyboardType.Password else KeyboardType.Text), modifier = Modifier.fillMaxWidth())
    }
}

/** Pill row (sections, views, filters): scrolls sideways, never clips. */
@Composable
internal fun PillRow(items: List<Pair<String, String>>, selected: String, onPick: (String) -> Unit) {
    val p = G.p
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 14.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        items.forEach { (k, l) ->
            val on = k == selected
            Box(
                modifier = Modifier.defaultMinSize(minHeight = 48.dp).clip(CircleShape).background(if (on) Brush.linearGradient(listOf(p.accent, p.accent2)) else SolidColor(p.cardOnWall))
                    .border(1.dp, if (on) Color.Transparent else p.line, CircleShape).clickable { onPick(k) }.padding(horizontal = 14.dp, vertical = 10.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(l, style = G.text(13, FontWeight.SemiBold, if (on) p.onAccent else p.text), maxLines = 1)
            }
        }
    }
}

@Composable
private fun ConsoleBody(area: String, m: JSONObject, qv: String?, nav: NativeNav, onLocked: () -> Unit) {
    val views = m.optJSONArray("views")?.objs().orEmpty()
    val hasOv = m.optBoolean("overview")
    var tab by rememberSaveable(area) { mutableStateOf(qv?.takeIf { v -> v == "activity" || views.any { it.optString("key") == v } } ?: if (hasOv) "overview" else views.firstOrNull()?.optString("key") ?: "activity") }
    var pendingAct by remember { mutableStateOf<String?>(null) }            // a toolbar action picked on the Overview
    // sections = first row of tabs; the views of the open section = second row (same as the web)
    val secs = views.groupBy { it.optString("section") }
    val curSec = secs.entries.firstOrNull { e -> e.value.any { it.optString("key") == tab } }
    LaunchedEffect(tab) { runCatching { nav.js("try{const r=JSON.parse(localStorage.getItem('nexus-recent-consoles')||'[]');localStorage.setItem('nexus-recent-consoles',JSON.stringify(['$area',...r.filter(x=>x!=='$area')].slice(0,8)))}catch(e){}") } }
    Column(Modifier.fillMaxSize()) {
        Spacer(Modifier.height(4.dp))
        PillRow((if (hasOv) listOf("overview" to "Overview") else emptyList()) + secs.map { (name, vs) -> vs.first().optString("key") to (name + if (vs.size > 1) " · ${vs.size}" else "") } + listOf("activity" to "Activity"),
            when { tab == "overview" -> "overview"; tab == "activity" -> "activity"; else -> curSec?.value?.first()?.optString("key") ?: tab }) { tab = it }
        if (curSec != null && curSec.value.size > 1) { Spacer(Modifier.height(6.dp)); GSegmentedRow(curSec.value.map { it.optString("key") to it.optString("label") }, tab) { tab = it } }
        Spacer(Modifier.height(6.dp))
        val view = views.firstOrNull { it.optString("key") == tab }
        key(tab) {
            when {
                tab == "overview" -> OverviewPane(area, nav, onLocked, onOpen = { tab = it }, onAction = { v, ref -> tab = v; pendingAct = ref })
                tab == "activity" -> ActivityPane(area, nav)
                view == null -> GFaint("This view is not available.")
                view.optString("custom") == "power" -> PowerPane(area, onLocked)
                view.optString("custom").startsWith("enrol-") -> EnrolPane(area, view.optString("custom").removePrefix("enrol-"), m.optString("level"), onLocked)
                view.optString("custom") == "playback" -> PlaybackPane(area, onLocked = onLocked)                                   // batch 43
                view.optString("custom") == "scripts" -> ScriptsPane(area, m.optString("level"), nav, onLocked)           // batch 44
                view.optBoolean("tree") -> TreePane(area, m, nav, onLocked)                                               // batch 45
                view.optBoolean("map") -> MapPane(area, m, view, nav, onLocked)                                           // batch 42
                view.optString("custom") == "gpo" -> GpoPane(area, m.optString("level"), onLocked)                        // batches 54–55
                view.optString("custom").isNotBlank() -> HandOff(area, view, nav)
                else -> ListPane(area, m, view, nav, onLocked, pendingAct) { pendingAct = null }
            }
        }
    }
}

@Composable
private fun GSegmentedRow(opts: List<Pair<String, String>>, sel: String, onPick: (String) -> Unit) =
    Box(Modifier.padding(horizontal = 14.dp)) { GSegmented(opts, sel, onPick) }

/** Web-only tools: one tap opens the web console at this view. */
@Composable
private fun HandOff(area: String, view: JSONObject, nav: NativeNav) {
    Column(Modifier.padding(14.dp)) {
        GCard(Modifier.fillMaxWidth()) {
            Text(view.optString("label"), style = G.text(16, FontWeight.Bold, G.p.text))
            Spacer(Modifier.height(6.dp))
            GFaint(when {
                view.optBoolean("tree") -> "The folder tree of Active Directory is a desktop tool. It opens in the full dashboard page."
                view.optBoolean("map") -> "The map view opens in the full dashboard page."
                else -> "This tool (${view.optString("custom").replace('-', ' ')}) opens in the full dashboard page."
            })
            Spacer(Modifier.height(12.dp))
            GButton("Open ${view.optString("label")}", primary = true, icon = Icons.AutoMirrored.Outlined.OpenInNew) { nav.web("/consoles/$area?v=${view.optString("key")}") }
        }
    }
}

/** Error handling shared by every pane: 423 → locked. */
private inline fun guard(onLocked: () -> Unit, setErr: (String) -> Unit, block: () -> Unit) {
    try { block() }
    catch (e: WebCallError) { if (e.status == 423) onLocked() else setErr(e.message ?: "Something went wrong") }
    catch (e: ApiError) { if (e.code == 423) onLocked() else setErr(e.message ?: "Something went wrong") }
    catch (e: kotlinx.coroutines.CancellationException) { throw e }
    catch (_: Exception) { setErr("Can't reach the dashboard. Check the connection.") }
}

// ---------------------------------------------------------------- Overview (batch 34)
@Composable
private fun OverviewPane(area: String, nav: NativeNav, onLocked: () -> Unit, onOpen: (String) -> Unit, onAction: (String, String) -> Unit) {
    val p = G.p; val ctx = LocalContext.current
    var d by remember { mutableStateOf<JSONObject?>(null) }; var err by remember { mutableStateOf<String?>(null) }; var n by remember { mutableIntStateOf(0) }
    var stamp by remember { mutableLongStateOf(0L) }
    LaunchedEffect(n) {
        while (true) {                                                            // live: every 15 s, like the web page
            guard(onLocked, { if (d == null) err = it }) { d = WebCall.obj(nav, "overview", area); err = null; stamp = System.currentTimeMillis() }
            delay(15_000)
        }
    }
    when {
        err != null -> GError(err!!) { err = null; n++ }
        d == null -> GSkeleton(5)
        else -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            item { LiveLine(stamp) }
            val tiles = d!!.optJSONArray("tiles")?.let { a -> (0 until a.length()).mapNotNull { a.optJSONArray(it) } }.orEmpty()
            items(tiles.chunked(2)) { row ->
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    row.forEach { t -> val go = t.optString(3)
                        Box(Modifier.weight(1f).then(if (go.isNotBlank()) Modifier.clip(RoundedCornerShape(G.radius)).clickable { onOpen(go) } else Modifier)) {
                            GTile(t.optString(0), t.optString(1), if (go.isNotBlank()) "Open ›" else "", Modifier.fillMaxWidth(), toneOf(t.optString(2))) } }
                    if (row.size == 1) Spacer(Modifier.weight(1f))
                }
            }
            val quick = d!!.optJSONArray("quick")?.objs().orEmpty(); val pages = d!!.optJSONArray("pages")?.objs().orEmpty(); val web = d!!.optString("web")
            if (quick.isNotEmpty() || pages.isNotEmpty() || web.isNotBlank()) item {
                GCard(Modifier.fillMaxWidth()) {
                    Text("Quick actions", style = G.text(14, FontWeight.SemiBold, p.text)); Spacer(Modifier.height(8.dp))
                    @OptIn(ExperimentalLayoutApi::class)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        quick.forEach { q -> GButton(q.optString("label"), small = true, primary = true, icon = conIcon(q.optString("icon").ifBlank { "play" })) { onAction(q.optString("view"), q.optString("ref")) } }
                        pages.forEach { pg -> GButton(pg.optString("label"), small = true, icon = conIcon(pg.optString("icon"))) { onOpen(pg.optString("view")) } }
                        if (web.isNotBlank()) GButton("Original web console", small = true, icon = Icons.AutoMirrored.Outlined.OpenInNew) { openLink(ctx, nav, web) }
                    }
                }
            }
            items(d!!.optJSONArray("lists")?.objs().orEmpty()) { l -> OverviewList(l) }
        }
    }
}

@Composable
private fun LiveLine(stamp: Long) {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (true) { delay(1000); now = System.currentTimeMillis() } }
    val s = ((now - stamp) / 1000).coerceAtLeast(0)
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(8.dp).clip(CircleShape).background(G.p.ok)); Spacer(Modifier.width(6.dp))
        Text("Live, updated " + when { stamp == 0L -> "…"; s < 2 -> "just now"; s < 60 -> "$s s ago"; else -> "${s / 60} min ago" }, style = G.num(12, FontWeight.Medium, G.p.muted))
    }
}

/** An overview list: plain rows, or bars when every value is a number (same rule as the web). */
@Composable
private fun OverviewList(l: JSONObject) {
    val p = G.p
    val rows = l.optJSONArray("rows")?.let { a -> (0 until a.length()).mapNotNull { a.optJSONArray(it) } }.orEmpty()
    GSection(l.optString("title"), rows.size) {
        if (rows.isEmpty()) GFaint("Nothing here.")
        val nums = rows.map { it.optString(1).replace(Regex("[^0-9.]"), "").toDoubleOrNull() }
        val numeric = rows.size > 1 && rows.all { Regex("^\\s*[\\d.,]+\\s*$").matches(it.optString(1)) } && nums.all { it != null }
        val max = (nums.maxOfOrNull { it ?: 0.0 } ?: 1.0).coerceAtLeast(1.0); val total = nums.sumOf { it ?: 0.0 }.takeIf { it > 0 } ?: 1.0
        rows.forEachIndexed { i, r ->
            if (numeric) Column(Modifier.padding(vertical = 4.dp)) {
                Row { Text(r.optString(0), style = G.text(13, color = p.text), modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text("${r.optString(1)}  ${Math.round(100 * (nums[i] ?: 0.0) / total)}%", style = G.num(13, FontWeight.SemiBold, p.text)) }
                Box(Modifier.fillMaxWidth().height(6.dp).clip(CircleShape).background(p.line)) {
                    Box(Modifier.fillMaxWidth(((nums[i] ?: 0.0) / max).toFloat().coerceIn(0.02f, 1f)).fillMaxHeight().clip(CircleShape)
                        .background(Color.hsl(((i * 47) % 360).toFloat(), .65f, .55f))) }
            } else Row(Modifier.padding(vertical = 5.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(r.optString(0), style = G.text(13, color = p.text), modifier = Modifier.weight(1f), maxLines = 2, overflow = TextOverflow.Ellipsis)
                Spacer(Modifier.width(8.dp))
                Text(r.optString(1), style = G.num(13, FontWeight.SemiBold, if (r.optString(2).isBlank()) p.text else toneColor(toneOf(r.optString(2)))), maxLines = 1)
            }
        }
    }
}

// ---------------------------------------------------------------- Activity (batch 34)
@Composable
private fun ActivityPane(area: String, nav: NativeNav) {
    val p = G.p
    val data = rememberLoad(area) { WebCall.arr(nav, "activity", area).objs() }
    var q by remember { mutableStateOf("") }; var who by remember { mutableStateOf("") }
    when {
        data.error != null -> GError(data.error!!) { data.reload() }
        data.value == null -> GSkeleton(4)
        else -> {
            val rows = data.value!!; val people = rows.map { it.optString("actor") }.filter { it.isNotBlank() }.distinct()
            val shown = rows.filter { (who.isBlank() || it.optString("actor") == who) && (q.isBlank() || it.toString().contains(q.trim(), true)) }
            val today = java.time.LocalDate.now().toString()
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                item { GSearch(q, { q = it }, "Search changes…", Modifier.fillMaxWidth()) }
                if (people.size > 1) item { Row(Modifier.horizontalScroll(rememberScrollState())) { GSegmented(listOf("" to "Everyone") + people.map { it to it }, who) { who = it } } }
                item { GFaint("Changes made through this console since the console engine started · ${rows.size}. The full history is in Manage → Sessions & audit.") }
                if (shown.isEmpty()) item { GEmpty(if (q.isNotBlank() || who.isNotBlank()) "No changes match." else "No changes yet.") }
                shown.groupBy { it.optString("day") }.forEach { (day, list) ->
                    item { Text(if (day == today) "Today" else day.ifBlank { "—" }, style = G.text(13, FontWeight.Bold, p.muted), modifier = Modifier.padding(top = 6.dp)) }
                    items(list) { r ->
                        GCard(Modifier.fillMaxWidth(), padding = PaddingValues(horizontal = 14.dp, vertical = 10.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Box(Modifier.size(9.dp).clip(CircleShape).background(toneColor(toneOf(r.optString("tone"))))); Spacer(Modifier.width(8.dp))
                                Text(r.optString("action"), style = G.text(14, FontWeight.SemiBold, p.text)); Spacer(Modifier.width(6.dp))
                                Text(r.optString("target"), style = G.text(13, color = p.text), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                            }
                            Text(listOf(r.optString("time"), r.optString("actor"), r.optString("ip"), r.optString("extra")).filter { it.isNotBlank() }.joinToString(" · "),
                                style = G.num(12, FontWeight.Normal, p.muted), maxLines = 3)
                        }
                    }
                }
            }
        }
    }
}

// ---------------------------------------------------------------- List views (batch 35)
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ListPane(area: String, m: JSONObject, view: JSONObject, nav: NativeNav, onLocked: () -> Unit, startAction: String?, consumed: () -> Unit) {
    val p = G.p; val scope = rememberCoroutineScope()
    val vkey = view.optString("key")
    var q by remember { mutableStateOf("") }; var flt by remember { mutableIntStateOf(0) }; var sort by remember { mutableIntStateOf(0) }; var grp by remember { mutableIntStateOf(0) }
    var d by remember { mutableStateOf<JSONObject?>(null) }; var err by remember { mutableStateOf<String?>(null) }; var n by remember { mutableIntStateOf(0) }
    var live by remember { mutableStateOf(true) }; var stamp by remember { mutableLongStateOf(0L) }
    var sel by remember { mutableStateOf<String?>(null) }                                   // open details
    var picked by remember { mutableStateOf(setOf<String>()) }
    var act by remember { mutableStateOf<Pair<JSONObject, List<String>>?>(null) }          // action meta + target ids
    val over = remember { mutableStateMapOf<String, Boolean>() }                             // switches flipped here, until the list reloads
    LaunchedEffect(q, flt, sort, grp, n, live) {
        if (q.isNotBlank()) delay(250)
        var first = true
        while (first || live) {
            guard(onLocked, { if (d == null || first) err = it }) {
                d = WebCall.obj(nav, "list", area, vkey, JSONObject().put("q", q).put("flt", flt).put("sort", sort).put("grp", grp)); err = null; over.clear(); stamp = System.currentTimeMillis()
            }
            first = false
            if (live) delay(15_000)
        }
    }
    val toolbar = view.optJSONArray("toolbar")?.objs().orEmpty(); val multi = view.optJSONArray("multi")?.objs().orEmpty()
    LaunchedEffect(startAction, d != null) { if (startAction != null && d != null) { toolbar.firstOrNull { it.optString("ref") == startAction }?.let { act = it to emptyList() }; consumed() } }
    val flip: (JSONObject, JSONObject, Boolean) -> Unit = { item, t, v ->
        val k = "${t.optInt("i")}:${item.optString("id")}"
        over[k] = v
        scope.launch {
            try { GToast.show(WebCall.obj(nav, "toggle", area, vkey, item.optString("id"), t.optInt("i"), v).optString("message")) }
            catch (e: WebCallError) { over.remove(k); if (e.status == 423) onLocked() else GToast.show(e.message ?: "Failed") }
        }
    }
    var askOff by remember { mutableStateOf<Triple<JSONObject, JSONObject, String>?>(null) }
    val tryFlip: (JSONObject, JSONObject, Boolean) -> Unit = { item, t, v -> if (!v && t.optString("confirmOff").isNotBlank()) askOff = Triple(item, t, t.optString("confirmOff")) else flip(item, t, v) }
    Box(Modifier.fillMaxSize()) {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(start = 14.dp, end = 14.dp, top = 4.dp, bottom = 96.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            item { GSearch(q, { q = it }, "Search ${view.optString("label").lowercase()}…", Modifier.fillMaxWidth()) }
            val filters = view.optJSONArray("filters")?.strs().orEmpty(); val counts = d?.optJSONArray("counts")
            if (filters.isNotEmpty()) item { Row(Modifier.horizontalScroll(rememberScrollState())) {
                GSegmented(listOf("0" to "All") + filters.mapIndexed { i, l -> "${i + 1}" to (l + (counts?.let { c -> " ${c.optInt(i)}" } ?: "")) }, "$flt") { flt = it.toInt() } } }
            item {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                    view.optJSONArray("sorts")?.strs()?.takeIf { it.isNotEmpty() }?.let { s -> MenuPick(Icons.Outlined.Sort, listOf("Default order") + s, sort) { sort = it } }
                    view.optJSONArray("groups")?.strs()?.takeIf { it.isNotEmpty() }?.let { g -> MenuPick(Icons.Outlined.Layers, listOf("No grouping") + g.map { "By ${it.lowercase()}" }, grp) { grp = it } }
                    GSwitchChip("Live", live) { live = it }
                    IconButton(onClick = { n++ }) { Icon(Icons.Outlined.Refresh, "Refresh", tint = p.muted) }
                    d?.let { Text("${it.optInt("shown")} of ${it.optInt("total")}", style = G.num(12, FontWeight.Medium, p.muted)) }
                    if (stamp > 0) Text(java.time.Instant.ofEpochMilli(stamp).atZone(java.time.ZoneId.systemDefault()).toLocalTime().withNano(0).toString(), style = G.num(12, FontWeight.Normal, p.muted))
                }
            }
            if (toolbar.size > 1 || picked.isNotEmpty()) item {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (picked.isNotEmpty()) {
                        multi.forEach { a -> GButton("${a.optString("label")} (${picked.size})", small = true, primary = !a.optBoolean("danger")) { act = a to picked.toList() } }
                        GButton("Clear selection", small = true) { picked = emptySet() }
                    }
                    toolbar.drop(1).forEach { a -> GButton(a.optString("label"), small = true, icon = conIcon(a.optString("icon").ifBlank { "play" })) { act = a to emptyList() } }
                }
            }
            when {
                err != null && d == null -> item { GError(err!!) { err = null; n++ } }
                d == null -> item { GSkeleton(5) }
                d!!.optInt("shown") == 0 -> item { GCard(Modifier.fillMaxWidth()) { GFaint(view.optString("empty").ifBlank { "Nothing to show." }) } }
                else -> d!!.optJSONArray("groups")?.objs().orEmpty().forEach { g ->
                    if (g.optString("name").isNotBlank()) item { Text("${g.optString("name")} · ${g.optInt("count")}", style = G.text(13, FontWeight.Bold, p.muted), modifier = Modifier.padding(top = 6.dp)) }
                    items(g.optJSONArray("items")?.objs().orEmpty()) { item ->
                        ConsoleCard(item, conColors(m), multi.isNotEmpty(), item.optString("id") in picked, over,
                            onPick = { id -> picked = if (id in picked) picked - id else picked + id }, onOpen = { sel = item.optString("id") },
                            onToggle = { t, v -> tryFlip(item, t, v) }, onAction = { a -> act = a to listOf(item.optString("id")) })
                    }
                }
            }
        }
        // the first toolbar action is the big floating button, like the web FAB
        toolbar.firstOrNull()?.let { a ->
            ExtendedFloatingActionButton(onClick = { act = a to emptyList() }, modifier = Modifier.align(Alignment.BottomEnd).padding(16.dp), containerColor = p.accent, contentColor = p.onAccent,
                icon = { Icon(conIcon(a.optString("icon").ifBlank { "plus" }), null) }, text = { Text(a.optString("label"), style = G.text(14, FontWeight.SemiBold)) })
        }
    }
    sel?.let { id -> DetailSheet(area, view, id, nav, conColors(m), onLocked, onClose = { sel = null }, onStep = { sel = it }, onAction = { a -> act = a to listOf(id) }) }
    act?.let { (a, ids) -> ActionRunner(area, vkey, a, ids, nav, onLocked, onClose = { act = null }, onDone = { act = null; sel = null; picked = emptySet(); n++ }) }
    askOff?.let { (item, t, text) -> GConfirm(t.optString("label"), text, "Switch off", danger = true, onDismiss = { askOff = null }) { askOff = null; flip(item, t, false) } }
}

@Composable
private fun GSwitchChip(label: String, on: Boolean, onChange: (Boolean) -> Unit) {
    Row(Modifier.defaultMinSize(minHeight = 48.dp).clip(CircleShape).clickable { onChange(!on) }.padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Switch(on, onChange, colors = SwitchDefaults.colors(checkedTrackColor = G.p.accent)); Spacer(Modifier.width(6.dp)); Text(label, style = G.text(13, FontWeight.Medium, G.p.text))
    }
}

/** A small "sort / group by" menu. */
@Composable
internal fun MenuPick(icon: ImageVector, options: List<String>, sel: Int, onPick: (Int) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        GButton(options.getOrElse(sel) { options.first() }, small = true, icon = icon) { open = true }
        DropdownMenu(open, { open = false }) { options.forEachIndexed { i, o -> DropdownMenuItem(text = { Text(o, style = G.text(14, if (i == sel) FontWeight.Bold else FontWeight.Normal)) }, onClick = { onPick(i); open = false }) } }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ConsoleCard(item: JSONObject, colors: Pair<Color, Color>, canPick: Boolean, picked: Boolean, over: Map<String, Boolean>, onPick: (String) -> Unit, onOpen: () -> Unit,
                        onToggle: (JSONObject, Boolean) -> Unit, onAction: (JSONObject) -> Unit) {
    val p = G.p
    GCard(Modifier.fillMaxWidth().then(if (picked) Modifier.border(2.dp, p.accent, RoundedCornerShape(G.radius)) else Modifier), onClick = onOpen) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (canPick) Checkbox(picked, { _ -> onPick(item.optString("id")) })
            Box(Modifier.size(40.dp).clip(RoundedCornerShape(12.dp)).background(Brush.linearGradient(listOf(colors.second, colors.first))), Alignment.Center) {
                Icon(conIcon(item.optString("icon")), null, tint = Color.White, modifier = Modifier.size(21.dp)) }
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Text(item.optString("title"), style = G.text(15, FontWeight.SemiBold, p.text), maxLines = 2, overflow = TextOverflow.Ellipsis)
                if (item.optString("subtitle").isNotBlank()) Text(item.optString("subtitle"), style = G.text(12, color = p.muted), maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
            item.optJSONArray("status")?.let { s -> Spacer(Modifier.width(6.dp)); GBadge(s.optString(0), toneOf(s.optString(1))) }
        }
        val badges = item.optJSONArray("badges")?.let { a -> (0 until a.length()).mapNotNull { a.optJSONArray(it) } }.orEmpty()
        if (badges.isNotEmpty()) { Spacer(Modifier.height(8.dp)); FlowRow(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) { badges.forEach { b -> GBadge(b.optString(0), toneOf(b.optString(1))) } } }
        item.optJSONArray("meter")?.let { mt -> Spacer(Modifier.height(8.dp)); Meter(mt.optDouble(0, 0.0), mt.optString(1)) }
        val fields = item.optJSONArray("fields")?.let { a -> (0 until a.length()).mapNotNull { a.optJSONArray(it) } }.orEmpty()
        if (fields.isNotEmpty()) { Spacer(Modifier.height(6.dp)); fields.forEach { f -> KvRow(f.optString(0), f.optString(1).takeIf { v -> v != "—" }) } }
        val toggles = item.optJSONArray("toggles")?.objs().orEmpty(); val quick = item.optJSONArray("quick")?.objs().orEmpty()
        if (toggles.isNotEmpty() || quick.isNotEmpty()) {
            Spacer(Modifier.height(8.dp))
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                toggles.forEach { t -> val k = "${t.optInt("i")}:${item.optString("id")}"; val on = over[k] ?: t.optBoolean("on")
                    Row(verticalAlignment = Alignment.CenterVertically) { Switch(on, { v -> onToggle(t, v) }, enabled = t.optBoolean("can"), colors = SwitchDefaults.colors(checkedTrackColor = p.accent))
                        Spacer(Modifier.width(4.dp)); Text(t.optString("label"), style = G.text(12, FontWeight.Medium, p.text)) } }
                quick.forEach { a -> GButton(a.optString("label"), small = true, icon = conIcon(a.optString("icon").ifBlank { "play" })) { onAction(a) } }
            }
        }
    }
}

@Composable
internal fun Meter(pct: Double, label: String) {
    val p = G.p
    Column {
        Box(Modifier.fillMaxWidth().height(6.dp).clip(CircleShape).background(p.line)) {
            Box(Modifier.fillMaxWidth((pct / 100).toFloat().coerceIn(0f, 1f)).fillMaxHeight().clip(CircleShape).background(if (pct > 90) p.crit else if (pct > 75) p.warn else p.accent)) }
        if (label.isNotBlank()) Text(label, style = G.num(11, FontWeight.Medium, p.muted), modifier = Modifier.padding(top = 2.dp))
    }
}

// ---------------------------------------------------------------- Details (batch 36)
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun DetailSheet(area: String, view: JSONObject, id: String, nav: NativeNav, colors: Pair<Color, Color>, onLocked: () -> Unit, onClose: () -> Unit, onStep: (String) -> Unit, onAction: (JSONObject) -> Unit) {
    val p = G.p; val scope = rememberCoroutineScope(); val clip = LocalClipboardManager.current
    val vkey = view.optString("key")
    var d by remember(id) { mutableStateOf<JSONObject?>(null) }; var err by remember(id) { mutableStateOf<String?>(null) }
    LaunchedEffect(id) { guard(onLocked, { err = it }) { d = WebCall.obj(nav, "detail", area, vkey, id) } }
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Column(Modifier.fillMaxSize().background(p.bg).safeDrawingPadding()) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onClose) { Icon(Icons.Outlined.Close, "Close", tint = p.text) }
                Column(Modifier.weight(1f)) {
                    Text(d?.optString("title") ?: "…", style = G.text(18, FontWeight.Bold, p.text), maxLines = 2, overflow = TextOverflow.Ellipsis)
                    d?.optString("subtitle")?.takeIf { it.isNotBlank() }?.let { Text(it, style = G.text(12, color = p.muted), maxLines = 2) }
                }
                d?.let { dd ->
                    IconButton(onClick = { clip.setText(AnnotatedString(dd.optString("copy"))); GToast.show("Details copied") }) { Icon(Icons.Outlined.ContentCopy, "Copy all details", tint = p.muted) }
                    if (dd.optInt("of") > 1) {
                        IconButton(onClick = { onStep(dd.optString("prev")) }, enabled = dd.optString("prev").isNotBlank()) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Previous", tint = p.muted) }
                        Text("${dd.optInt("pos")}/${dd.optInt("of")}", style = G.num(12, FontWeight.Medium, p.muted))
                        IconButton(onClick = { onStep(dd.optString("next")) }, enabled = dd.optString("next").isNotBlank()) { Icon(Icons.AutoMirrored.Outlined.ArrowForward, "Next", tint = p.muted) }
                    }
                }
            }
            when {
                err != null -> GError(err!!)
                d == null -> GSkeleton(3)
                else -> {
                    val dd = d!!
                    Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        dd.optJSONArray("status")?.let { s -> GBadge(s.optString(0), toneOf(s.optString(1))) }
                        val toggles = dd.optJSONArray("toggles")?.objs().orEmpty()
                        if (toggles.isNotEmpty()) GCard(Modifier.fillMaxWidth()) { toggles.forEach { t -> DetailToggle(area, vkey, id, t, nav, onLocked) } }
                        val fields = dd.optJSONArray("fields")
                        if (fields != null && fields.length() > 0) GCard(Modifier.fillMaxWidth()) {
                            (0 until fields.length()).forEach { i ->
                                val o = fields.optJSONObject(i)
                                if (o != null) { Text(o.optString("label"), style = G.text(13, FontWeight.SemiBold, p.muted)); QrImage(o.optString("img")) }
                                else fields.optJSONArray(i)?.let { f -> KvRow(f.optString(0), f.optString(1)) }
                            }
                        }
                        dd.optJSONArray("panels")?.objs().orEmpty().forEach { pn -> DetailPanel(area, vkey, id, pn, nav, onLocked) }
                        Text("All details", style = G.text(14, FontWeight.Bold, p.text), modifier = Modifier.padding(top = 4.dp))
                        GCard(Modifier.fillMaxWidth()) { KvList(dd.optJSONArray("kv") ?: JSONArray()) }
                        GFaint(view.optString("label"))
                    }
                    val acts = dd.optJSONArray("actions")?.objs().orEmpty()
                    Box(Modifier.fillMaxWidth().background(p.cardOnWall).padding(12.dp)) {
                        if (acts.isEmpty()) GFaint("Read-only for you.")
                        else FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            acts.forEach { a -> GButton(a.optString("label"), small = true, primary = !a.optBoolean("danger") && a == acts.first(), icon = conIcon(a.optString("icon").ifBlank { "play" })) { onAction(a) } }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun QrImage(dataUrl: String) {
    val bmp = remember(dataUrl) { runCatching { val b = Base64.decode(dataUrl.substringAfter(","), Base64.DEFAULT); BitmapFactory.decodeByteArray(b, 0, b.size)?.asImageBitmap() }.getOrNull() }
    if (bmp != null) Box(Modifier.padding(vertical = 8.dp).clip(RoundedCornerShape(12.dp)).background(Color.White).padding(10.dp)) { Image(bmp, "QR code", Modifier.size(260.dp)) }
}

/** The web's "All details" grid: label/value pairs, nested groups and small tables of rows. */
@Composable
private fun KvList(kv: JSONArray, depth: Int = 0) {
    val p = G.p
    (0 until kv.length()).forEach { i ->
        val o = kv.optJSONObject(i)
        when {
            o == null -> kv.optJSONArray(i)?.let { KvRow(it.optString(0), it.optString(1)) }
            o.optString("t") == "group" -> { Text(o.optString("label"), style = G.text(13, FontWeight.Bold, p.text), modifier = Modifier.padding(top = 6.dp)); Box(Modifier.padding(start = 10.dp)) { Column { KvList(o.optJSONArray("kv") ?: JSONArray(), depth + 1) } } }
            else -> { Text(o.optString("label"), style = G.text(13, FontWeight.Bold, p.text), modifier = Modifier.padding(top = 6.dp))
                o.optJSONArray("rows")?.strs()?.forEach { r -> Text(r, style = G.text(12, color = p.text), modifier = Modifier.padding(vertical = 2.dp)) } }
        }
    }
}

@Composable
private fun DetailToggle(area: String, vkey: String, id: String, t: JSONObject, nav: NativeNav, onLocked: () -> Unit) {
    val scope = rememberCoroutineScope()
    var on by remember(t) { mutableStateOf(t.optBoolean("on")) }; var busy by remember { mutableStateOf(false) }; var ask by remember { mutableStateOf(false) }
    val set: (Boolean) -> Unit = { v -> busy = true; on = v
        scope.launch { try { GToast.show(WebCall.obj(nav, "toggle", area, vkey, id, t.optInt("i"), v).optString("message")) } catch (e: WebCallError) { on = !v; if (e.status == 423) onLocked() else GToast.show(e.message ?: "Failed") }; busy = false } }
    GSwitch(t.optString("label"), on, enabled = t.optBoolean("can") && !busy) { v -> if (!v && t.optString("confirmOff").isNotBlank()) ask = true else set(v) }
    if (ask) GConfirm(t.optString("label"), t.optString("confirmOff"), "Switch off", danger = true, onDismiss = { ask = false }) { ask = false; set(false) }
}

@Composable
private fun DetailPanel(area: String, vkey: String, id: String, pn: JSONObject, nav: NativeNav, onLocked: () -> Unit) {
    val p = G.p
    var open by remember { mutableStateOf(false) }; var d by remember { mutableStateOf<JSONObject?>(null) }; var err by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(open) { if (open && d == null) guard(onLocked, { err = it }) { d = WebCall.obj(nav, "panel", area, vkey, id, pn.optInt("i")) } }
    GCard(Modifier.fillMaxWidth(), onClick = { open = !open }) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(pn.optString("title"), style = G.text(14, FontWeight.SemiBold, p.text), modifier = Modifier.weight(1f))
            Icon(if (open) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore, null, tint = p.muted)
        }
        if (open) {
            Spacer(Modifier.height(8.dp))
            when {
                err != null -> Text(err!!, style = G.text(13, color = p.crit))
                d == null -> GSkeleton(1)
                d!!.has("rows") -> {
                    val cols = d!!.optJSONArray("cols")?.strs().orEmpty(); val rows = d!!.optJSONArray("rows")?.let { a -> (0 until a.length()).mapNotNull { a.optJSONArray(it) } }.orEmpty()
                    if (rows.isEmpty()) GFaint("Nothing here.")
                    rows.take(300).forEach { r -> Column(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                        cols.forEachIndexed { i, c -> if (i == 0) Text(r.optString(0), style = G.text(13, FontWeight.SemiBold, p.text)) else KvRow(c, r.optString(i).takeIf { it != "—" }) }
                        HorizontalDivider(color = p.line, modifier = Modifier.padding(top = 4.dp)) } }
                }
                else -> KvList(d!!.optJSONArray("kv") ?: JSONArray())
            }
        }
    }
}

// ---------------------------------------------------------------- Actions (batch 37)
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ActionRunner(area: String, vkey: String, a: JSONObject, ids: List<String>, nav: NativeNav, onLocked: () -> Unit, onClose: () -> Unit, onDone: () -> Unit) {
    val p = G.p; val scope = rememberCoroutineScope()
    val kind = a.optString("kind")
    var busy by remember { mutableStateOf(false) }; var err by remember { mutableStateOf("") }
    var form by remember { mutableStateOf<JSONObject?>(null) }
    val values = remember { mutableStateMapOf<String, Any?>() }
    var typed by remember { mutableStateOf("") }
    val run: () -> Unit = {
        busy = true; err = ""
        scope.launch {
            try {
                val body = JSONObject(); values.forEach { (k, v) -> body.put(k, v ?: "") }
                val r = WebCall.obj(nav, "run", area, vkey, a.optString("ref"), JSONArray(ids), body, typed)
                if (r.has("go")) { onClose(); r.optString("go").takeIf { it.isNotBlank() }?.let { nav.open(it) } }
                else { GToast.show(r.optString("message") + if (r.optBoolean("saved")) " Saved to Downloads." else ""); onDone() }
            } catch (e: WebCallError) { if (e.status == 423) { onClose(); onLocked() } else err = e.message ?: "Failed" }
            busy = false
        }
    }
    // AD password reset (batch 45) and the new-user wizard (batch 51) are native; actions that open a remote window live in the web console
    if (kind == "custom" && a.optString("custom") == "adpassword") { PasswordResetDialog(area, vkey, ids.firstOrNull() ?: "", nav, onLocked, onClose, onDone); return }
    if (kind == "custom" && a.optString("custom") == "aduser") { ADUserWizard(area, onLocked, onClose, onDone); return }              // batch 51
    if (kind == "custom" || kind == "open") {
        LaunchedEffect(Unit) { GToast.show("${a.optString("label")} opens in the full console"); onClose(); nav.web("/consoles/$area?v=$vkey") }
        return
    }
    LaunchedEffect(Unit) {
        when {
            kind == "go" -> run()
            a.optBoolean("form") || a.optString("confirm") == "type" -> guard(onLocked, { err = it }) {
                val f = WebCall.obj(nav, "form", area, vkey, a.optString("ref"), JSONArray(ids)); form = f
                f.optJSONArray("fields")?.objs()?.forEach { fl -> values[fl.optString("key")] = fl.opt("value").takeIf { it != JSONObject.NULL } }
            }
            a.optString("confirm").isBlank() -> run()                                  // no form, no confirmation: just do it
        }
    }
    val title = a.optString("label")
    when {
        kind == "go" || (!a.optBoolean("form") && a.optString("confirm").isBlank()) ->
            if (err.isNotBlank()) GDialog(title, onClose, footer = { GButton("Close", onClick = onClose) }) { Text(err, style = G.text(14, color = p.crit)) }
        !a.optBoolean("form") && a.optString("confirm") == "yes" ->
            GDialog(title, onClose, footer = { GButton("Cancel", onClick = onClose); GButton(if (busy) "Working…" else title, primary = !a.optBoolean("danger")) { if (!busy) run() } }) {
                Text("$title ${if (ids.size > 1) "${ids.size} items" else ""}?" + if (a.optBoolean("danger")) " This cannot be undone." else "", style = G.text(14, color = p.text))
                if (err.isNotBlank()) Text(err, style = G.text(13, color = p.crit))
            }
        form == null -> if (err.isNotBlank()) GDialog(title, onClose, footer = { GButton("Close", onClick = onClose) }) { Text(err, style = G.text(14, color = p.crit)) }
            else GDialog(title, onClose, footer = { GButton("Cancel", onClick = onClose) }) { GSkeleton(1) }
        else -> {
            val f = form!!; val fields = f.optJSONArray("fields")?.objs().orEmpty()
            val name = f.optString("name"); val needName = a.optString("confirm") == "type"
            val missing = fields.any { it.optBoolean("required") && (values[it.optString("key")]?.toString().isNullOrBlank() || values[it.optString("key")] == false) }
            val nameOk = !needName || typed.trim().equals(name.trim(), true)
            GDialog(title, onClose, footer = {
                GButton("Cancel", onClick = onClose)
                GButton(if (busy) "Working…" else title, primary = !a.optBoolean("danger")) { if (!busy && !missing && nameOk) run() else if (missing) err = "Fill in the fields marked *." else if (!nameOk) err = "Type the name exactly to confirm." }
            }) {
                if (ids.size > 1) GFaint("For ${ids.size} selected items.")
                fields.forEach { fl -> FormField(fl, values) }
                if (needName) {
                    Text("Type $name to confirm" + if (a.optBoolean("danger")) " — this cannot be undone." else "", style = G.text(13, FontWeight.SemiBold, if (a.optBoolean("danger")) p.crit else p.text))
                    SecretField(typed, { typed = it }, name, secret = false)
                }
                if (err.isNotBlank()) Text(err, style = G.text(13, color = p.crit))
            }
        }
    }
}

/** One field of an action form: text, number, email, password, textarea, checkbox, select, or a "type to search" suggestion picker. */
@Composable
private fun FormField(fl: JSONObject, values: MutableMap<String, Any?>) {
    val p = G.p
    val key = fl.optString("key"); val label = fl.optString("label") + if (fl.optBoolean("required")) " *" else ""
    val type = fl.optString("type")
    val sug = fl.optJSONArray("suggest")?.let { a -> (0 until a.length()).mapNotNull { a.optJSONArray(it) } }
    val opts = fl.optJSONArray("options")?.let { a -> (0 until a.length()).mapNotNull { a.optJSONArray(it) } }
    Column {
        when {
            type == "checkbox" -> GSwitch(fl.optString("label"), values[key] == true) { values[key] = it }
            opts != null -> GChoiceOrMenu(label, opts.map { it.optString(0) to it.optString(1) }, values[key]?.toString() ?: "") { values[key] = it }
            sug != null -> SuggestField(label, sug, values[key]?.toString() ?: "") { values[key] = it }
            type == "password" -> { Text(label, style = G.text(12, FontWeight.SemiBold, p.muted)); Spacer(Modifier.height(4.dp)); SecretField(values[key]?.toString() ?: "", { values[key] = it }, fl.optString("placeholder")) }
            else -> GField(label, values[key]?.toString() ?: "", { values[key] = it }, fl.optString("placeholder"), lines = if (type == "textarea") 4 else 1)
        }
        if (fl.optString("hint").isNotBlank()) Text(fl.optString("hint"), style = G.text(11, color = p.muted), modifier = Modifier.padding(top = 2.dp))
    }
}

@Composable
private fun GChoiceOrMenu(label: String, opts: List<Pair<String, String>>, sel: String, onPick: (String) -> Unit) {
    if (opts.size <= 6) { GChoice(label, opts, sel, onPick); return }
    val p = G.p; var open by remember { mutableStateOf(false) }
    Column {
        Text(label, style = G.text(12, FontWeight.SemiBold, p.muted)); Spacer(Modifier.height(4.dp))
        Box {
            Row(Modifier.fillMaxWidth().defaultMinSize(minHeight = G.tap).clip(RoundedCornerShape(12.dp)).background(p.bg).border(1.dp, p.line, RoundedCornerShape(12.dp)).clickable { open = true }.padding(horizontal = 12.dp),
                verticalAlignment = Alignment.CenterVertically) {
                Text(opts.firstOrNull { it.first == sel }?.second ?: "— pick —", style = G.text(14, color = if (sel.isBlank()) p.muted else p.text), modifier = Modifier.weight(1f))
                Icon(Icons.Outlined.ArrowDropDown, null, tint = p.muted)
            }
            DropdownMenu(open, { open = false }, Modifier.heightIn(max = 360.dp)) { opts.forEach { (v, l) -> DropdownMenuItem(text = { Text(l, style = G.text(14)) }, onClick = { onPick(v); open = false }) } }
        }
    }
}

/** Type to search among suggestions (people, groups, folders…); the form gets the picked value. */
@Composable
private fun SuggestField(label: String, sug: List<JSONArray>, value: String, onPick: (String) -> Unit) {
    val p = G.p
    var q by remember { mutableStateOf("") }; var open by remember { mutableStateOf(false) }
    val cur = sug.firstOrNull { it.optString(0) == value }
    Column {
        Text(label, style = G.text(12, FontWeight.SemiBold, p.muted)); Spacer(Modifier.height(4.dp))
        if (!open) Row(Modifier.fillMaxWidth().defaultMinSize(minHeight = G.tap).clip(RoundedCornerShape(12.dp)).background(p.bg).border(1.dp, p.line, RoundedCornerShape(12.dp)).clickable { open = true; q = "" }.padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically) {
            Text(cur?.optString(1) ?: value.ifBlank { if (sug.isEmpty()) "Type a value…" else "Tap to search…" }, style = G.text(14, color = if (value.isBlank()) p.muted else p.text), modifier = Modifier.weight(1f))
            Icon(Icons.Outlined.Search, null, tint = p.muted)
        } else {
            GSearch(q, { q = it; if (sug.isEmpty()) onPick(it) }, "Type to search…", Modifier.fillMaxWidth())
            val hits = sug.filter { q.isBlank() || "${it.optString(1)} ${it.optString(2)} ${it.optString(0)}".contains(q.trim(), true) }.take(30)
            Column(Modifier.heightIn(max = 260.dp).verticalScroll(rememberScrollState())) {
                hits.forEach { h -> GRow(h.optString(1), h.optString(2), onClick = { onPick(h.optString(0)); open = false }) }
                if (sug.isEmpty()) GButton("Done", small = true) { open = false }
            }
        }
    }
}
