package com.nexusgrid.workspace.ui.screens

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.*

/*
 * Batch 61: Travel & flights natively (web pages/Travel.tsx, API backend/app/travel.py). Trips (mine / upcoming / all for the desk), new request,
 * trip details with the desk's approve / book (legs, PNR, cost, booked via) / complete / cancel, flight search deep links (opened in the browser),
 * flight status, travel agents, and a live map: the dashboard's own map tiles (/tiles/…, same as the web) drawn on a Canvas in Web-Mercator with
 * pan / pinch, aircraft near the home airport (/nearby) and booked flights in the air (/live). No prices are scraped or stored.
 */
private val STATUS_TONE = mapOf("requested" to Tone.Info, "approved" to Tone.Info, "booked" to Tone.Ok, "completed" to Tone.Neutral,
    "cancelled" to Tone.Warn, "rejected" to Tone.Crit)

@Composable
fun TravelScreen(nav: NativeNav) {
    var tab by remember { mutableStateOf("trips") }
    val meta = rememberLoad { Net.getObj("/app/api/travel/meta") }
    val m = meta.value
    GPage("Travel & flights", "Trip requests, bookings and live flights", Icons.Outlined.Flight, Color(0xFF0EA5E9) to Color(0xFF6366F1), onBack = nav::back) {
        when {
            m == null && meta.error != null -> GError(meta.error, meta.reload)
            m == null -> GSkeleton(4)
            else -> {
                GSectionTabs(listOf(GTab("trips", "My trips", Icons.Outlined.Flight), GTab("search", "Search flights", Icons.Outlined.Search),
                    GTab("status", "Flight status", Icons.Outlined.FlightTakeoff), GTab("map", "Live map", Icons.Outlined.Map), GTab("agents", "Agents", Icons.Outlined.SupportAgent)),
                    tab, Modifier.padding(bottom = 6.dp)) { tab = it }
                when (tab) {
                    "trips" -> Trips(m)
                    "search" -> Search(m)
                    "status" -> FlightStatus()
                    "map" -> LiveMap(m)
                    else -> Agents(m, meta.reload)
                }
            }
        }
    }
}

private fun airports(m: JSONObject) = m.optJSONArray("airports")?.objs().orEmpty().map { it.optString("code") to "${it.optString("code")} · ${it.optString("city")}" }

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Trips(m: JSONObject) {
    val desk = m.optBoolean("desk")
    var scope by remember { mutableStateOf(if (desk) "upcoming" else "mine") }
    val d = rememberLoad(scope, every = 60_000) { Net.getObj("/app/api/travel/trips?scope=$scope") }
    var open by remember { mutableStateOf<JSONObject?>(null) }
    var create by remember { mutableStateOf(false) }
    BoxWithConstraints(Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
        val seg = @Composable {
            GSegmented(listOfNotNull("mine" to "Mine", "upcoming" to "Upcoming", if (desk) "all" to "All" else null), scope) { scope = it }
        }
        val btn = @Composable {
            GButton("New trip", small = true, primary = true, icon = Icons.Outlined.Add) { create = true }
        }
        if (maxWidth < 380.dp) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                seg()
                btn()
                Spacer(Modifier.height(0.dp))
            }
        } else {
            Column {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.weight(1f)) { seg() }
                    Spacer(Modifier.width(8.dp))
                    btn()
                }
                Spacer(Modifier.height(8.dp))
            }
        }
    }
    val v = d.value
    when {
        v == null && d.error != null -> GError(d.error, d.reload)
        v == null -> GSkeleton(3)
        else -> {
            val items = v.optJSONArray("items")?.objs().orEmpty()
            LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                v.optJSONObject("counts")?.let { c ->
                    item {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            listOf("requested" to "To approve", "approved" to "To book", "booked" to "Booked").forEach { (k, l) ->
                                GTile(l, c.optInt(k).toString(), modifier = Modifier.weight(1f), tone = STATUS_TONE[k] ?: Tone.Neutral)
                            }
                        }
                    }
                }
                if (items.isEmpty()) item { GEmpty("Request a trip when you need flights, or check flight options first.", Icons.Outlined.Flight, title = "No trips yet") }
                items(items, key = { it.optInt("id") }) { t ->
                    GCard(onClick = { open = t }) {
                        GRow("${t.optString("origin")} → ${t.optString("dest")}  ·  ${t.optString("ref")}",
                            listOf(t.optString("name"), dshort(t.optString("depart")) + (t.optString("ret").takeIf { it.isNotBlank() && it != "null" }?.let { " – " + dshort(it) } ?: ""),
                                t.optString("purpose")).filter { it.isNotBlank() }.joinToString("  ·  "),
                            trailing = { GBadge(t.optString("status").replaceFirstChar { it.uppercase() }, STATUS_TONE[t.optString("status")] ?: Tone.Neutral) })
                    }
                }
            }
        }
    }
    open?.let { t -> TripDialog(t, m, onClose = { open = null }, onChanged = { open = null; d.reload() }) }
    if (create) NewTrip(m, onClose = { create = false }, onDone = { create = false; d.reload() })
}

