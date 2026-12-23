package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Campaign
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.launch
import org.json.JSONObject

// Native version of the dashboard's Announcements (frontend/src/pages/Announcements.tsx). Backend: board.py
// GET /app/api/announcements, POST /{id}/read, POST /read-all, POST / (posters), DELETE /{id} (posters).
private fun tone(level: String) = when (level) { "urgent" -> Tone.Crit; "important" -> Tone.Warn; else -> Tone.Info }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AnnouncementsScreen(nav: NativeNav) {
    val data = rememberLoad(every = 60_000) { Net.getObj("/app/api/announcements") }
    val scope = rememberCoroutineScope()
    var show by remember { mutableStateOf("all") }
    var posting by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf<JSONObject?>(null) }
    val d = data.value
    val poster = d?.optBoolean("poster") == true
    val unread = d?.optInt("unread") ?: 0
    val items = d?.optJSONArray("items")?.objs().orEmpty().filter { show == "all" || !it.optBoolean("read") }
    fun act(block: suspend () -> Unit, ok: String? = null) = scope.launch {
        runCatching { block() }.onSuccess { ok?.let(GToast::show) }.onFailure { GToast.show(it.message ?: "Failed") }; data.reload()
    }
    GPage("Announcements", if (unread > 0) "$unread you haven't read yet" else "You're all caught up.", Icons.Outlined.Campaign, Color(0xFFFF9F0A) to Color(0xFFFF453A),
        onBack = nav::back, actions = {
            if (unread > 0) GButton("Mark all read", small = true) { act({ Net.post("/app/api/announcements/read-all") }) }
            if (poster) { Spacer(Modifier.width(6.dp)); GButton("New", small = true, primary = true, icon = Icons.Outlined.Add) { posting = true } }
        }) {
        Box(Modifier.padding(horizontal = 14.dp)) { GSegmented(listOf("all" to "All", "unread" to "Unread"), show) { show = it } }
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(3)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    if (items.isEmpty()) item { GEmpty(if (show == "unread") "Nothing unread." else "No announcements yet.") }
                    items(items, key = { it.optInt("id") }) { a ->
                        val read = a.optBoolean("read"); val lvl = a.optString("level")
                        GCard(Modifier.fillMaxWidth().alpha(if (read) .78f else 1f)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Box(Modifier.size(4.dp, 22.dp).background(toneColor(tone(lvl))))
                                Spacer(Modifier.width(10.dp))
                                Text((if (a.optBoolean("pinned")) "📌 " else "") + a.optString("title"), style = G.text(16, FontWeight.Bold, G.p.text), modifier = Modifier.weight(1f))
                                GBadge(lvl, tone(lvl))
                                if (a.optBoolean("expired")) { Spacer(Modifier.width(4.dp)); GBadge("expired", Tone.Warn) }
                            }
                            Spacer(Modifier.height(8.dp))
                            Text(a.optString("body"), style = G.text(14, color = G.p.text))
                            Spacer(Modifier.height(10.dp))
                            val until = a.optString("expires").takeIf { it.isNotBlank() && it != "null" && !a.optBoolean("expired") }?.let { " · until ${dshort(it)}" } ?: ""
                            Text("${a.optString("by")} · ${ago(a.optString("at"))}$until${if (poster) " · read by ${a.optInt("reads")} of ${d.optInt("people")}" else ""}",
                                style = G.text(12, color = G.p.muted))
                            if (!read || poster) {
                                Spacer(Modifier.height(8.dp))
                                @OptIn(ExperimentalLayoutApi::class)
                                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                    if (!read) GButton("Mark as read", small = true) { act({ Net.post("/app/api/announcements/${a.optInt("id")}/read") }) }
                                    if (poster) GButton("Remove", small = true) { removing = a }
                                }
                            }
                        }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
    if (posting) PostDialog(onDone = { posting = false; data.reload() }, onDismiss = { posting = false })
    removing?.let { a ->
        GConfirm("Remove announcement?", "\"${a.optString("title")}\" will disappear for everyone.", "Remove", danger = true, onDismiss = { removing = null }) {
            removing = null; act({ Net.delete("/app/api/announcements/${a.optInt("id")}") }, "Announcement removed")
        }
    }
}

@Composable
private fun PostDialog(onDone: () -> Unit, onDismiss: () -> Unit) {
    val scope = rememberCoroutineScope()
    var title by remember { mutableStateOf("") }; var body by remember { mutableStateOf("") }
    var level by remember { mutableStateOf("info") }; var days by remember { mutableStateOf("14") }; var pinned by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    GDialog("New announcement", onDismiss, footer = {
        GButton("Cancel", onClick = onDismiss)
        GButton(if (busy) "Posting…" else "Post", primary = true) {
            if (busy || title.trim().length < 2) return@GButton
            busy = true
            scope.launch {
                runCatching { Net.post("/app/api/announcements", JSONObject().put("title", title).put("body", body).put("level", level).put("pinned", pinned).put("days", days.toIntOrNull() ?: 0)) }
                    .onSuccess { GToast.show(if (level == "info") "Posted" else "Posted — everyone has been notified"); onDone() }
                    .onFailure { GToast.show(it.message ?: "Failed"); busy = false }
            }
        }
    }) {
        GField("Headline", title, { title = it })
        GField("Details", body, { body = it }, lines = 5)
        GChoice("Importance", listOf("info" to "Info — quiet", "important" to "Important — notifies everyone", "urgent" to "Urgent — notifies everyone"), level) { level = it }
        GField("Show for (days, 0 = always)", days, { v -> days = v.filter(Char::isDigit).take(3) })
        GSwitch("Pin to the top", pinned) { pinned = it }
    }
}
