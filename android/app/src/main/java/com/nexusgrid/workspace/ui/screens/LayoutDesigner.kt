package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder

/*
 * Batch 56: the department designer natively (web pages/admin/Admin.tsx → Layouts). GET /api/admin/catalog (departments, divisions, roles, groups),
 * GET /api/admin/layouts, PUT /api/admin/layouts/{kind}/{scope|-} {name, data}, DELETE to inherit again. A design sets, field by field: the look
 * (style, accent colours, wallpaper, lock), Home panels, the greeting line, and the tabs with their card groups (drag-and-drop on the web = ▲▼ here).
 */
private val PANELS = listOf("for-you" to "For you", "tasks" to "My tasks", "cctv" to "CCTV motion", "health" to "Estate health", "guests" to "Busiest guests", "traffic" to "Internet traffic", "speedtest" to "Speed test", "kpis" to "Key numbers")
private val SWATCH = listOf("#64d2ff" to "#5e5ce6", "#30d158" to "#00a86b", "#ff9f0a" to "#ff6a3d", "#bf5af2" to "#5e5ce6", "#ff6ad5" to "#bf5af2", "#ff6961" to "#ff9f0a", "#ffd60a" to "#30d158", "#5ef0e0" to "#0a84ff")

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun LayoutDesigner(canEdit: Boolean, onClose: () -> Unit) {
    val p = G.p; val scope = rememberCoroutineScope()
    val cat = rememberLoad { Net.getObj("/app/api/admin/catalog") }
    var rows by remember { mutableStateOf<List<JSONObject>>(emptyList()) }; var n by remember { mutableIntStateOf(0) }
    LaunchedEffect(n) { runCatching { rows = JSONArray(Net.get("/app/api/admin/layouts")).objs() }.onFailure { GToast.show(it.message ?: "Failed") } }
    var kind by remember { mutableStateOf("department") }; var sc by remember { mutableStateOf("management") }
    val cur = rows.firstOrNull { it.optString("scope_kind") == kind && it.optString("scope") == sc }
    var draft by remember { mutableStateOf(JSONObject()) }
    LaunchedEffect(cur?.optString("updated_at"), kind, sc) { draft = JSONObject((cur?.optJSONObject("data") ?: JSONObject()).toString()) }
    fun edit(f: JSONObject.() -> Unit) { draft = JSONObject(draft.toString()).apply(f) }
    val templates = rows.filter { (it.optJSONObject("data")?.optJSONArray("tabs")?.length() ?: 0) > 0 }
    val allTabs = remember(rows) { val m = LinkedHashMap<String, JSONObject>(); templates.forEach { r -> r.optJSONObject("data")!!.optJSONArray("tabs")!!.objs().forEach { t -> m.putIfAbsent(t.optString("key"), t) } }; m.values.toList() }
    val c = cat.value
    val opts = when (kind) {
        "department" -> c?.optJSONArray("departments")?.objs().orEmpty().map { it.optString("key") to "${it.optString("name")} (${it.optInt("members")})" }
        "division" -> c?.optJSONArray("divisions")?.objs().orEmpty().map { it.optString("key") to it.optString("name") }
        "role" -> c?.optJSONObject("roles")?.let { o -> o.keys().asSequence().map { it to o.optString(it) }.toList() }.orEmpty()
        "group" -> c?.optJSONArray("groups")?.strs().orEmpty().map { it.lowercase() to it }
        else -> emptyList()
    }
    GDialogFull("Design · ${if (kind == "default") "everyone" else "$kind ${sc.ifBlank { "…" }}"}", onClose) {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            item { GSection("Design for") {
                Row(Modifier.horizontalScroll(rememberScrollState())) { GSegmented(listOf("department", "division", "role", "group", "user", "default").map { it to if (it == "default") "everyone" else it }, kind) { kind = it; sc = "" } }
                if (kind != "default") { Spacer(Modifier.height(6.dp))
                    if (kind == "user" || opts.isEmpty()) GField("User name", sc, { sc = it.lowercase().trim() })
                    else { var q by remember(kind) { mutableStateOf("") }
                        GSearch(q, { q = it }, "Find…", Modifier.fillMaxWidth())
                        Column(Modifier.heightIn(max = 200.dp).verticalScrollable2()) { opts.filter { q.isBlank() || it.second.contains(q.trim(), true) }.forEach { (k, l) ->
                            GRow(l, onClick = { sc = k }, leading = { Icon(if (k == sc) Icons.Outlined.CheckCircle else Icons.Outlined.RadioButtonUnchecked, null, tint = if (k == sc) p.ok else p.muted) }) } } } }
                GFaint(cur?.let { "Saved by ${it.optString("updated_by")} · ${agoAny(it.opt("updated_at"))}" } ?: "No design yet — everything inherits.")
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    rows.forEach { r -> GButton(r.optString("scope_kind") + (r.optString("scope").takeIf { it.isNotBlank() }?.let { ": $it" } ?: ""), small = true) { kind = r.optString("scope_kind"); sc = r.optString("scope") } } }
            } }
            if (kind == "default" || sc.isNotBlank()) {
                // ---- look
                item { GSection("Look") {
                    GSwitch("Set a look here", draft.has("theme")) { on -> edit { if (on) put("theme", JSONObject().put("style", "android")) else remove("theme") } }
                    draft.optJSONObject("theme")?.let { th ->
                        GChoice("Style", listOf("ios" to "iOS — Liquid Glass", "android" to "Android 17 — Material 3 Expressive"), if (th.optString("style") == "ios") "ios" else "android") { v -> edit { optJSONObject("theme")!!.put("style", v) } }
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            SWATCH.forEach { (a, b) ->
                                Box(Modifier.size(48.dp).clip(CircleShape).clickable { edit { optJSONObject("theme")!!.put("accent", a).put("accent2", b) } }, contentAlignment = Alignment.Center) {
                                    Box(Modifier.size(36.dp).clip(CircleShape).background(Brush.linearGradient(listOf(col(b, p.accent2), col(a, p.accent))))
                                        .border(3.dp, if (th.optString("accent") == a) p.text else Color.Transparent, CircleShape))
                                }
                            } }
                        GField("Own colours (#rrggbb, #rrggbb)", listOf(th.optString("accent"), th.optString("accent2")).filter { it.isNotBlank() }.joinToString(", "), { v -> val parts = v.split(',').map { it.trim() }
                            edit { val t = optJSONObject("theme")!!; parts.getOrNull(0)?.takeIf { Regex("^#[0-9a-fA-F]{6}$").matches(it) }?.let { t.put("accent", it) }; parts.getOrNull(1)?.takeIf { Regex("^#[0-9a-fA-F]{6}$").matches(it) }?.let { t.put("accent2", it) } } })
                        GField("Wallpaper (living, or url:https://… picture)", th.optString("wallpaper"), { v -> edit { optJSONObject("theme")!!.apply { if (v.isBlank()) remove("wallpaper") else put("wallpaper", v) } } }, "living")
                        GSwitch("Lock it — people in this $kind cannot change their theme", th.optBoolean("lock")) { v -> edit { optJSONObject("theme")!!.put("lock", v) } }
                        Box(Modifier.fillMaxWidth().height(48.dp).clip(RoundedCornerShape(14.dp)).background(Brush.linearGradient(listOf(col(th.optString("accent2"), Color(0xFF5E5CE6)), col(th.optString("accent"), Color(0xFF64D2FF))))))
                    } ?: GFaint("Inherits the look.")
                } }
                // ---- Home
                item { GSection("Home") {
                    GSwitch("Set Home panels here", draft.has("home_panels")) { on -> edit { if (on) put("home_panels", JSONArray(listOf("for-you", "tasks"))) else remove("home_panels") } }
                    draft.optJSONArray("home_panels")?.strs()?.let { cur2 -> MultiChips(PANELS, cur2) { k -> edit { put("home_panels", JSONArray(if (k in cur2) cur2 - k else cur2 + k)) } }
                        GFaint("Panels that need a permission (CCTV, estate numbers, alerts) only show to people who have it.") } ?: GFaint("Inherits Home panels.")
                    GField("Greeting line (empty = inherit)", draft.optString("greeting"), { v -> edit { if (v.isBlank()) remove("greeting") else put("greeting", v) } })
                } }
                // ---- tabs & cards
                item { GSection("Tabs & cards") {
                    GSwitch("Set tabs here", draft.has("tabs")) { on -> edit { if (on) put("tabs", JSONArray()) else remove("tabs") } }
                    if (draft.has("tabs")) {
                        Text("Start from", style = G.text(12, FontWeight.SemiBold, p.muted))
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            templates.forEach { r -> GButton(r.optString("name").ifBlank { "${r.optString("scope_kind")} ${r.optString("scope")}" }, small = true) { edit { put("tabs", JSONArray(r.optJSONObject("data")!!.optJSONArray("tabs")!!.toString())) } } } }
                    } else GFaint("Inherits tabs.")
                } }
                val tabs = draft.optJSONArray("tabs")?.objs()
                if (tabs != null) {
                    itemsIndexed(tabs) { i, t ->
                        GCard(Modifier.fillMaxWidth(), padding = PaddingValues(12.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(t.optString("label"), style = G.text(15, FontWeight.Bold, p.text), modifier = Modifier.weight(1f))
                                IconButton(onClick = { if (i > 0) edit { val a = optJSONArray("tabs")!!.objs().toMutableList(); a.add(i - 1, a.removeAt(i)); put("tabs", JSONArray(a)) } }) { Icon(Icons.Outlined.ArrowUpward, "Move up", tint = p.muted) }
                                IconButton(onClick = { if (i < tabs.size - 1) edit { val a = optJSONArray("tabs")!!.objs().toMutableList(); a.add(i + 1, a.removeAt(i)); put("tabs", JSONArray(a)) } }) { Icon(Icons.Outlined.ArrowDownward, "Move down", tint = p.muted) }
                                IconButton(onClick = { edit { put("tabs", JSONArray(optJSONArray("tabs")!!.objs().filter { it.optString("key") != t.optString("key") })) } }) { Icon(Icons.Outlined.Close, "Remove tab", tint = p.crit) }
                            }
                            val have = t.optJSONArray("groups")?.objs().orEmpty()
                            val choices = (allTabs.firstOrNull { it.optString("key") == t.optString("key") }?.optJSONArray("groups")?.objs() ?: have)
                            MultiChips(choices.map { it.optString("name") to "${it.optString("name")} · ${it.optJSONArray("cards")?.length() ?: 0}" }, have.map { it.optString("name") }) { name ->
                                edit { put("tabs", JSONArray(optJSONArray("tabs")!!.objs().map { x -> if (x.optString("key") != t.optString("key")) x else {
                                    val gs = x.optJSONArray("groups")?.objs().orEmpty(); x.put("groups", JSONArray(if (gs.any { it.optString("name") == name }) gs.filter { it.optString("name") != name } else gs + (choices.first { it.optString("name") == name }))) } })) } }
                        }
                    }
                    item { FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        allTabs.filter { t -> tabs.none { it.optString("key") == t.optString("key") } }.forEach { t -> GButton("+ ${t.optString("label")}", small = true) { edit { put("tabs", JSONArray(optJSONArray("tabs")!!.objs() + JSONObject(t.toString()))) } } } } }
                }
                item { Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (!canEdit) GBadge("Read-only")
                    else {
                        GButton("Save design", primary = true, icon = Icons.Outlined.Save) { scope.launch {
                            runCatching { Net.put("/app/api/admin/layouts/$kind/${if (kind == "default") "-" else URLEncoder.encode(sc, "UTF-8").replace("+", "%20")}", JSONObject().put("name", "").put("data", draft)) }
                                .onSuccess { GToast.show("Saved — people see it on their next page load"); n++ }.onFailure { GToast.show(it.message ?: "Failed") } } }
                        if (cur != null && kind != "default") GButton("Remove design", icon = Icons.Outlined.Delete) { scope.launch {
                            runCatching { Net.delete("/app/api/admin/layouts/$kind/${URLEncoder.encode(sc, "UTF-8").replace("+", "%20")}") }.onSuccess { GToast.show("Removed — inherits again"); n++ }.onFailure { GToast.show(it.message ?: "Failed") } } }
                    }
                } }
            }
            item { Spacer(Modifier.height(60.dp)) }
        }
    }
}

@Composable
private fun Modifier.verticalScrollable2(): Modifier = this.then(Modifier.verticalScroll(rememberScrollState()))
