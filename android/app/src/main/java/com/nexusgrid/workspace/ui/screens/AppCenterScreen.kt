package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Apps
import androidx.compose.material3.Text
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
import com.nexusgrid.workspace.ui.NativeRoutes
import com.nexusgrid.workspace.ui.kit.*
import org.json.JSONArray
import org.json.JSONObject

// Native version of the dashboard's App centre (frontend/src/pages/AppCenter.tsx): every page, control centre and web app in one searchable
// catalogue. Pages and consoles are THIS person's, straight from the web shell (window.GA_NAV.items() / consoles(), read via NativeNav.js);
// web apps come from /app/assets/app-catalog.json (exported from components/appwin.ts at web build time). Pages with a native screen are marked.
@Composable
fun AppCenterScreen(nav: NativeNav) {
    val ctx = LocalContext.current
    val me = (Net.auth.collectAsState().value as? Auth.SignedIn)?.me
    val staff = me != null && (me.superadmin || me.role in setOf("admin", "siteadmin", "viewer"))
    val cat = rememberLoad { appCatalog() }
    var navJs by remember { mutableStateOf<JSONObject?>(null) }
    LaunchedEffect(Unit) { nav.js("JSON.stringify(window.GA_NAV?{items:GA_NAV.items(),consoles:GA_NAV.consoles()}:{})") { r -> navJs = runCatching { JSONObject(JSONArray("[$r]").optString(0)) }.getOrDefault(JSONObject()) } }
    var q by remember { mutableStateOf("") }; var kind by remember { mutableStateOf("all") }
    // pages, with their section headings (sep) carried down
    val pages = remember(navJs) { var sec = "More"; navJs?.optJSONArray("items")?.objs().orEmpty().mapNotNull { x ->
        if (x.has("sep")) { sec = x.optString("sep").ifBlank { "More" }; null }
        else x.optString("id").takeIf { it.isNotBlank() && it != "/" && it != "/control" && !it.startsWith("cg:") }?.let { JSONObject(x.toString()).put("cat", sec) } } }
    val consoles = navJs?.optJSONArray("consoles")?.objs().orEmpty()
    val apps = cat.value?.optJSONArray("apps")?.objs().orEmpty().filter { staff || !it.optBoolean("admin") }
    fun hit(vararg s: String) = q.isBlank() || s.joinToString(" ").contains(q.trim(), true)
    GPage("App centre", "Every page, control centre and web app you can use", Icons.Outlined.Apps, Color(0xFF64D2FF) to Color(0xFFBF5AF2), onBack = nav::back) {
        when {
            navJs == null || cat.value == null -> GSkeleton(4)
            else -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                item { GSearch(q, { q = it }, "Search pages, consoles and apps…", Modifier.fillMaxWidth()) }
                item { GSegmented(listOf("all" to "All", "pages" to "Pages", "consoles" to "Consoles", "apps" to "Web apps"), kind) { kind = it } }
                if (kind in setOf("all", "pages")) pages.filter { hit(it.optString("label"), it.optString("tip"), it.optString("cat")) }.groupBy { it.optString("cat") }.forEach { (sec, l) ->
                    item(key = "p-$sec") { GSection(sec, l.size) { l.forEach { p ->
                        val id = p.optString("id"); val cs = p.optString("c").split(",")
                        GRow(p.optString("label"), p.optString("tip"), onClick = { if (id.startsWith("ext:")) openLink(ctx, nav, id.drop(4)) else nav.open(id) },
                            leading = { AppIcon(id, p.optString("label"), p.optString("icon").ifBlank { "app" }, hexColor(cs.getOrNull(0)), 34) },
                            trailing = { if (NativeRoutes.find(id) != null) GBadge("app", Tone.Ok) }) } } }
                }
                if (kind in setOf("all", "consoles")) consoles.filter { hit(it.optString("title"), it.optString("sub")) }.takeIf { it.isNotEmpty() }?.let { l ->
                    item(key = "consoles") { GSection("Control centres", l.size) { l.forEach { c -> val cc = c.optJSONArray("color")
                        GRow(c.optString("title"), c.optString("sub"), onClick = { nav.open("/consoles/" + c.optString("key")) },
                            leading = { AppIcon("/consoles/" + c.optString("key"), c.optString("title"), c.optString("icon").ifBlank { "app" }, hexColor(cc?.optString(0)), 34) }) } } }
                }
                if (kind in setOf("all", "apps")) apps.filter { hit(it.optString("title"), it.optString("desc"), it.optString("cat")) }.groupBy { it.optString("cat") }.forEach { (c, l) ->
                    item(key = "a-$c") { GSection("Web apps · $c", l.size) { l.forEach { a -> val cs = a.optString("color").split(",")
                        GRow(a.optString("title"), a.optString("desc"), onClick = { val u = a.optString("url"); openLink(ctx, nav, if (u.startsWith("/")) Net.BASE + u else u) },
                            leading = { AppIcon(a.optString("url"), a.optString("title"), a.optString("icon").ifBlank { "app" }, hexColor(cs.getOrNull(0)), 34) }) } } }
                }
                item { GFaint("“app” = opens as a native screen in the KILO-Workspace app. Web apps open in the browser.") }
                item { Spacer(Modifier.height(80.dp)) }
            }
        }
    }
}
