package com.nexusgrid.workspace.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ConfirmationNumber
import androidx.compose.material.icons.outlined.Checklist
import androidx.compose.material.icons.outlined.Insights
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.ConfirmationNumber
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.Downloads
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.time.LocalDate

// Native version of the dashboard's Tickets & tasks (frontend/src/pages/Tickets.tsx) — the Ticket system (Zammad) through the dash-tickets
// bridge at /app/svc/tickets/api/…: me (templates, task templates, states, priorities), list?scope&q, t/{id}, t/{id}/reply {body, internal},
// t/{id}/update {state}, t/{id}/done, t/{id}/reopen, new {template, fields, title, body, to}, tasks, task {to,title,body,due,priority,checklist},
// people, charts?days. Opens ?v=tickets|tasks|insights, ?t=<id>, ?new=ticket|task, ?to=<login>, ?tpl=<id> like the web page.
private const val T = "/app/svc/tickets/api/"
private fun stTone(s: String) = when (s) { "new" -> Tone.Info; "open" -> Tone.Warn; "closed" -> Tone.Ok; else -> Tone.Neutral }
private fun qp(path: String, k: String) = Regex("[?&]$k=([^&]*)").find(path)?.groupValues?.get(1)?.let { java.net.URLDecoder.decode(it, "UTF-8") }
private fun strs(a: JSONArray?) = a?.let { x -> (0 until x.length()).map { x.optString(it) } }.orEmpty()

@Composable
fun TicketsScreen(path: String, nav: NativeNav) {
    var v by remember { mutableStateOf(qp(path, "v") ?: "tickets") }
    var sel by remember { mutableIntStateOf(qp(path, "t")?.toIntOrNull() ?: 0) }
    var newWhat by remember { mutableStateOf(qp(path, "new")) }
    val me = rememberLoad { Net.getObj(T + "me") }
    val m = me.value
    BackHandler(enabled = sel > 0) { sel = 0 }
    GPage("Tickets & tasks", "Ticket system — ask IT or HR for anything, and keep track of tasks", Icons.Outlined.ConfirmationNumber, Color(0xFF64D2FF) to Color(0xFF5E5CE6),
        onBack = { if (sel > 0) sel = 0 else nav.back() },
        actions = {   // the web's two header buttons
            GButton("Send a task", small = true, icon = Icons.AutoMirrored.Outlined.Send) { newWhat = "task" }
            GButton("New ticket", small = true, primary = true, icon = Icons.Outlined.Add) { newWhat = "ticket" } }) {
        when {
            m == null && me.error != null -> GError(me.error, me.reload)
            m == null -> GSkeleton(4)
            !m.optBoolean("ok", true) -> Column(Modifier.padding(14.dp)) { GCard(Modifier.fillMaxWidth()) { GFaint(m.optString("error").ifBlank { "The ticket system is not reachable right now." }) } }
            sel > 0 -> Thread(sel, m) { sel = 0 }
            else -> Column(Modifier.fillMaxSize()) {
                GSectionTabs(listOf(GTab("tickets", "Tickets", Icons.Outlined.ConfirmationNumber), GTab("tasks", "Tasks", Icons.Outlined.Checklist), GTab("insights", "Insights", Icons.Outlined.Insights)), v, Modifier.padding(bottom = 6.dp)) { v = it }
                when (v) { "tasks" -> TaskBoard(); "insights" -> Insights(); else -> TicketList(m) { sel = it } }
            }
        }
    }
    if (m != null) when (newWhat) {
        "ticket" -> NewTicket(m, qp(path, "tpl"), onClose = { newWhat = null }) { id -> newWhat = null; v = "tickets"; sel = id }
        "task" -> NewTask(m, qp(path, "to") ?: "", onClose = { newWhat = null }) { newWhat = null; v = "tasks" }
    }
}

