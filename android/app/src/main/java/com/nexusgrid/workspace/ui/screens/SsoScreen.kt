package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Key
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
import org.json.JSONObject

// Native version of the dashboard's Single sign-on overview (frontend/src/pages/Sso.tsx). Backend: sso.py GET /app/api/sso/overview (Authentik,
// read-only): KPIs, apps opened in 7 days, people, sources, failed sign-ins, how each app signs in, recent activity.
private fun bad(a: String) = a in setOf("login_failed", "suspicious_request", "system_exception", "configuration_error")

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SsoScreen(nav: NativeNav) {
    val ctx = LocalContext.current
    val data = rememberLoad(every = 30_000) { Net.getObj("/app/api/sso/overview") }
    val d = data.value
    GPage("Single sign-on", d?.let { "single sign-on ${it.optString("version")}" + if (it.optBoolean("outdated")) " — an update is available." else " — up to date." } ?: "Who signs in, to what, and what failed.",
        Icons.Outlined.Key, Color(0xFF8E8CFF) to Color(0xFF4A3CFF), onBack = nav::back,
        actions = { GButton("SSO admin", small = true) { openLink(ctx, nav, "https://sso.example.com/if/admin/") } }) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(4)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                val k = d.optJSONObject("kpi") ?: JSONObject(); val ev = d.optJSONObject("events24") ?: JSONObject()
                val apps = d.optJSONArray("apps")?.objs().orEmpty(); val max = (apps.maxOfOrNull { it.optInt("opens7") } ?: 0).coerceAtLeast(1)
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    item {
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            GTile("Signed in 24 h", k.optInt("d1").toString(), modifier = Modifier.weight(1f))
                            GTile("7 days", k.optInt("d7").toString(), "${k.optInt("d30")} in 30 days", Modifier.weight(1f))
                        }
                    }
                    item {
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            GTile("Failed 24 h", ev.optInt("failed").toString(), modifier = Modifier.weight(1f), tone = if (ev.optInt("failed") > 0) Tone.Crit else Tone.Ok)
                            GTile("Apps opened today", ev.optInt("apps").toString(), modifier = Modifier.weight(1f))
                        }
                    }
                    item {
                        GSection("Applications · opened in 7 days", apps.size) {
                            apps.forEach { a ->
                                Column(Modifier.padding(vertical = 4.dp)) {
                                    Row { Text(a.optString("name"), style = G.text(14, FontWeight.SemiBold, G.p.text), modifier = Modifier.weight(1f)); Text("${a.optInt("opens7")}", style = G.text(13, FontWeight.Bold, G.p.text)) }
                                    GFaint(a.optString("provider") + if (a.optBoolean("linked", true)) "" else " · not linked to an app")
                                    Box(Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(3.dp)).background(G.p.line)) {
                                        Box(Modifier.fillMaxWidth(a.optInt("opens7").toFloat() / max).fillMaxHeight().background(Color(0xFF8E8CFF))) }
                                }
                            }
                        }
                    }
                    item {
                        GSection("People · ${k.optInt("users")} accounts") {
                            BoxWithConstraints(Modifier.fillMaxWidth()) {
                                if (maxWidth < 340.dp) {
                                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                        GTile("Active", k.optInt("active").toString(), modifier = Modifier.fillMaxWidth())
                                        GTile("Disabled", (k.optInt("users") - k.optInt("active")).toString(), modifier = Modifier.fillMaxWidth())
                                        GTile("Never via SSO", k.optInt("never").toString(), modifier = Modifier.fillMaxWidth())
                                    }
                                } else {
                                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                        GTile("Active", k.optInt("active").toString(), modifier = Modifier.weight(1f))
                                        GTile("Disabled", (k.optInt("users") - k.optInt("active")).toString(), modifier = Modifier.weight(1f))
                                        GTile("Never via SSO", k.optInt("never").toString(), modifier = Modifier.weight(1f))
                                    }
                                }
                            }
                            Spacer(Modifier.height(6.dp))
                            GFaint("Accounts come from the company directory. Many people only use apps that sign in by themselves (Windows PCs), so \"never signed in\" is normal.")
                        }
                    }
                    item {
                        GSection("Sources · where accounts come from") {
                            val src = d.optJSONArray("sources")?.objs().orEmpty()
                            src.forEach { s ->
                                GRow(s.optString("name"), s.optString("kind") + (s.optString("synced").takeIf { it.isNotBlank() && it != "null" }?.let { " · synced " + ago(it) } ?: ""),
                                    leading = { Box(Modifier.size(10.dp).clip(CircleShape).background(toneColor(if (s.optBoolean("enabled")) Tone.Ok else Tone.Crit))) },
                                    trailing = { GFaint(if (s.optString("sync") == "running") "syncing…" else if (s.optBoolean("enabled")) "on" else "off") })
                            }
                            src.firstOrNull { it.optString("kind").contains("ldap", true) }?.let { if (it.isNull("synced") || it.optString("synced").isBlank()) Text("The directory has not synced yet.", style = G.text(13, color = toneColor(Tone.Crit))) }
                        }
                    }
                    item {
                        GSection("Failed sign-ins · 7 days") {
                            val f = d.optJSONArray("fails7")?.let { a -> (0 until a.length()).mapNotNull { a.optJSONArray(it)?.let { p -> p.optString(0) to p.optInt(1) } } }.orEmpty()
                            if (f.isEmpty()) GFaint("None — nothing to worry about.")
                            f.forEach { (n, c) -> GRow(n, trailing = { GBadge("$c×", Tone.Warn) }) }
                        }
                    }
                    item {
                        GSection("How each app signs people in") {
                            Text("Single sign-on", style = G.text(13, FontWeight.SemiBold, G.p.text))
                            GFaint("Every application above signs in through single sign-on — OpenID Connect, SAML or a forward-auth proxy. One account, one password, switched off centrally.")
                            listOf("behind" to "Behind the dashboard", "own" to "Own login only").forEach { (key, t) ->
                                Spacer(Modifier.height(6.dp)); Text(t, style = G.text(13, FontWeight.SemiBold, G.p.text))
                                d.optJSONArray(key)?.objs().orEmpty().forEach { x -> GRow(x.optString("name"), x.optString("how")) }
                            }
                        }
                    }
                    item {
                        GSection("Recent activity · latest 40") {
                            d.optJSONArray("recent")?.objs().orEmpty().forEach { e ->
                                GRow(e.optString("action") + (e.optString("app").takeIf { it.isNotBlank() }?.let { " — $it" } ?: ""),
                                    (e.optString("user").ifBlank { "system" }) + (e.optString("ip").takeIf { it.isNotBlank() }?.let { " · " + it.replace("::ffff:", "") } ?: "") + " · " + ago(e.optString("t")),
                                    leading = { Box(Modifier.size(10.dp).clip(CircleShape).background(toneColor(if (bad(e.optString("raw"))) Tone.Crit else Tone.Ok))) })
                            }
                        }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
}
