package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

/*
 * Batch 53: the parts of Leaving & lifecycle that switch accounts off, natively (web pages/Offboarding.tsx → NewCase, CaseView, SwitchOffNow).
 * Same calls: POST /api/offboarding (draft) [+ requests/{id}/status converted], PUT /api/offboarding/{id}, POST /{id}/schedule | preview | run {confirm} |
 * cancel, GET /api/lifecycle/jobs/{job} (preview polling), POST /api/offboarding/direct (admins). Switching off always needs the username typed.
 */

/** Start a leaving process (draft), optionally from a shared-link request. Returns the new case id. */
@Composable
internal fun NewLeavingCase(reasons: JSONObject, req: JSONObject?, onClose: () -> Unit, onDone: (Int) -> Unit) {
    val scope = rememberCoroutineScope()
    var who by remember { mutableStateOf<List<Hit>>(emptyList()) }; var mgr by remember { mutableStateOf<List<Hit>>(emptyList()) }
    var last by remember { mutableStateOf(req?.optString("last_day")?.takeIf { it.isNotBlank() } ?: java.time.LocalDate.now().plusDays(14).toString()) }
    var reason by remember { mutableStateOf(req?.optString("reason")?.takeIf { it.isNotBlank() } ?: "resignation") }; var now by remember { mutableStateOf(false) }
    var notes by remember { mutableStateOf(req?.let { r -> listOfNotNull("Requested via the shared link by ${r.optString("by_name")} (${r.optString("by_contact")}).",
        r.optString("takeover").takeIf { it.isNotBlank() }?.let { "Takes over: $it" }, r.optString("equipment").takeIf { it.isNotBlank() }?.let { "Equipment: $it" }, r.optString("notes").takeIf { it.isNotBlank() }).joinToString("\n") } ?: "") }
    var busy by remember { mutableStateOf(false) }
    GDialog(req?.let { "Leaving request: ${it.optString("person")}" } ?: "Start a leaving process", onClose, footer = {
        GButton("Cancel", onClick = onClose)
        GButton(if (busy) "Saving…" else "Create draft", primary = true) {
            val u = who.firstOrNull()?.key ?: run { GToast.show("Pick who is leaving"); return@GButton }
            if (busy) return@GButton; busy = true
            scope.launch {
                runCatching { Net.post("/app/api/offboarding", JSONObject().put("username", u).put("manager", mgr.firstOrNull()?.key ?: "").put("last_day", last).put("reason", reason).put("disable_now", now).put("notes", notes)) }
                    .onSuccess { r -> val id = r.optInt("id")
                        req?.let { runCatching { Net.post("/app/api/offboarding/requests/${it.optInt("id")}/status", JSONObject().put("status", "converted").put("case_id", id)) } }
                        GToast.show("Saved as a draft — review it, then schedule it"); onDone(id) }
                    .onFailure { GToast.show(it.message ?: "Failed") }
                busy = false
            }
        }
    }) {
        GPersonPicker("Who is leaving?", who, { who = it.takeLast(1) }, single = true)
        GDateButton("Last working day", last, { last = it })
        GChoice("Reason", reasons.keys().asSequence().map { it to reasons.optString(it) }.toList(), reason) { reason = it }
        GPersonPicker("Hand-over to (gets a task)", mgr, { mgr = it.takeLast(1) }, single = true, placeholder = "Their manager or successor…")
        GField("Notes for HR and IT", notes, { notes = it }, lines = 3)
        GSwitch("Switch access off immediately when I schedule it (for terminations)", now) { now = it }
    }
}

