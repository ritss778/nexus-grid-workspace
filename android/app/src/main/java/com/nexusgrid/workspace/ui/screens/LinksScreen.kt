package com.nexusgrid.workspace.ui.screens

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.Link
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.launch
import org.json.JSONObject

// Native version of the dashboard's Company links (frontend/src/pages/Links.tsx). Backend: GET /app/api/links → {editor, items};
// editors: POST /app/api/links, PUT /app/api/links/{id}, DELETE /app/api/links/{id}.
private fun host(u: String) = runCatching { Uri.parse(u).host?.removePrefix("www.") }.getOrNull() ?: u

/** Opens a link the way the web page does: dashboard paths stay in the app, everything else goes to the browser (app policy permitting). */
internal fun openLink(ctx: Context, nav: NativeNav, url: String) {
    if (url.startsWith("/")) { nav.open(url.removePrefix("/app").ifBlank { "/" }); return }
    runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
        .onFailure { GToast.show("No app on this phone can open that link") }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LinksScreen(nav: NativeNav) {
    val data = rememberLoad { Net.getObj("/app/api/links") }
    val ctx = LocalContext.current
    var q by remember { mutableStateOf("") }
    var edit by remember { mutableStateOf<JSONObject?>(null) }
    val d = data.value
    val editor = d?.optBoolean("editor") == true
    GPage("Company links", "Shortcuts to the systems and sites we use every day", Icons.Rounded.Link, Color(0xFF64D2FF) to Color(0xFF0A84FF), onBack = nav::back,
        actions = { if (editor) GButton("Add", small = true, primary = true, icon = Icons.Rounded.Add) { edit = JSONObject().put("title", "").put("url", "").put("category", "General").put("note", "").put("emoji", "").put("sort", 100) } }) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(3)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                val all = d.optJSONArray("items")?.objs().orEmpty()
                val shown = all.filter { l -> q.isBlank() || listOf("title", "note", "category", "url").joinToString(" ") { l.optString(it) }.contains(q.trim(), true) }
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    item { GSearch(q, { q = it }, "Search links…", Modifier.fillMaxWidth()) }
                    if (shown.isEmpty()) item { GCard(Modifier.fillMaxWidth()) { GFaint(if (all.isEmpty()) "No links yet." else "Nothing matches “$q”.") } }
                    shown.map { it.optString("category").ifBlank { "General" } }.distinct().forEach { c ->
                        val list = shown.filter { it.optString("category").ifBlank { "General" } == c }
                        item(key = "c-$c") {
                            GSection(c, list.size) {
                                list.forEach { l ->
                                    GRow(l.optString("title"), l.optString("note").takeIf { it.isNotBlank() && it != "null" } ?: host(l.optString("url")),
                                        onClick = { openLink(ctx, nav, l.optString("url")) },
                                        leading = {
                                            Box(Modifier.size(38.dp).clip(RoundedCornerShape(11.dp)).background(G.p.accent.copy(alpha = .16f)), contentAlignment = Alignment.Center) {
                                                Text(l.optString("emoji").takeIf { it.isNotBlank() && it != "null" } ?: l.optString("title").take(1).uppercase(), style = G.text(17, FontWeight.Bold, G.p.text))
                                            }
                                        },
                                        trailing = if (editor) ({ IconButton(onClick = { edit = l }) { Icon(Icons.Rounded.Edit, "Edit", tint = G.p.muted) } }) else null)
                                }
                            }
                        }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
    edit?.let { v -> LinkEditor(v, onDone = { edit = null; data.reload() }, onDismiss = { edit = null }) }
}

@Composable
private fun LinkEditor(init: JSONObject, onDone: () -> Unit, onDismiss: () -> Unit) {
    val scope = rememberCoroutineScope()
    val id = init.optInt("id")
    fun s(k: String) = init.optString(k).takeIf { it != "null" } ?: ""
    var title by remember { mutableStateOf(s("title")) }; var url by remember { mutableStateOf(s("url")) }; var cat by remember { mutableStateOf(s("category").ifBlank { "General" }) }
    var note by remember { mutableStateOf(s("note")) }; var emoji by remember { mutableStateOf(s("emoji")) }; var sort by remember { mutableStateOf(init.optInt("sort", 100).toString()) }
    var busy by remember { mutableStateOf(false) }; var ask by remember { mutableStateOf(false) }
    GDialog(if (id > 0) "Edit link" else "Add a link", onDismiss, footer = {
        if (id > 0) GButton("Remove", small = true) { ask = true }
        GButton("Cancel", onClick = onDismiss)
        GButton("Save", primary = true) {
            if (busy || title.isBlank() || url.isBlank()) { GToast.show("A name and an address are needed"); return@GButton }
            busy = true
            val b = JSONObject().put("title", title).put("url", url).put("category", cat).put("note", note).put("emoji", emoji).put("sort", sort.toIntOrNull() ?: 100)
            scope.launch {
                runCatching { if (id > 0) Net.put("/app/api/links/$id", b) else Net.post("/app/api/links", b) }
                    .onSuccess { GToast.show("Saved"); onDone() }.onFailure { GToast.show(it.message ?: "Failed"); busy = false }
            }
        }
    }) {
        GField("Name", title, { title = it })
        GField("Address", url, { url = it }, "https://…")
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            GField("Group", cat, { cat = it }, modifier = Modifier.weight(1f))
            GField("Emoji", emoji, { emoji = it.take(4) }, modifier = Modifier.width(80.dp))
        }
        GField("Note (optional)", note, { note = it })
        GField("Order (lower comes first)", sort, { sort = it.filter(Char::isDigit).take(4) })
    }
    if (ask) GConfirm("Remove this link?", "“$title” disappears for everyone.", "Remove", danger = true, onDismiss = { ask = false }) {
        ask = false
        scope.launch { runCatching { Net.delete("/app/api/links/$id") }.onSuccess { GToast.show("Removed"); onDone() }.onFailure { GToast.show(it.message ?: "Failed") } }
    }
}
