package com.nexusgrid.workspace.ui.screens

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.policy.DeviceLocation
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.launch
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import org.json.JSONObject
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

private fun q(path: String, k: String) = runCatching { Uri.parse("https://x$path").getQueryParameter(k) }.getOrNull().orEmpty()
private fun enc(s: String) = URLEncoder.encode(s, "UTF-8").replace("+", "%20")

// ---------------------------------------------------------------- batch 63: remote screen (the phone shows that it is shared)
@Composable
fun ScreenViewScreen(path: String, nav: NativeNav) {
    val dev = q(path, "device"); val control = q(path, "control") == "1"; val name = q(path, "name").ifBlank { dev }
    var frame by remember { mutableStateOf<Bitmap?>(null) }
    var state by remember { mutableStateOf("connecting") }
    var ctl by remember { mutableStateOf(false) }
    var box by remember { mutableStateOf(IntSize.Zero) }
    var sock by remember { mutableStateOf<WebSocket?>(null) }
    var typed by remember { mutableStateOf("") }
    DisposableEffect(dev) {
        val client = Net.client.newBuilder().readTimeout(0, TimeUnit.MILLISECONDS).pingInterval(25, TimeUnit.SECONDS).build()
        val req = Request.Builder().url("${Net.BASE}/app/api/launcher/screen/${enc(dev)}?control=${if (control) 1 else 0}").header("Origin", Net.BASE).build()
        val ws = client.newWebSocket(req, object : WebSocketListener() {
            override fun onMessage(webSocket: WebSocket, bytes: ByteString) { BitmapFactory.decodeByteArray(bytes.toByteArray(), 0, bytes.size)?.let { frame = it; state = "sharing" } }
            override fun onMessage(webSocket: WebSocket, text: String) {
                val o = runCatching { JSONObject(text) }.getOrNull() ?: return
                when (o.optString("op")) { "screen.state" -> { state = o.optString("state"); if (o.has("control")) ctl = o.optBoolean("control") }; "control.state" -> ctl = o.optBoolean("on") }
            }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { state = if (response?.code == 403) "denied" else "failed" }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { if (state != "failed") state = "closed" }
        })
        sock = ws
        onDispose { ws.close(1000, "done") }
    }
    fun send(o: JSONObject) { sock?.send(o.toString()) }
    val p = G.p
    GPage("Screen · $name", when (state) {
        "asking" -> "Waiting for the person on the phone to tap Start…"; "sharing" -> if (control) (if (ctl) "Live · tap to control" else "Live · remote support is off on the phone") else "Live · view only"
        "declined" -> "The person declined"; "stopped" -> "Sharing stopped on the phone"; "offline" -> "The phone is not connected right now"
        "denied" -> "Not allowed for your account"; "failed" -> "Can't connect"; else -> "Connecting…" }, Icons.Outlined.ScreenShare, Color(0xFF0A84FF) to Color(0xFF5E5CE6), onBack = { nav.back() }) {
        Column(Modifier.fillMaxSize().padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Box(Modifier.weight(1f).fillMaxWidth().background(Color.Black, androidx.compose.foundation.shape.RoundedCornerShape(18.dp)), Alignment.Center) {
                frame?.let { bmp ->
                    Image(bmp.asImageBitmap(), "Phone screen", Modifier.fillMaxSize().onSizeChanged { box = it }.pointerInput(bmp.width, bmp.height, control) {
                        detectTapGestures(onTap = { o ->
                            if (!control) return@detectTapGestures
                            // the picture is letter-boxed (Fit): map the tap back to 0..1 of the phone screen
                            val s = minOf(box.width / bmp.width.toFloat(), box.height / bmp.height.toFloat())
                            val w = bmp.width * s; val h = bmp.height * s; val ox = (box.width - w) / 2; val oy = (box.height - h) / 2
                            val x = (o.x - ox) / w; val y = (o.y - oy) / h
                            if (x in 0f..1f && y in 0f..1f) send(JSONObject().put("op", "tap").put("x", x.toDouble()).put("y", y.toDouble()))
                        }, onLongPress = { o ->
                            if (!control) return@detectTapGestures
                            val s = minOf(box.width / bmp.width.toFloat(), box.height / bmp.height.toFloat())
                            val w = bmp.width * s; val h = bmp.height * s
                            send(JSONObject().put("op", "tap").put("long", true).put("x", ((o.x - (box.width - w) / 2) / w).toDouble()).put("y", ((o.y - (box.height - h) / 2) / h).toDouble()))
                        })
                    }, contentScale = ContentScale.Fit)
                } ?: Text(if (state == "asking") "The phone is showing a prompt. Ask them to tap Start now." else "No picture yet", style = G.text(14, color = Color.White))
            }
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                if (control) {
                    GButton("Back", small = true, icon = Icons.Outlined.ArrowBack) { send(JSONObject().put("op", "key").put("key", "back")) }
                    GButton("Home", small = true, icon = Icons.Outlined.Home) { send(JSONObject().put("op", "key").put("key", "home")) }
                    GButton("Recents", small = true, icon = Icons.Outlined.ViewAgenda) { send(JSONObject().put("op", "key").put("key", "recents")) }
                }
                if (state in setOf("declined", "stopped", "offline", "closed")) GButton("Ask again", small = true, primary = true) { send(JSONObject().put("op", "retry")) }
                GButton("Sharper", small = true) { send(JSONObject().put("op", "quality").put("max", 1080).put("fps", 4)) }
                GButton("Faster", small = true) { send(JSONObject().put("op", "quality").put("max", 540).put("fps", 8)) }
            }
            if (control) Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                GField("Type on the phone", typed, { typed = it.take(200) }, modifier = Modifier.weight(1f))
                GButton("Send", small = true) { if (typed.isNotEmpty()) { send(JSONObject().put("op", "text").put("text", typed)); typed = "" } }
            }
            Text("The phone shows a notification with Stop the whole time. Every session is logged.", style = G.text(12, color = p.muted))
        }
    }
}