@Composable
private fun NewTrip(m: JSONObject, onClose: () -> Unit, onDone: () -> Unit) {
    val ap = airports(m)
    var origin by remember { mutableStateOf(ap.firstOrNull()?.first ?: "") }
    var dest by remember { mutableStateOf(ap.getOrNull(1)?.first ?: "") }
    var depart by remember { mutableStateOf("") }; var ret by remember { mutableStateOf("") }
    var travellers by remember { mutableStateOf("1") }; var cabin by remember { mutableStateOf("economy") }
    var purpose by remember { mutableStateOf("") }; var notes by remember { mutableStateOf("") }
    var who by remember { mutableStateOf<List<Hit>>(emptyList()) }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    GDialog("New trip request", onClose, footer = {
        GButton("Cancel", small = true) { onClose() }
        GButton(if (busy) "Sending…" else "Send request", small = true, primary = true) {
            if (busy) return@GButton
            if (depart.isBlank()) { GToast.show("Pick the departure date"); return@GButton }
            busy = true
            scope.launch {
                try {
                    val b = JSONObject().put("origin", origin).put("dest", dest).put("depart", depart).put("travellers", travellers.toIntOrNull() ?: 1)
                        .put("cabin", cabin).put("purpose", purpose).put("notes", notes)
                    if (ret.isNotBlank()) b.put("ret", ret)
                    if (m.optBoolean("desk") && who.isNotEmpty()) b.put("username", who.first().key)
                    Net.post("/app/api/travel/trips", b); GToast.show("Trip requested"); onDone()
                } catch (e: Exception) { GToast.show(e.message ?: "Could not send") } finally { busy = false }
            }
        }
    }) {
        if (m.optBoolean("desk")) GPersonPicker("For (leave empty for yourself)", who, { who = it }, single = true)
        GChoice("From", ap, origin) { origin = it }
        GChoice("To", ap, dest) { dest = it }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            GDateButton("Depart", depart, { depart = it }, modifier = Modifier.weight(1f))
            GDateButton("Return", ret, { ret = it }, allowClear = true, modifier = Modifier.weight(1f))
        }
        GField("Travellers", travellers, { travellers = it.filter(Char::isDigit).take(2) })
        GChoice("Cabin", listOf("economy" to "Economy", "premium" to "Premium economy", "business" to "Business", "first" to "First"), cabin) { cabin = it }
        GField("Purpose", purpose, { purpose = it.take(300) })
        GField("Notes for the travel desk", notes, { notes = it.take(2000) }, lines = 3)
    }
}

