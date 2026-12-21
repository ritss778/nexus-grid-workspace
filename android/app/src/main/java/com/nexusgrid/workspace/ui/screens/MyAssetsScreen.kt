package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AssignmentTurnedIn
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.FactCheck
import androidx.compose.material.icons.outlined.Send
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

// Native version of the dashboard's "My IT equipment" (frontend/src/pages/AssetConfirm.tsx → MyAssets). Backend: asset_confirm.py
// GET /app/api/asset-confirm/mine → {requests[]}; POST /app/api/asset-confirm/{id}/submit {items, extra, comment, location}.
// Opens the request in ?r=<id> (from the notice), else the first one still waiting, else the newest — same as the web page.
private val HAVE = linkedMapOf("yes" to ("✓ Have it" to Tone.Ok), "no" to ("✗ Don't have it" to Tone.Crit), "different" to ("≠ Details differ" to Tone.Warn))
private val TYPES = listOf("Laptop", "Desktop", "Monitor", "Mobile phone", "Tablet", "Headset", "Docking station", "Keyboard / mouse", "Printer", "SIM card", "Other")
private fun JSONObject.s(k: String) = optString(k).takeIf { it.isNotBlank() && it != "null" }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MyAssetsScreen(path: String, nav: NativeNav) {
    val data = rememberLoad { Net.getObj("/app/api/asset-confirm/mine") }
    val scope = rememberCoroutineScope()
    val want = Regex("[?&]r=(\\d+)").find(path)?.groupValues?.get(1)
    val reqs = data.value?.optJSONArray("requests")?.objs().orEmpty()
    val r = reqs.firstOrNull { it.optInt("id").toString() == want } ?: reqs.firstOrNull { it.optString("status") == "sent" } ?: reqs.firstOrNull()
    // the answers being edited — reset whenever the request (or its saved response) changes
    val ans = remember(r?.toString()) { mutableStateListOf<JSONObject>().apply {
        val prev = r?.optJSONObject("response")?.optJSONArray("items")
        r?.optJSONObject("expected")?.optJSONArray("items")?.objs()?.forEachIndexed { i, it ->
            add(JSONObject(it.toString()).put("have", prev?.optJSONObject(i)?.s("have") ?: "").put("note", prev?.optJSONObject(i)?.s("note") ?: "")) } } }
    val extra = remember(r?.toString()) { mutableStateListOf<JSONObject>().apply { r?.optJSONObject("response")?.optJSONArray("extra")?.objs()?.let { addAll(it) } } }
    var comment by remember(r?.toString()) { mutableStateOf(r?.optJSONObject("response")?.s("comment") ?: "") }
    var loc by remember(r?.toString()) { mutableStateOf(r?.optJSONObject("response")?.s("location") ?: "") }
    var busy by remember { mutableStateOf(false) }
    val open = r?.optString("status") == "sent"
    val done = ans.count { it.optString("have").isNotBlank() }
    GPage("My IT equipment", "Confirm what you have, so the company's equipment register is right", Icons.Outlined.FactCheck, Color(0xFF22A86A) to Color(0xFF1797C8), onBack = nav::back) {
        when {
            data.value == null && data.error != null -> GError(data.error, data.reload)
            data.value == null -> GSkeleton(3)
            r == null -> Column(Modifier.fillMaxSize().padding(14.dp).padding(top = 30.dp), horizontalAlignment = Alignment.CenterHorizontally) {   // the web's quiet centred state
                Icon(Icons.Outlined.AssignmentTurnedIn, null, Modifier.size(38.dp), tint = G.p.muted); Spacer(Modifier.height(14.dp))
                Text("No confirmation form for you right now.", style = G.text(15, color = G.p.muted)); Spacer(Modifier.height(14.dp))
                GButton("Home", small = true) { PageClose.home?.invoke() ?: nav.back() } }
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    item {
                        GCard(Modifier.fillMaxWidth()) {
                            Text(if (open) "Please confirm your equipment" else if (r.optString("status") == "reviewed") "Checked by IT — thank you" else "Answers sent — thank you", style = G.text(16, FontWeight.SemiBold, G.p.text))
                            GFaint("From ${r.optString("created_by")} · ${ago(r.optString("created_at"))}${r.s("due")?.let { " · reply by $it" } ?: ""}")
                            if (open && ans.isNotEmpty()) { Spacer(Modifier.height(10.dp)); LinearProgressIndicator(progress = { done / ans.size.toFloat() }, modifier = Modifier.fillMaxWidth(), color = toneColor(Tone.Ok), trackColor = G.p.line); GFaint("$done of ${ans.size} answered") }
                            r.s("message")?.let { Spacer(Modifier.height(8.dp)); Text(it, style = G.text(14, color = G.p.text)) }
                        }
                    }
                    item {
                        GSection("Listed under your name", ans.size) {
                            if (ans.isEmpty()) GFaint("IT has nothing listed under your name — add below anything company-owned that you use.")
                            ans.forEachIndexed { i, a ->
                                if (i > 0) Spacer(Modifier.height(12.dp))
                                Text(a.optString("name"), style = G.text(14, FontWeight.SemiBold, G.p.text))
                                GFaint(listOfNotNull(a.s("manufacturer"), a.s("model"), a.s("tag")?.let { "Tag $it" }, a.s("serial")?.let { "S/N $it" }).joinToString(" · "))
                                Spacer(Modifier.height(6.dp))
                                if (open) GSegmented(HAVE.map { it.key to it.value.first }, a.optString("have")) { k -> ans[i] = JSONObject(a.toString()).put("have", k) }
                                else HAVE[a.optString("have")]?.let { GBadge(it.first, it.second) }
                                if (a.optString("have") in listOf("no", "different")) {
                                    Spacer(Modifier.height(6.dp))
                                    if (open) GField("", a.optString("note"), { v -> ans[i] = JSONObject(a.toString()).put("note", v) },
                                        if (a.optString("have") == "no") "Where is it? (returned, with someone else, lost…)" else "What's different? (serial, model, damaged…)")
                                    else a.s("note")?.let { GFaint(it) }
                                }
                            }
                        }
                    }
                    item {
                        GSection("Anything else company-owned with you?", extra.size) {
                            extra.forEachIndexed { i, x ->
                                if (i > 0) Spacer(Modifier.height(12.dp))
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Text("Item ${i + 1}", style = G.text(13, FontWeight.SemiBold, G.p.text), modifier = Modifier.weight(1f))
                                    if (open) IconButton(onClick = { extra.removeAt(i) }) { Icon(Icons.Outlined.Delete, "Remove", tint = G.p.muted) }
                                }
                                if (open) {
                                    GChoice("Type", TYPES.map { it to it }, x.optString("type").ifBlank { "Laptop" }) { v -> extra[i] = JSONObject(x.toString()).put("type", v) }
                                    GField("Make & model", x.optString("make_model"), { v -> extra[i] = JSONObject(x.toString()).put("make_model", v) })
                                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        GField("Serial no. (on the label)", x.optString("serial"), { v -> extra[i] = JSONObject(x.toString()).put("serial", v) }, modifier = Modifier.weight(1f))
                                        GField("Asset tag (if any)", x.optString("tag"), { v -> extra[i] = JSONObject(x.toString()).put("tag", v) }, modifier = Modifier.weight(1f))
                                    }
                                } else GFaint(listOfNotNull(x.s("type"), x.s("make_model"), x.s("serial")?.let { "S/N $it" }, x.s("tag")?.let { "Tag $it" }).joinToString(" · "))
                            }
                            if (open) { Spacer(Modifier.height(8.dp)); GButton("Add an item", small = true, icon = Icons.Outlined.Add) { extra.add(JSONObject().put("type", "Laptop").put("make_model", "").put("serial", "").put("tag", "").put("note", "")) } }
                            if (!open && extra.isEmpty()) GFaint("Nothing added.")
                        }
                    }
                    item {
                        GCard(Modifier.fillMaxWidth()) {
                            if (open) {
                                GField("Where do you usually work?", loc, { loc = it }, "Office, floor, site…")
                                Spacer(Modifier.height(8.dp))
                                GField("Anything else for IT?", comment, { comment = it })
                                Spacer(Modifier.height(10.dp))
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    GFaint(if (done < ans.size) "Answer ${ans.size - done} more item(s) to send." else "Ready to send.", )
                                    Spacer(Modifier.weight(1f))
                                    GButton(if (busy) "Sending…" else "Send to IT", primary = true, icon = Icons.Outlined.Send) {
                                        if (busy || done < ans.size) return@GButton
                                        busy = true
                                        val body = JSONObject().put("items", JSONArray(ans.map { JSONObject(it.toString()) })).put("extra", JSONArray(extra.map { JSONObject(it.toString()) })).put("comment", comment).put("location", loc)
                                        scope.launch {
                                            runCatching { Net.post("/app/api/asset-confirm/${r.optInt("id")}/submit", body) }
                                                .onSuccess { GToast.show("Thank you — IT has your answers") }.onFailure { GToast.show(it.message ?: "Failed") }
                                            busy = false; data.reload()
                                        }
                                    }
                                }
                            } else {
                                Text("Where you usually work: ${loc.ifBlank { "—" }}", style = G.text(13, color = G.p.text))
                                if (comment.isNotBlank()) Text("Note for IT: $comment", style = G.text(13, color = G.p.text))
                            }
                        }
                    }
                    if (reqs.size > 1) item {
                        GSection("Earlier forms", reqs.size - 1) {
                            reqs.filter { it !== r }.forEach { x -> GRow("Form from ${x.optString("created_by")}", "${ago(x.optString("created_at"))} · ${x.optString("status")}", onClick = { nav.open("/my-assets?r=${x.optInt("id")}") }) }
                        }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
}