// ---------------------------------------------------------------- batch 63: map, routes, geofences, alerts (our own location engine)
@Composable
fun NexusMapScreen(path: String, nav: NativeNav) {
    val ctx = LocalContext.current; val scope = rememberCoroutineScope(); val p = G.p
    var tab by remember { mutableStateOf(q(path, "tab").ifBlank { if (q(path, "device").isNotBlank()) "history" else "live" }) }
    GPage("Map, routes & geofences", "Company phones with location sharing on", Icons.Outlined.Map, Color(0xFF30D158) to Color(0xFF0A84FF), onBack = { nav.back() }) {
        Column(Modifier.padding(horizontal = 14.dp, vertical = 6.dp)) { GSegmented(listOf("live" to "Live", "history" to "History & routes", "fences" to "Geofences", "alerts" to "Alerts"), tab) { tab = it } }
        when (tab) {
            "history" -> PlaybackPane("nexus", initial = q(path, "device")) {}
            "live" -> {
                val m = rememberLoad(every = 30_000) { Net.getObj("/app/api/launcher/geo/locations").optJSONArray("rows")?.objs().orEmpty() }
                when {
                    m.error != null && m.value == null -> GError(m.error!!) { m.reload() }
                    m.value == null -> GSkeleton(3)
                    else -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        val rows = m.value!!; val located = rows.filter { !it.isNull("lat") }
                        item { GTileMap(located.map { MapPin(it.optDouble("lat"), it.optDouble("lon"), it.optString("name"), when (it.optString("state")) { "live" -> p.ok; "today" -> p.warn; else -> p.muted }) }, height = 360.dp) { i ->
                            located.getOrNull(i)?.let { nav.open("/manage/launcher-map?tab=history&device=" + enc(it.optString("number"))) } } }
                        rows.forEach { r -> item(key = r.optString("number")) {
                            GRow(r.optString("name"), listOfNotNull(when (r.optString("state")) { "live" -> "live"; "today" -> "seen today"; "stale" -> "old position"; "nogps" -> "no position yet"; else -> "sharing off" },
                                r.opt("fix")?.takeIf { it != JSONObject.NULL }?.let { agoAny((it as Number).toLong() / 1000) }, r.opt("battery")?.takeIf { it != JSONObject.NULL }?.let { "$it%" },
                                if (r.optBoolean("online")) "connected" else null).joinToString(" · "),
                                onClick = { nav.open("/manage/launcher-map?tab=history&device=" + enc(r.optString("number"))) })
                        } }
                    }
                }
            }
            "fences" -> {
                val withLocation = com.nexusgrid.workspace.ui.kit.rememberLocationAsk()
                val f = rememberLoad(every = 60_000) { Net.getObj("/app/api/launcher/geo/fences").optJSONArray("items")?.objs().orEmpty() }
                var name by remember { mutableStateOf("") }; var radius by remember { mutableStateOf("200") }; var busy by remember { mutableStateOf(false) }
                var del by remember { mutableStateOf<JSONObject?>(null) }
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    val items = f.value.orEmpty()
                    if (items.isNotEmpty()) item { GTileMap(items.map { MapPin(it.optDouble("lat"), it.optDouble("lon"), it.optString("name"), p.accent) }, height = 280.dp) }
                    item { GSection("New geofence here") {
                        GFaint("Stand at the place (office, site gate, warehouse) and add it: you get an alert when a phone arrives or leaves.")
                        GField("Name", name, { name = it.take(120) })
                        GChoice("Radius", listOf("100" to "100 m", "200" to "200 m", "500" to "500 m", "1000" to "1 km", "5000" to "5 km"), radius) { radius = it }
                        GButton(if (busy) "Finding your position…" else "Add at my current position", primary = true, icon = Icons.Outlined.AddLocationAlt) {
                            if (name.isBlank() || busy) return@GButton
                            withLocation { busy = true
                            scope.launch {
                                val loc = runCatching { DeviceLocation.current(ctx) }.getOrNull()
                                if (loc == null) GToast.show("No position: turn on location for KILO-Workspace") else runCatching {
                                    Net.post("/app/api/launcher/geo/fences", JSONObject().put("name", name.trim()).put("lat", loc.optDouble("lat")).put("lon", loc.optDouble("lon")).put("radius_m", radius.toInt()))
                                }.onSuccess { GToast.show("Geofence added — you will get alerts"); name = ""; f.reload() }.onFailure { GToast.show(it.message ?: "Failed") }
                                busy = false
                            } }
                        }
                    } }
                    items.forEach { x -> item(key = x.optInt("id")) {
                        val inside = x.optJSONArray("inside")?.objs().orEmpty()
                        GRow(x.optString("name"), "${x.optInt("radius_m")} m · alerts to ${x.optJSONArray("notify")?.length() ?: 0} · inside now: ${if (inside.isEmpty()) "nobody" else inside.joinToString { it.optString("name") }}",
                            trailing = { GButton("Delete", small = true) { del = x } })
                    } }
                    item { Spacer(Modifier.height(60.dp)) }
                }
                del?.let { x -> GConfirm("Delete ${x.optString("name")}?", "Alerts for this place stop. Past alerts stay in the list.", "Delete", danger = true, onDismiss = { del = null }) {
                    del = null; scope.launch { runCatching { Net.delete("/app/api/launcher/geo/fences/${x.optInt("id")}") }.onSuccess { GToast.show("Deleted"); f.reload() }.onFailure { GToast.show(it.message ?: "Failed") } } } }
            }
            else -> {
                val e = rememberLoad(every = 60_000) { Net.getObj("/app/api/launcher/geo/events?hours=168").optJSONArray("items")?.objs().orEmpty() }
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    val items = e.value.orEmpty()
                    if (e.value != null && items.isEmpty()) item { GEmpty("No arrivals or departures in the last 7 days.") }
                    items.forEach { x -> item(key = x.optInt("id")) {
                        GRow("${x.optString("device")} ${if (x.optString("kind") == "enter") "arrived at" else "left"} ${x.optString("fence")}", agoAny(x.optLong("t")),
                            onClick = { nav.open("/manage/launcher-map?tab=history&device=" + enc(x.optString("device_id"))) })
                    } }
                }
            }
        }
    }
}

