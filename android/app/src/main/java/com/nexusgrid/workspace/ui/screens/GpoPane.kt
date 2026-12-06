package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.ApiError
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder

/*
 * Batches 54–55: AD Manager → Group Policy natively (web consoles/ADTools.tsx → GpoManager, LinkRow, Filtering, Rsop, Effective).
 * Same console calls with the person's own AD rights: gpo/list · gpo/detail · gpo/status · gpo/create · gpo/copy · gpo/rename · gpo/delete {confirm}
 * gpo/setting · gpo/setting/remove · gpo/link · gpo/unlink · gpo/linkopts · gpo/filter (GET / POST add|remove) · gpo/rsop?dn · gpo/ou?dn · gpo/block.
 * Untested live (needs a real AD password). 54 = list, details, settings, quick settings, links; 55 = applies to (who), for a person / PC, effective at an OU.
 */
private fun enc(s: String) = URLEncoder.encode(s, "UTF-8")
private fun ou(dn: String) = dn.split(",").filter { it.startsWith("OU=", true) || it.startsWith("CN=", true) }.map { it.substringAfter('=') }.reversed().joinToString(" / ").ifBlank { "Domain root" }

@Composable
internal fun GpoPane(area: String, level: String, onLocked: () -> Unit) {
    val p = G.p; val scope = rememberCoroutineScope()
    val can = level == "modify" || level == "full"
    fun path(r: String) = "/app/api/console/$area/$r"
    var n by remember { mutableIntStateOf(0) }
    var list by remember { mutableStateOf<JSONObject?>(null) }; var err by remember { mutableStateOf<String?>(null) }
    var sel by remember { mutableStateOf("") }; var d by remember { mutableStateOf<JSONObject?>(null) }
    var tab by remember { mutableStateOf("settings") }; var q by remember { mutableStateOf("") }
    var dlg by remember { mutableStateOf<String?>(null) }; val form = remember { mutableStateMapOf<String, String>() }
    suspend fun <T> guarded(b: suspend () -> T): T? = try { b() } catch (e: ApiError) { if (e.code == 423) onLocked() else GToast.show(e.message ?: "Failed"); null } catch (_: Exception) { GToast.show("Can't reach the dashboard."); null }
    LaunchedEffect(n) { try { list = Net.getObj(path("gpo/list")); if (sel.isBlank()) sel = list?.optJSONArray("gpos")?.optJSONObject(0)?.optString("guid") ?: "" } catch (e: ApiError) { if (e.code == 423) onLocked() else err = e.message } catch (_: Exception) { err = "Can't reach the dashboard." } }
    LaunchedEffect(sel, n) { if (sel.isBlank()) return@LaunchedEffect; d = null; d = try { Net.getObj(path("gpo/detail?guid=${enc(sel)}")) } catch (e: Exception) { JSONObject().put("error", e.message ?: "Failed") } }
    fun run(route: String, body: JSONObject, msg: String, after: () -> Unit = {}) = scope.launch { guarded { Net.post(path(route), body) }?.let { GToast.show(msg); n++; after() } }
    val l = list
    when {
        err != null -> { GError(err!!) { err = null; n++ }; return }
        l == null -> { GSkeleton(4); return }
    }
    val gpos = l!!.optJSONArray("gpos")?.objs().orEmpty(); val quick = l.optJSONArray("quick")?.objs().orEmpty()
    val g = gpos.firstOrNull { it.optString("guid") == sel }
    val all = d?.optJSONObject("settings")?.let { s -> s.optJSONArray("machine")?.objs().orEmpty().map { it.put("scope", "machine") } + s.optJSONArray("user")?.objs().orEmpty().map { it.put("scope", "user") } }.orEmpty()
    fun has(qk: JSONObject): Boolean { val keys = qk.optJSONArray("keys")?.let { a -> (0 until a.length()).mapNotNull { a.optJSONArray(it) } }.orEmpty()
        return keys.isNotEmpty() && keys.all { k -> all.any { it.optString("scope") == qk.optString("scope") && it.optString("key").equals(k.optString(0), true) && it.optString("name").equals(k.optString(1), true) } } }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        // ---- the policy list (a picker on the phone)
        item { GSection("Group policies", gpos.size) {
            GSearch(q, { q = it }, "Find a policy…", Modifier.fillMaxWidth())
            Column(Modifier.heightIn(max = 260.dp).verticalScroll(rememberScrollState())) {
                gpos.filter { q.isBlank() || it.optString("name").contains(q.trim(), true) }.forEach { x ->
                    GRow(x.optString("name"), (if ((x.optJSONArray("links")?.length() ?: 0) > 0) "Linked to ${x.optJSONArray("links")!!.length()}" else "Not linked") + (if (x.optBoolean("default")) " · built-in" else ""),
                        onClick = { sel = x.optString("guid"); tab = "settings" },
                        leading = { Icon(if (x.optString("guid") == sel) Icons.Rounded.CheckCircle else Icons.Rounded.Policy, null, tint = if (x.optString("guid") == sel) p.ok else p.ink) },
                        trailing = { Row { if (x.optBoolean("computer_on")) GBadge("PC", Tone.Info); Spacer(Modifier.width(3.dp)); if (x.optBoolean("user_on")) GBadge("User", Tone.Info) } }) }
            }
            if (can) GButton("New policy", small = true, primary = true, icon = Icons.Rounded.Add) { form.clear(); form["name"] = ""; dlg = "create" }
        } }
        if (g == null) { item { GCard(Modifier.fillMaxWidth()) { GFaint("Pick a policy.") } }; return@LazyColumn }
        item { GCard(Modifier.fillMaxWidth()) {
            Text(g.optString("name"), style = G.text(17, FontWeight.Bold, p.text)); GFaint("${g.optString("guid")} · changed ${g.optString("changed").replace('T', ' ')}")
            GSwitch("Computer settings on", g.optBoolean("computer_on"), enabled = can) { v -> run("gpo/status", JSONObject().put("guid", g.optString("guid")).put("computer_on", v).put("user_on", g.optBoolean("user_on")), "Computer settings ${if (v) "on" else "off"}") }
            GSwitch("User settings on", g.optBoolean("user_on"), enabled = can) { v -> run("gpo/status", JSONObject().put("guid", g.optString("guid")).put("user_on", v).put("computer_on", g.optBoolean("computer_on")), "User settings ${if (v) "on" else "off"}") }
            if (can) Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                GButton("Duplicate", small = true, icon = Icons.Rounded.ContentCopy) { form.clear(); form["name"] = "${g.optString("name")} (copy)"; dlg = "copy" }
                if (!g.optBoolean("default")) { GButton("Rename", small = true, icon = Icons.Rounded.Edit) { form.clear(); form["name"] = g.optString("name"); dlg = "rename" }
                    GButton("Delete", small = true, icon = Icons.Rounded.Delete) { form.clear(); form["confirm"] = ""; dlg = "delete" } }
            }
        } }
        item { Row(Modifier.horizontalScroll(rememberScrollState())) { GSegmented(listOf("settings" to "Settings · ${all.size}", "quick" to "Quick · ${quick.count { has(it) }}", "links" to "Where it applies · ${g.optJSONArray("links")?.length() ?: 0}",
            "filter" to "Applies to (who)", "effective" to "Effective at an OU", "rsop" to "For a person / PC", "raw" to "Other files"), tab) { tab = it } } }
        val dd = d
        when {
            dd == null -> item { GSkeleton(2) }
            dd.has("error") -> item { GError(dd.optString("error")) }
            tab == "settings" -> item { GSection("Registry settings", all.size) {
                if (can) GButton("Add a setting", small = true, icon = Icons.Rounded.Add) { form.clear(); form.putAll(mapOf("scope" to "machine", "key" to "", "name" to "", "type" to "REG_DWORD", "data" to "")); dlg = "custom" }
                if (all.isEmpty()) GFaint("No registry settings yet — try Quick settings.")
                all.forEach { s -> GRow(s.optString("name"), "${if (s.optString("scope") == "machine") "Computer" else "User"} · ${s.optString("key")} · ${s.optString("type")} = ${s.opt("data") ?: s.opt("value") ?: ""}",
                    trailing = { if (can) IconButton(onClick = { run("gpo/setting/remove", JSONObject().put("guid", g.optString("guid")).put("scope", s.optString("scope")).put("key", s.optString("key")).put("name", s.optString("name")), "Setting removed") }) { Icon(Icons.Rounded.Delete, "Remove", tint = p.muted) } }) }
            } }
            tab == "quick" -> items(quick) { qk -> val on = has(qk)
                GCard(Modifier.fillMaxWidth()) {
                    GSwitch(qk.optString("title"), on, enabled = can) { v ->
                        if (v) { val prm = qk.optJSONObject("param"); if (prm != null) { form.clear(); form.putAll(mapOf("quick" to qk.optString("id"), "param" to prm.optString("default"), "label" to prm.optString("label"), "title" to qk.optString("title"))); dlg = "quick" }
                            else run("gpo/setting", JSONObject().put("guid", g.optString("guid")).put("quick", qk.optString("id")), "${qk.optString("title")} — on") }
                        else scope.launch { qk.optJSONArray("keys")?.let { a -> (0 until a.length()).mapNotNull { a.optJSONArray(it) }.forEach { k ->
                            guarded { Net.post(path("gpo/setting/remove"), JSONObject().put("guid", g.optString("guid")).put("scope", qk.optString("scope")).put("key", k.optString(0)).put("name", k.optString(1))) } } }
                            GToast.show("${qk.optString("title")} — off"); n++ }
                    }
                    GFaint(qk.optString("desc")); Row { GBadge(if (qk.optString("scope") == "user") "User" else "Computer"); qk.optJSONObject("param")?.let { Spacer(Modifier.width(4.dp)); GBadge(it.optString("label")) } }
                }
            }
            tab == "links" -> item { GSection("Linked to") {
                if (can) GButton("Link to a folder", small = true, icon = Icons.Rounded.Add) { form.clear(); form["dn"] = ""; dlg = "link" }
                val links = g.optJSONArray("links")?.objs().orEmpty()
                if (links.isEmpty()) GFaint("Not linked anywhere — it does nothing until it is linked to an OU or the domain.")
                links.forEach { lk -> Column(Modifier.padding(vertical = 6.dp)) {
                    Text(ou(lk.optString("dn")), style = G.text(14, FontWeight.SemiBold, p.text))
                    GSwitch("Enabled", lk.opt("enabled") != false, enabled = can) { v -> run("gpo/linkopts", JSONObject().put("guid", g.optString("guid")).put("dn", lk.optString("dn")).put("enabled", v), "Link ${if (v) "enabled" else "disabled"}") }
                    GSwitch("Enforced", lk.optBoolean("enforced"), enabled = can) { v -> run("gpo/linkopts", JSONObject().put("guid", g.optString("guid")).put("dn", lk.optString("dn")).put("enforced", v), "Enforced ${if (v) "on" else "off"}") }
                    if (can) GButton("Unlink", small = true, icon = Icons.Rounded.LinkOff) { run("gpo/unlink", JSONObject().put("guid", g.optString("guid")).put("dn", lk.optString("dn")), "Unlinked") }
                } }
            } }
            tab == "filter" -> item { GpoFilter(area, g.optString("guid"), can, onLocked) }
            tab == "rsop" -> item { GpoRsop(area, onLocked) }
            tab == "effective" -> item { GpoEffective(area, can, onLocked) }
            else -> item { GSection("Other files") {
                dd.optJSONArray("prefs")?.objs().orEmpty().forEach { pr -> GRow(pr.optString("name"), "${pr.optString("scope")} · ${pr.optString("kind")} · ${pr.optString("detail")}") }
                dd.optJSONArray("other")?.strs().orEmpty().forEach { o -> Text(o, style = G.text(11, color = p.text).copy(fontFamily = FontFamily.Monospace)) }
                GFaint("${dd.optJSONArray("files")?.length() ?: 0} files in SYSVOL.")
            } }
        }
        item { Spacer(Modifier.height(60.dp)) }
    }
    // ---- dialogs (same as the web Modal)
    dlg?.let { k -> val title = mapOf("create" to "New policy", "copy" to "Duplicate policy", "rename" to "Rename policy", "delete" to "Delete policy", "custom" to "Add a registry setting", "quick" to (form["title"] ?: ""), "link" to "Link to a folder")[k] ?: ""
        GDialog(title, { dlg = null }, footer = {
            GButton("Cancel") { dlg = null }
            GButton(if (k == "delete") "Delete" else "Save", primary = k != "delete") {
                val guid = g?.optString("guid") ?: ""
                when (k) {
                    "create" -> run("gpo/create", JSONObject().put("name", form["name"]).apply { form["link"]?.takeIf { it.isNotBlank() }?.let { put("link", it) } }, "Policy created") { dlg = null }
                    "copy" -> run("gpo/copy", JSONObject().put("guid", guid).put("name", form["name"]), "Duplicated — settings copied; link it where it should apply") { dlg = null }
                    "rename" -> run("gpo/rename", JSONObject().put("guid", guid).put("name", form["name"]), "Renamed") { dlg = null }
                    "delete" -> if (form["confirm"] == g?.optString("name")) run("gpo/delete", JSONObject().put("guid", guid).put("confirm", form["confirm"]), "Policy deleted") { dlg = null; sel = "" } else GToast.show("Type the policy name exactly")
                    "custom" -> run("gpo/setting", JSONObject().put("guid", guid).put("scope", form["scope"]).put("key", form["key"]).put("name", form["name"]).put("type", form["type"]).put("data", form["data"]), "Setting added") { dlg = null }
                    "quick" -> run("gpo/setting", JSONObject().put("guid", guid).put("quick", form["quick"]).put("param", form["param"]), "${form["title"]} — on") { dlg = null }
                    else -> if (form["dn"].isNullOrBlank()) GToast.show("Pick a folder") else run("gpo/link", JSONObject().put("guid", guid).put("dn", form["dn"]), "Linked") { dlg = null }
                }
            }
        }) {
            when (k) {
                "create", "rename", "copy" -> { if (k == "copy") GFaint("Copies the registry (Administrative Template) settings and the on/off state. The copy isn't linked anywhere until you link it.")
                    GField("Name", form["name"] ?: "", { form["name"] = it }); if (k == "create") OuPick(area, form["link"] ?: "", "Link it to (optional)") { form["link"] = it } }
                "delete" -> { Text("Deleting removes ${g?.optString("name")} and all its links. Type its name to confirm.", style = G.text(14, color = p.text)); SecretField(form["confirm"] ?: "", { form["confirm"] = it }, g?.optString("name") ?: "", secret = false) }
                "quick" -> GField(form["label"] ?: "Value", form["param"] ?: "", { form["param"] = it })
                "link" -> OuPick(area, form["dn"] ?: "", "Folder (OU)") { form["dn"] = it }
                else -> { GSegmented(listOf("machine" to "Computer", "user" to "User"), form["scope"] ?: "machine") { form["scope"] = it }
                    GField("Key", form["key"] ?: "", { form["key"] = it }, "Software\\Policies\\Microsoft\\Windows\\…"); GField("Value name", form["name"] ?: "", { form["name"] = it })
                    GChoice("Type", listOf("REG_DWORD", "REG_SZ", "REG_EXPAND_SZ", "REG_QWORD", "REG_MULTI_SZ").map { it to it }, form["type"] ?: "REG_DWORD") { form["type"] = it }
                    GField("Data", form["data"] ?: "", { form["data"] = it }) }
            }
        }
    }
}

