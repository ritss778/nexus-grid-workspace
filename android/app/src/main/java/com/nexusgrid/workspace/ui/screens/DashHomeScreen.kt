package com.nexusgrid.workspace.ui.screens

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.automirrored.outlined.ArrowForward
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.zIndex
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

internal val RANK = mapOf("none" to 0, "read" to 1, "modify" to 2, "full" to 3)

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
    // ---- movable cards: pencil → arrange (drag the handle, or the arrows); saved per person, managers can save it for everyone
    val listState = rememberLazyListState()
    val gapPx = with(LocalDensity.current) { 12.dp.toPx() }
    var editing by remember { mutableStateOf(false) }
    var order by remember { mutableStateOf<List<String>>(emptyList()) }
    var dragId by remember { mutableStateOf<String?>(null) }
    var dragDy by remember { mutableFloatStateOf(0f) }
    var askAll by remember { mutableStateOf(false) }

    val ops = tab == "all" || tab == "ops"; val focus = tab == "all" || tab == "focus"
    val skip = setOf("home", "for-you", "control-center", "tickets", "taskmgr", "howto", "files", "remote-desktops", "help", "vault")
    val dept = m?.optJSONObject("layout")?.optJSONArray("tabs")?.objs().orEmpty().filter { it.optString("key") !in skip && (it.optJSONArray("groups")?.length() ?: 0) > 0 }
    val priv = rememberLoad(every = 600_000) { runCatching { Net.getObj("/app/api/me/cards").optJSONArray("items")?.objs().orEmpty() }.getOrDefault(emptyList()) }.value.orEmpty()
    val panels = m?.optJSONObject("layout")?.optJSONArray("home_panels")?.let { a -> (0 until a.length()).map { a.optString(it) } }.orEmpty()
    val slots: List<HomeSlot> = if (m == null) emptyList() else listOf(
        HomeSlot("kpis", "Live health", false) { estate.value?.let { es -> KpiGrid(es, crit, warn, can("feature:alerts"), nav) } },
        HomeSlot("wf", "Requests & approvals", tab == "all" || tab == "focus") { WfHome(nav) },
        HomeSlot("my-hr", "My HR", tab == "all" || tab == "focus") { MyHrHome(nav) },
        HomeSlot("attendance", "Attendance", tab == "all" || tab == "focus") { AttendanceHome(nav) },
        HomeSlot("trips", "My trips", tab == "all" || tab == "focus") { MyTripsHome(nav) },
        HomeSlot("stores", "Stores", tab == "all" || tab == "focus") { StoresHome(nav) },
        HomeSlot("expiry", "Expiring documents", tab == "all" || tab == "focus") { ExpiryHome(nav) },
        HomeSlot("requests", "Pending approvals", staff && ops) { Approvals(nav, user.optBoolean("hr") || (m.optJSONObject("consoles")?.length() ?: 0) > 0, user.optBoolean("hr") || can("feature:offboard")) },
        HomeSlot("alerts", "Priority alerts", staff && ops && can("feature:alerts")) { PriorityAlerts(alerts.value, vis, crit, warn, nav) },
        HomeSlot("your-day", "Your day", focus) { YourDay(today.value, nav) },
        HomeSlot("my-tasks", "My tasks", focus && can("tab:tickets")) { MyTasks(nav) },
        HomeSlot("desk", "IT desk and overnight", staff && sa && ops) { DeskStrip(nav); Overnight() },
        HomeSlot("focus-notes", "Focus and notes", focus) { FocusNotes(nav) },
        HomeSlot("pulse", "Company Pulse", focus) { Pulse(today.value, nav) },
        HomeSlot("dept", "Department workspaces", tab == "all" && dept.isNotEmpty()) { HomeCard("Department Workspaces", icon = Icons.Outlined.Layers, extra = m.optJSONObject("layout")?.optString("name") ?: "") {
            ChipFlow(dept.map { Triple(it.optString("label"), conIcon(it.optString("icon").ifBlank { "layers" }), p.accent to p.accent2) }) { i -> nav.open("/t/${dept[i].optString("key")}") } } },
        HomeSlot("personal", "Personal", tab == "all" && priv.isNotEmpty()) { priv.forEach { PrivateCard(it) } },
        HomeSlot("switches", "Company switches", tab == "all" && sa) { Switches() },
        HomeSlot("tools", "Workplace tools", tab == "all" && (!staff || "for-you" in panels)) { WorkplaceTools(nav, can("tab:tickets"), can("tab:files"), can("tab:vault"), can("feature:erp_web"), user.optString("division_label")) },
        HomeSlot("consoles", "Pinned & recent consoles", tab == "all" && staff) { PinnedConsoles(m, nav) },
        HomeSlot("quick-links", "Quick links", tab == "all") { QuickLinksCard(nav) },
    )
    val companyDefault = normaliseHome(HomeLayout.parse(m?.optJSONObject("home_layout_default")))
    val saved = normaliseHome(HomeLayout.parse(m?.optJSONObject("prefs")?.optJSONObject("home_layout")) ?: HomeLayout.parse(m?.optJSONObject("home_layout_default")))
    val byId = slots.associateBy { it.id }
    val shownIds = saved.all.filter { byId[it]?.show == true } + slots.filter { it.show && it.id !in saved.all }.map { it.id }
    val shown = (if (editing) order else shownIds).mapNotNull { byId[it]?.takeIf { s -> s.show } }
    fun putMine(layout: HomeLayout?, okMsg: String? = null) = scope.launch {
        try {
            val prefs = Net.getObj("/app/api/me").optJSONObject("prefs") ?: JSONObject()
            if (layout == null) prefs.remove("home_layout") else prefs.put("home_layout", layout.json())
            Net.put("/app/api/me/prefs", JSONObject().put("data", prefs)); me.reload()
            okMsg?.let { GToast.show(it) }
        } catch (e: Exception) { GToast.show(e.message ?: "Could not save the layout") }
    }

    Box(Modifier.fillMaxSize()) {
        if (m == null) { if (me.error != null) GError(me.error!!) { me.reload() } else GSkeleton(5); return@Box }
        LazyColumn(Modifier.fillMaxSize(), state = listState, contentPadding = PaddingValues(start = 14.dp, top = 14.dp, end = 14.dp, bottom = if (editing) 110.dp else 14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            // ---------------- welcome (batch 64: the web Home's hero, straight on the page like the web — no card)
            item {
                Column(Modifier.fillMaxWidth().padding(horizontal = 2.dp)) {
                    val hour = java.time.LocalTime.now().hour
                    Text("${if (hour < 5) "Good night" else if (hour < 12) "Good morning" else if (hour < 17) "Good afternoon" else "Good evening"}, ${user.optString("first_name").ifBlank { user.optString("name") }}",
                        style = G.text(30, FontWeight.Bold, p.text), modifier = Modifier.padding(top = 6.dp, bottom = 6.dp))
                    val es = estate.value; val td = today.value
                    val line = if (staff) { if (es == null && alerts.value == null) "Checking live infrastructure…" else
                        listOfNotNull(es?.takeIf { it.optInt("services_total") > 0 }?.let { "${it.optInt("services_up")} of ${it.optInt("services_total")} services online" },
                            es?.takeIf { it.has("backup_age_h") && !it.isNull("backup_age_h") }?.let { val h = it.optDouble("backup_age_h"); "newest SQL backup ${if (h < 1) "under an hour ago" else "${Math.round(h)} h ago"}" })
                            .joinToString(" · ").ifBlank { if (crit > 0) "$crit critical alert${if (crit > 1) "s" else ""}" else "All systems operating normally" } }
                        else td?.let { t -> listOfNotNull(t.optJSONArray("bookings")?.length()?.takeIf { it > 0 }?.let { "$it meeting${if (it > 1) "s" else ""} today" },
                            t.optInt("announcements_unread").takeIf { it > 0 }?.let { "$it unread announcement${if (it > 1) "s" else ""}" },
                            t.optInt("notices").takeIf { it > 0 }?.let { "$it inbox item${if (it > 1) "s" else ""}" }).joinToString(" · ").ifBlank { "Have a productive day" } } ?: ""
                    Row(verticalAlignment = Alignment.Top) {
                        Box(Modifier.padding(top = 7.dp).size(9.dp).clip(RoundedCornerShape(2.dp)).background(if (!staff) p.ok else if (crit > 0) p.crit else if (warn > 0) p.warn else p.ok)); Spacer(Modifier.width(10.dp))
                        Text(line, style = G.text(16, FontWeight.Normal, p.text))
                    }
                    Spacer(Modifier.height(6.dp))
                    val loc = androidx.compose.ui.platform.LocalConfiguration.current.locales[0]
                    val date = java.time.LocalDate.now().let { d -> "${d.dayOfWeek.getDisplayName(java.time.format.TextStyle.FULL, loc)}, ${d.month.getDisplayName(java.time.format.TextStyle.FULL, loc)} ${d.dayOfMonth}" }
                    Text(date + (m.optJSONObject("layout")?.optString("greeting")?.takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""), style = G.text(13, color = p.muted))
                }
            }
            if (staff && estate.value != null) item { EstateCard(estate.value!!, vis, crit, warn, nav) }
            item { HomeSearch(nav) }
            item { QuickActs(nav, can("tab:tickets")) }
            if (staff && ops && estate.value != null) item { KpiGrid(estate.value!!, crit, warn, can("feature:alerts"), nav) }
            item {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.weight(1f)) {
                        PillRowInline(listOf("all" to "Overview", "focus" to "My day") + (if (staff) listOf("ops" to "Live operations") else emptyList()) + listOf("3d" to "3D explorer"), tab) { t ->
                            if (editing) { editing = false; dragId = null }
                            if (t == "3d") nav.open("/estate3d") else tab = t }
                    }
                    Spacer(Modifier.width(8.dp))
                    Box(Modifier.size(48.dp).clip(RoundedCornerShape(10.dp)).background(if (editing) p.accent else p.cardOnWall).border(1.dp, if (editing) p.accent else p.line, RoundedCornerShape(10.dp))
                        .clickable { if (editing) { editing = false; dragId = null } else { order = shownIds; editing = true } }, contentAlignment = Alignment.Center) {
                        Icon(Icons.Outlined.Edit, if (editing) "Stop arranging cards" else "Edit layout", Modifier.size(18.dp), tint = if (editing) p.onAccent else p.text)
                    }
                }
            }
            items(shown, key = { it.id }) { sl ->
                val lifted = dragId == sl.id
                Column(Modifier.fillMaxWidth().zIndex(if (lifted) 1f else 0f).graphicsLayer { translationY = if (lifted) dragDy else 0f; if (lifted) { scaleX = 1.02f; scaleY = 1.02f } }
                    .then(if (editing) Modifier.clip(RoundedCornerShape(20.dp)).border(1.5.dp, if (lifted) p.accent else p.line, RoundedCornerShape(20.dp)).background(if (lifted) p.card else Color.Transparent).padding(6.dp) else Modifier)) {
                    if (editing) {
                        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth().padding(bottom = 6.dp)) {
                            Row(Modifier.weight(1f).height(44.dp).clip(RoundedCornerShape(12.dp)).background(p.accent.copy(alpha = .12f))
                                .pointerInput(sl.id) {
                                    detectDragGestures(
                                        onDragStart = { dragId = sl.id; dragDy = 0f },
                                        onDragEnd = { dragId = null; dragDy = 0f }, onDragCancel = { dragId = null; dragDy = 0f },
                                    ) { change, amount ->
                                        change.consume()
                                        dragDy += amount.y
                                        val info = listState.layoutInfo.visibleItemsInfo
                                        val me0 = info.firstOrNull { it.key == sl.id } ?: return@detectDragGestures
                                        val i = order.indexOf(sl.id)
                                        val center = me0.offset + me0.size / 2f + dragDy
                                        val next = order.getOrNull(i + 1)?.let { k -> info.firstOrNull { it.key == k } }
                                        val prev = order.getOrNull(i - 1)?.let { k -> info.firstOrNull { it.key == k } }
                                        if (next != null && center > next.offset + next.size / 2f) {
                                            order = order.toMutableList().also { it[i] = it[i + 1]; it[i + 1] = sl.id }; dragDy -= next.size + gapPx
                                        } else if (prev != null && center < prev.offset + prev.size / 2f) {
                                            order = order.toMutableList().also { it[i] = it[i - 1]; it[i - 1] = sl.id }; dragDy += prev.size + gapPx
                                        }
                                        // keep scrolling while the card is held near the top or bottom edge
                                        val top = me0.offset + dragDy; val vp = listState.layoutInfo
                                        val dy = if (top < vp.viewportStartOffset + 40) -28f else if (top + me0.size > vp.viewportEndOffset - 40) 28f else 0f
                                        if (dy != 0f) scope.launch { val used = listState.scrollBy(dy); dragDy += used }
                                    }
                                }.padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                                Icon(Icons.Outlined.DragIndicator, "Drag ${sl.label}", Modifier.size(20.dp), tint = p.ink); Spacer(Modifier.width(8.dp))
                                Text(sl.label, style = G.text(13, FontWeight.SemiBold, p.text), maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                            Spacer(Modifier.width(6.dp))
                            val i = order.indexOf(sl.id)
                            ArrangeStep(Icons.Outlined.KeyboardArrowUp, "Move ${sl.label} up", i > 0) { order = order.toMutableList().also { it[i] = it[i - 1]; it[i - 1] = sl.id } }
                            Spacer(Modifier.width(4.dp))
                            ArrangeStep(Icons.Outlined.KeyboardArrowDown, "Move ${sl.label} down", i in 0 until order.size - 1) { order = order.toMutableList().also { it[i] = it[i + 1]; it[i + 1] = sl.id } }
                        }
                    }
                    Box {
                        Column(if (editing) Modifier.alpha(.9f) else Modifier, verticalArrangement = Arrangement.spacedBy(12.dp)) { sl.content() }
                        // while arranging, taps on a card's own buttons and links do nothing
                        if (editing) Box(Modifier.matchParentSize().pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent(PointerEventPass.Initial).changes.forEach { it.consume() } } })
                    }
                }
            }
            item {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center) {
                    GButton("Music player and deep metrics (web)", small = true, icon = Icons.AutoMirrored.Outlined.OpenInNew) { nav.web("/") } }
                Spacer(Modifier.height(24.dp))
            }
        }
        if (editing) {
            GCard(Modifier.align(Alignment.BottomCenter).padding(12.dp).fillMaxWidth(), padding = PaddingValues(horizontal = 12.dp, vertical = 10.dp)) {
                Text("Drag a card by its bar, or use the arrows", style = G.text(12, color = p.muted))
                Spacer(Modifier.height(8.dp))
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    GButton("Done", small = true, primary = true, icon = Icons.Outlined.Check) {
                        val full = applyVisibleOrder(saved, order)
                        putMine(if (full == companyDefault) null else full, "Home layout saved"); editing = false }
                    GButton("Cancel", small = true) { editing = false; dragId = null }
                    GButton("Reset", small = true) { putMine(null, "Back to the company layout"); editing = false }
                    if (user.optBoolean("manager") || sa) GButton("Save for everyone", small = true) { askAll = true }
                }
            }
        }
        if (askAll) GConfirm("Use this layout for everyone?", "People who arranged their own Home keep theirs until they press Reset.", "Save for everyone", onDismiss = { askAll = false }) {
            askAll = false
            val full = applyVisibleOrder(saved, order)
            scope.launch {
                try { Net.put("/app/api/admin/home-layout-default", full.json()); putMine(null); editing = false; GToast.show("Saved as everyone's Home layout") }
                catch (e: Exception) { GToast.show(e.message ?: "Could not save") }
            }
        }
    }
}

