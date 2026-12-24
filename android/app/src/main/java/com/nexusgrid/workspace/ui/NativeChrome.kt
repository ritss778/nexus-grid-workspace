package com.nexusgrid.workspace.ui

import android.net.Uri
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.automirrored.outlined.List
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.automirrored.outlined.HelpOutline
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Auth
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.kit.*
import com.nexusgrid.workspace.ui.screens.conIcon
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject
import kotlinx.coroutines.launch
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.TextButton
import androidx.compose.material.icons.automirrored.outlined.Logout

/*
 * The dashboard's shell around every native screen (web components/StudioShell.tsx on a phone): top bar (menu, NEXUS-GRID, New, bell, Ask AI, me),
 * bottom bar (Home · Today · Search · Inbox · Menu), the side menu (the web sidebar's own sections, badges and permissions — window.GA_NAV.sections()),
 * search (window.GA_NAV.search() + every menu page) and the New menu. Everything opens through NativeNav, so native pages stay native.
 */
private fun norm(p: String) = p.substringBefore('?').trimEnd('/').ifEmpty { "/" }

/** The web menu, kept for the life of the app: every native screen opens with it (and its family tabs) already in place, so nothing
 *  shifts under a page after it has started drawing (an embedded web page moved mid-draw can be left unpainted). Refreshed in the background. */
private object NavCache {
    var sections by mutableStateOf<List<JSONObject>>(emptyList())
    fun clear() { sections = emptyList() }
}
internal fun clearNavCache() { NavCache.clear() }

@Composable
internal fun NativeChrome(path: String, nav: NativeNav, content: @Composable () -> Unit) {
    val p = G.p
    val me = (Net.auth.collectAsState().value as? Auth.SignedIn)?.me
    var menu by remember { mutableStateOf(false) }; var search by remember { mutableStateOf(false) }; var look by remember { mutableStateOf(false) }
    LaunchedEffect(ChromeState.searchAsk) { if (ChromeState.searchAsk > 0) search = true }
    var sections by NavCache::sections; var entries by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
    var bell by remember { mutableStateOf(JSONObject()) }
    fun parse(r: String?) = runCatching { JSONArray(JSONArray("[$r]").optString(0)).objs() }.getOrDefault(emptyList())
    LaunchedEffect(Unit) {
        while (true) {
            nav.js("JSON.stringify(window.GA_BELL||{})") { r -> bell = runCatching { JSONObject(JSONArray("[$r]").optString(0)) }.getOrDefault(JSONObject()) }
            if (sections.isEmpty()) nav.js("JSON.stringify(window.GA_NAV&&GA_NAV.sections?GA_NAV.sections():[])") { r -> sections = parse(r) }
            delay(10_000)
        }
    }
    LaunchedEffect(menu, search) { if (menu || search) {
        nav.js("JSON.stringify(window.GA_NAV&&GA_NAV.sections?GA_NAV.sections():[])") { r -> parse(r).takeIf { it.isNotEmpty() }?.let { sections = it } }
        nav.js("JSON.stringify(window.GA_NAV&&GA_NAV.search?GA_NAV.search():[])") { r -> entries = parse(r) } } }
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val go: (String) -> Unit = { to -> menu = false; search = false
        when {
            to.startsWith("ext:") || to.startsWith("http") -> runCatching { ctx.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, Uri.parse(to.removePrefix("ext:")))
                .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)) }.onFailure { GToast.show("No app on this phone can open that link") }
            to == path -> Unit
            else -> nav.open(to)
        } }
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            TopBar(pageTitle(sections, norm(path)), bell, onMenu = { menu = true }, onSearch = { search = true }, onLook = { look = true }, nav = nav, go = go)
            // the page family's tabs (web components/FamilyTabs.tsx) — except on the console hub, whose own group chips already do this
            famOf(sections, path)?.let { (f, cur) -> if (!(f.optString("id") == "f-consoles" && norm(path) == "/control")) FamilyBar(f, cur, go) }
            Box(Modifier.weight(1f)) { content() }
            BottomBar(norm(path), onSearch = { search = true }, onMenu = { menu = true }, go = go)
        }
        // ---- side menu (the web sidebar)
        AnimatedVisibility(menu, enter = fadeIn(), exit = fadeOut()) { Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = .45f)).pointerInput(Unit) { detectTapGestures { menu = false } }) }
        AnimatedVisibility(menu, enter = slideInHorizontally { -it }, exit = slideOutHorizontally { -it }) {
            SideMenu(sections, norm(path), onClose = { menu = false }, go = go, onWeb = { menu = false; nav.web(path.substringBefore('?')) },
                foot = { MeFoot(me?.name ?: "", me?.username ?: "", if (me?.superadmin == true) "Superadmin" else me?.role?.replaceFirstChar { it.uppercase() } ?: "", nav, onLook = { menu = false; look = true }, go = go) })
        }
        // ---- search
        AnimatedVisibility(search, enter = slideInVertically { -it / 3 } + fadeIn(), exit = slideOutVertically { -it / 3 } + fadeOut()) {
            SearchSheet(sections, entries, onClose = { search = false }, go = go)
        }
        if (look) AppearanceSheet(nav) { look = false }
        androidx.activity.compose.BackHandler(enabled = menu || search) { menu = false; search = false }
    }
}

