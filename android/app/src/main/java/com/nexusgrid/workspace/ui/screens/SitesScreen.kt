package com.nexusgrid.workspace.ui.screens

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Business
import androidx.compose.material.icons.outlined.Factory
import androidx.compose.material.icons.outlined.Map
import androidx.compose.material.icons.outlined.Place
import androidx.compose.material.icons.outlined.TabletAndroid
import androidx.compose.material.icons.outlined.SupportAgent
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.util.Locale
import kotlin.math.roundToInt

// Native version of the dashboard's Sites & plants (frontend/src/pages/Sites.tsx). Backend: live.py
// GET /app/api/live/sites → {sites[{key,name,country,tz,lat,lon,hours,days,kind,weather{current,daily}}], can_edit}; PUT /app/api/live/sites {sites} (can_edit).
// Batch 48: the map (native GTileMap on the dashboard's /tiles proxy: sites + company tablets) and the tablets-nearby count per site
// (tablet positions from /api/console/android/locations — only when the person's consoles are unlocked, exactly like the web page).
private val WX = mapOf(0 to ("☀️" to "Clear"), 1 to ("🌤️" to "Mostly clear"), 2 to ("⛅" to "Partly cloudy"), 3 to ("☁️" to "Cloudy"), 45 to ("🌫️" to "Fog"), 48 to ("🌫️" to "Fog"),
    51 to ("🌦️" to "Drizzle"), 53 to ("🌦️" to "Drizzle"), 55 to ("🌦️" to "Drizzle"), 61 to ("🌧️" to "Rain"), 63 to ("🌧️" to "Rain"), 65 to ("🌧️" to "Heavy rain"),
    80 to ("🌦️" to "Showers"), 81 to ("🌧️" to "Showers"), 82 to ("⛈️" to "Violent showers"), 95 to ("⛈️" to "Thunderstorm"), 96 to ("⛈️" to "Thunderstorm, hail"), 99 to ("⛈️" to "Thunderstorm, hail"))
private fun wx(c: Int?) = WX[c] ?: ("🌡️" to "—")
private val DAYS = listOf("Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat")
private fun zone(tz: String) = runCatching { ZoneId.of(tz) }.getOrDefault(ZoneId.of("UTC"))
private fun dayIdx(d: DayOfWeek) = d.value % 7                                        // Sun = 0, like the web page
private fun mins(s: String) = s.split(":").let { (it.getOrNull(0)?.trim()?.toIntOrNull() ?: 0) * 60 + (it.getOrNull(1)?.trim()?.toIntOrNull() ?: 0) }

