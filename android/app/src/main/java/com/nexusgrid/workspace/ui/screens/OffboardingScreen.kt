package com.nexusgrid.workspace.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.PersonOff
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Text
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

// Native version of the dashboard's Leaving & lifecycle (frontend/src/pages/Offboarding.tsx). Backend: lifecycle.py / leavelinks.py
// GET /app/api/offboarding {cases, people, counts, reasons}, GET /requests {requests, links, admin}, POST /{id}/check {i, done},
// POST /requests/{id}/status {status: "dismissed"}, POST /{id}/cancel.
// Shows every case, request and auto-detected joiner / mover; ticks the checklist, dismisses requests, cancels processes that have not run.
// Since batch 53 also natively (LeavingActions.kt): start a process (also from a shared-link request), edit, Schedule, Preview, Switch off now /
// Run again (username typed), and for admins Switch someone off now. Only the shared-link admin and the access map stay on the full page.
private val TONE = mapOf("draft" to Tone.Neutral, "scheduled" to Tone.Info, "running" to Tone.Warn, "done" to Tone.Ok, "issues" to Tone.Warn, "failed" to Tone.Crit, "cancelled" to Tone.Neutral)
private val LABEL = mapOf("draft" to "Draft", "scheduled" to "Scheduled", "running" to "In progress", "done" to "Done", "issues" to "Needs attention", "failed" to "Failed", "cancelled" to "Cancelled")
private fun whenOf(c: JSONObject): String { val ld = c.optString("last_day").takeIf { it.isNotBlank() && it != "null" } ?: return "no date"; val n = c.optInt("days_left")
    return ld + if (c.optString("status") in setOf("scheduled", "draft")) (if (n == 0) " · today" else if (n > 0) " · in $n day${if (n == 1) "" else "s"}" else " · ${-n} day(s) ago") else "" }