/** The actions of one case: edit while draft/scheduled, Schedule, Preview, Switch off now (typed username), Run again. */
@Composable
internal fun LeavingCaseActions(c: JSONObject, reasons: JSONObject, onChanged: () -> Unit) {
    val p = G.p; val scope = rememberCoroutineScope()
    val id = c.optInt("id"); val st = c.optString("status"); val editable = st in setOf("draft", "scheduled")
    var busy by remember { mutableStateOf(false) }; var run by remember { mutableStateOf(false) }; var conf by remember { mutableStateOf("") }
    var pvJob by remember(id) { mutableStateOf<Int?>(null) }; var pv by remember(id) { mutableStateOf<JSONObject?>(null) }
    fun act(path: String, body: JSONObject? = null, ok: String) { busy = true
        scope.launch { runCatching { Net.post("/app/api/offboarding/$id/$path", body ?: JSONObject()) }.onSuccess { GToast.show(ok) }.onFailure { GToast.show(it.message ?: "Failed") }; busy = false; onChanged() } }
    fun save(k: String, v: Any) = scope.launch {
        runCatching { Net.put("/app/api/offboarding/$id", JSONObject().put("username", c.optString("username")).put("last_day", c.optString("last_day")).put("reason", c.optString("reason"))
            .put("manager", c.optString("manager")).put("disable_now", c.optBoolean("disable_now")).put("notes", c.optString("notes")).put(k, v)) }.onFailure { GToast.show(it.message ?: "Failed") }; onChanged() }
    LaunchedEffect(pvJob) { val j = pvJob ?: return@LaunchedEffect; repeat(60) { runCatching { Net.getObj("/app/api/lifecycle/jobs/$j") }.getOrNull()?.let { pv = it; if (it.optString("status") !in setOf("queued", "running")) return@LaunchedEffect }; delay(3000) } }
    if (editable) GSection("Details") {
        GDateButton("Last working day", c.optString("last_day"), { save("last_day", it) })
        GChoice("Reason", reasons.keys().asSequence().map { it to reasons.optString(it) }.toList(), c.optString("reason")) { save("reason", it) }
        var mgr by remember(id) { mutableStateOf(c.optString("manager").takeIf { it.isNotBlank() && it != "null" }?.let { listOf(Hit("user", it, it, "")) } ?: emptyList()) }
        GPersonPicker("Hand-over to", mgr, { mgr = it.takeLast(1); save("manager", it.lastOrNull()?.key ?: "") }, single = true)
    }
    pv?.let { j -> GSection("Preview — nothing is changed") {
        val steps = j.optJSONArray("steps")?.objs().orEmpty()
        if (steps.isEmpty()) GFaint("Checking the systems (up to a minute)…")
        steps.forEach { s -> GRow((if (s.optBoolean("ok")) "✓ " else "✗ ") + s.optString("name"), s.optString("detail")) }
    } }
    if (editable || st in setOf("issues", "failed")) GSection("Actions") {
        @OptIn(ExperimentalLayoutApi::class)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (st == "draft") GButton("Schedule", small = true, primary = true, icon = Icons.Outlined.Event) { if (!busy) act("schedule", ok = "Scheduled") }
            if (editable) GButton("Preview what will happen", small = true, icon = Icons.Outlined.Visibility) { scope.launch {
                runCatching { Net.post("/app/api/offboarding/$id/preview") }.onSuccess { pv = null; pvJob = it.optInt("job").takeIf { j -> j > 0 } }.onFailure { GToast.show(it.message ?: "Failed") } } }
            if (editable) GButton("Switch off now…", small = true, icon = Icons.Outlined.PowerSettingsNew) { conf = ""; run = true }
            if (st in setOf("issues", "failed")) GButton("Run again…", small = true, icon = Icons.Outlined.Refresh) { conf = ""; run = true }
        }
    }
    if (run) GDialog("Switch off ${c.optString("name")} now?", { run = false }, footer = {
        GButton("Cancel") { run = false }
        GButton(if (busy) "Starting…" else "Switch off now", icon = Icons.Outlined.PowerSettingsNew) {
            if (conf.trim().equals(c.optString("username"), true) && !busy) { run = false; act("run", JSONObject().put("confirm", conf.trim()), "Started — it takes a minute or two") } else GToast.show("Type the username exactly") }
    }) {
        Text("This switches off ${c.optString("name")}'s account and access now: AD, sign-in, tickets, vault, phone alerts. Nothing is deleted.", style = G.text(14, color = p.text))
        Text("Type ${c.optString("username")} to confirm", style = G.text(13, FontWeight.SemiBold, p.crit))
        SecretField(conf, { conf = it }, c.optString("username"), secret = false)
    }
}

/** Admins only: switch someone off at once — no review, no schedule; who asked is recorded (web SwitchOffNow). */
@Composable
internal fun SwitchOffNowDialog(reasons: JSONObject, onClose: () -> Unit, onDone: (Int) -> Unit) {
    val p = G.p; val scope = rememberCoroutineScope()
    var who by remember { mutableStateOf<List<Hit>>(emptyList()) }; var mgr by remember { mutableStateOf<List<Hit>>(emptyList()) }
    var asked by remember { mutableStateOf("") }; var reason by remember { mutableStateOf("termination") }; var note by remember { mutableStateOf("") }; var conf by remember { mutableStateOf("") }
    var ok by remember { mutableStateOf(false) }; var busy by remember { mutableStateOf(false) }
    val u = who.firstOrNull()?.key ?: ""
    GDialogFull("Switch someone off now", onClose) {
        androidx.compose.foundation.lazy.LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            item { GCard(Modifier.fillMaxWidth()) { Text("No review, no schedule.", style = G.text(14, FontWeight.Bold, p.crit))
                GFaint("Use this when a senior person asks you to remove someone. Their AD account, sign-in, tickets, vault, equipment record and VPN devices are switched off straight away. Nothing is deleted. Who asked and why is saved in the record and the audit log.") } }
            item { GPersonPicker("Who?", who, { who = it.takeLast(1) }, single = true) }
            item { GField("Who asked for this? *", asked, { asked = it }, "e.g. Mr Roy (CEO)") }
            item { GChoice("Reason", reasons.keys().asSequence().map { it to reasons.optString(it) }.toList(), reason) { reason = it } }
            item { GField("Note (optional)", note, { note = it }) }
            item { GPersonPicker("Hand-over to (gets a task)", mgr, { mgr = it.takeLast(1) }, single = true, placeholder = "Their manager or successor…") }
            item { Text("Type the username ${u.ifBlank { "…" }} to confirm", style = G.text(13, FontWeight.SemiBold, p.crit)); SecretField(conf, { conf = it }, u, secret = false) }
            item { GSwitch("I confirm ${asked.trim().ifBlank { "the person named above" }} asked for this.", ok) { ok = it } }
            item { GButton(if (busy) "Starting…" else "Switch off now", icon = Icons.Outlined.PowerSettingsNew) {
                when { u.isBlank() -> GToast.show("Pick who"); asked.trim().length < 2 -> GToast.show("Say who asked for this"); !conf.trim().equals(u, true) -> GToast.show("Type the username exactly")
                    !ok -> GToast.show("Tick the confirmation"); busy -> Unit
                    else -> { busy = true; scope.launch { runCatching { Net.post("/app/api/offboarding/direct", JSONObject().put("username", u).put("manager", mgr.firstOrNull()?.key ?: "")
                        .put("requested_by", asked.trim()).put("reason", reason).put("reason_text", note).put("confirm", conf.trim())) }
                        .onSuccess { GToast.show("Started — the account is being switched off everywhere"); onDone(it.optInt("id")) }.onFailure { GToast.show(it.message ?: "Failed"); busy = false } } } }
            } }
            item { Spacer(Modifier.height(60.dp)) }
        }
    }
}