private fun openNow(s: JSONObject, now: ZonedDateTime): Boolean {
    val t = now.withZoneSameInstant(zone(s.optString("tz")))
    val d = s.optString("days").ifBlank { "Mon-Fri" }.split("-"); val i = dayIdx(t.dayOfWeek)
    val a = DAYS.indexOf(d[0].trim()); val b = DAYS.indexOf(d.getOrElse(1) { d[0] }.trim())
    val day = if (a <= b) i in a..b else i >= a || i <= b
    val h = s.optString("hours").ifBlank { "08:00-17:00" }.split("-"); val m = t.hour * 60 + t.minute
    return day && m >= mins(h[0]) && m < mins(h.getOrElse(1) { "17:00" })
}
private fun JSONObject?.num(k: String): Double? = this?.takeIf { it.has(k) && !it.isNull(k) }?.optDouble(k)?.takeIf { !it.isNaN() }
private fun JSONArray?.num(i: Int): Double? = this?.takeIf { i < it.length() && !it.isNull(i) }?.optDouble(i)?.takeIf { !it.isNaN() }

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun SitesScreen(nav: NativeNav) {
    val data = rememberLoad(every = 600_000) { Net.getObj("/app/api/live/sites") }   // weather every 10 min, like the web page
    val ctx = LocalContext.current
    var now by remember { mutableStateOf(ZonedDateTime.now()) }
    LaunchedEffect(Unit) { while (true) { delay(30_000); now = ZonedDateTime.now() } }
    var edit by remember { mutableStateOf<Pair<Int, JSONObject>?>(null) }
    val d = data.value
    val sites = d?.optJSONArray("sites")?.objs().orEmpty()
    val hm = DateTimeFormatter.ofPattern("HH:mm")
    val tabs = rememberLoad { runCatching { Net.getObj("/app/api/console/android/locations").optJSONArray("rows")?.objs().orEmpty() }.getOrDefault(emptyList()) }.value.orEmpty()
        .filter { it.optDouble("lat", 0.0) != 0.0 && it.optDouble("lon", 0.0) != 0.0 }
    fun km(a1: Double, o1: Double, a2: Double, o2: Double): Double { val r = 6371.0; val dA = Math.toRadians(a2 - a1); val dO = Math.toRadians(o2 - o1)
        val h = Math.sin(dA / 2).let { it * it } + Math.cos(Math.toRadians(a1)) * Math.cos(Math.toRadians(a2)) * Math.sin(dO / 2).let { it * it }; return 2 * r * Math.asin(Math.sqrt(h)) }
    fun near(s: JSONObject) = tabs.count { km(s.optDouble("lat"), s.optDouble("lon"), it.optDouble("lat"), it.optDouble("lon")) < 60 }
    var focus by remember { mutableStateOf<Pair<Double, Double>?>(null) }
    GPage("Sites & plants", "Head office and the factories — local time, working hours and weather", Icons.Outlined.Business, Color(0xFF30D158) to Color(0xFFFF9F0A), onBack = nav::back,
        actions = { if (d?.optBoolean("can_edit") == true) GButton("Add", small = true, icon = Icons.Outlined.Add) {
            edit = -1 to JSONObject().put("key", "site${System.currentTimeMillis()}").put("name", "").put("country", "").put("kind", "office").put("lat", 0.0).put("lon", 0.0).put("tz", java.util.TimeZone.getDefault().id).put("hours", "07:00-17:00").put("days", "Mon-Sat") } }) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(3)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    item {
                        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            sites.forEach { s ->
                                val t = now.withZoneSameInstant(zone(s.optString("tz"))); val o = openNow(s, now)
                                GCard(padding = PaddingValues(horizontal = 14.dp, vertical = 10.dp)) {
                                    Text(t.format(hm), style = G.text(20, FontWeight.Bold, G.p.text))
                                    Text(s.optString("name"), style = G.text(12, FontWeight.SemiBold, G.p.text))
                                    Text("${t.dayOfWeek.getDisplayName(TextStyle.SHORT, Locale.UK)} ${t.dayOfMonth} ${t.month.getDisplayName(TextStyle.SHORT, Locale.UK)} · ${if (o) "open" else "closed"}",
                                        style = G.text(11, color = if (o) toneColor(Tone.Ok) else G.p.muted))
                                }
                            }
                        }
                    }
                    if (sites.isEmpty()) item { GEmpty("No sites set up yet.") }
                    else item {
                        GTileMap(sites.map { MapPin(it.optDouble("lat"), it.optDouble("lon"), it.optString("name"), if (it.optString("kind") == "plant") G.p.warn else G.p.accent) } +
                            tabs.map { MapPin(it.optDouble("lat"), it.optDouble("lon"), it.optString("name").ifBlank { it.optString("number") }, G.p.info) }, height = 260.dp, focus = focus) { i ->
                            if (i < sites.size) GToast.show(sites[i].optString("name")) else tabs.getOrNull(i - sites.size)?.let { GToast.show("Tablet · " + it.optString("name").ifBlank { it.optString("number") }) } }
                        GFaint("Sites in orange (plants) and blue (offices)" + if (tabs.isNotEmpty()) " · ${tabs.size} company tablets" else "")
                    }
                    items(sites.size, key = { sites[it].optString("key") }) { idx -> val s = sites[idx]
                        val w = s.optJSONObject("weather"); val c = w?.optJSONObject("current"); val dl = w?.optJSONObject("daily")
                        val code = c.num("weather_code")?.toInt(); val (ic, txt) = wx(code); val o = openNow(s, now)
                        val temp = c.num("temperature_2m"); val hot = (temp ?: 0.0) >= 38; val storm = code in listOf(95, 96, 99, 82)
                        val plant = s.optString("kind") == "plant"; val t = now.withZoneSameInstant(zone(s.optString("tz")))
                        GCard(Modifier.fillMaxWidth()) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Box(Modifier.size(40.dp).clip(RoundedCornerShape(12.dp)).background(Brush.linearGradient(if (plant) listOf(Color(0xFFFF9F0A), Color(0xFFFF6A3D)) else listOf(Color(0xFF64D2FF), Color(0xFF5E5CE6)))), contentAlignment = Alignment.Center) {
                                    Icon(if (plant) Icons.Outlined.Factory else Icons.Outlined.Business, null, tint = Color.White, modifier = Modifier.size(22.dp))
                                }
                                Spacer(Modifier.width(12.dp))
                                Column(Modifier.weight(1f)) {
                                    Text(s.optString("name"), style = G.text(15, FontWeight.SemiBold, G.p.text))
                                    Text("${s.optString("country")} · ${if (plant) "Factory / plant" else "Office"}", style = G.text(12, color = G.p.muted))
                                }
                                GBadge(if (o) "Open" else "Closed", if (o) Tone.Ok else Tone.Neutral)
                            }
                            Spacer(Modifier.height(12.dp))
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(ic, style = G.text(34)); Spacer(Modifier.width(10.dp))
                                Column(Modifier.weight(1f)) {
                                    Text(temp?.let { "${it.roundToInt()}°" } ?: "—", style = G.text(24, FontWeight.Bold, G.p.text))
                                    Text("$txt · feels ${c.num("apparent_temperature")?.let { "${it.roundToInt()}°" } ?: "—"}", style = G.text(12, color = G.p.muted))
                                }
                                Column(horizontalAlignment = Alignment.End) {
                                    Text("Humidity ${c.num("relative_humidity_2m")?.roundToInt() ?: "—"}%", style = G.text(12, color = G.p.muted))
                                    Text("Wind ${c.num("wind_speed_10m")?.roundToInt() ?: "—"} km/h", style = G.text(12, color = G.p.muted))
                                    Text("Rain ${c.num("precipitation") ?: 0.0} mm", style = G.text(12, color = G.p.muted))
                                }
                            }
                            if (hot || storm) { Spacer(Modifier.height(8.dp)); FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                if (hot) GBadge("Heat — check staff breaks & cooling", Tone.Warn); if (storm) GBadge("Storm — power and network may drop", Tone.Crit) } }
                            val days = dl?.optJSONArray("time")
                            if (days != null && days.length() > 0) {
                                Spacer(Modifier.height(12.dp))
                                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                    for (i in 0 until minOf(4, days.length())) {
                                        val name = if (i == 0) "Today" else runCatching { DAYS[dayIdx(LocalDate.parse(days.getString(i)).dayOfWeek)] }.getOrDefault("")
                                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                            Text(name, style = G.text(11, color = G.p.muted))
                                            Text(wx(dl.optJSONArray("weather_code").num(i)?.toInt()).first, style = G.text(20))
                                            Text("${dl.optJSONArray("temperature_2m_max").num(i)?.roundToInt() ?: "—"}°", style = G.text(13, FontWeight.SemiBold, G.p.text))
                                            Text("${dl.optJSONArray("temperature_2m_min").num(i)?.roundToInt() ?: "—"}° · ${dl.optJSONArray("precipitation_probability_max").num(i)?.roundToInt() ?: 0}%", style = G.text(11, color = G.p.muted))
                                        }
                                    }
                                }
                            }
                            Spacer(Modifier.height(10.dp))
                            val rise = dl?.optJSONArray("sunrise")?.optString(0)?.drop(11)?.ifBlank { null } ?: "—"; val set = dl?.optJSONArray("sunset")?.optString(0)?.drop(11)?.ifBlank { null } ?: "—"
                            GFaint("Local time ${t.format(hm)} (${s.optString("tz").substringAfter("/").replace("_", " ")}) · ${s.optString("days")} ${s.optString("hours")} · sunrise $rise · sunset $set")
                            Spacer(Modifier.height(10.dp))
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                GButton("Show", small = true, icon = Icons.Outlined.Place) { focus = s.optDouble("lat") to s.optDouble("lon") }
                                near(s).takeIf { it > 0 }?.let { n -> GButton("$n tablets", small = true, icon = Icons.Outlined.TabletAndroid) { nav.open("/consoles/android?v=locations") } }
                                GButton("Maps app", small = true, icon = Icons.Outlined.Map) {
                                    val lat = s.optDouble("lat"); val lon = s.optDouble("lon")
                                    runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("geo:$lat,$lon?q=$lat,$lon(${Uri.encode(s.optString("name"))})")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                                        .onFailure { GToast.show("No maps app on this phone") }
                                }
                                GButton("Report an issue", small = true, icon = Icons.Outlined.SupportAgent) { nav.open("/tickets?new=ticket") }
                                if (d.optBoolean("can_edit")) GButton("Edit", small = true) { edit = idx to JSONObject(s.toString()) }
                            }
                        }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
    edit?.let { (idx, v) -> SiteEditor(v, isNew = idx < 0, onDismiss = { edit = null }) { updated ->
        // PUT replaces the whole list: send every site without its weather block, with this one changed / added / removed
        val list = sites.map { JSONObject(it.toString()).apply { remove("weather") } }.toMutableList()
        when { updated == null -> list.removeAt(idx); idx < 0 -> list.add(updated); else -> list[idx] = updated }
        Net.put("/app/api/live/sites", JSONObject().put("sites", JSONArray(list)))
        edit = null; data.reload()
    } }
}