@Composable
private fun TicketList(me: JSONObject, open: (Int) -> Unit) {
    val agent = me.optBoolean("agent")
    var scope by remember { mutableStateOf(if (agent) "open" else "mine") }; var state by remember { mutableStateOf("active") }; var q by remember { mutableStateOf("") }
    var debounced by remember { mutableStateOf("") }
    LaunchedEffect(q) { delay(if (q.isBlank()) 0 else 300); debounced = q }
    val list = rememberLoad(key = scope + "|" + debounced, every = 60_000) { Net.getObj(T + "list?scope=$scope" + if (debounced.isNotBlank()) "&q=" + URLEncoder.encode(debounced, "UTF-8") else "").optJSONArray("tickets")?.objs().orEmpty() }
    val shown = list.value.orEmpty().filter { t -> state == "all" || (if (state == "active") t.optString("state") !in setOf("closed", "merged", "removed") else t.optString("state") == "closed") }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(horizontal = 14.dp, vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        item { GSearch(q, { q = it }, "Search tickets…", Modifier.fillMaxWidth()) }
        if (agent) item { GSegmented(listOf("mine" to "Mine", "open" to "Open", "unassigned" to "Unassigned", "all" to "All"), scope) { scope = it } }
        item { GSegmented(listOf("active" to "Active", "closed" to "Closed", "all" to "All"), state) { state = it } }
        when {
            list.value == null && list.error != null -> item { GError(list.error!!, list.reload) }
            list.value == null -> item { GSkeleton(4) }
            shown.isEmpty() -> item { GEmpty("No tickets here.") }
        }
        items(shown, key = { it.optInt("id") }) { t ->
            GCard(Modifier.fillMaxWidth(), onClick = { open(t.optInt("id")) }) {
                Row(verticalAlignment = Alignment.Top) { Text(t.optString("title"), style = G.text(14, FontWeight.SemiBold, G.p.text), modifier = Modifier.weight(1f)); GBadge(t.optString("state"), stTone(t.optString("state"))) }
                GFaint("#${t.optString("number")} · ${t.optString("customer")}" + (t.optString("owner").takeIf { it.isNotBlank() }?.let { " → $it" } ?: "") + " · " + agoAny(t.opt("updated")))
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    t.optString("group").takeIf { it.isNotBlank() }?.let { GBadge(it) }
                    t.optString("priority").takeIf { it.isNotBlank() && !it.startsWith("2") }?.let { GBadge(it, Tone.Warn) }
                    strs(t.optJSONArray("tags")).take(3).forEach { GBadge(it) }
                }
            }
        }
        item { Spacer(Modifier.height(80.dp)) }
    }
}

