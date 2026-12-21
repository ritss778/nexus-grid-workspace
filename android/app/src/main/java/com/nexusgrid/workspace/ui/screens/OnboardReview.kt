package com.nexusgrid.workspace.ui.screens

import android.content.Intent
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder

/*
 * Batch 52: the parts of Onboarding that create accounts, natively (web pages/Onboarding.tsx → Review, DirectCreate, the password pop-up).
 * Same onboard.py calls with the list's CSRF token: save {id, hr}, final {id, hr} (approve & set up → AD account, mailbox, access),
 * reveal {id} (first password, shown once), direct {first_name, last_name, personal_email, requested_by, reason, hr}.
 * Every account-creating step asks once more, naming the person, before it is sent. Import from a spreadsheet stays on the full page.
 */
private const val OB = "/portal/onboard/api/"
private val PRESET_KEYS = listOf("dept", "title", "dash", "groups", "access", "devices", "software", "extras", "email", "ou")

private fun JSONObject.strList(k: String) = optJSONArray(k)?.strs().orEmpty()
private fun pairs(a: JSONArray?, k: Int = 0, v: Int = 1) = a?.let { x -> (0 until x.length()).mapNotNull { x.optJSONArray(it) }.map { it.optString(k) to it.optString(v) } }.orEmpty()
private fun objPairs(o: JSONObject?) = o?.keys()?.asSequence()?.map { it to o.optString(it) }?.toList().orEmpty()

/** The HR job-details form state (web `hr`), with array fields as lists. */
private class Hr(init: JSONObject) {
    val f = mutableStateMapOf<String, String>(); val lists = mutableStateMapOf<String, List<String>>()
    init { init.keys().forEach { k -> val v = init.opt(k); if (v is JSONArray) lists[k] = v.strs() else f[k] = v?.toString()?.takeIf { it != "null" } ?: "" } }
    operator fun get(k: String) = f[k] ?: ""
    fun list(k: String) = lists[k].orEmpty()
    fun toggle(k: String, v: String) { lists[k] = if (v in list(k)) list(k) - v else list(k) + v }
    fun preset(p: JSONObject) { PRESET_KEYS.forEach { k -> val v = p.opt(k) ?: return@forEach
        if (v is JSONArray) { if (v.length() > 0) lists[k] = v.strs() } else { val s = v.toString(); if (s.isNotBlank() && s != "null" && !(k == "title" && this["title"].isNotBlank())) f[k] = s } } }
    fun json() = JSONObject().apply { f.forEach { (k, v) -> put(k, v) }; lists.forEach { (k, v) -> put(k, JSONArray(v)) } }
}

