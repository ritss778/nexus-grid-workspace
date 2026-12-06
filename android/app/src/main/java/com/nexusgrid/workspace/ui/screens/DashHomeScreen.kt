package com.nexusgrid.workspace.ui.screens

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.OpenInNew
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

/*
 * Native Home (batches 40–41) — the dashboard's Home page (frontend/src/pages/HomeStudio.tsx) as a native screen, same data and wording:
 * greeting + live status line, view tabs (Overview · My Day & Focus · Live Ops; 3D Explorer opens the full web Home), universal search
 * (Ask AI · Web · Find), quick actions, KPI cards, Priority Alerts (respects the bell's dismissals), pending HR & IT approvals, Your Day
 * (birthday wishes), My Tasks, IT desk + Since yesterday (superadmins), Focus timer & quick notes, Company Pulse, Department Workspaces,
 * Company Global Switches (superadmins, confirmed), Workplace Tools, Pinned & Recent Consoles, and your Quick links (add · edit · remove;
 * the same store as the web, window.GA_QL). The 3D topology, music and deep estate metrics stay on the full web Home (one tap).
 */

private val RANK = mapOf("none" to 0, "read" to 1, "modify" to 2, "full" to 3)

@Composable
fun DashHomeScreen(nav: NativeNav) {
    val p = G.p; val ctx = LocalContext.current; val scope = rememberCoroutineScope()
    val me = rememberLoad { Net.getObj("/app/api/me") }
    val m = me.value
    val user = m?.optJSONObject("user") ?: JSONObject()
    val sa = user.optBoolean("superadmin")
    fun can(area: String) = sa || (RANK[m?.optJSONObject("perms")?.optString(area)] ?: 0) >= 1
    val staff = m != null && can("feature:estate")
    val today = rememberLoad(every = 90_000) { Net.getObj("/app/api/today") }
    val alerts = rememberLoad(staff, every = 45_000) { if (staff && can("feature:alerts")) Net.getObj("/app/api/live/alerts") else null }
    val estate = rememberLoad(staff, every = 45_000) { if (staff) Net.getObj("/app/api/live/estate") else null }
    var bell by remember { mutableStateOf(BellState(JSONObject())) }
    LaunchedEffect(alerts.value) { nav.js("localStorage.getItem('ga-notify')") { bell = BellState.parse(it) } }
    var tab by rememberSaveable { mutableStateOf("all") }
    val vis = alerts.value?.optJSONArray("items")?.objs().orEmpty().filter { !bell.hidden(it) }
    val crit = vis.count { it.optString("sev") == "critical" }; val warn = vis.count { it.optString("sev") == "warning" }

    Box(Modifier.fillMaxSize()) {
        if (m == null) { if (me.error != null) GError(me.error!!) { me.reload() } else GSkeleton(5); return@Box }
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            // ---------------- welcome header (batch 40)
            item {
                GCard(Modifier.fillMaxWidth()) {
                    m.optJSONObject("layout")?.optString("greeting")?.takeIf { it.isNotBlank() }?.let { g ->
                        Row(Modifier.clip(CircleShape).background(p.accent.copy(alpha = .12f)).padding(horizontal = 12.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Rounded.AutoAwesome, null, Modifier.size(14.dp), tint = p.ink); Spacer(Modifier.width(6.dp)); Text(g, style = G.text(12, FontWeight.SemiBold, p.ink)) }
                        Spacer(Modifier.height(10.dp))
                    }
                    val loc = androidx.compose.ui.platform.LocalConfiguration.current.locales[0]
                    val date = java.time.LocalDate.now().let { d -> "${d.dayOfWeek.getDisplayName(java.time.format.TextStyle.FULL, loc)}, ${d.month.getDisplayName(java.time.format.TextStyle.FULL, loc)} ${d.dayOfMonth}" }
                    Text(date + (user.optString("department_name").takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""), style = G.text(12, FontWeight.SemiBold, p.ink))
                    val hour = java.time.LocalTime.now().hour
                    Text("${if (hour < 12) "Good morning" else if (hour < 17) "Good afternoon" else "Good evening"}, ${user.optString("first_name").ifBlank { user.optString("name") }}",
                        style = G.text(26, FontWeight.Bold, p.text), modifier = Modifier.padding(vertical = 4.dp))
                    val es = estate.value; val td = today.value
                    val line = if (staff) { if (es == null && alerts.value == null) "Checking live infrastructure…" else
                        (if (crit > 0) "$crit critical alert${if (crit > 1) "s" else ""} active" else if (warn > 0) "$warn warning${if (warn > 1) "s" else ""} to review" else "All systems operating normally") +
                            (es?.takeIf { it.optInt("services_total") > 0 }?.let { " · ${it.optInt("services_up")}/${it.optInt("services_total")} services online" } ?: "") }
                        else td?.let { t -> listOfNotNull(t.optJSONArray("bookings")?.length()?.takeIf { it > 0 }?.let { "$it meeting${if (it > 1) "s" else ""} today" },
                            t.optInt("announcements_unread").takeIf { it > 0 }?.let { "$it unread announcement${if (it > 1) "s" else ""}" },
                            t.optInt("notices").takeIf { it > 0 }?.let { "$it inbox item${if (it > 1) "s" else ""}" }).joinToString(" · ").ifBlank { "Have a productive day" } } ?: ""
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(8.dp).clip(CircleShape).background(if (!staff) p.ok else if (crit > 0) p.crit else if (warn > 0) p.warn else p.ok)); Spacer(Modifier.width(8.dp))
                        Text(line, style = G.num(14, FontWeight.Normal, p.text))
                    }
                    Spacer(Modifier.height(12.dp))
                    PillRowInline(listOf("all" to "Overview", "focus" to "My Day & Focus", "3d" to "3D Explorer") + (if (staff) listOf("ops" to "Live Ops") else emptyList()), tab) { t ->
                        if (t == "3d") nav.open("/estate3d") else tab = t }                    // batch 57: native 3D
                    Spacer(Modifier.height(12.dp))
                    HomeSearch(nav)
                    Spacer(Modifier.height(12.dp))
                    QuickActs(nav, can("tab:tickets"))
                }
            }
            // ---------------- KPI cards (staff)
            if (staff && (tab == "all" || tab == "ops")) estate.value?.let { es -> item { KpiGrid(es, crit, warn, can("feature:alerts"), nav) } }
            if (staff && (tab == "all" || tab == "ops")) item { Approvals(nav, user.optBoolean("hr") || (m.optJSONObject("consoles")?.length() ?: 0) > 0, user.optBoolean("hr") || can("feature:offboard")) }
            if (staff && (tab == "all" || tab == "ops") && can("feature:alerts")) item { PriorityAlerts(alerts.value, vis, crit, warn, nav) }
            // ---------------- batch 41
            if (tab == "all" || tab == "focus") item { YourDay(today.value, nav) }
            if ((tab == "all" || tab == "focus") && can("tab:tickets")) item { MyTasks(nav) }
            if (staff && sa && (tab == "all" || tab == "ops")) { item { DeskStrip(nav) }; item { Overnight() } }
            if (tab == "all" || tab == "focus") { item { FocusNotes(nav) }; item { Pulse(today.value, nav) } }
            if (tab == "all") {
                val skip = setOf("home", "for-you", "control-center", "tickets", "taskmgr", "howto", "files", "remote-desktops", "help", "vault")
                val dept = m.optJSONObject("layout")?.optJSONArray("tabs")?.objs().orEmpty().filter { it.optString("key") !in skip && (it.optJSONArray("groups")?.length() ?: 0) > 0 }
                if (dept.isNotEmpty()) item { HomeCard("Department Workspaces", m.optJSONObject("layout")?.optString("name") ?: "") {
                    ChipFlow(dept.map { Triple(it.optString("label"), conIcon(it.optString("icon").ifBlank { "layers" }), p.accent to p.accent2) }) { i -> nav.open("/t/${dept[i].optString("key")}") } } }
                if (sa) item { Switches() }
                val panels = m.optJSONObject("layout")?.optJSONArray("home_panels")?.strs().orEmpty()
                if (!staff || "for-you" in panels) item { WorkplaceTools(nav, can("tab:tickets"), can("tab:files"), can("tab:vault"), can("feature:erp_web"), user.optString("division_label")) }
                if (staff) item { PinnedConsoles(m, nav) }
                item { QuickLinksCard(nav) }
            }
            item {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center) {
                    GButton("Full Home — music and deep metrics", small = true, icon = Icons.AutoMirrored.Rounded.OpenInNew) { nav.web("/") } }
                Spacer(Modifier.height(24.dp))
            }
        }
    }
}

