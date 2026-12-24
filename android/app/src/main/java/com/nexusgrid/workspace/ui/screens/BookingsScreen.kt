package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter

// Native version of the dashboard's Room booking (frontend/src/pages/Bookings.tsx). Backend: extras.py
// GET /app/api/bookings?start=&days=14, POST /app/api/bookings, POST /{id}/cancel, POST /{id}/approve, POST /resources?id= (managers).
private const val H0 = 7; private const val H1 = 20
private val KINDS = listOf("room" to "Meeting rooms", "equipment" to "Equipment", "vehicle" to "Vehicles")
private val SWATCH = listOf("#0a84ff", "#30d158", "#ff9f0a", "#ff453a", "#bf5af2", "#ff6ad5", "#5ac8fa", "#ffd60a", "#64748b")
internal fun hex(s: String, d: Color = Color(0xFF0A84FF)) = runCatching { Color(android.graphics.Color.parseColor(s)) }.getOrDefault(d)
private fun local(s: String): LocalDateTime? = parseTime(s)?.atZoneSameInstant(ZoneId.systemDefault())?.toLocalDateTime()
private fun hm(s: String) = local(s)?.format(DateTimeFormatter.ofPattern("HH:mm")) ?: ""

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BookingsScreen(nav: NativeNav) {
    val start = remember { LocalDate.now() }
    val data = rememberLoad(every = 60_000) { Net.getObj("/app/api/bookings?start=$start&days=14") }
    val scope = rememberCoroutineScope()
    var day by remember { mutableStateOf(LocalDate.now()) }
    var form by remember { mutableStateOf<JSONObject?>(null) }
    var res by remember { mutableStateOf<JSONObject?>(null) }
    var cancel by remember { mutableStateOf<Pair<JSONObject, String>?>(null) }
    val d = data.value
    val rs = d?.optJSONArray("resources")?.objs().orEmpty(); val bs = d?.optJSONArray("bookings")?.objs().orEmpty()
    val manage = d?.optBoolean("can_manage") == true
    fun act(path: String, ok: String) = scope.launch { runCatching { Net.post(path) }.onSuccess { GToast.show(ok) }.onFailure { GToast.show(it.message ?: "Failed") }; data.reload() }
    GPage("Room booking", "Meeting rooms, projector, pool car — see who has what, and book a free slot.", Icons.Outlined.CalendarMonth, Color(0xFFFF9F0A) to Color(0xFFFF6AD5),
        onBack = nav::back, actions = {
            if (manage) { GButton("Add", small = true, icon = Icons.Outlined.Add) { res = JSONObject() }; Spacer(Modifier.width(6.dp)) }
            if (rs.isNotEmpty()) GButton("Book", small = true, primary = true) { form = JSONObject().put("resource_id", rs.first().optInt("id")).put("date", day.toString()).put("from", "10:00").put("to", "11:00") }
        }) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(4)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    item {
                        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            (0 until 14).map { start.plusDays(it.toLong()) }.forEach { x ->
                                val n = bs.count { local(it.optString("start"))?.toLocalDate() == x }
                                val on = x == day; val we = x.dayOfWeek.value >= 6
                                Column(Modifier.width(48.dp).clip(RoundedCornerShape(14.dp)).background(if (on) G.p.accent else G.p.card).border(1.dp, if (on) G.p.accent else G.p.line, RoundedCornerShape(14.dp))
                                    .clickable { day = x }.padding(vertical = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                                    Text(x.format(DateTimeFormatter.ofPattern("EEE")), style = G.text(11, color = if (on) Color.White else if (we) G.p.muted.copy(alpha = .6f) else G.p.muted))
                                    Text("${x.dayOfMonth}", style = G.text(16, FontWeight.Bold, if (on) Color.White else G.p.text))
                                    if (n > 0) Text("$n", style = G.text(10, FontWeight.Bold, if (on) Color.White else G.p.accent))
                                }
                            }
                        }
                    }
                    if (rs.isEmpty()) item {
                        GEmpty(if (manage) "Add your meeting rooms, projector or pool car — then everyone can book them." else "IT hasn't added any rooms yet.",
                            Icons.Outlined.CalendarMonth, title = "No rooms or items yet")
                        if (manage) { Spacer(Modifier.height(8.dp)); GButton("Add the first room", primary = true) { res = JSONObject() } }
                    }
                    KINDS.forEach { (k, label) ->
                        val list = rs.filter { it.optString("kind") == k }
                        if (list.isNotEmpty()) item {
                            GSection(label) {
                                Text("${day.format(DateTimeFormatter.ofPattern("EEEE, d MMMM"))} · tap a free spot to book", style = G.text(12, color = G.p.muted))
                                Spacer(Modifier.height(8.dp))
                                Row { Spacer(Modifier.width(0.dp)); Box(Modifier.fillMaxWidth()) { Scale() } }
                                list.forEach { r -> ResourceRow(r, bs.filter { it.optInt("resource_id") == r.optInt("id") && local(it.optString("start"))?.toLocalDate() == day }, manage,
                                    onEdit = { res = r }, onBook = { h -> form = JSONObject().put("resource_id", r.optInt("id")).put("date", day.toString()).put("from", "%02d:00".format(h)).put("to", "%02d:00".format(minOf(h + 1, 23))) }) }
                            }
                        }
                    }
                    item {
                        val mine = d.optJSONArray("mine")?.objs().orEmpty()
                        GSection("My bookings") {
                            Text("yours and ones you're invited to", style = G.text(12, color = G.p.muted)); Spacer(Modifier.height(6.dp))
                            if (mine.isEmpty()) GEmptyInline("Nothing booked.")
                            mine.forEach { b ->
                                val r = rs.firstOrNull { it.optInt("id") == b.optInt("resource_id") }
                                val when_ = local(b.optString("start"))?.format(DateTimeFormatter.ofPattern("EEE d MMM HH:mm")) ?: ""
                                GRow(b.optString("title"), "${r?.optString("name") ?: ""} · $when_–${hm(b.optString("end"))}${if (b.optBoolean("mine")) "" else " · by ${b.optString("name")}"}",
                                    leading = { Box(Modifier.size(10.dp).clip(CircleShape).background(hex(r?.optString("color") ?: ""))) },
                                    trailing = { Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                                        if (b.optString("status") == "pending") GBadge("Waiting", Tone.Warn)
                                        if (b.optBoolean("mine") || manage) GButton("Cancel", small = true) { cancel = b to "Cancelled" }
                                    } })
                            }
                        }
                    }
                    val pending = bs.filter { it.optString("status") == "pending" }
                    if (manage && pending.isNotEmpty()) item {
                        GSection("Waiting for approval", pending.size) {
                            pending.forEach { b ->
                                GRow(b.optString("title"), "${rs.firstOrNull { it.optInt("id") == b.optInt("resource_id") }?.optString("name") ?: ""} · ${b.optString("name")} · ${local(b.optString("start"))?.format(DateTimeFormatter.ofPattern("EEE d MMM HH:mm")) ?: ""}",
                                    trailing = { Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                        GButton("Approve", small = true, primary = true) { act("/app/api/bookings/${b.optInt("id")}/approve", "Approved") }
                                        GButton("Decline", small = true) { act("/app/api/bookings/${b.optInt("id")}/cancel", "Declined") }
                                    } })
                            }
                        }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
    form?.let { f -> BookForm(f, rs, onDone = { form = null; data.reload() }, onDismiss = { form = null }) }
    res?.let { r -> ResForm(r, onDone = { res = null; data.reload() }, onDismiss = { res = null }) }
    cancel?.let { (b, ok) -> GConfirm("Cancel “${b.optString("title")}”?", "The room is freed and invited colleagues are told.", "Cancel booking", danger = true, onDismiss = { cancel = null }) {
        cancel = null; act("/app/api/bookings/${b.optInt("id")}/cancel", ok) } }
}

