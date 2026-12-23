package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.EventAvailable
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

// Native version of the dashboard's Leave planner (frontend/src/pages/Leave.tsx). Backend: extras.py
// GET /app/api/leave, POST /app/api/leave {kind,start,end,half,note}, POST /{id}/cancel, POST /{id}/decide {approve,note}.
private fun range(r: JSONObject) = if (r.optString("start") == r.optString("end")) dshort(r.optString("start")) + (if (r.optBoolean("half")) " (half day)" else "")
    else "${dshort(r.optString("start"))} – ${dshort(r.optString("end"))}"
private fun stTone(s: String) = when (s) { "approved" -> Tone.Ok; "rejected" -> Tone.Crit; else -> Tone.Warn }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LeaveScreen(nav: NativeNav) {
    val data = rememberLoad(every = 60_000) { Net.getObj("/app/api/leave") }
    val scope = rememberCoroutineScope()
    var ask by remember { mutableStateOf(false) }
    var decide by remember { mutableStateOf<Pair<JSONObject, Boolean>?>(null) }
    var cancel by remember { mutableStateOf<JSONObject?>(null) }
    val d = data.value
    fun act(path: String, ok: String, body: JSONObject = JSONObject()) = scope.launch {
        runCatching { Net.post(path, body) }.onSuccess { GToast.show(ok) }.onFailure { GToast.show(it.message ?: "Failed") }; data.reload()
    }
    GPage("Leave planner", "Ask for leave, see what you have taken this year, and who is away.", Icons.Outlined.EventAvailable, Color(0xFF30D158) to Color(0xFF00A86B),
        onBack = nav::back, actions = { GButton("Ask for leave", small = true, primary = true, icon = Icons.Outlined.Add) { ask = true } }) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(4)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                val kinds = d.optJSONObject("kinds") ?: JSONObject(); val year = d.optJSONObject("year_days") ?: JSONObject()
                val mine = d.optJSONArray("mine")?.objs().orEmpty(); val pending = d.optJSONArray("pending")?.objs().orEmpty()
                val approver = d.optBoolean("approver")
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    item {
                        GTileGrid(3) {
                            kinds.keys().asSequence().forEach { k ->
                                GTile(kinds.optString(k), "${year.optDouble(k, 0.0).let { if (it % 1.0 == 0.0) it.toInt().toString() else it.toString() }} d", "taken in ${LocalDate.now().year}",
                                    Modifier.width(150.dp), if (k == "annual") Tone.Info else Tone.Neutral)
                            }
                        }
                    }
                    if (approver && pending.isNotEmpty()) item {
                        GSection("Waiting for your decision", pending.size) {
                            pending.forEach { r ->
                                Column(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                                    GRow(r.optString("name"), "${r.optString("kind_label")} · ${range(r)} · ${r.optString("days")} day(s)${r.optString("note").takeIf { it.isNotBlank() }?.let { " · “$it”" } ?: ""}")
                                    @OptIn(ExperimentalLayoutApi::class)
                                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(start = 4.dp, top = 4.dp)) {
                                        GButton("Approve", small = true, primary = true) { decide = r to true }
                                        GButton("Decline", small = true) { decide = r to false }
                                    }
                                }
                            }
                        }
                    }
                    item {
                        GSection("My requests", mine.size) {
                            if (mine.isEmpty()) GEmptyInline("No leave requested yet.")
                            mine.forEach { r ->
                                val st = r.optString("status")
                                val canCancel = st == "pending" || (st == "approved" && runCatching { !LocalDate.parse(r.optString("end")).isBefore(LocalDate.now()) }.getOrDefault(false))
                                val extra = listOfNotNull(r.optString("note").takeIf { it.isNotBlank() }, r.optString("decided_by").takeIf { it.isNotBlank() && it != "null" }?.let { "$st by $it" },
                                    r.optString("decided_note").takeIf { it.isNotBlank() && it != "null" })
                                Column(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                                    GRow("${r.optString("kind_label")} · ${range(r)}", "${r.optString("days")} working day(s)" + extra.joinToString("") { " · $it" }, trailing = { GBadge(st, stTone(st)) })
                                    if (canCancel) Box(Modifier.padding(start = 4.dp, top = 4.dp)) { GButton("Cancel", small = true) { cancel = r } }
                                }
                            }
                        }
                    }
                    if (approver) item { AwayCalendar(d.optJSONArray("calendar")?.objs().orEmpty()) }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
    if (ask && d != null) AskDialog(d.optJSONObject("kinds") ?: JSONObject(), onDone = { ask = false; data.reload() }, onDismiss = { ask = false })
    decide?.let { (r, approve) ->
        var note by remember(r) { mutableStateOf("") }
        GDialog("${if (approve) "Approve" else "Decline"} · ${r.optString("name")}", { decide = null }, footer = {
            GButton("Cancel") { decide = null }
            GButton(if (approve) "Approve" else "Decline", primary = approve) { decide = null; act("/app/api/leave/${r.optInt("id")}/decide", if (approve) "Approved" else "Declined", JSONObject().put("approve", approve).put("note", note)) }
        }) {
            GFaint("${r.optString("kind_label")} · ${range(r)} · ${r.optString("days")} working day(s)")
            GField("Note to ${r.optString("name")} (optional)", note, { note = it })
        }
    }
    cancel?.let { r -> GConfirm("Cancel this request?", "${r.optString("kind_label")} · ${range(r)}", "Cancel request", danger = true, onDismiss = { cancel = null }) {
        cancel = null; act("/app/api/leave/${r.optInt("id")}/cancel", "Cancelled") } }
}