/** Job details form shared by Review and Create-now (web .ob-form). */
@Composable
private fun HrFields(hr: Hr, lk: JSONObject, full: Boolean, superadmin: Boolean, onSavePreset: (String) -> Unit) {
    val p = G.p
    val presets = lk.optJSONArray("presets")?.objs().orEmpty()
    if (presets.isNotEmpty()) GChoiceMenuOb("Start from a role preset — fills the department, groups, access, devices and software", presets.map { it.optString("id") to it.optString("name") }, "") { id ->
        presets.firstOrNull { it.optString("id") == id }?.let { hr.preset(it); GToast.show("Preset “${it.optString("name")}” applied — check it and adjust") } }
    if (superadmin && full) { var n by remember { mutableStateOf("") }
        androidx.compose.foundation.layout.Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { GField("", n, { n = it }, "Name for a new preset", modifier = Modifier.weight(1f)); GButton("Save as preset", small = true) { if (n.isNotBlank()) onSavePreset(n.trim()) } } }
    GChoiceMenuOb("Company *", objPairs(lk.optJSONObject("companies")), hr["company"]) { hr.f["company"] = it }
    GChoiceMenuOb("Department *", pairs(lk.optJSONArray("depts")), hr["dept"]) { hr.f["dept"] = it }
    GField("Job title", hr["title"], { hr.f["title"] = it })
    if (full) { var mgr by remember { mutableStateOf(hr["manager"].takeIf { it.isNotBlank() }?.let { listOf(Hit("user", it, it, "")) } ?: emptyList()) }
        GPersonPicker("Manager", mgr, { mgr = it; hr.f["manager"] = it.firstOrNull()?.key ?: "" }, single = true) }
    GChoice("Employment", listOf("Full time", "Part time", "Contract", "Intern", "Consultant").map { it to it }, hr["employment"]) { hr.f["employment"] = it }
    GDateButton("Start date", hr["start_date"], { hr.f["start_date"] = it }, allowClear = true)
    GChoiceMenuOb("Account & mailbox", objPairs(lk.optJSONObject("email")), hr["email"]) { hr.f["email"] = it }
    if (full) { Text("Devices to prepare", style = G.text(12, FontWeight.SemiBold, p.muted)); MultiChips(lk.strList("devices").map { it to it }, hr.list("devices")) { hr.toggle("devices", it) } }
    Text("Access to give", style = G.text(12, FontWeight.SemiBold, p.muted)); MultiChips(lk.strList("access").map { it to it }, hr.list("access")) { hr.toggle("access", it) }
    if (full) {
        GField("Employee ID", hr["employee_id"], { hr.f["employee_id"] = it }, "e.g. GA-0231")
        GChoiceMenuOb("Work location", lk.strList("locations").map { it to it }, hr["location"]) { hr.f["location"] = it }
        GField("Shift / working hours", hr["shift"], { hr.f["shift"] = it }, "e.g. Mon–Fri 9:00–18:00")
        GField("First-day arrival time", hr["first_day_time"], { hr.f["first_day_time"] = it }, "09:00")
        GDateButton("Probation ends", hr["probation_end"], { hr.f["probation_end"] = it }, allowClear = true)
        GField("Cost centre", hr["cost_center"], { hr.f["cost_center"] = it })
        var bud by remember { mutableStateOf(hr["buddy"].takeIf { it.isNotBlank() }?.let { listOf(Hit("user", it, it, "")) } ?: emptyList()) }
        GPersonPicker("Buddy (helps them settle in — gets a task)", bud, { bud = it; hr.f["buddy"] = it.firstOrNull()?.key ?: "" }, single = true)
        Text("Software to install (an IT ticket is filed)", style = G.text(12, FontWeight.SemiBold, p.muted)); MultiChips(lk.strList("software").map { it to it }, hr.list("software")) { hr.toggle("software", it) }
        Text("Also arrange (SIM and desk phone become IT tickets)", style = G.text(12, FontWeight.SemiBold, p.muted)); MultiChips(lk.strList("extras").map { it to it }, hr.list("extras")) { hr.toggle("extras", it) }
    }
    GChoiceMenuOb("Organisational unit (OU) in Active Directory", listOf("" to "Automatic — from company + department") + pairs(lk.optJSONArray("ous"), 1, 0), hr["ou"]) { hr.f["ou"] = it }
    GChoice("Dashboard permission", objPairs(lk.optJSONObject("dash")), hr["dash"]) { hr.f["dash"] = it }
    GFaint("Administrator access is never set here — use AD Manager if it is really needed.")
    Text("Groups — what they can open", style = G.text(12, FontWeight.SemiBold, p.muted))
    val gl = lk.optJSONArray("groups")?.let { a -> (0 until a.length()).mapNotNull { a.optJSONArray(it) } }.orEmpty()
    gl.map { it.optString(2) }.distinct().forEach { cat -> Text(cat, style = G.text(11, FontWeight.Bold, p.muted))
        MultiChips(gl.filter { it.optString(2) == cat }.map { it.optString(0) to it.optString(1) }, hr.list("groups")) { hr.toggle("groups", it) } }
    if (full) GField("Notes for IT", hr["notes"], { hr.f["notes"] = it }, lines = 3)
}

@Composable
private fun GChoiceMenuOb(label: String, opts: List<Pair<String, String>>, sel: String, onPick: (String) -> Unit) {
    if (opts.size <= 5 && opts.isNotEmpty()) { GChoice(label, opts, sel, onPick); return }
    val p = G.p; var open by remember { mutableStateOf(false) }
    androidx.compose.foundation.layout.Column {
        Text(label, style = G.text(12, FontWeight.SemiBold, p.muted)); Spacer(Modifier.height(4.dp))
        androidx.compose.foundation.layout.Box {
            GButton(opts.firstOrNull { it.first == sel }?.second?.ifBlank { null } ?: "— pick —", icon = Icons.Outlined.ArrowDropDown) { open = true }
            androidx.compose.material3.DropdownMenu(open, { open = false }, Modifier.heightIn(max = 380.dp)) { opts.forEach { (v, l) -> androidx.compose.material3.DropdownMenuItem(text = { Text(l, style = G.text(14)) }, onClick = { onPick(v); open = false }) } }
        }
    }
}

@Composable
private fun UsernameField(hr: Hr, first: String, last: String) {
    var names by remember { mutableStateOf<List<String>>(emptyList()) }
    LaunchedEffect(first, last) { if (first.isBlank()) return@LaunchedEffect
        runCatching { Net.getObj("${OB}suggest?first=${URLEncoder.encode(first, "UTF-8")}&last=${URLEncoder.encode(last, "UTF-8")}").optJSONArray("names")?.strs().orEmpty() }.getOrNull()?.let { n ->
            names = n; if (hr["username"].isBlank()) n.firstOrNull()?.let { hr.f["username"] = it } } }
    GField("Username", hr["username"], { hr.f["username"] = it.lowercase().trim() })
    if (names.isNotEmpty()) GChoice("", names.map { it to it }, hr["username"]) { hr.f["username"] = it }
}

