package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.LibraryBooks
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

// Native version of the dashboard's Runbooks (frontend/src/pages/Runbooks.tsx). Backend: runbooks.py
// GET /app/api/runbooks → {runbooks[{id,title,body,tags,targets,updated,by}], can_edit}; superadmins: POST /, PUT /{id} {title, body, tags, targets}, DELETE /{id}.
// The body is the same tiny Markdown subset as the web page (## headings, - / 1. lists, ``` code, **bold**, `code`), drawn natively — never HTML.
private fun inline(t: String): AnnotatedString = buildAnnotatedString {
    var i = 0
    Regex("\\*\\*([^*]+)\\*\\*|`([^`]+)`").findAll(t).forEach { m ->
        append(t.substring(i, m.range.first))
        if (m.groupValues[1].isNotEmpty()) withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(m.groupValues[1]) }
        else withStyle(SpanStyle(fontFamily = FontFamily.Monospace, background = Color(0x22808080))) { append(m.groupValues[2]) }
        i = m.range.last + 1
    }
    append(t.substring(i))
}

@Composable
internal fun Markdown(text: String) {
    val lines = text.split("\n"); var i = 0
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        while (i < lines.size) {
            val l = lines[i]
            when {
                l.startsWith("```") -> { val c = mutableListOf<String>(); i++; while (i < lines.size && !lines[i].startsWith("```")) c.add(lines[i++]); i++
                    Text(c.joinToString("\n"), style = G.text(12, color = G.p.text).copy(fontFamily = FontFamily.Monospace),
                        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(Color(0x22808080)).horizontalScroll(rememberScrollState()).padding(10.dp)) }
                l.startsWith("## ") -> { Text(inline(l.drop(3)), style = G.text(16, FontWeight.Bold, G.p.text)); i++ }
                Regex("^\\s*[-*] ").containsMatchIn(l) -> { while (i < lines.size && Regex("^\\s*[-*] ").containsMatchIn(lines[i])) {
                    Row { Text("•  ", style = G.text(14, color = G.p.text)); Text(inline(lines[i++].replace(Regex("^\\s*[-*] "), "")), style = G.text(14, color = G.p.text)) } } }
                Regex("^\\d+\\. ").containsMatchIn(l) -> { var n = 1; while (i < lines.size && Regex("^\\d+\\. ").containsMatchIn(lines[i])) {
                    Row { Text("${n++}.  ", style = G.text(14, FontWeight.SemiBold, G.p.text)); Text(inline(lines[i++].replace(Regex("^\\d+\\. "), "")), style = G.text(14, color = G.p.text)) } } }
                l.isBlank() -> i++
                else -> { val c = mutableListOf<String>()
                    while (i < lines.size && lines[i].isNotBlank() && !Regex("^(```|## |\\s*[-*] |\\d+\\. )").containsMatchIn(lines[i])) c.add(lines[i++])
                    Text(inline(c.joinToString(" ")), style = G.text(14, color = G.p.text)) }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun RunbooksScreen(path: String, nav: NativeNav) {
    val data = rememberLoad(every = 60_000) { Net.getObj("/app/api/runbooks") }
    val scope = rememberCoroutineScope()
    val d = data.value
    val canEdit = d?.optBoolean("can_edit") == true
    var q by remember { mutableStateOf("") }
    var open by remember { mutableStateOf(Regex("[?&]open=([^&]*)").find(path)?.groupValues?.get(1)) }
    var edit by remember { mutableStateOf<JSONObject?>(null) }; var del by remember { mutableStateOf<JSONObject?>(null) }
    val all = d?.optJSONArray("runbooks")?.objs().orEmpty()
    val tags = { r: JSONObject -> r.optJSONArray("tags")?.let { a -> (0 until a.length()).map { a.optString(it) } }.orEmpty() }
    val list = all.filter { r -> q.isBlank() || (r.optString("title") + " " + r.optString("body") + " " + tags(r).joinToString(" ")).contains(q.trim(), true) }
    GPage("Runbooks", "What to do when… short, tested procedures for IT.", Icons.AutoMirrored.Rounded.LibraryBooks, Color(0xFF30D158) to Color(0xFF64D2FF), onBack = nav::back,
        actions = { if (canEdit) GButton("New", small = true, primary = true, icon = Icons.Rounded.Add) { edit = JSONObject().put("title", "").put("body", "").put("tags", JSONArray()).put("targets", JSONArray()) } }) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(3)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    item { GSearch(q, { q = it }, "Search runbooks…", Modifier.fillMaxWidth()) }
                    if (list.isEmpty()) item { GCard(Modifier.fillMaxWidth()) { GFaint(if (all.isEmpty()) "No runbooks yet." else "Nothing found.") } }
                    items(list, key = { it.optString("id") }) { r ->
                        val isOpen = open == r.optString("id") || list.size == 1
                        GCard(Modifier.fillMaxWidth(), onClick = { open = if (isOpen) null else r.optString("id") }) {
                            Text(r.optString("title"), style = G.text(15, FontWeight.SemiBold, G.p.text))
                            tags(r).takeIf { it.isNotEmpty() }?.let { GFaint(it.joinToString(" ") { t -> "#$t" }) }
                            if (isOpen) {
                                Spacer(Modifier.height(10.dp)); Markdown(r.optString("body")); Spacer(Modifier.height(8.dp))
                                GFaint("Updated " + Instant.ofEpochSecond(r.optLong("updated")).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("d MMM yyyy")) +
                                    " · ${r.optString("by")}" + if ((r.optJSONArray("targets")?.length() ?: 0) > 0) " · linked on the map" else "")
                                if (canEdit) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { GButton("Edit", small = true) { edit = r }; GButton("Delete", small = true) { del = r } }
                            }
                        }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
    edit?.let { v -> RunbookEditor(v, onDismiss = { edit = null }) { saved -> edit = null; open = saved; data.reload() } }
    del?.let { r -> GConfirm("Delete “${r.optString("title")}”?", "The runbook is removed for everyone.", "Delete", danger = true, onDismiss = { del = null }) {
        del = null; scope.launch { runCatching { Net.delete("/app/api/runbooks/${r.optString("id")}") }.onFailure { GToast.show(it.message ?: "Failed") }; data.reload() } } }
}

@Composable
private fun RunbookEditor(init: JSONObject, onDismiss: () -> Unit, onSaved: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    val id = init.optString("id")
    var title by remember { mutableStateOf(init.optString("title")) }; var body by remember { mutableStateOf(init.optString("body")) }
    var tags by remember { mutableStateOf(init.optJSONArray("tags")?.let { a -> (0 until a.length()).joinToString(", ") { a.optString(it) } } ?: "") }
    var targets by remember { mutableStateOf(init.optJSONArray("targets")?.let { a -> (0 until a.length()).map { a.optString(it) } }.orEmpty()) }
    val systems = rememberLoad { runCatching { infraSystems() }.getOrDefault(emptyList()) }
    var busy by remember { mutableStateOf(false) }; var showSys by remember { mutableStateOf(false) }
    GDialog(if (id.isNotBlank()) "Edit runbook" else "New runbook", onDismiss, footer = {
        GButton("Cancel", onClick = onDismiss)
        GButton(if (busy) "Saving…" else "Save", primary = true) {
            if (busy || title.trim().length < 2) return@GButton
            busy = true
            val b = JSONObject().put("title", title).put("body", body).put("tags", JSONArray(tags.split(",").map { it.trim() }.filter { it.isNotEmpty() })).put("targets", JSONArray(targets))
            scope.launch {
                runCatching { if (id.isNotBlank()) Net.put("/app/api/runbooks/$id", b) else Net.post("/app/api/runbooks", b) }
                    .onSuccess { GToast.show("Saved"); onSaved(it.optString("id").ifBlank { id }) }.onFailure { GToast.show(it.message ?: "Failed"); busy = false }
            }
        }
    }) {
        GField("Title", title, { title = it })
        GField("Tags, comma separated", tags, { tags = it })
        GRow("Linked systems: " + if (targets.isEmpty()) "none" else "${targets.size}", "Shown in that system's panel on the map", onClick = { showSys = !showSys })
        if (showSys) MultiChips(systems.value.orEmpty(), targets) { k -> targets = if (k in targets) targets - k else targets + k }
        GField("Steps", body, { body = it }, "## Heading\n- step\n```\ncommand\n```", lines = 10)
    }
}
