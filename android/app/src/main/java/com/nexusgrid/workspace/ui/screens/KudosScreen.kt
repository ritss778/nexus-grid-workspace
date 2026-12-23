package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Favorite
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Auth
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.launch
import org.json.JSONObject

// Native version of the dashboard's Shout-outs (frontend/src/pages/Kudos.tsx). Backend: engage.py
// GET /app/api/kudos, POST /app/api/kudos {to, message, badge}, DELETE /app/api/kudos/{id} (own only).
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun KudosScreen(nav: NativeNav) {
    val data = rememberLoad(every = 60_000) { Net.getObj("/app/api/kudos") }
    val scope = rememberCoroutineScope()
    val me = (Net.auth.collectAsState().value as? Auth.SignedIn)?.me?.username ?: ""
    var who by remember { mutableStateOf<List<Hit>>(emptyList()) }
    var badge by remember { mutableStateOf("thanks") }; var msg by remember { mutableStateOf("") }; var busy by remember { mutableStateOf(false) }
    var remove by remember { mutableStateOf<JSONObject?>(null) }
    val d = data.value
    val mineN = d?.optInt("mine") ?: 0
    GPage("Shout-outs", if (mineN > 0) "$mineN thank-you${if (mineN == 1) "" else "s"} for you this month" else "Say thanks to a colleague — it makes their day.",
        Icons.Outlined.Favorite, Color(0xFFFF6A88) to Color(0xFFFF453A), onBack = nav::back) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(3)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                val badges = d.optJSONObject("badges") ?: JSONObject()
                val items = d.optJSONArray("items")?.objs().orEmpty(); val top = d.optJSONArray("top")?.objs().orEmpty()
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    item {
                        GSection("Thank someone") {
                            GPersonPicker("Who?", who, { who = it.takeLast(1) }, single = true)
                            Spacer(Modifier.height(8.dp))
                            GChoice("", badges.keys().asSequence().map { it to badges.optString(it) }.toList(), badge) { badge = it }
                            Spacer(Modifier.height(8.dp))
                            GField("What did they do?", msg, { msg = it.take(500) }, "Thanks for staying late to fix the invoice run…", lines = 3)
                            Spacer(Modifier.height(10.dp))
                            GButton(if (busy) "Sending…" else "Send shout-out", primary = true) {
                                val to = who.firstOrNull()
                                if (busy || to == null || msg.trim().length < 3) { GToast.show("Pick a colleague and say what they did"); return@GButton }
                                busy = true
                                scope.launch {
                                    runCatching { Net.post("/app/api/kudos", JSONObject().put("to", to.key).put("message", msg).put("badge", badge)) }
                                        .onSuccess { GToast.show("Shout-out sent 🎉"); msg = ""; who = emptyList() }.onFailure { GToast.show(it.message ?: "Failed") }
                                    busy = false; data.reload()
                                }
                            }
                        }
                    }
                    item {
                        GSection("Most thanked") {
                            GFaint("last 30 days"); Spacer(Modifier.height(4.dp))
                            if (top.isEmpty()) GFaint("Nobody yet.")
                            top.forEachIndexed { i, t -> GRow("${listOf("🥇", "🥈", "🥉").getOrElse(i) { "⭐" }} ${t.optString("name")}", trailing = { GBadge("${t.optInt("count")}", Tone.Info) }) }
                        }
                    }
                    if (items.isEmpty()) item { GEmpty("No shout-outs yet — be the first.") }
                    items(items, key = { it.optInt("id") }) { k ->
                        GCard(Modifier.fillMaxWidth()) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text((if (k.optBoolean("featured")) "🌟 " else "") + k.optString("badge_label"), style = G.text(15, FontWeight.Bold, G.p.text), modifier = Modifier.weight(1f))
                                Text(ago(k.optString("at")), style = G.text(11, color = G.p.muted))
                            }
                            Spacer(Modifier.height(4.dp))
                            Text("${k.optString("from")} → ${k.optString("to")}", style = G.text(13, FontWeight.SemiBold, G.p.accent))
                            Spacer(Modifier.height(4.dp))
                            Text(k.optString("message"), style = G.text(14, color = G.p.text))
                            if (d.optBoolean("manager") || k.optString("from_user") == me) {
                                @OptIn(ExperimentalLayoutApi::class)
                                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(top = 8.dp)) {
                                    if (d.optBoolean("manager")) GButton(if (k.optBoolean("featured")) "★ Unfeature" else "☆ Shout-out of the week", small = true) {
                                        scope.launch { runCatching { Net.post("/app/api/kudos/${k.optInt("id")}/feature") }.onFailure { GToast.show(it.message ?: "Failed") }; data.reload() } }
                                    if (k.optString("from_user") == me) GButton("Remove", small = true) { remove = k }
                                }
                            }
                        }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
    remove?.let { k -> GConfirm("Remove this shout-out?", "It disappears from the board.", "Remove", danger = true, onDismiss = { remove = null }) {
        remove = null; scope.launch { runCatching { Net.delete("/app/api/kudos/${k.optInt("id")}") }.onFailure { GToast.show(it.message ?: "Failed") }; data.reload() } } }
}