/** Folder (OU) picker: search the AD tree (web OuPicker). */
@Composable
private fun OuPick(area: String, value: String, label: String, onPick: (String) -> Unit) {
    val p = G.p; var q by remember { mutableStateOf("") }
    val nodes = rememberLoad(area) { Net.getObj("/app/api/console/$area/tree").let { t -> listOf(t.optString("root")) + t.optJSONArray("nodes")?.objs().orEmpty().filter { it.optString("kind") in setOf("ou", "container") }.map { it.optString("dn") } } }
    Text(label, style = G.text(12, FontWeight.SemiBold, p.muted)); Text(if (value.isBlank()) "— none —" else ou(value), style = G.text(14, FontWeight.SemiBold, p.text))
    GSearch(q, { q = it }, "Type to search folders…", Modifier.fillMaxWidth())
    Column(Modifier.heightIn(max = 220.dp).verticalScroll(rememberScrollState())) {
        nodes.value.orEmpty().filter { q.isBlank() || ou(it).contains(q.trim(), true) }.take(40).forEach { dn -> GRow(ou(dn), onClick = { onPick(dn) }, leading = { Icon(if (dn == value) Icons.Rounded.CheckCircle else Icons.Rounded.Folder, null, tint = if (dn == value) p.ok else p.warn) }) }
        if (nodes.value == null) GSkeleton(1)
    }
}