@Composable
private fun Scale() {
    Row(Modifier.fillMaxWidth().padding(bottom = 2.dp)) {
        (H0..H1 step 2).forEach { h -> Text("%02d".format(h), style = G.text(10, color = G.p.muted), modifier = Modifier.weight(1f)) }
    }
}

@Composable
private fun ResourceRow(r: JSONObject, bookings: List<JSONObject>, manage: Boolean, onEdit: () -> Unit, onBook: (Int) -> Unit) {
    val p = G.p
    val c = hex(r.optString("color"))
    Column(Modifier.padding(vertical = 6.dp)) {
        Row(Modifier.clip(RoundedCornerShape(8.dp)).then(if (manage) Modifier.defaultMinSize(minHeight = 48.dp).clickable(onClick = onEdit) else Modifier), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(10.dp).clip(CircleShape).background(c)); Spacer(Modifier.width(8.dp))
            Text(r.optString("name"), style = G.text(14, FontWeight.SemiBold, if (r.optBoolean("active", true)) p.text else p.muted))
            Spacer(Modifier.width(6.dp))
            Text(listOfNotNull(r.optString("site").takeIf { it.isNotBlank() }, r.optInt("capacity").takeIf { it > 0 }?.let { "$it people" }, r.optString("features").takeIf { it.isNotBlank() }).joinToString(" · "),
                style = G.text(11, color = p.muted), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Spacer(Modifier.height(4.dp))
        BoxWithConstraints(Modifier.fillMaxWidth().height(46.dp).clip(RoundedCornerShape(10.dp)).background(p.bg).border(1.dp, p.line, RoundedCornerShape(10.dp))
            .pointerInput(r.optInt("id")) { detectTapGestures { o -> onBook((H0 + (o.x / size.width) * (H1 - H0)).toInt().coerceIn(H0, H1 - 1)) } }) {
            val w = maxWidth
            fun frac(s: String): Float { val t = local(s) ?: return 0f; return (((t.hour + t.minute / 60f) - H0) / (H1 - H0)).coerceIn(0f, 1f) }
            bookings.forEach { b ->
                val a = frac(b.optString("start")); val e = frac(b.optString("end"))
                val pending = b.optString("status") == "pending"
                Column(Modifier.offset(x = w * a).width((w * (e - a)).coerceAtLeast(18.dp)).fillMaxHeight().padding(2.dp).clip(RoundedCornerShape(8.dp))
                    .background(c.copy(alpha = if (pending) .35f else if (b.optBoolean("mine")) .95f else .75f)).padding(horizontal = 6.dp, vertical = 3.dp)) {
                    Text(b.optString("title"), style = G.text(11, FontWeight.Bold, Color.White), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text("${hm(b.optString("start"))} · ${b.optString("name")}", style = G.text(9, color = Color.White.copy(alpha = .9f)), maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }
    }
}

@Composable
private fun BookForm(f: JSONObject, rs: List<JSONObject>, onDone: () -> Unit, onDismiss: () -> Unit) {
    val scope = rememberCoroutineScope()
    var title by remember { mutableStateOf("") }
    var rid by remember { mutableStateOf(f.optInt("resource_id").toString()) }
    var date by remember { mutableStateOf(f.optString("date")) }
    var from by remember { mutableStateOf(f.optString("from")) }; var to by remember { mutableStateOf(f.optString("to")) }
    var repeat by remember { mutableStateOf("0") }; var note by remember { mutableStateOf("") }
    var who by remember { mutableStateOf<List<Hit>>(emptyList()) }
    var busy by remember { mutableStateOf(false) }
    GDialog("Book", onDismiss, footer = {
        GButton("Cancel", onClick = onDismiss)
        GButton(if (busy) "Booking…" else "Book it", primary = true) {
            if (busy || title.isBlank()) return@GButton
            val z = ZoneId.systemDefault()
            val s = runCatching { LocalDate.parse(date).atTime(LocalTime.parse(from)).atZone(z).toOffsetDateTime() }.getOrNull()
            val e = runCatching { LocalDate.parse(date).atTime(LocalTime.parse(to)).atZone(z).toOffsetDateTime() }.getOrNull()
            if (s == null || e == null || !e.isAfter(s)) { GToast.show("End time must be after start time"); return@GButton }
            busy = true
            scope.launch {
                runCatching { Net.post("/app/api/bookings", JSONObject().put("resource_id", rid.toInt()).put("title", title).put("start", s.toString()).put("end", e.toString())
                    .put("attendees", JSONArray(who.map { it.key })).put("note", note).put("repeat_weeks", repeat.toInt())) }
                    .onSuccess { GToast.show(it.optString("message", "Booked")); onDone() }.onFailure { GToast.show(it.message ?: "Failed"); busy = false }
            }
        }
    }) {
        GField("What for?", title, { title = it }, "Weekly finance meeting")
        GChoice("Room / item", rs.filter { it.optBoolean("active", true) }.map { it.optInt("id").toString() to (it.optString("name") + if (it.optBoolean("needs_approval")) " (needs approval)" else "") }, rid) { rid = it }
        GDateButton("Day", date, { date = it })
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) { GTimeButton("From", from, { from = it }); GTimeButton("To", to, { to = it }) }
        GChoice("Repeat", listOf("0" to "Just once") + listOf(1, 3, 7, 11).map { it.toString() to "Weekly, ${it + 1} weeks" }, repeat) { repeat = it }
        GPersonPicker("Invite colleagues (they get a notice)", who, { who = it }, placeholder = "Add people…")
        GField("Note", note, { note = it }, "Projector needed, guests from…")
    }
}

@Composable
private fun ResForm(r: JSONObject, onDone: () -> Unit, onDismiss: () -> Unit) {
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf(r.optString("name")) }
    var kind by remember { mutableStateOf(r.optString("kind").ifBlank { "room" }) }
    var site by remember { mutableStateOf(r.optString("site").ifBlank { "Main office" }) }
    var cap by remember { mutableStateOf(r.optInt("capacity").takeIf { it > 0 }?.toString() ?: "") }
    var features by remember { mutableStateOf(r.optString("features")) }
    var color by remember { mutableStateOf(r.optString("color").ifBlank { "#0a84ff" }) }
    var approval by remember { mutableStateOf(r.optBoolean("needs_approval")) }; var active by remember { mutableStateOf(if (r.has("active")) r.optBoolean("active") else true) }
    var busy by remember { mutableStateOf(false) }
    GDialog(if (r.optInt("id") > 0) "Edit ${r.optString("name")}" else "Add a room or item", onDismiss, footer = {
        GButton("Cancel", onClick = onDismiss)
        GButton(if (busy) "Saving…" else "Save", primary = true) {
            if (busy || name.isBlank()) return@GButton
            busy = true
            scope.launch {
                runCatching { Net.post("/app/api/bookings/resources?id=${r.optInt("id")}", JSONObject().put("name", name).put("kind", kind).put("site", site).put("capacity", cap.toIntOrNull() ?: 0)
                    .put("features", features).put("color", color).put("needs_approval", approval).put("active", active)) }
                    .onSuccess { GToast.show("Saved"); onDone() }.onFailure { GToast.show(it.message ?: "Failed"); busy = false }
            }
        }
    }) {
        GField("Name", name, { name = it }, "Board room")
        GChoice("Type", KINDS, kind) { kind = it }
        GField("Seats", cap, { v -> cap = v.filter(Char::isDigit).take(4) })
        Column { Text("Colour", style = G.text(12, FontWeight.SemiBold, G.p.muted)); Spacer(Modifier.height(6.dp))
            @OptIn(ExperimentalLayoutApi::class)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                SWATCH.forEach { s ->
                    Box(Modifier.size(48.dp).clip(CircleShape).clickable { color = s }, contentAlignment = Alignment.Center) {
                        Box(Modifier.size(26.dp).clip(CircleShape).background(hex(s)).border(if (s.equals(color, true)) 3.dp else 0.dp, G.p.text, CircleShape))
                    }
                }
            } }
        GField("Site", site, { site = it })
        GField("Has", features, { features = it }, "TV, whiteboard, video call")
        GSwitch("Bookings need IT approval", approval) { approval = it }
        GSwitch("Bookable", active) { active = it }
    }
}
