package com.nexusgrid.workspace.ui.screens

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Policy
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.launch
import org.json.JSONObject

// Native version of the dashboard's Policies (frontend/src/pages/Policies.tsx). Backend: culture.py
// GET /app/api/policies, POST /{id}/ack, GET /{id}/pending (posters), POST / and PUT /{id} (posters), DELETE /{id} (retire, posters).
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PoliciesScreen(nav: NativeNav) {
    val data = rememberLoad(every = 60_000) { Net.getObj("/app/api/policies") }
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    var open by remember { mutableStateOf<JSONObject?>(null) }
    var edit by remember { mutableStateOf<JSONObject?>(null) }
    var who by remember { mutableStateOf<Pair<JSONObject, JSONObject>?>(null) }
    val d = data.value
    val poster = d?.optBoolean("poster") == true
    val items = d?.optJSONArray("items")?.objs().orEmpty()
    val pending = d?.optInt("pending") ?: 0
    GPage("Policies", if (pending > 0) "$pending waiting for you to read" else "You've read everything that applies to you.", Icons.Rounded.Policy,
        Color(0xFF64D2FF) to Color(0xFF5E5CE6), onBack = nav::back,
        actions = { if (poster) GButton("New", small = true, primary = true, icon = Icons.Rounded.Add) { edit = JSONObject().put("title", "").put("category", "General").put("summary", "").put("body", "").put("url", "").put("requires_ack", true) } }) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(3)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    if (items.isEmpty()) item { GCard(Modifier.fillMaxWidth()) { GFaint("No policies published yet.") } }
                    items.map { it.optString("category") }.distinct().forEach { c ->
                        val list = items.filter { it.optString("category") == c }
                        item {
                            GSection(c, list.size) {
                                list.forEach { pl ->
                                    Box(Modifier.alpha(if (pl.optBoolean("active", true)) 1f else .5f)) {
                                        GRow(pl.optString("title") + if (!pl.optBoolean("active", true)) " (retired)" else "",
                                            "${pl.optString("summary").ifBlank { "Version ${pl.optInt("version")}" }} · v${pl.optInt("version")}${if (poster && pl.optBoolean("requires_ack")) " · read by ${pl.optInt("acks")} of ${d.optInt("people")}" else ""}",
                                            onClick = { open = pl }, trailing = {
                                                if (pl.optBoolean("requires_ack")) { if (pl.optBoolean("acked")) GBadge("read", Tone.Ok) else GBadge("to read", Tone.Warn) } else GBadge("info")
                                            })
                                    }
                                }
                            }
                        }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
    open?.let { pl ->
        GDialog(pl.optString("title"), { open = null }, footer = {
            if (poster) {
                GButton("Edit", small = true) { edit = pl; open = null }
                GButton("Who hasn't", small = true) { scope.launch { runCatching { Net.getObj("/app/api/policies/${pl.optInt("id")}/pending") }.onSuccess { who = pl to it }.onFailure { GToast.show(it.message ?: "Failed") } } }
                GButton("Retire", small = true) { scope.launch { runCatching { Net.delete("/app/api/policies/${pl.optInt("id")}") }; open = null; data.reload() } }
            }
            if (pl.optBoolean("requires_ack") && !pl.optBoolean("acked") && pl.optBoolean("active", true))
                GButton("I have read it", primary = true) { scope.launch { runCatching { Net.post("/app/api/policies/${pl.optInt("id")}/ack") }.onSuccess { GToast.show("Thank you — confirmed"); open = null }.onFailure { GToast.show(it.message ?: "Failed") }; data.reload() } }
            else if (pl.optBoolean("acked")) GBadge("You confirmed v${pl.optInt("version")}", Tone.Ok)
            else GButton("Close") { open = null }
        }) {
            GFaint("${pl.optString("category")} · version ${pl.optInt("version")} · updated ${dshort(pl.optString("updated"))}")
            pl.optString("url").takeIf { it.isNotBlank() && it != "null" }?.let { u -> GButton("Open the full document") { runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(u)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } } }
            Text(pl.optString("body").ifBlank { pl.optString("summary").ifBlank { "See the full document." } }, style = G.text(14, color = G.p.text))
        }
    }
    edit?.let { v -> PolicyEditor(v, onDone = { edit = null; data.reload() }, onDismiss = { edit = null }) }
    who?.let { (pl, r) ->
        GDialog("Not yet read: ${pl.optString("title")} (v${pl.optInt("version")})", { who = null }, footer = { GButton("Close") { who = null } }) {
            GFaint("${r.optInt("count")} people")
            r.optJSONArray("people")?.objs().orEmpty().forEach { x -> GRow(x.optString("name"), x.optString("department")) }
        }
    }
}

@Composable
private fun PolicyEditor(init: JSONObject, onDone: () -> Unit, onDismiss: () -> Unit) {
    val scope = rememberCoroutineScope()
    val id = init.optInt("id")
    var title by remember { mutableStateOf(init.optString("title")) }; var cat by remember { mutableStateOf(init.optString("category").ifBlank { "General" }) }
    var summary by remember { mutableStateOf(init.optString("summary")) }; var body by remember { mutableStateOf(init.optString("body")) }
    var url by remember { mutableStateOf(init.optString("url").takeIf { it != "null" } ?: "") }
    var ack by remember { mutableStateOf(init.optBoolean("requires_ack", true)) }; var newVer by remember { mutableStateOf(false) }; var busy by remember { mutableStateOf(false) }
    GDialog(if (id > 0) "Edit policy" else "New policy", onDismiss, footer = {
        GButton("Cancel", onClick = onDismiss)
        GButton(if (id > 0) "Save" else "Publish", primary = true) {
            if (busy || title.trim().length < 3) return@GButton
            busy = true
            val b = JSONObject().put("title", title).put("category", cat).put("summary", summary).put("body", body).put("url", url).put("requires_ack", ack).put("new_version", newVer)
            scope.launch {
                runCatching { if (id > 0) Net.put("/app/api/policies/$id", b) else Net.post("/app/api/policies", b) }
                    .onSuccess { GToast.show(if (id > 0) "Saved" else "Published"); onDone() }.onFailure { GToast.show(it.message ?: "Failed"); busy = false }
            }
        }
    }) {
        GField("Title", title, { title = it })
        GField("Category", cat, { cat = it })
        GSwitch("Everyone must confirm", ack) { ack = it }
        GField("Short summary", summary, { summary = it })
        GField("Text", body, { body = it }, lines = 8)
        GField("Link to the full document (optional)", url, { url = it }, "https://…")
        if (id > 0) GSwitch("This is a new version — everyone must read it again", newVer) { newVer = it }
    }
}
