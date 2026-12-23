package com.nexusgrid.workspace.ui.screens

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.MonitorHeart
import androidx.compose.material.icons.outlined.OpenInNew
import androidx.compose.material3.ExperimentalMaterial3Api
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
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import java.util.Locale

// Native version of the dashboard's Service status (frontend/src/pages/Status.tsx). Backend: extras.py GET /app/api/status (the public
// Uptime Kuma status page — nothing more), refreshed every 30 s.
private fun tone(s: String) = when (s) { "up" -> Tone.Ok; "down" -> Tone.Crit; "pending" -> Tone.Warn; "maintenance" -> Tone.Info; else -> Tone.Neutral }
private fun label(s: String) = when (s) { "up" -> "Working"; "down" -> "Down"; "pending" -> "Checking"; "maintenance" -> "Maintenance"; else -> "No data" }

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun StatusScreen(nav: NativeNav) {
    val data = rememberLoad(every = 30_000) { Net.getObj("/app/api/status") }
    val ctx = LocalContext.current
    fun web(u: String) = runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(u)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }.onFailure { GToast.show("No browser on this phone") }
    val d = data.value
    val down = d?.optInt("down") ?: 0
    GPage(d?.optString("title")?.takeIf { it.isNotBlank() && it != "null" } ?: "Service status", "Live view of the company's systems — refreshes every 30 seconds.", Icons.Outlined.MonitorHeart,
        if (down > 0) Color(0xFFFF453A) to Color(0xFFFF9F0A) else Color(0xFF30D158) to Color(0xFF00A86B), onBack = nav::back) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(3)
            !d.optBoolean("configured") -> Column(Modifier.fillMaxWidth().padding(14.dp)) {
                GCard(Modifier.fillMaxWidth()) {
                    Text(if (d.optString("reason") == "unreachable") "The status service isn't answering" else "The status page isn't set up yet", style = G.text(16, FontWeight.SemiBold, G.p.text))
                    GFaint(when (d.optString("reason")) { "setup" -> "Uptime Kuma has not been set up yet."; "no-page" -> "In Uptime Kuma open Status Pages → New, use the address ${d.optString("slug")}, and add the monitors people should see."; else -> "IT is looking at it." })
                    Spacer(Modifier.height(10.dp)); GButton("Open Uptime Kuma", primary = true, icon = Icons.Outlined.OpenInNew) { web("https://status.example.com/") }
                }
            }
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                val groups = d.optJSONArray("groups")?.objs().orEmpty()
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    item {
                        BoxWithConstraints(Modifier.fillMaxWidth()) {
                            if (maxWidth < 340.dp) {
                                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    GTile("Working", d.optInt("up").toString(), modifier = Modifier.fillMaxWidth(), tone = Tone.Ok)
                                    GTile("Down", down.toString(), modifier = Modifier.fillMaxWidth(), tone = if (down > 0) Tone.Crit else Tone.Neutral)
                                    GTile("Overall", if (down > 0) "Problems" else "All good", modifier = Modifier.fillMaxWidth(), tone = if (down > 0) Tone.Crit else Tone.Ok)
                                }
                            } else {
                                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                    GTile("Working", d.optInt("up").toString(), modifier = Modifier.weight(1f), tone = Tone.Ok)
                                    GTile("Down", down.toString(), modifier = Modifier.weight(1f), tone = if (down > 0) Tone.Crit else Tone.Neutral)
                                    GTile("Overall", if (down > 0) "Problems" else "All good", modifier = Modifier.weight(1f), tone = if (down > 0) Tone.Crit else Tone.Ok)
                                }
                            }
                        }
                    }
                    d.optJSONObject("incident")?.let { inc -> item { GCard(Modifier.fillMaxWidth()) { Text(inc.optString("title"), style = G.text(15, FontWeight.SemiBold, G.p.text)); Text(inc.optString("content"), style = G.text(13, color = G.p.text)) } } }
                    groups.forEach { g ->
                        val mons = g.optJSONArray("monitors")?.objs().orEmpty()
                        item(key = "g-" + g.optString("name")) {
                            GSection(g.optString("name").ifBlank { "Services" }, mons.size) {
                                mons.forEachIndexed { i, m ->
                                    if (i > 0) Spacer(Modifier.height(10.dp))
                                    val st = m.optString("status"); val up = m.optDouble("uptime24", 0.0)
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Column(Modifier.weight(1f)) {
                                            Text(m.optString("name"), style = G.text(14, FontWeight.SemiBold, G.p.text))
                                            GFaint(if (st == "down" && m.optString("msg").let { it.isNotBlank() && it != "null" }) m.optString("msg")
                                                   else "${if (up >= 100.0) "100" else String.format(Locale.UK, "%.2f", up)}% up in 24 h${if (!m.isNull("ping") && m.has("ping")) " · ${m.optInt("ping")} ms" else ""}")
                                        }
                                        GBadge(label(st), tone(st))
                                    }
                                    val h = m.optJSONArray("history")
                                    if (h != null && h.length() > 0) {
                                        Spacer(Modifier.height(6.dp))
                                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                                            for (k in 0 until h.length()) {
                                                val v = h.optInt(k, -1)
                                                Box(Modifier.weight(1f).height(14.dp).clip(RoundedCornerShape(2.dp)).background(when (v) { 1 -> Color(0xFF30D158); 0 -> Color(0xFFFF453A); else -> Color(0xFFFF9F0A) }))
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    if (groups.all { (it.optJSONArray("monitors")?.length() ?: 0) == 0 }) item { GEmpty("The status page has no monitors yet — add some in Uptime Kuma.") }
                    item {
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            GButton("Public status page", small = true, icon = Icons.Outlined.OpenInNew) { web("https://status.example.com/status/${d.optString("slug")}") }
                            GButton("Manage monitors", small = true, icon = Icons.Outlined.OpenInNew) { web("https://status.example.com/dashboard") }
                        }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
}
