package com.nexusgrid.workspace.ui.screens

import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Assignment
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.nexusgrid.workspace.data.ApiError
import com.nexusgrid.workspace.data.Auth
import com.nexusgrid.workspace.data.AuthExpired
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter

// Native version of the dashboard's Meetings & actions page (frontend/src/pages/Meetings.tsx). Backend: meetings.py
// GET /app/api/meetings/actions?box=&done=, POST /app/api/meetings/actions, PATCH /app/api/meetings/actions/{aid},
// GET /app/api/meetings?q=&days=, GET /app/api/meetings/{mid}, PUT /app/api/meetings,
// POST /app/api/meetings/{mid}/publish, DELETE /app/api/meetings/{mid}.

private val MT_DAY_OPTS = listOf(
    "" to "All dates",
    "30" to "Last 30 days",
    "90" to "Last 90 days",
    "365" to "Last 365 days",
)

private val MT_ACT_STATUSES = listOf(
    "open" to "Open",
    "done" to "Done",
    "dropped" to "Dropped",
)

private val MT_TIME_FMT = DateTimeFormatter.ofPattern("EEE, d MMM HH:mm")

private fun mtStr(o: JSONObject, key: String): String =
    o.optString(key, "").takeIf { it != "null" } ?: ""

private fun mtFmtTime(iso: String): String {
    if (iso.isBlank()) return "—"
    val odt = parseTime(iso) ?: return iso
    return odt.atZoneSameInstant(ZoneId.systemDefault()).format(MT_TIME_FMT)
}

private fun mtDefaultStart(): Pair<String, String> {
    val nowMs = System.currentTimeMillis()
    val roundedMs = ((nowMs + 1_799_999L) / 1_800_000L) * 1_800_000L
    val zdt = Instant.ofEpochMilli(roundedMs).atZone(ZoneId.systemDefault())
    return zdt.toLocalDate().toString() to "%02d:%02d".format(zdt.hour, zdt.minute)
}

private fun mtStrList(arr: JSONArray?): List<String> =
    if (arr == null) emptyList()
    else (0 until arr.length()).mapNotNull { arr.optString(it).takeIf { s -> s.isNotBlank() && s != "null" } }

private suspend fun mtPatch(path: String, body: JSONObject): JSONObject {
    val csrf = Net.getObj("/app/api/me").optString("csrf")
    val req = Request.Builder()
        .url(Net.BASE + path)
        .header("Accept", "application/json")
        .header("X-CSRF-Token", csrf)
        .patch(body.toString().toRequestBody("application/json".toMediaType()))
        .build()
    val (code, text) = withContext(Dispatchers.IO) {
        Net.client.newCall(req).execute().use { r -> r.code to r.body.string() }
    }
    if (code in 300..399 || code == 401) {
        throw AuthExpired(runCatching { JSONObject(text).optString("detail") }.getOrDefault(""))
    }
    if (code >= 400) {
        val msg = runCatching { JSONObject(text).optString("detail", text) }.getOrDefault(text).take(200)
        throw ApiError(code, msg.ifBlank { "Error $code" })
    }
    if (text.trimStart().startsWith("<")) throw AuthExpired()
    return if (text.isBlank()) JSONObject() else runCatching { JSONObject(text) }.getOrDefault(JSONObject())
}

