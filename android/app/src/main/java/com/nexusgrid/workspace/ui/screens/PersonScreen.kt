package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Person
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
import com.nexusgrid.workspace.data.Auth
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import org.json.JSONObject
import java.net.URLDecoder
import java.net.URLEncoder
import java.util.Locale

// Native version of the dashboard's Person 360 (frontend/src/pages/People.tsx → Person). Backend: people.py GET /app/api/people/{login}
// → {user, sources{assets,pcs,sim,tickets,phone,tablets,vpn,forms}, is_me, ms}. Each source is optional (shown as "unavailable" with its error).
// Changing someone's photo stays on the web page.
private fun enc(s: String) = URLEncoder.encode(s, "UTF-8").replace("+", "%20")
private fun fmtNum(n: String) = n.replace(Regex("^(?:\\+?971|0)?(5\\d)(\\d{3})(\\d{4})$"), "+971 $1 $2 $3")

@Composable
private fun Src(title: String, s: JSONObject?, content: @Composable ColumnScope.(List<JSONObject>) -> Unit) {
    val items = s?.optJSONArray("items")?.objs().orEmpty()
    GSection(title, if (s?.optBoolean("ok") == true) items.size else 0) {
        when { s == null -> GFaint("—"); !s.optBoolean("ok") -> GFaint("Unavailable right now — ${s.optString("error")}"); items.isEmpty() -> GFaint("Nothing here."); else -> content(items) }
    }
}
@Composable
private fun Live(on: Boolean?) { if (on != null) Box(Modifier.size(10.dp).clip(CircleShape).background(if (on) toneColor(Tone.Ok) else G.p.muted)) }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PersonScreen(path: String, nav: NativeNav) {
    val ctx = LocalContext.current
    val me = (Net.auth.collectAsState().value as? Auth.SignedIn)?.me
    val login = URLDecoder.decode(path.substringBefore('?').removePrefix("/people/").trim('/'), "UTF-8")
    val data = rememberLoad(key = login) { Net.getObj("/app/api/people/" + enc(login)) }
    val d = data.value; val u = d?.optJSONObject("user")
    GPage(u?.optString("name") ?: "Person", u?.let { listOf(it.optString("title"), it.optString("department"), it.optString("ou")).filter { s -> s.isNotBlank() && s != "null" }.joinToString(" · ") } ?: "",
        Icons.Outlined.Person, Color(0xFF64D2FF) to Color(0xFFBF5AF2), onBack = nav::back) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(4)
            u == null -> Column(Modifier.padding(14.dp)) { GEmpty("Person not found.") }
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                val s = d.optJSONObject("sources") ?: JSONObject()
                val sim = s.optJSONObject("sim")?.optJSONArray("items")?.optJSONObject(0)
                val bills = sim?.optJSONArray("bills")?.objs().orEmpty(); val last = bills.lastOrNull()
                val groups = u.optJSONArray("groups")?.let { a -> (0 until a.length()).map { a.optString(it) } }.orEmpty()
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    item {
                        GCard(Modifier.fillMaxWidth()) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                GAvatar(u.optString("name"), u.optString("username"), u.optString("photo").takeIf { it.isNotBlank() && it != "null" }, 72.dp)
                                Spacer(Modifier.width(14.dp))
                                Column(Modifier.weight(1f)) {
                                    Text(u.optString("name"), style = G.text(19, FontWeight.Bold, G.p.text))
                                    GFaint(listOf(u.optString("title"), u.optString("department")).filter { it.isNotBlank() && it != "null" }.joinToString(" · ").ifBlank { "—" })
                                    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                        GBadge(if (u.optBoolean("enabled")) "account active" else "account disabled", if (u.optBoolean("enabled")) Tone.Ok else Tone.Crit)
                                        u.optString("role").takeIf { it.isNotBlank() && it != "null" }?.let { GBadge(it, Tone.Info) }
                                        u.optString("division").takeIf { it.isNotBlank() && it != "null" }?.let { GBadge(it) }
                                    }
                                }
                            }
                            Spacer(Modifier.height(8.dp))
                            KvRow("Login", u.optString("username"), true); KvRow("E-mail", u.opt("email"))
                            KvRow("Extension", s.optJSONObject("phone")?.optJSONArray("items")?.optJSONObject(0)?.opt("ext"))
                            KvRow("Mobile", sim?.optString("number")?.let(::fmtNum), true)
                            KvRow("Last in NEXUS-GRID", u.optString("last_login").takeIf { it.isNotBlank() && it != "null" }?.let { ago(it) } ?: "never signed in")
                            Spacer(Modifier.height(6.dp))
                            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                u.optString("email").takeIf { it.isNotBlank() && it != "null" }?.let { e -> GButton("E-mail", small = true) { openLink(ctx, nav, "mailto:$e") } }
                                sim?.optString("number")?.takeIf { it.isNotBlank() }?.let { n -> GButton("Call", small = true) { openLink(ctx, nav, "tel:$n") } }
                                if (me?.can("tab:tickets") == true) GButton("Send a task", small = true, primary = true) { nav.open("/tickets?v=tasks&new=task&to=" + enc(u.optString("username"))) }
                                if (me?.can("console:ad") == true) GButton("AD account", small = true) { nav.open("/consoles/ad?q=" + enc(u.optString("username"))) }
                                if (me?.can("feature:asset_confirm", "full") == true) GButton("Confirm equipment", small = true) { nav.open("/asset-confirm?to=" + enc(u.optString("username"))) }
                            }
                        }
                    }
                    item {
                        BoxWithConstraints(Modifier.fillMaxWidth()) {
                            val eq = "${s.optJSONObject("assets")?.optJSONArray("items")?.length() ?: 0}"
                            val dev = "${listOf("pcs", "tablets", "vpn").sumOf { s.optJSONObject(it)?.optJSONArray("items")?.length() ?: 0 }}"
                            val tk = "${s.optJSONObject("tickets")?.optInt("open") ?: 0}"
                            val tkSub = "${s.optJSONObject("tickets")?.optJSONArray("items")?.length() ?: 0} in total"
                            if (maxWidth < 380.dp) {
                                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    GTile("Equipment", eq, "in Snipe-IT", Modifier.fillMaxWidth())
                                    GTile("Devices", dev, "PCs, tablets, VPN", Modifier.fillMaxWidth())
                                    GTile("Open tickets", tk, tkSub, Modifier.fillMaxWidth())
                                }
                            } else {
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    GTile("Equipment", eq, "in Snipe-IT", Modifier.weight(1f))
                                    GTile("Devices", dev, "PCs, tablets, VPN", Modifier.weight(1f))
                                    GTile("Open tickets", tk, tkSub, Modifier.weight(1f))
                                }
                            }
                        }
                    }
                    item { Src("Equipment", s.optJSONObject("assets")) { it.forEach { x -> GRow(x.optString("name"), listOf(x.optString("tag"), x.optString("serial").takeIf { s -> s.isNotBlank() }?.let { s -> "S/N $s" } ?: "", x.optString("category")).filter { s -> s.isNotBlank() && s != "null" }.joinToString(" · "),
                        onClick = { if (x.optString("kind") == "asset") nav.open("/devices/" + enc("s:" + x.opt("id"))) else x.optString("url").takeIf { u -> u.isNotBlank() }?.let { u -> openLink(ctx, nav, u) } }) } } }
                    item { Src("Computers they sign in to", s.optJSONObject("pcs")) { it.forEach { x -> GRow(x.optString("name"), listOf(if (x.optString("kind") == "server") "shared server" else x.optString("model"), x.optString("os"), x.optString("ip"), x.optString("as")).filter { s -> s.isNotBlank() && s != "null" }.joinToString(" · "),
                        onClick = { nav.open("/devices/" + enc("w:" + x.optString("key"))) }, leading = { Live(if (x.has("online") && !x.isNull("online")) x.optBoolean("online") else null) }) } } }
                    item {
                        Src("Company SIM", s.optJSONObject("sim")) { it.forEach { l ->
                            GRow(fmtNum(l.optString("number")), "${l.optString("operator")} · ${l.optString("plan")} · plan AED ${String.format(Locale.UK, "%.2f", l.optDouble("price_vat"))}", onClick = { nav.open("/billing") })
                            val bs = l.optJSONArray("bills")?.objs().orEmpty(); val mx = (bs.maxOfOrNull { b -> b.optDouble("amount") } ?: 1.0).coerceAtLeast(1.0)
                            if (bs.isNotEmpty()) Row(Modifier.fillMaxWidth().height(48.dp), horizontalArrangement = Arrangement.spacedBy(3.dp), verticalAlignment = Alignment.Bottom) {
                                bs.forEach { b -> Box(Modifier.weight(1f).fillMaxHeight((b.optDouble("amount") / mx).toFloat().coerceIn(.08f, 1f)).clip(RoundedCornerShape(3.dp))
                                    .background(if (b.optDouble("amount") > l.optDouble("price_vat") + .01) Color(0xFFFF9F0A) else Color(0xFF1797C8))) } }
                            last?.let { GFaint("Last bill AED ${String.format(Locale.UK, "%.2f", it.optDouble("amount"))} · ${it.optString("month")}") }
                        } }
                    }
                    item { Src("Tickets", s.optJSONObject("tickets")) { it.take(8).forEach { t -> GRow(t.optString("title"), "#${t.optString("number")} · ${t.optString("group")} · ${agoAny(t.opt("updated"))}", onClick = { nav.open("/tickets?t=${t.opt("id")}") }, trailing = { GBadge(t.optString("state")) }) } } }
                    item { Src("Desk phone", s.optJSONObject("phone")) { it.forEach { x -> GRow("Extension ${x.optString("ext")}", listOf(x.optString("name"), x.optString("type"), if (x.optInt("voicemail") > 0) "${x.optInt("voicemail")} new voicemail" else "").filter { s -> s.isNotBlank() && s != "null" }.joinToString(" · "),
                        leading = { Live(if (x.has("online") && !x.isNull("online")) x.optBoolean("online") else null) }) } } }
                    item { Src("Tablets", s.optJSONObject("tablets")) { it.forEach { x -> GRow(x.optString("name"), listOf(x.optString("model"), x.optString("android").takeIf { a -> a.isNotBlank() && a != "null" }?.let { a -> "Android $a" } ?: "", if (x.has("battery") && !x.isNull("battery")) "${x.optInt("battery")}% battery" else "").filter { s -> s.isNotBlank() && s != "null" }.joinToString(" · "),
                        onClick = { nav.open("/devices/" + enc("a:" + x.optString("number"))) }, leading = { Live(if (x.has("online") && !x.isNull("online")) x.optBoolean("online") else null) }) } } }
                    item { Src("VPN devices", s.optJSONObject("vpn")) { it.forEach { x -> GRow(x.optString("name"), listOf(x.optJSONArray("ips")?.optString(0) ?: "", if (x.optBoolean("expired")) "expired" else "", x.optString("kind")).filter { s -> s.isNotBlank() && s != "null" }.joinToString(" · "),
                        onClick = { if (x.has("id") && !x.isNull("id")) nav.open("/devices/" + enc("v:" + x.opt("id"))) }, leading = { Live(if (x.has("online") && !x.isNull("online")) x.optBoolean("online") else null) }) } } }
                    item { Src("Equipment forms", s.optJSONObject("forms")) { it.forEach { x -> GRow("Form #${x.opt("id")} · ${x.optInt("count")} item(s)", agoAny(x.opt("created_at")) + if (x.optInt("issues") > 0) " · ${x.optInt("issues")} change(s)" else "",
                        onClick = { nav.open(if (d.optBoolean("is_me")) "/my-assets?r=${x.opt("id")}" else "/asset-confirm?review=${x.opt("id")}") }, trailing = { GBadge(x.optString("status")) }) } } }
                    item {
                        GSection("Groups & access", groups.size) {
                            if (groups.isEmpty()) GFaint("No groups.")
                            MultiChips(groups.map { it to it }, emptyList()) {}
                            Spacer(Modifier.height(6.dp)); GFaint("OU: ${u.optString("ou").ifBlank { "—" }} · gathered from ${s.length()} services in ${d.opt("ms")} ms")
                        }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
}