/** Requests & approvals (the web's /requests): what waits for me, mine still open, and one-tap starts for the common ones. */
@Composable
private fun WfHome(nav: NativeNav) {
    val p = G.p
    val c = rememberLoad(every = 60_000) { runCatching { Net.getObj("/app/api/wf/counts") }.getOrNull() }
    val todo = c.value?.optInt("todo") ?: 0; val mine = c.value?.optInt("mine_open") ?: 0
    HomeCard("Requests & approvals", icon = Icons.Outlined.Assignment, open = { nav.open("/requests") }, action = "Open") {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            StatBox("$todo", "waiting for you", if (todo > 0) p.warn else p.text, Modifier.weight(1f)) { nav.open("/requests?box=todo") }
            StatBox("$mine", "of yours open", p.text, Modifier.weight(1f)) { nav.open("/requests?box=mine") }
        }
        Spacer(Modifier.height(10.dp))
        listOf(Triple("Cash advance", Icons.Outlined.Payments, "/requests?new=cash_advance"), Triple("Expense claim", Icons.Outlined.ReceiptLong, "/requests?new=expense_claim"),
            Triple("Vehicle trip", Icons.Outlined.DirectionsCar, "/requests?new=vehicle_trip"), Triple("HR letter", Icons.Outlined.Description, "/requests?new=hr_letter"),
            Triple("Safety report", Icons.Outlined.ReportProblem, "/requests?new=safety_incident")).forEach { (l, ic, to) -> LineRow(l, ic) { nav.open(to) } }
    }
}