private data class MtDraftAction(
    val key: Long,
    val id: Int?,
    val title: String,
    val owner: String,
    val ownerName: String,
    val due: String,
    val status: String,
    val note: String,
)

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun MeetingsScreen(n: NativeNav) {
    val scope = rememberCoroutineScope()
    val auth by Net.auth.collectAsState()
    val me = (auth as? Auth.SignedIn)?.me

    var tab by remember { mutableStateOf("actions") }

    // Actions tab state
    var box by remember { mutableStateOf("mine") }
    var showDone by remember { mutableStateOf(false) }
    val actsData = rememberLoad(key = Triple(tab == "actions", box, showDone)) {
        if (tab == "actions") {
            Net.getObj("/app/api/meetings/actions?box=$box&done=${if (showDone) "true" else "false"}")
        } else null
    }
    var toggleBusyId by remember { mutableStateOf<Int?>(null) }
    var newActOpen by remember { mutableStateOf(false) }
    var editAct by remember { mutableStateOf<JSONObject?>(null) }

    // Meetings tab state
    var mQuery by remember { mutableStateOf("") }
    var mDays by remember { mutableStateOf("") }
    val meetingsData = rememberLoad(key = Triple(tab == "meetings", mQuery, mDays)) {
        if (tab == "meetings") {
            val qs = buildList {
                if (mQuery.isNotBlank()) add("q=" + Uri.encode(mQuery.trim()))
                if (mDays.isNotBlank()) add("days=" + Uri.encode(mDays))
            }.joinToString("&")
            Net.getObj("/app/api/meetings" + if (qs.isNotEmpty()) "?$qs" else "")
        } else null
    }

    // Meeting sheet state: null = closed, Unit/Int: -1 = new, >0 = existing id
    var openMeetingId by remember { mutableStateOf<Int?>(null) }

    val openCount = actsData.value?.optInt("open", 0) ?: 0
    val overdueCount = actsData.value?.optInt("overdue", 0) ?: 0

    GPage(
        title = "Meetings & actions",
        sub = "Action items you owe or assigned, plus meeting agendas, minutes and decisions.",
        icon = Icons.AutoMirrored.Outlined.Assignment,
        colors = G.p.accent to G.p.accent2,
        onBack = n::back,
        actions = {
            if (tab == "actions") {
                GButton("New action", small = true, primary = true, icon = Icons.Outlined.Add) { newActOpen = true }
            } else {
                GButton("New meeting", small = true, primary = true, icon = Icons.Outlined.Add) { openMeetingId = -1 }
            }
        },
    ) {
        GSectionTabs(listOf(GTab("actions", "Actions", Icons.Outlined.CheckBox, badge = openCount.takeIf { it > 0 }), GTab("meetings", "Meetings", Icons.Outlined.Assignment)),
            tab, Modifier.padding(bottom = 6.dp)) { tab = it }

        if (tab == "actions") {
            val ad = actsData.value
            val acts = ad?.optJSONArray("items")?.objs().orEmpty()
            Column(Modifier.fillMaxSize()) {
                Column(Modifier.padding(horizontal = 14.dp, vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        GSegmented(listOf("mine" to "Mine", "given" to "I gave"), box) { box = it }
                        GSegmented(listOf("open" to "Open", "done" to "Done"), if (showDone) "done" else "open") { showDone = it == "done" }
                        GButton("Refresh", small = true, icon = Icons.Outlined.Refresh) { actsData.reload() }
                    }
                }

                when {
                    ad == null && actsData.error != null -> GError(actsData.error, actsData.reload)
                    ad == null -> GSkeleton(5)
                    else -> PullToRefreshBox(actsData.loading, actsData.reload, Modifier.fillMaxSize()) {
                        LazyColumn(
                            Modifier.fillMaxSize(),
                            contentPadding = PaddingValues(14.dp),
                            verticalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            item {
                                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                    GTile("Open", openCount.toString(), if (box == "mine") "assigned to you" else "you assigned", Modifier.weight(1f))
                                    GTile(
                                        "Overdue",
                                        overdueCount.toString(),
                                        "past due date",
                                        Modifier.weight(1f),
                                        if (overdueCount > 0) Tone.Crit else Tone.Ok,
                                    )
                                }
                            }
                            if (acts.isEmpty()) {
                                item {
                                    GEmpty(if (showDone) "Completed follow-ups from your meetings will appear here." else "Open action items assigned to or created by you will appear here.",
                                        Icons.Outlined.AssignmentTurnedIn, title = if (showDone) "No completed actions here" else "Nothing open here")
                                }
                            } else {
                                items(acts, key = { it.optInt("id") }) { a ->
                                    val aid = a.optInt("id")
                                    val status = mtStr(a, "status")
                                    val isDone = status == "done"
                                    val isDropped = status == "dropped"
                                    val isOverdue = a.optBoolean("overdue") && !isDone && !isDropped
                                    val mid = a.optInt("meeting_id")
                                    val mTitle = mtStr(a, "meeting")
                                    val due = mtStr(a, "due")
                                    val doneAt = mtStr(a, "done_at")
                                    val note = mtStr(a, "note")
                                    val whoText = if (box == "given") {
                                        "Owner: ${mtStr(a, "owner_name").ifBlank { mtStr(a, "owner") }}"
                                    } else {
                                        "From: ${mtStr(a, "created_by").ifBlank { mtStr(a, "owner_name").ifBlank { mtStr(a, "owner") } }}"
                                    }

                                    GCard(Modifier.fillMaxWidth(), padding = PaddingValues(14.dp)) {
                                        Row(verticalAlignment = Alignment.Top) {
                                            Box(
                                                Modifier.size(48.dp)
                                                    .clip(RoundedCornerShape(10.dp))
                                                    .background(if (isDone) G.p.ok else G.p.bg)
                                                    .border(1.5.dp, if (isDone) G.p.ok else G.p.line, RoundedCornerShape(10.dp))
                                                    .clickable(enabled = toggleBusyId != aid) {
                                                        val nextStatus = if (isDone) "open" else "done"
                                                        toggleBusyId = aid
                                                        scope.launch {
                                                            runCatching { mtPatch("/app/api/meetings/actions/$aid", JSONObject().put("status", nextStatus)) }
                                                                .onSuccess {
                                                                    GToast.show(if (nextStatus == "done") "Action completed" else "Action reopened")
                                                                    actsData.reload()
                                                                }
                                                                .onFailure { GToast.show(it.message ?: "Could not update action.") }
                                                            toggleBusyId = null
                                                        }
                                                    },
                                                contentAlignment = Alignment.Center,
                                            ) {
                                                Icon(
                                                    Icons.Outlined.Check,
                                                    if (isDone) "Reopen" else "Mark done",
                                                    tint = if (isDone) Color.White else G.p.muted,
                                                    modifier = Modifier.size(20.dp),
                                                )
                                            }
                                            Spacer(Modifier.width(12.dp))
                                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                                FlowRow(
                                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                                    verticalArrangement = Arrangement.spacedBy(6.dp),
                                                ) {
                                                    if (isOverdue) GBadge("Overdue", Tone.Crit)
                                                    if (isDone) GBadge("Done", Tone.Ok)
                                                    if (isDropped) GBadge("Dropped", Tone.Neutral)
                                                    if (mTitle.isNotBlank()) {
                                                        if (mid > 0) {
                                                            Box(
                                                                Modifier.defaultMinSize(minHeight = 48.dp).clip(RoundedCornerShape(50))
                                                                    .background(G.p.accent.copy(alpha = .12f))
                                                                    .clickable { openMeetingId = mid }
                                                                    .padding(horizontal = 10.dp, vertical = 4.dp),
                                                                contentAlignment = Alignment.Center,
                                                            ) {
                                                                Text(mTitle, style = G.text(11, FontWeight.SemiBold, G.p.accent))
                                                            }
                                                        } else {
                                                            GBadge(mTitle, Tone.Neutral)
                                                        }
                                                    }
                                                }
                                                Text(
                                                    mtStr(a, "title"),
                                                    style = G.text(15, FontWeight.Bold, if (isDone) G.p.muted else G.p.text).copy(
                                                        textDecoration = if (isDone) TextDecoration.LineThrough else TextDecoration.None,
                                                    ),
                                                )
                                                FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                                    Text(whoText, style = G.text(12, color = G.p.muted))
                                                    if (due.isNotBlank()) {
                                                        Text(
                                                            "Due: $due",
                                                            style = G.text(
                                                                12,
                                                                if (isOverdue) FontWeight.Bold else FontWeight.Normal,
                                                                if (isOverdue) G.p.crit else G.p.muted,
                                                            ),
                                                        )
                                                    }
                                                    if (doneAt.isNotBlank()) {
                                                        Text("Done: ${mtFmtTime(doneAt)}", style = G.text(12, color = G.p.muted))
                                                    }
                                                }
                                                if (note.isNotBlank()) {
                                                    Text(note, style = G.text(12, color = G.p.muted))
                                                }
                                            }
                                        }
                                        Spacer(Modifier.height(8.dp))
                                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                                            GButton("Edit note", small = true, icon = Icons.Outlined.Edit) { editAct = a }
                                        }
                                    }
                                }
                            }
                            item { Spacer(Modifier.height(80.dp)) }
                        }
                    }
                }
            }
        } else {
            val md = meetingsData.value
            val meetings = md?.optJSONArray("items")?.objs().orEmpty()
            Column(Modifier.fillMaxSize()) {
                Column(Modifier.padding(horizontal = 14.dp, vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        GSearch(mQuery, { mQuery = it }, "Search meetings, minutes or attendees…", Modifier.weight(1f))
                        GButton("Refresh", small = true, icon = Icons.Outlined.Refresh) { meetingsData.reload() }
                    }
                    Row(Modifier.horizontalScroll(rememberScrollState())) {
                        GChoice("", MT_DAY_OPTS, mDays) { mDays = it }
                    }
                }

                when {
                    md == null && meetingsData.error != null -> GError(meetingsData.error, meetingsData.reload)
                    md == null -> GSkeleton(5)
                    else -> PullToRefreshBox(meetingsData.loading, meetingsData.reload, Modifier.fillMaxSize()) {
                        LazyColumn(
                            Modifier.fillMaxSize(),
                            contentPadding = PaddingValues(14.dp),
                            verticalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            if (meetings.isEmpty()) {
                                item { GEmpty("No meetings match your search.") }
                            } else {
                                items(meetings, key = { it.optInt("id") }) { m ->
                                    val mid = m.optInt("id")
                                    val published = mtStr(m, "status") == "published"
                                    val actsOpen = m.optInt("actions_open")
                                    val actsTotal = m.optInt("actions_total")
                                    val loc = mtStr(m, "location")
                                    val attCount = m.optJSONArray("attendees")?.length() ?: 0
                                    GCard(Modifier.fillMaxWidth(), padding = PaddingValues(14.dp), onClick = { openMeetingId = mid }) {
                                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                            Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                                GBadge(if (published) "Published" else "Draft", if (published) Tone.Ok else Tone.Warn)
                                                if (actsTotal > 0) {
                                                    GBadge("$actsOpen / $actsTotal open actions", if (actsOpen > 0) Tone.Info else Tone.Neutral)
                                                }
                                            }
                                            Text(mtFmtTime(mtStr(m, "starts")), style = G.text(12, color = G.p.muted))
                                        }
                                        Spacer(Modifier.height(6.dp))
                                        Text(mtStr(m, "title"), style = G.text(16, FontWeight.Bold, G.p.text))
                                        Spacer(Modifier.height(4.dp))
                                        val meta = listOfNotNull(
                                            "Organiser: ${mtStr(m, "organiser_name").ifBlank { mtStr(m, "organiser") }}",
                                            loc.takeIf { it.isNotBlank() },
                                            "$attCount attendees",
                                        )
                                        Text(meta.joinToString(" · "), style = G.text(12, color = G.p.muted))
                                    }
                                }
                            }
                            item { Spacer(Modifier.height(80.dp)) }
                        }
                    }
                }
            }
        }
    }

    if (newActOpen) {
        MtNewActionDialog(
            meUsername = me?.username ?: "",
            meName = me?.name ?: "",
            onDismiss = { newActOpen = false },
            onDone = { newActOpen = false; actsData.reload() },
        )
    }

    editAct?.let { a ->
        MtEditActionDialog(
            action = a,
            onDismiss = { editAct = null },
            onDone = { editAct = null; actsData.reload() },
        )
    }

    openMeetingId?.let { mid ->
        MtMeetingSheet(
            meetingId = mid.takeIf { it > 0 },
            meUsername = me?.username ?: "",
            meName = me?.name ?: "",
            onDismiss = { openMeetingId = null },
            onChanged = {
                if (tab == "meetings") meetingsData.reload()
                if (tab == "actions") actsData.reload()
            },
        )
    }
}

