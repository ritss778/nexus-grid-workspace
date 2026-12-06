package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.SpaceDashboard
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Auth
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import org.json.JSONObject
import java.net.URLEncoder

// Native version of the dashboard's department tab pages (/t/<tab>, frontend/src/pages/TabPage.tsx): the person's own layout (GET /app/api/me
// → layout.tabs[key].groups[{name, cards[key]}], cards{key:{name, icon, description, href, live}}) with live numbers from /app/api/live/cards?keys=
// every minute. Cards open their dashboard page (native when there is one) or, for other sites, the browser. Old tab keys redirect like the web
// (control-center → /control, tickets → /tickets, remote-desktops → /erp).
private val REDIRECT = mapOf("control-center" to "/control", "tickets" to "/tickets", "remote-desktops" to "/erp")
internal fun openHref(ctx: android.content.Context, nav: NativeNav, href: String) {
    val h = href.trim()
    when {
        h.startsWith(Net.BASE) -> nav.open(h.removePrefix(Net.BASE).removePrefix("/app").ifBlank { "/" })
        h.startsWith("/") -> nav.open(h.removePrefix("/app").ifBlank { "/" })
        h.isNotBlank() -> openLink(ctx, nav, h)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DeptTabScreen(path: String, nav: NativeNav) {
    val ctx = LocalContext.current
    val tab = path.substringBefore('?').removePrefix("/t/").trim('/')
    LaunchedEffect(tab) { REDIRECT[tab]?.let { nav.open(it) } }
    val only = Regex("[?&]g=([^&]*)").find(path)?.groupValues?.get(1)?.let { java.net.URLDecoder.decode(it, "UTF-8") }
    val me = rememberLoad { Net.getObj("/app/api/me") }
    val t = me.value?.optJSONObject("layout")?.optJSONArray("tabs")?.objs()?.firstOrNull { it.optString("key") == tab }
    val cards = me.value?.optJSONObject("cards") ?: JSONObject()
    val groups = t?.optJSONArray("groups")?.objs().orEmpty().filter { only == null || it.optString("name") == only }
    val liveKeys = groups.flatMap { g -> g.optJSONArray("cards")?.let { a -> (0 until a.length()).map { a.optString(it) } }.orEmpty() }.filter { cards.optJSONObject(it)?.optBoolean("live") == true }
    val vals = rememberLoad(key = liveKeys.joinToString(","), every = 60_000) { if (liveKeys.isEmpty()) JSONObject() else Net.getObj("/app/api/live/cards?keys=" + URLEncoder.encode(liveKeys.joinToString(","), "UTF-8")) }
    val total = groups.sumOf { it.optJSONArray("cards")?.length() ?: 0 }
    GPage(t?.optString("label") ?: "Dashboard tab", "${groups.size} groups · $total cards · live numbers refresh every minute", Icons.Rounded.SpaceDashboard,
        Color(0xFF64D2FF) to Color(0xFF5E5CE6), onBack = nav::back) {
        when {
            me.value == null && me.error != null -> GError(me.error, me.reload)
            me.value == null -> GSkeleton(4)
            t == null -> Column(Modifier.padding(14.dp)) { GCard(Modifier.fillMaxWidth()) { GFaint("This tab isn't part of your dashboard.") } }
            else -> PullToRefreshBox(vals.loading, { me.reload(); vals.reload() }, Modifier.fillMaxSize()) {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    if (groups.isEmpty()) item { GCard(Modifier.fillMaxWidth()) { GFaint("Nothing here yet.") } }
                    groups.forEach { g -> item(key = g.optString("name")) {
                        val keys = g.optJSONArray("cards")?.let { a -> (0 until a.length()).map { a.optString(it) } }.orEmpty()
                        GSection(g.optString("name"), keys.size) {
                            keys.mapNotNull { k -> cards.optJSONObject(k)?.let { k to it } }.forEach { (k, c) ->
                                GCard(Modifier.fillMaxWidth().padding(vertical = 4.dp), onClick = { openHref(ctx, nav, c.optString("href")) }) {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Tile(c.optString("name"), G.p.accent, G.p.accent2, 36); Spacer(Modifier.width(10.dp))
                                        Column(Modifier.weight(1f)) { Text(c.optString("name"), style = G.text(14, FontWeight.SemiBold, G.p.text)); c.optString("description").takeIf { it.isNotBlank() }?.let { GFaint(it) } }
                                    }
                                    if (c.optBoolean("live")) {
                                        val m = vals.value?.optJSONArray(k)?.objs()
                                        Spacer(Modifier.height(6.dp))
                                        Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                                            (m ?: listOf(JSONObject().put("value", "…").put("label", ""))).take(4).forEach { x ->
                                                Column { Text(x.optString("value"), style = G.text(15, FontWeight.Bold, G.p.text)); GFaint(x.optString("label")) } }
                                        }
                                    }
                                }
                            }
                        }
                    } }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
}

// Native version of the dashboard's Department designs list (frontend/src/pages/admin/Admin.tsx → Layouts): every layout (default, role, division,
// department, group, user) with its tabs and Home panels, from GET /app/api/admin/layouts. Designing a layout (tabs, groups, cards, order) is a
// drag-and-drop editor on the full web page ("Edit", NativeNav.web "/manage/layouts"). Managers and layout editors.
@Composable
fun LayoutsScreen(nav: NativeNav) {
    val me = (Net.auth.collectAsState().value as? Auth.SignedIn)?.me
    val allowed = me != null && (me.can("feature:layout_edit") || me.manager)
    val data = rememberLoad { if (allowed) org.json.JSONArray(Net.get("/app/api/admin/layouts")).objs() else emptyList() }
    var open by remember { mutableStateOf<String?>(null) }; var designer by remember { mutableStateOf(false) }      // batch 56: native designer
    val kindOrder = listOf("default", "role", "division", "department", "group", "user")
    GPage("Department designs", "Which tabs and cards each part of the company sees. The most specific design wins: person → group → department → division → role → everyone.",
        Icons.Rounded.SpaceDashboard, Color(0xFFBF5AF2) to Color(0xFF5E5CE6), onBack = nav::back,
        actions = { if (allowed) GButton("Edit", small = true, primary = true, icon = Icons.Rounded.Edit) { designer = true } }) {
        when {
            !allowed -> Column(Modifier.padding(14.dp)) { GCard(Modifier.fillMaxWidth()) { GFaint("Department designs are not part of your access.") } }
            data.value == null && data.error != null -> GError(data.error, data.reload)
            data.value == null -> GSkeleton(3)
            else -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                data.value!!.sortedBy { kindOrder.indexOf(it.optString("scope_kind")).let { i -> if (i < 0) 99 else i } }.forEach { l ->
                    val id = l.optString("scope_kind") + ":" + l.optString("scope")
                    item(key = id) {
                        val tabs = l.optJSONObject("data")?.optJSONArray("tabs")?.objs().orEmpty()
                        GCard(Modifier.fillMaxWidth(), onClick = { open = if (open == id) null else id }) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Column(Modifier.weight(1f)) { Text(l.optString("name").ifBlank { l.optString("scope") }, style = G.text(15, FontWeight.SemiBold, G.p.text))
                                    GFaint("${l.optString("scope_kind")}${l.optString("scope").takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""} · ${tabs.size} tabs · updated ${agoAny(l.opt("updated_at"))} by ${l.optString("updated_by")}") }
                                GBadge(l.optString("scope_kind"), if (l.optString("scope_kind") == "default") Tone.Info else Tone.Neutral)
                            }
                            if (open == id) {
                                Spacer(Modifier.height(8.dp))
                                tabs.forEach { t -> val gs = t.optJSONArray("groups")?.objs().orEmpty()
                                    Text("${t.optString("label")} · ${gs.size} groups, ${gs.sumOf { it.optJSONArray("cards")?.length() ?: 0 }} cards", style = G.text(13, color = G.p.text)) }
                                l.optJSONObject("data")?.optJSONArray("home_panels")?.let { a -> GFaint("Home panels: " + (0 until a.length()).joinToString(", ") { a.optString(it) }) }
                            }
                        }
                    }
                }
                item { GFaint("To change a design (look, Home panels, greeting, tabs, card groups and their order), use Edit.") }
                item { Spacer(Modifier.height(80.dp)) }
            }
        }
    }
    if (designer) LayoutDesigner(me?.can("feature:layout_edit", "full") == true || me?.manager == true) { designer = false; data.reload() }
}
