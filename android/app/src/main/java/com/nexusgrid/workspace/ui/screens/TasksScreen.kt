package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.TaskAlt
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit

// Native version of the dashboard's Tasks & boards (frontend/src/pages/Tasks.tsx). Backend: tasks.py (Vikunja, signed in as the person)
// GET /app/api/tasks/overview, GET /project/{id}, POST /task {project_id,title}, POST /task/{id} {title,desc,done,due|clear_due,priority,bucket_id+view},
// DELETE /task/{id}, POST /project {title}, GET /people?q=, POST /project/{id}/share {username,right}, POST /assist {text,mode}.
// Opens ?p=<project>&v=board|list, ?l=today|late like the web page. Board columns: move a task from its editor ("Column").
private val PRI = listOf("None", "Low", "Medium", "High", "Urgent", "Critical")
private val ZONE: ZoneId get() = ZoneId.systemDefault()
private fun dueDate(t: JSONObject) = t.optString("due").takeIf { it.isNotBlank() && it != "null" }?.let { runCatching { Instant.parse(it).atZone(ZONE) }.getOrNull() ?: parseTime(it)?.atZoneSameInstant(ZONE) }
private fun late(t: JSONObject) = !t.optBoolean("done") && dueDate(t)?.toInstant()?.isBefore(Instant.now()) == true
private fun dueTxt(t: JSONObject): String? = dueDate(t)?.let { d ->
    when (ChronoUnit.DAYS.between(LocalDate.now(), d.toLocalDate())) { 0L -> "Today"; 1L -> "Tomorrow"; -1L -> "Yesterday"; else -> d.format(DateTimeFormatter.ofPattern("d MMM")) } }
private fun q(path: String, k: String) = Regex("[?&]$k=([^&]*)").find(path)?.groupValues?.get(1)