/** Web MyHrHomeCard: leave left, today's punch, a new payslip, shortcuts. */
@Composable
private fun MyHrHome(nav: NativeNav) {
    val d = rememberLoad(every = 120_000) { runCatching { Net.getObj("/app/api/hr/me") }.getOrNull() }.value ?: return
    val today = java.time.LocalDate.now().toString()
    val att = d.optJSONObject("attendance"); val day0 = att?.optJSONArray("days")?.optJSONObject(0)?.takeIf { it.optString("date") == today }
    val left = d.optJSONObject("leave")?.opt("left")?.takeIf { it != JSONObject.NULL }
    val slip = d.optJSONArray("payslips")?.objs().orEmpty().firstOrNull { !it.optBoolean("viewed") }
    HomeCard("My HR", icon = Icons.Outlined.Person, open = { nav.open("/my-hr") }, action = "Open") {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            StatBox(if (left != null) "$left d" else "—", "Annual leave left", G.p.text, Modifier.weight(1f)) { nav.open("/leave") }
            StatBox(day0?.let { it.optString("first").ifBlank { it.optString("status").ifBlank { "Punched" } } } ?: if (att?.optBoolean("on_terminal") == true) "No punch" else "No terminal",
                day0?.optString("status")?.ifBlank { null } ?: if (day0 != null) "Today's first punch" else if (att?.optBoolean("on_terminal") == true) "Today's attendance" else "Attendance",
                G.p.text, Modifier.weight(1f)) { nav.open("/my-hr") }
        }
        if (slip != null) { Spacer(Modifier.height(8.dp)); LineRow("${slip.optString("kind")} · ${slip.optString("month")} — new", Icons.Outlined.ReceiptLong) { nav.open("/my-hr") } }
        Spacer(Modifier.height(6.dp))
        LineRow("Request leave", Icons.Outlined.CalendarMonth) { nav.open("/leave") }
        if (d.optBoolean("has_team")) LineRow("My team", Icons.Outlined.Groups) { nav.open("/team") }
        if (d.optBoolean("is_hr")) LineRow("HR desk", Icons.Outlined.Badge) { nav.open("/hr") }
    }
}

