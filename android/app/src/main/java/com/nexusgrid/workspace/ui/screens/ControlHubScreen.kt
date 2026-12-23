package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.List
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.GridOn
import androidx.compose.material.icons.outlined.GridView
import androidx.compose.material.icons.outlined.StarBorder
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.foundation.clickable
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import org.json.JSONArray
import org.json.JSONObject

// Native version of the dashboard's Control centre hub (frontend/src/pages/Hubs.tsx → ControlHub, components/CCExtras.tsx), laid out as the web page:
// live status strip, quick actions, layout / sort / collapse toolbar, pinned + recently opened, then the categories with their descriptions, each console
// a card with its icon tile, live numbers (from its Control Center card, /app/api/live/cards — no password needed), view chips and a pin star.
// The consoles THIS person may open and their access level come from /app/api/me; their views and the group names come from
// /app/assets/app-catalog.json, which the web build exports from consoles/specs.ts (scripts/export-catalog.mjs) so the two never drift.
// Pins, layout, sort, collapsed groups and open counts are the web page's own (localStorage nexus-cc-*, via NativeNav.js), so phone and web agree.
// The consoles themselves stay web pages (/consoles/<key>, /consoles/<key>?v=<view>); recently opened = the web page's own list.
internal fun col(s: String?, d: Color) = runCatching { Color(android.graphics.Color.parseColor(s ?: "")) }.getOrDefault(d)
internal suspend fun appCatalog(): JSONObject = runCatching { Net.getObj("/app/assets/app-catalog.json") }.getOrDefault(JSONObject())

@Composable
internal fun Tile(title: String, c1: Color, c2: Color, size: Int = 40) {
    // theme-tinted like the web's icon tiles (icons/icons.css): the app's colour washed into the card, letter in a deeper shade of it
    val p = G.p
    val bg = androidx.compose.ui.graphics.lerp(p.card, c1, if (p.dark) .22f else .14f)
    val fg = androidx.compose.ui.graphics.lerp(c1, p.text, if (p.dark) .25f else .15f).let { if (p.dark) androidx.compose.ui.graphics.lerp(it, Color.White, .2f) else it }
    Box(Modifier.size(size.dp).clip(RoundedCornerShape((size / 3.3).dp)).background(bg)
        .border(1.dp, c1.copy(alpha = if (p.dark) .30f else .20f), RoundedCornerShape((size / 3.3).dp)), contentAlignment = Alignment.Center) {
        Text(title.trim().take(1).uppercase(), style = G.text((size / 2.2).toInt(), FontWeight.Bold, fg)) }
}

/** a card's link to a console — "/admin/<key>" as the cards keep it (the web's api.ts CONSOLE_RE) or already "/consoles/<key>" */
private val CONSOLE_HREF = Regex("^/(?:admin|consoles)/([a-z]+)\\b")
private val GROUP_DESC = mapOf(
    "people" to "Active Directory, SSO identity, passwords, and VPN access",
    "security" to "firewall rules, TLS certificates, posture hardening, and LAN watch",
    "network" to "Wi-Fi, switches, IPAM, network scanner, and Cloudflare edge",
    "devices" to "Windows Fleet, Android MDM, Snipe-IT assets, and PXE imaging",
    "infra" to "ERP servers, Linux hosts, TrueNAS storage, jobs, power, and terminal",
    "platform" to "local AI models, n8n workflows, Kasm workspaces, documents, print, and PBX",
)
private class QA(val label: String, val icon: String, val to: String, val need: String, val hint: String)
private val ACTIONS = listOf(
    QA("Run a script on PCs", "terminal", "/consoles/mdm?v=run", "mdm", "PowerShell on any number of Windows PCs"),
    QA("Script library", "file-code", "/consoles/mdm?v=scripts", "mdm", "Ready-made scripts, labelled by type"),
    QA("AD Users", "users", "/consoles/ad?v=users", "ad", "Create, reset or inspect Active Directory accounts"),
    QA("Live GPS Map", "map-pin", "/consoles/android?v=locations", "android", "Track tablets & vehicles in real time"),
    QA("Power & Reboot", "power", "/consoles/power?v=machines", "power", "Start, stop or reboot VMs & hosts"),
    QA("Web SSH Shell", "terminal", "/consoles/terminal?v=targets", "terminal", "Browser SSH into Linux hosts"),
    QA("Firewall Rules", "shield", "/consoles/firewall?v=rules", "firewall", "Rules, port forwards & DHCP reservations"),
)

