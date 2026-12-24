package com.nexusgrid.workspace.ui.screens

import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Auth
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.Downloads
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

// Native version of Requests & approvals (frontend/src/pages/Requests.tsx + WfForm.tsx). Backend: workflows.py
// GET /app/api/wf/catalog, /counts, /stats, /requests?box=..., /delegate, /schedules
// POST /app/api/wf/requests, PUT /app/api/wf/delegate, PUT/DELETE /app/api/wf/schedules, GET /app/api/wf/export.csv

private const val REQ_MAX_FILE_BYTES = 12 * 1024 * 1024
private val REQ_DEFAULT_CURRENCIES = listOf("AED", "USD", "EUR", "GNF", "XOF", "GBP", "INR")
private val REQ_WEEKDAYS = listOf("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
private val REQ_STATUS_LABELS = mapOf(
    "open" to "Open",
    "returned" to "Needs changes",
    "approved" to "Approved",
    "rejected" to "Rejected",
    "cancelled" to "Cancelled",
)

private fun reqStr(o: JSONObject?, k: String, def: String = ""): String =
    if (o == null || o.isNull(k)) def else o.optString(k, def)

private fun reqStrList(a: JSONArray?): List<String> =
    a?.let { (0 until it.length()).mapNotNull { i -> it.optString(i).takeIf { s -> s.isNotBlank() && s != "null" } } }.orEmpty()

private fun reqFmtTime(iso: String): String {
    if (iso.isBlank()) return "—"
    val t = parseTime(iso) ?: return iso
    return t.atZoneSameInstant(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("d MMM, HH:mm"))
}

private fun reqFmtNum(n: Double): String =
    if (n % 1.0 == 0.0) String.format(Locale.UK, "%,.0f", n) else String.format(Locale.UK, "%,.2f", n)

private fun reqFmtBytes(n: Long): String = when {
    n <= 0 -> ""
    n < 1024 -> "$n B"
    n < 1024 * 1024 -> "${Math.round(n / 1024.0)} KB"
    else -> String.format(Locale.UK, "%.1f MB", n / (1024.0 * 1024.0))
}

private fun reqStatusTone(s: String): Tone = when (s) {
    "approved" -> Tone.Ok
    "rejected" -> Tone.Crit
    "returned" -> Tone.Warn
    "cancelled" -> Tone.Neutral
    else -> Tone.Info
}

private fun reqFmtEveryWords(every: String, hour: Int): String {
    val hh = "%02d:00".format(hour)
    return when {
        every == "daily" -> "Daily at $hh"
        every == "weekdays" -> "Weekdays (Mon–Fri) at $hh"
        every.startsWith("weekly:") -> "Weekly on ${REQ_WEEKDAYS.getOrElse(every.drop(7).toIntOrNull() ?: 0) { "Monday" }} at $hh"
        every.startsWith("monthly:") -> "Monthly on day ${every.drop(8)} at $hh"
        else -> "$every at $hh"
    }
}

private data class ReqFileUpload(
    val name: String,
    val mime: String,
    val data: String,
    val size: Long,
    val field: String = "",
)

private data class ReqFleetOpt(val value: String, val label: String)

private fun reqNormalizeFleet(rawText: String, kind: String): List<ReqFleetOpt> {
    val arr: JSONArray = runCatching {
        if (rawText.trimStart().startsWith("[")) JSONArray(rawText)
        else {
            val o = JSONObject(rawText)
            o.optJSONArray("items") ?: o.optJSONArray(if (kind == "vehicle") "vehicles" else "drivers") ?: JSONArray()
        }
    }.getOrDefault(JSONArray())
    val out = mutableListOf<ReqFleetOpt>()
    for (i in 0 until arr.length()) {
        val s = arr.optString(i).takeIf { arr.optJSONObject(i) == null && it.isNotBlank() && it != "null" }
        if (s != null) {
            out += ReqFleetOpt(s, s)
            continue
        }
        val o = arr.optJSONObject(i) ?: continue
        val v = listOf("id", "key", "code", "plate", "reg", "username", "name")
            .firstNotNullOfOrNull { k -> reqStr(o, k).takeIf { it.isNotBlank() } } ?: continue
        val parts = listOf(
            reqStr(o, "name"),
            reqStr(o, "plate").ifBlank { reqStr(o, "reg").ifBlank { reqStr(o, "registration") } },
            reqStr(o, "model").ifBlank { reqStr(o, "make") },
            reqStr(o, "phone"),
        ).filter { it.isNotBlank() }
        out += ReqFleetOpt(v, if (parts.isNotEmpty()) parts.joinToString(" · ") else v)
    }
    return out
}

private fun reqValidateFields(
    fields: List<JSONObject>,
    data: Map<String, Any?>,
    files: List<ReqFileUpload>,
): String? {
    for (f in fields) {
        val key = reqStr(f, "key")
        if (key.isBlank()) continue
        val label = reqStr(f, "label").ifBlank { key }
        val t = reqStr(f, "type").ifBlank { "text" }
        val req = f.optBoolean("required")
        if (t == "file") {
            if (req && files.none { (it.field.ifBlank { key }) == key }) return "$label is required"
            continue
        }
        val v = data[key]
        val empty = v == null || (v is String && v.isBlank()) || (v is List<*> && v.isEmpty())
        if (empty) {
            if (req && t != "checkbox") return "$label is required"
            continue
        }
        if (t == "stock_lines") {
            val rows = (v as? List<*>)?.filterIsInstance<JSONObject>().orEmpty()
            if (req && rows.isEmpty()) return "$label is required"
            if (rows.any { it.optDouble("qty", 0.0) <= 0.0 }) return "$label: quantity must be greater than 0"
            continue
        }
        if (t == "number" || t == "money") {
            val n = v.toString().toDoubleOrNull() ?: return "$label must be a number"
            if (!f.isNull("min") && n < f.optDouble("min")) return "$label must be at least ${f.opt("min")}"
            if (!f.isNull("max") && n > f.optDouble("max")) return "$label must be at most ${f.opt("max")}"
        }
    }
    return null
}

private fun reqBuildDataJson(data: Map<String, Any?>): JSONObject {
    val out = JSONObject()
    for ((k, v) in data) {
        when (v) {
            null -> {}
            is List<*> -> {
                val arr = JSONArray()
                v.forEach { if (it != null) arr.put(it) }
                out.put(k, arr)
            }
            else -> out.put(k, v)
        }
    }
    return out
}

private fun reqBuildFilesJson(files: List<ReqFileUpload>): JSONArray {
    val arr = JSONArray()
    files.forEach { f ->
        arr.put(JSONObject().apply {
            put("name", f.name)
            put("mime", f.mime)
            put("data", f.data)
            put("size", f.size)
            if (f.field.isNotBlank()) put("field", f.field)
        })
    }
    return arr
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun RequestsScreen(n: NativeNav, path: String = "/requests") {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val authState by Net.auth.collectAsState()
    val me = (authState as? Auth.SignedIn)?.me
    val canBehalf = me != null && (me.manager || me.hr)
    val isWfAdmin = me != null && (me.superadmin || me.can("feature:workflows_admin", "full"))

    var tab by remember { mutableStateOf("new") }
    var catQ by remember { mutableStateOf("") }
    var activeDef by remember { mutableStateOf<JSONObject?>(null) }

    // New request form state
    val formData = remember { mutableStateMapOf<String, Any?>() }
    var formFiles by remember { mutableStateOf<List<ReqFileUpload>>(emptyList()) }
    var behalfHits by remember { mutableStateOf<List<Hit>>(emptyList()) }
    var repeatOn by remember { mutableStateOf(false) }
    var repeatFreq by remember { mutableStateOf("monthly") }
    var repeatWeekday by remember { mutableIntStateOf(0) }
    var repeatMonthday by remember { mutableIntStateOf(1) }
    var repeatHour by remember { mutableIntStateOf(8) }
    var submitting by remember { mutableStateOf(false) }

    // List filters ("all" tab)
    var fStatus by remember { mutableStateOf("") }
    var fDef by remember { mutableStateOf("") }
    var fQ by remember { mutableStateOf("") }
    var debouncedQ by remember { mutableStateOf("") }
    var doneByMe by remember { mutableStateOf(false) }
    var pickDefDlg by remember { mutableStateOf(false) }
    var delSched by remember { mutableStateOf<JSONObject?>(null) }
    var schedBusyId by remember { mutableStateOf<Int?>(null) }

    LaunchedEffect(fQ) {
        delay(if (fQ.isBlank()) 0 else 200)
        debouncedQ = fQ.trim()
    }

    val countsData = rememberLoad(every = 60_000) { Net.getObj("/app/api/wf/counts") }
    val catalogData = rememberLoad { Net.getObj("/app/api/wf/catalog").optJSONArray("items")?.objs().orEmpty() }
    val statsData = rememberLoad { runCatching { Net.getObj("/app/api/wf/stats") }.getOrNull() }

    val listKey = "$tab|$fStatus|$fDef|$debouncedQ|$doneByMe"
    val listData = rememberLoad(key = listKey) {
        if (tab !in setOf("todo", "mine", "watching", "all")) emptyList()
        else {
            val box = if (tab == "all" && doneByMe) "done_by_me" else tab
            val qs = StringBuilder("/app/api/wf/requests?box=").append(URLEncoder.encode(box, "UTF-8"))
            if (tab == "all") {
                if (fStatus.isNotBlank()) qs.append("&status=").append(URLEncoder.encode(fStatus, "UTF-8"))
                if (fDef.isNotBlank()) qs.append("&def_key=").append(URLEncoder.encode(fDef, "UTF-8"))
                if (debouncedQ.isNotBlank()) qs.append("&q=").append(URLEncoder.encode(debouncedQ, "UTF-8"))
            }
            Net.getObj(qs.toString()).optJSONArray("items")?.objs().orEmpty()
        }
    }

    val schedData = rememberLoad(key = tab == "repeating") {
        if (tab != "repeating") emptyList()
        else Net.getObj("/app/api/wf/schedules").optJSONArray("items")?.objs().orEmpty()
    }

    val todoCount = countsData.value?.optInt("todo") ?: 0
    val mineOpen = countsData.value?.optInt("mine_open") ?: 0
    val statsItems = statsData.value?.optJSONArray("items")?.objs().orEmpty()

    fun openDef(d: JSONObject) {
        formData.clear()
        formFiles = emptyList()
        behalfHits = emptyList()
        repeatOn = false
        activeDef = d
    }

    // /requests?new=<key> (links from Attendance, Fleet, Shift…): open that form straight away, like the web page
    val wantNew = remember(path) { Regex("[?&]new=([^&]+)").find(path)?.groupValues?.get(1)?.let { java.net.URLDecoder.decode(it, "UTF-8") }.orEmpty() }
    var wantNewDone by remember(path) { mutableStateOf(false) }
    LaunchedEffect(catalogData.value, wantNew) {
        if (wantNew.isNotBlank() && !wantNewDone) catalogData.value?.firstOrNull { it.optString("key") == wantNew }?.let { tab = "new"; openDef(it); wantNewDone = true }
    }

    BackHandler(enabled = tab == "new" && activeDef != null) { activeDef = null }

    GPage(
        "Requests & approvals",
        "Submit company requests, approve what is waiting for you, and track every step.",
        Icons.Outlined.FactCheck,
        G.p.accent to G.p.accent2,
        onBack = { if (tab == "new" && activeDef != null) activeDef = null else n.back() },
        actions = {
            if (isWfAdmin) GButton("Manage workflows", small = true, icon = Icons.Outlined.Settings) { n.open("/manage/workflows") }
        },
    ) {
        // the web's tab strip (.wf-tabs): icons on New request / Repeating, count bubbles on Waiting for me / My requests
        val tabs = buildList {
            add(GTab("new", "New request", Icons.Outlined.Add))
            add(GTab("todo", "Waiting for me", badge = todoCount))
            add(GTab("mine", "My requests", badge = mineOpen.takeIf { it > 0 }, quiet = true))
            add(GTab("watching", "Watching"))
            add(GTab("all", "Everything I can see"))
            add(GTab("repeating", "Repeating", Icons.Outlined.EventRepeat))
            if (statsItems.isNotEmpty()) add(GTab("reports", "Reports", Icons.Outlined.BarChart))
        }
        GTabs(tabs, tab, Modifier.padding(horizontal = 8.dp)) { next ->
            tab = next
            if (next != "all") doneByMe = false
        }
        Box(Modifier.padding(horizontal = 14.dp).fillMaxWidth().height(1.dp).background(G.p.line))

        when (tab) {
            "new" -> {
                val curDef = activeDef
                if (curDef != null) {
                    val fields = curDef.optJSONArray("fields")?.objs().orEmpty()
                    val steps = curDef.optJSONArray("steps")?.objs().orEmpty()
                    val hasFileField = fields.any { reqStr(it, "type") == "file" }

                    LazyColumn(
                        Modifier.fillMaxSize(),
                        contentPadding = PaddingValues(14.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        item {
                            GCard(Modifier.fillMaxWidth()) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    GButton("All request types", small = true, icon = Icons.AutoMirrored.Outlined.ArrowBack) { activeDef = null }
                                }
                                Spacer(Modifier.height(10.dp))
                                Text(reqStr(curDef, "name"), style = G.text(18, FontWeight.Bold, G.p.text))
                                reqStr(curDef, "description").takeIf { it.isNotBlank() }?.let {
                                    Spacer(Modifier.height(2.dp))
                                    GFaint(it)
                                }
                                if (steps.isNotEmpty()) {
                                    Spacer(Modifier.height(10.dp))
                                    Text("Approval chain", style = G.text(12, FontWeight.SemiBold, G.p.muted))
                                    Spacer(Modifier.height(4.dp))
                                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                        steps.forEachIndexed { idx, s ->
                                            val cond = if (s.optBoolean("conditional")) " · if applicable" else ""
                                            GBadge("${idx + 1}. ${reqStr(s, "name")} (${reqStr(s, "who")}$cond)")
                                        }
                                    }
                                }
                            }
                        }

                        item {
                            GCard(Modifier.fillMaxWidth()) {
                                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                    if (canBehalf && !repeatOn) {
                                        GPersonPicker(
                                            "On behalf of (optional — managers & HR)",
                                            behalfHits,
                                            { behalfHits = it },
                                            single = true,
                                            placeholder = "Leave empty if raising for yourself…",
                                        )
                                    }
                                    ReqWfFormFields(
                                        fields = fields,
                                        data = formData,
                                        files = formFiles,
                                        onFilesChange = { formFiles = it },
                                    )
                                    if (!hasFileField && !repeatOn) {
                                        ReqFileInput("Attachments (optional)", formFiles) { formFiles = it }
                                    }

                                    Column(
                                        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(G.p.bg)
                                            .border(1.dp, G.p.line, RoundedCornerShape(12.dp)).padding(12.dp),
                                        verticalArrangement = Arrangement.spacedBy(8.dp),
                                    ) {
                                        GSwitch("Repeat automatically", repeatOn) { repeatOn = it }
                                        if (repeatOn) {
                                            GChoice(
                                                "Repeat",
                                                listOf("daily" to "Daily", "weekdays" to "Weekdays", "weekly" to "Weekly on…", "monthly" to "Monthly on day…"),
                                                repeatFreq,
                                            ) { repeatFreq = it }
                                            if (repeatFreq == "weekly") {
                                                GChoice("Day of week", REQ_WEEKDAYS.mapIndexed { i, d -> i.toString() to d.take(3) }, repeatWeekday.toString()) {
                                                    repeatWeekday = it.toIntOrNull() ?: 0
                                                }
                                            }
                                            if (repeatFreq == "monthly") {
                                                GChoice("Day of month", (1..28).map { it.toString() to "$it" }, repeatMonthday.toString()) {
                                                    repeatMonthday = it.toIntOrNull() ?: 1
                                                }
                                            }
                                            GChoice("Hour", (0..23).map { it.toString() to "%02d:00".format(it) }, repeatHour.toString()) {
                                                repeatHour = it.toIntOrNull() ?: 8
                                            }
                                            GFaint("Saves a repeating schedule instead of raising a single request now.")
                                        }
                                    }

                                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        GButton(
                                            text = when {
                                                repeatOn && submitting -> "Saving…"
                                                repeatOn -> "Save repeating request"
                                                submitting -> "Submitting…"
                                                else -> "Submit request"
                                            },
                                            primary = true,
                                            icon = if (repeatOn) Icons.Outlined.EventRepeat else Icons.AutoMirrored.Outlined.Send,
                                        ) {
                                            if (submitting) return@GButton
                                            val toCheck = if (repeatOn) fields.filter { reqStr(it, "type") != "file" } else fields
                                            val err = reqValidateFields(toCheck, formData, formFiles)
                                            if (err != null) {
                                                GToast.show(err)
                                                return@GButton
                                            }
                                            submitting = true
                                            scope.launch {
                                                try {
                                                    if (repeatOn) {
                                                        val every = when (repeatFreq) {
                                                            "daily" -> "daily"
                                                            "weekdays" -> "weekdays"
                                                            "weekly" -> "weekly:$repeatWeekday"
                                                            else -> "monthly:$repeatMonthday"
                                                        }
                                                        val res = Net.put("/app/api/wf/schedules", JSONObject().apply {
                                                            put("def_key", reqStr(curDef, "key"))
                                                            put("data", reqBuildDataJson(formData))
                                                            put("every", every)
                                                            put("hour", repeatHour)
                                                        })
                                                        GToast.show("Repeating request saved — next run: ${reqFmtTime(reqStr(res, "next_at"))}")
                                                        repeatOn = false
                                                        activeDef = null
                                                        tab = "repeating"
                                                        schedData.reload()
                                                    } else {
                                                        val res = Net.post("/app/api/wf/requests", JSONObject().apply {
                                                            put("def_key", reqStr(curDef, "key"))
                                                            put("data", reqBuildDataJson(formData))
                                                            put("files", reqBuildFilesJson(formFiles))
                                                            put("on_behalf_of", if (canBehalf) behalfHits.firstOrNull()?.key ?: "" else "")
                                                        })
                                                        GToast.show("Submitted ${reqStr(res, "ref")}")
                                                        countsData.reload()
                                                        activeDef = null
                                                        n.open("/requests/${res.optInt("id")}")
                                                    }
                                                } catch (e: Exception) {
                                                    GToast.show(e.message ?: "Failed")
                                                }
                                                submitting = false
                                            }
                                        }
                                        GButton("Cancel") { if (!submitting) activeDef = null }
                                    }
                                }
                            }
                        }
                        item { Spacer(Modifier.height(80.dp)) }
                    }
                } else {
                    val catalog = catalogData.value.orEmpty()
                    val q = catQ.trim().lowercase()
                    val filtered = catalog.filter { c ->
                        q.isBlank() || "${reqStr(c, "name")} ${reqStr(c, "category")} ${reqStr(c, "description")}".lowercase().contains(q)
                    }
                    val grouped = filtered.groupBy { reqStr(it, "category").ifBlank { "Other" } }
                    when {
                        catalogData.value == null && catalogData.error != null -> GError(catalogData.error, catalogData.reload)
                        catalogData.value == null -> GSkeleton(4)
                        else -> PullToRefreshBox(catalogData.loading, catalogData.reload, Modifier.fillMaxSize()) {
                            LazyColumn(
                                Modifier.fillMaxSize(),
                                contentPadding = PaddingValues(14.dp),
                                verticalArrangement = Arrangement.spacedBy(12.dp),
                            ) {
                                item {
                                    GSearch(catQ, { catQ = it }, "Search request types (cash, expense, vehicle, HR letter…)", Modifier.fillMaxWidth())
                                }
                                if (grouped.isEmpty()) {
                                    item { GEmpty("No matching request types.") }
                                }
                                grouped.forEach { (cat, items) ->
                                    // the web: a small category label, then one card per request type (icon tile, name, description, the steps)
                                    item(key = "cat-$cat") { GLabel(cat, Modifier.padding(top = 4.dp)) }
                                    items(items, key = { "def-" + it.optString("key") }) { item ->
                                        val steps = item.optJSONArray("steps")?.objs().orEmpty()
                                        GCard(Modifier.fillMaxWidth(), padding = PaddingValues(14.dp), onClick = { openDef(item) }) {
                                            Row(verticalAlignment = Alignment.Top) {
                                                AppIcon("req:" + item.optString("key"), reqStr(item, "name"), item.optString("icon").ifBlank { "file-text" }, G.p.accent, size = 36)
                                                Spacer(Modifier.width(12.dp))
                                                Column(Modifier.weight(1f)) {
                                                    Text(reqStr(item, "name"), style = G.text(16, FontWeight.SemiBold, G.p.text))
                                                    reqStr(item, "description").takeIf { it.isNotBlank() }?.let { Spacer(Modifier.height(3.dp)); Text(it, style = G.text(14, color = G.p.muted)) }
                                                }
                                            }
                                            if (steps.isNotEmpty()) {
                                                Spacer(Modifier.height(10.dp)); Box(Modifier.fillMaxWidth().height(1.dp).background(G.p.line)); Spacer(Modifier.height(10.dp))
                                                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                                    steps.forEach { st ->
                                                        Row(Modifier.clip(RoundedCornerShape(8.dp)).background(G.p.bg.copy(alpha = .6f)).border(1.dp, G.p.line, RoundedCornerShape(8.dp)).padding(horizontal = 8.dp, vertical = 4.dp),
                                                            verticalAlignment = Alignment.CenterVertically) {
                                                            Text(reqStr(st, "name"), style = G.text(12, FontWeight.Medium, G.p.text))
                                                            Spacer(Modifier.width(4.dp)); Text("(${reqStr(st, "who")})", style = G.text(11, color = G.p.muted))
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                                item { Spacer(Modifier.height(80.dp)) }
                            }
                        }
                    }
                }
            }

            "todo", "mine", "watching", "all" -> {
                val items = listData.value.orEmpty()
                PullToRefreshBox(listData.loading, { listData.reload(); countsData.reload() }, Modifier.fillMaxSize()) {
                    LazyColumn(
                        Modifier.fillMaxSize(),
                        contentPadding = PaddingValues(14.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        if (tab == "todo") {
                            item { ReqDelegateCard() }
                        }
                        if (tab == "all") {
                            item {
                                GCard(Modifier.fillMaxWidth(), padding = PaddingValues(12.dp)) {
                                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                        GSearch(fQ, { fQ = it }, "Search by ref, title or requester…", Modifier.fillMaxWidth())
                                        GChoice(
                                            "Status",
                                            listOf("" to "All", "open" to "Open", "returned" to "Needs changes", "approved" to "Approved", "rejected" to "Rejected", "cancelled" to "Cancelled"),
                                            fStatus,
                                        ) { fStatus = it }
                                        val catList = catalogData.value.orEmpty()
                                        val defLabel = catList.firstOrNull { reqStr(it, "key") == fDef }?.let { reqStr(it, "name") } ?: "All workflows"
                                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                            GButton("Workflow: $defLabel", small = true) { pickDefDlg = true }
                                            GButton(
                                                if (doneByMe) "✓ Acted on by me" else "Acted on by me",
                                                small = true,
                                                primary = doneByMe,
                                            ) { doneByMe = !doneByMe }
                                            GButton("Refresh", small = true, icon = Icons.Outlined.Refresh) { listData.reload() }
                                            GButton("Download CSV", small = true, icon = Icons.Outlined.Download) {
                                                val csvPath = "/app/api/wf/export.csv" + if (fDef.isNotBlank()) "?def_key=${URLEncoder.encode(fDef, "UTF-8")}" else ""
                                                Downloads.fetch(ctx, csvPath, "requests.csv")?.let { GToast.show(it) }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        when {
                            listData.value == null && listData.error != null -> item { GError(listData.error!!, listData.reload) }
                            listData.loading && listData.value == null -> item { GSkeleton(4) }
                            items.isEmpty() -> item {
                                GCard(Modifier.fillMaxWidth()) {
                                    GFaint(
                                        when (tab) {
                                            "todo" -> "Nothing is waiting for your action right now."
                                            "mine" -> "You haven't raised any requests yet."
                                            "watching" -> "You aren't watching any requests."
                                            else -> "No requests match these filters."
                                        },
                                    )
                                }
                            }
                            else -> items(items, key = { it.optInt("id") }) { r ->
                                ReqRequestCard(r, onClick = { n.open("/requests/${r.optInt("id")}") })
                            }
                        }
                        item { Spacer(Modifier.height(80.dp)) }
                    }
                }
            }

            "repeating" -> {
                val schedules = schedData.value.orEmpty()
                val myUser = me?.username?.lowercase() ?: ""
                PullToRefreshBox(schedData.loading, schedData.reload, Modifier.fillMaxSize()) {
                    LazyColumn(
                        Modifier.fillMaxSize(),
                        contentPadding = PaddingValues(14.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        item {
                            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                Text("Automatically raised on your schedule (the organisation's time zone).", style = G.text(12, color = G.p.muted), modifier = Modifier.weight(1f))
                                Spacer(Modifier.width(8.dp))
                                GButton("Refresh", small = true, icon = Icons.Outlined.Refresh) { schedData.reload() }
                            }
                        }
                        when {
                            schedData.value == null && schedData.error != null -> item { GError(schedData.error!!, schedData.reload) }
                            schedData.loading && schedData.value == null -> item { GSkeleton(3) }
                            schedules.isEmpty() -> item {
                                GCard(Modifier.fillMaxWidth()) {
                                    GFaint("No repeating requests yet. Open a request type in “New request” and turn on “Repeat automatically”.")
                                }
                            }
                            else -> items(schedules, key = { it.optInt("id") }) { s ->
                                val sid = s.optInt("id")
                                val active = s.optBoolean("active")
                                val name = reqStr(s, "name").ifBlank { reqStr(s, "def_key") }
                                val lastRef = reqStr(s, "last_ref")
                                val requester = reqStr(s, "requester")
                                GCard(Modifier.fillMaxWidth()) {
                                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                        Text(name, style = G.text(15, FontWeight.Bold, G.p.text), modifier = Modifier.weight(1f))
                                        GBadge(if (active) "Active" else "Paused", if (active) Tone.Ok else Tone.Neutral)
                                    }
                                    if (lastRef.isNotBlank()) {
                                        Spacer(Modifier.height(4.dp))
                                        Text("Last: $lastRef", style = G.text(12, FontWeight.Medium, G.p.muted).copy(fontFamily = FontFamily.Monospace))
                                    }
                                    Spacer(Modifier.height(4.dp))
                                    val sub = buildList {
                                        add(reqFmtEveryWords(reqStr(s, "every"), s.optInt("hour", 8)))
                                        add("Next run: ${if (active) reqFmtTime(reqStr(s, "next_at")) else "Paused"}")
                                        if (requester.isNotBlank() && requester != myUser) add("By $requester")
                                    }.joinToString(" · ")
                                    GFaint(sub)
                                    Spacer(Modifier.height(8.dp))
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Box(Modifier.weight(1f)) {
                                            GSwitch("Active", active, enabled = schedBusyId != sid) {
                                                if (schedBusyId != null) return@GSwitch
                                                schedBusyId = sid
                                                scope.launch {
                                                    runCatching {
                                                        Net.put("/app/api/wf/schedules", JSONObject().apply {
                                                            put("id", sid)
                                                            put("def_key", reqStr(s, "def_key"))
                                                            put("data", s.optJSONObject("data") ?: JSONObject())
                                                            put("every", reqStr(s, "every"))
                                                            put("hour", s.optInt("hour", 8))
                                                            put("active", !active)
                                                        })
                                                    }.onSuccess { res ->
                                                        GToast.show(if (!active) "Resumed — next run: ${reqFmtTime(reqStr(res, "next_at"))}" else "Schedule paused")
                                                        schedData.reload()
                                                    }.onFailure { GToast.show(it.message ?: "Failed") }
                                                    schedBusyId = null
                                                }
                                            }
                                        }
                                        Spacer(Modifier.width(8.dp))
                                        GButton("Delete", small = true, icon = Icons.Outlined.Delete) {
                                            if (schedBusyId == null) delSched = s
                                        }
                                    }
                                }
                            }
                        }
                        item { Spacer(Modifier.height(80.dp)) }
                    }
                }
            }

            "reports" -> {
                val stats = statsData.value
                val days = stats?.optInt("days", 90) ?: 90
                val moneyObj = stats?.optJSONObject("money_by_month") ?: JSONObject()
                val monthly = moneyObj.keys().asSequence().map { month ->
                    val byDef = moneyObj.optJSONObject(month) ?: JSONObject()
                    var total = 0.0
                    val parts = mutableListOf<String>()
                    byDef.keys().forEach { k ->
                        val v = byDef.optDouble(k, 0.0)
                        total += v
                        if (v > 0) {
                            val nm = statsItems.firstOrNull { reqStr(it, "key") == k }?.let { reqStr(it, "name") } ?: k
                            parts += "$nm: ${reqFmtNum(v)}"
                        }
                    }
                    Triple(month, total, parts.joinToString(" · "))
                }.sortedBy { it.first }.toList()
                val maxMonth = (monthly.maxOfOrNull { it.second } ?: 0.0).coerceAtLeast(1.0)

                LazyColumn(
                    Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(14.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    item {
                        GSection("Volume & turnaround by workflow ($days days)") {
                            if (statsItems.isEmpty()) GFaint("No report data yet.")
                            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                statsItems.forEach { row ->
                                    val med = if (row.isNull("median_hours")) "—" else "${row.opt("median_hours")} h"
                                    val amt = row.optDouble("amount", 0.0).let { if (it > 0) reqFmtNum(it) else "—" }
                                    val ov = row.optInt("overdue")
                                    GCard(Modifier.fillMaxWidth(), padding = PaddingValues(12.dp)) {
                                        Row(verticalAlignment = Alignment.CenterVertically) {
                                            Text(reqStr(row, "name").ifBlank { reqStr(row, "key") }, style = G.text(14, FontWeight.Bold, G.p.text), modifier = Modifier.weight(1f))
                                            GBadge("${row.optInt("total")} total", Tone.Info)
                                        }
                                        Spacer(Modifier.height(6.dp))
                                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                            GBadge("Open ${row.optInt("open")}")
                                            GBadge("Approved ${row.optInt("approved")}", Tone.Ok)
                                            if (row.optInt("rejected") > 0) GBadge("Rejected ${row.optInt("rejected")}", Tone.Crit)
                                            if (ov > 0) GBadge("Overdue $ov", Tone.Crit)
                                            GBadge("Median $med")
                                            if (amt != "—") GBadge("Amount $amt", Tone.Info)
                                        }
                                    }
                                }
                            }
                        }
                    }
                    if (monthly.isNotEmpty()) {
                        item {
                            GSection("Approved amount by month", monthly.size) {
                                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    monthly.forEach { (month, total, detail) ->
                                        Column {
                                            Row(verticalAlignment = Alignment.CenterVertically) {
                                                Text(month, style = G.text(12, FontWeight.SemiBold, G.p.muted).copy(fontFamily = FontFamily.Monospace), modifier = Modifier.width(68.dp))
                                                Box(Modifier.weight(1f).height(10.dp).clip(RoundedCornerShape(5.dp)).background(G.p.line)) {
                                                    Box(Modifier.fillMaxWidth((total / maxMonth).toFloat().coerceIn(0.02f, 1f)).fillMaxHeight().background(G.p.accent))
                                                }
                                                Spacer(Modifier.width(8.dp))
                                                Text(reqFmtNum(total), style = G.num(12, FontWeight.Bold, G.p.text))
                                            }
                                            if (detail.isNotBlank()) GFaint(detail)
                                        }
                                    }
                                }
                            }
                        }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }

    if (pickDefDlg) {
        val catList = catalogData.value.orEmpty()
        GDialog("Filter by workflow", { pickDefDlg = false }, footer = {
            GButton("Close") { pickDefDlg = false }
        }) {
            GRow("All workflows", onClick = { fDef = ""; pickDefDlg = false }, leading = {
                if (fDef.isBlank()) Icon(Icons.Outlined.Check, null, tint = G.p.accent)
            })
            catList.forEach { c ->
                val k = reqStr(c, "key")
                GRow(reqStr(c, "name"), reqStr(c, "category"), onClick = { fDef = k; pickDefDlg = false }, leading = {
                    if (fDef == k) Icon(Icons.Outlined.Check, null, tint = G.p.accent)
                })
            }
        }
    }

    delSched?.let { s ->
        val name = reqStr(s, "name").ifBlank { reqStr(s, "def_key") }
        GConfirm("Delete repeating request", "Delete repeating request \"$name\"?", "Delete", danger = true, onDismiss = { delSched = null }) {
            val sid = s.optInt("id")
            delSched = null
            schedBusyId = sid
            scope.launch {
                runCatching { Net.delete("/app/api/wf/schedules/$sid") }
                    .onSuccess { GToast.show("Repeating request deleted"); schedData.reload() }
                    .onFailure { GToast.show(it.message ?: "Failed") }
                schedBusyId = null
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ReqRequestCard(r: JSONObject, onClick: () -> Unit) {
    val st = reqStr(r, "status").ifBlank { "open" }
    val overdue = r.optBoolean("overdue")
    val canAct = r.optBoolean("can_act")
    val step = r.optJSONObject("step")
    val amt = if (r.isNull("amount")) null else r.optDouble("amount")
    val cur = reqStr(r, "currency")
    val created = reqStr(r, "created_at")
    val when_ = if (created.isNotBlank()) ago(created) else "—"

    GCard(Modifier.fillMaxWidth(), padding = PaddingValues(14.dp), onClick = onClick) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(reqStr(r, "ref"), style = G.text(12, FontWeight.SemiBold, G.p.muted).copy(fontFamily = FontFamily.Monospace))
            GBadge(REQ_STATUS_LABELS[st] ?: st, reqStatusTone(st))
            if (overdue && st == "open") GBadge("Overdue", Tone.Crit)
            if (canAct) GBadge("Your turn", Tone.Ok)
            Spacer(Modifier.weight(1f))
            Text(when_, style = G.text(11, color = G.p.muted))
        }
        Spacer(Modifier.height(6.dp))
        Row(verticalAlignment = Alignment.Top) {
            Text(
                reqStr(r, "title").ifBlank { reqStr(r, "name").ifBlank { reqStr(r, "def") } },
                style = G.text(15, FontWeight.Bold, G.p.text),
                modifier = Modifier.weight(1f),
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            if (amt != null) {
                Spacer(Modifier.width(8.dp))
                Text("${reqFmtNum(amt)} $cur".trim(), style = G.num(14, FontWeight.Bold, G.p.accent))
            }
        }
        Spacer(Modifier.height(4.dp))
        val meta = buildList {
            reqStr(r, "name").takeIf { it.isNotBlank() }?.let { add(it) }
            reqStr(r, "requester_name").ifBlank { reqStr(r, "requester") }.takeIf { it.isNotBlank() }?.let { add(it) }
            reqStr(r, "division").takeIf { it.isNotBlank() }?.let { add(it) }
            if (step != null) {
                add("Step ${step.optInt("index") + 1}/${r.optInt("steps_total")}: ${reqStr(step, "name")} (${reqStr(step, "who")})")
            }
        }.joinToString(" · ")
        if (meta.isNotBlank()) GFaint(meta)
    }
}

@Composable
private fun ReqDelegateCard() {
    val scope = rememberCoroutineScope()
    val delData = rememberLoad { Net.getObj("/app/api/wf/delegate") }
    var toHits by remember { mutableStateOf<List<Hit>>(emptyList()) }
    var until by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }

    LaunchedEffect(delData.value) {
        val d = delData.value ?: return@LaunchedEffect
        val u = reqStr(d, "to_user")
        toHits = if (u.isNotBlank()) listOf(Hit("user", u, u, "")) else emptyList()
        until = reqStr(d, "until").take(10)
    }

    val d = delData.value
    val forMe = reqStrList(d?.optJSONArray("for_me"))
    GSection("Out-of-office delegate") {
        GFaint("Someone else can approve for you while you're away")
        if (forMe.isNotEmpty()) {
            Spacer(Modifier.height(6.dp))
            Text("Currently covering approvals for: ${forMe.joinToString(", ")}", style = G.text(12, FontWeight.SemiBold, G.p.accent))
        }
        Spacer(Modifier.height(8.dp))
        if (d == null && delData.loading) {
            GFaint("Loading…")
        } else {
            val toUser = toHits.firstOrNull()?.key ?: ""
            GPersonPicker("Delegate to", toHits, { toHits = it }, single = true, placeholder = "Search colleague…")
            Spacer(Modifier.height(8.dp))
            GDateButton("Until (max 120 days)", until, { until = it }, allowClear = true)
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                GButton(if (busy) "Saving…" else "Save delegate", small = true, primary = true) {
                    if (busy || toUser.isBlank() || until.isBlank()) {
                        if (toUser.isBlank() || until.isBlank()) GToast.show("Choose a colleague and end date")
                        return@GButton
                    }
                    busy = true
                    scope.launch {
                        runCatching { Net.put("/app/api/wf/delegate", JSONObject().put("to_user", toUser).put("until", until)) }
                            .onSuccess { GToast.show("Delegated approvals to $toUser"); delData.reload() }
                            .onFailure { GToast.show(it.message ?: "Failed") }
                        busy = false
                    }
                }
                if (toUser.isNotBlank()) {
                    GButton("Turn off", small = true) {
                        if (busy) return@GButton
                        busy = true
                        scope.launch {
                            runCatching { Net.put("/app/api/wf/delegate", JSONObject().put("to_user", "").put("until", "")) }
                                .onSuccess { toHits = emptyList(); until = ""; GToast.show("Out-of-office delegation cleared"); delData.reload() }
                                .onFailure { GToast.show(it.message ?: "Failed") }
                            busy = false
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ReqFileInput(
    label: String,
    files: List<ReqFileUpload>,
    onChange: (List<ReqFileUpload>) -> Unit,
) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris: List<Uri> ->
        if (uris.isEmpty()) return@rememberLauncherForActivityResult
        busy = true
        scope.launch {
            val next = files.toMutableList()
            for (u in uris) {
                if (next.size >= 10) {
                    GToast.show("At most 10 files per submission.")
                    break
                }
                runCatching {
                    withContext(Dispatchers.IO) {
                        val nm = ctx.contentResolver.query(u, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                            ?.use { c -> if (c.moveToFirst()) c.getString(0) else null } ?: "file"
                        val mime = ctx.contentResolver.getType(u) ?: "application/octet-stream"
                        val bytes = ctx.contentResolver.openInputStream(u)?.use { inp ->
                            val out = java.io.ByteArrayOutputStream()
                            val buf = ByteArray(16 * 1024)
                            var total = 0
                            while (true) {
                                val r = inp.read(buf)
                                if (r < 0) break
                                total += r
                                require(total <= REQ_MAX_FILE_BYTES) { "Files must be under ${REQ_MAX_FILE_BYTES / (1024 * 1024)} MB." }
                                out.write(buf, 0, r)
                            }
                            out.toByteArray()
                        } ?: ByteArray(0)
                        ReqFileUpload(nm, mime, Base64.encodeToString(bytes, Base64.NO_WRAP), bytes.size.toLong())
                    }
                }.onSuccess { next.add(it) }.onFailure { GToast.show(it.message ?: "Could not read file") }
            }
            onChange(next)
            busy = false
        }
    }

    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (label.isNotBlank()) Text(label, style = G.text(12, FontWeight.SemiBold, G.p.muted))
        GButton(if (busy) "Reading…" else "Choose files", small = true, icon = Icons.Outlined.UploadFile) {
            if (!busy) pick.launch("*/*")
        }
        files.forEachIndexed { idx, f ->
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(G.p.bg)
                    .border(1.dp, G.p.line, RoundedCornerShape(10.dp)).padding(horizontal = 10.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Icons.Outlined.Description, null, Modifier.size(18.dp), tint = G.p.muted)
                Spacer(Modifier.width(8.dp))
                Column(Modifier.weight(1f)) {
                    Text(f.name, style = G.text(13, FontWeight.SemiBold, G.p.text), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    GFaint(reqFmtBytes(f.size).ifBlank { f.mime })
                }
                IconButton(onClick = { onChange(files.filterIndexed { i, _ -> i != idx }) }) {
                    Icon(Icons.Outlined.Close, "Remove ${f.name}", tint = G.p.muted)
                }
            }
        }
    }
}

@Composable
private fun ReqWfFormFields(
    fields: List<JSONObject>,
    data: MutableMap<String, Any?>,
    files: List<ReqFileUpload>,
    onFilesChange: (List<ReqFileUpload>) -> Unit,
) {
    val currencyField = remember(fields) { fields.firstOrNull { reqStr(it, "key") == "currency" } }
    val hasMoneyField = remember(fields) { fields.any { reqStr(it, "type") == "money" } }
    val needsVehicles = remember(fields) { fields.any { reqStr(it, "type") == "vehicle" } }
    val needsDrivers = remember(fields) { fields.any { reqStr(it, "type") == "driver" } }

    val vehicles = rememberLoad(key = needsVehicles) {
        if (!needsVehicles) emptyList()
        else runCatching { reqNormalizeFleet(Net.get("/app/api/fleet/vehicles"), "vehicle") }.getOrDefault(emptyList())
    }
    val drivers = rememberLoad(key = needsDrivers) {
        if (!needsDrivers) emptyList()
        else runCatching { reqNormalizeFleet(Net.get("/app/api/fleet/drivers"), "driver") }.getOrDefault(emptyList())
    }

    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        fields.forEach { f ->
            val key = reqStr(f, "key")
            if (key.isBlank()) return@forEach
            if (key == "currency" && hasMoneyField) return@forEach

            val t = reqStr(f, "type").ifBlank { "text" }
            val rawLabel = reqStr(f, "label").ifBlank { key }
            val label = rawLabel + if (f.optBoolean("required")) " *" else ""
            val ph = reqStr(f, "placeholder")
            val help = reqStr(f, "help")
            val rangeHint = when {
                !f.isNull("min") && !f.isNull("max") -> "Between ${f.opt("min")} and ${f.opt("max")}"
                !f.isNull("min") -> "Min ${f.opt("min")}"
                !f.isNull("max") -> "Max ${f.opt("max")}"
                else -> ""
            }
            val helpLine = listOf(help, rangeHint).filter { it.isNotBlank() }.joinToString(" · ")
            val cur = data[key]

            when (t) {
                "checkbox" -> GSwitch(label, cur == true) { data[key] = it }
                "textarea" -> GField(label, cur?.toString() ?: "", { data[key] = it }, ph, lines = 3)
                "number" -> GField(label, cur?.toString() ?: "", { data[key] = it }, ph)
                "money" -> {
                    val cOpts = currencyField?.optJSONArray("options")?.let { reqStrList(it) }.orEmpty().ifEmpty { REQ_DEFAULT_CURRENCIES }
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        GField(label, cur?.toString() ?: "", { data[key] = it }, ph.ifBlank { "0.00" })
                        if (currencyField != null) {
                            GChoice(
                                reqStr(currencyField, "label").ifBlank { "Currency" },
                                cOpts.map { it to it },
                                data["currency"]?.toString() ?: "",
                            ) { data["currency"] = it }
                        }
                    }
                }
                "date" -> GDateButton(label, cur?.toString() ?: "", { data[key] = it }, allowClear = !f.optBoolean("required"))
                "time" -> GTimeButton(label, cur?.toString() ?: "", { data[key] = it })
                "datetime" -> {
                    val s = cur?.toString() ?: ""
                    val dPart = s.substringBefore("T", "")
                    val tPart = s.substringAfter("T", "")
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(label, style = G.text(12, FontWeight.SemiBold, G.p.muted))
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            GDateButton("Date", dPart, { nd -> data[key] = if (nd.isBlank()) "" else "${nd}T${tPart.ifBlank { "09:00" }}" }, allowClear = !f.optBoolean("required"), modifier = Modifier.weight(1f))
                            GTimeButton("Time", tPart, { nt -> val dd = dPart.ifBlank { java.time.LocalDate.now().toString() }; data[key] = "${dd}T$nt" }, modifier = Modifier.weight(1f))
                        }
                    }
                }
                "select" -> {
                    val opts = reqStrList(f.optJSONArray("options"))
                    GChoice(label, opts.map { it to it }, cur?.toString() ?: "") { data[key] = it }
                }
                "multiselect" -> {
                    val opts = reqStrList(f.optJSONArray("options"))
                    val arr = (cur as? List<*>)?.mapNotNull { it?.toString() }.orEmpty()
                    if (opts.isNotEmpty()) {
                        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text(label, style = G.text(12, FontWeight.SemiBold, G.p.muted))
                            MultiChips(opts.map { it to it }, arr) { opt ->
                                data[key] = if (opt in arr) arr - opt else arr + opt
                            }
                        }
                    } else {
                        GField(label, arr.joinToString(", "), { s ->
                            data[key] = s.split(",").map { it.trim() }.filter { it.isNotBlank() }
                        }, "Comma-separated values")
                    }
                }
                "person" -> {
                    val u = cur?.toString() ?: ""
                    val hits = if (u.isNotBlank()) listOf(Hit("user", u, u, "")) else emptyList()
                    GPersonPicker(label, hits, { next -> data[key] = next.firstOrNull()?.key ?: "" }, single = true, placeholder = ph.ifBlank { "Search person…" })
                }
                "file" -> {
                    ReqFileInput(label, files.filter { (it.field.ifBlank { key }) == key }) { picked ->
                        val others = files.filter { (it.field.ifBlank { key }) != key }
                        onFilesChange(others + picked.map { it.copy(field = key) })
                    }
                }
                "stock_lines" -> {
                    ReqStockLinesInput(
                        label = label,
                        rows = (cur as? List<*>)?.filterIsInstance<JSONObject>().orEmpty(),
                        site = data["site"]?.toString() ?: "",
                        onChange = { data[key] = it },
                    )
                }
                "vehicle" -> {
                    val list = vehicles.value.orEmpty()
                    if (list.isNotEmpty()) {
                        GChoice(label, list.map { it.value to it.label }, cur?.toString() ?: "") { data[key] = it }
                    } else {
                        GField(label, cur?.toString() ?: "", { data[key] = it }, ph.ifBlank { "Vehicle plate or name" })
                    }
                }
                "driver" -> {
                    val list = drivers.value.orEmpty()
                    if (list.isNotEmpty()) {
                        GChoice(label, list.map { it.value to it.label }, cur?.toString() ?: "") { data[key] = it }
                    } else {
                        GField(label, cur?.toString() ?: "", { data[key] = it }, ph.ifBlank { "Driver name" })
                    }
                }
                else -> GField(label, cur?.toString() ?: "", { data[key] = it }, ph)
            }
            if (helpLine.isNotBlank()) GFaint(helpLine)
        }
    }
}

@Composable
private fun ReqStockLinesInput(
    label: String,
    rows: List<JSONObject>,
    site: String,
    onChange: (List<JSONObject>) -> Unit,
) {
    var pickerOpen by remember { mutableStateOf(false) }
    var q by remember { mutableStateOf("") }
    var debouncedQ by remember { mutableStateOf("") }
    LaunchedEffect(q) { delay(if (q.isBlank()) 0 else 160); debouncedQ = q.trim() }

    val catalog = rememberLoad(key = if (pickerOpen) "$debouncedQ|$site" else "closed") {
        if (!pickerOpen) JSONObject()
        else Net.getObj("/app/api/stock/catalog?q=${URLEncoder.encode(debouncedQ, "UTF-8")}&site=${URLEncoder.encode(site.trim(), "UTF-8")}")
    }

    fun upsert(item: JSONObject) {
        val iid = item.optInt("id")
        val sku = reqStr(item, "sku")
        val nm = reqStr(item, "name")
        val itemLabel = if (sku.isNotBlank()) "$nm ($sku)" else nm
        val unit = reqStr(item, "unit").ifBlank { "pcs" }
        val existing = rows.indexOfFirst { it.optInt("item_id") == iid }
        if (existing >= 0) {
            onChange(rows.mapIndexed { i, r ->
                if (i == existing) JSONObject(r.toString()).put("qty", r.optDouble("qty", 1.0) + 1.0) else r
            })
        } else {
            onChange(rows + JSONObject().put("item_id", iid).put("qty", 1.0).put("label", itemLabel).put("unit", unit))
        }
    }

    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(label, style = G.text(12, FontWeight.SemiBold, G.p.muted))
        rows.forEachIndexed { idx, r ->
            val qty = r.optDouble("qty", 1.0)
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(G.p.bg)
                    .border(1.dp, G.p.line, RoundedCornerShape(10.dp)).padding(horizontal = 10.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f)) {
                    Text(reqStr(r, "label").ifBlank { "#${r.optInt("item_id")}" }, style = G.text(13, FontWeight.SemiBold, G.p.text))
                    GFaint("${reqFmtNum(qty)} ${reqStr(r, "unit").ifBlank { "pcs" }}")
                }
                GButton("−", small = true) {
                    val nextQty = (qty - 1.0).coerceAtLeast(1.0)
                    onChange(rows.mapIndexed { i, x -> if (i == idx) JSONObject(x.toString()).put("qty", nextQty) else x })
                }
                Spacer(Modifier.width(4.dp))
                GButton("+", small = true) {
                    onChange(rows.mapIndexed { i, x -> if (i == idx) JSONObject(x.toString()).put("qty", qty + 1.0) else x })
                }
                IconButton(onClick = { onChange(rows.filterIndexed { i, _ -> i != idx }) }) {
                    Icon(Icons.Outlined.Close, "Remove", tint = G.p.muted)
                }
            }
        }
        GButton("Add item", small = true, icon = Icons.Outlined.Add) { q = ""; pickerOpen = true }
    }

    if (pickerOpen) {
        val storeName = reqStr(catalog.value?.optJSONObject("store"), "name")
        val hits = catalog.value?.optJSONArray("items")?.objs().orEmpty()
        GDialog("Add item from catalogue", { pickerOpen = false }, footer = {
            GButton("Close") { pickerOpen = false }
        }) {
            GSearch(q, { q = it }, "Search by item name, SKU or barcode…", Modifier.fillMaxWidth())
            if (storeName.isNotBlank()) GFaint("Availability shown for $storeName")
            when {
                catalog.loading && hits.isEmpty() -> GFaint("Loading catalogue…")
                hits.isEmpty() -> GFaint("No matching items found.")
                else -> hits.forEach { item ->
                    val avail = item.optDouble("available", 0.0)
                    val unit = reqStr(item, "unit")
                    GRow(
                        reqStr(item, "name"),
                        listOf(reqStr(item, "sku"), reqStr(item, "category")).filter { it.isNotBlank() }.joinToString(" · "),
                        onClick = { upsert(item); pickerOpen = false },
                        trailing = {
                            GBadge(if (avail > 0) "${reqFmtNum(avail)} $unit" else "0 in stock", if (avail > 0) Tone.Ok else Tone.Neutral)
                        },
                    )
                }
            }
        }
    }
}