/** Web AttendanceHomeCard: today, this month's rate, Check in / Check out (with location when allowed). */
@Composable
private fun AttendanceHome(nav: NativeNav) {
    val p = G.p; val ctx = LocalContext.current; val scope = rememberCoroutineScope()
    val load = rememberLoad(every = 60_000) { runCatching { Net.getObj("/app/api/att/me") }.getOrNull() }
    val d = load.value ?: return
    val withLocation = com.nexusgrid.workspace.ui.kit.rememberLocationAsk()
    var busy by remember { mutableStateOf(false) }; var err by remember { mutableStateOf("") }
    val td = d.optJSONObject("today"); val checkedIn = td?.optBoolean("checked_in") == true; val rec = td?.optJSONObject("record")
    val rate = d.optJSONObject("summary")?.opt("rate")?.takeIf { it != JSONObject.NULL }
    val lastAt = td?.optJSONObject("last_punch")?.optString("at").orEmpty()
    val lastHm = runCatching { java.time.OffsetDateTime.parse(lastAt).atZoneSameInstant(java.time.ZoneId.systemDefault()).toLocalTime().toString().take(5) }.getOrDefault("")
    val summary = rec?.optString("status")?.ifBlank { null } ?: if (rec != null) "Recorded" else if (checkedIn) "Checked in" else "Not checked in"
    HomeCard("Attendance", icon = Icons.Outlined.Schedule, open = { nav.open("/attendance") }, action = "Open") {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            StatBox(rec?.optString("first")?.ifBlank { null } ?: if (checkedIn && lastHm.isNotBlank()) lastHm else "—",
                summary + (rec?.optString("last")?.takeIf { it.isNotBlank() }?.let { " · out $it" } ?: ""), p.text, Modifier.weight(1f)) { nav.open("/attendance") }
            StatBox(if (rate != null) "$rate%" else "—", "This month's rate", p.text, Modifier.weight(1f)) { nav.open("/attendance") }
        }
        if (err.isNotBlank()) Text(err, style = G.text(12, color = p.crit), modifier = Modifier.padding(top = 8.dp))
        Spacer(Modifier.height(10.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            val hrs = d.optJSONObject("hours")
            Text(rec?.optDouble("hours")?.takeIf { !it.isNaN() && it > 0 }?.let { "$it h today" } ?: hrs?.let { "${it.optString("start")}–${it.optString("end")}" } ?: "Today",
                style = G.text(12, color = p.muted), modifier = Modifier.weight(1f))
            GButton(if (busy) "Sending…" else if (checkedIn) "Check out" else "Check in", primary = !checkedIn, small = true, icon = Icons.Outlined.Schedule) {
                if (busy) return@GButton
                val kind = if (checkedIn) "out" else "in"
                withLocation { scope.launch {
                    busy = true; err = ""
                    try {
                        val loc = if (com.nexusgrid.workspace.policy.DeviceLocation.permitted(ctx)) kotlinx.coroutines.withTimeoutOrNull(5000) { com.nexusgrid.workspace.policy.DeviceLocation.current(ctx) } else null
                        val body = JSONObject().put("kind", kind)
                        if (loc != null && loc.has("lat")) body.put("lat", loc.optDouble("lat")).put("lon", loc.optDouble("lon")).put("acc", loc.opt("acc") ?: JSONObject.NULL)
                        else body.put("lat", JSONObject.NULL).put("lon", JSONObject.NULL).put("acc", JSONObject.NULL)
                        Net.post("/app/api/att/punch", body); GToast.show(if (kind == "in") "Checked in" else "Checked out"); load.reload()
                    } catch (e: Exception) { err = e.message ?: "Could not record check-in."; GToast.show(err) } finally { busy = false }
                } }
            }
        }
    }
}

