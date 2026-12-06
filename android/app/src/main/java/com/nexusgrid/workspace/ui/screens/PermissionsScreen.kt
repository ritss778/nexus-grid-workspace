package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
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
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder

// Native version of the dashboard's Permission manager (frontend/src/pages/admin/Permissions.tsx; also serves /manage/rules-table). Backend: api.py
// GET /app/api/admin/catalog {areas{key:{label,section,levels,locked}}, roles, departments, divisions}, GET/POST /admin/rules, DELETE /admin/rules/{id},
// /admin/users/{login} (the person's effective access, "now"), /directory/search (who). 1) pick who, 2) tap a level per tab / console / feature
// (Default = no rule). Every change saves at once and is enforced on the server; locked areas (superadmin-only) can't be granted. Read-only for viewers.
private val KIND = mapOf("user" to "Person", "group" to "AD group", "department" to "Department", "division" to "Division", "role" to "Role")
private val LV = mapOf("none" to "No access", "read" to "View", "modify" to "Change", "full" to "Full")
private data class Subj(val kind: String, val key: String, val label: String, val sub: String = "")

@Composable
fun PermissionsScreen(nav: NativeNav) {
    val me = (Net.auth.collectAsState().value as? Auth.SignedIn)?.me
    val allowed = canPerms(); val canEdit = me != null && (me.can("feature:permissions", "full") || me.manager)
    val scope = rememberCoroutineScope()
    val cat = rememberLoad { if (allowed) adminCatalog() else JSONObject() }
    val rules = rememberLoad { if (allowed) JSONArray(Net.get("/app/api/admin/rules")).objs() else emptyList() }
    var subj by remember { mutableStateOf<Subj?>(null) }; var sec by remember { mutableStateOf("All") }; var aq by remember { mutableStateOf("") }; var rq by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf("") }; var bulk by remember { mutableStateOf<Pair<String, String?>?>(null) }
    val eff = rememberLoad(key = subj?.key + "|" + rules.value?.size) { subj?.takeIf { it.kind == "user" }?.let { s -> runCatching { Net.getObj("/app/api/admin/users/" + URLEncoder.encode(s.key, "UTF-8")).optJSONObject("access") }.getOrNull() } }
    val c = cat.value; val areas = c?.optJSONObject("areas") ?: JSONObject()
    val all = rules.value.orEmpty()
    fun mine(area: String) = subj?.let { s -> all.firstOrNull { it.optString("subject_kind") == s.kind && it.optString("subject") == s.key.lowercase() && it.optString("area") == area } }
    suspend fun setLevel(area: String, level: String?) {
        val s = subj ?: return; val r = mine(area)
        if (level == null) { if (r != null) Net.delete("/app/api/admin/rules/${r.optInt("id")}") }
        else Net.post("/app/api/admin/rules", JSONObject().put("subject_kind", s.kind).put("subject", s.key).put("area", area).put("level", level).put("note", ""))
    }
    fun set(area: String, level: String?) = scope.launch { busy = area
        runCatching { setLevel(area, level) }.onSuccess { GToast.show("${subj?.label} · ${areas.optJSONObject(area)?.optString("label") ?: area}: ${level?.let { LV[it] ?: it } ?: "back to default"}") }.onFailure { GToast.show(it.message ?: "Failed") }
        busy = ""; rules.reload() }
    fun subjLabel(r: JSONObject): String { val k = r.optString("subject_kind"); val s = r.optString("subject")
        return when (k) { "department" -> c?.optJSONArray("departments")?.objs()?.firstOrNull { it.optString("key") == s }?.optString("name"); "division" -> c?.optJSONArray("divisions")?.objs()?.firstOrNull { it.optString("key") == s }?.optString("name")
            "role" -> c?.optJSONObject("roles")?.optString(s); else -> null }?.takeIf { it.isNotBlank() } ?: s }
    GPage("Permissions", "Pick who, then tap the access they should have. Changes save at once. Managers always keep full access.", Icons.Rounded.Lock,
        Color(0xFFFF9F0A) to Color(0xFFFF375F), onBack = { if (subj != null) subj = null else nav.back() },
        actions = { if (!canEdit && allowed) GBadge("Read-only", Tone.Warn); GButton("Who has what", small = true) { nav.open("/manage/users") } }) {
        when {
            !allowed -> Column(Modifier.padding(14.dp)) { GCard(Modifier.fillMaxWidth()) { GFaint("Only the dashboard managers or viewers can open this.") } }
            c == null -> if (cat.error != null) GError(cat.error, cat.reload) else GSkeleton(4)
            subj == null -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                item { GSection("1 · Who") { WhoPicker(c) { subj = it } } }
                item {
                    val grouped = all.filter { r -> rq.isBlank() || (r.optString("subject") + " " + subjLabel(r) + " " + (areas.optJSONObject(r.optString("area"))?.optString("label") ?: r.optString("area"))).contains(rq.trim(), true) }
                        .groupBy { it.optString("subject_kind") + "\n" + it.optString("subject") }
                    GSection("All rules", all.size) {
                        GSearch(rq, { rq = it }, "Search rules…", Modifier.fillMaxWidth())
                        if (all.isEmpty()) GFaint("No rules yet — everyone has their role's defaults.")
                        grouped.forEach { (k, rs) -> val (kind, s) = k.split("\n").let { it[0] to it.getOrElse(1) { "" } }
                            GRow(subjLabel(rs[0]), KIND[kind] ?: kind, onClick = { subj = Subj(kind, s, subjLabel(rs[0])) })
                            rs.forEach { r -> Row(Modifier.padding(start = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                                Text(areas.optJSONObject(r.optString("area"))?.optString("label") ?: r.optString("area"), style = G.text(13, color = G.p.text), modifier = Modifier.weight(1f))
                                GBadge(LV[r.optString("level")] ?: r.optString("level"), lvTone(r.optString("level")))
                                if (canEdit) IconButton(onClick = { scope.launch { runCatching { Net.delete("/app/api/admin/rules/${r.optInt("id")}") }.onSuccess { GToast.show("Rule removed") }.onFailure { GToast.show(it.message ?: "Failed") }; rules.reload() } }) {
                                    Icon(Icons.Rounded.Close, "Remove this rule", tint = G.p.muted) }
                            } }
                        }
                    }
                }
                item { Spacer(Modifier.height(80.dp)) }
            }
            else -> {
                val s = subj!!
                val sections = listOf("All") + areas.keys().asSequence().mapNotNull { areas.optJSONObject(it)?.optString("section") }.distinct().toList()
                val list = areas.keys().asSequence().map { it to areas.getJSONObject(it) }.filter { (k, a) -> (sec == "All" || a.optString("section") == sec) && (aq.isBlank() || (a.optString("label") + " " + k + " " + a.optString("section")).contains(aq.trim(), true)) }.toList()
                val n = all.count { it.optString("subject_kind") == s.kind && it.optString("subject") == s.key.lowercase() }
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    item { GCard(Modifier.fillMaxWidth()) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) { Text(s.label, style = G.text(16, FontWeight.Bold, G.p.text)); GFaint("${KIND[s.kind] ?: s.kind}${if (s.sub.isNotBlank()) " · ${s.sub}" else ""} · $n rule${if (n == 1) "" else "s"}") }
                            GButton("Change", small = true) { subj = null }
                        }
                        GFaint(if (s.kind == "user") "“now” shows what they get today and why." else "Default = no rule; the person's own role, department and groups decide.")
                    } }
                    item { GSearch(aq, { aq = it }, "Find a tab, console or feature…", Modifier.fillMaxWidth()) }
                    item { Row(Modifier.horizontalScroll(rememberScrollState())) { GSegmented(sections.map { it to it }, sec) { sec = it } } }
                    list.groupBy { it.second.optString("section") }.forEach { (section, l) ->
                        item(key = "s-$section") {
                            GSection(section, l.size) {
                                if (canEdit) Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                                    GFaint("Whole section:"); listOf("none" to "No access", "read" to "View", "full" to "Full", null to "Default").forEach { (lv, lab) -> GButton(lab, small = true) { bulk = section to lv } } }
                                l.forEach { (k, a) ->
                                    val cur = mine(k)?.optString("level"); val e = eff.value?.optJSONObject(k)
                                    val levels = a.optJSONArray("levels")?.let { x -> (0 until x.length()).map { x.optString(it) } }.orEmpty()
                                    Column(Modifier.fillMaxWidth().padding(vertical = 6.dp).alpha(if (busy == k) .5f else 1f)) {
                                        Text(a.optString("label"), style = G.text(14, FontWeight.SemiBold, G.p.text))
                                        GFaint(k + (e?.let { " · now ${LV[it.optString("level")] ?: it.optString("level")} — ${it.optString("why")}" } ?: ""))
                                        when {
                                            a.optBoolean("locked") -> GBadge("Superadmins only", Tone.Neutral)
                                            canEdit -> Row(Modifier.horizontalScroll(rememberScrollState())) { GSegmented(listOf("" to "Default") + levels.map { it to (LV[it] ?: it) }, cur ?: "") { v -> if (v != (cur ?: "")) set(k, v.ifBlank { null }) } }
                                            else -> GBadge(cur?.let { LV[it] ?: it } ?: "Default", lvTone(cur ?: e?.optString("level") ?: "none"))
                                        }
                                    }
                                }
                            }
                        }
                    }
                    if (list.isEmpty()) item { GCard(Modifier.fillMaxWidth()) { GFaint("Nothing matches.") } }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
    bulk?.let { (section, lv) -> GConfirm("Set the whole “$section” section?", "${subj?.label}: every ${section.lowercase()} item becomes ${lv?.let { LV[it] ?: it } ?: "Default (no rule)"}. Locked items are skipped.", "Apply", danger = lv == "none" || lv == "full", onDismiss = { bulk = null }) {
        bulk = null
        scope.launch {
            areas.keys().asSequence().filter { k -> areas.optJSONObject(k)?.let { a -> a.optString("section") == section && !a.optBoolean("locked") &&
                (lv == null || a.optJSONArray("levels")?.let { x -> (0 until x.length()).any { x.optString(it) == lv } } == true) } == true }.toList().forEach { k -> runCatching { setLevel(k, lv) } }
            GToast.show("Section updated"); rules.reload()
        }
    } }
}

