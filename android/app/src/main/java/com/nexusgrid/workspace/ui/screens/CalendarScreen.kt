package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Event
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.DateTimeFormatter

// Native version of the dashboard's Company calendar (frontend/src/pages/Calendar.tsx). Backend: cal.py
// GET /app/api/calendar?frm=&to=, POST /app/api/calendar (posters), DELETE /app/api/calendar/{id} (posters).
private val KIND = mapOf("holiday" to (Color(0xFF30D158) to "Holiday"), "event" to (Color(0xFF0A84FF) to "Event"), "deadline" to (Color(0xFFFF9F0A) to "Deadline"))

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CalendarScreen(nav: NativeNav) {
    var month by remember { mutableStateOf(YearMonth.now()) }
    val first = month.atDay(1).minusDays((month.atDay(1).dayOfWeek.value - 1).toLong())
    val last = first.plusDays(41)
    val data = rememberLoad(key = month, every = 120_000) { Net.getObj("/app/api/calendar?frm=$first&to=$last") }
    val scope = rememberCoroutineScope()
    var site by remember { mutableStateOf("all") }; var sel by remember { mutableStateOf<String?>(null) }
    var form by remember { mutableStateOf(false) }; var remove by remember { mutableStateOf<JSONObject?>(null) }
    val d = data.value
    val poster = d?.optBoolean("poster") == true
    val items = d?.optJSONArray("items")?.objs().orEmpty().filter { site == "all" || it.optString("site") == "All" || it.optString("site") == site }
    val sites = d?.optJSONArray("sites")?.let { a -> (0 until a.length()).map { a.optString(it) } }.orEmpty()
    val today = d?.optString("today")?.takeIf { it.isNotBlank() } ?: LocalDate.now().toString()
    fun on(k: String) = items.filter { it.optString("day") <= k && it.optString("end") >= k }
    GPage("Company calendar", "Holidays, events and deadlines for every office.", Icons.Outlined.Event, Color(0xFF5AC8FA) to Color(0xFF0A84FF), onBack = nav::back,
        actions = { if (poster) GButton("Add", small = true, primary = true, icon = Icons.Outlined.Add) { form = true } }) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(3)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    item {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            androidx.compose.material3.IconButton(onClick = { month = month.minusMonths(1) }, modifier = Modifier.size(48.dp)) { Icon(Icons.AutoMirrored.Outlined.KeyboardArrowLeft, "Previous month", tint = G.p.muted) }
                            Text(month.format(DateTimeFormatter.ofPattern("MMMM yyyy")), style = G.text(16, FontWeight.Bold, G.p.text))
                            androidx.compose.material3.IconButton(onClick = { month = month.plusMonths(1) }, modifier = Modifier.size(48.dp)) { Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, "Next month", tint = G.p.muted) }
                            Spacer(Modifier.width(6.dp)); GButton("Today", small = true) { month = YearMonth.now(); sel = LocalDate.now().toString() }
                        }
                        Spacer(Modifier.height(6.dp))
                        Row(Modifier.horizontalScroll(rememberScrollState())) { GSegmented(listOf("all" to "All offices") + sites.filter { it != "All" }.map { it to it }, site) { site = it } }
                    }
                    item {
                        GCard(Modifier.fillMaxWidth(), padding = PaddingValues(8.dp)) {
                            Row { listOf("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun").forEach { Text(it, style = G.text(10, FontWeight.SemiBold, G.p.muted), modifier = Modifier.weight(1f), textAlign = TextAlign.Center) } }
                            (0 until 6).forEach { w ->
                                Row(Modifier.fillMaxWidth()) {
                                    (0 until 7).forEach { i ->
                                        val day = first.plusDays((w * 7 + i).toLong()); val k = day.toString(); val ev = on(k)
                                        val out = day.month != month.month; val isToday = k == today; val isSel = k == sel
                                        Column(Modifier.weight(1f).heightIn(min = 52.dp).padding(1.5.dp).clip(RoundedCornerShape(10.dp))
                                            .background(if (isSel) G.p.accent.copy(alpha = .15f) else Color.Transparent)
                                            .border(if (isToday) 1.5.dp else 0.dp, if (isToday) G.p.accent else Color.Transparent, RoundedCornerShape(10.dp))
                                            .clickable { sel = if (isSel) null else k }.padding(4.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                                            Text("${day.dayOfMonth}", style = G.text(12, FontWeight.SemiBold, if (out) G.p.muted.copy(alpha = .45f) else if (isToday) G.p.accent else G.p.text))
                                            Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                                                ev.take(3).forEach { e -> Box(Modifier.size(6.dp).clip(CircleShape).background(KIND[e.optString("kind")]?.first ?: G.p.muted)) }
                                            }
                                            if (ev.size > 3) Text("+${ev.size - 3}", style = G.text(8, color = G.p.muted))
                                        }
                                    }
                                }
                            }
                        }
                    }
                    item {
                        val shown = sel?.let { on(it) } ?: items.filter { it.optString("end") >= today }.take(12)
                        GSection(sel?.let { runCatching { LocalDate.parse(it).format(DateTimeFormatter.ofPattern("EEEE, d MMMM")) }.getOrDefault(it) } ?: "Coming up", shown.size) {
                            if (shown.isEmpty()) GFaint(if (sel != null) "Nothing on this day." else "Nothing coming up.")
                            shown.forEach { e ->
                                val (c, label) = KIND[e.optString("kind")] ?: (G.p.muted to e.optString("kind"))
                                val span = dshort(e.optString("day")) + if (e.optString("end") != e.optString("day")) " → ${dshort(e.optString("end"))}" else ""
                                GRow(e.optString("title"), listOf(span, e.optString("site").takeIf { it.isNotBlank() && it != "All" }, e.optString("note").takeIf { it.isNotBlank() }).filterNotNull().joinToString(" · "),
                                    leading = { Box(Modifier.size(10.dp).clip(CircleShape).background(c)) },
                                    trailing = { Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                                        GBadge(label, when (e.optString("kind")) { "holiday" -> Tone.Ok; "deadline" -> Tone.Warn; else -> Tone.Info })
                                        if (poster) GButton("Remove", small = true) { remove = e }
                                    } })
                            }
                            Spacer(Modifier.height(8.dp))
                            Text("Fixed-date public holidays are listed. Holidays that follow the moon (Eid and similar) are added here by HR once announced.", style = G.text(11, color = G.p.muted))
                        }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
    if (form && d != null) AddEvent(sites, onDone = { form = false; data.reload() }, onDismiss = { form = false })
    remove?.let { e -> GConfirm("Remove “${e.optString("title")}”?", "It disappears from everyone's calendar.", "Remove", danger = true, onDismiss = { remove = null }) {
        remove = null; scope.launch { runCatching { Net.delete("/app/api/calendar/${e.optInt("id")}") }.onSuccess { GToast.show("Removed") }.onFailure { GToast.show(it.message ?: "Failed") }; sel = null; data.reload() } } }
}

