package com.nexusgrid.workspace.ui.screens

import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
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

// Native version of Request detail (frontend/src/pages/RequestDetail.tsx). Backend: workflows.py
// GET /app/api/wf/requests/{id}, POST /act, /cancel, /comment, /watch, GET /app/api/wf/files/{fid}

private const val RD_MAX_FILE_BYTES = 12 * 1024 * 1024
private val RD_DEFAULT_CURRENCIES = listOf("AED", "USD", "EUR", "GNF", "XOF", "GBP", "INR")
private val RD_STATUS_LABELS = mapOf(
    "open" to "Open",
    "returned" to "Needs changes",
    "approved" to "Approved",
    "rejected" to "Rejected",
    "cancelled" to "Cancelled",
)
private val RD_STEP_LABELS = mapOf(
    "done" to "Done",
    "current" to "Current",
    "waiting" to "Waiting",
    "skipped" to "Skipped",
)
private val RD_SAFE_IMAGE_MIME = setOf("image/png", "image/jpeg", "image/webp", "image/gif")

private fun rdStr(o: JSONObject?, k: String, def: String = ""): String =
    if (o == null || o.isNull(k)) def else o.optString(k, def)

private fun rdStrList(a: JSONArray?): List<String> =
    a?.let { (0 until it.length()).mapNotNull { i -> it.optString(i).takeIf { s -> s.isNotBlank() && s != "null" } } }.orEmpty()

private fun rdFmtTime(iso: String): String {
    if (iso.isBlank()) return "—"
    val t = parseTime(iso) ?: return iso
    return t.atZoneSameInstant(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("d MMM, HH:mm"))
}

private fun rdFmtNum(n: Double): String =
    if (n % 1.0 == 0.0) String.format(Locale.UK, "%,.0f", n) else String.format(Locale.UK, "%,.2f", n)

private fun rdFmtBytes(n: Long): String = when {
    n <= 0 -> ""
    n < 1024 -> "$n B"
    n < 1024 * 1024 -> "${Math.round(n / 1024.0)} KB"
    else -> String.format(Locale.UK, "%.1f MB", n / (1024.0 * 1024.0))
}

private fun rdStatusTone(s: String): Tone = when (s) {
    "approved" -> Tone.Ok
    "rejected" -> Tone.Crit
    "returned" -> Tone.Warn
    "cancelled" -> Tone.Neutral
    else -> Tone.Info
}

private fun rdStepTone(s: String): Tone = when (s) {
    "done" -> Tone.Ok
    "current" -> Tone.Info
    else -> Tone.Neutral
}

private data class RdFileUpload(
    val name: String,
    val mime: String,
    val data: String,
    val size: Long,
    val field: String = "",
)

private data class RdFleetOpt(val value: String, val label: String)

private fun rdNormalizeFleet(rawText: String, kind: String): List<RdFleetOpt> {
    val arr: JSONArray = runCatching {
        if (rawText.trimStart().startsWith("[")) JSONArray(rawText)
        else {
            val o = JSONObject(rawText)
            o.optJSONArray("items") ?: o.optJSONArray(if (kind == "vehicle") "vehicles" else "drivers") ?: JSONArray()
        }
    }.getOrDefault(JSONArray())
    val out = mutableListOf<RdFleetOpt>()
    for (i in 0 until arr.length()) {
        val s = arr.optString(i).takeIf { arr.optJSONObject(i) == null && it.isNotBlank() && it != "null" }
        if (s != null) {
            out += RdFleetOpt(s, s)
            continue
        }
        val o = arr.optJSONObject(i) ?: continue
        val v = listOf("id", "key", "code", "plate", "reg", "username", "name")
            .firstNotNullOfOrNull { k -> rdStr(o, k).takeIf { it.isNotBlank() } } ?: continue
        val parts = listOf(
            rdStr(o, "name"),
            rdStr(o, "plate").ifBlank { rdStr(o, "reg").ifBlank { rdStr(o, "registration") } },
            rdStr(o, "model").ifBlank { rdStr(o, "make") },
            rdStr(o, "phone"),
        ).filter { it.isNotBlank() }
        out += RdFleetOpt(v, if (parts.isNotEmpty()) parts.joinToString(" · ") else v)
    }
    return out
}