@Composable
private fun BarIcon(icon: ImageVector, label: String, badge: String = "", tone: Color? = null, onClick: () -> Unit) {
    val p = G.p
    Box(Modifier.defaultMinSize(minWidth = 48.dp, minHeight = 48.dp).clip(CircleShape).clickable(onClick = onClick), Alignment.Center) {
        Icon(icon, label, tint = p.text, modifier = Modifier.size(20.dp))
        if (badge.isNotBlank()) Text(badge, style = G.num(10, FontWeight.Bold, Color.White), modifier = Modifier.align(Alignment.TopEnd).padding(top = 6.dp, end = 4.dp)
            .clip(CircleShape).background(tone ?: p.crit).padding(horizontal = 5.dp, vertical = 1.dp))
    }
}

/** Page name for the header (web: the breadcrumb's last part), from the web menu. */
private fun pageTitle(sections: List<JSONObject>, cur: String): String {
    if (cur == "/") return "Home"
    sections.forEach { s -> s.optJSONArray("items")?.objs().orEmpty().forEach { i ->
        if (norm(i.optString("to")) == cur) return i.optString("label")
        i.optJSONArray("kids")?.objs().orEmpty().firstOrNull { norm(it.optString("to")) == cur }?.let { return it.optString("label") }
    } }
    return cur.trim('/').substringAfterLast('/').replace('-', ' ').replaceFirstChar { it.uppercase() }
}

