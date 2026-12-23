package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.FactCheck
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Search
import androidx.compose.foundation.background
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.draw.clip
import androidx.compose.material.icons.outlined.NotificationsActive
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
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
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate

// Native version of the dashboard's Asset confirmation admin page (frontend/src/pages/AssetConfirm.tsx → default). Backend: asset_confirm.py
// GET /app/api/asset-confirm {requests, can_edit}, POST /send {usernames, groups, everyone, message, due}, POST /{id}/remind.
// Reviewing an answer (updates Snipe-IT item by item) is native since batch 46: AssetReview below (GET /{id}, /asset-confirm-lookup?q, POST /{id}/review {ops, note}).
private val TONE = mapOf("sent" to Tone.Info, "submitted" to Tone.Warn, "reviewed" to Tone.Ok)
private val LABEL = mapOf("sent" to "waiting for them", "submitted" to "to review", "reviewed" to "done")

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AssetConfirmScreen(path: String, nav: NativeNav) {
    val me = (Net.auth.collectAsState().value as? Auth.SignedIn)?.me
    val allowed = me?.can("feature:asset_confirm") == true
    val scope = rememberCoroutineScope()
    val data = rememberLoad { if (allowed) Net.getObj("/app/api/asset-confirm") else JSONObject() }
    var st by remember { mutableStateOf("submitted") }; var q by remember { mutableStateOf("") }
    val to = Regex("[?&]to=([^&]*)").find(path)?.groupValues?.get(1)
    var send by remember { mutableStateOf(to != null) }
    var review by remember { mutableStateOf(Regex("[?&]review=(\\d+)").find(path)?.groupValues?.get(1)?.toIntOrNull()) }       // also opened from the Inbox
    val d = data.value
    val reqs = d?.optJSONArray("requests")?.objs().orEmpty()
    val canEdit = d?.optBoolean("can_edit") == true
    GPage("Asset confirmation", "Ask people to confirm the IT equipment they hold · review their answers and update Snipe-IT", Icons.Outlined.FactCheck,
        Color(0xFF22A86A) to Color(0xFF1797C8), onBack = nav::back,
        actions = { if (canEdit) GButton("Send a form", small = true, primary = true, icon = Icons.AutoMirrored.Outlined.Send) { send = true } }) {
        when {
            !allowed -> Column(Modifier.padding(14.dp)) { GEmpty("You don't have access to this.") }
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(3)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                val n = { s: String -> reqs.count { it.optString("status") == s } }
                val rs = reqs.filter { (st == "all" || it.optString("status") == st) && (q.isBlank() || (it.optString("name") + " " + it.optString("username")).contains(q.trim(), true)) }
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    item {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            GTile("To review", "${n("submitted")}", "answers to check", Modifier.weight(1f), if (n("submitted") > 0) Tone.Warn else Tone.Neutral)
                            GTile("Waiting", "${n("sent")}", "yet to reply", Modifier.weight(1f), Tone.Info)
                            GTile("Done", "${n("reviewed")}", "updated in Snipe-IT", Modifier.weight(1f), Tone.Ok)
                        }
                    }
                    item { GTile("Reported missing", "${reqs.sumOf { it.optInt("missing") }}", "${reqs.sumOf { it.optInt("extra") }} extra item(s) reported", Modifier.fillMaxWidth()) }
                    item { GSearch(q, { q = it }, "Search people…", Modifier.fillMaxWidth()) }
                    item { GSegmented(listOf("submitted" to "To review", "sent" to "Waiting", "reviewed" to "Done", "all" to "All"), st) { st = it } }
                    if (rs.isEmpty()) item { GEmpty("Nothing here.") }
                    items(rs, key = { it.optInt("id") }) { r ->
                        GCard(Modifier.fillMaxWidth(), onClick = { review = r.optInt("id") }) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                GAvatar(r.optString("name"), r.optString("username"), null, 38.dp); Spacer(Modifier.width(10.dp))
                                Column(Modifier.weight(1f)) {
                                    Text(r.optString("name"), style = G.text(14, FontWeight.SemiBold, G.p.text))
                                    GFaint("${r.optString("username")} · sent ${agoAny(r.opt("created_at"))} by ${r.optString("created_by")}" + (r.optString("due").takeIf { it.isNotBlank() && it != "null" }?.let { " · due $it" } ?: ""))
                                    @OptIn(ExperimentalLayoutApi::class)
                                    FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                        if (r.optInt("count") > 0) GBadge("${r.optInt("count")} listed"); if (r.optInt("missing") > 0) GBadge("${r.optInt("missing")} not with them", Tone.Crit)
                                        if (r.optInt("different") > 0) GBadge("${r.optInt("different")} differ", Tone.Warn); if (r.optInt("extra") > 0) GBadge("${r.optInt("extra")} extra", Tone.Warn)
                                    }
                                }
                                Column(horizontalAlignment = Alignment.End) {
                                    GBadge(LABEL[r.optString("status")] ?: r.optString("status"), TONE[r.optString("status")] ?: Tone.Neutral)
                                    if (r.optString("status") == "sent" && canEdit) IconButton(onClick = { scope.launch { runCatching { Net.post("/app/api/asset-confirm/${r.optInt("id")}/remind") }.onSuccess { GToast.show("Reminder sent") }.onFailure { GToast.show(it.message ?: "Failed") } } }) {
                                        Icon(Icons.Outlined.NotificationsActive, "Send a reminder", tint = G.p.muted) }
                                }
                            }
                        }
                    }
                    item { GFaint("Tap someone to review their answers (opens the review on the full page, where each change is applied to Snipe-IT).") }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
    if (send) SendForm(to ?: "", onClose = { send = false }) { send = false; st = "sent"; data.reload() }
    review?.let { id -> AssetReview(id, canEdit, onClose = { review = null }) { review = null; data.reload() } }
}