@Composable
private fun WhoPicker(cat: JSONObject, onPick: (Subj) -> Unit) {
    var q by remember { mutableStateOf("") }; var hits by remember { mutableStateOf(listOf<Subj>()) }
    LaunchedEffect(q) {
        delay(if (q.isBlank()) 0 else 160)
        val ql = q.trim().lowercase()
        val local = cat.optJSONArray("divisions")?.objs().orEmpty().filter { ql.isBlank() || (it.optString("name") + " " + it.optString("key")).lowercase().contains(ql) }.map { Subj("division", it.optString("key"), it.optString("name"), "everyone in it") } +
            (cat.optJSONObject("roles")?.let { r -> r.keys().asSequence().filter { k -> ql.isBlank() || (k + " " + r.optString(k)).lowercase().contains(ql) }.map { Subj("role", it, r.optString(it), "role") }.toList() } ?: emptyList())
        hits = runCatching { Net.getObj("/app/api/directory/search?q=" + URLEncoder.encode(q, "UTF-8") + "&limit=10").optJSONArray("items")?.objs().orEmpty()
            .map { Subj(it.optString("kind"), it.optString("key"), it.optString("label"), it.optString("sub")) } }.getOrDefault(emptyList()).plus(local).take(40)
    }
    GSearch(q, { q = it }, "Type a name, group, department, division or role…", Modifier.fillMaxWidth())
    listOf("user", "group", "department", "division", "role").forEach { k ->
        val l = hits.filter { it.kind == k }
        if (l.isNotEmpty()) { Spacer(Modifier.height(6.dp)); Text("${KIND[k]}s", style = G.text(12, FontWeight.SemiBold, G.p.muted)); l.forEach { h -> GRow(h.label, h.sub, onClick = { onPick(h) }) } }
    }
    if (hits.isEmpty()) GFaint("No match.")
    GFaint("Rules for a person win over their groups, which win over their department and division, which win over their role.")
}

/** The original Permissions page (embedded engine page, /app/api/compat/permissions-page?embed=1) full screen in the app. */
@Composable
fun ClassicPermissionsScreen(nav: NativeNav) {
    GPage("Permissions (classic)", "Raise or lower one person's, group's, department's, division's or role's access. Managers always keep full access.", Icons.Rounded.Lock,
        Color(0xFFFF9F0A) to Color(0xFFFF375F), onBack = nav::back, actions = { GButton("Who has what", small = true) { nav.open("/manage/users") } }) {
        if (!canPerms()) Column(Modifier.padding(14.dp)) { GCard(Modifier.fillMaxWidth()) { GFaint("Only the dashboard managers or viewers can open this.") } }
        else DashWebPane(Net.BASE + "/app/api/compat/permissions-page?embed=1", Modifier.fillMaxSize())
    }
}