/** The web's mobile header (next/NextChrome .nx-top): menu, NEXUS-GRID mark, page name; search, all apps, bell, light/dark, appearance. */
@Composable
private fun TopBar(title: String, bell: JSONObject, onMenu: () -> Unit, onSearch: () -> Unit, onLook: () -> Unit, nav: NativeNav, go: (String) -> Unit) {
    val p = G.p
    Column(Modifier.fillMaxWidth().background(p.bg.copy(alpha = if (p.hasWall) .72f else .96f))) {
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val full = maxWidth; val narrow = full < 460.dp
            Row(Modifier.fillMaxWidth().padding(horizontal = 2.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                BarIcon(Icons.Outlined.ViewSidebar, "Open menu", onClick = onMenu)
                Box(Modifier.size(44.dp).clip(RoundedCornerShape(10.dp)).clickable { go("/") }, Alignment.Center) { NexusMark(p, 28.dp) }
                Spacer(Modifier.width(4.dp))
                Text(title, style = G.text(16, FontWeight.SemiBold, p.text), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                Row(
                    Modifier.then(if (narrow) Modifier.widthIn(max = full * 0.52f).horizontalScroll(rememberScrollState()) else Modifier),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(Modifier.defaultMinSize(minWidth = 48.dp, minHeight = 48.dp).clip(CircleShape).clickable(onClick = onSearch), Alignment.Center) {
                        Box(Modifier.size(38.dp).clip(CircleShape).border(1.dp, p.line, CircleShape), Alignment.Center) {
                            Icon(Icons.Outlined.Search, "Search", tint = p.text, modifier = Modifier.size(19.dp))
                        }
                    }
                    val n = bell.optInt("n"); BarIcon(Icons.Outlined.Notifications, "Notifications", if (n > 0) (if (n > 99) "99+" else "$n") else "",
                        if (bell.optInt("crit") > 0) p.crit else if (bell.optInt("warn") > 0) p.warn else p.info) { go(if (bell.optInt("crit") + bell.optInt("warn") > 0) "/alerts" else "/inbox") }
                    if (!com.nexusgrid.workspace.BuildConfig.PLAIN) BarIcon(Icons.Outlined.Settings, "Quick settings") { ChromeState.controlAsk++ }
                    BarIcon(Icons.Outlined.GridView, "All apps") { go("/control") }
                    BarIcon(if (p.dark) Icons.Outlined.LightMode else Icons.Outlined.DarkMode, if (p.dark) "Light mode" else "Dark mode") {
                        nav.js("(function(){var b=document.querySelector('[aria-label=\"Toggle Light/Dark Mode\"]');if(b){b.click();return 1}return 0})()") }
                    if (!narrow || !com.nexusgrid.workspace.BuildConfig.PLAIN) BarIcon(Icons.Outlined.Tune, "Appearance", onClick = onLook)      // a phone has room for four; it is also in the menu, under your name
                }
            }
        }
        Box(Modifier.fillMaxWidth().height(0.5.dp).background(p.line))
    }
}

/** The web's mobile tab bar (.nx-tabbar): outline icons, the current one in the accent colour. */
@Composable
private fun BottomBar(cur: String, onSearch: () -> Unit, onMenu: () -> Unit, go: (String) -> Unit) {
    val p = G.p; val short = androidx.compose.ui.platform.LocalConfiguration.current.screenHeightDp < 480      // held sideways: icons only
    Column(Modifier.fillMaxWidth().background(p.card.copy(alpha = if (p.hasWall) .9f else 1f))) {
        Box(Modifier.fillMaxWidth().height(0.5.dp).background(p.line))
        Row(Modifier.fillMaxWidth().navigationBarsPadding().padding(vertical = if (short) 0.dp else 2.dp)) {
            listOf(Triple("Home", Icons.Outlined.Home, "/"), Triple("Today", Icons.Outlined.WbSunny, "/today"), Triple("Search", Icons.Outlined.Search, "search"),
                Triple("Inbox", Icons.Outlined.Inbox, "/inbox"), Triple("Menu", Icons.AutoMirrored.Outlined.List, "menu")).forEach { (l, ic, to) ->
                val on = to == cur
                Column(Modifier.weight(1f).defaultMinSize(minHeight = if (short) 44.dp else 56.dp).clickable { when (to) { "search" -> onSearch(); "menu" -> onMenu(); else -> go(to) } }
                    .padding(vertical = if (short) 2.dp else 6.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                    Icon(ic, l, tint = if (on) p.ink else p.muted, modifier = Modifier.size(22.dp))
                    if (!short) Spacer(Modifier.height(3.dp))
                    if (!short) Text(l, style = G.text(11, if (on) FontWeight.SemiBold else FontWeight.Medium, if (on) p.ink else p.muted))
                }
            }
        }
    }
}

/** Foot of the side menu (web .nx-foot): who is signed in, and their menu. */
@Composable
private fun MeFoot(name: String, username: String, role: String, nav: NativeNav, onLook: () -> Unit, go: (String) -> Unit) {
    val p = G.p
    val scope = rememberCoroutineScope()
    var open by remember { mutableStateOf(false) }; var askOut by remember { mutableStateOf(false) }; var showAbout by remember { mutableStateOf(false) }
    val appCtx = androidx.compose.ui.platform.LocalContext.current.applicationContext
    Box(Modifier.fillMaxWidth().padding(8.dp)) {
        Row(Modifier.fillMaxWidth().defaultMinSize(minHeight = 48.dp).clip(RoundedCornerShape(10.dp)).clickable { open = true }.padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
            GAvatar(name.ifBlank { "?" }, username, null, 34.dp); Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) { Text(name.substringBefore(' ').ifBlank { name }, style = G.text(14, FontWeight.SemiBold, p.text), maxLines = 1, overflow = TextOverflow.Ellipsis); Text(role, style = G.text(12, color = p.muted), maxLines = 1, overflow = TextOverflow.Ellipsis) }
            Icon(Icons.Outlined.MoreHoriz, "Account menu", tint = p.muted)
        }
        DropdownMenu(open, { open = false }) {
            DropdownMenuItem(text = { Text("My profile") }, leadingIcon = { Icon(Icons.Outlined.Person, null) }, onClick = { open = false; if (username.isNotBlank()) go("/people/${Uri.encode(username)}") })
            DropdownMenuItem(text = { Text("My equipment") }, leadingIcon = { Icon(Icons.Outlined.Laptop, null) }, onClick = { open = false; go("/my-assets") })
            if (NavCache.sections.any { sec -> sec.optJSONArray("items")?.toString()?.contains("\"/billing\"") == true })
                DropdownMenuItem(text = { Text("My phone bill") }, leadingIcon = { Icon(Icons.Outlined.Phone, null) }, onClick = { open = false; go("/billing") })
            DropdownMenuItem(text = { Text("Phone alerts") }, leadingIcon = { Icon(Icons.AutoMirrored.Outlined.Send, null) }, onClick = { open = false; go("/push") })
            DropdownMenuItem(text = { Text("Appearance") }, leadingIcon = { Icon(Icons.Outlined.Tune, null) }, onClick = { open = false; onLook() })
            if (!com.nexusgrid.workspace.BuildConfig.PLAIN) DropdownMenuItem(text = { Text("Quick settings") }, leadingIcon = { Icon(Icons.Outlined.Settings, null) }, onClick = { open = false; ChromeState.controlAsk++ })
            DropdownMenuItem(text = { Text("Ask NEXUS-GRID AI") }, leadingIcon = { Icon(Icons.Outlined.AutoAwesome, null) }, onClick = { open = false; go("/ask") })
            DropdownMenuItem(text = { Text("How-to guides") }, leadingIcon = { Icon(Icons.AutoMirrored.Outlined.HelpOutline, null) }, onClick = { open = false; go("/guides") })
            DropdownMenuItem(text = { Text("About and licences") }, leadingIcon = { Icon(Icons.Outlined.Info, null) }, onClick = { open = false; showAbout = true })
            HorizontalDivider(color = p.line)
            DropdownMenuItem(text = { Text("Sign out", color = p.crit) }, leadingIcon = { Icon(Icons.AutoMirrored.Outlined.Logout, null, tint = p.crit) }, onClick = { open = false; askOut = true })
        }
        if (showAbout) AboutLicencesDialog { showAbout = false }
        if (askOut) {
            AlertDialog(onDismissRequest = { askOut = false }, title = { Text("Sign out of KILO-Workspace?") },
                text = { Text("You will need to sign in again on this phone." + if (com.nexusgrid.workspace.BuildConfig.PLAIN) "" else " Company apps and settings stay on the device.") },
                confirmButton = { TextButton({ askOut = false; com.nexusgrid.workspace.notify.NotifyService.forget(appCtx); scope.launch { runCatching { com.nexusgrid.workspace.data.Net.post("/app/api/auth/logout") }; com.nexusgrid.workspace.data.Net.signOutLocal() } }) { Text("Sign out", color = p.crit) } },
                dismissButton = { TextButton({ askOut = false }) { Text("Cancel") } })
        }
    }
}

@Composable
private fun SideMenu(sections: List<JSONObject>, cur: String, onClose: () -> Unit, go: (String) -> Unit, onWeb: () -> Unit, foot: @Composable () -> Unit = {}) {
    val p = G.p
    var q by remember { mutableStateOf("") }
    val collapsed = remember { mutableStateMapOf<String, Boolean>() }; val expanded = remember { mutableStateMapOf<String, Boolean>() }
    Column(Modifier.fillMaxHeight().fillMaxWidth(0.84f).widthIn(max = 320.dp).background(p.card).safeDrawingPadding().pointerInput(Unit) { detectTapGestures { } }) {
        Row(Modifier.fillMaxWidth().padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
            NexusMark(p, 34.dp)
            Spacer(Modifier.width(10.dp)); Text("KILO-Workspace", maxLines = 1, style = G.text(17, FontWeight.Bold, p.text), modifier = Modifier.weight(1f))
            BarIcon(Icons.Outlined.Close, "Close", onClick = onClose)
        }
        Box(Modifier.padding(horizontal = 12.dp)) { GSearch(q, { q = it }, "Filter menu…", Modifier.fillMaxWidth()) }
        LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(8.dp)) {
            if (sections.isEmpty()) item { Box(Modifier.padding(12.dp)) { GFaint("Loading the menu…") } }
            sections.forEach { s ->
                fun kidsOf(it: JSONObject) = it.optJSONArray("kids")?.objs().orEmpty()
                val items = s.optJSONArray("items")?.objs().orEmpty().filter { q.isBlank() || "${it.optString("label")} ${it.optString("tip")} ${kidsOf(it).joinToString(" ") { k -> k.optString("label") }}".contains(q.trim(), true) }
                if (items.isEmpty()) return@forEach
                val title = s.optString("title"); val shut = q.isBlank() && collapsed[title] == true
                if (title.isNotBlank()) item(key = "h$title") { Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).clickable { collapsed[title] = !shut }.padding(horizontal = 10.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically) { Text(title, style = G.text(12, FontWeight.SemiBold, p.muted), modifier = Modifier.weight(1f))
                        Icon(if (shut) Icons.Outlined.ExpandMore else Icons.Outlined.ExpandLess, null, tint = p.muted, modifier = Modifier.size(18.dp)) } }
                if (!shut) items(items, key = { s.optString("id") + it.optString("to") + it.optString("label") }) { it ->
                    val kids = kidsOf(it)
                    if (kids.isNotEmpty()) {
                        // a family: one row; its pages unfold under it (open by itself when you are on one of them, or when the filter finds one)
                        val fid = it.optString("id"); val here = famOf(sections, cur); val inside = here?.first?.optString("id") == fid
                        val open = q.isNotBlank() || (expanded[fid] ?: inside)
                        Column {
                            MenuRow(it.optString("icon"), it.optString("label"), inside, false, it.opt("badge"), it.optString("tone"),
                                trailing = if (open) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore) { expanded[fid] = !open }
                            if (open) kids.filter { k -> q.isBlank() || "${k.optString("label")} ${k.optString("tip")} ${it.optString("label")}".contains(q.trim(), true) }.forEach { k ->
                                val kto = k.optString("to"); val kon = inside && here?.second == kto
                                MenuRow("", k.optString("label"), kon, k.optBoolean("ext"), k.opt("badge"), "", indent = true) { go(if (k.optBoolean("ext")) "ext:$kto" else kto) } }
                        }
                    } else {
                        val to = if (it.optBoolean("ext")) "ext:${it.optString("to")}" else it.optString("to")
                        MenuRow(it.optString("icon"), it.optString("label"), norm(it.optString("to")) == cur, it.optBoolean("ext"), it.opt("badge"), it.optString("tone")) { go(to) }
                    }
                }
            }
            item { Spacer(Modifier.height(8.dp)); Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable(onClick = onWeb).padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.Language, null, tint = p.muted); Spacer(Modifier.width(12.dp)); Text("Open this page in the full dashboard", style = G.text(13, color = p.muted)) } }
        }
        Box(Modifier.fillMaxWidth().height(0.5.dp).background(p.line)); foot()
    }
}