/** Review a joiner's form, add the job details, save or approve & set up (web Review drawer). */
@Composable
internal fun OnboardReview(r: JSONObject, lk: JSONObject, csrf: String, superadmin: Boolean, onClose: () -> Unit, onChanged: () -> Unit) {
    val scope = rememberCoroutineScope()
    val j = r.optJSONObject("joiner") ?: JSONObject(); val inv = r.optJSONObject("invite") ?: JSONObject()
    val name = j.optString("first_name").takeIf { it.isNotBlank() }?.let { "$it ${j.optString("last_name")}".trim() } ?: inv.optString("name").ifBlank { "New joiner" }
    val hr = remember(r.optString("id")) { Hr((r.optJSONObject("hr")?.takeIf { it.length() > 0 } ?: JSONObject()).let { h ->
        JSONObject().put("company", inv.optString("company")).put("dept", "").put("title", "").put("manager", "").put("employment", "Full time")
            .put("start_date", j.optString("start_date").ifBlank { inv.optString("start_date") }).put("email", "corp").put("username", "").put("devices", JSONArray()).put("access", JSONArray())
            .put("software", JSONArray()).put("extras", JSONArray()).put("groups", JSONArray()).put("first_day_time", "09:00").put("notes", "").also { base -> h.keys().forEach { k -> base.put(k, h.opt(k)) } } }) }
    var busy by remember { mutableStateOf("") }; var askApprove by remember { mutableStateOf(false) }
    fun post(a: String, body: JSONObject, ok: String, then: (JSONObject) -> Unit = {}) { busy = a
        scope.launch { runCatching { Net.post(OB + a, body, mapOf("X-CSRF-Token" to csrf)) }.onSuccess { GToast.show(ok); then(it); onChanged() }.onFailure { GToast.show(it.message ?: "Failed") }; busy = "" } }
    GDialogFull("Review · $name", onClose) {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (j.length() > 0) item { GSection("What they sent") { j.keys().forEach { k -> KvRow(k.replace('_', ' ').replaceFirstChar { it.uppercase() }, j.opt(k)) } } }
            item { GSection("Job details (HR)") {
                HrFields(hr, lk, full = true, superadmin = superadmin) { n -> post("preset_save", JSONObject().put("name", n).put("preset", hr.json()), "Preset saved") }
                UsernameField(hr, j.optString("first_name"), j.optString("last_name"))
            } }
            item { androidx.compose.foundation.layout.Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                GButton(if (busy == "save") "Saving…" else "Save", icon = Icons.Outlined.Check) { if (busy.isBlank()) post("save", JSONObject().put("id", r.optString("id")).put("hr", hr.json()), "Saved") }
                GButton(if (busy == "final") "Approving…" else "Approve & set up", primary = true, icon = Icons.Outlined.Bolt) {
                    if (hr["company"].isBlank() || hr["dept"].isBlank()) GToast.show("Pick the company and department first") else askApprove = true }
            } }
            item { Spacer(Modifier.height(60.dp)) }
        }
    }
    if (askApprove) GConfirm("Approve $name?", "This creates the Active Directory account${if (hr["username"].isNotBlank()) " ${hr["username"]}" else ""}, the mailbox and the access you ticked — now.", "Approve & set up", onDismiss = { askApprove = false }) {
        askApprove = false; post("final", JSONObject().put("id", r.optString("id")).put("hr", hr.json()), "Approved — the account is being set up") { onClose() } }
}

