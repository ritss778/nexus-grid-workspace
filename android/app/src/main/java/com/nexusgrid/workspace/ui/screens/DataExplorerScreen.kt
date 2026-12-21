package com.nexusgrid.workspace.ui.screens

import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Auth
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.roundToInt

/*
 * Batch 61: Data Explorer natively (web pages/DataExplorer.tsx). Same datasets and the same API calls (infrastructure, live alerts, people,
 * mobile bills) or the person's own CSV / JSON file (read on the phone, nothing uploaded). The web's drag-and-drop chart builder becomes:
 * pick a category (X) and a number (Y, summed / averaged / counted) → bar chart drawn on the GPU canvas; plus a searchable, sortable table
 * and Share as CSV.
 */
private typealias DRow = Map<String, Any?>

private fun pct(v: Any?): Any? = (v as? Number)?.toDouble()?.let { (it * 1000).roundToInt() / 10.0 }

private suspend fun loadSet(key: String): List<DRow> = when (key) {
    "infra" -> Net.getObj("/app/api/infra").let { d ->
        val g = d.optJSONArray("groups")?.objs().orEmpty().associate { it.optString("key") to it.optString("name") }
        d.optJSONArray("nodes")?.objs().orEmpty().map { n -> val mt = n.optJSONObject("metrics") ?: JSONObject()
            mapOf("name" to n.optString("label"), "kind" to n.optString("kind"), "group" to (g[n.optString("group")] ?: n.optString("group")), "status" to n.optString("status"),
                "ip" to n.optString("ip").ifBlank { null }, "cpu_pct" to pct(mt.opt("cpu")), "memory_pct" to pct(mt.opt("mem")), "disk_pct" to pct(mt.opt("disk")),
                "uptime_hours" to (mt.opt("uptime") as? Number)?.let { (it.toDouble() / 360).roundToInt() / 10.0 }, "maintenance" to n.optBoolean("maint")) } }
    "alerts" -> Net.getObj("/app/api/live/alerts").optJSONArray("items")?.objs().orEmpty().map { a ->
        val since = a.optLong("since"); mapOf("title" to a.optString("title"), "severity" to a.optString("sev"), "category" to a.optString("cat"), "rule" to a.optString("rule"),
            "source" to a.optString("src"), "hours_open" to if (since > 0) ((System.currentTimeMillis() / 1000.0 - since) / 360).roundToInt() / 10.0 else null) }
    "people" -> Net.getObj("/app/api/people?q=").optJSONArray("people")?.objs().orEmpty().map { p ->
        mapOf("name" to p.optString("name"), "username" to p.optString("username"), "title" to p.optString("title").ifBlank { null }, "division" to p.optString("division").ifBlank { null },
            "department" to p.optString("department").ifBlank { null }, "office" to p.optString("ou").ifBlank { null }, "company_sim" to p.optBoolean("sim"),
            "last_sign_in" to p.optString("last_login").take(10).ifBlank { null }, "has_photo" to p.optString("photo").isNotBlank()) }
    "bills" -> Net.getObj("/app/api/billing/summary").let { d -> val out = ArrayList<DRow>()
        val lines = d.optJSONArray("lines")?.objs().orEmpty()
        d.optJSONArray("months")?.objs().orEmpty().forEach { m -> lines.forEach { l -> m.optJSONObject("entries")?.optJSONObject(l.optInt("id").toString())?.let { e ->
            if (!e.isNull("amount")) out.add(mapOf("month" to m.optString("month"), "number" to l.optString("number"), "operator" to l.optString("operator"),
                "person" to l.optString("person").ifBlank { l.optString("label") }, "plan" to l.optString("plan"), "plan_aed" to l.optDouble("price_vat"),
                "amount_aed" to e.optDouble("amount"), "above_plan_aed" to ((e.optDouble("amount") - l.optDouble("price_vat")) * 100).roundToInt() / 100.0)) } } }
        out }
    else -> emptyList()
}

private fun parseCsv(src: String): List<DRow> {
    val sep = listOf(',', ';', '\t').maxBy { c -> src.lineSequence().firstOrNull()?.count { it == c } ?: 0 }
    val out = ArrayList<List<String>>(); var row = ArrayList<String>(); val cur = StringBuilder(); var q = false; var i = 0
    while (i < src.length) { val c = src[i]
        if (q) { if (c == '"') { if (src.getOrNull(i + 1) == '"') { cur.append('"'); i++ } else q = false } else cur.append(c) }
        else when (c) { '"' -> q = true; sep -> { row.add(cur.toString()); cur.clear() }
            '\n', '\r' -> { if (c == '\r' && src.getOrNull(i + 1) == '\n') i++; row.add(cur.toString()); cur.clear(); out.add(row); row = ArrayList() }
            else -> cur.append(c) }
        i++ }
    if (cur.isNotEmpty() || row.isNotEmpty()) { row.add(cur.toString()); out.add(row) }
    val rows = out.filter { r -> r.any { it.isNotBlank() } }; if (rows.isEmpty()) return emptyList()
    val head = rows[0].mapIndexed { i2, h -> h.trim().ifBlank { "column ${i2 + 1}" } }
    return rows.drop(1).map { r -> head.mapIndexed { j, h -> h to r.getOrNull(j)?.ifBlank { null }?.let { v -> v.toDoubleOrNull() ?: v } }.toMap() }
}