@Composable
private fun SearchSheet(sections: List<JSONObject>, entries: List<JSONObject>, onClose: () -> Unit, go: (String) -> Unit) {
    val p = G.p
    var q by remember { mutableStateOf("") }
    val all = remember(sections, entries) {
        (sections.flatMap { s -> s.optJSONArray("items")?.objs().orEmpty().flatMap { f -> f.optJSONArray("kids")?.objs()?.takeIf { k -> k.isNotEmpty() } ?: listOf(f) }.map { Triple(it.optString("label"), s.optString("title"), if (it.optBoolean("ext")) "ext:${it.optString("to")}" else it.optString("to")) to it.optString("icon") } } +
            entries.map { Triple(it.optString("label"), it.optString("hint"), it.optString("to")) to it.optString("icon") }).distinctBy { it.first.third + it.first.first } }
    Column(Modifier.fillMaxSize().background(p.bg).safeDrawingPadding().imePadding().pointerInput(Unit) { detectTapGestures { } }.padding(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            GSearch(q, { q = it }, "Search pages, people, consoles — or ask NEXUS-GRID AI", Modifier.weight(1f)); BarIcon(Icons.Outlined.Close, "Close", onClick = onClose) }
        Spacer(Modifier.height(8.dp))
        val t = q.trim()
        LazyColumn(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            if (t.isNotBlank()) {
                item { GRow("Ask NEXUS-GRID AI: “$t”", "Get an answer, a how-to or a draft", onClick = { go("/ask?q=" + Uri.encode(t.removePrefix("?"))) }, leading = { Icon(Icons.Outlined.AutoAwesome, null, tint = p.ink) }) }
                item { GRow("Look “$t” up in the people directory", "Company directory", onClick = { go("/people") }, leading = { Icon(Icons.Outlined.Group, null, tint = p.ink) }) }
            }
            val hits = all.filter { t.isBlank() || "${it.first.first} ${it.first.second}".contains(t, true) }.take(if (t.isBlank()) 30 else 60)
            items(hits, key = { it.first.third + it.first.first }) { (e, ic) -> GRow(e.first, e.second, onClick = { go(e.third) }, leading = { Icon(conIcon(ic), null, tint = p.muted) }) }
            if (all.isEmpty()) item { GFaint("Loading…") }
        }
    }
}


