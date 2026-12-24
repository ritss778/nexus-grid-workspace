package com.nexusgrid.workspace.ui.screens

import android.content.Context
import android.media.AudioManager
import android.media.ToneGenerator
import android.os.VibrationEffect
import android.os.Vibrator
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.CheckBox
import androidx.compose.material.icons.outlined.CheckBoxOutlineBlank
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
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
import org.json.JSONObject

// Native version of the dashboard's Notes & focus (frontend/src/pages/Notes.tsx). Backend: notes.py
// GET/POST /app/api/notes, PUT/DELETE /app/api/notes/{id}. Checklist lines are "[ ] task" / "[x] task". Focus timer runs on the phone.
private val COLORS = listOf("" to Color.Transparent, "red" to Color(0xFFFF453A), "orange" to Color(0xFFFF9F0A), "yellow" to Color(0xFFFFD60A), "green" to Color(0xFF30D158),
    "teal" to Color(0xFF5EF0E0), "blue" to Color(0xFF0A84FF), "purple" to Color(0xFFBF5AF2), "pink" to Color(0xFFFF6A88))
private val CHECK = Regex("^\\s*\\[( |x|X)]\\s?(.*)$")
private fun tint(c: String) = COLORS.firstOrNull { it.first == c && c.isNotBlank() }?.second

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NotesScreen(nav: NativeNav) {
    val data = rememberLoad(every = 60_000) { Net.getObj("/app/api/notes") }
    val scope = rememberCoroutineScope()
    var q by remember { mutableStateOf("") }
    var edit by remember { mutableStateOf<JSONObject?>(null) }
    val notes = data.value?.optJSONArray("notes")?.objs().orEmpty().filter { q.isBlank() || (it.optString("title") + " " + it.optString("body")).contains(q, true) }
    fun save(n: JSONObject, done: () -> Unit = {}) = scope.launch {
        val b = JSONObject().put("title", n.optString("title")).put("body", n.optString("body")).put("color", n.optString("color")).put("pinned", n.optBoolean("pinned")).put("done", n.optBoolean("done"))
        runCatching { if (n.has("id") && n.optInt("id") > 0) Net.put("/app/api/notes/${n.optInt("id")}", b) else if (b.optString("title").isNotBlank() || b.optString("body").isNotBlank()) Net.post("/app/api/notes", b) }
            .onSuccess { done() }.onFailure { GToast.show(it.message ?: "Failed") }
        data.reload()
    }
    fun tick(n: JSONObject, line: Int) {
        val l = n.optString("body").split("\n").toMutableList()
        val m = CHECK.find(l[line]) ?: return
        l[line] = "[${if (m.groupValues[1] == " ") "x" else " "}] ${m.groupValues[2]}"
        save(JSONObject(n.toString()).put("body", l.joinToString("\n")))
    }
    GPage("Notes & focus", "Quick notes and checklists that follow you to every device — only you can see them.", Icons.Outlined.Edit,
        Color(0xFFFFD60A) to Color(0xFFFF9F0A), onBack = nav::back, actions = { GButton("New note", small = true, primary = true, icon = Icons.Outlined.Add) { edit = JSONObject().put("title", "").put("body", "").put("color", "") } }) {
        Box(Modifier.padding(horizontal = 14.dp)) { GSearch(q, { q = it }, "Search your notes…", Modifier.fillMaxWidth()) }
        when {
            data.value == null && data.error != null -> GError(data.error, data.reload)
            data.value == null -> GSkeleton(3)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                LazyVerticalGrid(GridCells.Adaptive(170.dp), Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    item(span = { GridItemSpan(maxLineSpan) }) { FocusTimer() }
                    val pinned = notes.filter { it.optBoolean("pinned") }; val others = notes.filter { !it.optBoolean("pinned") }
                    if (notes.isEmpty()) item(span = { GridItemSpan(maxLineSpan) }) { GEmpty(if (q.isNotBlank()) "No notes match." else "No notes yet — press New note. Tip: start a line with [ ] to make a checklist.") }
                    if (pinned.isNotEmpty()) item(span = { GridItemSpan(maxLineSpan) }) { Text("Pinned", style = G.text(13, FontWeight.SemiBold, G.p.muted)) }
                    items(pinned, key = { "p" + it.optInt("id") }) { n -> NoteCard(n, { edit = n }, { save(JSONObject(n.toString()).put("pinned", !n.optBoolean("pinned"))) }, { i -> tick(n, i) }) }
                    if (pinned.isNotEmpty() && others.isNotEmpty()) item(span = { GridItemSpan(maxLineSpan) }) { Text("Others", style = G.text(13, FontWeight.SemiBold, G.p.muted)) }
                    items(others, key = { "o" + it.optInt("id") }) { n -> NoteCard(n, { edit = n }, { save(JSONObject(n.toString()).put("pinned", !n.optBoolean("pinned"))) }, { i -> tick(n, i) }) }
                    item(span = { GridItemSpan(maxLineSpan) }) { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
    edit?.let { n ->
        NoteEditor(n, onSave = { save(it) { edit = null } }, onDelete = if (n.optInt("id") > 0) ({
            scope.launch { runCatching { Net.delete("/app/api/notes/${n.optInt("id")}") }.onSuccess { GToast.show("Note deleted"); edit = null; data.reload() }.onFailure { GToast.show(it.message ?: "Failed") } }
        }) else null, onDismiss = { save(it) { edit = null } })
    }
}

@Composable
private fun NoteCard(n: JSONObject, onOpen: () -> Unit, onPin: () -> Unit, onTick: (Int) -> Unit) {
    val p = G.p
    val c = tint(n.optString("color"))
    GCard(Modifier.fillMaxWidth(), padding = PaddingValues(0.dp), onClick = onOpen) {
        if (c != null) Box(Modifier.fillMaxWidth().height(5.dp).background(c))
        Column(Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.Top) {
                Text(n.optString("title").ifBlank { n.optString("body").lineSequence().firstOrNull()?.take(60).orEmpty().ifBlank { "Note" } },
                    style = G.text(14, FontWeight.Bold, p.text), modifier = Modifier.weight(1f).padding(top = 8.dp), maxLines = 2, overflow = TextOverflow.Ellipsis)
                Box(Modifier.size(48.dp).clip(CircleShape).clickable(onClick = onPin), contentAlignment = Alignment.Center) {
                    Text("📌", style = G.text(14, color = if (n.optBoolean("pinned")) p.text else p.muted.copy(alpha = .4f)))
                }
            }
            Spacer(Modifier.height(6.dp))
            n.optString("body").split("\n").take(14).forEachIndexed { i, l ->
                val m = CHECK.find(l)
                if (m != null) {
                    val on = m.groupValues[1] != " "
                    Row(Modifier.fillMaxWidth().defaultMinSize(minHeight = 48.dp).clip(RoundedCornerShape(8.dp)).clickable { onTick(i) }.padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(if (on) Icons.Outlined.CheckBox else Icons.Outlined.CheckBoxOutlineBlank, null, Modifier.size(18.dp), tint = if (on) p.accent else p.muted)
                        Spacer(Modifier.width(6.dp))
                        Text(m.groupValues[2], style = G.text(13, color = if (on) p.muted else p.text).copy(textDecoration = if (on) TextDecoration.LineThrough else null))
                    }
                } else Text(l.ifEmpty { " " }, style = G.text(13, color = p.text))
            }
            Spacer(Modifier.height(6.dp))
            Text(dshort(n.optString("updated")), style = G.text(11, color = p.muted))
        }
    }
}

@Composable
private fun NoteEditor(note: JSONObject, onSave: (JSONObject) -> Unit, onDelete: (() -> Unit)?, onDismiss: (JSONObject) -> Unit) {
    var title by remember { mutableStateOf(note.optString("title")) }
    var body by remember { mutableStateOf(note.optString("body")) }
    var color by remember { mutableStateOf(note.optString("color")) }
    fun cur() = JSONObject(note.toString()).put("title", title).put("body", body).put("color", color)
    GDialog(if (note.optInt("id") > 0) "Edit note" else "New note", { onDismiss(cur()) }, footer = {
        if (onDelete != null) GButton("Delete", onClick = onDelete)
        Spacer(Modifier.weight(1f))
        GButton("Done", primary = true) { onSave(cur()) }
    }) {
        GField("Title", title, { title = it }, "Optional")
        GField("Note", body, { body = it }, lines = 8)
        GButton("+ checklist item", small = true) { body = (if (body.isEmpty() || body.endsWith("\n")) body else body + "\n") + "[ ] " }
        @OptIn(ExperimentalLayoutApi::class)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(2.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            COLORS.forEach { (k, c) ->
                Box(Modifier.size(48.dp).clip(CircleShape).clickable { color = k }, contentAlignment = Alignment.Center) {
                    Box(Modifier.size(28.dp).clip(CircleShape).background(if (k.isBlank()) G.p.bg else c)
                        .border(if (color == k) 3.dp else 1.dp, if (color == k) G.p.accent else G.p.line, CircleShape))
                }
            }
        }
    }
}

// ---- focus timer: same modes as the web app; survives leaving the screen (end time kept on the phone)
private val MODES = linkedMapOf("Focus" to 25, "Short break" to 5, "Long break" to 15)

@Composable
private fun FocusTimer() {
    val ctx = LocalContext.current
    val prefs = remember { ctx.getSharedPreferences("nexus_focus", Context.MODE_PRIVATE) }
    val p = G.p
    var mode by remember { mutableStateOf(prefs.getString("mode", "Focus") ?: "Focus") }
    var end by remember { mutableLongStateOf(prefs.getLong("end", 0L)) }
    var left0 by remember { mutableIntStateOf((MODES[mode] ?: 25) * 60) }
    var done by remember { mutableIntStateOf(prefs.getInt("done", 0)) }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    val total = (MODES[mode] ?: 25) * 60
    val left = if (end > 0) ((end - now) / 1000).toInt().coerceAtLeast(0) else left0
    LaunchedEffect(end) { while (end > 0) { now = System.currentTimeMillis(); delay(250) } }
    LaunchedEffect(left, end) {
        if (end > 0 && left <= 0) {
            end = 0; left0 = total; prefs.edit().remove("end").apply()
            if (mode == "Focus") { done++; prefs.edit().putInt("done", done).apply() }
            runCatching {
                val tg = ToneGenerator(AudioManager.STREAM_NOTIFICATION, 80)
                tg.startTone(ToneGenerator.TONE_PROP_BEEP2, 600)
                android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({ runCatching { tg.release() } }, 800)
            }
            runCatching { (ctx.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator).vibrate(VibrationEffect.createWaveform(longArrayOf(0, 120, 80, 120), -1)) }
            GToast.show(if (mode == "Focus") "Focus session finished — take a break" else "Break is over")
        }
    }
    fun pick(m: String) { mode = m; end = 0; left0 = (MODES[m] ?: 25) * 60; prefs.edit().putString("mode", m).remove("end").apply() }
    GSection("Focus timer") {
        Text("$done session${if (done == 1) "" else "s"} done", style = G.text(12, color = p.muted))
        Spacer(Modifier.height(8.dp))
        GSegmented(MODES.keys.map { it to it }, mode) { pick(it) }
        Spacer(Modifier.height(12.dp))
        Box(Modifier.fillMaxWidth().height(170.dp), Alignment.Center) {
            val pct = if (total > 0) 1f - left.toFloat() / total else 0f
            val track = p.line; val fg = p.accent
            Canvas(Modifier.size(160.dp)) {
                val st = Stroke(12.dp.toPx(), cap = StrokeCap.Round)
                drawArc(track, 0f, 360f, false, style = st, topLeft = Offset(st.width / 2, st.width / 2), size = androidx.compose.ui.geometry.Size(size.width - st.width, size.height - st.width))
                drawArc(fg, -90f, 360f * pct, false, style = st, topLeft = Offset(st.width / 2, st.width / 2), size = androidx.compose.ui.geometry.Size(size.width - st.width, size.height - st.width))
            }
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Text("%02d:%02d".format(left / 60, left % 60), style = G.text(34, FontWeight.Bold, p.text))
                Text(mode, style = G.text(12, color = p.muted))
            }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally)) {
            if (end > 0) GButton("Pause", primary = true) { left0 = left; end = 0; prefs.edit().remove("end").apply() }
            else GButton(if (left < total) "Resume" else "Start", primary = true) {
                end = System.currentTimeMillis() + left * 1000L; now = System.currentTimeMillis(); prefs.edit().putLong("end", end).putString("mode", mode).apply()
            }
            GButton("Reset") { pick(mode) }
        }
    }
}