/** Web StoresHomeCard: only for store keepers / admins. */
@Composable
private fun StoresHome(nav: NativeNav) {
    val p = G.p
    val v = rememberLoad(every = 120_000) {
        runCatching { val m = Net.getObj("/app/api/stock/meta"); if (m.optBoolean("keeper") || m.optBoolean("admin")) m to Net.getObj("/app/api/stock/overview") else null }.getOrNull()
    }.value ?: return
    val (meta, ov) = v; val low = ov.optInt("low"); val crit = ov.optInt("critical_low")
    HomeCard("Stores & inventory", icon = Icons.Outlined.Inventory2, open = { nav.open("/stores") }, action = "Open") {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            StatBox("$low", "low stock", if (low > 0) p.warn else p.text, Modifier.weight(1f)) { nav.open("/stores?tab=reorder") }
            StatBox("$crit", "critical low", if (crit > 0) p.crit else p.text, Modifier.weight(1f)) { nav.open("/stores?tab=reorder") }
        }
        if (meta.optBoolean("keeper")) { Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                GButton("Move stock", primary = true, small = true, icon = Icons.Outlined.SwapHoriz) { nav.open("/stores?tab=move") }
                GButton("Reorder", small = true, icon = Icons.Outlined.ShoppingCart) { nav.open("/stores?tab=reorder") }
            } }
    }
}

/** Web ExpiryHomeCard: my documents due in 60 days (+ everyone's in 30 for managers); hidden when nothing is due. */
@Composable
private fun ExpiryHome(nav: NativeNav) {
    val items = rememberLoad(every = 600_000) {
        runCatching {
            val mine = Net.getObj("/app/api/expiry/items?scope=mine&within=60")
            val all = if (mine.optBoolean("manager")) Net.getObj("/app/api/expiry/items?scope=all&within=30").optJSONArray("items")?.objs().orEmpty() else emptyList()
            (mine.optJSONArray("items")?.objs().orEmpty() + all).associateBy { it.optInt("id") }.values.sortedBy { it.optInt("days_left") }
        }.getOrDefault(emptyList())
    }.value.orEmpty()
    if (items.isEmpty()) return
    HomeCard("Expiring documents", icon = Icons.Outlined.EventBusy, open = { nav.open("/expiry") }, action = if (items.size > 3) "All ${items.size}" else "Open") {
        items.take(3).forEach { it ->
            val dl = it.optInt("days_left")
            DotRow(it.optString("title").ifBlank { it.optString("kind") }, listOf(it.optString("kind"), it.optString("owner_name"), it.optString("team")).filter { s -> s.isNotBlank() }.joinToString(" · "),
                if (dl <= 7) Tone.Crit else if (dl <= 30) Tone.Warn else Tone.Neutral, if (dl < 0) "expired ${-dl} d ago" else "$dl d left") { nav.open("/expiry") }
        }
    }
}

/** A bordered number box (web: the Requests card's counters). */
@Composable
private fun StatBox(value: String, label: String, color: Color, modifier: Modifier, onClick: () -> Unit) {
    val p = G.p
    Column(modifier.clip(RoundedCornerShape(8.dp)).border(1.dp, p.line, RoundedCornerShape(8.dp)).clickable(onClick = onClick).padding(horizontal = 14.dp, vertical = 12.dp)) {
        Text(value, style = G.num(22, FontWeight.Bold, color)); Text(label, style = G.text(13, color = p.muted), maxLines = 1)
    }
}

