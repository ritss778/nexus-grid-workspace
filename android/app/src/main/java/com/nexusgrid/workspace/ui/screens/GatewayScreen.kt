package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Shield
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Auth
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

// Native version of the dashboard's API gateway (frontend/src/pages/Gateway.tsx). Backend: gatewayapi.py GET /app/api/gateway/overview
// (superadmins only) → {services{key:{calls_1h,calls_24h,errors_24h,blocked_24h,avg_ms,last,rate_per_min,rules,secret,target}}, consumers, recent[]}. Refresh 10 s.
private val NAMES = mapOf("wiki" to "Wiki (BookStack)", "sso" to "Single sign-on (Authentik)", "n8n" to "Automation (n8n)", "kasm" to "Workspaces (Kasm)",
    "hc" to "Scheduled jobs (Healthchecks)", "ollama" to "AI models (Ollama)", "tasks" to "Tasks (Vikunja)")
private fun agoT(t: Long) = if (t <= 0) "never" else ago(Instant.ofEpochSecond(t).toString())

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun GatewayScreen(nav: NativeNav) {
    val sup = (Net.auth.collectAsState().value as? Auth.SignedIn)?.me?.superadmin == true
    val data = rememberLoad(every = 10_000) { if (sup) Net.getObj("/app/api/gateway/overview") else JSONObject() }
    var open by remember { mutableStateOf<String?>(null) }
    val d = data.value
    GPage("API gateway", "The apps' API keys live only here. Every call is checked against an allow-list, rate-limited and recorded.", Icons.Rounded.Shield,
        Color(0xFF30D158) to Color(0xFF0A84FF), onBack = nav::back) {
        when {
            !sup -> Column(Modifier.padding(14.dp)) { GCard(Modifier.fillMaxWidth()) { GFaint("API gateway is not part of your access.") } }
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(3)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                val sv = d.optJSONObject("services") ?: JSONObject()
                val svcs = sv.keys().asSequence().map { it to sv.getJSONObject(it) }.toList()
                val tot = svcs.sumOf { it.second.optInt("calls_24h") }; val blocked = svcs.sumOf { it.second.optInt("blocked_24h") }; val errs = svcs.sumOf { it.second.optInt("errors_24h") }
                val max = (svcs.maxOfOrNull { it.second.optInt("calls_24h") } ?: 0).coerceAtLeast(1)
                val recent = d.optJSONArray("recent")?.objs().orEmpty()
                val tf = DateTimeFormatter.ofPattern("HH:mm:ss")
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    item {
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            GTile("Guarded", svcs.size.toString(), modifier = Modifier.weight(1f)); GTile("Calls 24 h", tot.toString(), modifier = Modifier.weight(1f))
                        }
                    }
                    item {
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            GTile("Refused 24 h", blocked.toString(), modifier = Modifier.weight(1f), tone = if (blocked > 0) Tone.Crit else Tone.Ok)
                            GTile("Errors 24 h", errs.toString(), modifier = Modifier.weight(1f), tone = if (errs > 0) Tone.Crit else Tone.Ok)
                        }
                    }
                    item { Text("Services · tap one for its rules", style = G.text(15, FontWeight.SemiBold, G.p.text)) }
                    items(svcs, key = { it.first }) { (k, v) ->
                        GCard(Modifier.fillMaxWidth(), onClick = { open = if (open == k) null else k }) {
                            Row { Text(NAMES[k] ?: k, style = G.text(14, FontWeight.SemiBold, G.p.text), modifier = Modifier.weight(1f)); Text("${v.optInt("calls_24h")}", style = G.text(14, FontWeight.Bold, G.p.text)) }
                            GFaint("${v.optString("target")} · credentials: ${v.optString("secret")}")
                            Spacer(Modifier.height(4.dp))
                            Box(Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(3.dp)).background(G.p.line)) {
                                Box(Modifier.fillMaxWidth(v.optInt("calls_24h").toFloat() / max).fillMaxHeight().background(Color(0xFF30D158))) }
                            if (open == k) {
                                Spacer(Modifier.height(8.dp))
                                Text("${v.optInt("calls_1h")} in the last hour · ${v.opt("avg_ms")} ms average · last call ${agoT(v.optLong("last"))} · limit ${v.optInt("rate_per_min")}/min per caller" +
                                    (if (v.optInt("blocked_24h") > 0) " · ${v.optInt("blocked_24h")} refused" else "") + if (v.optInt("errors_24h") > 0) " · ${v.optInt("errors_24h")} errors" else "", style = G.text(13, color = G.p.text))
                                GFaint("Allowed calls:")
                                v.optJSONArray("rules")?.let { a -> (0 until a.length()).forEach { Text(a.optString(it), style = G.text(12, color = G.p.text).copy(fontFamily = FontFamily.Monospace)) } }
                            }
                        }
                    }
                    item {
                        val c = d.optJSONObject("consumers") ?: JSONObject()
                        GSection("Latest calls") {
                            GFaint(c.keys().asSequence().joinToString(" · ") { "$it: ${c.optInt(it)}" })
                            if (recent.isEmpty()) GFaint("No calls yet.")
                            recent.forEach { r ->
                                val o = r.optString("o")
                                Row(Modifier.padding(vertical = 3.dp)) {
                                    Text(Instant.ofEpochSecond(r.optLong("t")).atZone(ZoneId.systemDefault()).format(tf), style = G.text(11, color = G.p.muted), modifier = Modifier.width(62.dp))
                                    Column(Modifier.weight(1f)) {
                                        Text("${r.optString("who")} → ${r.optString("svc")}", style = G.text(12, FontWeight.SemiBold, G.p.text))
                                        Text("${r.optString("m")} ${r.optString("p")}", style = G.text(11, color = G.p.text).copy(fontFamily = FontFamily.Monospace), maxLines = 2)
                                    }
                                    GBadge(if (o == "ok") r.optInt("s").toString() else o, when (o) { "ok" -> Tone.Ok; "error" -> Tone.Crit; else -> Tone.Warn })
                                }
                            }
                        }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
}