/** Search users / groups / computers in AD (for filtering and RSOP). */
@Composable
private fun AdSearch(area: String, kinds: Set<String>, placeholder: String, onPick: (JSONObject) -> Unit) {
    var q by remember { mutableStateOf("") }; var sug by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
    LaunchedEffect(q) { if (q.trim().length < 2) { sug = emptyList(); return@LaunchedEffect }; delay(250)
        sug = runCatching { Net.getObj("/app/api/console/$area/list?q=${enc(q.trim())}&sub=1").optJSONArray("items")?.objs().orEmpty().filter { it.optString("kind") in kinds }.take(8) }.getOrDefault(emptyList()) }
    GSearch(q, { q = it }, placeholder, Modifier.fillMaxWidth())
    sug.forEach { x -> GRow(x.optString("display").ifBlank { x.optString("name") }, "${x.optString("kind")} · ${x.optString("sam")}", onClick = { onPick(x); q = ""; sug = emptyList() },
        leading = { Icon(when (x.optString("kind")) { "group" -> Icons.Rounded.Group; "computer" -> Icons.Rounded.Laptop; else -> Icons.Rounded.Person }, null, tint = G.p.ink) }) }
}

/** Batch 55: security filtering — who receives the policy. */
@Composable
private fun GpoFilter(area: String, guid: String, can: Boolean, onLocked: () -> Unit) {
    val p = G.p; val scope = rememberCoroutineScope()
    var r by remember(guid) { mutableStateOf<JSONObject?>(null) }; var busy by remember { mutableStateOf(false) }
    LaunchedEffect(guid) { r = try { Net.getObj("/app/api/console/$area/gpo/filter?guid=${enc(guid)}") } catch (e: ApiError) { if (e.code == 423) onLocked(); JSONObject().put("error", e.message) } catch (e: Exception) { JSONObject().put("error", e.message) } }
    fun change(body: JSONObject, msg: String) { busy = true; scope.launch { try { r = Net.post("/app/api/console/$area/gpo/filter", body.put("guid", guid)); GToast.show(msg) } catch (e: ApiError) { if (e.code == 423) onLocked() else GToast.show(e.message ?: "Failed") } catch (_: Exception) { GToast.show("Failed") }; busy = false } }
    GSection("Applies to") {
        GFaint("Security filtering — only these users, groups and computers receive the policy (where it's linked).")
        val x = r
        when {
            x == null -> GSkeleton(1)
            x.has("error") -> Text(x.optString("error"), style = G.text(13, color = p.crit))
            else -> { val list = x.optJSONArray("applies_to")?.objs().orEmpty()
                if (list.isEmpty()) Text("Nobody receives this policy right now.", style = G.text(13, color = p.crit))
                list.forEach { e -> GRow(e.optString("name"), e.optString("sid"), trailing = { if (can) GButton("Remove", small = true) { if (!busy) change(JSONObject().put("remove", e.optString("sid")), "${e.optString("name")} removed") } }) }
                if (can) { Spacer(Modifier.height(6.dp)); AdSearch(area, setOf("group", "user", "computer"), "Add a group, user or computer…") { o -> change(JSONObject().put("add", o.optString("dn")), "Now applies to ${o.optString("name")}") }
                    GFaint("Tip: to aim a policy at one group only, add that group, then remove Authenticated Users (it keeps read access, as Windows requires).") }
            }
        }
    }
}

