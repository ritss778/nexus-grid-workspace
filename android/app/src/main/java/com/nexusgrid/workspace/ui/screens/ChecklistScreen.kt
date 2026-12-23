package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.border
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.outlined.Check
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Checklist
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
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

// Native version of the dashboard's IT checklist (frontend/src/pages/Checklist.tsx). Backend: checklist.py
// GET /app/api/checklist → {tasks[{id,title,every,note,done,by,at}], can_edit}; POST /{id}/done {done}; superadmins: POST / {title, every, note}, DELETE /{id}.
private val EVERY = listOf("daily" to "Every day", "weekly" to "Every week", "monthly" to "Every month")
private val AT = DateTimeFormatter.ofPattern("EEE HH:mm")

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChecklistScreen(nav: NativeNav) {
    val data = rememberLoad(every = 30_000) { Net.getObj("/app/api/checklist") }
    val scope = rememberCoroutineScope()
    var title by remember { mutableStateOf("") }; var every by remember { mutableStateOf("weekly") }; var note by remember { mutableStateOf("") }
    var del by remember { mutableStateOf<JSONObject?>(null) }
    fun act(f: suspend () -> Unit) = scope.launch { runCatching { f() }.onFailure { GToast.show(it.message ?: "Failed") }; data.reload() }
    val d = data.value
    val tasks = d?.optJSONArray("tasks")?.objs().orEmpty()
    val left = tasks.count { !it.optBoolean("done") }
    GPage("IT checklist", if (left > 0) "$left check${if (left == 1) "" else "s"} still to do this period." else "All checks done for this period. 🎉", Icons.Outlined.Checklist,
        Color(0xFF30D158) to Color(0xFF64D2FF), onBack = nav::back) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(3)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    EVERY.forEach { (e, label) ->
                        val l = tasks.filter { it.optString("every") == e }
                        if (l.isNotEmpty()) item(key = e) {
                            GSection("$label · ${l.count { it.optBoolean("done") }}/${l.size} done") {
                                l.forEach { t ->
                                    val done = t.optBoolean("done")
                                    Row(Modifier.fillMaxWidth().defaultMinSize(minHeight = 48.dp).clip(RoundedCornerShape(12.dp)).clickable { act { Net.post("/app/api/checklist/${t.optString("id")}/done", JSONObject().put("done", !done)) } }
                                        .padding(vertical = 9.dp, horizontal = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                                        // the web's round tick (.ck-dot): an outlined circle, filled green with a tick when done
                                        Box(Modifier.size(26.dp).clip(CircleShape).background(if (done) toneColor(Tone.Ok) else G.p.card).border(1.5.dp, if (done) toneColor(Tone.Ok) else G.p.line.copy(alpha = 1f), CircleShape), Alignment.Center) {
                                            if (done) Icon(Icons.Outlined.Check, null, tint = Color.White, modifier = Modifier.size(16.dp)) }
                                        Spacer(Modifier.width(14.dp))
                                        Column(Modifier.weight(1f)) {
                                            Text(t.optString("title"), style = G.text(14, FontWeight.SemiBold, if (done) G.p.muted else G.p.text).copy(textDecoration = if (done) TextDecoration.LineThrough else null))
                                            val sub = if (done) "Done by ${t.optString("by")}" + (t.optLong("at").takeIf { it > 0 }?.let { " · " + Instant.ofEpochSecond(it).atZone(ZoneId.systemDefault()).format(AT) } ?: "")
                                                      else t.optString("note")
                                            if (sub.isNotBlank() && sub != "null") GFaint(sub)
                                        }
                                        if (d.optBoolean("can_edit")) IconButton(onClick = { del = t }) { Icon(Icons.Outlined.Close, "Remove", tint = G.p.muted) }
                                    }
                                }
                            }
                        }
                    }
                    if (tasks.isEmpty()) item { GEmpty("No checks set up yet.") }
                    if (d.optBoolean("can_edit")) item {
                        GSection("Add a check") {
                            GField("What should be checked?", title, { title = it })
                            GChoice("How often", EVERY, every) { every = it }
                            GField("Hint (optional)", note, { note = it })
                            Spacer(Modifier.height(8.dp))
                            GButton("Add", primary = true) {
                                if (title.trim().length < 2) return@GButton
                                act { Net.post("/app/api/checklist", JSONObject().put("title", title).put("every", every).put("note", note)); title = ""; note = "" }
                            }
                        }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
    del?.let { t -> GConfirm("Remove “${t.optString("title")}”?", "The check disappears for everyone.", "Remove", danger = true, onDismiss = { del = null }) {
        del = null; act { Net.delete("/app/api/checklist/${t.optString("id")}") } } }
}