@Composable
private fun TripDialog(t: JSONObject, m: JSONObject, onClose: () -> Unit, onChanged: () -> Unit) {
    val scope = rememberCoroutineScope()
    val desk = t.optBoolean("can_edit")
    var book by remember { mutableStateOf(false) }
    var ask by remember { mutableStateOf<String?>(null) }
    var note by remember { mutableStateOf("") }
    fun status(s: String) = scope.launch {
        try { Net.post("/app/api/travel/trips/${t.optInt("id")}/status", JSONObject().put("status", s).put("note", note)); GToast.show("Trip $s"); onChanged() }
        catch (e: Exception) { GToast.show(e.message ?: "Failed") }
    }
    GDialog("${t.optString("ref")} · ${t.optString("origin")} → ${t.optString("dest")}", onClose, footer = {
        if (t.optBoolean("can_cancel")) GButton("Cancel trip", small = true) { ask = "cancelled" }
        if (desk) GButton("Book / edit", small = true, primary = true) { book = true }
    }) {
        GRow(t.optString("name"), listOf(t.optString("division"), t.optString("purpose")).filter { it.isNotBlank() }.joinToString(" · "),
            trailing = { GBadge(t.optString("status").replaceFirstChar { it.uppercase() }, STATUS_TONE[t.optString("status")] ?: Tone.Neutral) })
        GRow("Dates", dshort(t.optString("depart")) + (t.optString("ret").takeIf { it.isNotBlank() && it != "null" }?.let { " – " + dshort(it) } ?: " (one way)"))
        GRow("Travellers · cabin", "${t.optInt("travellers")} · ${t.optString("cabin")}")
        t.optString("pnr").takeIf { it.isNotBlank() }?.let { GRow("PNR", it) }
        if (!t.isNull("cost")) GRow("Cost", "${t.optDouble("cost")} ${t.optString("currency")}")
        t.optString("booked_via").takeIf { it.isNotBlank() }?.let { GRow("Booked via", it) }
        t.optString("notes").takeIf { it.isNotBlank() }?.let { GFaint(it) }
        t.optJSONArray("legs")?.objs().orEmpty().forEach { lg ->
            GRow("✈ ${lg.optString("flight")}  ${lg.optString("from")} → ${lg.optString("to")}", "${dshort(lg.optString("date"))}  ${lg.optString("dep")}–${lg.optString("arr")}")
        }
        if (desk && t.optString("status") !in setOf("completed", "cancelled")) {
            GField("Note to the traveller (optional)", note, { note = it.take(500) })
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                if (t.optString("status") == "requested") { GButton("Approve", small = true) { status("approved") }; GButton("Reject", small = true) { ask = "rejected" } }
                if (t.optString("status") == "booked") GButton("Mark completed", small = true) { status("completed") }
            }
        }
        val hist = t.optJSONArray("history")?.objs().orEmpty()
        if (hist.isNotEmpty()) {
            Text("History", style = G.text(14, FontWeight.SemiBold, G.p.text))
            hist.reversed().forEach { h -> GFaint("${ago(h.optString("at"))} · ${h.optString("by")} · ${h.optString("action")}" + h.optString("note").let { if (it.isBlank()) "" else " — $it" }) }
        }
    }
    ask?.let { s -> GConfirm(if (s == "cancelled") "Cancel this trip?" else "Reject this request?", "The traveller is notified.", if (s == "cancelled") "Cancel trip" else "Reject",
        danger = true, onDismiss = { ask = null }) { ask = null; status(s) } }
    if (book) BookDialog(t, m, onClose = { book = false }, onDone = { book = false; onChanged() })
}