@Composable
private fun Thread(id: Int, me: JSONObject, close: () -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val d = rememberLoad(key = id) { Net.getObj(T + "t/$id") }
    var text by remember { mutableStateOf("") }; var internal by remember { mutableStateOf(false) }; var busy by remember { mutableStateOf(false) }
    val listState = rememberLazyListState()
    fun act(a: String, body: JSONObject = JSONObject(), ok: String = "Done") = scope.launch { runCatching { Net.post(T + "t/$id/$a", body) }.onSuccess { GToast.show(ok) }.onFailure { GToast.show(it.message ?: "Failed") }; d.reload() }
    val v = d.value
    when {
        v == null && d.error != null -> GError(d.error, d.reload)
        v == null -> GSkeleton(4)
        else -> {
            val t = v.optJSONObject("ticket") ?: JSONObject(); val msgs = v.optJSONArray("messages")?.objs().orEmpty(); val closed = t.optString("state") in setOf("closed", "merged")
            LaunchedEffect(msgs.size) { if (msgs.isNotEmpty()) listState.scrollToItem(msgs.size) }
            Column(Modifier.fillMaxSize().imePadding()) {
                LazyColumn(Modifier.weight(1f).fillMaxWidth(), state = listState, contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    item {
                        GCard(Modifier.fillMaxWidth()) {
                            Row(verticalAlignment = Alignment.Top) {
                                Text(t.optString("title"), style = G.text(16, FontWeight.Bold, G.p.text), modifier = Modifier.weight(1f)); GBadge(t.optString("state"), stTone(t.optString("state")))
                            }
                            GFaint("#${t.optString("number")} · ${t.optString("group")} · opened ${agoAny(t.opt("created"))} by ${t.optString("customer")}" + (t.optString("owner").takeIf { it.isNotBlank() }?.let { " · with $it" } ?: ""))
                            Spacer(Modifier.height(6.dp))
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                GButton("‹ List", small = true, onClick = close)
                                if (!closed) GButton("Mark solved", small = true) { act("done") } else GButton("Reopen", small = true) { act("reopen") }
                            }
                            if (me.optBoolean("agent") && !closed) {
                                Spacer(Modifier.height(6.dp))
                                GChoice("Status", strs(me.optJSONArray("states")).filter { it !in setOf("merged", "removed") && (it != "new" || t.optString("state") == "new") }.map { it to it }, t.optString("state")) { s ->
                                    act("update", JSONObject().put("state", s), "Status: $s") }
                            }
                        }
                    }
                    items(msgs, key = { it.optInt("id") }) { mm ->
                        val from = mm.optString("from").replace(Regex("<.*>"), "").trim()
                        val mine = mm.optString("from").contains(me.optString("name"), true) || (mm.optString("sender") == "Customer" && !me.optBoolean("agent"))
                        Box(Modifier.fillMaxWidth(), contentAlignment = if (mine) Alignment.CenterEnd else Alignment.CenterStart) {
                            Column(Modifier.fillMaxWidth(.9f).clip(RoundedCornerShape(16.dp)).background(when { mm.optBoolean("internal") -> Color(0x33FF9F0A); mine -> G.p.accent.copy(alpha = .18f); else -> G.p.card }).padding(12.dp)) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Text(from, style = G.text(13, FontWeight.SemiBold, G.p.text), modifier = Modifier.weight(1f))
                                    if (mm.optBoolean("internal")) GBadge("internal note", Tone.Warn)
                                }
                                GFaint(agoAny(mm.opt("time")))
                                Spacer(Modifier.height(4.dp))
                                Text(mm.optString("text"), style = G.text(14, color = G.p.text))
                                mm.optJSONArray("files")?.objs()?.forEach { f ->
                                    GButton("📎 ${f.optString("name")}", small = true) { Downloads.fetch(ctx, "/app/svc/tickets/" + f.optString("url").removePrefix("/tickets/").removePrefix("/"), f.optString("name"))?.let { GToast.show(it) } }
                                }
                            }
                        }
                    }
                }
                if (!me.optBoolean("readonly")) Column(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 8.dp)) {
                    GField("", text, { text = it }, if (closed) "Write to reopen this ticket…" else "Write a reply…", lines = 3)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        if (me.optBoolean("agent")) Box(Modifier.weight(1f)) { GSwitch("Internal note (only IT sees it)", internal) { internal = it } } else Spacer(Modifier.weight(1f))
                        GButton(if (busy) "Sending…" else "Send", primary = true, icon = Icons.AutoMirrored.Outlined.Send) {
                            if (busy || text.isBlank()) return@GButton; busy = true
                            scope.launch { runCatching { Net.post(T + "t/$id/reply", JSONObject().put("body", text).put("internal", internal)) }.onSuccess { text = ""; GToast.show("Reply sent") }.onFailure { GToast.show(it.message ?: "Failed") }; busy = false; d.reload() }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun PersonPick(label: String, value: String, onChange: (String) -> Unit) {
    val people = rememberLoad { Net.getObj(T + "people").optJSONArray("people")?.objs().orEmpty() }
    var q by remember { mutableStateOf("") }
    val who = people.value?.firstOrNull { it.optString("login") == value }
    Text(label, style = G.text(13, FontWeight.Medium, G.p.muted))
    if (who != null) GRow(who.optString("name"), who.optString("dept"), leading = { GAvatar(who.optString("name"), who.optString("login"), null, 32.dp) }, trailing = { GButton("Change", small = true) { onChange("") } })
    else {
        GSearch(q, { q = it }, "Type a name or department…", Modifier.fillMaxWidth())
        if (q.isNotBlank()) people.value.orEmpty().filter { (it.optString("name") + " " + it.optString("login") + " " + it.optString("dept")).contains(q.trim(), true) }.take(8).forEach { p ->
            GRow(p.optString("name"), p.optString("dept"), onClick = { onChange(p.optString("login")); q = "" }, leading = { GAvatar(p.optString("name"), p.optString("login"), null, 30.dp) }) }
    }
}

@Composable
private fun NewTicket(me: JSONObject, tplId: String?, onClose: () -> Unit, onCreated: (Int) -> Unit) {
    val scope = rememberCoroutineScope()
    val tpls = me.optJSONArray("templates")?.objs().orEmpty()
    var tpl by remember { mutableStateOf(tpls.firstOrNull { it.optString("id") == tplId }) }
    var tq by remember { mutableStateOf("") }
    val f = remember { mutableStateMapOf<String, String>() }; val mf = remember { mutableStateMapOf<String, List<String>>() }
    var title by remember { mutableStateOf("") }; var body by remember { mutableStateOf("") }; var to by remember { mutableStateOf("") }; var busy by remember { mutableStateOf(false) }
    val t = tpl
    val fields = t?.optJSONArray("fields")?.objs().orEmpty()
    val ok = t != null && fields.all { x -> !x.optBoolean("required") || (if (x.optString("type") == "multi") mf[x.optString("id")].orEmpty().isNotEmpty() else !f[x.optString("id")].isNullOrBlank()) } &&
        (fields.isNotEmpty() || body.isNotBlank()) && (t.optString("route") != "person" || to.isNotBlank())
    GDialog(t?.optString("name") ?: "What do you need?", onClose, footer = {
        if (t != null) { GButton("‹ Forms", small = true) { tpl = null }; GButton("Cancel", onClick = onClose)
            GButton(if (busy) "Sending…" else if (to.isNotBlank()) "Send" else "Create ticket", primary = true) {
                if (!ok || busy) { GToast.show("Fill in the fields marked *"); return@GButton }; busy = true
                val fj = JSONObject(); f.forEach { (k, x) -> fj.put(k, x) }; mf.forEach { (k, x) -> fj.put(k, JSONArray(x)) }
                scope.launch { runCatching { Net.post(T + "new", JSONObject().put("template", t.optString("id")).put("fields", fj).put("title", title).put("body", body).apply { if (to.isNotBlank()) put("to", to) }) }
                    .onSuccess { onCreated(it.optInt("id")) }.onFailure { GToast.show(it.message ?: "Failed"); busy = false } }
            } }
        else GButton("Cancel", onClick = onClose)
    }) {
        if (t == null) {
            GSearch(tq, { tq = it }, "Search forms — e.g. password, printer, leave, visa…", Modifier.fillMaxWidth())
            tpls.filter { tq.isBlank() || (it.optString("name") + " " + it.optString("desc") + " " + it.optString("group")).contains(tq.trim(), true) }.groupBy { it.optString("group") }.forEach { (g, list) ->
                Spacer(Modifier.height(6.dp)); Text(g, style = G.text(13, FontWeight.SemiBold, G.p.muted))
                list.forEach { x -> GRow(x.optString("name"), x.optString("desc"), onClick = { tpl = x }) }
            }
        } else {
            GFaint(t.optString("desc"))
            if (t.optString("route") in setOf("person", "optional")) PersonPick(if (t.optString("route") == "person") "Send to * — ${t.optString("to_hint").ifBlank { "pick a person" }}" else "Also send to a person (optional)", to) { to = it }
            if (fields.isEmpty()) GField("Subject", title, { title = it }, "In a few words")
            fields.forEach { x ->
                val id = x.optString("id"); val lbl = x.optString("label") + if (x.optBoolean("required")) " *" else ""; val opts = strs(x.optJSONArray("options"))
                when (x.optString("type")) {
                    "select" -> GChoice(lbl, opts.map { it to it }, f[id] ?: "") { f[id] = it }
                    "multi" -> { Text(lbl, style = G.text(13, FontWeight.Medium, G.p.muted)); MultiChips(opts.map { it to it }, mf[id].orEmpty()) { o -> val cur = mf[id].orEmpty(); mf[id] = if (o in cur) cur - o else cur + o } }
                    "date" -> GDateButton(lbl, f[id] ?: "", { f[id] = it })
                    "textarea" -> GField(lbl, f[id] ?: "", { f[id] = it }, x.optString("placeholder"), lines = 4)
                    else -> GField(lbl, f[id] ?: "", { f[id] = it }, x.optString("placeholder"))
                }
            }
            GField(if (fields.isNotEmpty()) "Anything else" else "Describe it", body, { body = it }, lines = if (fields.isNotEmpty()) 3 else 6)
        }
    }
}

@Composable
private fun NewTask(me: JSONObject, to0: String, onClose: () -> Unit, onSent: () -> Unit) {
    val scope = rememberCoroutineScope()
    val tts = me.optJSONArray("task_templates")?.objs().orEmpty()
    var pick by remember { mutableStateOf(tts.isNotEmpty()) }; var tq by remember { mutableStateOf("") }
    var to by remember { mutableStateOf(to0) }; var title by remember { mutableStateOf("") }; var body by remember { mutableStateOf("") }; var due by remember { mutableStateOf("") }; var pri by remember { mutableStateOf("") }
    val cl = remember { mutableStateListOf<String>() }; var step by remember { mutableStateOf("") }; var busy by remember { mutableStateOf(false) }
    fun use(t: JSONObject?) {
        if (t != null) { title = t.optString("title"); body = t.optString("body"); pri = t.optString("priority").takeIf { it != "null" } ?: ""
            due = if (t.isNull("due_days")) "" else LocalDate.now().plusDays(t.optLong("due_days")).toString(); cl.clear(); cl.addAll(strs(t.optJSONArray("checklist"))) }
        pick = false
    }
    GDialog("Send a task", onClose, footer = {
        if (pick) { GButton("Blank task", primary = true) { use(null) } }
        else {
            if (tts.isNotEmpty()) GButton("‹ Templates", small = true) { pick = true }
            GButton("Cancel", onClick = onClose)
            GButton(if (busy) "Sending…" else "Send task", primary = true, icon = Icons.AutoMirrored.Outlined.Send) {
                if (to.isBlank() || title.isBlank() || busy) { GToast.show("Pick a person and say what needs doing"); return@GButton }; busy = true
                scope.launch { runCatching { Net.post(T + "task", JSONObject().put("to", to).put("title", title).put("body", body).put("due", due).put("priority", pri).put("checklist", JSONArray(cl.toList()))) }
                    .onSuccess { GToast.show("Task sent"); onSent() }.onFailure { GToast.show(it.message ?: "Failed"); busy = false } }
            }
        }
    }) {
        if (pick) {
            GSearch(tq, { tq = it }, "Search task templates — e.g. review, month-end…", Modifier.fillMaxWidth())
            tts.filter { tq.isBlank() || (it.optString("name") + " " + it.optString("group")).contains(tq.trim(), true) }.groupBy { it.optString("group") }.forEach { (g, list) ->
                Spacer(Modifier.height(6.dp)); Text(g, style = G.text(13, FontWeight.SemiBold, G.p.muted))
                list.forEach { x -> val n = x.optJSONArray("checklist")?.length() ?: 0
                    GRow(x.optString("name"), (if (n > 0) "$n steps" else "free text") + if (!x.isNull("due_days")) " · due in ${x.optInt("due_days")} d" else "", onClick = { use(x) }) }
            }
        } else {
            PersonPick("For * — anyone in the company", to) { to = it }
            GField("Task *", title, { title = it }, "What needs doing")
            GField("Details", body, { body = it }, lines = 3)
            Text("Steps", style = G.text(13, FontWeight.Medium, G.p.muted))
            cl.forEachIndexed { i, c -> Row(verticalAlignment = Alignment.CenterVertically) { Text("☐ $c", style = G.text(13, color = G.p.text), modifier = Modifier.weight(1f)); IconButton(onClick = { cl.removeAt(i) }) { Icon(Icons.Outlined.Close, "Remove step", tint = G.p.muted) } } }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                GField("", step, { step = it }, "Add a step", modifier = Modifier.weight(1f))
                GButton("Add", small = true) { if (step.isNotBlank()) { cl.add(step.trim()); step = "" } }
            }
            GDateButton("Due", due, { due = it }, allowClear = true)
            GChoice("Priority", listOf("" to "Normal") + strs(me.optJSONArray("priorities")).map { it to it.replace(Regex("^\\d "), "") }, pri) { pri = it }
        }
    }
}

@Composable
private fun TaskBoard() {
    val scope = rememberCoroutineScope()
    val d = rememberLoad(every = 60_000) { Net.getObj(T + "tasks") }
    var show by remember { mutableStateOf("open") }
    fun act(id: Int, a: String, b: JSONObject) = scope.launch { runCatching { Net.post(T + "t/$id/$a", b) }.onSuccess { if (a == "done") GToast.show("Marked done") }.onFailure { GToast.show(it.message ?: "Failed") }; d.reload() }
    val v = d.value
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(horizontal = 14.dp, vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item { GSegmented(listOf("open" to "To do", "done" to "Done", "all" to "All"), show) { show = it } }
        when {
            v == null && d.error != null -> item { GError(d.error!!, d.reload) }
            v == null -> item { GSkeleton(3) }
            else -> listOf("mine" to "For me", "sent" to "I sent").forEach { (k, title) ->
                val list = v.optJSONArray(k)?.objs().orEmpty().filter { t -> val done = t.opt("done").let { it != null && it != JSONObject.NULL && it != false && it != "" }
                    show == "all" || (if (show == "open") !done else done) }
                item(key = k) {
                    GSection(title, list.size) {
                        if (list.isEmpty()) Text("✓ Nothing here.", style = G.text(13, color = toneColor(Tone.Ok)))
                        list.forEach { t ->
                            val done = t.opt("done").let { it != null && it != JSONObject.NULL && it != false && it != "" }
                            val steps = t.optJSONArray("checklist")?.objs().orEmpty()
                            GRow((if (done) "✓ " else "") + t.optString("title"),
                                (if (k == "mine") "from ${t.optString("by_name")}" else "to ${t.optString("to_name")}") + (t.optString("due").takeIf { it.isNotBlank() && it != "null" }?.let { " · due $it" } ?: "") +
                                    (if (done && t.optString("done_by_name").isNotBlank()) " · done by ${t.optString("done_by_name")}" else "") + if (steps.isNotEmpty()) " · ${steps.count { it.optBoolean("done") }}/${steps.size} steps" else "",
                                onClick = { if (done) act(t.optInt("id"), "reopen", JSONObject()) else act(t.optInt("id"), "done", JSONObject().put("close", true)) },
                                trailing = { Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) { if (t.optBoolean("new")) GBadge("new", Tone.Info); if (t.optBoolean("overdue")) GBadge("late", Tone.Crit) } })
                        }
                        if (list.isNotEmpty()) GFaint("Tap a task to mark it done (or reopen it).")
                    }
                }
            }
        }
        item { Spacer(Modifier.height(80.dp)) }
    }
}