private fun parseJson(src: String): List<DRow> {
    val t = src.trim()
    val arr = if (t.startsWith("[")) JSONArray(t) else JSONObject(t).let { o -> listOf("data", "items", "rows").firstNotNullOfOrNull { o.optJSONArray(it) } }
        ?: error("The JSON file needs a list of records (an array of objects).")
    fun flat(o: JSONObject, pre: String = "", into: MutableMap<String, Any?> = LinkedHashMap()): MutableMap<String, Any?> {
        o.keys().forEach { k -> when (val v = o.opt(k)) { is JSONObject -> flat(v, "$pre$k.", into); JSONObject.NULL -> into["$pre$k"] = null
            is JSONArray -> into["$pre$k"] = v.toString(); else -> into["$pre$k"] = v } }
        return into }
    return (0 until arr.length()).mapNotNull { arr.optJSONObject(it)?.let(::flat) }
}

private fun csvOf(rows: List<DRow>, cols: List<String>): String {
    fun esc(v: Any?) = (v?.toString() ?: "").let { if (it.any { c -> c == ',' || c == '"' || c == '\n' }) "\"" + it.replace("\"", "\"\"") + "\"" else it }
    return (listOf(cols.joinToString(",") { esc(it) }) + rows.map { r -> cols.joinToString(",") { esc(r[it]) } }).joinToString("\n")
}