/** "3" + "of" + "3" from a card's numbers reads better as one "3 / 3" (as the web's joinOf) */
private fun joinOf(v: List<JSONObject>): List<Pair<String, String>> {
    val out = mutableListOf<Pair<String, String>>()
    for (m in v) { val lab = m.optString("label"); val value = m.opt("value")?.toString() ?: ""
        if (out.isNotEmpty() && lab.trim().equals("of", true)) out[out.size - 1] = out.last().let { "${it.first} / $value" to it.second } else out.add(value to lab) }
    return out
}

/** The web page's Control centre preferences (localStorage), mirrored as Compose state; every change is written back. */
private class CCPrefs(private val nav: NativeNav) {
    var pins by mutableStateOf(listOf<String>()); var mode by mutableStateOf("grid"); var sort by mutableStateOf("group")
    var usage by mutableStateOf(mapOf<String, Int>()); var collapsed by mutableStateOf(mapOf<String, Boolean>()); var qa by mutableStateOf(true)
    var recent by mutableStateOf(listOf<String>())
    fun load() {
        nav.js("JSON.stringify({p:localStorage.getItem('nexus-cc-pins'),m:localStorage.getItem('nexus-cc-mode'),s:localStorage.getItem('nexus-cc-sort'),u:localStorage.getItem('nexus-cc-usage'),c:localStorage.getItem('nexus-cc-collapsed'),q:localStorage.getItem('nexus-cc-qa'),r:localStorage.getItem('nexus-recent-consoles'),i:localStorage.getItem('ga-icons')})") { r ->
            val o = runCatching { JSONObject(JSONArray("[$r]").optString(0)) }.getOrNull() ?: return@js
            fun arr(k: String) = runCatching { JSONArray(o.optString(k)).let { a -> (0 until a.length()).map { a.optString(it) } } }.getOrDefault(emptyList())
            fun obj(k: String) = runCatching { JSONObject(o.optString(k)) }.getOrDefault(JSONObject())
            pins = arr("p"); recent = arr("r")
            mode = o.optString("m").takeIf { it in setOf("grid", "list", "big") } ?: "grid"
            sort = o.optString("s").takeIf { it in setOf("group", "az", "used") } ?: "group"
            usage = obj("u").let { u -> u.keys().asSequence().associateWith { u.optInt(it) } }
            collapsed = obj("c").let { c -> c.keys().asSequence().associateWith { c.optBoolean(it) } }
            qa = o.optString("q").let { it.isBlank() || it == "null" || it == "1" }
            if (!o.isNull("i")) IconKit.setPrefs(JSONObject.quote(o.optString("i")))
        }
    }
    private fun save(k: String, v: String) = nav.js("localStorage.setItem(${JSONObject.quote(k)}, ${JSONObject.quote(v)})")
    fun togglePin(k: String) { pins = if (k in pins) pins - k else pins + k; save("nexus-cc-pins", JSONArray(pins).toString()) }
    fun bump(k: String) { usage = usage + (k to ((usage[k] ?: 0) + 1)); save("nexus-cc-usage", JSONObject(usage as Map<*, *>).toString()) }
    fun toggleCollapse(g: String) { collapsed = collapsed + (g to !(collapsed[g] ?: false)); save("nexus-cc-collapsed", JSONObject(collapsed as Map<*, *>).toString()) }
    fun collapseAll(groups: List<String>, on: Boolean) { collapsed = if (on) groups.associateWith { true } else emptyMap(); save("nexus-cc-collapsed", JSONObject(collapsed as Map<*, *>).toString()) }
    fun setModeTo(m: String) { mode = m; save("nexus-cc-mode", m) }
    fun setSortTo(s: String) { sort = s; save("nexus-cc-sort", s) }
    fun toggleQa() { qa = !qa; save("nexus-cc-qa", if (qa) "1" else "0") }
}