@Composable
private fun BookDialog(t: JSONObject, m: JSONObject, onClose: () -> Unit, onDone: () -> Unit) {
    val scope = rememberCoroutineScope()
    var pnr by remember { mutableStateOf(t.optString("pnr")) }
    var cost by remember { mutableStateOf(if (t.isNull("cost")) "" else t.optDouble("cost").toString()) }
    var cur by remember { mutableStateOf(t.optString("currency").ifBlank { "AED" }) }
    var via by remember { mutableStateOf(t.optString("booked_via")) }
    var notes by remember { mutableStateOf(t.optString("notes")) }
    val legs = remember { mutableStateListOf<JSONObject>().apply { addAll(t.optJSONArray("legs")?.objs().orEmpty().map { JSONObject(it.toString()) }) } }
    var busy by remember { mutableStateOf(false) }
    GDialog("Book ${t.optString("ref")}", onClose, footer = {
        GButton("Close", small = true) { onClose() }
        GButton(if (busy) "Saving…" else "Save as booked", small = true, primary = true) {
            if (busy) return@GButton; busy = true
            scope.launch {
                try {
                    val b = JSONObject().put("pnr", pnr.trim()).put("currency", cur.trim()).put("booked_via", via.trim()).put("notes", notes)
                        .put("legs", JSONArray(legs.filter { it.optString("flight").isNotBlank() && it.optString("date").isNotBlank() }))
                    cost.toDoubleOrNull()?.let { b.put("cost", it) }
                    Net.put("/app/api/travel/trips/${t.optInt("id")}", b); GToast.show("Saved"); onDone()
                } catch (e: Exception) { GToast.show(e.message ?: "Could not save") } finally { busy = false }
            }
        }
    }) {
        GField("PNR / booking reference", pnr, { pnr = it.uppercase().take(16) })
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            GField("Cost", cost, { cost = it.filter { c -> c.isDigit() || c == '.' } }, modifier = Modifier.weight(1f))
            GField("Currency", cur, { cur = it.uppercase().take(8) }, modifier = Modifier.weight(1f))
        }
        val agents = m.optJSONArray("agents")?.objs().orEmpty().map { it.optString("name") }
        GField("Booked via" + if (agents.isNotEmpty()) " (e.g. ${agents.take(2).joinToString()})" else "", via, { via = it.take(128) })
        GField("Notes", notes, { notes = it.take(2000) }, lines = 2)
        Text("Flights", style = G.text(14, FontWeight.SemiBold, G.p.text))
        legs.forEachIndexed { i, lg ->
            GCard {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    GField("Flight", lg.optString("flight"), { legs[i] = JSONObject(lg.toString()).put("flight", it.uppercase().take(10)) }, modifier = Modifier.weight(1f))
                    GDateButton("Date", lg.optString("date"), { legs[i] = JSONObject(lg.toString()).put("date", it) }, modifier = Modifier.weight(1f))
                }
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    GField("From", lg.optString("from"), { legs[i] = JSONObject(lg.toString()).put("from", it.uppercase().take(3)) }, modifier = Modifier.weight(1f))
                    GField("To", lg.optString("to"), { legs[i] = JSONObject(lg.toString()).put("to", it.uppercase().take(3)) }, modifier = Modifier.weight(1f))
                }
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    GField("Dep", lg.optString("dep"), { legs[i] = JSONObject(lg.toString()).put("dep", it.take(5)) }, modifier = Modifier.weight(1f))
                    GField("Arr", lg.optString("arr"), { legs[i] = JSONObject(lg.toString()).put("arr", it.take(5)) }, modifier = Modifier.weight(1f))
                }
                GButton("Remove", small = true) { legs.removeAt(i) }
            }
        }
        if (legs.size < 12) GButton("Add flight", small = true, icon = Icons.Outlined.Add) {
            legs.add(JSONObject().put("flight", "").put("date", t.optString("depart")).put("from", t.optString("origin")).put("to", t.optString("dest")).put("dep", "").put("arr", ""))
        }
    }
}