// ---------------------------------------------------------------- batch 63: enrolment QR (factory reset → 6 taps → scan)
@Composable
fun EnrolQrScreen(nav: NativeNav) {
    val scope = rememberCoroutineScope()
    val d = rememberLoad { Net.getObj("/app/api/launcher/enrol-codes") }
    var name by remember { mutableStateOf("") }; var ssid by remember { mutableStateOf("") }; var pass by remember { mutableStateOf("") }
    var kiosk by remember { mutableStateOf(false) }; var track by remember { mutableStateOf(true) }; var bar by remember { mutableStateOf(true) }; var rc by remember { mutableStateOf(false) }
    var show by remember { mutableStateOf<JSONObject?>(null) }; var del by remember { mutableStateOf<JSONObject?>(null) }
    GPage("Enrolment QR", "One scan sets up a company phone — no typing, no Google account", Icons.Outlined.QrCode2, Color(0xFF34C759) to Color(0xFF0A84FF), onBack = { if (show != null) show = null else nav.back() }) {
        show?.let { c ->
            Column(Modifier.fillMaxSize().padding(16.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(c.optString("name"), style = G.text(18, FontWeight.SemiBold, G.p.text))
                AsyncImage("${Net.BASE}/app/api/launcher/enrol-codes/${c.optInt("id")}/qr", "Enrolment QR", Modifier.fillMaxWidth().aspectRatio(1f).background(Color.White, androidx.compose.foundation.shape.RoundedCornerShape(16.dp)).padding(8.dp))
                GFaint("1. Factory reset the phone.  2. On the first welcome screen, tap 6 times in the same spot.  3. Connect to Wi-Fi if asked, then scan this QR.  Everything else is automatic.")
            }
            return@GPage
        }
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            item { GSection("New QR") {
                GField("Name (site or batch, e.g. field drivers)", name, { name = it.take(120) })
                GField("Wi-Fi name (optional)", ssid, { ssid = it.take(64) }); if (ssid.isNotBlank()) GField("Wi-Fi password", pass, { pass = it.take(64) })
                GSwitch("Kiosk mode", kiosk) { kiosk = it }; GSwitch("Location sharing (history, routes, geofences)", track) { track = it }
                GSwitch("Hide Android's status bar, notification panel and quick settings", bar) { bar = it }
                GSwitch("Allow IT to tap and type during a screen share", rc) { rc = it }
                GButton("Create QR", primary = true, icon = Icons.Outlined.QrCode) {
                    if (name.isBlank()) return@GButton
                    scope.launch {
                        runCatching { Net.post("/app/api/launcher/enrol-codes", JSONObject().put("name", name.trim()).put("wifi_ssid", ssid.trim()).put("wifi_password", pass)
                            .put("profile", JSONObject().put("kiosk_mode", kiosk).put("track_location", track).put("hide_status_bar", bar).put("remote_control", rc))) }
                            .onSuccess { show = it; name = ""; ssid = ""; pass = ""; d.reload() }.onFailure { GToast.show(it.message ?: "Failed") }
                    }
                }
            } }
            d.value?.optJSONArray("items")?.objs().orEmpty().forEach { c -> item(key = c.optInt("id")) {
                GRow(c.optString("name"), "used ${c.optInt("uses")}${if (c.optInt("max_uses") > 0) " of ${c.optInt("max_uses")}" else ""} times" + (if (c.optBoolean("expired")) " · expired" else "") +
                    (c.optString("wifi_ssid").takeIf { it.isNotBlank() }?.let { " · Wi-Fi $it" } ?: ""), onClick = { show = c }, trailing = { GButton("Delete", small = true) { del = c } })
            } }
            item { Spacer(Modifier.height(60.dp)) }
        }
    }
    del?.let { c -> GConfirm("Delete ${c.optString("name")}?", "Phones already enrolled stay managed. The QR stops working.", "Delete", danger = true, onDismiss = { del = null }) {
        del = null; scope.launch { runCatching { Net.delete("/app/api/launcher/enrol-codes/${c.optInt("id")}") }.onSuccess { GToast.show("Deleted"); d.reload() }.onFailure { GToast.show(it.message ?: "Failed") } } } }
}
