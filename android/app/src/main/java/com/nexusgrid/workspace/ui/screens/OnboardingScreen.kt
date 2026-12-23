package com.nexusgrid.workspace.ui.screens

import android.content.Intent
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.PersonAdd
import androidx.compose.material.icons.outlined.Bolt
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Auth
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

// Native version of the dashboard's Onboarding (frontend/src/pages/Onboarding.tsx), backed by the console engine's onboard.py at
// /portal/onboard/api (list → {items, lookups, links, csrf}; POST new / extend / cancel with that csrf).
// Invite, copy / share / extend the link, cancel. Since batch 52 also natively (OnboardReview.kt): Review & approve (job details → AD account,
// mailbox, access, confirmed once more by name), Show first password (once, confirmed), Create an account now (who asked is recorded).
// Only Import from a spreadsheet stays on the full page.
private const val B = "/portal/onboard/api/"
private val STAGES = listOf("invited" to "Invited", "submitted" to "Form received", "final" to "Approved", "running" to "Setting up", "done" to "Ready")
private val TONE = mapOf("invited" to Tone.Info, "submitted" to Tone.Warn, "ready" to Tone.Warn, "final" to Tone.Info, "running" to Tone.Info, "done" to Tone.Ok, "failed" to Tone.Crit)
private val LABEL = mapOf("invited" to "Waiting for the joiner", "submitted" to "Needs HR review", "ready" to "Ready to approve", "final" to "Queued", "running" to "Setting up", "done" to "Ready", "failed" to "Failed", "cancelled" to "Cancelled")
private val FIELD = mapOf("first_name" to "First name", "last_name" to "Last name", "preferred_name" to "Preferred name", "personal_email" to "Personal e-mail", "mobile" to "Mobile",
    "date_of_birth" to "Date of birth", "nationality" to "Nationality", "address" to "Address", "start_date" to "Start date")
private fun day(t: Long) = if (t <= 0) "—" else Instant.ofEpochSecond(t).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("d MMM yyyy"))
private fun nameOf(r: JSONObject) = r.optJSONObject("joiner")?.optString("first_name")?.takeIf { it.isNotBlank() }?.let { "$it ${r.optJSONObject("joiner")?.optString("last_name") ?: ""}".trim() }
    ?: r.optJSONObject("invite")?.optString("name")?.takeIf { it.isNotBlank() } ?: "New joiner"