@Composable
private fun SendForm(initial: String, onClose: () -> Unit, onDone: () -> Unit) {
    val scope = rememberCoroutineScope()
    var who by remember { mutableStateOf(if (initial.isNotBlank()) listOf(Hit("user", initial, initial, "")) else emptyList()) }
    var everyone by remember { mutableStateOf(false) }; var busy by remember { mutableStateOf(false) }
    var msg by remember { mutableStateOf("IT is updating the equipment register. Please check the list below, tick what you have with you, and add anything that is missing (laptop, phone, monitor, headset, dock…).") }
    var due by remember { mutableStateOf(LocalDate.now().plusDays(7).toString()) }
    GDialog("Send an asset confirmation form", onClose, footer = {
        GButton("Cancel", onClick = onClose)
        GButton(if (busy) "Collecting their items…" else "Send", primary = true, icon = Icons.AutoMirrored.Outlined.Send) {
            if (busy || (who.isEmpty() && !everyone)) { GToast.show("Pick people (or everyone)"); return@GButton }; busy = true
            scope.launch { runCatching { Net.post("/app/api/asset-confirm/send", JSONObject().put("usernames", JSONArray(who.filter { it.kind == "user" }.map { it.key })).put("groups", JSONArray(who.filter { it.kind == "group" }.map { it.key }))
                .put("everyone", everyone).put("message", msg).put("due", due)) }.onSuccess { GToast.show("Form sent to ${it.optInt("sent")} people"); onDone() }.onFailure { GToast.show(it.message ?: "Failed"); busy = false } }
        }
    }) {
        GPersonPicker("Send to", who, { who = it })
        GSwitch("Everyone with an AD account", everyone) { everyone = it }
        GField("Message", msg, { msg = it }, lines = 4)
        GDateButton("Reply by", due, { due = it })
        GFaint("Each person gets a notification and a form listing what Snipe-IT shows under their name. When they answer, you get a notification to review it.")
    }
}

// ---------------------------------------------------------------- batch 46: the review pop-up (web AssetConfirm.tsx → Review)
private val HAVE = mapOf("yes" to ("Have it" to Tone.Ok), "no" to ("Don't have it" to Tone.Crit), "different" to ("Details differ" to Tone.Warn))
private val OPS = listOf("audit" to "Mark audited (confirmed)", "checkin" to "Check it in (not with them)", "note_add" to "Add their note to the asset", "skip" to "Leave as is")