@Composable
private fun Search(m: JSONObject) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val ap = airports(m)
    var o by remember { mutableStateOf(ap.firstOrNull()?.first ?: "") }; var d by remember { mutableStateOf(ap.getOrNull(1)?.first ?: "") }
    var dep by remember { mutableStateOf("") }; var ret by remember { mutableStateOf("") }; var adults by remember { mutableStateOf("1") }
    var res by remember { mutableStateOf<JSONObject?>(null) }
    fun openUrl(u: String) = runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(u)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
        .onFailure { GToast.show("No app on this phone can open that link") }
    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            GCard {
                GChoice("From", ap, o) { o = it }; GChoice("To", ap, d) { d = it }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    GDateButton("Depart", dep, { dep = it }, modifier = Modifier.weight(1f))
                    GDateButton("Return", ret, { ret = it }, allowClear = true, modifier = Modifier.weight(1f))
                }
                GField("Adults", adults, { adults = it.filter(Char::isDigit).take(1) })
                GButton("Show booking sites", primary = true, icon = Icons.Outlined.Search) {
                    if (dep.isBlank()) { GToast.show("Pick the departure date"); return@GButton }
                    scope.launch {
                        res = runCatching { Net.getObj("/app/api/travel/search?origin=$o&dest=$d&depart=$dep&adults=${adults.toIntOrNull() ?: 1}" + if (ret.isNotBlank()) "&ret=$ret" else "") }
                            .onFailure { GToast.show(it.message ?: "Search failed") }.getOrNull()
                    }
                }
                GFaint("Opens each site with the trip filled in. Prices are not copied into the dashboard.")
            }
        }
        res?.let { r ->
            val links = r.optJSONArray("links")?.objs().orEmpty()
            item { GSection("Compare") { links.filter { it.optString("kind") == "compare" }.forEach { l -> GRow(l.optString("name"), onClick = { openUrl(l.optString("url")) }) } } }
            item { GSection("Airlines") { links.filter { it.optString("kind") == "airline" }.forEach { l -> GRow(l.optString("name"), l.optString("code"), onClick = { openUrl(l.optString("url")) }) } } }
        }
    }
}

@Composable
private fun FlightStatus() {
    val scope = rememberCoroutineScope()
    var q by remember { mutableStateOf("") }
    var r by remember { mutableStateOf<JSONObject?>(null) }
    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        GCard {
            GField("Flight number", q, { q = it.uppercase().take(10) }, placeholder = "EK787")
            GButton("Check", primary = true, icon = Icons.Outlined.Radar) {
                scope.launch { r = runCatching { Net.getObj("/app/api/travel/flight/" + Uri.encode(q.replace(" ", ""))) }.onFailure { GToast.show(it.message ?: "Not found") }.getOrNull() }
            }
        }
        r?.let { f ->
            GCard {
                GRow(f.optString("flight") + " · " + f.optString("airline"), f.optString("callsign"),
                    trailing = { GBadge(f.optString("state"), if (f.optString("state") == "airborne") Tone.Ok else Tone.Neutral) })
                f.optJSONObject("position")?.let { p ->
                    GRow("Altitude", "${p.optInt("alt_ft")} ft"); GRow("Speed", "${p.optInt("speed_kt")} kt · heading ${p.optInt("track")}°")
                    GRow("Position", "%.3f, %.3f".format(p.optDouble("lat"), p.optDouble("lon")))
                }
                GFaint("Live data: adsb.lol (ODbL)")
            }
        }
    }
}

@Composable
private fun Agents(m: JSONObject, reload: () -> Unit) {
    val ctx = LocalContext.current
    val list = m.optJSONArray("agents")?.objs().orEmpty()
    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (list.isEmpty()) item { GEmpty("No travel agents listed yet. The travel desk adds them on the web page.") }
        items(list) { a ->
            GCard {
                GRow(a.optString("name"), listOf(a.optString("phone"), a.optString("email")).filter { it.isNotBlank() }.joinToString(" · "))
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    a.optString("url").takeIf { it.startsWith("https://") }?.let { u -> GButton("Website", small = true) { runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(u)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } } }
                    a.optString("phone").takeIf { it.isNotBlank() }?.let { ph -> GButton("Call", small = true) { runCatching { ctx.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + ph.filter { it.isDigit() || it == '+' })).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } } }
                    a.optString("email").takeIf { it.isNotBlank() }?.let { em -> GButton("E-mail", small = true) { runCatching { ctx.startActivity(Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:$em")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } } }
                }
            }
        }
    }
}

