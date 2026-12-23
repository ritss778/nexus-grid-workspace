package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.NotificationsActive
import androidx.compose.material.icons.outlined.PhoneAndroid
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

// Native version of the dashboard's Phone alerts (frontend/src/pages/Push.tsx). Backend: push.py — GET /app/api/push, POST /setup (password
// shown once), POST /test, PUT /settings, DELETE (off). On a phone the subscription opens straight in the ntfy app (deep link).
private val SEVS = listOf("critical" to "Critical only", "warning" to "+ warnings", "info" to "Everything")
private fun agoS(t: Long) = if (t <= 0) "never" else ago(java.time.Instant.ofEpochSecond(t).toString())

@Suppress("DEPRECATION")
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun PushScreen(nav: NativeNav) {
    val ctx = LocalContext.current
    val clip = LocalClipboardManager.current
    val scope = rememberCoroutineScope()
    val data = rememberLoad(every = 60_000) { Net.getObj("/app/api/push") }
    val d = data.value
    val alerts = rememberLoad(key = d?.optBoolean("can_alerts")) { if (d?.optBoolean("can_alerts") == true) Net.getObj("/app/api/live/alerts") else JSONObject() }
    var pw by remember { mutableStateOf("") }; var busy by remember { mutableStateOf("") }; var ask by remember { mutableStateOf(false) }
    var st by remember { mutableStateOf<JSONObject?>(null) }; var dirty by remember { mutableStateOf(false) }
    LaunchedEffect(d) { if (d?.optJSONObject("settings") != null && !dirty) st = JSONObject(d.getJSONObject("settings").toString()) }
    fun run(k: String, ok: String? = null, f: suspend () -> Unit) { if (busy.isNotEmpty()) return; busy = k
        scope.launch { runCatching { f() }.onSuccess { ok?.let { GToast.show(it) } }.onFailure { GToast.show(it.message ?: "Failed") }; busy = ""; data.reload() } }
    fun upd(k: String, v: Any) { st = JSONObject(st.toString()).put(k, v); dirty = true }
    fun copy(t: String) { clip.setText(AnnotatedString(t)); GToast.show("Copied") }
    val setup = { run("setup") { pw = Net.post("/app/api/push/setup").optString("password") } }
    GPage("Phone alerts", "The bell and your personal notices as push notifications — through our own server, nothing goes to a third party.", Icons.Outlined.PhoneAndroid,
        Color(0xFFFF9F0A) to Color(0xFFFF453A), onBack = nav::back) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(3)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    if (!d.optBoolean("on")) item {
                        GCard(Modifier.fillMaxWidth()) {
                            Text("Alerts in your pocket", style = G.text(18, FontWeight.Bold, G.p.text))
                            Text(if (d.optBoolean("can_alerts")) "Critical problems (a server down, a backup that failed, an attack) reach your phone within a minute — with quiet hours and the categories you choose."
                                 else "Your bills, forms to fill in and things waiting for you reach your phone the moment they arrive.", style = G.text(14, color = G.p.text))
                            Spacer(Modifier.height(6.dp))
                            listOf("Your own private channel — only you can read it", "Free ntfy app for Android and iPhone", "Turn it off any time").forEach { GFaint("✓ $it") }
                            Spacer(Modifier.height(10.dp))
                            GButton(if (busy == "setup") "Setting up…" else "Turn on phone alerts", primary = true, icon = Icons.Outlined.NotificationsActive, onClick = setup)
                        }
                    } else {
                        item {
                            GSection("Connect your phone") {
                                Text("1. Install ntfy", style = G.text(14, FontWeight.SemiBold, G.p.text))
                                GButton("Get ntfy on Google Play", small = true) { openLink(ctx, nav, "https://play.google.com/store/apps/details?id=io.heckel.ntfy") }
                                Spacer(Modifier.height(10.dp))
                                Text("2. Add the subscription", style = G.text(14, FontWeight.SemiBold, G.p.text))
                                GButton("Open in the ntfy app", small = true, primary = true) { openLink(ctx, nav, d.optString("deep_link")) }
                                GFaint("Or in ntfy tap +, choose “Use another server”: ${d.optString("server")}, topic ${d.optString("topic")}")
                                GButton("Copy topic", small = true) { copy(d.optString("topic")) }
                                Spacer(Modifier.height(10.dp))
                                Text("3. Sign in when ntfy asks", style = G.text(14, FontWeight.SemiBold, G.p.text))
                                GRow("Username", d.optString("user"), onClick = { copy(d.optString("user")) })
                                if (pw.isNotBlank()) { GRow("Password (tap to copy)", pw, onClick = { copy(pw) }); Text("Shown only now — copy it into the app.", style = G.text(12, FontWeight.Medium, toneColor(Tone.Warn))) }
                                else GButton("New password", small = true, onClick = setup)
                                Spacer(Modifier.height(10.dp))
                                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    GButton("Send a test", small = true, icon = Icons.AutoMirrored.Outlined.Send) { run("test", "Test sent — check your phone") { Net.post("/app/api/push/test") } }
                                    GButton("Turn off", small = true, icon = Icons.Outlined.Delete) { ask = true }
                                }
                                GFaint("${d.optInt("sent")} sent · last ${agoS(d.optLong("last"))}")
                                if (d.has("reachable") && !d.optBoolean("reachable", true)) Text("Phones can't reach ${d.optString("server")} from the internet yet — IT needs to publish it.", style = G.text(13, color = toneColor(Tone.Warn)))
                            }
                        }
                        st?.let { s ->
                            item {
                                GSection("What reaches your phone") {
                                    GSwitch("Phone alerts on", s.optBoolean("enabled")) { upd("enabled", it) }
                                    GSwitch("My notices (bills, forms, reviews, birthdays)", s.optBoolean("notices")) { upd("notices", it) }
                                    if (d.optBoolean("can_alerts")) {
                                        GSwitch("Estate alerts from the bell", s.optBoolean("alerts")) { upd("alerts", it) }
                                        if (s.optBoolean("alerts")) {
                                            GFaint("How serious"); GSegmented(SEVS, s.optString("min", "warning")) { upd("min", it) }
                                            val cats = alerts.value?.optJSONObject("cats")
                                            if (cats != null && cats.length() > 0) {
                                                Spacer(Modifier.height(6.dp)); GFaint("Categories (switch off to leave out)")
                                                val off = s.optJSONArray("cats")?.let { a -> (0 until a.length()).map { a.optString(it) } }.orEmpty()
                                                cats.keys().forEach { k -> GSwitch(cats.optString(k), k !in off) { on -> upd("cats", JSONArray(if (on) off - k else off + k)) } }
                                            }
                                        }
                                    }
                                    val qh = s.optJSONObject("quiet") ?: JSONObject()
                                    GSwitch("Quiet hours", qh.optBoolean("on")) { upd("quiet", JSONObject(qh.toString()).put("on", it)) }
                                    if (qh.optBoolean("on")) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        GTimeButton("From", qh.optString("from", "22:00"), { upd("quiet", JSONObject(qh.toString()).put("from", it)) }, Modifier.weight(1f))
                                        GTimeButton("To", qh.optString("to", "07:00"), { upd("quiet", JSONObject(qh.toString()).put("to", it)) }, Modifier.weight(1f))
                                    }
                                    if (d.optBoolean("can_alerts")) GSwitch("Critical alerts still come through in quiet hours", s.optBoolean("crit_through")) { upd("crit_through", it) }
                                    if (dirty) { Spacer(Modifier.height(8.dp)); GButton(if (busy == "save") "Saving…" else "Save", primary = true) { run("save", "Saved") { Net.put("/app/api/push/settings", s); dirty = false } } }
                                }
                            }
                        }
                    }
                    d.optJSONArray("people")?.objs()?.let { ppl ->
                        item {
                            GSection("Who has phone alerts", ppl.size) {
                                if (ppl.isEmpty()) GFaint("Nobody yet.")
                                ppl.forEach { x -> GRow(x.optString("name").ifBlank { x.optString("username") }, "${if (x.optBoolean("alerts")) "alerts + notices" else "notices"} · ${x.optInt("sent")} sent · ${agoS(x.optLong("last"))}") }
                            }
                        }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
    if (ask) GConfirm("Turn phone alerts off?", "Your ntfy login is removed; you can turn it on again any time.", "Turn off", danger = true, onDismiss = { ask = false }) {
        ask = false; run("off", "Phone alerts are off") { Net.delete("/app/api/push"); pw = "" }
    }
}