/** A bordered action row with an outline icon (web: the Requests card's quick starts). */
@Composable
private fun LineRow(label: String, icon: ImageVector, onClick: () -> Unit) {
    val p = G.p
    Row(Modifier.fillMaxWidth().padding(vertical = 3.dp).defaultMinSize(minHeight = 44.dp).clip(RoundedCornerShape(8.dp)).border(1.dp, p.line, RoundedCornerShape(8.dp))
        .clickable(onClick = onClick).padding(horizontal = 12.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, null, Modifier.size(17.dp), tint = p.muted); Spacer(Modifier.width(10.dp))
        Text(label, style = G.text(14, FontWeight.Medium, p.text), maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** The web Home's estate card: health score, how many alerts, the worst two, and a way to the alerts page. */
@Composable
private fun EstateCard(es: JSONObject, vis: List<JSONObject>, crit: Int, warn: Int, nav: NativeNav) {
    val p = G.p
    GCard(Modifier.fillMaxWidth(), onClick = { nav.open("/alerts") }) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Estate", style = G.text(13, FontWeight.Medium, p.muted), modifier = Modifier.weight(1f))
            Text("Health ${es.optDouble("score", 0.0).toInt()}/100", style = G.num(13, FontWeight.Medium, p.muted))
        }
        Text(if (crit > 0) "$crit critical alert${if (crit > 1) "s" else ""}" else if (warn > 0) "$warn warning${if (warn > 1) "s" else ""}" else "All clear",
            style = G.text(22, FontWeight.Bold, if (crit > 0) p.crit else if (warn > 0) p.warn else p.ok), modifier = Modifier.padding(vertical = 4.dp))
        val rank = mapOf("critical" to 0, "warning" to 1)
        vis.sortedBy { rank[it.optString("sev")] ?: 3 }.take(2).forEach { a ->
            Row(Modifier.padding(vertical = 3.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(8.dp).clip(RoundedCornerShape(2.dp)).background(if (a.optString("sev") == "critical") p.crit else p.warn)); Spacer(Modifier.width(10.dp))
                Text(a.optString("title"), style = G.text(14, color = p.text), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        Spacer(Modifier.height(10.dp))
        Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).border(1.dp, p.line, RoundedCornerShape(8.dp)).clickable { nav.open("/alerts") }.padding(horizontal = 12.dp, vertical = 9.dp),
            verticalAlignment = Alignment.CenterVertically) {
            Text("Open alerts", style = G.text(13, FontWeight.SemiBold, p.text)); Spacer(Modifier.width(6.dp)); Icon(Icons.AutoMirrored.Outlined.ArrowForward, null, Modifier.size(15.dp), tint = p.text)
        }
    }
}

/** Drivers: the next trip (start / end it on the Fleet page). Hidden for everybody else. */
@Composable
private fun MyTripsHome(nav: NativeNav) {
    val o = rememberLoad(every = 120_000) { runCatching { Net.getObj("/app/api/fleet/overview") }.getOrNull() }
    val v = o.value ?: return
    val trips = v.optJSONArray("my_trips")?.objs().orEmpty()
    if (v.optBoolean("admin")) {
        val un = v.optInt("unassigned"); val off = v.optJSONObject("by_status")?.optInt("off_road") ?: 0
        HomeCard("Transport desk", icon = Icons.Outlined.LocalShipping, open = { nav.open("/fleet") }, action = "Fleet") {
            DotRow(if (un > 0) "$un trip${if (un > 1) "s" else ""} to assign" else "All trips assigned", "${v.optJSONArray("trips_today")?.length() ?: 0} today", if (un > 0) Tone.Warn else Tone.Ok) { nav.open("/fleet") }
            if (off > 0) DotRow("$off vehicle${if (off > 1) "s" else ""} off the road", "Open defects: ${v.optInt("open_defects")}", Tone.Crit) { nav.open("/fleet") }
            v.optJSONArray("expiring")?.objs()?.firstOrNull()?.let { e -> DotRow(e.optString("what"), if (e.has("days") && !e.isNull("days")) "${e.optInt("days")} days" else "service due", Tone.Warn) { nav.open("/fleet") } }
        }
        return
    }
    if (!v.optBoolean("is_driver") || trips.isEmpty()) return
    val t = trips.first()
    HomeCard("My next trip", icon = Icons.Outlined.DirectionsCar, open = { nav.open("/fleet") }, action = if (t.optString("status") == "started") "End trip" else "Start trip") {
        DotRow("${t.optString("origin")} → ${t.optString("destination")}", "${t.optString("start_at").take(16).replace("T", " ")} · ${t.optString("vehicle")}",
            if (t.optString("status") == "started") Tone.Info else Tone.Ok) { nav.open("/fleet") }
        if (trips.size > 1) Text("+${trips.size - 1} more", style = G.text(12, color = G.p.muted))
    }
}

class HomeSlot(val id: String, val label: String, val show: Boolean, val content: @Composable () -> Unit)

@Composable
private fun ArrangeStep(icon: ImageVector, desc: String, enabled: Boolean, onClick: () -> Unit) {
    val p = G.p
    Box(Modifier.size(48.dp).clip(RoundedCornerShape(12.dp)).border(1.dp, p.line, RoundedCornerShape(12.dp)).background(p.card)
        .clickable(enabled = enabled, onClick = onClick).alpha(if (enabled) 1f else .35f), contentAlignment = Alignment.Center) {
        Icon(icon, desc, Modifier.size(20.dp), tint = p.text)
    }
}

@Composable
private fun PillRowInline(items: List<Pair<String, String>>, sel: String, onPick: (String) -> Unit) {
    val p = G.p
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())) {
        items.forEach { (k, l) -> val on = k == sel
            Column(Modifier.defaultMinSize(minHeight = 48.dp).clickable { onPick(k) }.padding(end = 18.dp), horizontalAlignment = Alignment.Start, verticalArrangement = Arrangement.Center) {
                Text(l, style = G.text(15, if (on) FontWeight.SemiBold else FontWeight.Medium, if (on) p.text else p.muted), maxLines = 1, modifier = Modifier.padding(vertical = 10.dp))
                Box(Modifier.height(2.dp).width(if (on) 28.dp else 0.dp).background(p.text))
            }
        }
    }
}

