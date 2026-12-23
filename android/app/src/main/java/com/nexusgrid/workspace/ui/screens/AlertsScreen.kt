package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.NotificationsActive
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Auth
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import org.json.JSONArray
import org.json.JSONObject

// Native version of the dashboard's Alerts Center (frontend/src/pages/Enterprise.tsx → AlertsCenter). Backend: live.py GET /app/api/live/alerts.
// Dismissals are the bell's own (localStorage "ga-notify" in the dashboard page), read and written through NativeNav.js so the
// bell count and this list always agree.
private fun sevTone(s: String) = when (s) { "critical" -> Tone.Crit; "warning" -> Tone.Warn; else -> Tone.Info }
private const val READ = "localStorage.getItem('ga-notify')"

/** The bell's state, as the web page keeps it. */
internal class BellState(val o: JSONObject) {
    private fun m(k: String) = o.optJSONObject(k) ?: JSONObject()
    fun dismissed(a: JSONObject) = m("dismiss").has(a.optString("key"))
    fun hidden(a: JSONObject): Boolean {
        val k = a.optString("key"); val now = System.currentTimeMillis()
        if (m("snooze").optLong(k, 0) > now) return true
        if (m("dismiss").has(k)) return true
        if (a.optString("rule").let { it.isNotBlank() && m("muteRule").has(it) && m("muteRule").optString(it).isNotBlank() }) return true
        if (a.optString("cat").let { it.isNotBlank() && m("muteCat").optBoolean(it) }) return true
        return false
    }
    companion object {
        fun parse(js: String?): BellState = BellState(runCatching { JSONObject(JSONArray("[$js]").optString(0)) }.getOrDefault(JSONObject()))
    }
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun AlertsScreen(nav: NativeNav) {
    val me = (Net.auth.collectAsState().value as? Auth.SignedIn)?.me
    val allowed = me?.can("feature:alerts") == true
    val data = rememberLoad(every = 20_000) { if (allowed) Net.getObj("/app/api/live/alerts") else JSONObject() }
    val ctx = LocalContext.current
    var bell by remember { mutableStateOf(BellState(JSONObject())) }
    val readBell = { nav.js(READ) { bell = BellState.parse(it) } }
    LaunchedEffect(data.value) { readBell() }
    var sev by remember { mutableStateOf("all") }
    fun dismiss(keys: List<String>) {
        val arr = JSONArray(keys).toString()
        nav.js("(()=>{let s={};try{s=JSON.parse(localStorage.getItem('ga-notify')||'{}')}catch(e){};s.dismiss=s.dismiss||{};for(const k of $arr)s.dismiss[k]=Date.now();" +
            "localStorage.setItem('ga-notify',JSON.stringify(s));dispatchEvent(new Event('ga-notify-sync'));return 1})()") { readBell() }
    }
    fun restore() = nav.js("(()=>{let s={};try{s=JSON.parse(localStorage.getItem('ga-notify')||'{}')}catch(e){};s.dismiss={};localStorage.setItem('ga-notify',JSON.stringify(s));" +
        "dispatchEvent(new Event('ga-notify-sync'));return 1})()") { readBell(); GToast.show("Dismissed alerts are back") }
    val d = data.value
    val all = d?.optJSONArray("items")?.objs().orEmpty()
    val cats = d?.optJSONObject("cats") ?: JSONObject()
    val visible = all.filter { !bell.hidden(it) }
    val rank = mapOf("critical" to 0, "warning" to 1, "info" to 2)
    val rows = visible.filter { sev == "all" || it.optString("sev") == sev }.sortedBy { rank[it.optString("sev")] ?: 9 }
    val crit = visible.count { it.optString("sev") == "critical" }; val warn = visible.count { it.optString("sev") == "warning" }
    GPage("Alerts Center", "Live operational alerts across servers, backups, security and network probes", Icons.Outlined.NotificationsActive,
        Color(0xFFDC2626) to Color(0xFFD97706), onBack = nav::back) {
        when {
            !allowed -> Column(Modifier.padding(14.dp)) { GEmpty("Alerts Center is not part of your access.") }
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(3)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    item {
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            GTile("Critical", crit.toString(), "Immediate action", Modifier.weight(1f), if (crit > 0) Tone.Crit else Tone.Ok)
                            GTile("Warnings", warn.toString(), "Attention advised", Modifier.weight(1f), if (warn > 0) Tone.Warn else Tone.Ok)
                            GTile("Info", (visible.size - crit - warn).toString(), "Status notices", Modifier.weight(1f))
                        }
                    }
                    item {
                        FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            GButton("Maintenance", small = true) { nav.open("/maintenance") }
                            GButton("Incidents", small = true) { nav.open("/incidents") }
                            GButton("Phone alerts", small = true, primary = true) { nav.open("/push") }
                        }
                    }
                    item { GSegmented(listOf("all" to "All", "critical" to "Critical", "warning" to "Warning", "info" to "Info"), sev) { sev = it } }
                    if (rows.isEmpty()) item { GCard(Modifier.fillMaxWidth()) { Text("✓ All monitored systems are healthy — no active alerts.", style = G.text(14, FontWeight.Medium, toneColor(Tone.Ok))) } }
                    items(rows, key = { it.optString("key") }) { a ->
                        val link = a.optString("link")
                        GCard(Modifier.fillMaxWidth(), onClick = if (link.isNotBlank()) ({ if (link.startsWith("/")) nav.open(link) else openLink(ctx, nav, link) }) else null) {
                            Row(verticalAlignment = Alignment.Top) {
                                Box(Modifier.padding(top = 6.dp).size(10.dp).clip(CircleShape).background(toneColor(sevTone(a.optString("sev")))))
                                Spacer(Modifier.width(10.dp))
                                Column(Modifier.weight(1f)) {
                                    Text(a.optString("title"), style = G.text(14, FontWeight.SemiBold, G.p.text))
                                    a.optString("detail").takeIf { it.isNotBlank() }?.let { Text(it, style = G.text(13, color = G.p.text)) }
                                    val since = a.optDouble("since", 0.0)
                                    GFaint(listOfNotNull(cats.optString(a.optString("cat")).ifBlank { a.optString("cat") }, a.optString("value").takeIf { it.isNotBlank() },
                                        if (since > 0) "since " + ago(java.time.Instant.ofEpochSecond(since.toLong()).toString()) else null).joinToString(" · "))
                                }
                                GBadge(a.optString("sev"), sevTone(a.optString("sev")))
                                IconButton(onClick = { dismiss(listOf(a.optString("key"))) }) { Icon(Icons.Outlined.Close, "Dismiss alert", tint = G.p.muted) }
                            }
                        }
                    }
                    val hidden = all.count { bell.dismissed(it) }
                    if (hidden > 0 || rows.size > 1) item {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (rows.size > 1) GButton("Dismiss these ${rows.size}", small = true) { dismiss(rows.map { it.optString("key") }) }
                            if (hidden > 0) GButton("Bring back $hidden dismissed", small = true) { restore() }
                        }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
}