@Suppress("DEPRECATION")
@Composable
fun OnboardingScreen(nav: NativeNav) {
    val ctx = LocalContext.current; val clip = LocalClipboardManager.current
    val me = (Net.auth.collectAsState().value as? Auth.SignedIn)?.me
    val allowed = me != null && (me.hr || me.can("feature:estate") || me.consoles.isNotEmpty())
    val scope = rememberCoroutineScope()
    val data = rememberLoad(every = 20_000) { if (allowed) Net.getObj(B + "list") else JSONObject() }
    var flt by remember { mutableStateOf("open") }; var q by remember { mutableStateOf("") }; var sel by remember { mutableStateOf<String?>(null) }
    var invite by remember { mutableStateOf(false) }; var cancel by remember { mutableStateOf<JSONObject?>(null) }
    var review by remember { mutableStateOf<JSONObject?>(null) }; var reveal by remember { mutableStateOf<JSONObject?>(null) }; var direct by remember { mutableStateOf(false) }
    BackHandler(enabled = sel != null) { sel = null }
    val d = data.value
    val items = d?.optJSONArray("items")?.objs().orEmpty(); val lk = d?.optJSONObject("lookups") ?: JSONObject()
    fun post(a: String, body: JSONObject, ok: String, then: (JSONObject) -> Unit = {}) = scope.launch {
        runCatching { Net.post(B + a, body, mapOf("X-CSRF-Token" to (d?.optString("csrf")?.takeIf { it.isNotBlank() } ?: ""))) }
            .onSuccess { GToast.show(ok); then(it) }.onFailure { GToast.show(it.message ?: "Failed") }; data.reload() }
    fun share(link: String, who: String) = runCatching { ctx.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain")
        .putExtra(Intent.EXTRA_TEXT, "Welcome to NEXUS-GRID! Please fill in your details here before your first day: $link"), "Send the form link to $who").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    val r = sel?.let { id -> items.firstOrNull { it.optString("id") == id } }
    GPage(r?.let { nameOf(it) } ?: "Onboarding", r?.let { "${LABEL[it.optString("status")] ?: it.optString("status")} · invited by ${it.optString("by_name")} on ${day(it.optLong("created"))}" }
        ?: "Invite a joiner, review what they sent, add the job details and let the system set up the account.", Icons.Outlined.PersonAdd, Color(0xFF30D158) to Color(0xFF00A86B),
        onBack = { if (sel != null) sel = null else nav.back() },
        actions = { if (allowed && r == null) GButton("Invite a joiner", small = true, primary = true, icon = Icons.Outlined.PersonAdd) { invite = true } }) {
        when {
            !allowed -> Column(Modifier.padding(14.dp)) { GEmpty("Onboarding is not part of your access.") }
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(3)
            r != null -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                val st = r.optString("status"); val idx = STAGES.indexOfFirst { it.first == (if (st == "ready") "submitted" else st) }
                item { Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    STAGES.forEachIndexed { i, (_, l) -> GBadge((if (i < idx || st == "done") "✓ " else "") + l, if (i == idx) Tone.Info else if (i < idx || st == "done") Tone.Ok else Tone.Neutral) } } }
                r.optJSONObject("bypass")?.let { b -> item { GCard(Modifier.fillMaxWidth()) { Text("Created directly — no joiner form", style = G.text(14, FontWeight.SemiBold, G.p.text)); GFaint("Asked for by ${b.optString("requested_by")}" + (b.optString("reason").takeIf { it.isNotBlank() }?.let { " — $it" } ?: "")) } } }
                if (st == "invited") item {
                    GSection("Waiting for ${r.optJSONObject("invite")?.optString("name") ?: "the joiner"}") {
                        GFaint("Send them this private link (valid until ${day(r.optLong("expires"))}). It asks only for their own details.")
                        Text(r.optString("link"), style = G.text(12, color = G.p.text))
                        @OptIn(ExperimentalLayoutApi::class)
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            GButton("Copy link", small = true) { clip.setText(AnnotatedString(r.optString("link"))); GToast.show("Link copied") }
                            GButton("Share", small = true, primary = true) { share(r.optString("link"), nameOf(r)) }
                            GButton("Extend 7 days", small = true) { post("extend", JSONObject().put("id", r.optString("id")), "Link extended by 7 days") }
                        }
                    }
                }
                r.optJSONObject("joiner")?.takeIf { it.length() > 0 }?.let { j -> item { GSection("What they sent") { j.keys().forEach { k -> KvRow(FIELD[k] ?: k.replace('_', ' '), j.opt(k)) } } } }
                r.optJSONObject("hr")?.takeIf { it.length() > 0 }?.let { h -> item { GSection("Job details (HR)") {
                    KvRow("Company", lk.optJSONObject("companies")?.optString(h.optString("company"))?.ifBlank { null } ?: h.opt("company")); KvRow("Department", h.opt("dept")); KvRow("Job title", h.opt("title"))
                    KvRow("Manager", h.opt("manager")); KvRow("Employment", h.opt("employment")); KvRow("Start date", h.opt("start_date")); KvRow("Username", h.opt("username"), true)
                    listOf("devices", "access", "software", "groups").forEach { k -> h.optJSONArray(k)?.takeIf { it.length() > 0 }?.let { a -> KvRow(k.replaceFirstChar { it.uppercase() }, (0 until a.length()).joinToString(", ") { a.optString(it) }) } }
                } } }
                item {
                    GSection("Next step") {
                        when (st) {
                            "submitted", "ready", "failed" -> { GFaint("Add the job details and approve — this creates the AD account, mailbox and access.")
                                GButton("Review & approve", small = true, primary = true) { review = r } }
                            "done" -> { GFaint("The account is ready." + if (r.optBoolean("has_secret")) " The first password can be shown once." else "")
                                if (r.optBoolean("has_secret")) GButton("Show first password (once)", small = true, primary = true) { reveal = r } }
                            "invited" -> GFaint("Waiting for the joiner to fill in the form.")
                            "running", "final" -> GFaint("The account is being set up — this page refreshes by itself.")
                            else -> GFaint("Nothing to do.")
                        }
                        if (st !in setOf("done", "cancelled", "running")) { Spacer(Modifier.height(6.dp)); GButton("Cancel this onboarding", small = true) { cancel = r } }
                    }
                }
                item { Spacer(Modifier.height(80.dp)) }
            }
            else -> {
                val count = { s: String -> items.count { if (s == "open") it.optString("status") !in setOf("done", "cancelled") else it.optString("status") == s } }
                val shown = items.filter { (flt == "all" || (if (flt == "open") it.optString("status") !in setOf("done", "cancelled") else it.optString("status") == flt)) &&
                    (q.isBlank() || listOf("invite", "joiner", "hr").joinToString(" ") { k -> it.optJSONObject(k)?.toString() ?: "" }.contains(q.trim(), true)) }
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    item { Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        GTile("Open", "${count("open")}", modifier = Modifier.weight(1f)); GTile("Needs review", "${count("submitted") + count("ready")}", modifier = Modifier.weight(1f), tone = if (count("submitted") + count("ready") > 0) Tone.Warn else Tone.Neutral)
                        GTile("Ready", "${count("done")}", modifier = Modifier.weight(1f), tone = Tone.Ok) } }
                    item { GSearch(q, { q = it }, "Search names, e-mails…", Modifier.fillMaxWidth()) }
                    item { Row(Modifier.horizontalScroll(rememberScrollState())) { GSegmented(listOf("open" to "Open", "invited" to "Invited", "submitted" to "To review", "running" to "Setting up", "done" to "Ready", "all" to "All"), flt) { flt = it } } }
                    if (shown.isEmpty()) item { GEmpty("Nothing here.") }
                    items(shown, key = { it.optString("id") }) { x ->
                        GCard(Modifier.fillMaxWidth(), onClick = { sel = x.optString("id") }) {
                            Row { Text(nameOf(x), style = G.text(14, FontWeight.SemiBold, G.p.text), modifier = Modifier.weight(1f)); GBadge(LABEL[x.optString("status")] ?: x.optString("status"), TONE[x.optString("status")] ?: Tone.Neutral) }
                            GFaint(listOf(lk.optJSONObject("companies")?.optString(x.optJSONObject("invite")?.optString("company") ?: "") ?: "", (x.optJSONObject("joiner")?.optString("start_date") ?: x.optJSONObject("invite")?.optString("start_date") ?: "").let { if (it.isNotBlank()) "starts $it" else "" },
                                "invited by ${x.optString("by_name")} on ${day(x.optLong("created"))}").filter { it.isNotBlank() && it != "null" }.joinToString(" · "))
                        }
                    }
                    if (me?.superadmin == true) item { GButton("Create an account now", small = true, icon = Icons.Outlined.Bolt) { direct = true } }
                    item { GFaint("Importing a list from a spreadsheet is on the full page.") }
                    item { GButton("Open the full page", small = true) { nav.web("/onboarding") } }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
    if (invite) {
        var name by remember { mutableStateOf("") }; var company by remember { mutableStateOf("") }; var start by remember { mutableStateOf("") }; var email by remember { mutableStateOf("") }
        GDialog("Invite a joiner", { invite = false }, footer = {
            GButton("Cancel") { invite = false }
            GButton("Create invitation", primary = true) {
                if (name.isBlank()) { GToast.show("Give their name"); return@GButton }; invite = false
                post("new", JSONObject().put("name", name).put("company", company).put("start_date", start).put("personal_email", email), "Invitation created — send them the link") { res ->
                    res.optString("id").takeIf { it.isNotBlank() }?.let { sel = it } }
            }
        }) {
            GFaint("You get a private link to send them. They fill in their own details; you then add the job details and approve.")
            GField("Name (as you know it)", name, { name = it })
            val comps = lk.optJSONObject("companies")
            if (comps != null && comps.length() > 0) GChoice("Company", comps.keys().asSequence().map { it to comps.optString(it) }.toList(), company) { company = it }
            GDateButton("Start date", start, { start = it }, allowClear = true)
            GField("Personal e-mail (optional)", email, { email = it })
        }
    }
    val csrf = d?.optString("csrf") ?: ""
    review?.let { x -> OnboardReview(x, lk, csrf, me?.superadmin == true, onClose = { review = null }) { data.reload() } }
    reveal?.let { x -> RevealPassword(x, csrf, onClose = { reveal = null }) { data.reload() } }
    if (direct) DirectCreate(lk, csrf, onClose = { direct = false }) { res -> direct = false; data.reload(); res.optString("id").takeIf { it.isNotBlank() }?.let { sel = it } }
    cancel?.let { x -> GConfirm("Cancel onboarding for ${nameOf(x)}?", "The form link stops working. Nothing is created.", "Cancel it", danger = true, onDismiss = { cancel = null }) {
        cancel = null; sel = null; post("cancel", JSONObject().put("id", x.optString("id")), "Cancelled") } }
}
