package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.History
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Auth
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

// Native version of the dashboard's Sessions & audit (frontend/src/pages/admin/Admin.tsx → System). Backend: api.py
// GET /app/api/admin/sessions, /admin/audit (latest 200), /admin/switches; editors (feature:permissions full or managers): PUT /admin/switches/pwlogin {on},
// POST /admin/sync, DELETE /admin/sessions/{id}. Sign-outs and the break-glass password switch ask first.
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AdminSystemScreen(nav: NativeNav) {
    val me = (Net.auth.collectAsState().value as? Auth.SignedIn)?.me
    val allowed = canPerms(); val canEdit = me != null && (me.can("feature:permissions", "full") || me.manager)
    val scope = rememberCoroutineScope()
    val data = rememberLoad(every = 30_000) { if (!allowed) null else coroutineScope {
        val s = async { JSONArray(Net.get("/app/api/admin/sessions")).objs() }; val a = async { runCatching { JSONArray(Net.get("/app/api/admin/audit")).objs() }.getOrDefault(emptyList()) }
        val w = async { runCatching { Net.getObj("/app/api/admin/switches") }.getOrNull() }
        Triple(s.await(), a.await(), w.await()) } }
    var q by remember { mutableStateOf("") }; var signOut by remember { mutableStateOf<JSONObject?>(null) }; var pw by remember { mutableStateOf<Boolean?>(null) }
    fun act(f: suspend () -> Unit, ok: String) = scope.launch { runCatching { f() }.onSuccess { GToast.show(ok) }.onFailure { GToast.show(it.message ?: "Failed") }; data.reload() }
    GPage("Sessions & audit", "Who is signed in, and every change in the audit log.", Icons.Rounded.History, Color(0xFF8E8CFF) to Color(0xFF5E5CE6), onBack = nav::back) {
        val v = data.value
        when {
            !allowed -> Column(Modifier.padding(14.dp)) { GCard(Modifier.fillMaxWidth()) { GFaint("Only the dashboard managers or viewers can open this.") } }
            v == null && data.error != null -> GError(data.error, data.reload)
            v == null -> GSkeleton(3)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                val (sess, audit, sw) = v
                val shownAudit = audit.filter { q.isBlank() || (it.optString("actor") + " " + it.optString("action") + " " + it.optString("target") + " " + it.opt("detail")).contains(q.trim(), true) }
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    if (canEdit) item { GSection("Switches") {
                        GSwitch("Password sign-in (break-glass, for when single sign-on is down)", sw?.optBoolean("pwlogin") == true) { pw = it }
                        GButton("Sync AD now", small = true) { act({ val r = Net.post("/app/api/admin/sync"); GToast.show("AD synced: ${r.optInt("users")} people") }, "Done") }
                    } }
                    item { GSection("Signed in now", sess.size) {
                        sess.forEach { x -> GRow("${x.optString("name")} · ${x.optString("user")}", "${x.optString("ip")} · ${x.optString("method")} · since ${agoAny(x.opt("created"))} · seen ${agoAny(x.opt("last_seen"))}\n${x.optString("agent").take(80)}",
                            trailing = { if (canEdit) GButton("Sign out", small = true) { signOut = x } }) }
                    } }
                    item { Text("Audit log · latest ${audit.size}", style = G.text(15, FontWeight.SemiBold, G.p.text)) }
                    item { GSearch(q, { q = it }, "Filter by person, action, target…", Modifier.fillMaxWidth()) }
                    items(shownAudit) { x -> GCard(Modifier.fillMaxWidth(), padding = PaddingValues(horizontal = 14.dp, vertical = 10.dp)) {
                        Text("${x.optString("actor")} · ${x.optString("action")}", style = G.text(13, FontWeight.SemiBold, G.p.text))
                        GFaint(listOf(x.optString("target"), agoAny(x.opt("at")), x.optString("ip")).filter { it.isNotBlank() && it != "null" }.joinToString(" · "))
                        x.opt("detail")?.takeIf { it != JSONObject.NULL && it.toString() != "{}" }?.let { GFaint(it.toString().take(240)) }
                    } }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
    signOut?.let { x -> GConfirm("Sign ${x.optString("name")} out?", "This session ends at once; they can sign in again.", "Sign out", danger = true, onDismiss = { signOut = null }) {
        signOut = null; act({ Net.delete("/app/api/admin/sessions/${x.optString("id")}") }, "Signed out") } }
    pw?.let { on -> GConfirm(if (on) "Turn ON password sign-in?" else "Turn off password sign-in?", if (on) "Break-glass only: people can then sign in with their AD password without single sign-on. Switch it off again when SSO is back." else "Everyone signs in through single sign-on again.",
        if (on) "Turn on" else "Turn off", danger = on, onDismiss = { pw = null }) {
        pw = null; act({ Net.put("/app/api/admin/switches/pwlogin", JSONObject().put("on", on)) }, if (on) "Password sign-in is ON (break-glass)" else "Password sign-in is off") } }
}