/** Batch 55: which policies reach one person or computer. */
@Composable
private fun GpoRsop(area: String, onLocked: () -> Unit) {
    val p = G.p; val scope = rememberCoroutineScope()
    var who by remember { mutableStateOf<JSONObject?>(null) }; var r by remember { mutableStateOf<JSONObject?>(null) }
    GSection("Which policies apply to…") {
        AdSearch(area, setOf("user", "computer"), "Type a person's or computer's name") { x -> who = x; r = null
            scope.launch { r = try { Net.getObj("/app/api/console/$area/gpo/rsop?dn=${enc(x.optString("dn"))}") } catch (e: ApiError) { if (e.code == 423) onLocked(); JSONObject().put("error", e.message) } catch (e: Exception) { JSONObject().put("error", e.message) } } }
        who?.let { w -> Text("${w.optString("display").ifBlank { w.optString("name") }} · in ${ou(w.optString("dn").substringAfter(','))}", style = G.text(14, FontWeight.Bold, p.text), modifier = Modifier.padding(top = 6.dp))
            val x = r
            when { x == null -> GSkeleton(1); x.has("error") -> Text(x.optString("error"), style = G.text(13, color = p.crit))
                else -> { val pol = x.optJSONArray("policies")?.objs().orEmpty(); if (pol.isEmpty()) GFaint("No policies reach this object.")
                    pol.forEachIndexed { i, e -> GRow("${i + 1}. ${e.optString("name")}", "linked at ${e.optString("from")}", trailing = { Row { if (e.optBoolean("enforced")) { GBadge("Enforced", Tone.Warn); Spacer(Modifier.width(3.dp)) }
                        GBadge(e.optString("result"), if (e.optString("result").startsWith("applies")) Tone.Ok else Tone.Neutral) } }) } } } }
    }
}

