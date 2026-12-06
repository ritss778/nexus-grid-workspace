package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AutoMode
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Auth
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.time.Instant
import java.time.LocalDate
import java.time.temporal.ChronoUnit

// Native version of the dashboard's Automations + IT desk (frontend/src/pages/Automations.tsx). Superadmins only. Backend: automations.py
// GET /app/api/automations {recipes, log, phones}, POST /{id} {on}, POST /{id}/run → {msg, sent};
// IT desk: GET /desk {purchases, renewals, worklog}, POST /desk/purchase {item, approver, amount}, POST /desk/purchase/{id} {status}, DELETE /desk/purchase/{id},
// POST /desk/renewal {name, due, owner, cost}, DELETE /desk/renewal/{id}. Recipes only read the estate and send phone pushes.
private val EM = mapOf("alert" to "🚨", "disk" to "💾", "sun" to "🌅", "key" to "🔑", "check" to "✅")
private val ST = listOf("waiting" to "⏳ Waiting", "approved" to "✅ Approved", "rejected" to "✖ Rejected", "bought" to "📦 Bought")
private fun agoT(t: Long) = if (t <= 0) "never" else ago(Instant.ofEpochSecond(t).toString())

@Suppress("DEPRECATION")
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AutomationsScreen(nav: NativeNav) {
    val clip = LocalClipboardManager.current
    val scope = rememberCoroutineScope()
    val sup = (Net.auth.collectAsState().value as? Auth.SignedIn)?.me?.superadmin == true
    val data = rememberLoad(every = 20_000) { if (sup) Net.getObj("/app/api/automations") else JSONObject() }
    val desk = rememberLoad(every = 60_000) { if (sup) Net.getObj("/app/api/automations/desk") else JSONObject() }
    var busy by remember { mutableStateOf("") }; var note by remember { mutableStateOf("") }
    var item by remember { mutableStateOf("") }; var appr by remember { mutableStateOf("") }; var amt by remember { mutableStateOf("") }
    var rn by remember { mutableStateOf("") }; var rdue by remember { mutableStateOf("") }; var rown by remember { mutableStateOf("") }
    fun go(f: suspend () -> Unit) = scope.launch { runCatching { f() }.onFailure { GToast.show(it.message ?: "Failed") }; data.reload(); desk.reload() }
    val d = data.value
    GPage("Automations", "Routines that watch the estate for you and tell your phone. They only read — nothing here changes a server.", Icons.Rounded.AutoMode,
        Color(0xFFFF9F0A) to Color(0xFFFF453A), onBack = nav::back) {
        when {
            !sup -> Column(Modifier.padding(14.dp)) { GCard(Modifier.fillMaxWidth()) { GFaint("Automations are not part of your access.") } }
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(3)
            else -> PullToRefreshBox(data.loading, { data.reload(); desk.reload() }, Modifier.fillMaxSize()) {
                val recipes = d.optJSONArray("recipes")?.objs().orEmpty(); val log = d.optJSONArray("log")?.objs().orEmpty()
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    if (d.optInt("phones") == 0) item {
                        GCard(Modifier.fillMaxWidth(), onClick = { nav.open("/push") }) {
                            Text("No phone connected yet.", style = G.text(14, FontWeight.SemiBold, G.p.text))
                            GFaint("Turn on Phone alerts first (tap here) — automations send their messages there. Until then they still run and fill the log below.")
                        }
                    }
                    if (note.isNotBlank()) item { GCard(Modifier.fillMaxWidth()) { Text(note, style = G.text(13, color = G.p.text)) } }
                    items(recipes, key = { it.optString("id") }) { r ->
                        val id = r.optString("id")
                        GCard(Modifier.fillMaxWidth()) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(EM[r.optString("icon")] ?: "⚙️", style = G.text(24)); Spacer(Modifier.width(10.dp))
                                Column(Modifier.weight(1f)) { Text(r.optString("name"), style = G.text(15, FontWeight.SemiBold, G.p.text)); GFaint(r.optString("when")) }
                                Switch(r.optBoolean("on"), { on -> busy = id; go { Net.post("/app/api/automations/$id", JSONObject().put("on", on)); busy = "" } }, enabled = busy != id,
                                    colors = SwitchDefaults.colors(checkedTrackColor = G.p.accent))
                            }
                            Text(r.optString("what"), style = G.text(13, color = G.p.text))
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                GFaint("Last run: ${agoT(r.optLong("last"))}"); Spacer(Modifier.weight(1f))
                                GButton(if (busy == id) "Running…" else "Run now", small = true) {
                                    if (busy.isNotEmpty()) return@GButton; busy = id; note = ""
                                    go { val x = Net.post("/app/api/automations/$id/run"); note = "${r.optString("name")}: ${x.optString("msg")}" + if (x.optInt("sent") > 0) " — sent to ${x.optInt("sent")} phone(s)" else ""; busy = "" }
                                }
                            }
                        }
                    }
                    item {
                        GSection("What happened · last ${log.size}") {
                            if (log.isEmpty()) GFaint("Nothing yet — the first runs happen within a minute of switching them on.")
                            log.forEach { l -> GRow(recipes.firstOrNull { it.optString("id") == l.optString("id") }?.optString("name") ?: l.optString("id"), l.optString("msg"),
                                trailing = { GFaint((if (l.optInt("sent") > 0) "📱 ${l.optInt("sent")} · " else "") + agoT(l.optLong("t"))) }) }
                        }
                    }
                    desk.value?.takeIf { it.has("purchases") }?.let { dk ->
                        item { Text("IT desk", style = G.text(18, FontWeight.Bold, G.p.text)); GFaint("Requests waiting for approval, renewals coming up and today's activity.") }
                        item {
                            val ps = dk.optJSONArray("purchases")?.objs().orEmpty()
                            GSection("Requests waiting for approval · ${ps.count { it.optString("status") == "waiting" }} waiting") {
                                if (ps.isEmpty()) GFaint("Nothing yet — add a request below (printer, Wi-Fi extender, NAS, licence, vendor invoice…).")
                                ps.forEach { x ->
                                    Text(x.optString("item"), style = G.text(14, FontWeight.SemiBold, G.p.text))
                                    GFaint(listOf(x.optString("approver").takeIf { it.isNotBlank() }?.let { "to $it" }, x.optString("amount").takeIf { it.isNotBlank() }, agoT(x.optLong("sent"))).filterNotNull().joinToString(" · "))
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Box(Modifier.weight(1f)) { GChoice("", ST, x.optString("status")) { s -> go { Net.post("/app/api/automations/desk/purchase/${x.optString("id")}", JSONObject().put("status", s)) } } }
                                        IconButton(onClick = { go { Net.delete("/app/api/automations/desk/purchase/${x.optString("id")}") } }) { Icon(Icons.Rounded.Close, "Remove", tint = G.p.muted) }
                                    }
                                    Spacer(Modifier.height(6.dp))
                                }
                                GField("What", item, { item = it }, "e.g. Colour laser printer")
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { GField("Approver", appr, { appr = it }, "e.g. CFO", modifier = Modifier.weight(1f)); GField("Amount", amt, { amt = it }, modifier = Modifier.weight(1f)) }
                                Spacer(Modifier.height(6.dp))
                                GButton("＋ Add request", small = true, primary = true) { if (item.isBlank()) return@GButton
                                    go { Net.post("/app/api/automations/desk/purchase", JSONObject().put("item", item).put("approver", appr).put("amount", amt)); item = ""; appr = ""; amt = "" } }
                            }
                        }
                        item {
                            val rs = dk.optJSONArray("renewals")?.objs().orEmpty()
                            GSection("Renewals & licences", rs.size) {
                                if (rs.isEmpty()) GFaint("Add what expires: TallyPrime rental, SIM plans, domains, certificates, support contracts…")
                                rs.forEach { x ->
                                    val n = runCatching { ChronoUnit.DAYS.between(LocalDate.now(), LocalDate.parse(x.optString("due"))) }.getOrNull()
                                    GRow(x.optString("name"), listOf(x.optString("due"), x.optString("owner"), x.optString("cost")).filter { it.isNotBlank() }.joinToString(" · "), trailing = {
                                        Row(verticalAlignment = Alignment.CenterVertically) {
                                            if (n != null) GBadge(when { n < 0 -> "overdue ${-n} d"; n == 0L -> "today"; else -> "in $n d" }, when { n < 0 -> Tone.Crit; n <= 14 -> Tone.Warn; else -> Tone.Neutral })
                                            IconButton(onClick = { go { Net.delete("/app/api/automations/desk/renewal/${x.optString("id")}") } }) { Icon(Icons.Rounded.Close, "Remove", tint = G.p.muted) }
                                        }
                                    })
                                }
                                GField("What", rn, { rn = it }, "e.g. TallyPrime rental")
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { GDateButton("Due", rdue, { rdue = it }, modifier = Modifier.weight(1f)); GField("Owner", rown, { rown = it }, modifier = Modifier.weight(1f)) }
                                Spacer(Modifier.height(6.dp))
                                GButton("＋ Add renewal", small = true, primary = true) { if (rn.isBlank() || rdue.isBlank()) { GToast.show("Give it a name and a due date"); return@GButton }
                                    go { Net.post("/app/api/automations/desk/renewal", JSONObject().put("name", rn).put("due", rdue).put("owner", rown).put("cost", "")); rn = ""; rdue = ""; rown = "" } }
                            }
                        }
                        item {
                            val wl = dk.optJSONObject("worklog") ?: JSONObject()
                            val lines = wl.optJSONArray("lines")?.let { a -> (0 until a.length()).map { a.optString(it) } }.orEmpty()
                            GSection("Today's work log · ${wl.optString("date")}") {
                                if (lines.isEmpty()) GFaint("Nothing recorded yet today. It fills in as you change things in the dashboard.")
                                lines.forEach { Text("• $it", style = G.text(13, color = G.p.text)) }
                                if (lines.isNotEmpty()) GButton("Copy", small = true) { clip.setText(AnnotatedString(wl.optString("text"))); GToast.show("Copied") }
                            }
                        }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
}