@Composable
private fun MtNewActionDialog(
    meUsername: String,
    meName: String,
    onDismiss: () -> Unit,
    onDone: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var title by remember { mutableStateOf("") }
    var owner by remember {
        mutableStateOf(
            if (meUsername.isNotBlank()) listOf(Hit("user", meUsername, meName.ifBlank { meUsername }, ""))
            else emptyList(),
        )
    }
    var due by remember { mutableStateOf("") }
    var note by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }

    GDialog(
        title = "New action",
        onDismiss = { if (!busy) onDismiss() },
        footer = {
            GButton("Cancel") { if (!busy) onDismiss() }
            GButton(if (busy) "Saving…" else "Create action", primary = true, icon = Icons.Outlined.Check) {
                if (busy) return@GButton
                if (title.trim().length < 2) { GToast.show("Action title is required."); return@GButton }
                val ow = owner.firstOrNull()?.key ?: ""
                if (ow.isBlank()) { GToast.show("Pick a person responsible."); return@GButton }
                busy = true
                val body = JSONObject()
                    .put("title", title.trim())
                    .put("owner", ow)
                    .put("note", note.trim())
                if (due.isNotBlank()) body.put("due", due)
                scope.launch {
                    runCatching { Net.post("/app/api/meetings/actions", body) }
                        .onSuccess { GToast.show("Action added"); onDone() }
                        .onFailure { GToast.show(it.message ?: "Could not create action."); busy = false }
                }
            }
        },
    ) {
        GFaint("Assign a follow-up action to yourself or a colleague.")
        GField("Action *", title, { title = it }, "What needs to be done?")
        GPersonPicker("Owner *", owner, { owner = it }, single = true, placeholder = "Search person…")
        GDateButton("Due date", due, { due = it }, allowClear = true)
        GField("Note", note, { note = it }, "Context or instructions…", lines = 3)
    }
}