@Composable
private fun GroupTitle(title: String, count: Int, desc: String? = null, shut: Boolean? = null, onClick: (() -> Unit)? = null, trailing: @Composable RowScope.() -> Unit = {}) {
    val p = G.p
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier).padding(vertical = 6.dp, horizontal = 2.dp),
        verticalAlignment = Alignment.CenterVertically) {
        if (shut != null) { Icon(Icons.Outlined.ExpandMore, null, Modifier.size(16.dp).rotate(if (shut) -90f else 0f), tint = p.muted); Spacer(Modifier.width(6.dp)) }
        Text(title, style = G.text(17, FontWeight.SemiBold, p.text), modifier = Modifier.widthIn(max = 150.dp))
        Spacer(Modifier.width(8.dp)); Text(count.toString(), style = G.text(12, FontWeight.Medium, p.muted))
        if (desc != null) { Spacer(Modifier.width(10.dp)); Text(desc, style = G.text(12, color = p.muted), modifier = Modifier.weight(1f), maxLines = 2, overflow = TextOverflow.Ellipsis) }
        else Spacer(Modifier.weight(1f))
        trailing()
    }
}

@Composable
private fun Pill(text: String, color: Color, onClick: () -> Unit) {
    val p = G.p
    Box(Modifier.defaultMinSize(minHeight = 48.dp).clip(CircleShape).background(color.copy(alpha = if (p.dark) .14f else .10f))
        .border(1.dp, color.copy(alpha = .35f), CircleShape).clickable(onClick = onClick).padding(horizontal = 12.dp, vertical = 6.dp), contentAlignment = Alignment.Center) {
        Text(text, style = G.text(12, FontWeight.SemiBold, color))
    }
}

@Composable
private fun HubChip(text: String, onClick: () -> Unit) {
    val p = G.p
    Box(Modifier.defaultMinSize(minHeight = 48.dp).clip(RoundedCornerShape(8.dp)).background(lerp(p.card, p.line, .45f))
        .border(1.dp, p.line, RoundedCornerShape(8.dp)).clickable(onClick = onClick).padding(horizontal = 12.dp, vertical = 8.dp), contentAlignment = Alignment.Center) {
        Text(text, style = G.text(12, FontWeight.Medium, p.text))
    }
}