@Composable
fun OffboardingScreen(path: String, nav: NativeNav) {
    val me = (Net.auth.collectAsState().value as? Auth.SignedIn)?.me
    val allowed = me != null && (me.hr || me.can("feature:offboard") || me.can("feature:estate"))
    val scope = rememberCoroutineScope()
    val data = rememberLoad(every = 30_000) { if (allowed) Net.getObj("/app/api/offboarding") else JSONObject() }
    val rq = rememberLoad(every = 30_000) { if (allowed) runCatching { Net.getObj("/app/api/offboarding/requests") }.getOrDefault(JSONObject()) else JSONObject() }
    var tab by remember { mutableStateOf(if (path.contains("tab=people")) "people" else "leaving") }
    var open by remember { mutableStateOf<Int?>(null) }; var cancel by remember { mutableStateOf<JSONObject?>(null) }
    var newCase by remember { mutableStateOf<JSONObject?>(null) }; var direct by remember { mutableStateOf(false) }      // batch 53 (JSONObject() = no request)
    BackHandler(enabled = open != null) { open = null }
    fun act(f: suspend () -> Unit, ok: String) = scope.launch { runCatching { f() }.onSuccess { GToast.show(ok) }.onFailure { GToast.show(it.message ?: "Failed") }; data.reload(); rq.reload() }
    val d = data.value
    val cases = d?.optJSONArray("cases")?.objs().orEmpty(); val reasons = d?.optJSONObject("reasons") ?: JSONObject()
    val c = open?.let { id -> cases.firstOrNull { it.optInt("id") == id } }
    GPage(c?.let { "${it.optString("name")} — leaving" } ?: "Leaving & lifecycle", c?.let { listOf(it.optString("title"), it.optString("department"), it.optString("username")).filter { s -> s.isNotBlank() && s != "null" }.joinToString(" · ") }
        ?: "Access is switched off everywhere on the last day — and new people are set up automatically.", Icons.Outlined.PersonOff, Color(0xFFFF9F0A) to Color(0xFFFF453A),
        onBack = { if (open != null) open = null else nav.back() }, actions = { if (allowed && open == null) GButton("Start", small = true, primary = true, icon = Icons.Outlined.Add) { newCase = JSONObject() } }) {
        when {
            !allowed -> Column(Modifier.padding(14.dp)) { GEmpty("Leaving & lifecycle is not part of your access.") }
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(3)
            c != null -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                val st = c.optString("status")
                item { GCard(Modifier.fillMaxWidth()) {
                    Row { GBadge(LABEL[st] ?: st, TONE[st] ?: Tone.Neutral) }
                    KvRow("Last working day", whenOf(c)); KvRow("Reason", reasons.optString(c.optString("reason")).ifBlank { c.optString("reason") }); KvRow("Hand-over to", c.opt("manager"))
                    if (c.optBoolean("disable_now")) KvRow("Switch off", "immediately when scheduled")
                    c.optString("notes").takeIf { it.isNotBlank() && it != "null" }?.let { GFaint(it) }
                } }
                item { GSection("Checklist") {
                    c.optJSONArray("checklist")?.objs().orEmpty().forEachIndexed { i, x ->
                        Row(Modifier.fillMaxWidth().defaultMinSize(minHeight = 48.dp).clickable { act({ Net.post("/app/api/offboarding/${c.optInt("id")}/check", JSONObject().put("i", i).put("done", !x.optBoolean("done"))) }, "Saved") }, verticalAlignment = Alignment.CenterVertically) {
                            Checkbox(x.optBoolean("done"), null); Text(x.optString("t").ifBlank { x.optString("text") }, style = G.text(14, color = if (x.optBoolean("done")) G.p.muted else G.p.text))
                        }
                    }
                } }
                c.optJSONObject("job")?.let { j -> item { GSection(if (j.optBoolean("dry_run")) "Preview" else "What was done") {
                    val steps = j.optJSONArray("steps")?.objs().orEmpty()
                    if (steps.isEmpty()) GFaint("Waiting for the runner (it checks every minute)…")
                    steps.forEach { s -> GRow((if (s.optBoolean("ok")) "✓ " else "✗ ") + s.optString("name"), s.optString("detail")) }
                    j.optJSONArray("assets")?.takeIf { it.length() > 0 }?.let { a -> GFaint("Equipment to collect: " + (0 until a.length()).joinToString(", ") { a.optString(it) }) }
                } } }
                item { GSection("Next step") {
                    when (st) {
                        "draft" -> GFaint("Review it, then Schedule — or Preview what will happen first.")
                        "scheduled" -> GFaint("Access is switched off on the last day. You can preview it or switch off now.")
                        "issues", "failed" -> GFaint("Something did not finish. Check the steps above and Run again.")
                        "running" -> GFaint("In progress — this page refreshes by itself.")
                        else -> GFaint("Finished.")
                    }
                    if (st in setOf("draft", "scheduled")) GButton("Cancel the process", small = true) { cancel = c }
                } }
                item { LeavingCaseActions(c, reasons) { data.reload() } }
                item { Spacer(Modifier.height(80.dp)) }
            }
            else -> {
                val counts = d.optJSONObject("counts") ?: JSONObject()
                val newReq = rq.value?.optJSONArray("requests")?.objs().orEmpty().filter { it.optString("status") == "new" }
                val groups = listOf("Needs attention" to cases.filter { it.optString("status") in setOf("issues", "failed") }, "In progress" to cases.filter { it.optString("status") == "running" },
                    "Upcoming" to cases.filter { it.optString("status") == "scheduled" }, "Drafts" to cases.filter { it.optString("status") == "draft" }, "Finished" to cases.filter { it.optString("status") in setOf("done", "cancelled") })
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    item { Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        GTile("Upcoming", "${counts.optInt("upcoming")}", modifier = Modifier.weight(1f), tone = if (counts.optInt("upcoming") > 0) Tone.Info else Tone.Neutral)
                        GTile("In progress", "${counts.optInt("running")}", modifier = Modifier.weight(1f), tone = if (counts.optInt("running") > 0) Tone.Warn else Tone.Neutral)
                        GTile("Need attention", "${counts.optInt("attention")}", modifier = Modifier.weight(1f), tone = if (counts.optInt("attention") > 0) Tone.Crit else Tone.Neutral) } }
                    item { GSegmented(listOf("leaving" to "Leaving", "people" to "New & moved people"), tab) { tab = it } }
                    if (tab == "leaving") {
                        if (newReq.isNotEmpty()) item { GSection("Requests from the shared link · ${newReq.size} waiting") {
                            newReq.forEach { r ->
                                Text(r.optString("person"), style = G.text(14, FontWeight.SemiBold, G.p.text))
                                GFaint("last day ${r.optString("last_day")} · ${reasons.optString(r.optString("reason")).ifBlank { r.optString("reason") }} · asked by ${r.optString("by_name")} (${r.optString("by_contact")})")
                                listOf(r.optString("takeover").takeIf { it.isNotBlank() }?.let { "Takes over: $it" }, r.optString("equipment").takeIf { it.isNotBlank() }?.let { "Equipment: $it" }, r.optString("notes").takeIf { it.isNotBlank() })
                                    .filterNotNull().takeIf { it.isNotEmpty() }?.let { GFaint(it.joinToString("\n")) }
                                @OptIn(ExperimentalLayoutApi::class)
                                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                    GButton("Open a process", small = true, primary = true) { newCase = r }
                                    GButton("Dismiss", small = true) { act({ Net.post("/app/api/offboarding/requests/${r.optInt("id")}/status", JSONObject().put("status", "dismissed")) }, "Request dismissed") }
                                }
                                Spacer(Modifier.height(8.dp))
                            }
                        } }
                        if (cases.isEmpty()) item { GEmpty("Nobody is leaving. Start a leaving process when someone hands in their notice.") }
                        groups.filter { it.second.isNotEmpty() }.forEach { (title, list) ->
                            item(key = title) { GSection(title, list.size) { list.forEach { x ->
                                GRow(x.optString("name"), "${listOf(x.optString("title"), x.optString("department")).filter { it.isNotBlank() && it != "null" }.joinToString(" · ").ifBlank { x.optString("username") }} · last day ${whenOf(x)} · ${x.optString("reason_label")}",
                                    onClick = { open = x.optInt("id") }, trailing = { GBadge(LABEL[x.optString("status")] ?: x.optString("status"), TONE[x.optString("status")] ?: Tone.Neutral) }) } } }
                        }
                        item {
                            @OptIn(ExperimentalLayoutApi::class)
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                GButton("Start a leaving process", small = true, primary = true) { newCase = JSONObject() }
                                if (rq.value?.optBoolean("admin") == true) GButton("Switch someone off now", small = true) { direct = true }
                            }
                        }
                        item { GFaint("The shared request link and the access map are on the full page.") }
                        item { GButton("Open the full page", small = true) { nav.web("/offboarding") } }
                    } else {
                        val ppl = d.optJSONArray("people")?.objs().orEmpty()
                        item { GSection("Set up automatically · when an account appears in AD or changes department", ppl.size) {
                            if (ppl.isEmpty()) GFaint("Nothing yet. Create a user in Active Directory and it shows up here with what was set up for them.")
                            ppl.forEach { j -> Text((if (j.optString("kind") == "joiner") "New: " else "Moved: ") + j.optString("name").ifBlank { j.optString("user") }, style = G.text(14, FontWeight.SemiBold, G.p.text))
                                GFaint(agoAny(j.opt("at")))
                                j.optJSONArray("steps")?.objs()?.forEach { s -> GFaint((if (s.optBoolean("ok")) "✓ " else "✗ ") + s.optString("name") + (s.optString("detail").takeIf { it.isNotBlank() }?.let { " — $it" } ?: "")) }
                                Spacer(Modifier.height(6.dp)) }
                        } }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
    newCase?.let { r -> NewLeavingCase(reasons, r.takeIf { it.length() > 0 }, onClose = { newCase = null }) { id -> newCase = null; data.reload(); rq.reload(); open = id } }
    if (direct) SwitchOffNowDialog(reasons, onClose = { direct = false }) { id -> direct = false; data.reload(); open = id }
    cancel?.let { x -> GConfirm("Cancel ${x.optString("name")}'s leaving process?", "Nothing is switched off. You can start a new process later.", "Cancel the process", danger = true, onDismiss = { cancel = null }) {
        cancel = null; act({ Net.post("/app/api/offboarding/${x.optInt("id")}/cancel") }, "Cancelled") } }
}