@Composable
private fun MtEditActionDialog(action: JSONObject, onDismiss: () -> Unit, onDone: () -> Unit) {
    val scope = rememberCoroutineScope()
    var status by remember(action) { mutableStateOf(mtStr(action, "status").ifBlank { "open" }) }
    var due by remember(action) { mutableStateOf(mtStr(action, "due")) }
    var note by remember(action) { mutableStateOf(mtStr(action, "note")) }
    var busy by remember(action) { mutableStateOf(false) }

    GDialog(
        title = "Update action",
        onDismiss = { if (!busy) onDismiss() },
        footer = {
            GButton("Cancel") { if (!busy) onDismiss() }
            GButton(if (busy) "Saving…" else "Save", primary = true, icon = Icons.Outlined.Check) {
                if (busy) return@GButton
                busy = true
                val body = JSONObject()
                    .put("status", status)
                    .put("due", due)
                    .put("note", note.trim())
                scope.launch {
                    runCatching { mtPatch("/app/api/meetings/actions/${action.optInt("id")}", body) }
                        .onSuccess { GToast.show("Action updated"); onDone() }
                        .onFailure { GToast.show(it.message ?: "Could not update action."); busy = false }
                }
            }
        },
    ) {
        Text(mtStr(action, "title"), style = G.text(14, FontWeight.SemiBold, G.p.text))
        GChoice("Status", MT_ACT_STATUSES, status) { status = it }
        GDateButton("Due date", due, { due = it }, allowClear = true)
        GField("Note", note, { note = it }, "Progress update or remarks…", lines = 4)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun MtMeetingSheet(
    meetingId: Int?,
    meUsername: String,
    meName: String,
    onDismiss: () -> Unit,
    onChanged: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var activeId by remember(meetingId) { mutableStateOf(meetingId) }
    var detail by remember(meetingId) { mutableStateOf<JSONObject?>(null) }
    var loading by remember(meetingId) { mutableStateOf(meetingId != null) }
    var loadErr by remember(meetingId) { mutableStateOf<String?>(null) }

    val defStart = remember(meetingId) { mtDefaultStart() }
    var title by remember(meetingId) { mutableStateOf("") }
    var startDate by remember(meetingId) { mutableStateOf(defStart.first) }
    var startTime by remember(meetingId) { mutableStateOf(defStart.second) }
    var location by remember(meetingId) { mutableStateOf("") }
    var attendees by remember(meetingId) {
        mutableStateOf(
            if (meetingId == null && meUsername.isNotBlank()) listOf(Hit("user", meUsername, meName.ifBlank { meUsername }, ""))
            else emptyList(),
        )
    }
    var guests by remember(meetingId) { mutableStateOf("") }
    var agenda by remember(meetingId) { mutableStateOf("") }
    var minutes by remember(meetingId) { mutableStateOf("") }
    var decisions by remember(meetingId) { mutableStateOf("") }
    var actions by remember(meetingId) { mutableStateOf<List<MtDraftAction>>(emptyList()) }
    var nextKey by remember(meetingId) { mutableLongStateOf(1L) }

    var saving by remember { mutableStateOf(false) }
    var publishing by remember { mutableStateOf(false) }
    var deleteConfirm by remember { mutableStateOf(false) }

    fun populate(d: JSONObject) {
        detail = d
        activeId = d.optInt("id")
        title = mtStr(d, "title")
        val odt = parseTime(mtStr(d, "starts"))?.atZoneSameInstant(ZoneId.systemDefault())
        if (odt != null) {
            startDate = odt.toLocalDate().toString()
            startTime = "%02d:%02d".format(odt.hour, odt.minute)
        }
        location = mtStr(d, "location")
        val nameObjs = d.optJSONArray("attendee_names")?.objs().orEmpty()
        attendees = if (nameObjs.isNotEmpty()) {
            nameObjs.map {
                val u = mtStr(it, "username")
                Hit("user", u, mtStr(it, "name").ifBlank { u }, "")
            }
        } else {
            mtStrList(d.optJSONArray("attendees")).map { Hit("user", it, it, "") }
        }
        guests = mtStr(d, "guests")
        agenda = mtStr(d, "agenda")
        minutes = mtStr(d, "minutes")
        decisions = mtStr(d, "decisions")
        var k = nextKey
        actions = d.optJSONArray("actions")?.objs().orEmpty().map { a ->
            MtDraftAction(
                key = k++,
                id = a.optInt("id").takeIf { it > 0 },
                title = mtStr(a, "title"),
                owner = mtStr(a, "owner"),
                ownerName = mtStr(a, "owner_name").ifBlank { mtStr(a, "owner") },
                due = mtStr(a, "due"),
                status = mtStr(a, "status").ifBlank { "open" },
                note = mtStr(a, "note"),
            )
        }
        nextKey = k
    }

    suspend fun loadOne(id: Int) {
        loading = true
        loadErr = null
        runCatching { Net.getObj("/app/api/meetings/$id") }
            .onSuccess { populate(it) }
            .onFailure { loadErr = it.message ?: "Could not load meeting." }
        loading = false
    }

    LaunchedEffect(meetingId) {
        if (meetingId != null) loadOne(meetingId)
    }

    val editable = activeId == null || detail?.optBoolean("mine") == true

    suspend fun saveMeeting(): Int? {
        if (title.trim().length < 2) {
            GToast.show("Meeting title is required.")
            return null
        }
        val startsIso = runCatching {
            ZonedDateTime.of(LocalDate.parse(startDate), LocalTime.parse(startTime), ZoneId.systemDefault()).toOffsetDateTime().toString()
        }.getOrNull()
        if (startsIso == null) {
            GToast.show("Date & time is required.")
            return null
        }
        val cleanActions = actions.filter { it.title.isNotBlank() }
        cleanActions.forEach { a ->
            if (a.owner.isBlank()) {
                GToast.show("Choose an owner for action \"${a.title.trim()}\".")
                return null
            }
        }
        val actsJson = JSONArray()
        cleanActions.forEach { a ->
            actsJson.put(
                JSONObject()
                    .apply { if (a.id != null) put("id", a.id) }
                    .put("title", a.title.trim())
                    .put("owner", a.owner.trim())
                    .apply { if (a.due.isNotBlank()) put("due", a.due) }
                    .put("status", a.status)
                    .put("note", a.note.trim()),
            )
        }
        val body = JSONObject()
            .apply { if (activeId != null) put("id", activeId) }
            .put("title", title.trim())
            .put("starts", startsIso)
            .put("location", location.trim())
            .put("attendees", JSONArray(attendees.map { it.key }))
            .put("guests", guests.trim())
            .put("agenda", agenda)
            .put("minutes", minutes)
            .put("decisions", decisions)
            .put("actions", actsJson)

        saving = true
        return try {
            val res = Net.put("/app/api/meetings", body)
            val savedId = res.optInt("id")
            GToast.show("Meeting saved")
            val fresh = Net.getObj("/app/api/meetings/$savedId")
            populate(fresh)
            onChanged()
            savedId
        } catch (e: Exception) {
            GToast.show(e.message ?: "Could not save meeting.")
            null
        } finally {
            saving = false
        }
    }

    val headerTitle = when {
        activeId == null -> "New meeting"
        editable -> title.ifBlank { "Edit meeting" }
        else -> detail?.let { mtStr(it, "title") }?.ifBlank { "Meeting minutes" } ?: "Meeting minutes"
    }
    val headerSub = detail?.let { d ->
        val st = if (mtStr(d, "status") == "published") "Published" else "Draft"
        "$st · Organiser: ${mtStr(d, "organiser_name").ifBlank { mtStr(d, "organiser") }}"
    } ?: "Agenda, minutes, decisions and action items"

    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Column(Modifier.fillMaxSize().background(G.p.bg).safeDrawingPadding()) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onDismiss) { Icon(Icons.Outlined.Close, "Close", tint = G.p.text) }
                Column(Modifier.weight(1f)) {
                    Text(headerTitle, style = G.text(18, FontWeight.Bold, G.p.text), maxLines = 1)
                    Text(headerSub, style = G.text(12, color = G.p.muted), maxLines = 1)
                }
            }

            Box(Modifier.weight(1f)) {
                when {
                    loading -> GSkeleton(6)
                    loadErr != null -> GError(loadErr ?: "Could not load meeting.") {
                        activeId?.let { id -> scope.launch { loadOne(id) } }
                    }
                    editable -> LazyColumn(
                        Modifier.fillMaxSize(),
                        contentPadding = PaddingValues(14.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        item {
                            GCard(Modifier.fillMaxWidth()) {
                                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                    GField("Title *", title, { title = it }, "e.g. Weekly Operations Review")
                                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                        GDateButton("Date *", startDate, { startDate = it }, modifier = Modifier.weight(1f))
                                        GTimeButton("Time *", startTime, { startTime = it })
                                    }
                                    GField("Location / room", location, { location = it }, "Boardroom, site office or online")
                                    GPersonPicker("Attendees", attendees, { attendees = it }, placeholder = "Add attendee…")
                                    GField("External guests", guests, { guests = it }, "Names or companies of external participants")
                                }
                            }
                        }

                        item {
                            GCard(Modifier.fillMaxWidth()) {
                                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                    GField("Agenda", agenda, { agenda = it }, "Topics to cover…", lines = 3)
                                    GField("Minutes / notes", minutes, { minutes = it }, "Key discussion points…", lines = 5)
                                    GField("Decisions", decisions, { decisions = it }, "What was agreed…", lines = 3)
                                }
                            }
                        }

                        item {
                            GSection("Action items", actions.size) {
                                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                                    GButton("Add action", small = true, icon = Icons.Outlined.Add) {
                                        actions = actions + MtDraftAction(nextKey++, null, "", "", "", "", "open", "")
                                    }
                                }
                                Spacer(Modifier.height(8.dp))
                                if (actions.isEmpty()) {
                                    GFaint("No action items yet. Add one to assign follow-ups.")
                                } else {
                                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                        actions.forEachIndexed { idx, row ->
                                            GCard(Modifier.fillMaxWidth(), padding = PaddingValues(12.dp)) {
                                                Row(verticalAlignment = Alignment.CenterVertically) {
                                                    GField("Action ${idx + 1}", row.title, { v ->
                                                        actions = actions.mapIndexed { i, x -> if (i == idx) x.copy(title = v) else x }
                                                    }, "Action item…", modifier = Modifier.weight(1f))
                                                    Spacer(Modifier.width(4.dp))
                                                    IconButton(onClick = { actions = actions.filterIndexed { i, _ -> i != idx } }) {
                                                        Icon(Icons.Outlined.Delete, "Remove action", tint = G.p.muted)
                                                    }
                                                }
                                                Spacer(Modifier.height(8.dp))
                                                val ownerHit = if (row.owner.isNotBlank()) listOf(Hit("user", row.owner, row.ownerName.ifBlank { row.owner }, "")) else emptyList()
                                                GPersonPicker("Owner", ownerHit, { hits ->
                                                    val h = hits.firstOrNull()
                                                    actions = actions.mapIndexed { i, x ->
                                                        if (i == idx) x.copy(owner = h?.key ?: "", ownerName = h?.label ?: "") else x
                                                    }
                                                }, single = true, placeholder = "Owner…")
                                                Spacer(Modifier.height(8.dp))
                                                GDateButton("Due date", row.due, { d ->
                                                    actions = actions.mapIndexed { i, x -> if (i == idx) x.copy(due = d) else x }
                                                }, allowClear = true)
                                                Spacer(Modifier.height(8.dp))
                                                GChoice("Status", MT_ACT_STATUSES, row.status) { st ->
                                                    actions = actions.mapIndexed { i, x -> if (i == idx) x.copy(status = st) else x }
                                                }
                                                Spacer(Modifier.height(8.dp))
                                                GField("Note", row.note, { nt ->
                                                    actions = actions.mapIndexed { i, x -> if (i == idx) x.copy(note = nt) else x }
                                                }, "Optional note…")
                                            }
                                        }
                                    }
                                }
                            }
                        }

                        item { Spacer(Modifier.height(24.dp)) }
                    }
                    detail != null -> {
                        val d = detail!!
                        val mActions = d.optJSONArray("actions")?.objs().orEmpty()
                        val attNames = d.optJSONArray("attendee_names")?.objs().orEmpty()
                        val attUsernames = mtStrList(d.optJSONArray("attendees"))
                        LazyColumn(
                            Modifier.fillMaxSize(),
                            contentPadding = PaddingValues(14.dp),
                            verticalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            item {
                                GCard(Modifier.fillMaxWidth()) {
                                    KvRow("Date & time", mtFmtTime(mtStr(d, "starts")))
                                    KvRow("Location", mtStr(d, "location").ifBlank { "—" })
                                    KvRow("Organiser", mtStr(d, "organiser_name").ifBlank { mtStr(d, "organiser") })
                                    KvRow("Status", if (mtStr(d, "status") == "published") "Published" else "Draft")
                                }
                            }
                            if (attNames.isNotEmpty() || attUsernames.isNotEmpty()) {
                                item {
                                    GSection("Attendees") {
                                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                            if (attNames.isNotEmpty()) {
                                                attNames.forEach { p ->
                                                    GBadge(mtStr(p, "name").ifBlank { mtStr(p, "username") }, Tone.Neutral)
                                                }
                                            } else {
                                                attUsernames.forEach { u -> GBadge(u, Tone.Neutral) }
                                            }
                                        }
                                    }
                                }
                            }
                            mtStr(d, "guests").takeIf { it.isNotBlank() }?.let { g ->
                                item { GSection("External guests") { Text(g, style = G.text(14, color = G.p.text)) } }
                            }
                            mtStr(d, "agenda").takeIf { it.isNotBlank() }?.let { ag ->
                                item { GSection("Agenda") { Text(ag, style = G.text(14, color = G.p.text)) } }
                            }
                            mtStr(d, "minutes").takeIf { it.isNotBlank() }?.let { mn ->
                                item { GSection("Minutes") { Text(mn, style = G.text(14, color = G.p.text)) } }
                            }
                            mtStr(d, "decisions").takeIf { it.isNotBlank() }?.let { dc ->
                                item { GSection("Decisions") { Text(dc, style = G.text(14, color = G.p.text)) } }
                            }
                            item {
                                GSection("Action items", mActions.size) {
                                    if (mActions.isEmpty()) {
                                        GFaint("No action items recorded.")
                                    } else {
                                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                            mActions.forEach { a ->
                                                val st = mtStr(a, "status")
                                                val ov = a.optBoolean("overdue") && st == "open"
                                                val tone = when {
                                                    st == "done" -> Tone.Ok
                                                    ov -> Tone.Crit
                                                    st == "dropped" -> Tone.Neutral
                                                    else -> Tone.Info
                                                }
                                                GCard(Modifier.fillMaxWidth(), padding = PaddingValues(12.dp)) {
                                                    GBadge(st.ifBlank { "open" }, tone)
                                                    Spacer(Modifier.height(4.dp))
                                                    Text(mtStr(a, "title"), style = G.text(14, FontWeight.SemiBold, G.p.text))
                                                    val meta = listOfNotNull(
                                                        "Owner: ${mtStr(a, "owner_name").ifBlank { mtStr(a, "owner") }}",
                                                        mtStr(a, "due").takeIf { it.isNotBlank() }?.let { "Due: $it" },
                                                    )
                                                    Text(meta.joinToString(" · "), style = G.text(12, color = G.p.muted))
                                                    mtStr(a, "note").takeIf { it.isNotBlank() }?.let { nt ->
                                                        Spacer(Modifier.height(2.dp))
                                                        GFaint(nt)
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                GToastHost(Modifier.align(Alignment.BottomCenter))
            }

            // Footer bar
            Row(
                Modifier.fillMaxWidth().background(G.p.card).border(1.dp, G.p.line).padding(horizontal = 14.dp, vertical = 10.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (editable && !loading) {
                    if (activeId != null && mtStr(detail ?: JSONObject(), "status") == "draft") {
                        GButton("Delete", small = true, icon = Icons.Outlined.Delete) {
                            if (!saving && !publishing) deleteConfirm = true
                        }
                    }
                    Spacer(Modifier.weight(1f))
                    GButton("Close", small = true) { if (!saving && !publishing) onDismiss() }
                    GButton(if (saving) "Saving…" else "Save", small = true, icon = Icons.Outlined.Check) {
                        if (!saving && !publishing) scope.launch { saveMeeting() }
                    }
                    val pubLabel = when {
                        publishing -> "Publishing…"
                        mtStr(detail ?: JSONObject(), "status") == "published" -> "Re-publish"
                        else -> "Publish"
                    }
                    GButton(pubLabel, small = true, primary = true, icon = Icons.Outlined.Send) {
                        if (saving || publishing) return@GButton
                        publishing = true
                        scope.launch {
                            try {
                                val id = saveMeeting()
                                if (id != null) {
                                    Net.post("/app/api/meetings/$id/publish")
                                    GToast.show("Minutes published")
                                    val fresh = Net.getObj("/app/api/meetings/$id")
                                    populate(fresh)
                                    onChanged()
                                }
                            } catch (e: Exception) {
                                GToast.show(e.message ?: "Could not publish meeting.")
                            } finally {
                                publishing = false
                            }
                        }
                    }
                } else {
                    Spacer(Modifier.weight(1f))
                    GButton("Close", onClick = onDismiss)
                }
            }
        }
    }

    if (deleteConfirm && activeId != null) {
        GConfirm(
            title = "Delete draft meeting",
            text = "Delete draft meeting ${title.ifBlank { "Untitled" }}? This cannot be undone.",
            confirm = "Delete",
            danger = true,
            onDismiss = { deleteConfirm = false },
            onConfirm = {
                val id = activeId ?: return@GConfirm
                deleteConfirm = false
                scope.launch {
                    runCatching { Net.delete("/app/api/meetings/$id") }
                        .onSuccess { GToast.show("Draft deleted"); onChanged(); onDismiss() }
                        .onFailure { GToast.show(it.message ?: "Could not delete draft.") }
                }
            },
        )
    }
}