@Composable
private fun TaskRow(t: JSONObject, showProject: Boolean, onOpen: () -> Unit, onToggle: () -> Unit) {
    val done = t.optBoolean("done")
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable(onClick = onOpen).padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(48.dp).clip(CircleShape).clickable(onClick = onToggle), contentAlignment = Alignment.Center) {
            Box(Modifier.size(24.dp).clip(CircleShape).background(if (done) toneColor(Tone.Ok) else G.p.line), contentAlignment = Alignment.Center) {
                if (done) Text("✓", style = G.text(13, FontWeight.Bold, Color.White)) else Box(Modifier.size(18.dp).clip(CircleShape).background(G.p.card))
            }
        }
        Spacer(Modifier.width(4.dp))
        Column(Modifier.weight(1f)) {
            Text(t.optString("title"), style = G.text(14, FontWeight.Medium, if (done) G.p.muted else G.p.text).copy(textDecoration = if (done) TextDecoration.LineThrough else null))
            val sub = listOfNotNull(t.optString("desc").lineSequence().firstOrNull()?.take(90)?.takeIf { it.isNotBlank() },
                if (showProject) t.optString("project").takeIf { it.isNotBlank() } else null).joinToString(" · ")
            if (sub.isNotBlank()) Text(sub, style = G.text(12, color = G.p.muted), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        val pri = t.optInt("priority")
        if (pri >= 3) { GBadge(PRI[pri.coerceIn(0, 5)], if (pri >= 4) Tone.Crit else Tone.Warn); Spacer(Modifier.width(4.dp)) }
        dueTxt(t)?.let { GBadge(it, if (late(t)) Tone.Crit else Tone.Neutral) }
    }
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun TasksScreen(path: String, nav: NativeNav) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var pid by remember { mutableIntStateOf(q(path, "p")?.toIntOrNull() ?: 0) }
    var board by remember { mutableStateOf(q(path, "v") == "board") }
    var smart by remember { mutableStateOf(q(path, "l") ?: "all") }
    val ov = rememberLoad(every = 60_000) { Net.getObj("/app/api/tasks/overview") }
    val pd = rememberLoad(key = pid) { if (pid > 0) Net.getObj("/app/api/tasks/project/$pid") else null }
    var title by remember { mutableStateOf("") }; var sel by remember { mutableStateOf<JSONObject?>(null) }; var showDone by remember { mutableStateOf(false) }
    var newProj by remember { mutableStateOf(false) }
    val refresh = { ov.reload(); pd.reload() }
    fun save(id: Int, b: JSONObject) = scope.launch { runCatching { Net.post("/app/api/tasks/task/$id", b) }.onFailure { GToast.show(it.message ?: "Failed") }; refresh() }
    val o = ov.value
    val projects = o?.optJSONArray("projects")?.objs().orEmpty(); val all = o?.optJSONArray("tasks")?.objs().orEmpty()
    val counts = o?.optJSONObject("counts") ?: JSONObject()
    val p = pd.value
    GPage("Tasks & boards", p?.optString("title")?.takeIf { pid > 0 } ?: "${counts.optInt("open")} open · ${counts.optInt("late")} overdue · ${counts.optInt("today")} due today",
        Icons.Outlined.TaskAlt, Color(0xFF5AC8FA) to Color(0xFF007AFF), onBack = nav::back,
        actions = { GButton("Open in Vikunja", small = true) { openLink(ctx, nav, "https://tasks.example.com/") } }) {
        when {
            o == null && ov.error != null -> GError(ov.error, ov.reload)
            o == null -> GSkeleton(3)
            else -> PullToRefreshBox(ov.loading, refresh, Modifier.fillMaxSize()) {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    item {
                        val chip = @Composable { label: String, on: Boolean, click: () -> Unit ->
                            Box(
                                Modifier.defaultMinSize(minHeight = 48.dp).clip(RoundedCornerShape(50))
                                    .background(if (on) G.p.accent else G.p.card).clickable(onClick = click)
                                    .padding(horizontal = 14.dp, vertical = 8.dp),
                                contentAlignment = Alignment.Center,
                            ) {
                                Text(label, style = G.text(13, FontWeight.Medium, if (on) Color.White else G.p.text))
                            }
                        }
                        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            chip("My tasks ${counts.optInt("open")}", pid == 0 && smart == "all") { pid = 0; smart = "all" }
                            chip("Due today ${counts.optInt("today")}", pid == 0 && smart == "today") { pid = 0; smart = "today" }
                            chip("Overdue ${counts.optInt("late")}", pid == 0 && smart == "late") { pid = 0; smart = "late" }
                            projects.forEach { pr -> chip((if (pr.optInt("parent") > 0 && projects.any { it.optInt("id") == pr.optInt("parent") }) "↳ " else "") + pr.optString("title") +
                                (if (!pr.optBoolean("mine", true)) " · ${pr.optString("owner")}" else ""), pid == pr.optInt("id")) { pid = pr.optInt("id") } }
                            chip("＋ New project", false) { newProj = true }
                        }
                    }
                    item {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            GField("", title, { title = it.take(250) }, if (pid > 0) "Add a task to ${p?.optString("title") ?: "this project"}…" else "Add a task to your Inbox…", modifier = Modifier.weight(1f))
                            GButton("Add", primary = true, icon = Icons.Outlined.Add) {
                                val pr = if (pid > 0) pid else projects.firstOrNull()?.optInt("id") ?: 0
                                if (title.isBlank() || pr == 0) return@GButton
                                scope.launch { runCatching { Net.post("/app/api/tasks/task", JSONObject().put("project_id", pr).put("title", title)) }
                                    .onSuccess { title = "" }.onFailure { GToast.show(it.message ?: "Failed") }; refresh() }
                            }
                        }
                    }
                    if (pid == 0) {
                        val today = LocalDate.now()
                        val list = all.filter { when (smart) { "late" -> late(it); "today" -> dueDate(it)?.toLocalDate() == today; else -> true } }
                        val groups = if (smart == "all") listOf("Overdue" to list.filter { late(it) }, "Today" to list.filter { !late(it) && dueDate(it)?.toLocalDate() == today },
                            "Upcoming" to list.filter { !late(it) && (dueDate(it)?.toLocalDate()?.isAfter(today) == true) }, "No date" to list.filter { dueDate(it) == null })
                            else listOf((if (smart == "late") "Overdue" else "Due today") to list)
                        groups.filter { it.second.isNotEmpty() }.forEach { (g, ts) ->
                            item(key = "g-$g") { GSection(g, ts.size) { ts.forEach { t -> TaskRow(t, true, { sel = t }) { save(t.optInt("id"), JSONObject().put("done", !t.optBoolean("done"))) } } } }
                        }
                        if (list.isEmpty()) item { GEmpty("Nothing here. Add a task above — or enjoy the quiet.") }
                    } else if (p == null) item { if (pd.error != null) GError(pd.error, pd.reload) else GSkeleton(2) }
                    else {
                        item {
                            FlowRow(
                                Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                                itemVerticalAlignment = Alignment.CenterVertically,
                            ) {
                                GSegmented(listOf("list" to "List", "board" to "Board"), if (board) "board" else "list") { board = it == "board" }
                                GSwitch("Done", showDone) { showDone = it }
                            }
                        }
                        val tasks = p.optJSONArray("tasks")?.objs().orEmpty()
                        if (!board) item {
                            GCard(Modifier.fillMaxWidth()) {
                                val shown = tasks.filter { showDone || !it.optBoolean("done") }.sortedBy { it.optBoolean("done") }
                                if (shown.isEmpty()) GFaint("No open tasks in this project.")
                                shown.forEach { t -> TaskRow(t, false, { sel = t }) { save(t.optInt("id"), JSONObject().put("done", !t.optBoolean("done"))) } }
                            }
                        } else item {
                            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                p.optJSONArray("buckets")?.objs().orEmpty().forEach { b ->
                                    val bt = b.optJSONArray("tasks")?.objs().orEmpty().filter { showDone || !it.optBoolean("done") }
                                    GCard(Modifier.width(260.dp)) {
                                        Row { Text(b.optString("title"), style = G.text(14, FontWeight.SemiBold, G.p.text), modifier = Modifier.weight(1f)); GFaint("${bt.size}") }
                                        Spacer(Modifier.height(6.dp))
                                        bt.forEach { t ->
                                            Column(Modifier.fillMaxWidth().padding(vertical = 4.dp).clip(RoundedCornerShape(12.dp)).background(G.p.bg).clickable { sel = t }.padding(10.dp)) {
                                                Text(t.optString("title"), style = G.text(13, FontWeight.Medium, if (t.optBoolean("done")) G.p.muted else G.p.text))
                                                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                                    if (t.optInt("priority") >= 3) GBadge(PRI[t.optInt("priority").coerceIn(0, 5)], Tone.Warn)
                                                    dueTxt(t)?.let { GBadge(it, if (late(t)) Tone.Crit else Tone.Neutral) }
                                                }
                                            }
                                        }
                                        if (bt.isEmpty()) GFaint("Empty")
                                    }
                                }
                            }
                        }
                        item { ShareBox(pid, p.optJSONArray("shared")?.objs().orEmpty(), pd.reload) }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
    sel?.let { t -> TaskEditor(t, p?.takeIf { pid > 0 && pid == t.optInt("project_id") }, onDismiss = { sel = null }, onSave = { b -> sel = null; save(t.optInt("id"), b) },
        onDelete = { sel = null; scope.launch { runCatching { Net.delete("/app/api/tasks/task/${t.optInt("id")}") }.onFailure { GToast.show(it.message ?: "Failed") }; refresh() } }) }
    if (newProj) {
        var name by remember { mutableStateOf("") }
        GDialog("New project", { newProj = false }, footer = {
            GButton("Cancel") { newProj = false }
            GButton("Create", primary = true) { if (name.isBlank()) return@GButton; newProj = false
                scope.launch { runCatching { Net.post("/app/api/tasks/project", JSONObject().put("title", name.trim())) }.onSuccess { pid = it.optInt("id") }.onFailure { GToast.show(it.message ?: "Failed") }; refresh() } }
        }) { GField("Name of the new project", name, { name = it.take(120) }) }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TaskEditor(t: JSONObject, project: JSONObject?, onDismiss: () -> Unit, onSave: (JSONObject) -> Unit, onDelete: () -> Unit) {
    val scope = rememberCoroutineScope()
    val due0 = dueDate(t)
    var title by remember { mutableStateOf(t.optString("title")) }; var desc by remember { mutableStateOf(t.optString("desc")) }
    var dd by remember { mutableStateOf(due0?.toLocalDate()?.toString() ?: "") }; var tt by remember { mutableStateOf(due0?.toLocalTime()?.toString()?.take(5) ?: "17:00") }
    var pri by remember { mutableStateOf(t.optInt("priority").toString()) }; var ai by remember { mutableStateOf(false) }; var ask by remember { mutableStateOf(false) }
    val buckets = project?.optJSONArray("buckets")?.objs().orEmpty()
    var bucket by remember { mutableStateOf(t.optInt("bucket_id").toString()) }
    GDialog("Task ${t.optString("ref")}", onDismiss, footer = {
        GButton("Delete", small = true) { ask = true }
        GButton(if (t.optBoolean("done")) "Reopen" else "Done", small = true) { onSave(JSONObject().put("done", !t.optBoolean("done"))) }
        GButton("Save", primary = true) {
            if (title.isBlank()) return@GButton
            val b = JSONObject().put("title", title).put("desc", desc).put("priority", pri.toInt())
            if (dd.isNotBlank()) runCatching { b.put("due", LocalDateTime.of(LocalDate.parse(dd), LocalTime.parse(tt)).atZone(ZoneId.systemDefault()).toInstant().toString()) }
            else if (due0 != null) b.put("clear_due", true)
            if (bucket != t.optInt("bucket_id").toString() && project != null) b.put("bucket_id", bucket.toInt()).put("view", project.optInt("view"))
            onSave(b)
        }
    }) {
        GField("Title", title, { title = it.take(250) })
        GField("Notes", desc, { desc = it.take(8000) }, lines = 5)
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
            itemVerticalAlignment = Alignment.CenterVertically,
        ) {
            GFaint("Tidy with AI:")
            listOf("clear" to "Clearer", "steps" to "Steps", "short" to "Shorter").forEach { (m, l) ->
                GButton(if (ai) "…" else l, small = true) {
                    if (ai || desc.trim().length < 3) return@GButton; ai = true
                    scope.launch { runCatching { Net.post("/app/api/tasks/assist", JSONObject().put("text", desc).put("mode", m)) }.onSuccess { r -> r.optString("text").takeIf { it.isNotBlank() }?.let { desc = it } }
                        .onFailure { GToast.show("The assistant is busy — try again") }; ai = false }
                }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            GDateButton("Due", dd, { dd = it }, allowClear = true, modifier = Modifier.weight(1f))
            if (dd.isNotBlank()) GTimeButton("", tt, { tt = it }, Modifier.weight(1f))
        }
        GChoice("Priority", PRI.mapIndexed { i, s -> i.toString() to s }, pri) { pri = it }
        if (buckets.isNotEmpty()) GChoice("Column", buckets.map { it.optInt("id").toString() to it.optString("title") }, bucket) { bucket = it }
        t.optJSONArray("people")?.objs()?.takeIf { it.isNotEmpty() }?.let { GFaint("Assigned: " + it.joinToString(", ") { x -> x.optString("name") }) }
    }
    if (ask) GConfirm("Delete this task?", "“${t.optString("title")}” is removed for everyone in the project.", "Delete", danger = true, onDismiss = { ask = false }) { ask = false; onDelete() }
}

@Composable
private fun ShareBox(pid: Int, shared: List<JSONObject>, reload: () -> Unit) {
    val scope = rememberCoroutineScope()
    var q by remember { mutableStateOf("") }; var hits by remember { mutableStateOf(listOf<JSONObject>()) }
    LaunchedEffect(q) {
        if (q.trim().length < 2) { hits = emptyList(); return@LaunchedEffect }
        delay(250)
        hits = runCatching { JSONArray(Net.get("/app/api/tasks/people?q=" + java.net.URLEncoder.encode(q.trim(), "UTF-8"))).objs() }.getOrDefault(emptyList())
    }
    GSection("Shared with", shared.size) {
        if (shared.isEmpty()) GFaint("Only you.")
        shared.forEach { u -> GRow(u.optString("name"), when (u.optInt("right")) { 0 -> "can view"; 1 -> "can edit"; else -> "admin" }) }
        Spacer(Modifier.height(6.dp))
        GSearch(q, { q = it }, "Add a person…", Modifier.fillMaxWidth())
        hits.forEach { u ->
            GRow(u.optString("name"), u.optString("title").ifBlank { u.optString("username") }, trailing = {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf(0 to "View", 1 to "Edit").forEach { (r, l) ->
                        GButton(l, small = true, primary = r == 1) {
                            scope.launch { runCatching { Net.post("/app/api/tasks/project/$pid/share", JSONObject().put("username", u.optString("username")).put("right", r)) }
                                .onSuccess { GToast.show("Shared with ${u.optString("name")}"); q = "" }.onFailure { GToast.show(it.message ?: "Failed") }; reload() }
                        }
                    }
                }
            })
        }
    }
}
