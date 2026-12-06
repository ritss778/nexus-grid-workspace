package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Lightbulb
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.launch
import org.json.JSONObject

// Native version of the dashboard's Suggestion box (frontend/src/pages/Suggestions.tsx). Backend: culture.py
// GET /app/api/suggestions, POST /app/api/suggestions {text, category, anonymous}, POST /{id} {status|reply} (management).
private val CAT = linkedMapOf("idea" to "💡 Idea", "problem" to "⚠️ Problem", "praise" to "🙏 Praise", "other" to "💬 Other")
private fun stTone(s: String) = when (s) { "new" -> Tone.Warn; "seen", "planned" -> Tone.Info; "done" -> Tone.Ok; else -> Tone.Neutral }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SuggestionsScreen(nav: NativeNav) {
    val data = rememberLoad(every = 60_000) { Net.getObj("/app/api/suggestions") }
    val scope = rememberCoroutineScope()
    var text by remember { mutableStateOf("") }; var cat by remember { mutableStateOf("idea") }; var anon by remember { mutableStateOf(false) }; var busy by remember { mutableStateOf(false) }
    val reply = remember { mutableStateMapOf<Int, String>() }
    val d = data.value
    val poster = d?.optBoolean("poster") == true
    fun upd(id: Int, body: JSONObject) = scope.launch { runCatching { Net.post("/app/api/suggestions/$id", body) }.onFailure { GToast.show(it.message ?: "Failed") }; data.reload() }
    GPage("Suggestion box", if (poster) "${d?.optInt("new") ?: 0} new message${if ((d?.optInt("new") ?: 0) == 1) "" else "s"} for management" else "Tell management what could be better — or what went well.",
        Icons.Rounded.Lightbulb, Color(0xFFFFD60A) to Color(0xFFFF9F0A), onBack = nav::back) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(3)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                val items = d.optJSONArray("items")?.objs().orEmpty()
                val statuses = d.optJSONArray("statuses")?.let { a -> (0 until a.length()).map { a.optString(it) } }.orEmpty()
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    item {
                        GSection("Write a message") {
                            GChoice("", CAT.entries.map { it.key to it.value }, cat) { cat = it }
                            Spacer(Modifier.height(8.dp))
                            GField("Your message", text, { text = it.take(3000) }, "What would you change? What should we keep doing?", lines = 4)
                            GSwitch("Send without my name (management won't see who wrote it, and you won't get a reply)", anon) { anon = it }
                            Spacer(Modifier.height(6.dp))
                            GButton(if (busy) "Sending…" else "Send", primary = true) {
                                if (busy || text.trim().length < 5) { GToast.show("Write a little more first"); return@GButton }
                                busy = true
                                scope.launch {
                                    runCatching { Net.post("/app/api/suggestions", JSONObject().put("text", text).put("category", cat).put("anonymous", anon)) }
                                        .onSuccess { GToast.show(if (anon) "Sent anonymously — thank you" else "Sent — thank you"); text = "" }.onFailure { GToast.show(it.message ?: "Failed") }
                                    busy = false; data.reload()
                                }
                            }
                        }
                    }
                    item { Text(if (poster) "Messages · ${items.size}" else "Your messages · ${items.size}", style = G.text(15, FontWeight.SemiBold, G.p.text)) }
                    if (items.isEmpty()) item { GCard(Modifier.fillMaxWidth()) { GFaint(if (poster) "Nothing yet." else "You haven't sent anything (anonymous messages aren't listed here).") } }
                    items(items, key = { it.optInt("id") }) { s ->
                        val id = s.optInt("id")
                        GCard(Modifier.fillMaxWidth()) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text("${CAT[s.optString("category")] ?: s.optString("category")}${if (poster) " · ${s.optString("from")}" else ""}", style = G.text(14, FontWeight.SemiBold, G.p.text), modifier = Modifier.weight(1f))
                                Text(dshort(s.optString("at")), style = G.text(11, color = G.p.muted)); Spacer(Modifier.width(6.dp)); GBadge(s.optString("status"), stTone(s.optString("status")))
                            }
                            Spacer(Modifier.height(6.dp))
                            Text(s.optString("text"), style = G.text(14, color = G.p.text))
                            s.optString("reply").takeIf { it.isNotBlank() && it != "null" }?.let { Spacer(Modifier.height(6.dp)); Text("Management: $it", style = G.text(13, color = G.p.muted)) }
                            if (poster) {
                                Spacer(Modifier.height(8.dp))
                                GChoice("Status", statuses.map { it to it }, s.optString("status")) { upd(id, JSONObject().put("status", it)) }
                                Spacer(Modifier.height(6.dp))
                                GField("", reply[id] ?: "", { reply[id] = it }, "Reply (they get a notice if they gave their name)…")
                                Spacer(Modifier.height(6.dp))
                                GButton("Reply", small = true) { val r = reply[id].orEmpty(); if (r.isNotBlank()) { upd(id, JSONObject().put("reply", r)); reply[id] = "" } }
                            }
                        }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
}