/** Batch 55: what applies at a folder (OU), highest priority first, and block inheritance. */
@Composable
private fun GpoEffective(area: String, can: Boolean, onLocked: () -> Unit) {
    val p = G.p; val scope = rememberCoroutineScope()
    var dn by remember { mutableStateOf("") }; var r by remember { mutableStateOf<JSONObject?>(null) }; var n by remember { mutableIntStateOf(0) }
    LaunchedEffect(dn, n) { if (dn.isBlank()) return@LaunchedEffect; r = null
        r = try { Net.getObj("/app/api/console/$area/gpo/ou?dn=${enc(dn)}") } catch (e: ApiError) { if (e.code == 423) onLocked(); JSONObject().put("error", e.message) } catch (e: Exception) { JSONObject().put("error", e.message) } }
    GSection("Effective at an OU") {
        OuPick(area, dn, "Show what applies at") { dn = it }
        val x = r
        when { dn.isBlank() -> GFaint("Pick a folder to see which policies apply there — the one that wins is listed first.")
            x == null -> GSkeleton(1); x.has("error") -> Text(x.optString("error"), style = G.text(13, color = p.crit))
            else -> {
                GSwitch("Block inheritance here", x.optBoolean("block"), enabled = can) { v -> scope.launch { try { Net.post("/app/api/console/$area/gpo/block", JSONObject().put("dn", dn).put("block", v)); GToast.show(if (v) "Inheritance blocked" else "Inheritance restored"); n++ }
                    catch (e: ApiError) { if (e.code == 423) onLocked() else GToast.show(e.message ?: "Failed") } catch (_: Exception) { GToast.show("Failed") } } }
                Text("Applied here · highest priority first", style = G.text(13, FontWeight.Bold, p.text))
                val eff = x.optJSONArray("effective")?.objs().orEmpty(); if (eff.isEmpty()) GFaint("No policies apply here.")
                eff.forEachIndexed { i, e -> GRow("${i + 1}. ${e.optString("name")}", "from ${ou(e.optString("from").ifBlank { e.optString("dn") })}", trailing = { Row {
                    if (e.optBoolean("enforced")) GBadge("Enforced", Tone.Warn); if (e.opt("enabled") == false) { Spacer(Modifier.width(3.dp)); GBadge("Link off") } } }) }
                x.optString("blocked_at").takeIf { it.isNotBlank() && it != "null" }?.let { GFaint("Inheritance is blocked at ${ou(it)}.") }
            } }
    }
}