@Composable
private fun MiniButton(text: String, onClick: () -> Unit) {
    val p = G.p
    Box(Modifier.defaultMinSize(minHeight = 48.dp).clip(CircleShape).background(p.card).border(1.dp, p.line, CircleShape)
        .clickable(onClick = onClick).padding(horizontal = 14.dp, vertical = 6.dp), contentAlignment = Alignment.Center) {
        Text(text, style = G.text(12, FontWeight.Medium, p.text))
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ControlHubScreen(nav: NativeNav, initialGroup: String = "all") {
    val p = G.p
    val cat = rememberLoad { appCatalog() }
    val me = rememberLoad { Net.getObj("/app/api/me") }
    val P = remember { CCPrefs(nav) }
    LaunchedEffect(Unit) { P.load() }
    val canAlerts = me.value?.let { m -> m.optJSONObject("user")?.optBoolean("superadmin") == true || (RANK[m.optJSONObject("perms")?.optString("feature:alerts")] ?: 0) >= 1 } ?: false
    val alerts = rememberLoad(key = canAlerts, every = 30_000) { if (canAlerts) Net.getObj("/app/api/live/alerts") else null }
    var bell by remember { mutableStateOf(BellState(JSONObject())) }
    var checkedAt by remember { mutableStateOf("") }
    LaunchedEffect(alerts.value) { if (alerts.value != null) { nav.js("localStorage.getItem('ga-notify')") { bell = BellState.parse(it) }
        checkedAt = java.text.SimpleDateFormat("HH:mm", java.util.Locale.getDefault()).format(java.util.Date()) } }

    var q by remember { mutableStateOf("") }; var grp by remember(initialGroup) { mutableStateOf(initialGroup) }   // /control?cat=<group> from the menu
    val specs = cat.value?.optJSONArray("consoles")?.objs().orEmpty().associateBy { it.optString("key") }
    val groups = cat.value?.optJSONArray("groups")?.let { a -> (0 until a.length()).mapNotNull { a.optJSONArray(it)?.let { g -> g.optString(0) to g.optString(1) } } }.orEmpty()
    val mineObj = me.value?.optJSONObject("consoles") ?: JSONObject()
    val consoles = mineObj.keys().asSequence().filter { specs.containsKey(it) }.toList()
    val cards = me.value?.optJSONObject("cards") ?: JSONObject()
    // live numbers come from the matching Control Center card (Prometheus), so this page never needs the password
    val cardFor = remember(me.value) { val m = HashMap<String, String>(); cards.keys().forEach { k -> val c = cards.optJSONObject(k) ?: return@forEach
        CONSOLE_HREF.find(c.optString("href"))?.groupValues?.get(1)?.let { x -> if (c.optBoolean("live") && !m.containsKey(x)) m[x] = k } }; m }
    val vals = rememberLoad(key = cardFor.values.sorted().joinToString(","), every = 60_000) {
        if (cardFor.isEmpty()) JSONObject() else Net.getObj("/app/api/live/cards?keys=" + java.net.URLEncoder.encode(cardFor.values.joinToString(","), "UTF-8")) }
    fun match(k: String): Boolean { if (q.isBlank()) return true; val s = specs[k] ?: return false
        val views = s.optJSONArray("views")?.objs().orEmpty().joinToString(" ") { it.optString("label") }
        return "${s.optString("title")} ${s.optString("sub")} $views".contains(q.trim(), true) }
    val shown = consoles.filter { k -> match(k) && (grp == "all" || q.isNotBlank() || specs[k]?.optString("group") == grp) }.let { l ->
        when (P.sort) { "az" -> l.sortedBy { specs[it]?.optString("title")?.lowercase() }; "used" -> l.sortedByDescending { P.usage[it] ?: 0 }; else -> l } }
    fun open(k: String, v: String? = null) { P.bump(k); nav.open("/consoles/$k" + (v?.let { "?v=$it" } ?: "")) }
    fun hue(k: String) = hexColor(specs[k]?.optJSONArray("color")?.optString(0))

    GPage("Control centre", "${consoles.size} control centres you can open · each one asks for your password once every 30 minutes", Icons.Outlined.GridView,
        Color(0xFF64D2FF) to Color(0xFF5E5CE6), onBack = nav::back) {
        when {
            me.value == null && me.error != null -> GError(me.error, me.reload)
            me.value == null || cat.value == null -> GSkeleton(4)
            consoles.isEmpty() -> Column(Modifier.padding(14.dp)) { GEmpty("No control centres are part of your access.") }
            else -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                // categories with counts (the web's tab strip)
                item { Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                    (listOf("all" to "All") + groups).forEach { (g, label) ->
                        val n = if (g == "all") consoles.size else consoles.count { specs[it]?.optString("group") == g }
                        if (n > 0) Column(Modifier.defaultMinSize(minHeight = 48.dp).clip(RoundedCornerShape(8.dp)).clickable { grp = g }.padding(vertical = 6.dp), verticalArrangement = Arrangement.Center) {
                            Row(verticalAlignment = Alignment.Bottom) {
                                Text(label, style = G.text(14, if (grp == g) FontWeight.SemiBold else FontWeight.Medium, if (grp == g) p.text else p.muted))
                                Spacer(Modifier.width(5.dp)); Text("$n", style = G.text(11, FontWeight.Medium, p.muted))
                            }
                            Spacer(Modifier.height(5.dp))
                            Box(Modifier.height(2.dp).width(if (grp == g) 28.dp else 0.dp).background(p.text, CircleShape))
                        }
                    } } }
                item { GSearch(q, { q = it }, "Find a console or view…", Modifier.fillMaxWidth()) }
                // live status strip
                val al = alerts.value
                if (q.isBlank() && al != null) item {
                    val vis = al.optJSONArray("items")?.objs().orEmpty().filter { !bell.hidden(it) }
                    val c = vis.count { it.optString("sev") == "critical" }; val w = vis.count { it.optString("sev") == "warning" }; val i = vis.count { it.optString("sev") == "info" }
                    GCard(Modifier.fillMaxWidth(), padding = PaddingValues(horizontal = 16.dp, vertical = 12.dp)) {
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                            Box(Modifier.size(12.dp).background(if (c > 0) p.crit else if (w > 0) p.warn else p.ok, CircleShape))
                            Text(if (c > 0) "$c critical" else if (w > 0) "Needs a look" else "All clear", style = G.text(15, FontWeight.Bold, p.text))
                            Pill("$c critical", p.crit) { nav.open("/alerts") }; Pill("$w warnings", p.warn) { nav.open("/alerts") }; Pill("$i info", p.info) { nav.open("/alerts") }
                        }
                        Spacer(Modifier.height(6.dp))
                        Text("checked $checkedAt · refreshes every 30 s", style = G.text(12, color = p.muted), modifier = Modifier.fillMaxWidth(), textAlign = TextAlign.End)
                    }
                }
                // quick actions
                val acts = ACTIONS.filter { mineObj.has(it.need) }
                if (q.isBlank() && acts.isNotEmpty()) item {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        GroupTitle("Quick actions", acts.size) { MiniButton(if (P.qa) "Hide" else "Show") { P.toggleQa() } }
                        if (P.qa) acts.forEach { a ->
                            GCard(Modifier.fillMaxWidth(), padding = PaddingValues(horizontal = 12.dp, vertical = 10.dp), onClick = { nav.open(a.to) }) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    AppIcon(a.to, a.label, a.icon, size = 32); Spacer(Modifier.width(11.dp))
                                    Column(Modifier.weight(1f)) { Text(a.label, style = G.text(14, FontWeight.SemiBold, p.text)); Text(a.hint, style = G.text(12, color = p.muted)) }
                                }
                            }
                        }
                    }
                }
                // toolbar: layout, sort, collapse
                val shownGroups = groups.map { it.first }.filter { g -> shown.any { specs[it]?.optString("group") == g } }
                item {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                        Row(Modifier.clip(RoundedCornerShape(12.dp)).background(p.card).border(1.dp, p.line, RoundedCornerShape(12.dp)).padding(3.dp)) {
                            listOf("grid" to Icons.Outlined.GridOn, "list" to Icons.AutoMirrored.Outlined.List, "big" to Icons.Outlined.GridView).forEach { (m, ic) ->
                                Box(Modifier.size(48.dp).clip(RoundedCornerShape(9.dp)).background(if (P.mode == m) p.accent.copy(alpha = .22f) else Color.Transparent)
                                    .clickable { P.setModeTo(m) }, contentAlignment = Alignment.Center) { Icon(ic, when (m) { "grid" -> "Cards view"; "list" -> "Compact list"; else -> "Large cards" }, Modifier.size(18.dp), tint = if (P.mode == m) p.accent else p.muted) }
                            }
                        }
                        var menu by remember { mutableStateOf(false) }
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text("Sort", style = G.text(13, color = p.muted)); Spacer(Modifier.width(8.dp))
                            Box {
                                Row(Modifier.clip(RoundedCornerShape(10.dp)).background(p.card).border(1.dp, p.line, RoundedCornerShape(10.dp)).clickable { menu = true }
                                    .padding(horizontal = 12.dp, vertical = 7.dp), verticalAlignment = Alignment.CenterVertically) {
                                    Text(mapOf("group" to "By category", "az" to "A to Z", "used" to "Most used")[P.sort] ?: "", style = G.text(14, FontWeight.Medium, p.text))
                                    Spacer(Modifier.width(6.dp)); Icon(Icons.Outlined.ExpandMore, null, Modifier.size(16.dp), tint = p.muted)
                                }
                                DropdownMenu(menu, { menu = false }) { listOf("group" to "By category", "az" to "A to Z", "used" to "Most used").forEach { (k, l) ->
                                    DropdownMenuItem({ Text(l) }, { P.setSortTo(k); menu = false }) } }
                            }
                        }
                        val allClosed = shownGroups.isNotEmpty() && shownGroups.all { P.collapsed[it] == true }
                        MiniButton(if (allClosed) "Expand all" else "Collapse all") { P.collapseAll(shownGroups, !allClosed) }
                    }
                }
                // pinned, then recently opened
                val pin = P.pins.filter { mineObj.has(it) && specs.containsKey(it) }
                if (pin.isNotEmpty() && q.isBlank()) item {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        GroupTitle("Pinned", pin.size)
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) { pin.forEach { k -> RecentPill(k, specs[k]!!, hue(k)) { open(k) } } }
                    }
                }
                val rec = P.recent.filter { mineObj.has(it) && specs.containsKey(it) && it !in P.pins }.take(6)
                if (rec.isNotEmpty()) item {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        GroupTitle("Recently opened", rec.size)
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) { rec.forEach { k -> RecentPill(k, specs[k]!!, hue(k)) { open(k) } } }
                    }
                }
                groups.forEach { (g, label) ->
                    val list = shown.filter { specs[it]?.optString("group") == g }
                    if (list.isNotEmpty()) {
                        val shut = P.collapsed[g] == true
                        item(key = "g-$g") { GroupTitle(label, list.size, GROUP_DESC[g], shut, onClick = { P.toggleCollapse(g) }) }
                        if (!shut) items(list, key = { "c-$it" }) { k ->
                            val s = specs[k]!!; val level = mineObj.optJSONObject(k)?.optString("level") ?: "read"
                            val v = cardFor[k]?.let { vals.value?.optJSONArray(it)?.objs() }
                            val big = P.mode == "big"; val compact = P.mode == "list"
                            GCard(Modifier.fillMaxWidth(), padding = if (compact) PaddingValues(horizontal = 14.dp, vertical = 9.dp) else PaddingValues(if (big) 20.dp else 16.dp), onClick = { open(k) }) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    AppIcon("/consoles/$k", s.optString("title"), s.optString("icon"), hue(k), size = if (big) 52 else if (compact) 36 else 42)
                                    Spacer(Modifier.width(12.dp))
                                    Column(Modifier.weight(1f)) {
                                        Text(s.optString("title"), style = G.text(15, FontWeight.SemiBold, p.text))
                                        Text(s.optString("sub"), style = G.text(13, color = p.muted), maxLines = if (compact) 1 else 3, overflow = TextOverflow.Ellipsis)
                                        P.usage[k]?.takeIf { it > 0 }?.let { Text("opened $it×", style = G.text(11, color = p.muted.copy(alpha = .8f))) }
                                    }
                                    Column(horizontalAlignment = Alignment.End) {
                                        val pinned = k in P.pins
                                        Icon(if (pinned) Icons.Filled.Star else Icons.Outlined.StarBorder, if (pinned) "Unpin ${s.optString("title")}" else "Pin ${s.optString("title")} to the top",
                                            Modifier.size(48.dp).clip(CircleShape).clickable { P.togglePin(k) }.padding(12.dp), tint = if (pinned) Color(0xFFFFB800) else p.muted)
                                        if (level != "full") GBadge(level)
                                    }
                                }
                                if (!compact) {
                                    v?.let { joinOf(it).take(4) }?.takeIf { it.isNotEmpty() }?.let { ms -> Spacer(Modifier.height(12.dp))
                                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { ms.forEach { (value, lab) ->
                                            Column(Modifier.weight(1f).clip(RoundedCornerShape(12.dp)).border(1.dp, p.line, RoundedCornerShape(12.dp)).padding(vertical = 8.dp, horizontal = 4.dp),
                                                horizontalAlignment = Alignment.CenterHorizontally) {
                                                Text(value, style = G.text(17, FontWeight.Bold, p.text), maxLines = 1)
                                                Text(lab, style = G.text(11, color = p.muted), maxLines = 1, overflow = TextOverflow.Ellipsis)
                                            } } } }
                                    s.optJSONArray("views")?.objs()?.takeIf { it.isNotEmpty() }?.let { vs -> Spacer(Modifier.height(12.dp))
                                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                            vs.forEach { x -> HubChip(x.optString("label")) { open(k, x.optString("key")) } } } }
                                }
                            }
                        }
                    }
                }
                if (shown.isEmpty()) item { GEmpty("No console matches “$q” — try a shorter word.") }
                if (mineObj.has("cctv")) item {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        GroupTitle("Cameras", 1)
                        GCard(Modifier.fillMaxWidth(), onClick = { nav.open("/cctv") }) { Row(verticalAlignment = Alignment.CenterVertically) {
                            AppIcon("/cctv", "CCTV", "camera", size = 42); Spacer(Modifier.width(12.dp))
                            Column { Text("CCTV", style = G.text(15, FontWeight.SemiBold, p.text)); Text("Live cameras and movement", style = G.text(13, color = p.muted)) } } }
                    }
                }
                item { Spacer(Modifier.height(80.dp)) }
            }
        }
    }
}

@Composable
private fun RecentPill(k: String, s: JSONObject, hue: Color?, onClick: () -> Unit) {
    val p = G.p
    Row(Modifier.defaultMinSize(minHeight = 48.dp).clip(CircleShape).background(p.card).border(1.dp, p.line, CircleShape).clickable(onClick = onClick).padding(start = 6.dp, end = 14.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically) {
        AppIcon("/consoles/$k", s.optString("title"), s.optString("icon"), hue, size = 24); Spacer(Modifier.width(8.dp))
        Text(s.optString("title"), style = G.text(13, FontWeight.Medium, p.text))
    }
}