/** The page family the open page belongs to (same rules as the web's core/navigation.ts familyFor) and which of its pages is open. */
internal fun famOf(sections: List<JSONObject>, path: String): Pair<JSONObject, String>? {
    val bare = norm(path); val cat = Uri.parse("http://x" + (if (path.startsWith("/")) path else "/$path")).getQueryParameter("cat")
    for (s in sections) for (f in s.optJSONArray("items")?.objs().orEmpty()) {
        val kids = f.optJSONArray("kids")?.objs().orEmpty(); if (kids.isEmpty()) continue
        val exact = kids.firstOrNull { k -> val to = k.optString("to")
            norm(to) == bare && (if (to.contains("cat=")) to.substringAfter("cat=").substringBefore('&') == cat else (cat == null || bare != "/control")) }
        if (exact != null) return f to exact.optString("to")
        val prefixes = f.optJSONArray("match")?.let { a -> (0 until a.length()).map { a.optString(it) } }.orEmpty()
        if (kids.any { norm(it.optString("to")) == bare } || prefixes.any { bare.startsWith(it) || "$bare/".startsWith(it) })
            return f to (kids.firstOrNull { norm(it.optString("to")) == bare }?.optString("to") ?: "")
    }
    return null
}

/** The family's pages as a row of tabs under the top bar (the web shows the same tabs at the top of the page). */
@Composable
private fun FamilyBar(f: JSONObject, cur: String, go: (String) -> Unit) {
    val p = G.p
    val kids = f.optJSONArray("kids")?.objs().orEmpty(); if (kids.size < 2) return
    // new design: the web's FamilyTabs sit straight on the page (no strip behind them), 15 px text, a 2 px line under the open one
    Row(Modifier.fillMaxWidth().background(if (p.next) Color.Transparent else p.cardOnWall).horizontalScroll(rememberScrollState()).padding(horizontal = 10.dp, vertical = if (p.next) 2.dp else 6.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        if (p.next) { kids.forEach { k -> val to = k.optString("to"); val on = to == cur        // new design: text tabs with a line under the open one
            Column(Modifier.width(IntrinsicSize.Max).clickable { go(if (k.optBoolean("ext")) "ext:$to" else to) }.padding(horizontal = 6.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Row(Modifier.defaultMinSize(minHeight = 48.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(k.optString("label"), style = G.text(15, if (on) FontWeight.SemiBold else FontWeight.Medium, if (on) p.text else p.muted))
                    k.opt("badge")?.takeIf { b -> b != JSONObject.NULL && b.toString().isNotBlank() }?.let { b -> Spacer(Modifier.width(5.dp)); Text(b.toString(), style = G.num(11, FontWeight.Medium, p.muted)) }
                    if (k.optBoolean("ext")) { Spacer(Modifier.width(4.dp)); Icon(Icons.AutoMirrored.Outlined.OpenInNew, null, tint = p.muted, modifier = Modifier.size(12.dp)) } }
                Box(Modifier.height(2.dp).fillMaxWidth().background(if (on) p.text else Color.Transparent))
            } }
            return@Row }
        kids.forEach { k -> val to = k.optString("to"); val on = to == cur
            Row(Modifier.defaultMinSize(minHeight = 48.dp).clip(RoundedCornerShape(10.dp)).background(if (on) p.accent else p.text.copy(alpha = .06f))
                .clickable { go(if (k.optBoolean("ext")) "ext:$to" else to) }.padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(k.optString("label"), style = G.text(13, FontWeight.SemiBold, if (on) p.onAccent else p.text))
                k.opt("badge")?.takeIf { b -> b != JSONObject.NULL && b.toString().isNotBlank() }?.let { b -> Spacer(Modifier.width(6.dp)); Text(b.toString(), style = G.num(11, FontWeight.Medium, if (on) p.onAccent else p.muted)) }
                if (k.optBoolean("ext")) { Spacer(Modifier.width(4.dp)); Icon(Icons.AutoMirrored.Outlined.OpenInNew, null, tint = p.muted, modifier = Modifier.size(12.dp)) }
            }
        }
    }
}

/** One row of the side menu: a page, a family (with a fold arrow) or a page inside a family (indented, no icon). */
@Composable
private fun MenuRow(icon: String, label: String, on: Boolean, ext: Boolean, badge: Any?, tone: String, indent: Boolean = false, trailing: ImageVector? = null, onClick: () -> Unit) {
    val p = G.p
    Row(Modifier.fillMaxWidth().padding(start = if (indent) 34.dp else 0.dp).defaultMinSize(minHeight = 48.dp).clip(RoundedCornerShape(12.dp))
        .background(if (on) p.accent.copy(alpha = .14f) else Color.Transparent).clickable(onClick = onClick).padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        if (!indent) { Icon(conIcon(icon), null, tint = if (on) p.ink else p.muted, modifier = Modifier.size(20.dp)); Spacer(Modifier.width(12.dp)) }
        Text(label, style = G.text(if (indent) 13 else 14, if (on) FontWeight.SemiBold else FontWeight.Normal, if (on) p.ink else if (indent) p.muted else p.text), modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (ext) Icon(Icons.AutoMirrored.Outlined.OpenInNew, null, tint = p.muted, modifier = Modifier.size(14.dp))
        badge?.takeIf { b -> b != JSONObject.NULL && b.toString().isNotBlank() }?.let { b -> GBadge(b.toString(), when (tone) { "crit" -> Tone.Crit; "warn" -> Tone.Warn; "info" -> Tone.Info; else -> Tone.Neutral }) }
        trailing?.let { Spacer(Modifier.width(4.dp)); Icon(it, null, tint = p.muted, modifier = Modifier.size(18.dp)) }
    }
}


/** Lets a native screen open the shell's search sheet (Home's Find button) — no web palette any more. */
object ChromeState { var searchAsk by mutableStateOf(0); var controlAsk by mutableStateOf(0) }