@Composable
private fun Insights() {
    var days by remember { mutableStateOf("30") }
    val c = rememberLoad(key = days) { Net.getObj(T + "charts?days=$days") }
    fun h(v: Double?) = when { v == null -> "—"; v < 1 -> "${(v * 60).toInt()} min"; v < 48 -> String.format(java.util.Locale.UK, "%.1f h", v); else -> "${(v / 24).toInt()} d" }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(horizontal = 14.dp, vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item { GSegmented(listOf("7" to "7 d", "30" to "30 d", "90" to "90 d", "180" to "180 d"), days) { days = it } }
        val v = c.value
        when {
            v == null && c.error != null -> item { GError(c.error!!, c.reload) }
            v == null -> item { GSkeleton(3) }
            else -> {
                val k = v.optJSONObject("kpi") ?: JSONObject()
                fun n(x: String): Double? = if (k.isNull(x)) null else k.optDouble(x)
                item { Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { GTile("Open now", "${k.optInt("open")}", modifier = Modifier.weight(1f), tone = if (k.optInt("open") > 0) Tone.Warn else Tone.Ok); GTile("Created", "${k.optInt("created")}", modifier = Modifier.weight(1f), tone = Tone.Info); GTile("Closed", "${k.optInt("closed")}", modifier = Modifier.weight(1f), tone = Tone.Ok) } }
                item { Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { GTile("Unassigned", "${k.optInt("unassigned")}", modifier = Modifier.weight(1f), tone = if (k.optInt("unassigned") > 0) Tone.Warn else Tone.Neutral); GTile("First reply", h(n("median_first_response_h")), modifier = Modifier.weight(1f)); GTile("Time to solve", h(n("median_resolution_h")), modifier = Modifier.weight(1f)) } }
                item { Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { GTile("Tasks open", "${k.optInt("tasks_open")}", modifier = Modifier.weight(1f)); GTile("Overdue", "${k.optInt("tasks_overdue")}", modifier = Modifier.weight(1f), tone = if (k.optInt("tasks_overdue") > 0) Tone.Crit else Tone.Neutral); GTile("Tasks done", "${k.optInt("tasks_done")}", modifier = Modifier.weight(1f), tone = Tone.Ok) } }
                listOf("by_group" to "By team", "by_owner" to "Handled by", "by_customer" to "Asked by", "by_state" to "By state", "by_priority" to "By priority", "tasks_done" to "Tasks done by").forEach { (key, title) ->
                    val rows = v.optJSONArray(key)?.let { a -> (0 until a.length()).mapNotNull { a.optJSONArray(it)?.let { p -> p.optString(0) to p.optInt(1) } } }.orEmpty()
                    item(key = key) {
                        GSection(title, rows.size) {
                            if (rows.isEmpty()) GFaint("Nothing in this period.")
                            val mx = (rows.maxOfOrNull { it.second } ?: 1).coerceAtLeast(1)
                            rows.take(10).forEach { (l, n) ->
                                Row(Modifier.padding(vertical = 3.dp), verticalAlignment = Alignment.CenterVertically) {
                                    Text(l.ifBlank { "—" }, style = G.text(12, color = G.p.text), modifier = Modifier.width(110.dp), maxLines = 1)
                                    Box(Modifier.weight(1f).height(8.dp).clip(RoundedCornerShape(4.dp)).background(G.p.line)) { Box(Modifier.fillMaxWidth(n.toFloat() / mx).fillMaxHeight().background(G.p.accent)) }
                                    Text(" $n", style = G.text(12, FontWeight.SemiBold, G.p.text))
                                }
                            }
                        }
                    }
                }
            }
        }
        item { Spacer(Modifier.height(80.dp)) }
    }
}
