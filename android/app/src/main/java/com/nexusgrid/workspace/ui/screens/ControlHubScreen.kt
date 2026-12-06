package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Dashboard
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

// Native version of the dashboard's Control centre hub (frontend/src/pages/Hubs.tsx → ControlHub). The consoles THIS person may open come from the
// web shell itself (window.GA_NAV.consoles(), already permission-filtered, read via NativeNav.js); their views and the group names come from
// /app/assets/app-catalog.json, which the web build exports from consoles/specs.ts (scripts/export-catalog.mjs) so the two never drift.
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

@Composable
fun ControlHubScreen(nav: NativeNav, initialGroup: String = "all") {
    val cat = rememberLoad { appCatalog() }
    var mine by remember { mutableStateOf<List<JSONObject>?>(null) }; var recent by remember { mutableStateOf(listOf<String>()) }
    LaunchedEffect(Unit) {
        nav.js("JSON.stringify((window.GA_NAV&&GA_NAV.consoles())||[])") { r -> mine = runCatching { JSONArray(JSONArray("[$r]").optString(0)).objs() }.getOrDefault(emptyList()) }
        nav.js("localStorage.getItem('nexus-recent-consoles')") { r -> recent = runCatching { JSONArray(JSONArray("[$r]").optString(0)).let { a -> (0 until a.length()).map { a.optString(it) } } }.getOrDefault(emptyList()) }
    }
    var q by remember { mutableStateOf("") }; var grp by remember(initialGroup) { mutableStateOf(initialGroup) }   // /control?cat=<group> from the menu
    val specs = cat.value?.optJSONArray("consoles")?.objs().orEmpty().associateBy { it.optString("key") }
    val groups = cat.value?.optJSONArray("groups")?.let { a -> (0 until a.length()).mapNotNull { a.optJSONArray(it)?.let { p -> p.optString(0) to p.optString(1) } } }.orEmpty()
    val list = mine.orEmpty().filter { c -> val s = specs[c.optString("key")]
        (grp == "all" || q.isNotBlank() || c.optString("group") == grp) && (q.isBlank() || (c.optString("title") + " " + c.optString("sub") + " " + (s?.optJSONArray("views")?.toString() ?: "")).contains(q.trim(), true)) }
    GPage("Control centre", "${mine?.size ?: 0} control centres you can open · each asks for your password once every 30 minutes", Icons.Rounded.Dashboard,
        Color(0xFF64D2FF) to Color(0xFF5E5CE6), onBack = nav::back) {
        when {
            mine == null || cat.value == null -> GSkeleton(4)
            mine!!.isEmpty() -> Column(Modifier.padding(14.dp)) { GCard(Modifier.fillMaxWidth()) { GFaint("No control centres are part of your access.") } }
            else -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                item { GSearch(q, { q = it }, "Find a console or view…", Modifier.fillMaxWidth()) }
                item { Row(Modifier.horizontalScroll(rememberScrollState())) {
                    GSegmented(listOf("all" to "All") + groups.filter { g -> mine!!.any { it.optString("group") == g.first } }, grp) { grp = it } } }
                val rec = recent.mapNotNull { k -> mine!!.firstOrNull { it.optString("key") == k } }.take(6)
                if (rec.isNotEmpty() && q.isBlank()) item { GSection("Recently opened") { MultiChips(rec.map { it.optString("key") to it.optString("title") }, emptyList()) { nav.open("/consoles/$it") } } }
                groups.forEach { (g, label) ->
                    val l = list.filter { it.optString("group") == g }
                    if (l.isNotEmpty()) item(key = g) {
                        GSection(label, l.size) {
                            l.forEach { c ->
                                val cc = c.optJSONArray("color"); val s = specs[c.optString("key")]
                                GCard(Modifier.fillMaxWidth().padding(vertical = 4.dp), onClick = { nav.open("/consoles/" + c.optString("key")) }) {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Tile(c.optString("title"), col(cc?.optString(1), G.p.accent), col(cc?.optString(0), G.p.accent2)); Spacer(Modifier.width(12.dp))
                                        Column(Modifier.weight(1f)) { Text(c.optString("title"), style = G.text(15, FontWeight.SemiBold, G.p.text)); GFaint(c.optString("sub")) }
                                    }
                                    s?.optJSONArray("views")?.objs()?.takeIf { it.isNotEmpty() }?.let { vs -> Spacer(Modifier.height(6.dp))
                                        MultiChips(vs.map { it.optString("key") to it.optString("label") }, emptyList()) { v -> nav.open("/consoles/${c.optString("key")}?v=$v") } }
                                }
                            }
                        }
                    }
                }
                if (list.isEmpty()) item { GCard(Modifier.fillMaxWidth()) { GFaint("No console matches “$q” — try a shorter word.") } }
                item { GFaint("Consoles open as their web page — each asks for your password once every 30 minutes.") }
                item { Spacer(Modifier.height(80.dp)) }
            }
        }
    }
}