@Composable
fun DataExplorerScreen(nav: NativeNav) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val auth by Net.auth.collectAsState()
    val me = (auth as? Auth.SignedIn)?.me
    fun can(a: String) = me?.can(a) == true
    val sources = listOfNotNull(
        Triple("infra", "Infrastructure", "Every server, container, VM, network device and service").takeIf { can("feature:estate") },
        Triple("alerts", "Live alerts", "Open alerts with severity, category and how long").takeIf { can("feature:alerts") },
        Triple("people", "People directory", "Everyone with an account — division, department, office"),
        Triple("bills", "Mobile & data bills", "Every company SIM, month by month").takeIf { can("feature:billing") })
    var src by remember { mutableStateOf("") }; var label by remember { mutableStateOf("") }
    var rows by remember { mutableStateOf<List<DRow>?>(null) }; var err by remember { mutableStateOf("") }; var busy by remember { mutableStateOf(false) }
    var q by remember { mutableStateOf("") }; var sortBy by remember { mutableStateOf("") }; var desc by remember { mutableStateOf(false) }
    var xCol by remember { mutableStateOf("") }; var yCol by remember { mutableStateOf("") }; var agg by remember { mutableStateOf("sum") }
    fun take(r: List<DRow>, l: String) { rows = r.take(200_000); label = l; err = if (r.isEmpty()) "This dataset is empty right now." else ""; xCol = ""; yCol = ""; sortBy = "" }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { u: Uri? ->
        if (u == null) return@rememberLauncherForActivityResult
        src = "file"; busy = true; rows = null
        scope.launch {
            try {
                val text = withContext(Dispatchers.IO) { ctx.contentResolver.openInputStream(u)?.use { s -> s.readBytes().also { require(it.size <= 50 * 1024 * 1024) { "That file is larger than 50 MB — split it first." } } }?.decodeToString() ?: "" }
                val r = withContext(Dispatchers.Default) { if (text.trimStart().startsWith("[") || text.trimStart().startsWith("{")) parseJson(text) else parseCsv(text) }
                take(r, u.lastPathSegment?.substringAfterLast('/') ?: "Your file")
            } catch (e: Exception) { err = e.message ?: "Couldn't read that file." } finally { busy = false }
        }
    }
    val cols = remember(rows) { rows.orEmpty().take(500).flatMap { it.keys }.distinct() }
    val numeric = remember(rows) { cols.filter { c -> rows.orEmpty().take(500).mapNotNull { it[c] }.let { v -> v.isNotEmpty() && v.all { it is Number } } } }
    val shown = remember(rows, q, sortBy, desc) {
        var r = rows.orEmpty()
        if (q.isNotBlank()) r = r.filter { row -> row.values.any { it?.toString()?.contains(q, true) == true } }
        if (sortBy.isNotBlank()) r = r.sortedWith { a, b ->
            val x = a[sortBy]; val y = b[sortBy]
            val c = if (x is Number && y is Number) x.toDouble().compareTo(y.toDouble()) else (x?.toString() ?: "").compareTo(y?.toString() ?: "", true)
            if (desc) -c else c }
        r
    }
    GPage("Data Explorer", "Charts on live dashboard data or your own CSV / JSON — computed on this phone", Icons.Outlined.Insights,
        Color(0xFF30D158) to Color(0xFF0A84FF), onBack = nav::back,
        actions = { if (!rows.isNullOrEmpty()) GButton("Share CSV", small = true, icon = Icons.Outlined.Share) {
            val s = csvOf(shown, cols)
            runCatching { ctx.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/csv").putExtra(Intent.EXTRA_SUBJECT, label).putExtra(Intent.EXTRA_TEXT, s), "Share data").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
        } }) {
        LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            item {
                GSection("Datasets") {
                    sources.forEach { (k, l, s) -> GRow(l, s, onClick = {
                        src = k; busy = true; rows = null; err = ""
                        scope.launch { try { take(loadSet(k), l) } catch (e: Exception) { err = e.message ?: "Couldn't load this dataset." } finally { busy = false } } },
                        trailing = { if (src == k) GBadge(if (busy) "Loading…" else "Open", Tone.Info) }) }
                    GRow("Your own file", "CSV or JSON, up to 50 MB · read on this phone, not uploaded", onClick = { pick.launch("*/*") },
                        trailing = { if (src == "file") GBadge(if (busy) "Reading…" else "Open", Tone.Info) })
                }
            }
            if (err.isNotBlank()) item { GError(err) }
            if (src.isBlank()) item { GCard { GFaint("Pick a dataset above to start. Then choose a category and a number to chart them.") } }
            if (busy) item { GSkeleton(2) }
            val r = rows
            if (r != null && r.isNotEmpty() && !busy) {
                item { GFaint("$label · ${r.size} rows · ${cols.size} fields (${numeric.size} numbers)") }
                item {
                    GCard {
                        Text("Chart", style = G.text(15, FontWeight.SemiBold, G.p.text))
                        GChoice("Category (X)", cols.filter { it !in numeric }.map { it to it }, xCol) { xCol = it }
                        GChoice("Value (Y)", listOf("" to "Count of rows") + numeric.map { it to it }, yCol) { yCol = it }
                        if (yCol.isNotBlank()) GSegmented(listOf("sum" to "Sum", "avg" to "Average", "max" to "Max"), agg) { agg = it }
                        if (xCol.isNotBlank()) {
                            val groups = remember(shown, xCol, yCol, agg) {
                                shown.groupBy { it[xCol]?.toString() ?: "(empty)" }.map { (k, g) ->
                                    val v = g.mapNotNull { (it[yCol] as? Number)?.toDouble() }
                                    k to when { yCol.isBlank() -> g.size.toDouble(); agg == "avg" -> if (v.isEmpty()) 0.0 else v.average(); agg == "max" -> v.maxOrNull() ?: 0.0; else -> v.sum() }
                                }.sortedByDescending { it.second }.take(25)
                            }
                            Bars(groups)
                        }
                    }
                }
                item {
                    GSearch(q, { q = it }, "Search every column")
                    Spacer(Modifier.height(6.dp))
                    GChoice("Sort by", listOf("" to "As loaded") + cols.map { it to it }, sortBy) { if (it == sortBy) desc = !desc else { sortBy = it; desc = it in numeric } }
                }
                item {
                    GCard {
                        Column(Modifier.horizontalScroll(rememberScrollState())) {
                            Row { cols.forEach { c -> Text(c, style = G.text(12, FontWeight.Bold, G.p.text), modifier = Modifier.width(130.dp).padding(4.dp)) } }
                            shown.take(300).forEach { row -> Row { cols.forEach { c -> Text(row[c]?.toString() ?: "", style = G.text(12, color = G.p.muted), maxLines = 1, modifier = Modifier.width(130.dp).padding(4.dp)) } } }
                        }
                        if (shown.size > 300) GFaint("Showing 300 of ${shown.size} rows — search or Share CSV for all.")
                    }
                }
            }
        }
    }
}

@Composable
private fun Bars(groups: List<Pair<String, Double>>) {
    val p = G.p
    val max = groups.maxOfOrNull { it.second }?.takeIf { it > 0 } ?: 1.0
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        groups.forEach { (k, v) ->
            Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                Text(k, style = G.text(12, color = p.text), maxLines = 1, modifier = Modifier.width(110.dp))
                Canvas(Modifier.weight(1f).height(16.dp)) {
                    drawRoundRect(p.accent.copy(alpha = .15f), Offset.Zero, size, CornerRadius(8f))
                    drawRoundRect(p.accent, Offset.Zero, Size((size.width * (v / max)).toFloat().coerceAtLeast(4f), size.height), CornerRadius(8f))
                }
                Text(if (v % 1.0 == 0.0) v.toLong().toString() else "%.1f".format(v), style = G.text(12, FontWeight.SemiBold, p.text), modifier = Modifier.width(64.dp).padding(start = 6.dp))
            }
        }
    }
}
