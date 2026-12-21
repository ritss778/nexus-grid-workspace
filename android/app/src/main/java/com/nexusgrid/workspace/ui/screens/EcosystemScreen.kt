package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Hub
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import org.json.JSONObject

// Native version of the dashboard's Ecosystem (frontend/src/pages/Ecosystem.tsx). Backend: ecosystem.py GET /app/api/ecosystem/overview
// → {apps[{id,name,group,what,where,up,route,signin,links}], flows[{name,text}], up, checked, down}. Tap an app to see what it is connected to;
// Open goes to its dashboard page (native when there is one) or, for "ext:" routes, the browser.
private val GROUPS = listOf("Identity", "Work", "Knowledge", "Devices", "Network", "Monitoring", "Automation")
private val COLORS = mapOf("Identity" to Color(0xFF8E8CFF), "Work" to Color(0xFF5AC8FA), "Knowledge" to Color(0xFF30D158), "Devices" to Color(0xFFFF6A88),
    "Network" to Color(0xFF64D2FF), "Monitoring" to Color(0xFFFF9F0A), "Automation" to Color(0xFFBF5AF2))

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun EcosystemScreen(nav: NativeNav) {
    val ctx = LocalContext.current
    val data = rememberLoad(every = 30_000) { Net.getObj("/app/api/ecosystem/overview") }
    var sel by remember { mutableStateOf<String?>(null) }
    val d = data.value
    val apps = d?.optJSONArray("apps")?.objs().orEmpty()
    val by = apps.associateBy { it.optString("id") }
    val links = { a: JSONObject -> a.optJSONArray("links")?.let { l -> (0 until l.length()).map { l.optString(it) } }.orEmpty() }
    val cur = sel?.let { by[it] }
    val rel = cur?.let { c -> (listOf(c.optString("id")) + links(c) + apps.filter { c.optString("id") in links(it) }.map { it.optString("id") }).toSet() } ?: emptySet()
    fun go(r: String) { if (r.startsWith("ext:")) openLink(ctx, nav, r.drop(4)) else nav.open(r) }
    GPage("Ecosystem", "${apps.size} apps working together" + (if ((d?.optInt("checked") ?: 0) > 0) " · ${d!!.optInt("up")} of ${d.optInt("checked")} monitored are up" else "") + ". Tap one to see what it is connected to.",
        Icons.Outlined.Hub, Color(0xFFBF5AF2) to Color(0xFF5E5CE6), onBack = nav::back) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(4)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    d.optJSONArray("down")?.let { a -> (0 until a.length()).map { a.optString(it) } }?.takeIf { it.isNotEmpty() }?.let { down ->
                        item { GCard(Modifier.fillMaxWidth()) { Text("Not answering right now: ${down.joinToString(", ")}.", style = G.text(14, FontWeight.Medium, toneColor(Tone.Crit))) } }
                    }
                    cur?.let { c ->
                        item {
                            GSection("${c.optString("name")} · connected to") {
                                val ids = (links(c) + apps.filter { c.optString("id") in links(it) }.map { it.optString("id") }).distinct().filter { it in by }
                                if (ids.isEmpty()) GFaint("Works on its own.")
                                MultiChips(ids.map { it to (by[it]?.optString("name") ?: it) }, emptyList()) { sel = it }
                                Spacer(Modifier.height(6.dp)); GButton("Show all", small = true) { sel = null }
                            }
                        }
                    }
                    GROUPS.forEach { g ->
                        val list = apps.filter { it.optString("group") == g }
                        if (list.isNotEmpty()) item(key = g) {
                            GSection(g, list.size) {
                                list.forEach { a ->
                                    val id = a.optString("id"); val up = if (a.isNull("up")) null else a.optBoolean("up")
                                    Box(Modifier.alpha(if (cur != null && id !in rel) .35f else 1f)) {
                                        GRow(a.optString("name"), "${a.optString("what")}\n${a.optString("where")} · sign-in: ${a.optString("signin")}", onClick = { sel = if (sel == id) null else id },
                                            leading = { Box(Modifier.size(10.dp).clip(CircleShape).background(when (up) { null -> COLORS[g] ?: G.p.muted; true -> toneColor(Tone.Ok); false -> toneColor(Tone.Crit) })) },
                                            trailing = { GButton("Open", small = true) { go(a.optString("route")) } })
                                    }
                                }
                            }
                        }
                    }
                    d.optJSONArray("flows")?.objs()?.takeIf { it.isNotEmpty() }?.let { fl ->
                        item { GSection("How the pieces work together") { fl.forEach { f -> GRow(f.optString("name"), f.optString("text")) } } }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
}