private fun rdFormatFieldVal(f: JSONObject, raw: Any?, data: JSONObject, reqCurrency: String): String {
    if (raw == null || raw == JSONObject.NULL || raw.toString().isBlank()) return "—"
    val t = rdStr(f, "type").ifBlank { "text" }
    if (t == "checkbox") return if (raw == true || raw.toString() == "true") "Yes" else "No"
    if (raw is JSONArray) {
        val list = (0 until raw.length()).mapNotNull { i -> raw.opt(i)?.takeIf { it != JSONObject.NULL }?.toString() }
        return if (list.isEmpty()) "—" else list.joinToString(", ")
    }
    if (t == "money") {
        val n = raw.toString().toDoubleOrNull()
        val cur = rdStr(data, "currency").ifBlank { reqCurrency }.trim()
        val numStr = if (n != null) rdFmtNum(n) else raw.toString()
        return if (cur.isNotBlank()) "$numStr $cur" else numStr
    }
    if (t == "number") {
        val n = raw.toString().toDoubleOrNull()
        return if (n != null) rdFmtNum(n) else raw.toString()
    }
    if (t == "datetime") return rdFmtTime(raw.toString())
    return raw.toString()
}

private fun rdValidateFields(
    fields: List<JSONObject>,
    data: Map<String, Any?>,
    files: List<RdFileUpload>,
    partial: Boolean,
): String? {
    for (f in fields) {
        val key = rdStr(f, "key")
        if (key.isBlank()) continue
        val label = rdStr(f, "label").ifBlank { key }
        val t = rdStr(f, "type").ifBlank { "text" }
        val req = f.optBoolean("required")
        if (t == "file") {
            if (req && !partial && files.none { (it.field.ifBlank { key }) == key }) return "$label is required"
            continue
        }
        val v = data[key]
        val empty = v == null || (v is String && v.isBlank()) || (v is List<*> && v.isEmpty())
        if (empty) {
            if (req && !partial && t != "checkbox") return "$label is required"
            continue
        }
        if (t == "stock_lines") {
            val rows = (v as? List<*>)?.filterIsInstance<JSONObject>().orEmpty()
            if (req && !partial && rows.isEmpty()) return "$label is required"
            if (!partial && rows.any { it.optDouble("qty", 0.0) <= 0.0 }) return "$label: quantity must be greater than 0"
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

private fun rdJsonValueToState(v: Any?): Any? = when (v) {
    null, JSONObject.NULL -> null
    is JSONArray -> {
        val objs = (0 until v.length()).mapNotNull { v.optJSONObject(it) }
        if (objs.size == v.length() && v.length() > 0) objs
        else (0 until v.length()).mapNotNull { i -> v.opt(i)?.takeIf { it != JSONObject.NULL }?.toString() }
    }
    else -> v
}

private fun rdBuildDataJson(data: Map<String, Any?>): JSONObject {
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

private fun rdBuildFilesJson(files: List<RdFileUpload>): JSONArray {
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
fun RequestDetailScreen(path: String, n: NativeNav) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val authState by Net.auth.collectAsState()
    val me = (authState as? Auth.SignedIn)?.me
    val myUser = me?.username?.lowercase() ?: ""

    val id = remember(path) { path.substringBefore('?').trimEnd('/').substringAfterLast('/') }
    val data = rememberLoad(key = id) {
        Net.getObj("/app/api/wf/requests/${URLEncoder.encode(id, "UTF-8")}")
    }
    val req = data.value

    // Action panel state
    val actData = remember { mutableStateMapOf<String, Any?>() }
    var actComment by remember { mutableStateOf("") }
    var actFiles by remember { mutableStateOf<List<RdFileUpload>>(emptyList()) }
    var actBusy by remember { mutableStateOf(false) }
    var confirmAct by remember { mutableStateOf<JSONObject?>(null) }

    // Comment state
    var noteText by remember { mutableStateOf("") }
    var noteFiles by remember { mutableStateOf<List<RdFileUpload>>(emptyList()) }
    var noteBusy by remember { mutableStateOf(false) }

    // Cancel modal state
    var cancelOpen by remember { mutableStateOf(false) }
    var cancelReason by remember { mutableStateOf("") }
    var cancelBusy by remember { mutableStateOf(false) }
    var watchBusy by remember { mutableStateOf(false) }

    LaunchedEffect(req) {
        if (req == null) return@LaunchedEffect
        actData.clear()
        if (rdStr(req, "status") == "returned") {
            val d = req.optJSONObject("data") ?: JSONObject()
            d.keys().forEach { k -> actData[k] = rdJsonValueToState(d.opt(k)) }
        }
        actComment = ""
        actFiles = emptyList()
    }

    val watchers = rdStrList(req?.optJSONArray("watchers"))
    val isWatching = myUser.isNotBlank() && watchers.any { it.equals(myUser, ignoreCase = true) }
    val reqTitle = req?.let { "${rdStr(it, "ref")} · ${rdStr(it, "title").ifBlank { rdStr(it, "name") }}" } ?: "Request"
    val reqSub = req?.let {
        listOfNotNull(
            rdStr(it, "name").takeIf { s -> s.isNotBlank() },
            "Raised by ${rdStr(it, "requester_name").ifBlank { rdStr(it, "requester") }}",
            rdStr(it, "division").takeIf { s -> s.isNotBlank() },
            rdFmtTime(rdStr(it, "created_at")),
        ).joinToString(" · ")
    } ?: ""

    fun executeAction(a: JSONObject) {
        if (req == null || actBusy) return
        val rid = req.optInt("id")
        actBusy = true
        scope.launch {
            runCatching {
                Net.post(
                    "/app/api/wf/requests/$rid/act",
                    JSONObject().apply {
                        put("action", rdStr(a, "key"))
                        put("comment", actComment.trim())
                        put("data", rdBuildDataJson(actData))
                        put("files", rdBuildFilesJson(actFiles))
                    },
                )
            }.onSuccess {
                GToast.show("${rdStr(a, "label")} saved")
                data.reload()
            }.onFailure {
                GToast.show(it.message ?: "Failed")
            }
            actBusy = false
        }
    }

    GPage(
        reqTitle,
        reqSub,
        Icons.Outlined.FactCheck,
        G.p.accent to G.p.accent2,
        onBack = n::back,
        actions = {
            if (req != null) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    GButton(if (isWatching) "Unwatch" else "Watch", small = true, icon = Icons.Outlined.Visibility) {
                        if (watchBusy) return@GButton
                        watchBusy = true
                        scope.launch {
                            runCatching {
                                Net.post("/app/api/wf/requests/${req.optInt("id")}/watch", JSONObject().put("off", isWatching))
                            }.onSuccess {
                                GToast.show(if (isWatching) "Stopped watching" else "Watching this request")
                                data.reload()
                            }.onFailure { GToast.show(it.message ?: "Failed") }
                            watchBusy = false
                        }
                    }
                    if (req.optBoolean("can_cancel")) {
                        GButton("Cancel", small = true, icon = Icons.Outlined.Close) { cancelOpen = true }
                    }
                }
            }
        },
    ) {
        when {
            req == null && data.error != null -> {
                Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    GError(data.error, data.reload)
                    GButton("Back to requests") { n.open("/requests") }
                }
            }
            req == null -> GSkeleton(5)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                val st = rdStr(req, "status").ifBlank { "open" }
                val overdue = req.optBoolean("overdue")
                val amt = if (req.isNull("amount")) null else req.optDouble("amount")
                val cur = rdStr(req, "currency")
                val steps = req.optJSONArray("steps")?.objs().orEmpty()
                val actions = req.optJSONArray("actions")?.objs().orEmpty()
                val actionFields = req.optJSONArray("action_fields")?.objs().orEmpty()
                val fields = req.optJSONArray("fields")?.objs().orEmpty()
                val reqData = req.optJSONObject("data") ?: JSONObject()
                val files = req.optJSONArray("files")?.objs().orEmpty()
                val events = req.optJSONArray("events")?.objs().orEmpty()

                val knownKeys = fields.map { rdStr(it, "key") }.toSet()
                val extraEntries = reqData.keys().asSequence().filter { k ->
                    k !in knownKeys && !reqData.isNull(k) && reqData.opt(k)?.toString()?.isNotBlank() == true
                }.toList()

                LazyColumn(
                    Modifier.fillMaxSize().imePadding(),
                    contentPadding = PaddingValues(14.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    // Status & amount badges
                    item {
                        GCard(Modifier.fillMaxWidth(), padding = PaddingValues(horizontal = 16.dp, vertical = 12.dp)) {
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                GBadge(RD_STATUS_LABELS[st] ?: st, rdStatusTone(st))
                                if (overdue && st == "open") GBadge("Overdue", Tone.Crit)
                                if (amt != null) GBadge("${rdFmtNum(amt)} $cur".trim(), Tone.Info)
                                rdStr(req, "category").takeIf { it.isNotBlank() }?.let { GBadge(it) }
                            }
                        }
                    }

                    // Stepper
                    if (steps.isNotEmpty()) {
                        item {
                            val activeSteps = steps.filter { !it.optBoolean("skipped") }
                            val doneCount = activeSteps.count { rdStr(it, "state") == "done" }
                            GSection("Approval progress ($doneCount/${activeSteps.size})") {
                                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    steps.forEach { s ->
                                        val sState = if (s.optBoolean("skipped")) "skipped" else rdStr(s, "state").ifBlank { "waiting" }
                                        val idx = s.optInt("index")
                                        val sName = rdStr(s, "name").ifBlank { "Step ${idx + 1}" }
                                        GRow(
                                            sName,
                                            "Step ${idx + 1} · ${rdStr(s, "who")}",
                                            trailing = { GBadge(RD_STEP_LABELS[sState] ?: sState, rdStepTone(sState)) },
                                        )
                                    }
                                }
                            }
                        }
                    }

                    // Action panel
                    if (actions.isNotEmpty()) {
                        item {
                            val anyCommentRequired = actions.any { rdStr(it, "comment") == "required" }
                            val hasActionFileField = actionFields.any { rdStr(it, "type") == "file" }
                            val curStepName = rdStr(req.optJSONObject("step"), "name")
                            val heading = if (st == "returned") "Changes requested — update & resubmit" else "Your action required"
                            val reqCommentLabels = actions.filter { rdStr(it, "comment") == "required" }.joinToString(" / ") { rdStr(it, "label") }

                            GCard(Modifier.fillMaxWidth().border(1.5.dp, G.p.accent, RoundedCornerShape(G.p.radius))) {
                                Text(heading, style = G.text(16, FontWeight.Bold, G.p.text))
                                if (curStepName.isNotBlank()) GFaint(curStepName)
                                Spacer(Modifier.height(10.dp))
                                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                    if (actionFields.isNotEmpty()) {
                                        RdWfFormFields(
                                            fields = actionFields,
                                            data = actData,
                                            files = actFiles,
                                            onFilesChange = { actFiles = it },
                                        )
                                    }
                                    val commentLbl = if (anyCommentRequired) "Comment (required for $reqCommentLabels)" else "Comment"
                                    GField(commentLbl, actComment, { actComment = it }, "Add a note or reason…", lines = 3)
                                    if (!hasActionFileField) {
                                        RdFileInput("Attach files (optional)", actFiles) { actFiles = it }
                                    }
                                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                        actions.forEach { a ->
                                            val style = rdStr(a, "style")
                                            val outcome = rdStr(a, "outcome")
                                            val lbl = if (actBusy) "Working…" else rdStr(a, "label")
                                            GButton(lbl, primary = style == "primary") {
                                                if (actBusy) return@GButton
                                                if (rdStr(a, "comment") == "required" && actComment.isBlank()) {
                                                    GToast.show("Please add a comment before continuing.")
                                                    return@GButton
                                                }
                                                val partial = outcome == "reject" || outcome == "back"
                                                val err = rdValidateFields(actionFields, actData, actFiles, partial)
                                                if (err != null) {
                                                    GToast.show(err)
                                                    return@GButton
                                                }
                                                if (outcome == "reject" || style == "danger") {
                                                    confirmAct = a
                                                } else {
                                                    executeAction(a)
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }

                    // Request details
                    item {
                        GSection("Request details") {
                            if (fields.isEmpty() && extraEntries.isEmpty()) {
                                GFaint("No form fields on this request.")
                            } else {
                                val hasMoney = fields.any { rdStr(it, "type") == "money" }
                                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    fields.forEach { f ->
                                        val key = rdStr(f, "key")
                                        val t = rdStr(f, "type").ifBlank { "text" }
                                        if (key.isBlank() || t == "file") return@forEach
                                        if (key == "currency" && hasMoney) return@forEach
                                        val lbl = rdStr(f, "label").ifBlank { key }
                                        if (t == "stock_lines") {
                                            RdStockLinesView(lbl, reqData.optJSONArray(key))
                                        } else {
                                            KvRow(lbl, rdFormatFieldVal(f, reqData.opt(key), reqData, cur))
                                        }
                                    }
                                    extraEntries.forEach { k ->
                                        val v = reqData.opt(k)
                                        val arr = v as? JSONArray
                                        val isLines = k == "lines" && arr != null &&
                                            (0 until arr.length()).any { arr.optJSONObject(it)?.has("item_id") == true }
                                        if (isLines) {
                                            RdStockLinesView("Items", arr)
                                        } else {
                                            val textVal = if (arr != null) {
                                                (0 until arr.length()).mapNotNull { i -> arr.opt(i)?.toString() }.joinToString(", ")
                                            } else {
                                                v?.toString() ?: ""
                                            }
                                            KvRow(k, textVal)
                                        }
                                    }
                                }
                            }
                        }
                    }

                    // Files
                    item {
                        GSection("Files", files.size) {
                            if (files.isEmpty()) {
                                GFaint("No files attached.")
                            } else {
                                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    files.forEach { f ->
                                        val fid = f.optInt("id")
                                        val fname = rdStr(f, "name").ifBlank { "file" }
                                        val mime = rdStr(f, "mime")
                                        val dlPath = "/app/api/wf/files/$fid"
                                        val sub = listOf(
                                            rdFmtBytes(f.optLong("size")),
                                            rdStr(f, "by").ifBlank { "unknown" },
                                            rdFmtTime(rdStr(f, "at")),
                                        ).filter { it.isNotBlank() }.joinToString(" · ")
                                        GRow(
                                            fname,
                                            sub,
                                            onClick = { Downloads.fetch(ctx, dlPath, fname)?.let { GToast.show(it) } },
                                            leading = {
                                                if (mime in RD_SAFE_IMAGE_MIME) {
                                                    AsyncImage(
                                                        model = Net.BASE + dlPath,
                                                        contentDescription = fname,
                                                        modifier = Modifier.size(40.dp).clip(RoundedCornerShape(8.dp)),
                                                        contentScale = ContentScale.Crop,
                                                    )
                                                } else {
                                                    Icon(Icons.Outlined.Description, null, tint = G.p.accent)
                                                }
                                            },
                                            trailing = {
                                                IconButton(onClick = { Downloads.fetch(ctx, dlPath, fname)?.let { GToast.show(it) } }) {
                                                    Icon(Icons.Outlined.Download, "Download", tint = G.p.accent)
                                                }
                                            },
                                        )
                                    }
                                }
                            }
                        }
                    }

                    // Timeline
                    item {
                        GSection("Timeline", events.size) {
                            if (events.isEmpty()) {
                                GFaint("No activity yet.")
                            } else {
                                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                    events.forEach { ev ->
                                        val actor = rdStr(ev, "actor_name").ifBlank { rdStr(ev, "actor").ifBlank { "System" } }
                                        val step = rdStr(ev, "step")
                                        val comment = rdStr(ev, "comment")
                                        val evData = ev.optJSONObject("data") ?: JSONObject()
                                        val pairs = evData.keys().asSequence().mapNotNull { k ->
                                            if (evData.isNull(k)) null
                                            else {
                                                val raw = evData.opt(k)
                                                val s = if (raw is JSONArray) {
                                                    (0 until raw.length()).mapNotNull { i -> raw.opt(i)?.toString() }.joinToString(", ")
                                                } else {
                                                    raw?.toString() ?: ""
                                                }
                                                if (s.isBlank()) null else "$k: $s"
                                            }
                                        }.toList()

                                        Column(
                                            Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(G.p.bg)
                                                .border(1.dp, G.p.line, RoundedCornerShape(12.dp)).padding(10.dp),
                                            verticalArrangement = Arrangement.spacedBy(4.dp),
                                        ) {
                                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                                Text(rdStr(ev, "label").ifBlank { rdStr(ev, "action") }, style = G.text(13, FontWeight.Bold, G.p.text))
                                                Text("by $actor", style = G.text(12, color = G.p.muted), modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                                                Text(rdFmtTime(rdStr(ev, "at")), style = G.text(11, color = G.p.muted))
                                            }
                                            if (step.isNotBlank()) GBadge(step)
                                            if (comment.isNotBlank()) Text(comment, style = G.text(13, color = G.p.text))
                                            if (pairs.isNotEmpty()) GFaint(pairs.joinToString(" · "))
                                        }
                                    }
                                }
                            }
                        }
                    }

                    // Add a comment
                    item {
                        GSection("Add a comment") {
                            if (watchers.isNotEmpty()) {
                                GFaint("Watchers: ${watchers.joinToString(", ")}")
                                Spacer(Modifier.height(6.dp))
                            }
                            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                GField("", noteText, { noteText = it }, "Write an update or question…", lines = 3)
                                RdFileInput("", noteFiles) { noteFiles = it }
                                GButton(if (noteBusy) "Sending…" else "Post comment", primary = true, icon = Icons.AutoMirrored.Outlined.Send) {
                                    if (noteBusy) return@GButton
                                    if (noteText.isBlank() && noteFiles.isEmpty()) {
                                        GToast.show("Write a comment or attach a file.")
                                        return@GButton
                                    }
                                    noteBusy = true
                                    scope.launch {
                                        runCatching {
                                            Net.post(
                                                "/app/api/wf/requests/${req.optInt("id")}/comment",
                                                JSONObject().put("comment", noteText.trim()).put("files", rdBuildFilesJson(noteFiles)),
                                            )
                                        }.onSuccess {
                                            noteText = ""
                                            noteFiles = emptyList()
                                            GToast.show("Comment added")
                                            data.reload()
                                        }.onFailure { GToast.show(it.message ?: "Failed") }
                                        noteBusy = false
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

    confirmAct?.let { a ->
        val label = rdStr(a, "label").ifBlank { "Confirm" }
        GConfirm(
            "$label?",
            "Are you sure you want to continue with \"$label\"?",
            label,
            danger = true,
            onDismiss = { confirmAct = null },
        ) {
            confirmAct = null
            executeAction(a)
        }
    }

    if (cancelOpen && req != null) {
        GDialog(
            "Cancel ${rdStr(req, "ref")}",
            { if (!cancelBusy) cancelOpen = false },
            footer = {
                GButton("Keep request") { if (!cancelBusy) cancelOpen = false }
                GButton(if (cancelBusy) "Cancelling…" else "Confirm cancel") {
                    if (cancelBusy) return@GButton
                    cancelBusy = true
                    scope.launch {
                        runCatching {
                            Net.post(
                                "/app/api/wf/requests/${req.optInt("id")}/cancel",
                                JSONObject().put("comment", cancelReason.trim()),
                            )
                        }.onSuccess {
                            cancelOpen = false
                            cancelReason = ""
                            GToast.show("Request cancelled")
                            data.reload()
                        }.onFailure { GToast.show(it.message ?: "Failed") }
                        cancelBusy = false
                    }
                }
            },
        ) {
            GFaint("Cancel this request? Pending approvers will no longer be able to act on it.")
            GField("Reason (optional)", cancelReason, { cancelReason = it }, "No longer needed…")
        }
    }
}

@Composable
private fun RdStockLinesView(label: String, arr: JSONArray?) {
    val rows = arr?.objs().orEmpty()
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(label, style = G.text(12, FontWeight.SemiBold, G.p.muted))
        if (rows.isEmpty()) {
            GFaint("—")
        } else {
            rows.forEach { ln ->
                val qty = if (ln.isNull("qty")) "—" else ln.opt("qty").toString()
                val unit = rdStr(ln, "unit").ifBlank { "—" }
                val nm = rdStr(ln, "label").ifBlank { rdStr(ln, "name") }
                    .ifBlank { if (!ln.isNull("item_id")) "#${ln.opt("item_id")}" else "—" }
                Row(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(G.p.bg)
                        .border(1.dp, G.p.line, RoundedCornerShape(8.dp)).padding(horizontal = 10.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text("$qty $unit", style = G.text(12, FontWeight.Bold, G.p.accent).copy(fontFamily = FontFamily.Monospace), modifier = Modifier.width(84.dp))
                    Text(nm, style = G.text(13, FontWeight.SemiBold, G.p.text), modifier = Modifier.weight(1f))
                }
            }
        }
    }
}

@Composable
private fun RdFileInput(
    label: String,
    files: List<RdFileUpload>,
    onChange: (List<RdFileUpload>) -> Unit,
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
                                require(total <= RD_MAX_FILE_BYTES) { "Files must be under ${RD_MAX_FILE_BYTES / (1024 * 1024)} MB." }
                                out.write(buf, 0, r)
                            }
                            out.toByteArray()
                        } ?: ByteArray(0)
                        RdFileUpload(nm, mime, Base64.encodeToString(bytes, Base64.NO_WRAP), bytes.size.toLong())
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
                    GFaint(rdFmtBytes(f.size).ifBlank { f.mime })
                }
                IconButton(onClick = { onChange(files.filterIndexed { i, _ -> i != idx }) }) {
                    Icon(Icons.Outlined.Close, "Remove ${f.name}", tint = G.p.muted)
                }
            }
        }
    }
}

@Composable
private fun RdWfFormFields(
    fields: List<JSONObject>,
    data: MutableMap<String, Any?>,
    files: List<RdFileUpload>,
    onFilesChange: (List<RdFileUpload>) -> Unit,
) {
    val currencyField = remember(fields) { fields.firstOrNull { rdStr(it, "key") == "currency" } }
    val hasMoneyField = remember(fields) { fields.any { rdStr(it, "type") == "money" } }
    val needsVehicles = remember(fields) { fields.any { rdStr(it, "type") == "vehicle" } }
    val needsDrivers = remember(fields) { fields.any { rdStr(it, "type") == "driver" } }

    val vehicles = rememberLoad(key = needsVehicles) {
        if (!needsVehicles) emptyList()
        else runCatching { rdNormalizeFleet(Net.get("/app/api/fleet/vehicles"), "vehicle") }.getOrDefault(emptyList())
    }
    val drivers = rememberLoad(key = needsDrivers) {
        if (!needsDrivers) emptyList()
        else runCatching { rdNormalizeFleet(Net.get("/app/api/fleet/drivers"), "driver") }.getOrDefault(emptyList())
    }

    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        fields.forEach { f ->
            val key = rdStr(f, "key")
            if (key.isBlank()) return@forEach
            if (key == "currency" && hasMoneyField) return@forEach

            val t = rdStr(f, "type").ifBlank { "text" }
            val rawLabel = rdStr(f, "label").ifBlank { key }
            val label = rawLabel + if (f.optBoolean("required")) " *" else ""
            val ph = rdStr(f, "placeholder")
            val help = rdStr(f, "help")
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
                    val cOpts = currencyField?.optJSONArray("options")?.let { rdStrList(it) }.orEmpty().ifEmpty { RD_DEFAULT_CURRENCIES }
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        GField(label, cur?.toString() ?: "", { data[key] = it }, ph.ifBlank { "0.00" })
                        if (currencyField != null) {
                            GChoice(
                                rdStr(currencyField, "label").ifBlank { "Currency" },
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
                    val opts = rdStrList(f.optJSONArray("options"))
                    GChoice(label, opts.map { it to it }, cur?.toString() ?: "") { data[key] = it }
                }
                "multiselect" -> {
                    val opts = rdStrList(f.optJSONArray("options"))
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
                    RdFileInput(label, files.filter { (it.field.ifBlank { key }) == key }) { picked ->
                        val others = files.filter { (it.field.ifBlank { key }) != key }
                        onFilesChange(others + picked.map { it.copy(field = key) })
                    }
                }
                "stock_lines" -> {
                    RdStockLinesInput(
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
private fun RdStockLinesInput(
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
        val sku = rdStr(item, "sku")
        val nm = rdStr(item, "name")
        val itemLabel = if (sku.isNotBlank()) "$nm ($sku)" else nm
        val unit = rdStr(item, "unit").ifBlank { "pcs" }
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
                    Text(rdStr(r, "label").ifBlank { "#${r.optInt("item_id")}" }, style = G.text(13, FontWeight.SemiBold, G.p.text))
                    GFaint("${rdFmtNum(qty)} ${rdStr(r, "unit").ifBlank { "pcs" }}")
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
        val storeName = rdStr(catalog.value?.optJSONObject("store"), "name")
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
                    val unit = rdStr(item, "unit")
                    GRow(
                        rdStr(item, "name"),
                        listOf(rdStr(item, "sku"), rdStr(item, "category")).filter { it.isNotBlank() }.joinToString(" · "),
                        onClick = { upsert(item); pickerOpen = false },
                        trailing = {
                            GBadge(if (avail > 0) "${rdFmtNum(avail)} $unit" else "0 in stock", if (avail > 0) Tone.Ok else Tone.Neutral)
                        },
                    )
                }
            }
        }
    }
}
