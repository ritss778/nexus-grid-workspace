package com.nexusgrid.workspace.ui.screens

import android.net.Uri
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.ApiError
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

/*
 * Batch 61: Access groups natively (web pages/admin/AccessGroups.tsx, API /api/access-groups + the AD console). One AD group per access level
 * for every console / page / feature: status (how many exist), create the missing ones (OU + groups, confirmed), search, section filter,
 * tap a level to see its members, add (directory search) or remove people. AD writes ask for the unlock password like the web (423 → UnlockCard).
 */
private val TIER = mapOf("read" to ("Read only" to "Open and look — no changes"),
    "modify" to ("Interact" to "Everyday actions — delete, wipe, reboot and power-off blocked"),
    "full" to ("Modify" to "Everything, including delete, wipe, reboot and power off"))
private fun tierName(g: JSONObject, n: Int) = if (n == 1) (if (g.optString("level") == "full") "Access (full)" else "Access") else TIER[g.optString("level")]?.first ?: g.optString("level")
private fun tierTone(l: String) = when (l) { "full" -> Tone.Crit; "modify" -> Tone.Warn; else -> Tone.Info }

@Composable
fun AccessGroupsScreen(nav: NativeNav) {
    val scope = rememberCoroutineScope()
    val d = rememberLoad { Net.getObj("/app/api/access-groups") }
    var q by remember { mutableStateOf("") }; var sec by remember { mutableStateOf("all") }
    var open by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf<String?>(null) }
    var unlock by remember { mutableStateOf<CompletableDeferred<Boolean>?>(null) }
    var askCreate by remember { mutableStateOf(false) }

    suspend fun ad(route: String, body: JSONObject): JSONObject = try { Net.post("/app/api/console/ad/$route", body) } catch (e: ApiError) {
        if (e.code != 423) throw e
        val w = CompletableDeferred<Boolean>(); unlock = w
        if (!w.await()) throw Exception("Cancelled")
        Net.post("/app/api/console/ad/$route", body)
    }
    suspend fun resync() { runCatching { Net.post("/app/api/admin/sync") }; runCatching { Net.post("/app/api/access-groups/rules") }; d.reload() }

    GPage("Access groups", "One AD group per access level for every control centre, page and feature", Icons.Outlined.Key,
        Color(0xFFF59E0B) to Color(0xFFEF4444), onBack = nav::back) {
        val v = d.value
        when {
            v == null && d.error != null -> GError(d.error, d.reload)
            v == null -> GSkeleton(6)
            else -> {
                val all = v.optJSONArray("items")?.objs().orEmpty()
                val sections = all.map { it.optString("section") }.distinct()
                val f = q.trim().lowercase()
                val items = all.filter { i -> (sec == "all" || i.optString("section") == sec) && (f.isBlank() || i.optString("label").lowercase().contains(f) || i.optString("area").contains(f) ||
                    i.optJSONArray("groups")?.objs().orEmpty().any { g -> g.optString("name").lowercase().contains(f) || g.optJSONArray("members")?.objs().orEmpty().any { m -> m.optString("name").lowercase().contains(f) || m.optString("username").contains(f) } }) }
                val missing = v.optInt("total") - v.optInt("existing")
                LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    item {
                        GCard {
                            Text("${v.optInt("existing")} of ${v.optInt("total")} groups exist in AD", style = G.text(15, FontWeight.SemiBold, G.p.text))
                            GFaint("In ${v.optString("ou")}. Groups only ever add access; a rule for one person still overrides, and " +
                                (v.optJSONArray("superadmin_only")?.let { a -> (0 until a.length()).joinToString { a.optString(it) } } ?: "") + " stay superadmin-only.")
                            busy?.let { GBadge(it, Tone.Info) }
                            if (missing > 0 && v.optBoolean("can_write_ad")) GButton("Create $missing missing group${if (missing > 1) "s" else ""}", primary = true, icon = Icons.Outlined.Add) { if (busy == null) askCreate = true }
                        }
                    }
                    item { Column { TIER.forEach { (k, t) -> GRow(t.first, t.second, trailing = { GBadge(k, tierTone(k)) }) } } }
                    item {
                        GSearch(q, { q = it }, "Find a console, page, group or person…")
                        Spacer(Modifier.height(6.dp))
                        GChoice("Section", listOf("all" to "All") + sections.map { it to it }, sec) { sec = it }
                    }
                    items(items, key = { it.optString("area") }) { i ->
                        val groups = i.optJSONArray("groups")?.objs().orEmpty()
                        GCard {
                            GRow(i.optString("label"), i.optString("section") + " · " + i.optString("area"))
                            groups.forEach { g ->
                                val ms = g.optJSONArray("members")?.objs().orEmpty()
                                GRow(tierName(g, groups.size), if (g.optBoolean("exists")) "${ms.size} ${if (ms.size == 1) "person" else "people"}" else "not created",
                                    onClick = { open = if (open == g.optString("name")) null else g.optString("name") },
                                    trailing = { GBadge(g.optString("level"), tierTone(g.optString("level"))) })
                                if (open == g.optString("name")) Members(g, i.optString("label") + " · " + tierName(g, groups.size), busy != null) { add, remove ->
                                    try { ad("group/members", JSONObject().put("dn", g.optString("dn")).put("add", JSONArray(add)).put("remove", JSONArray(remove)))
                                        GToast.show(if (add.isNotEmpty()) "Added — access applies within a minute" else "Removed"); resync() }
                                    catch (e: Exception) { GToast.show(e.message ?: "Failed") }
                                }
                            }
                        }
                    }
                }
                if (askCreate) GConfirm("Create AD security groups", "Create $missing security groups in Active Directory under ${v.optString("ou")}? They start empty, so nobody's access changes until you add people.",
                    "Create", onDismiss = { askCreate = false }) {
                    askCreate = false
                    val todo = all.flatMap { it.optJSONArray("groups")?.objs().orEmpty() }.filter { !it.optBoolean("exists") }
                    scope.launch {
                        try {
                            busy = "OU ${v.optString("ou_name")}"
                            try { ad("ou/create", JSONObject().put("parent", v.optString("parent")).put("name", v.optString("ou_name"))
                                .put("description", "NEXUS-GRID dashboard access groups — add people to grant access (managed from Manage → Access groups)")) }
                            catch (e: Exception) { if (e.message?.contains("already exists", true) != true) throw e }
                            var made = 0; var skipped = 0
                            todo.forEachIndexed { n, g ->
                                busy = "${g.optString("name")} · ${n + 1}/${todo.size}"
                                try { ad("group/create", JSONObject().put("ou", v.optString("ou")).put("name", g.optString("name")).put("sam", g.optString("name"))
                                    .put("scope", "global").put("type", "security").put("description", g.optString("description"))); made++ }
                                catch (e: Exception) { if (e.message?.contains("already exists", true) == true) skipped++ else throw e }
                            }
                            GToast.show("$made groups created" + if (skipped > 0) ", $skipped already existed" else "")
                        } catch (e: Exception) { GToast.show(e.message ?: "Failed") }
                        finally { busy = "Reading AD again…"; resync(); busy = null }
                    }
                }
            }
        }
    }
    unlock?.let { w -> GDialog("Unlock Active Directory", { w.complete(false); unlock = null }, footer = { GButton("Cancel", small = true) { w.complete(false); unlock = null } }) {
        UnlockCard("AD Manager") { w.complete(true); unlock = null } } }
}

