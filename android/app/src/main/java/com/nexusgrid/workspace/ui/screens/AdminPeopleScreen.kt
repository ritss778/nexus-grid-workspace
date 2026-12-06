package com.nexusgrid.workspace.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ManageAccounts
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Auth
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder

// Native version of the dashboard's People & access (frontend/src/pages/admin/Admin.tsx → Users + UserDetail). Backend: api.py
// GET /app/api/admin/catalog {areas, roles, sync…}, /admin/users?q=, /admin/users/{login} {groups, role, access{area:{level, why}}, layout_source},
// /admin/preview/{login} {layout{tabs}}. Read-only: who gets what, and why. Managers and permission viewers (owners read-only).
internal fun lvTone(l: String) = when (l) { "full" -> Tone.Ok; "modify" -> Tone.Info; "read" -> Tone.Warn; else -> Tone.Neutral }
internal suspend fun adminCatalog(): JSONObject = Net.getObj("/app/api/admin/catalog")
internal fun canPerms(): Boolean = (Net.auth.value as? Auth.SignedIn)?.me?.let { it.can("feature:permissions") || it.manager } == true

@Composable
fun AdminPeopleScreen(nav: NativeNav) {
    val allowed = canPerms()
    val cat = rememberLoad { if (allowed) adminCatalog() else JSONObject() }
    var q by remember { mutableStateOf("") }; var dq by remember { mutableStateOf("") }; var sel by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(q) { delay(200); dq = q }
    val rows = rememberLoad(key = dq) { if (allowed) JSONArray(Net.get("/app/api/admin/users?q=" + URLEncoder.encode(dq, "UTF-8"))).objs() else emptyList() }
    BackHandler(enabled = sel != null) { sel = null }
    val sync = cat.value?.optJSONObject("sync")
    GPage(if (sel != null) "Access of $sel" else "People & access", if (sel != null) "What they get, and why" else "Everyone comes from Samba AD (synced every 5 minutes" +
        (sync?.optLong("at")?.takeIf { it > 0 }?.let { " · last sync ${agoAny(it)} · ${sync.optInt("users")} people, ${sync.optInt("groups")} groups" } ?: "") + "). Pick someone to see exactly what they get and why.",
        Icons.Rounded.ManageAccounts, Color(0xFF64D2FF) to Color(0xFF5E5CE6), onBack = { if (sel != null) sel = null else nav.back() }) {
        when {
            !allowed -> Column(Modifier.padding(14.dp)) { GCard(Modifier.fillMaxWidth()) { GFaint("Only the dashboard managers or viewers can open this.") } }
            sel != null -> UserAccess(sel!!, cat.value)
            else -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                item { GSearch(q, { q = it }, "Search by name or user name", Modifier.fillMaxWidth()) }
                item { GFaint("${rows.value?.size ?: 0} shown") }
                if (rows.value == null) item { GSkeleton(3) }
                items(rows.value.orEmpty(), key = { it.optString("username") }) { u ->
                    Box(Modifier.alpha(if (u.optBoolean("enabled")) 1f else .45f)) {
                        GRow(u.optString("name"), "${u.optString("username")}${u.optString("title").takeIf { it.isNotBlank() && it != "null" }?.let { " · $it" } ?: ""} · ${u.optString("division").ifBlank { "company" }}" +
                            (u.optString("department").takeIf { it.isNotBlank() && it != "null" }?.let { " · $it" } ?: ""), onClick = { sel = u.optString("username") },
                            trailing = { Column(horizontalAlignment = Alignment.End) { GBadge(cat.value?.optJSONObject("roles")?.optString(u.optString("role"))?.ifBlank { null } ?: u.optString("role"))
                                if (!u.optBoolean("enabled")) Text("disabled", style = G.text(11, color = toneColor(Tone.Crit))) } })
                    }
                }
                item { Spacer(Modifier.height(80.dp)) }
            }
        }
    }
}

@Composable
private fun UserAccess(login: String, cat: JSONObject?) {
    val enc = URLEncoder.encode(login, "UTF-8").replace("+", "%20")
    val d = rememberLoad(key = login) { Net.getObj("/app/api/admin/users/$enc") }
    val pv = rememberLoad(key = login) { runCatching { Net.getObj("/app/api/admin/preview/$enc") }.getOrNull() }
    val v = d.value
    when {
        v == null && d.error != null -> GError(d.error, d.reload)
        v == null || cat == null -> GSkeleton(3)
        else -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            item { GCard(Modifier.fillMaxWidth()) {
                Text(v.optString("name"), style = G.text(17, FontWeight.Bold, G.p.text))
                GFaint("${cat.optJSONObject("roles")?.optString(v.optString("role")) ?: v.optString("role")} · ${v.optString("division").ifBlank { "company" }}" + (v.optString("department").takeIf { it.isNotBlank() && it != "null" }?.let { " · $it" } ?: ""))
                GFaint(v.optString("ou"))
            } }
            item { val g = v.optJSONArray("groups")?.let { a -> (0 until a.length()).map { a.optString(it) } }.orEmpty()
                GSection("AD groups (nested included)", g.size) { MultiChips(g.map { it to it }, emptyList()) {} } }
            pv.value?.optJSONObject("layout")?.optJSONArray("tabs")?.objs()?.let { tabs -> item { GSection("Sees these tabs", tabs.size) {
                MultiChips(tabs.map { it.optString("key") to it.optString("label") }, emptyList()) {}
                v.optJSONObject("layout_source")?.let { ls -> GFaint("Layout from " + ls.keys().asSequence().joinToString(" · ") { k -> "$k: ${ls.opt(k).let { x -> if (x is JSONObject) x.keys().asSequence().firstOrNull()?.let { x.opt(it) } ?: "" else x }}" }) }
            } } }
            val areas = cat.optJSONObject("areas") ?: JSONObject(); val access = v.optJSONObject("access") ?: JSONObject()
            areas.keys().asSequence().groupBy { areas.optJSONObject(it)?.optString("section") ?: "" }.forEach { (sec, keys) ->
                item(key = "s-$sec") { GSection(sec, keys.size) { keys.forEach { a -> val x = access.optJSONObject(a); val lv = x?.optString("level")?.ifBlank { null } ?: "none"
                    GRow(areas.optJSONObject(a)?.optString("label") ?: a, x?.optString("why") ?: "", trailing = { GBadge(lv, lvTone(lv)) }) } } }
            }
            item { Spacer(Modifier.height(80.dp)) }
        }
    }
}