@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable
internal fun AssetReview(id: Int, canEdit: Boolean, onClose: () -> Unit, onDone: () -> Unit) {
    val scope = rememberCoroutineScope(); val p = G.p
    val r = rememberLoad(id) { Net.getObj("/app/api/asset-confirm/$id") }.value
    val ops = remember { mutableStateMapOf<String, JSONObject>() }
    val found = remember { mutableStateMapOf<Int, List<JSONObject>>() }
    var note by remember { mutableStateOf("") }; var busy by remember { mutableStateOf(false) }
    LaunchedEffect(r) {                       // sensible defaults, like the web: audit what they have, check in what they don't, note differences
        r?.optJSONObject("response")?.optJSONArray("items")?.objs()?.forEachIndexed { i, it ->
            if (it.optString("kind") != "asset" || it.optInt("id") == 0) return@forEachIndexed
            ops["i$i"] = when (it.optString("have")) { "yes" -> JSONObject().put("op", "audit").put("id", it.optInt("id")); "no" -> JSONObject().put("op", "checkin").put("id", it.optInt("id"))
                else -> JSONObject().put("op", "note_add").put("id", it.optInt("id")).put("note", "${r.optString("name")} says: ${it.optString("note").ifBlank { "details differ" }}" + (it.optString("serial").takeIf { s -> s.isNotBlank() }?.let { s -> " (serial they see: $s)" } ?: "")) }
        }
    }
    val editable = canEdit && r?.optString("status") == "submitted"
    val n = ops.values.count { it.optString("op") != "skip" }
    GDialog(r?.optString("name") ?: "Loading…", onClose, footer = {
        if (editable) { GButton("Later", onClick = onClose); GButton(if (busy) "Updating Snipe-IT…" else "Update inventory ($n)", primary = true, icon = Icons.Outlined.Check) {
            if (busy) return@GButton; busy = true
            scope.launch {
                try { val res = Net.post("/app/api/asset-confirm/$id/review", JSONObject().put("ops", JSONArray(ops.values.filter { it.optString("op") != "skip" })).put("note", note)).optJSONArray("results")?.objs().orEmpty()
                    val bad = res.filter { !it.optBoolean("ok") }
                    GToast.show(if (bad.isNotEmpty()) "${res.size - bad.size} updated, ${bad.size} failed: ${bad[0].optString("error")}" else "Snipe-IT updated (${res.size} change(s))"); onDone()
                } catch (e: Exception) { GToast.show(e.message ?: "Failed") }
                busy = false
            } } }
        else GButton("Close", onClick = onClose)
    }) {
        if (r == null) { GSkeleton(2); return@GDialog }
        Row { GBadge(LABEL[r.optString("status")] ?: r.optString("status"), TONE[r.optString("status")] ?: Tone.Neutral) }
        GFaint("${r.optString("username")} · sent ${agoAny(r.opt("created_at"))} by ${r.optString("created_by")}" + (if (!r.isNull("submitted_at") && r.optString("submitted_at").isNotBlank()) " · answered ${agoAny(r.opt("submitted_at"))}" else " · not answered yet") +
            (if (!r.isNull("reviewed_at") && r.optString("reviewed_at").isNotBlank()) " · reviewed by ${r.optString("reviewed_by")} ${agoAny(r.opt("reviewed_at"))}" else ""))
        if (r.optString("status") == "sent") { GFaint("They haven't answered yet. ${r.optJSONObject("expected")?.optJSONArray("items")?.length() ?: 0} item(s) were listed for them."); return@GDialog }
        val resp = r.optJSONObject("response") ?: JSONObject()
        resp.optString("comment").takeIf { it.isNotBlank() }?.let { Text("“$it”" + (resp.optString("location").takeIf { l -> l.isNotBlank() }?.let { l -> " — works at $l" } ?: ""), style = G.text(14, color = p.text)) }
        Text("Listed in Snipe-IT", style = G.text(14, FontWeight.Bold, p.text))
        val items = resp.optJSONArray("items")?.objs().orEmpty()
        if (items.isEmpty()) GFaint("Nothing was listed under their name.")
        items.forEachIndexed { i, it -> val k = "i$i"
            Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(p.bg).padding(10.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) { Text(it.optString("name"), style = G.text(14, FontWeight.SemiBold, p.text))
                        GFaint(listOfNotNull(it.optString("tag").takeIf { t -> t.isNotBlank() }, it.optString("serial").takeIf { t -> t.isNotBlank() }?.let { s -> "S/N $s" }, it.optString("kind").takeIf { t -> t != "asset" }).joinToString(" · "))
                        it.optString("note").takeIf { t -> t.isNotBlank() }?.let { t -> Text("“$t”", style = G.text(12, color = p.warn)) } }
                    HAVE[it.optString("have")]?.let { (l, t) -> GBadge(l, t) }
                }
                if (editable && it.optString("kind") == "asset") { Spacer(Modifier.height(6.dp))
                    GChoice("", OPS, ops[k]?.optString("op") ?: "skip") { op -> ops[k] = JSONObject().put("op", op).put("id", it.optInt("id")).put("note", ops[k]?.optString("note")?.ifBlank { null } ?: "${r.optString("name")} says: ${it.optString("note")}") } }
            }
        }
        val extra = resp.optJSONArray("extra")?.objs().orEmpty()
        if (extra.isNotEmpty()) { Text("Also with them (not listed)", style = G.text(14, FontWeight.Bold, p.text))
            extra.forEachIndexed { i, x -> val k = "x$i"
                Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(p.bg).padding(10.dp)) {
                    Text("${x.optString("type").ifBlank { "Item" }} ${x.optString("make_model")}", style = G.text(14, FontWeight.SemiBold, p.text))
                    GFaint(listOfNotNull(x.optString("tag").takeIf { it.isNotBlank() }?.let { "tag $it" }, x.optString("serial").takeIf { it.isNotBlank() }?.let { "S/N $it" }, x.optString("note").takeIf { it.isNotBlank() }).joinToString(" · "))
                    if (editable) {
                        Spacer(Modifier.height(6.dp))
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            GButton("Find in Snipe-IT", small = true, icon = Icons.Outlined.Search) { val q = x.optString("tag").ifBlank { x.optString("serial").ifBlank { x.optString("make_model") } }
                                if (q.isNotBlank()) scope.launch { runCatching { found[i] = Net.getObj("/app/api/asset-confirm-lookup?q=${java.net.URLEncoder.encode(q, "UTF-8")}").optJSONArray("assets")?.objs().orEmpty() }.onFailure { e -> GToast.show(e.message ?: "Failed") } } }
                            found[i]?.forEach { a -> val on = ops[k]?.optInt("id") == a.optInt("id")
                                GButton("${a.optString("tag")} · ${a.optString("name").ifBlank { a.optString("model") }}" + (a.optString("assigned").takeIf { it.isNotBlank() }?.let { " (now: $it)" } ?: ""), small = true, primary = on) {
                                    ops[k] = JSONObject().put("op", "checkout_user").put("id", a.optInt("id")).put("username", r.optString("username")) } }
                        }
                        if (found[i]?.isEmpty() == true) GFaint("Not found — add it in Snipe-IT, then search again.")
                        if (ops[k] != null) Text("→ will be checked out to ${r.optString("name")}", style = G.text(12, FontWeight.SemiBold, p.ok))
                    }
                }
            }
        }
        if (editable) GField("Review note (kept with the form)", note, { note = it })
        r.optJSONObject("review")?.optJSONArray("ops")?.objs()?.takeIf { it.isNotEmpty() }?.let { done -> Text("What was changed", style = G.text(14, FontWeight.Bold, p.text))
            done.forEach { o -> Text("${if (o.optBoolean("ok")) "✓" else "✗"} ${o.optString("op")} #${o.opt("id")}" + (o.optString("error").takeIf { it.isNotBlank() }?.let { " — $it" } ?: ""), style = G.text(12, color = p.text)) } }
    }
}