@Composable
private fun PillRowInline(items: List<Pair<String, String>>, sel: String, onPick: (String) -> Unit) {
    val p = G.p
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).clip(RoundedCornerShape(14.dp)).background(p.bg).border(1.dp, p.line, RoundedCornerShape(14.dp)).padding(3.dp)) {
        items.forEach { (k, l) -> val on = k == sel
            Text(l, style = G.text(13, FontWeight.SemiBold, if (on) p.text else p.muted), maxLines = 1,
                modifier = Modifier.defaultMinSize(minHeight = 40.dp).clip(RoundedCornerShape(11.dp)).background(if (on) p.card else Color.Transparent).clickable { onPick(k) }.padding(horizontal = 14.dp, vertical = 10.dp)) }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun HomeSearch(nav: NativeNav) {
    val ctx = LocalContext.current
    var q by remember { mutableStateOf("") }
    GSearch(q, { q = it }, "Search pages, people, tickets — or ask NEXUS-GRID AI…", Modifier.fillMaxWidth())
    Spacer(Modifier.height(8.dp))
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        GButton("Ask AI", small = true, icon = Icons.Rounded.AutoAwesome) { nav.open("/ask" + if (q.isNotBlank()) "?q=" + Uri.encode(q.trim()) else "") }
        GButton("Web", small = true, icon = Icons.Rounded.Public) {
            runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://www.google.com/search?q=" + Uri.encode(q.trim()))).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                .onFailure { GToast.show("No app on this phone can open that link") } }
        GButton("Find", small = true, primary = true, icon = Icons.Rounded.Search) {
            if (q.trim().startsWith("?")) { nav.open("/ask?q=" + Uri.encode(q.trim().removePrefix("?"))); return@GButton }
            nav.web("/"); nav.js("setTimeout(()=>window.GA_PAL&&GA_PAL(true),600)")         // the dashboard's universal search palette
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun QuickActs(nav: NativeNav, tickets: Boolean) {
    val acts = (if (tickets) listOf(Triple("New Ticket", Icons.Rounded.ConfirmationNumber, "/tickets?new=ticket" to Color(0xFF2563EB))) else emptyList()) + listOf(
        Triple("Book Room", Icons.Rounded.CalendarMonth, "/bookings" to Color(0xFF7C3AED)), Triple("Request Leave", Icons.Rounded.Schedule, "/leave" to Color(0xFF059669)),
        Triple("New Note", Icons.Rounded.Edit, "/notes" to Color(0xFF0EA5E9)), Triple("Office Doc", Icons.Rounded.Description, "/documents" to Color(0xFF4F46E5)))
    val p = G.p
    acts.chunked(2).forEach { row ->
        Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            row.forEach { (label, icon, pc) ->
                Row(Modifier.weight(1f).defaultMinSize(minHeight = 52.dp).clip(RoundedCornerShape(14.dp)).background(p.cardOnWall).border(1.dp, p.line, RoundedCornerShape(14.dp))
                    .clickable { nav.open(pc.first) }.padding(horizontal = 10.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(34.dp).clip(RoundedCornerShape(10.dp)).background(pc.second), Alignment.Center) { Icon(icon, null, Modifier.size(18.dp), tint = Color.White) }
                    Spacer(Modifier.width(8.dp)); Text(label, style = G.text(13, FontWeight.SemiBold, p.text), maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            if (row.size == 1) Spacer(Modifier.weight(1f))
        }
    }
}

@Composable
private fun KpiGrid(es: JSONObject, crit: Int, warn: Int, alertsOk: Boolean, nav: NativeNav) {
    val p = G.p
    val score = es.optDouble("score", 0.0)
    val tiles = buildList {
        add(Triple("Estate SLA", if (score >= 85) "Healthy" else if (score >= 65) "Needs Review" else "At Risk", "/reliability") to
            (es.optJSONArray("parts")?.objs().orEmpty().take(2).joinToString(" · ") { "${it.optString("label")} ${it.optInt("pct")}%" } to (if (score >= 85) Tone.Ok else if (score >= 65) Tone.Warn else Tone.Crit)))
        if (alertsOk) add(Triple("Active Alerts", "${crit + warn}", "/alerts") to ((if (crit > 0) "$crit critical · $warn warning${if (warn == 1) "" else "s"}" else if (warn > 0) "$warn warning${if (warn == 1) "" else "s"}" else "All clear") to (if (crit > 0) Tone.Crit else if (warn > 0) Tone.Warn else Tone.Ok)))
        if (es.has("services_total")) add(Triple("Services Online", "${es.optInt("services_up")}/${es.optInt("services_total")}", "/infrastructure") to
            ((if (es.optInt("targets_down") > 0) "${es.optInt("targets_down")} target(s) down" else "All targets reachable") to (if (es.optInt("services_up") == es.optInt("services_total")) Tone.Ok else Tone.Warn)))
        if (es.has("backup_age_h") && !es.isNull("backup_age_h")) { val h = es.optDouble("backup_age_h"); add(Triple("Newest SQL Backup", if (h < 1) "<1 h ago" else "${Math.round(h)} h ago", "/reliability") to
            ((if (h <= 8) "On schedule" else "Check backup job") to (if (h <= 8) Tone.Ok else Tone.Warn))) }
    }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        tiles.chunked(2).forEach { row -> Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            row.forEach { (t, rest) -> Box(Modifier.weight(1f).clip(RoundedCornerShape(G.radius)).clickable { nav.open(t.third) }) {
                if (t.first == "Estate SLA") GCard(Modifier.fillMaxWidth(), padding = PaddingValues(14.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(44.dp), Alignment.Center) {
                            CircularProgressIndicator(progress = { (score / 100).toFloat() }, modifier = Modifier.fillMaxSize(), color = toneColor(rest.second), trackColor = p.line, strokeWidth = 5.dp)
                            Text("${score.toInt()}", style = G.num(13, FontWeight.Bold, p.text)) }
                        Spacer(Modifier.width(8.dp))
                        Column { Text(t.first, style = G.text(12, FontWeight.SemiBold, p.muted)); Text(t.second, style = G.text(16, FontWeight.Bold, p.text), maxLines = 1) }
                    }
                    Text(rest.first, style = G.text(11, color = p.muted), maxLines = 2)
                } else GTile(t.first, t.second, rest.first, Modifier.fillMaxWidth(), rest.second) } }
            if (row.size == 1) Spacer(Modifier.weight(1f)) } }
    }
}

@Composable
private fun HomeCard(title: String, extra: String = "", open: (() -> Unit)? = null, action: String = "Open", content: @Composable ColumnScope.() -> Unit) {
    val p = G.p
    GCard(Modifier.fillMaxWidth()) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(title, style = G.text(15, FontWeight.Bold, p.text), modifier = Modifier.weight(1f))
            if (extra.isNotBlank()) Text(extra, style = G.text(12, color = p.muted), maxLines = 1)
            if (open != null) Text("$action ›", style = G.text(13, FontWeight.SemiBold, p.ink), modifier = Modifier.clip(CircleShape).clickable(onClick = open).padding(horizontal = 8.dp, vertical = 8.dp))
        }
        Spacer(Modifier.height(8.dp)); content()
    }
}

/** A list row with a coloured dot on the left (web .st-row). */
@Composable
private fun DotRow(title: String, sub: String, tone: Tone, badge: String = "", trailing: (@Composable () -> Unit)? = null, onClick: (() -> Unit)? = null) {   // onClick LAST: a trailing { } is the tap action
    val p = G.p
    Row(Modifier.fillMaxWidth().defaultMinSize(minHeight = 48.dp).clip(RoundedCornerShape(12.dp)).then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier).padding(vertical = 6.dp, horizontal = 4.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(8.dp).clip(CircleShape).background(toneColor(tone))); Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            Text(title, style = G.text(14, FontWeight.SemiBold, p.text), maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (sub.isNotBlank()) Text(sub, style = G.text(12, color = p.muted), maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        if (badge.isNotBlank()) GBadge(badge, tone)
        trailing?.invoke()
    }
}

@Composable private fun OkBox(text: String) = Text("✓ $text", style = G.text(13, FontWeight.Medium, G.p.ok), modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(G.p.ok.copy(alpha = .1f)).padding(12.dp))

@Composable
private fun PriorityAlerts(raw: JSONObject?, vis: List<JSONObject>, crit: Int, warn: Int, nav: NativeNav) {
    var f by rememberSaveable { mutableStateOf("all") }
    HomeCard("Priority Alerts", open = { nav.open("/alerts") }, action = "All ${vis.size}") {
        GSegmented(listOf("all" to "All", "critical" to "Crit ($crit)", "warning" to "Warn ($warn)"), f) { f = it }
        Spacer(Modifier.height(6.dp))
        val rank = mapOf("critical" to 0, "warning" to 1, "info" to 2)
        val items = vis.sortedWith(compareBy<JSONObject> { rank[it.optString("sev")] ?: 3 }.thenByDescending { it.optDouble("since") }).filter { f == "all" || it.optString("sev") == f }.take(6)
        when {
            raw == null -> GSkeleton(1)
            items.isEmpty() -> OkBox("No matching alerts right now.")
            else -> items.forEach { a -> val sev = a.optString("sev")
                DotRow(a.optString("title"), "${a.optString("cat")} · ${agoAny(a.opt("since"))}", if (sev == "critical") Tone.Crit else if (sev == "warning") Tone.Warn else Tone.Info,
                    if (sev == "critical") "CRIT" else if (sev == "warning") "WARN" else "INFO") { nav.open("/alerts") } }
        }
    }
}

@Composable
private fun Approvals(nav: NativeNav, onboard: Boolean, offboard: Boolean) {
    val jo = rememberLoad(onboard, every = 60_000) { if (onboard) runCatching { Net.getObj("/portal/onboard/api/list") }.getOrNull() else null }
    val lv = rememberLoad(offboard, every = 60_000) { if (offboard) runCatching { Net.getObj("/app/api/offboarding/requests") }.getOrNull() else null }
    val joiners = jo.value?.optJSONArray("items")?.objs().orEmpty().filter { it.optString("status") == "submitted" }
    val leaving = lv.value?.optJSONArray("requests")?.objs().orEmpty().filter { it.optString("status") in setOf("new", "requested") }
    if (joiners.isEmpty() && leaving.isEmpty()) return
    HomeCard("Pending HR & IT Approvals", open = { nav.open(if (joiners.isNotEmpty()) "/onboarding" else "/offboarding") }, action = "Review") {
        joiners.take(3).forEach { i -> val j = i.optJSONObject("joiner"); val inv = i.optJSONObject("invite")
            DotRow("New joiner: ${j?.optString("name")?.ifBlank { null } ?: inv?.optString("name")?.ifBlank { null } ?: i.optString("id")}",
                listOf(j?.optString("company") ?: inv?.optString("company") ?: "", agoAny(i.opt("submitted"))).filter { it.isNotBlank() }.joinToString(" · "), Tone.Warn, "REVIEW") { nav.open("/onboarding") } }
        leaving.take(3).forEach { r -> DotRow("Leaving: ${r.optString("person")}", "last day ${r.optString("last_day")} · by ${r.optString("by_name")}", Tone.Crit, "REVIEW") { nav.open("/offboarding") } }
    }
}

@Composable
private fun YourDay(d: JSONObject?, nav: NativeNav) {
    val scope = rememberCoroutineScope()
    val wished = remember { mutableStateListOf<String>() }
    HomeCard("Your Day & Schedule", open = { nav.open("/today") }, action = "Full schedule") {
        if (d == null) { GSkeleton(1); return@HomeCard }
        var n = 0
        d.optJSONArray("bookings")?.objs().orEmpty().take(3).forEach { b -> n++
            DotRow(b.optString("title"), "Meeting · ${hm(b.optString("start"))}–${hm(b.optString("end"))}", Tone.Info) { nav.open("/bookings") } }
        d.optJSONArray("visitors")?.objs().orEmpty().forEach { v -> n++
            DotRow(v.optString("name") + (v.optString("company").takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""), "Visitor ${if (v.optString("state") == "here") "checked in" else "expected"}", Tone.Info) { nav.open("/visitors") } }
        d.optJSONArray("birthdays")?.objs().orEmpty().forEach { b -> n++; val u = b.optString("username")
            DotRow("🎂 ${b.optString("first").ifBlank { b.optString("name") }}'s birthday", "Today", Tone.Ok, trailing = {
                if (!b.optBoolean("wished") && u !in wished) GButton("Wish", small = true) {
                    scope.launch { try { Net.post("/app/api/birthdays/$u/wish", JSONObject().put("message", "Happy birthday! 🎉")); wished.add(u); GToast.show("Birthday wish sent!") } catch (e: Exception) { GToast.show(e.message ?: "Failed") } } } }) }
        val out = d.optJSONArray("team_out")?.objs().orEmpty()
        if (out.isNotEmpty()) { n++; DotRow("${out.size} colleague(s) away today", out.joinToString(", ") { it.optString("name").substringBefore(' ') }, Tone.Info) { nav.open("/leave") } }
        if (n == 0) OkBox("Clear schedule — no meetings or visitors today.")
    }
}

private fun hm(s: String): String = runCatching { java.time.OffsetDateTime.parse(s).atZoneSameInstant(java.time.ZoneId.systemDefault()).toLocalTime().toString().take(5) }
    .getOrElse { runCatching { java.time.LocalDateTime.parse(s).toLocalTime().toString().take(5) }.getOrDefault(s.takeLast(5)) }

@Composable
private fun MyTasks(nav: NativeNav) {
    val t = rememberLoad(every = 90_000) { Net.getObj("/app/svc/tickets/api/tasks") }
    val list = t.value?.optJSONArray("mine")?.objs().orEmpty().filter { !it.optBoolean("done") }.sortedByDescending { it.optBoolean("overdue") }
    HomeCard("My Tasks", open = { nav.open("/tickets?v=tasks") }, action = if (list.size > 5) "All ${list.size}" else "Open") {
        when {
            t.value == null && t.error != null -> GFaint("Tasks service unavailable right now.")
            t.value == null -> GSkeleton(1)
            list.isEmpty() -> OkBox("No pending tasks assigned to you.")
            else -> list.take(5).forEach { x -> DotRow(x.optString("title"), listOfNotNull(x.optString("by_name").takeIf { it.isNotBlank() }?.let { "from $it" }, x.optString("due").takeIf { it.isNotBlank() && it != "null" }?.let { "due $it" }).joinToString(" · "),
                if (x.optBoolean("overdue")) Tone.Crit else Tone.Info, if (x.optBoolean("overdue")) "LATE" else "") { nav.open("/tickets?v=tasks") } }
        }
    }
}

/** Superadmins: one line about the IT desk (approvals waiting, next renewal, today's work log). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DeskStrip(nav: NativeNav) {
    val d = rememberLoad(every = 120_000) { runCatching { Net.getObj("/app/api/automations/desk") }.getOrNull() }.value ?: return
    val now = System.currentTimeMillis() / 1000
    val waiting = d.optJSONArray("purchases")?.objs().orEmpty().filter { it.optString("status") == "waiting" }; val old = waiting.count { now - it.optLong("sent") > 3 * 86400 }
    val next = d.optJSONArray("renewals")?.objs().orEmpty().mapNotNull { r -> runCatching { r.optString("name") to java.time.temporal.ChronoUnit.DAYS.between(java.time.LocalDate.now(), java.time.LocalDate.parse(r.optString("due"))) }.getOrNull() }.minByOrNull { it.second }
    val log = d.optJSONObject("worklog")?.optJSONArray("lines")?.length() ?: 0
    if (waiting.isEmpty() && next == null && log == 0) return
    GCard(Modifier.fillMaxWidth(), onClick = { nav.open("/automations") }) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp), itemVerticalAlignment = Alignment.CenterVertically) {
            Text("IT desk", style = G.text(14, FontWeight.Bold, G.p.text))
            GBadge("${waiting.size} waiting for approval" + if (old > 0) " · $old over 3 days" else "", if (old > 0) Tone.Warn else Tone.Neutral)
            next?.let { (n, dd) -> GBadge("$n: " + if (dd < 0) "overdue ${-dd} d" else if (dd == 0L) "today" else "in $dd d", if (dd < 0) Tone.Crit else if (dd <= 14) Tone.Warn else Tone.Neutral) }
            GBadge("Work log: $log item${if (log == 1) "" else "s"} today")
        }
    }
}

/** Superadmins: what went down and came back, phone messages and changes in the last 16 hours. */
@Composable
private fun Overnight() {
    val d = rememberLoad(every = 180_000) { runCatching { Net.getObj("/app/api/automations/overnight?hours=16") }.getOrNull() }.value ?: return
    val ev = d.optJSONArray("events")?.objs().orEmpty(); if (ev.isEmpty()) return
    var all by remember { mutableStateOf(false) }
    val c = d.optJSONObject("counts") ?: JSONObject()
    val icon = mapOf("down" to "🔴", "up" to "🟢", "push" to "📱", "change" to "🛠️")
    HomeCard("Since yesterday", "last ${d.optInt("hours")} h") {
        GFaint("${c.optInt("down")} down · ${c.optInt("up")} recovered · ${c.optInt("push")} phone message${if (c.optInt("push") == 1) "" else "s"} · ${c.optInt("change")} change${if (c.optInt("change") == 1) "" else "s"}")
        (if (all) ev else ev.take(5)).forEach { e -> Row(Modifier.padding(vertical = 4.dp)) {
            Text("${icon[e.optString("kind")] ?: "•"} ${e.optString("text")}", style = G.text(13, FontWeight.Medium, G.p.text), modifier = Modifier.weight(1f))
            Text(agoAny(e.opt("t")), style = G.num(11, FontWeight.Normal, G.p.muted)) } }
        if (ev.size > 5) GButton(if (all) "Show less" else "Show all ${ev.size}", small = true) { all = !all }
    }
}

@Composable
private fun FocusNotes(nav: NativeNav) {
    val p = G.p; val scope = rememberCoroutineScope()
    var preset by rememberSaveable { mutableIntStateOf(25) }; var sec by rememberSaveable { mutableIntStateOf(25 * 60) }; var running by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(running) { while (running) { delay(1000); if (sec <= 1) { sec = 0; running = false; GToast.show("Focus session complete!") } else sec-- } }
    val notes = rememberLoad(every = 90_000) { Net.getObj("/app/api/notes") }
    var body by remember { mutableStateOf("") }; var saving by remember { mutableStateOf(false) }
    HomeCard("Focus & Quick Notes", open = { nav.open("/notes") }, action = "All notes") {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("%02d:%02d".format(sec / 60, sec % 60), style = G.num(34, FontWeight.Bold, p.text), modifier = Modifier.weight(1f))
            GSegmented(listOf("25" to "25m", "15" to "15m", "5" to "5m"), "$preset") { running = false; preset = it.toInt(); sec = preset * 60 }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            GButton(if (running) "Pause" else if (sec == 0) "Restart" else "Start Focus", small = true, primary = true) { if (sec == 0) sec = preset * 60; running = !running }
            GButton("Reset", small = true) { running = false; sec = preset * 60 }
        }
        Spacer(Modifier.height(10.dp))
        GField("", body, { body = it }, "Jot down a quick note or reminder…", lines = 2)
        Row(Modifier.fillMaxWidth().padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            val n = notes.value?.optJSONArray("notes")?.length() ?: 0
            GFaint(if (n > 0) "$n saved notes" else "Syncs across devices"); Spacer(Modifier.weight(1f))
            GButton(if (saving) "Saving…" else "Save note", small = true) {
                val t = body.trim(); if (t.isBlank() || saving) return@GButton
                saving = true
                scope.launch {
                    try { Net.post("/app/api/notes", JSONObject().put("title", t.lines().first().take(60)).put("body", t).put("color", "").put("pinned", false).put("done", false)); body = ""; GToast.show("Note saved to Notes & Focus"); notes.reload() }
                    catch (e: Exception) { GToast.show(e.message ?: "Failed") }
                    saving = false
                }
            }
        }
        notes.value?.optJSONArray("notes")?.objs().orEmpty().take(3).forEach { n -> DotRow(n.optString("title").ifBlank { "Untitled note" }, n.optString("body").take(72), Tone.Info) { nav.open("/notes") } }
    }
}

@Composable
private fun Pulse(d: JSONObject?, nav: NativeNav) {
    val p = G.p
    HomeCard("Company Pulse", open = { nav.open("/announcements") }, action = "Announcements") {
        if (d == null) { GSkeleton(1); return@HomeCard }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf(Triple("${d.optInt("announcements_unread")}", "Unread news", "/announcements"), Triple("${d.optInt("polls_open")}", "Open polls", "/polls"), Triple("${d.optInt("kudos_month")}", "Shout-outs", "/kudos")).forEach { (v, l, to) ->
                Column(Modifier.weight(1f).clip(RoundedCornerShape(14.dp)).background(p.bg).border(1.dp, p.line, RoundedCornerShape(14.dp)).clickable { nav.open(to) }.padding(12.dp)) {
                    Text(v, style = G.num(20, FontWeight.Bold, p.text)); Text(l, style = G.text(11, color = p.muted), maxLines = 1) } }
        }
        Spacer(Modifier.height(8.dp))
        val ann = d.optJSONArray("announcements")?.objs().orEmpty()
        if (ann.isEmpty()) GFaint("You're caught up on all announcements.")
        else ann.take(3).forEach { a -> DotRow(a.optString("title"), "Company announcement", if (a.optString("level") == "urgent") Tone.Crit else Tone.Warn) { nav.open("/announcements") } }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ChipFlow(items: List<Triple<String, ImageVector, Pair<Color, Color>>>, onClick: (Int) -> Unit) {
    val p = G.p
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        items.forEachIndexed { i, (label, icon, c) ->
            Row(Modifier.defaultMinSize(minHeight = 44.dp).clip(RoundedCornerShape(14.dp)).background(p.cardOnWall).border(1.dp, p.line, RoundedCornerShape(14.dp)).clickable { onClick(i) }.padding(horizontal = 10.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(28.dp).clip(RoundedCornerShape(9.dp)).background(Brush.linearGradient(listOf(c.first, c.second))), Alignment.Center) { Icon(icon, null, Modifier.size(15.dp), tint = Color.White) }
                Spacer(Modifier.width(8.dp)); Text(label, style = G.text(13, FontWeight.SemiBold, p.text), maxLines = 1)
            }
        }
    }
}

/** Superadmins: company-wide switches, each flip confirmed (they affect everyone). */
@Composable
private fun Switches() {
    val scope = rememberCoroutineScope()
    val d = rememberLoad(every = 90_000) { runCatching { Net.getObj("/app/api/switches") }.getOrNull() }
    val list = d.value?.optJSONArray("switches")?.objs().orEmpty(); if (list.isEmpty()) return
    var ask by remember { mutableStateOf<JSONObject?>(null) }
    HomeCard("Company Global Switches") { list.forEach { sw -> GSwitch(sw.optString("label"), sw.optBoolean("on")) { ask = sw } } }
    ask?.let { sw -> val on = !sw.optBoolean("on")
        GConfirm("${sw.optString("label")} — turn ${if (on) "ON" else "OFF"}?", "This changes it for the whole company.", if (on) "Turn on" else "Turn off", danger = !on, onDismiss = { ask = null }) {
            ask = null
            scope.launch { try { Net.post("/app/api/switches", JSONObject().put("key", sw.optString("key")).put("on", on).put("text", sw.optString("text"))); GToast.show("${sw.optString("label")} ${if (on) "ON" else "OFF"}"); d.reload() }
                catch (e: Exception) { GToast.show(e.message ?: "Failed") } }
        } }
}

@Composable
private fun WorkplaceTools(nav: NativeNav, tickets: Boolean, files: Boolean, vault: Boolean, erp: Boolean, division: String) {
    val ctx = LocalContext.current; val p = G.p
    val items = buildList {
        if (erp) add(Triple("ERP in the browser", "$division ERP", "/erp"))
        if (tickets) add(Triple("My tasks", "from the ticket system", "/tickets?v=tasks"))
        if (files) add(Triple("My files", "your folder on the company NAS", "/explorer"))
        if (vault) add(Triple("Vault", "your passwords", "https://vault.example.com/"))
        add(Triple("How-to guides", "step by step", "/guides"))
    }
    HomeCard("Workplace Tools") { items.forEach { (t, s, h) -> GRow(t, s, onClick = { openLink(ctx, nav, h) }, leading = {
        Box(Modifier.size(36.dp).clip(RoundedCornerShape(11.dp)).background(Brush.linearGradient(listOf(p.accent2, p.accent))), Alignment.Center) { Icon(Icons.Rounded.Widgets, null, Modifier.size(18.dp), tint = Color.White) } }) } }
}

@Composable
private fun PinnedConsoles(m: JSONObject, nav: NativeNav) {
    val cat = rememberLoad { appCatalog() }
    var keys by remember { mutableStateOf<Pair<List<String>, List<String>>?>(null) }
    LaunchedEffect(Unit) { nav.js("JSON.stringify({p:JSON.parse(localStorage.getItem('nexus-cc-pins')||'[]'),r:JSON.parse(localStorage.getItem('nexus-recent-consoles')||'[]')})") { r ->
        keys = runCatching { val o = JSONObject(JSONArray("[$r]").optString(0)); o.optJSONArray("p")!!.strs() to o.optJSONArray("r")!!.strs() }.getOrDefault(emptyList<String>() to emptyList()) } }
    val specs = cat.value?.optJSONArray("consoles")?.objs().orEmpty().associateBy { it.optString("key") }
    val mine = m.optJSONObject("consoles") ?: JSONObject()
    val (pins, rec) = keys ?: return
    val list = (pins + rec.filter { it !in pins }).filter { mine.has(it) && specs.containsKey(it) }.take(8)
    if (list.isEmpty()) return
    HomeCard("Pinned & Recent Consoles", open = { nav.open("/control") }, action = "All consoles") {
        ChipFlow(list.map { k -> val s = specs.getValue(k); val c = s.optJSONArray("color")
            Triple(s.optString("title") + if (k in pins) " ★" else "", conIcon(s.optString("icon")), col(c?.optString(0), G.p.accent) to col(c?.optString(1), G.p.accent2)) }) { i -> nav.open("/consoles/${list[i]}") }
    }
}

/** Your quick links: the web's own store (window.GA_QL, saved to your account), so add / edit / remove here shows everywhere. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun QuickLinksCard(nav: NativeNav) {
    val p = G.p; val ctx = LocalContext.current
    var links by remember { mutableStateOf<List<JSONObject>?>(null) }; var edit by remember { mutableStateOf(false) }; var dlg by remember { mutableStateOf<Int?>(null) }
    val read = { nav.js("JSON.stringify(window.GA_QL?GA_QL.links():null)") { r -> links = runCatching { JSONArray(JSONArray("[$r]").optString(0)).objs() }.getOrNull() } }
    LaunchedEffect(Unit) { repeat(10) { if (links == null) { read(); delay(600) } } }
    val save: (List<JSONObject>) -> Unit = { l -> links = l; nav.js("window.GA_QL&&GA_QL.set(${JSONArray(l)});dispatchEvent(new Event('ga:ql'))") }
    val l = links ?: return
    HomeCard("Quick links", "your own shortcuts") {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            GButton("Add", small = true, icon = Icons.Rounded.Add) { dlg = -1 }
            GButton(if (edit) "Done" else "Edit", small = true, primary = edit) { edit = !edit }
        }
        Spacer(Modifier.height(8.dp))
        if (l.isEmpty()) GFaint("No quick links yet — press Add to make your first card.")
        val folders = l.mapNotNull { it.optString("f").takeIf { f -> f.isNotBlank() } }.distinct()
        (listOf("") + folders).forEach { f ->
            val idx = l.indices.filter { l[it].optString("f") == f }
            if (idx.isNotEmpty()) {
                if (f.isNotBlank()) Text(f, style = G.text(12, FontWeight.Bold, p.muted), modifier = Modifier.padding(top = 6.dp, bottom = 4.dp))
                idx.chunked(2).forEach { row -> Row(Modifier.padding(vertical = 3.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    row.forEach { i -> val q = l[i]; val c = col(q.optString("c"), Color(0xFF64D2FF))
                        Row(Modifier.weight(1f).defaultMinSize(minHeight = 52.dp).clip(RoundedCornerShape(14.dp)).background(p.cardOnWall).border(1.dp, if (edit) p.accent else p.line, RoundedCornerShape(14.dp))
                            .clickable { if (edit) dlg = i else openLink(ctx, nav, q.optString("u")) }.padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
                            Box(Modifier.size(34.dp).clip(RoundedCornerShape(10.dp)).background(c), Alignment.Center) { Text(q.optString("n").take(1).uppercase(), style = G.text(15, FontWeight.Bold, Color.White)) }
                            Spacer(Modifier.width(8.dp))
                            Column(Modifier.weight(1f)) { Text(q.optString("n"), style = G.text(13, FontWeight.SemiBold, p.text), maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text(q.optString("u").removePrefix("https://").removePrefix("http://").removePrefix("www."), style = G.text(11, color = p.muted), maxLines = 1, overflow = TextOverflow.Ellipsis) }
                            if (edit) Icon(Icons.Rounded.Close, "Remove", Modifier.size(20.dp).clickable { save(l.filterIndexed { j, _ -> j != i }) }, tint = p.crit)
                        } }
                    if (row.size == 1) Spacer(Modifier.weight(1f)) } }
            }
        }
    }
    dlg?.let { i -> LinkEditor(if (i >= 0) l[i] else JSONObject().put("n", "").put("u", "https://"), i >= 0, onClose = { dlg = null },
        onDelete = { save(l.filterIndexed { j, _ -> j != i }); dlg = null }) { q -> save(if (i >= 0) l.mapIndexed { j, x -> if (j == i) q else x } else l + q); dlg = null } }
}

@Composable
private fun LinkEditor(cur: JSONObject, existing: Boolean, onClose: () -> Unit, onDelete: () -> Unit, onSave: (JSONObject) -> Unit) {
    var n by remember { mutableStateOf(cur.optString("n")) }; var u by remember { mutableStateOf(cur.optString("u")) }; var f by remember { mutableStateOf(cur.optString("f")) }
    var c by remember { mutableStateOf(cur.optString("c").ifBlank { "#64d2ff" }) }
    val ok = n.isNotBlank() && Regex("^(https?://[^\\s\"'<>]+|/(?!/)[^\\s\"'<>]*)$", RegexOption.IGNORE_CASE).matches(u.trim())
    val colors = listOf("#64d2ff", "#0a84ff", "#5e5ce6", "#bf5af2", "#ff6ad5", "#ff2d55", "#ff453a", "#ff9f0a", "#ffd60a", "#30d158", "#00c7be", "#8e8e93")
    GDialog(if (existing) "Edit link" else "New quick link", onClose, footer = {
        if (existing) GButton("Remove", onClick = onDelete)
        GButton("Cancel", onClick = onClose)
        GButton("Save", primary = true) { if (ok) onSave(JSONObject(cur.toString()).put("n", n.trim()).put("u", u.trim()).put("c", c).apply { if (f.isBlank()) remove("f") else put("f", f.trim()) }) else GToast.show("Give it a name and a full address (https://… or /page)") }
    }) {
        GField("Name", n, { n = it }); GField("Address", u, { u = it }, "https://… or /page"); GField("Folder (optional)", f, { f = it })
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            colors.forEach { x -> Box(Modifier.size(32.dp).clip(CircleShape).background(col(x, Color.Gray)).border(3.dp, if (x == c) G.p.text else Color.Transparent, CircleShape).clickable { c = x }) } }
    }
}