@Composable
private fun Members(g: JSONObject, title: String, busy: Boolean, change: suspend (List<String>, List<String>) -> Unit) {
    val scope = rememberCoroutineScope()
    var q by remember { mutableStateOf("") }; var hits by remember { mutableStateOf<List<JSONObject>>(emptyList()) }; var work by remember { mutableStateOf(false) }
    var ask by remember { mutableStateOf<JSONObject?>(null) }
    LaunchedEffect(q) {
        if (q.trim().length < 2) { hits = emptyList(); return@LaunchedEffect }
        delay(220)
        hits = runCatching { JSONArray(Net.get("/app/api/access-groups/people?q=" + Uri.encode(q.trim()))).objs() }.getOrDefault(emptyList())
    }
    val members = g.optJSONArray("members")?.objs().orEmpty()
    val have = members.map { it.optString("username") }.toSet()
    fun run(add: List<String>, remove: List<String>) { work = true; scope.launch { try { change(add, remove); q = ""; hits = emptyList() } finally { work = false } } }
    Column(Modifier.padding(start = 8.dp, top = 4.dp, bottom = 8.dp)) {
        GFaint("$title · ${g.optString("name")}")
        if (!g.optBoolean("exists")) { GFaint("This group isn't in AD yet — use “Create missing groups” above."); return@Column }
        GSearch(q, { if (!busy && !work) q = it }, "Add a person — type a name or login…")
        hits.forEach { h -> val inn = h.optString("username") in have
            GRow(h.optString("name"), h.optString("username") + (h.optString("title").takeIf { it.isNotBlank() }?.let { " · $it" } ?: "") + (if (!h.optBoolean("enabled", true)) " · disabled" else "") + (if (inn) " · already in" else ""),
                onClick = if (inn || work) null else ({ run(listOf(h.optString("dn")), emptyList()) }), trailing = { if (!inn) GBadge("Add", Tone.Ok) }) }
        if (members.isEmpty()) GFaint("Nobody in this group yet.")
        members.forEach { m -> GRow(m.optString("name"), m.optString("username") + (m.optString("title").takeIf { it.isNotBlank() }?.let { " · $it" } ?: "") + if (!m.optBoolean("enabled", true)) " · disabled" else "",
            trailing = { GButton("Remove", small = true) { if (!work) ask = m } }) }
    }
    ask?.let { m -> GConfirm("Remove ${m.optString("name")}?", "They lose this access within a minute.", "Remove", danger = true, onDismiss = { ask = null }) {
        ask = null; work = true
        scope.launch { try { val dn = Net.getObj("/app/api/access-groups/dn/" + Uri.encode(m.optString("username"))).optString("dn"); if (dn.isNotBlank()) change(emptyList(), listOf(dn)) } catch (e: Exception) { GToast.show(e.message ?: "Failed") } finally { work = false } }
    } }
}
