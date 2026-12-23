package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.MenuBook
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.fromHtml
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Auth
import com.nexusgrid.workspace.data.Me
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import org.json.JSONArray
import org.json.JSONObject

// Native version of the dashboard's How-to guides (frontend/src/pages/Guides.tsx). The guides are the web app's own static file
// (frontend/src/guides.json), copied into the APK at build time (Gradle task syncGuides). Steps done are shared with the web page
// (localStorage "nexus-guides-done") through NativeNav.js. Opens ?g=<title>, ?cat=, ?q= like the web page.
private fun allowed(me: Me, w: String): Boolean = w == "all" || (w == "site" && me.division.isNotBlank()) ||
    (w == "staff" && (me.role in setOf("admin", "siteadmin", "viewer", "it") || me.superadmin)) || (w == "admin" && (me.role == "admin" || me.superadmin)) ||
    (w.startsWith("c:") && w.drop(2) in me.consoles) || (w == "cctv" && me.can("feature:cctv")) || (w == "tm" && me.can("tab:taskmgr")) ||
    (w == "perm" && (me.manager || me.can("feature:permissions")))
private fun col(s: String, d: Color) = runCatching { Color(android.graphics.Color.parseColor(s)) }.getOrDefault(d)
private fun param(path: String, k: String) = Regex("[?&]$k=([^&]*)").find(path)?.groupValues?.get(1)?.let { java.net.URLDecoder.decode(it, "UTF-8") }

@Composable
fun GuidesScreen(path: String, nav: NativeNav) {
    val ctx = LocalContext.current
    val me = (Net.auth.collectAsState().value as? Auth.SignedIn)?.me
    val all = remember { runCatching { JSONArray(ctx.assets.open("guides.json").bufferedReader().readText()).objs() }.getOrDefault(emptyList()) }
    val mine = remember(me) { if (me == null) emptyList() else all.filter { allowed(me, it.optString("who")) } }
    var q by remember { mutableStateOf(param(path, "q") ?: "") }
    var cat by remember { mutableStateOf(param(path, "cat") ?: "All") }
    var open by remember { mutableStateOf(param(path, "g")) }
    var done by remember { mutableStateOf(JSONObject()) }
    LaunchedEffect(Unit) { nav.js("localStorage.getItem('nexus-guides-done')") { r -> done = runCatching { JSONObject(JSONArray("[$r]").optString(0)) }.getOrDefault(JSONObject()) } }
    fun tick(title: String, i: Int) {
        val cur = done.optJSONArray(title)?.let { a -> (0 until a.length()).map { a.optInt(it) } }.orEmpty().toMutableSet()
        if (!cur.add(i)) cur.remove(i)
        done = JSONObject(done.toString()).put(title, JSONArray(cur.sorted()))
        nav.js("try{localStorage.setItem('nexus-guides-done'," + JSONObject.quote(done.toString()) + ")}catch(e){}")
    }
    val cats = listOf("All" to mine.size) + mine.groupingBy { it.optString("cat") }.eachCount().toList()
    val list = mine.filter { g -> (cat == "All" || g.optString("cat") == cat) &&
        (q.isBlank() || (g.optString("title") + " " + g.optString("summary") + " " + g.optJSONArray("steps").toString() + " " + g.optString("tip")).contains(q.trim(), true)) }
    val linkStyle = TextLinkStyles(SpanStyle(color = G.p.accent, textDecoration = TextDecoration.Underline))
    val html = { h: String -> AnnotatedString.fromHtml(h, linkStyle) { la -> (la as? LinkAnnotation.Url)?.url?.let { u -> if (u.startsWith("/")) nav.open(u) else openLink(ctx, nav, u) } } }
    GPage("How to", "Step-by-step guides for what your account can use · ${mine.size} guides", Icons.AutoMirrored.Outlined.MenuBook, Color(0xFFFFE066) to Color(0xFFFF6AD5), onBack = nav::back) {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            item { GSearch(q, { q = it }, "Search the guides — e.g. password, VPN, ERP…", Modifier.fillMaxWidth()) }
            item {
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    cats.forEach { (c, n) ->
                        val on = c == cat
                        Box(
                            Modifier.defaultMinSize(minHeight = 48.dp).clip(RoundedCornerShape(50)).background(if (on) G.p.accent else G.p.card).clickable { cat = c }.padding(horizontal = 12.dp, vertical = 7.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text("$c  $n", style = G.text(13, FontWeight.Medium, if (on) Color.White else G.p.text))
                        }
                    }
                }
            }
            if (list.isEmpty()) item { GEmpty("No guide matches. Ask IT with a ticket.") }
            items(list, key = { it.optString("title") }) { g ->
                val title = g.optString("title"); val isOpen = open == title || list.size == 1
                val steps = g.optJSONArray("steps")?.let { a -> (0 until a.length()).map { a.optString(it) } }.orEmpty()
                val d = done.optJSONArray(title)?.let { a -> (0 until a.length()).map { a.optInt(it) } }.orEmpty().toSet()
                val cs = g.optJSONArray("colors")
                GCard(Modifier.fillMaxWidth(), onClick = { open = if (isOpen) null else title }) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(40.dp).clip(RoundedCornerShape(12.dp)).background(Brush.linearGradient(listOf(col(cs?.optString(0) ?: "", G.p.accent), col(cs?.optString(1) ?: "", G.p.accent2)))),
                            contentAlignment = Alignment.Center) { Text(g.optString("icon"), style = G.text(20)) }
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Text(title, style = G.text(15, FontWeight.SemiBold, G.p.text))
                            Text(g.optString("summary"), style = G.text(12, color = G.p.muted))
                        }
                        if (d.isNotEmpty()) GBadge("${d.size}/${steps.size}", if (d.size == steps.size) Tone.Ok else Tone.Info)
                    }
                    if (isOpen) {
                        Spacer(Modifier.height(12.dp))
                        steps.forEachIndexed { i, s ->
                            Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.Top) {
                                val on = i in d
                                Box(Modifier.size(48.dp).clip(CircleShape).clickable { tick(title, i) }, contentAlignment = Alignment.Center) {
                                    Box(Modifier.size(26.dp).clip(CircleShape).background(if (on) toneColor(Tone.Ok) else G.p.accent.copy(alpha = .15f)),
                                        contentAlignment = Alignment.Center) { Text(if (on) "✓" else "${i + 1}", style = G.text(12, FontWeight.Bold, if (on) Color.White else G.p.text)) }
                                }
                                Spacer(Modifier.width(4.dp))
                                Text(html(s), style = G.text(14, color = if (on) G.p.muted else G.p.text), modifier = Modifier.weight(1f).padding(top = 12.dp))
                            }
                        }
                        g.optString("tip").takeIf { it.isNotBlank() }?.let { tip ->
                            Spacer(Modifier.height(8.dp))
                            Text(html("💡 $tip"), style = G.text(13, color = G.p.text), modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(Color(0x33FFD60A)).padding(10.dp))
                        }
                        Spacer(Modifier.height(10.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            GBadge(g.optString("cat"))
                            Spacer(Modifier.weight(1f))
                            GButton("Still stuck? Ask IT", small = true) { nav.open("/tickets?new=ticket") }
                        }
                    }
                }
            }
            item { Spacer(Modifier.height(80.dp)) }
        }
    }
}