@Composable
private fun AddEvent(sites: List<String>, onDone: () -> Unit, onDismiss: () -> Unit) {
    val scope = rememberCoroutineScope()
    var title by remember { mutableStateOf("") }; var day by remember { mutableStateOf(LocalDate.now().toString()) }; var end by remember { mutableStateOf("") }
    var kind by remember { mutableStateOf("event") }; var site by remember { mutableStateOf("All") }; var note by remember { mutableStateOf("") }; var busy by remember { mutableStateOf(false) }
    GDialog("Add to the calendar", onDismiss, footer = {
        GButton("Cancel", onClick = onDismiss)
        GButton("Add", primary = true) {
            if (busy || title.trim().length < 2) return@GButton
            busy = true
            scope.launch {
                runCatching { Net.post("/app/api/calendar", JSONObject().put("title", title).put("day", day).put("end_day", if (end.isBlank()) JSONObject.NULL else end).put("kind", kind).put("site", site).put("note", note)) }
                    .onSuccess { GToast.show("Added"); onDone() }.onFailure { GToast.show(it.message ?: "Failed"); busy = false }
            }
        }
    }) {
        GField("What", title, { title = it }, "Eid al-Fitr, audit deadline, town hall…")
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) { GDateButton("From", day, { day = it }); GDateButton("To (optional)", end, { end = it }, allowClear = true) }
        GChoice("Type", listOf("holiday" to "Holiday", "event" to "Event", "deadline" to "Deadline"), kind) { kind = it }
        GChoice("Office", sites.map { it to it }, site) { site = it }
        GField("Note (optional)", note, { note = it })
    }
}