/** Who is away in the next 3 weeks (approved leave of the people this approver manages). */
@Composable
private fun AwayCalendar(away: List<JSONObject>) {
    val p = G.p
    val days = (0 until 21).map { LocalDate.now().plusDays(it.toLong()) }
    val names = away.map { it.optString("name") }.distinct()
    GSection("Who is away") {
        Text("next 3 weeks · approved leave of the people you manage", style = G.text(12, color = p.muted))
        Spacer(Modifier.height(8.dp))
        if (names.isEmpty()) GFaint("Nobody is away.")
        else Row(Modifier.horizontalScroll(rememberScrollState())) {
            Column { Spacer(Modifier.height(30.dp)); names.forEach { Text(it, style = G.text(12, FontWeight.Medium, p.text), modifier = Modifier.height(22.dp).widthIn(max = 140.dp), maxLines = 1) } }
            Spacer(Modifier.width(8.dp))
            days.forEach { day ->
                Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.width(18.dp)) {
                    val we = day.dayOfWeek.value >= 6
                    Text("${day.dayOfMonth}", style = G.text(10, FontWeight.SemiBold, if (we) p.muted.copy(alpha = .5f) else p.text))
                    Text(day.format(DateTimeFormatter.ofPattern("EEEEE")), style = G.text(9, color = p.muted), modifier = Modifier.height(16.dp))
                    names.forEach { n ->
                        val hit = away.firstOrNull { it.optString("name") == n && day.toString() >= it.optString("start") && day.toString() <= it.optString("end") }
                        val c = if (hit == null) p.line.copy(alpha = .5f) else if (hit.optString("kind") == "sick") Color(0xFFFF9F0A) else Color(0xFF30D158)
                        Canvas(Modifier.size(16.dp, 18.dp).padding(vertical = 2.dp)) { drawRoundRect(c, cornerRadius = CornerRadius(4.dp.toPx())) }
                        Spacer(Modifier.height(4.dp))
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AskDialog(kinds: JSONObject, onDone: () -> Unit, onDismiss: () -> Unit) {
    val scope = rememberCoroutineScope()
    val today = LocalDate.now().toString()
    var kind by remember { mutableStateOf(if (kinds.has("annual")) "annual" else kinds.keys().asSequence().firstOrNull() ?: "annual") }
    var start by remember { mutableStateOf(today) }; var end by remember { mutableStateOf(today) }
    var half by remember { mutableStateOf(false) }; var note by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var picking by remember { mutableStateOf<String?>(null) }
    GDialog("Ask for leave", onDismiss, footer = {
        GButton("Cancel", onClick = onDismiss)
        GButton(if (busy) "Sending…" else "Send request", primary = true) {
            if (busy) return@GButton
            busy = true
            scope.launch {
                runCatching { Net.post("/app/api/leave", JSONObject().put("kind", kind).put("start", start).put("end", end).put("half", half && start == end).put("note", note)) }
                    .onSuccess { GToast.show(it.optString("message", "Request sent")); onDone() }.onFailure { GToast.show(it.message ?: "Failed"); busy = false }
            }
        }
    }) {
        GChoice("Type", kinds.keys().asSequence().map { it to kinds.optString(it) }.toList(), kind) { kind = it }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Column(Modifier.weight(1f)) { Text("First day", style = G.text(12, FontWeight.SemiBold, G.p.muted)); GButton(dshort(start)) { picking = "start" } }
            Column(Modifier.weight(1f)) { Text("Last day", style = G.text(12, FontWeight.SemiBold, G.p.muted)); GButton(dshort(end)) { picking = "end" } }
        }
        GSwitch("Half day (single day only)", half && start == end, enabled = start == end) { half = it }
        GField("Note (optional)", note, { note = it }, "Family event, travel…")
        GFaint("Weekends are not counted. Your approvers get a notice and you get the answer in your notices.")
    }
    picking?.let { which ->
        val init = LocalDate.parse(if (which == "start") start else end).atStartOfDay().toInstant(ZoneOffset.UTC).toEpochMilli()
        val st = rememberDatePickerState(initialSelectedDateMillis = init)
        DatePickerDialog(onDismissRequest = { picking = null }, confirmButton = {
            TextButton(onClick = {
                st.selectedDateMillis?.let { ms ->
                    val dd = Instant.ofEpochMilli(ms).atZone(ZoneOffset.UTC).toLocalDate().toString()
                    if (which == "start") { start = dd; if (end < dd) end = dd } else end = if (dd < start) start else dd
                }
                picking = null
            }) { Text("OK") }
        }, dismissButton = { TextButton(onClick = { picking = null }) { Text("Cancel") } }) { DatePicker(st) }
    }
}