@Composable
private fun HomeSearch(nav: NativeNav) {
    val p = G.p
    var q by remember { mutableStateOf("") }
    fun find() { if (q.trim().startsWith("?")) nav.open("/ask?q=" + Uri.encode(q.trim().removePrefix("?"))) else com.nexusgrid.workspace.ui.ChromeState.searchAsk++ }
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(p.cardOnWall).border(1.dp, p.line, RoundedCornerShape(10.dp)).padding(start = 12.dp, end = 6.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Icon(Icons.Outlined.Search, null, Modifier.size(19.dp), tint = p.muted); Spacer(Modifier.width(10.dp))
        Box(Modifier.weight(1f)) {
            if (q.isEmpty()) Text("Search pages, people and tickets — start with ? to ask NEXUS-GRID AI", style = G.text(15, color = p.muted), maxLines = 1, overflow = TextOverflow.Ellipsis)
            androidx.compose.foundation.text.BasicTextField(q, { q = it }, singleLine = true, textStyle = G.text(15, color = p.text), cursorBrush = androidx.compose.ui.graphics.SolidColor(p.accent),
                modifier = Modifier.fillMaxWidth())
        }
        Spacer(Modifier.width(6.dp))
        Box(Modifier.defaultMinSize(minHeight = 48.dp).clip(RoundedCornerShape(7.dp)).background(p.accent).clickable { find() }.padding(horizontal = 14.dp, vertical = 8.dp), contentAlignment = Alignment.Center) {
            Text("Find", style = G.text(14, FontWeight.SemiBold, p.onAccent))
        }
    }
}