@Composable
private fun SiteEditor(init: JSONObject, isNew: Boolean, onDismiss: () -> Unit, onSave: suspend (JSONObject?) -> Unit) {
    val scope = rememberCoroutineScope()
    fun s(k: String) = init.opt(k)?.takeIf { it != JSONObject.NULL }?.toString() ?: ""
    var name by remember { mutableStateOf(s("name")) }; var country by remember { mutableStateOf(s("country")) }; var kind by remember { mutableStateOf(s("kind").ifBlank { "plant" }) }
    var lat by remember { mutableStateOf(s("lat")) }; var lon by remember { mutableStateOf(s("lon")) }; var tz by remember { mutableStateOf(s("tz")) }
    var hours by remember { mutableStateOf(s("hours")) }; var days by remember { mutableStateOf(s("days")) }; var busy by remember { mutableStateOf(false) }; var ask by remember { mutableStateOf(false) }
    fun run(v: JSONObject?) { if (busy) return; busy = true
        scope.launch { runCatching { onSave(v) }.onSuccess { GToast.show("Sites saved") }.onFailure { GToast.show(it.message ?: "Failed"); busy = false } } }
    GDialog(if (isNew) "Add a site" else "Edit site", onDismiss, footer = {
        if (!isNew) GButton("Remove", small = true) { ask = true }
        GButton("Cancel", onClick = onDismiss)
        GButton("Save", primary = true) {
            val la = lat.trim().toDoubleOrNull(); val lo = lon.trim().toDoubleOrNull()
            when {
                name.isBlank() -> GToast.show("Give the site a name")
                la == null || lo == null || la !in -90.0..90.0 || lo !in -180.0..180.0 -> GToast.show("Latitude and longitude must be numbers")
                runCatching { ZoneId.of(tz.trim()) }.isFailure -> GToast.show("Unknown time zone — e.g. Europe/London")
                else -> run(JSONObject(init.toString()).apply { remove("weather") }.put("name", name.trim()).put("country", country.trim()).put("kind", kind)
                    .put("lat", la).put("lon", lo).put("tz", tz.trim()).put("hours", hours.trim()).put("days", days.trim()))
            }
        }
    }) {
        GField("Name", name, { name = it })
        GField("Country", country, { country = it })
        GChoice("Kind", listOf("office" to "Office", "plant" to "Factory / plant"), kind) { kind = it }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            GField("Latitude", lat, { lat = it }, modifier = Modifier.weight(1f)); GField("Longitude", lon, { lon = it }, modifier = Modifier.weight(1f))
        }
        GField("Time zone", tz, { tz = it }, "Europe/London")
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            GField("Hours", hours, { hours = it }, "07:00-17:00", modifier = Modifier.weight(1f)); GField("Days", days, { days = it }, "Mon-Sat", modifier = Modifier.weight(1f))
        }
        GFaint("Tip: long-press a place in Google Maps to copy its latitude and longitude.")
    }
    if (ask) GConfirm("Remove this site?", "“$name” disappears from Sites & plants for everyone.", "Remove", danger = true, onDismiss = { ask = false }) { ask = false; run(null) }
}