/** "Show first password (once)" for a finished onboarding, then the details to hand over. */
@Composable
internal fun RevealPassword(r: JSONObject, csrf: String, onClose: () -> Unit, onChanged: () -> Unit) {
    val p = G.p; val scope = rememberCoroutineScope(); val clip = LocalClipboardManager.current; val ctx = LocalContext.current
    var pw by remember { mutableStateOf<JSONObject?>(null) }; var busy by remember { mutableStateOf(false) }
    if (pw == null) GConfirm("Show the first password?", "It is shown only this once. Give it to the joiner privately; they must change it at first sign-in.", "Show it", onDismiss = onClose) {
        if (busy) return@GConfirm; busy = true
        scope.launch { runCatching { Net.post(OB + "reveal", JSONObject().put("id", r.optString("id")), mapOf("X-CSRF-Token" to csrf)) }.onSuccess { pw = it; onChanged() }.onFailure { GToast.show(it.message ?: "Failed"); onClose() }; busy = false }
    }
    else pw?.let { x -> GDialog("First password", onClose, footer = {
        if (x.optString("password").isNotBlank()) GButton("Copy password", icon = Icons.Outlined.ContentCopy) { clip.setText(AnnotatedString(x.optString("password"))); GToast.show("Password copied") }
        GButton("Share welcome", icon = Icons.Outlined.Share) {
            val text = "Welcome${x.optString("name").takeIf { it.isNotBlank() }?.let { ", " + it.substringBefore(' ') } ?: ""}!\nUsername: ${x.optString("username")}\n" +
                (if (x.optString("password").isNotBlank()) "First password: ${x.optString("password")} (you'll choose a new one at first sign-in)\n" else "")
            runCatching { ctx.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), "Give it to the joiner privately").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } }
        GButton("Done", primary = true, onClick = onClose)
    }) {
        GFaint("Give these to the joiner privately — in person or by phone. The password is shown only this once.")
        KvRow("Username", x.optString("username"), true)
        if (x.optString("password").isNotBlank()) Text(x.optString("password"), style = G.text(20, FontWeight.Bold, p.text).copy(fontFamily = FontFamily.Monospace))
        if (x.optString("vpn_key").isNotBlank()) { Text("VPN setup key (one use, 7 days)", style = G.text(12, FontWeight.SemiBold, p.muted)); Text(x.optString("vpn_key"), style = G.text(13, color = p.text).copy(fontFamily = FontFamily.Monospace)) }
    } }
}

/** "Create an account now" — no joiner form, no second review; who asked is recorded (web DirectCreate). */
@Composable
internal fun DirectCreate(lk: JSONObject, csrf: String, onClose: () -> Unit, onDone: (JSONObject) -> Unit) {
    val p = G.p; val scope = rememberCoroutineScope()
    var first by remember { mutableStateOf("") }; var last by remember { mutableStateOf("") }; var mail by remember { mutableStateOf("") }; var who by remember { mutableStateOf("") }; var why by remember { mutableStateOf("") }
    val hr = remember { Hr(JSONObject().put("company", "").put("dept", "").put("title", "").put("employment", "Full time").put("start_date", "").put("email", "corp").put("username", "")
        .put("devices", JSONArray()).put("access", JSONArray(listOf("Vault"))).put("ou", "").put("dash", "general").put("groups", JSONArray()).put("notes", "")) }
    var ok by remember { mutableStateOf(false) }; var busy by remember { mutableStateOf(false) }; var err by remember { mutableStateOf("") }
    val ready = first.isNotBlank() && last.isNotBlank() && who.trim().length > 1 && hr["company"].isNotBlank() && hr["dept"].isNotBlank() && (hr["email"] == "none" || hr["username"].isNotBlank()) && ok
    GDialogFull("Create an account now", onClose) {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            item { GCard(Modifier.fillMaxWidth()) { Text("No joiner form, no second review.", style = G.text(14, FontWeight.Bold, p.warn))
                GFaint("Use this when a senior person asks you for an account. It is created straight away. Who asked and why is saved in the record, the ticket and the audit log.") } }
            item { GField("First name *", first, { first = it }) }; item { GField("Last name *", last, { last = it }) }
            item { GField("Personal e-mail", mail, { mail = it }) }
            item { GField("Who asked for this account? *", who, { who = it }, "e.g. Mr Roy (CEO)") }; item { GField("Reason / note (optional)", why, { why = it }) }
            item { GSection("Job details") { HrFields(hr, lk, full = false, superadmin = false) {}; UsernameField(hr, first, last) } }
            item { GSwitch("I confirm this account was requested by ${who.ifBlank { "the person named above" }}.", ok) { ok = it } }
            if (err.isNotBlank()) item { Text(err, style = G.text(13, color = p.crit)) }
            item { GButton(if (busy) "Creating…" else "Create now", primary = true, icon = Icons.Outlined.Bolt) {
                if (!ready) { GToast.show("Fill in the starred fields, the username and the confirmation"); return@GButton }
                if (busy) return@GButton; busy = true; err = ""
                scope.launch { runCatching { Net.post(OB + "direct", JSONObject().put("first_name", first.trim()).put("last_name", last.trim()).put("personal_email", mail.trim())
                    .put("requested_by", who.trim()).put("reason", why.trim()).put("hr", hr.json()), mapOf("X-CSRF-Token" to csrf)) }
                    .onSuccess { GToast.show("Approved — the account is being set up"); onDone(it) }.onFailure { err = it.message ?: "Failed" }; busy = false }
            } }
            item { Spacer(Modifier.height(60.dp)) }
        }
    }
}