@Composable
private fun QuickActs(nav: NativeNav, tickets: Boolean) {
    val acts = (if (tickets) listOf(Triple("Raise a ticket", Icons.Outlined.ConfirmationNumber, "/tickets?new=ticket")) else emptyList()) + listOf(
        Triple("Book a room", Icons.Outlined.CalendarMonth, "/bookings"), Triple("Request leave", Icons.Outlined.Schedule, "/leave"),
        Triple("Write a note", Icons.Outlined.Edit, "/notes"), Triple("Start a document", Icons.Outlined.Description, "/documents"))
    val p = G.p
    GCard(Modifier.fillMaxWidth(), padding = PaddingValues(0.dp)) {
        acts.chunked(2).forEachIndexed { r, row ->
            if (r > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(p.line))
            Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
                row.forEachIndexed { i, (label, icon, to) ->
                    if (i > 0) Box(Modifier.width(1.dp).fillMaxHeight().background(p.line))
                    Row(Modifier.weight(1f).defaultMinSize(minHeight = 52.dp).clickable { nav.open(to) }.padding(horizontal = 14.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(icon, null, Modifier.size(18.dp), tint = p.text); Spacer(Modifier.width(10.dp))
                        Text(label, style = G.text(14, FontWeight.Medium, p.text), maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                        Icon(Icons.AutoMirrored.Outlined.ArrowForward, null, Modifier.size(15.dp), tint = p.muted)
                    }
                }
                if (row.size == 1) { Box(Modifier.width(1.dp).fillMaxHeight().background(p.line)); Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

@Composable
private fun KpiGrid(es: JSONObject, crit: Int, warn: Int, alertsOk: Boolean, nav: NativeNav) {
    val p = G.p
    val score = es.optDouble("score", 0.0)
    data class K(val label: String, val big: String, val small: String, val hint: String, val color: Color, val to: String)
    val tiles = buildList {
        add(K("Estate SLA", "${score.toInt()}", "%", es.optJSONArray("parts")?.objs().orEmpty().take(2).joinToString(" · ") { "${it.optString("label")} ${it.optInt("pct")}%" },
            if (score >= 85) p.text else if (score >= 65) p.warn else p.crit, "/reliability"))
        if (alertsOk) add(K("Active alerts", "${crit + warn}", "", if (crit > 0) "$crit critical · $warn warning${if (warn == 1) "" else "s"}" else if (warn > 0) "$warn warning${if (warn == 1) "" else "s"}" else "All clear",
            if (crit > 0) p.crit else if (warn > 0) p.warn else p.ok, "/alerts"))
        if (es.has("services_total")) add(K("Services online", "${es.optInt("services_up")}", "/${es.optInt("services_total")}",
            if (es.optInt("targets_down") > 0) "${es.optInt("targets_down")} target(s) down" else "All targets reachable", if (es.optInt("services_up") == es.optInt("services_total")) p.ok else p.warn, "/infrastructure"))
        if (es.has("backup_age_h") && !es.isNull("backup_age_h")) { val h = es.optDouble("backup_age_h")
            add(K("Newest SQL backup", if (h < 1) "<1" else "${Math.round(h)}", " h ago", if (h <= 8) "On schedule" else "Check backup job", if (h <= 8) p.text else p.warn, "/reliability")) }
    }
    GCard(Modifier.fillMaxWidth(), padding = PaddingValues(0.dp)) {
        tiles.chunked(2).forEachIndexed { r, row ->
            if (r > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(p.line))
            Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
                row.forEachIndexed { i, k ->
                    if (i > 0) Box(Modifier.width(1.dp).fillMaxHeight().background(p.line))
                    Column(Modifier.weight(1f).clickable { nav.open(k.to) }.padding(horizontal = 16.dp, vertical = 14.dp)) {
                        Text(k.label, style = G.text(13, FontWeight.Medium, p.muted), maxLines = 1)
                        Row(verticalAlignment = Alignment.Bottom) {
                            Text(k.big, style = G.num(30, FontWeight.Bold, k.color)); if (k.small.isNotBlank()) Text(k.small, style = G.num(16, FontWeight.Medium, p.muted), modifier = Modifier.padding(bottom = 4.dp))
                        }
                        if (k.hint.isNotBlank()) Text(k.hint, style = G.text(13, color = p.muted), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
                if (row.size == 1) { Box(Modifier.width(1.dp).fillMaxHeight().background(p.line)); Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

@Composable
private fun HomeCard(title: String, extra: String = "", icon: ImageVector? = null, open: (() -> Unit)? = null, action: String = "Open", content: @Composable ColumnScope.() -> Unit) {
    val p = G.p
    GCard(Modifier.fillMaxWidth()) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (icon != null) { Box(Modifier.size(32.dp).clip(RoundedCornerShape(8.dp)).border(1.dp, p.line, RoundedCornerShape(8.dp)), Alignment.Center) { Icon(icon, null, Modifier.size(17.dp), tint = p.text) }
                Spacer(Modifier.width(12.dp)) }
            Text(title, style = G.text(16, FontWeight.SemiBold, p.text), modifier = Modifier.weight(1f))
            if (extra.isNotBlank()) Text(extra, style = G.text(12, color = p.muted), maxLines = 1)
            if (open != null) Text("$action ›", style = G.text(14, FontWeight.SemiBold, p.ink), modifier = Modifier.clip(RoundedCornerShape(6.dp)).clickable(onClick = open).padding(horizontal = 8.dp, vertical = 8.dp))
        }
        Spacer(Modifier.height(12.dp)); content()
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
    HomeCard("Priority Alerts", icon = Icons.Outlined.NotificationsActive, open = { nav.open("/alerts") }, action = "All ${vis.size}") {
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
        if (ann.isEmpty()) GEmptyInline("You're caught up on all announcements.")
        else ann.take(3).forEach { a -> DotRow(a.optString("title"), "Company announcement", if (a.optString("level") == "urgent") Tone.Crit else Tone.Warn) { nav.open("/announcements") } }
    }
}

@Composable
private fun ChipFlow(items: List<Triple<String, ImageVector, Pair<Color, Color>>>, onClick: (Int) -> Unit) {
    Column { items.forEachIndexed { i, (label, icon, _) -> LineRow(label, icon) { onClick(i) } } }
}

/** Personal action cards, like the web's PrivateCards: titles, wording and endpoints all come from the server (GET /api/me/cards),
 *  which lists them only for the people allowed to see them. Nothing specific to any card is in the app. */
@Composable
internal fun PrivateCard(w: JSONObject) {
    val scope = rememberCoroutineScope()
    val api = { u: String -> if (u.startsWith("/api/")) "/app$u" else u }
    val d = rememberLoad(every = w.optLong("every", 15_000L).coerceAtLeast(5_000L)) { runCatching { Net.getObj(api(w.optString("poll"))) }.getOrNull() }
    val a = w.optJSONObject("action")
    var ask by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    val st = d.value
    val live = st?.optBoolean("live") == true
    HomeCard(w.optString("title")) {
        GRow(st?.optString("summary")?.ifBlank { null } ?: if (st == null) "Checking…" else "Unavailable",
            if (live) st?.optString("detail").orEmpty() else st?.optString("error").orEmpty())
        if (a != null) GButton(if (busy) a.optString("busy") else a.optString("label"), primary = true) { if (!busy && live) ask = true }
    }
    if (ask && a != null) GConfirm(a.optString("confirm_title"), a.optString("confirm_text"), a.optString("label"), onDismiss = { ask = false }) {
        ask = false; busy = true
        scope.launch {
            try { Net.post(api(a.optString("post")), JSONObject()); GToast.show(a.optString("done")); kotlinx.coroutines.delay(1500); d.reload() }
            catch (e: Exception) { GToast.show(e.message ?: "Failed") }
            kotlinx.coroutines.delay(a.optLong("cooldown_ms", 5000L)); busy = false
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
        Box(Modifier.size(36.dp).clip(RoundedCornerShape(11.dp)).background(Brush.linearGradient(listOf(p.accent2, p.accent))), Alignment.Center) { Icon(Icons.Outlined.Widgets, null, Modifier.size(18.dp), tint = Color.White) } }) } }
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
            GButton("Add", small = true, icon = Icons.Outlined.Add) { dlg = -1 }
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
                            if (edit) IconButton(onClick = { save(l.filterIndexed { j, _ -> j != i }) }, modifier = Modifier.size(48.dp)) {
                                Icon(Icons.Outlined.Close, "Remove", Modifier.size(20.dp), tint = p.crit)
                            }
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
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            colors.forEach { x ->
                Box(Modifier.size(48.dp).clip(CircleShape).clickable { c = x }, contentAlignment = Alignment.Center) {
                    Box(Modifier.size(32.dp).clip(CircleShape).background(col(x, Color.Gray)).border(3.dp, if (x == c) G.p.text else Color.Transparent, CircleShape))
                }
            } }
    }
}