// ---------------------------------------------------------------- live map (Web-Mercator, the dashboard's /tiles proxy, GPU-drawn Canvas)
private const val TILE = 256.0
private fun lonToX(lon: Double, z: Double) = (lon + 180.0) / 360.0 * TILE * 2.0.pow(z)
private fun latToY(lat: Double, z: Double): Double { val s = sin(Math.toRadians(lat.coerceIn(-85.0, 85.0))); return (0.5 - ln((1 + s) / (1 - s)) / (4 * PI)) * TILE * 2.0.pow(z) }
private fun xToLon(x: Double, z: Double) = x / (TILE * 2.0.pow(z)) * 360.0 - 180.0
private fun yToLat(y: Double, z: Double): Double { val n = PI - 2.0 * PI * y / (TILE * 2.0.pow(z)); return Math.toDegrees(atan(sinh(n))) }

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun LiveMap(m: JSONObject) {
    val home = m.optJSONObject("home") ?: JSONObject().put("lat", 25.25).put("lon", 55.36)
    var cLat by remember { mutableDoubleStateOf(home.optDouble("lat")) }; var cLon by remember { mutableDoubleStateOf(home.optDouble("lon")) }
    var zoom by remember { mutableDoubleStateOf(7.0) }
    var size by remember { mutableStateOf(IntSize.Zero) }
    var pick by remember { mutableStateOf<JSONObject?>(null) }
    val near = rememberLoad("$cLat,$cLon".hashCode() / 1000, every = 20_000) {
        val la = String.format(java.util.Locale.US, "%.2f", cLat)
        val lo = String.format(java.util.Locale.US, "%.2f", cLon)
        Net.getObj("/app/api/travel/nearby?lat=$la&lon=$lo&radius=150")
    }
    val live = rememberLoad(every = 60_000) { Net.getObj("/app/api/travel/live") }
    val booked = live.value?.optJSONArray("items")?.objs().orEmpty().mapNotNull { it.optJSONObject("position")?.put("_trip", it.optString("trip") + " · " + it.optString("traveller")) }
    val planes = near.value?.optJSONArray("items")?.objs().orEmpty().filter { !it.isNull("lat") } + booked
    val dark = G.p.dark
    val z = zoom.roundToInt().coerceIn(2, 12)
    val scale = 2.0.pow(zoom - z)
    val dens = LocalDensity.current.density
    Column(Modifier.padding(16.dp)) {
        Box(Modifier.fillMaxWidth().height(460.dp).clip(RoundedCornerShape(18.dp)).background(if (dark) Color(0xFF0B1220) else Color(0xFFE5E7EB))
            .onSizeChanged { size = it }
            .pointerInput(Unit) {
                detectTransformGestures { _, pan, zm, _ ->
                    val zz = zoom
                    val cx = lonToX(cLon, zz) - pan.x; val cy = latToY(cLat, zz) - pan.y
                    cLon = xToLon(cx, zz).coerceIn(-180.0, 180.0); cLat = yToLat(cy, zz).coerceIn(-80.0, 80.0)
                    zoom = (zoom + log2(zm.toDouble())).coerceIn(2.0, 12.0)
                }
            }
            .pointerInput(planes) {
                detectTapGestures { o ->
                    val cx = lonToX(cLon, zoom) - size.width / 2.0; val cy = latToY(cLat, zoom) - size.height / 2.0
                    pick = planes.minByOrNull { p -> hypot(lonToX(p.optDouble("lon"), zoom) - cx - o.x, latToY(p.optDouble("lat"), zoom) - cy - o.y) }
                        ?.takeIf { p -> hypot(lonToX(p.optDouble("lon"), zoom) - cx - o.x, latToY(p.optDouble("lat"), zoom) - cy - o.y) < 28 * dens }
                }
            }) {
            if (size.width > 0) {
                // tiles at integer zoom z, scaled to the fractional zoom
                val cxz = lonToX(cLon, z.toDouble()); val cyz = latToY(cLat, z.toDouble())
                val tw = TILE * scale
                val x0 = floor((cxz - size.width / 2.0 / scale) / TILE).toInt(); val x1 = floor((cxz + size.width / 2.0 / scale) / TILE).toInt()
                val y0 = floor((cyz - size.height / 2.0 / scale) / TILE).toInt(); val y1 = floor((cyz + size.height / 2.0 / scale) / TILE).toInt()
                val n = 1 shl z
                val sizeDp = with(LocalDensity.current) { tw.toFloat().toDp() }
                for (tx in x0..x1) for (ty in y0..y1) {
                    if (ty < 0 || ty >= n) continue
                    val wx = ((tx % n) + n) % n
                    val px = (size.width / 2.0 + (tx * TILE - cxz) * scale).roundToInt(); val py = (size.height / 2.0 + (ty * TILE - cyz) * scale).roundToInt()
                    val layers = if (dark) listOf("dark", "darklabels") else listOf("streets")
                    layers.forEach { l ->
                        AsyncImage("${Net.BASE}/tiles/$l/$z/$wx/$ty", null, Modifier.offset { IntOffset(px, py) }.size(sizeDp))
                    }
                }
                Canvas(Modifier.fillMaxSize()) {
                    val cx = lonToX(cLon, zoom) - size.width / 2.0; val cy = latToY(cLat, zoom) - size.height / 2.0
                    planes.forEach { p ->
                        val x = (lonToX(p.optDouble("lon"), zoom) - cx).toFloat(); val y = (latToY(p.optDouble("lat"), zoom) - cy).toFloat()
                        if (x < -20 || y < -20 || x > size.width + 20 || y > size.height + 20) return@forEach
                        val mine = p.has("_trip")
                        val col = if (mine) Color(0xFFF59E0B) else if (p.optBoolean("on_ground")) Color(0xFF94A3B8) else Color(0xFF38BDF8)
                        val s = (if (mine) 11f else 7f) * density
                        rotate(p.optDouble("track", 0.0).toFloat(), Offset(x, y)) {
                            val path = Path().apply {
                                moveTo(x, y - s); lineTo(x + s * .25f, y - s * .2f); lineTo(x + s, y + s * .15f); lineTo(x + s * .25f, y + s * .1f)
                                lineTo(x + s * .2f, y + s * .7f); lineTo(x + s * .45f, y + s); lineTo(x, y + s * .85f); lineTo(x - s * .45f, y + s)
                                lineTo(x - s * .2f, y + s * .7f); lineTo(x - s * .25f, y + s * .1f); lineTo(x - s, y + s * .15f); lineTo(x - s * .25f, y - s * .2f); close()
                            }
                            drawPath(path, col)
                        }
                    }
                }
            }
            Text("Map © OpenStreetMap contributors · flights adsb.lol (ODbL)", style = G.text(10, color = Color.White),
                modifier = Modifier.align(Alignment.BottomStart).background(Color(0x99000000)).padding(horizontal = 6.dp, vertical = 2.dp))
        }
        Spacer(Modifier.height(8.dp))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp), itemVerticalAlignment = Alignment.CenterVertically) {
            GButton("Home", small = true, icon = Icons.Outlined.Home) { cLat = home.optDouble("lat"); cLon = home.optDouble("lon"); zoom = 7.0 }
            GButton("+", small = true) { zoom = (zoom + 1).coerceAtMost(12.0) }; GButton("−", small = true) { zoom = (zoom - 1).coerceAtLeast(2.0) }
            GFaint("${planes.size} aircraft · ${booked.size} booked in the air")
        }
        pick?.let { p ->
            Spacer(Modifier.height(8.dp))
            GCard {
                GRow(p.optString("callsign").ifBlank { p.optString("hex") }, p.optString("_trip").ifBlank { listOf(p.optString("type"), p.optString("reg")).filter { it.isNotBlank() }.joinToString(" · ") },
                    trailing = { GBadge(if (p.optBoolean("on_ground")) "On ground" else "${p.optInt("alt_ft")} ft", Tone.Info) })
                GFaint("${p.optInt("speed_kt")} kt · heading ${p.optInt("track")}°")
            }
        }
    }
}
