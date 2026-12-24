package com.nexusgrid.workspace.ui.screens

import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.Downloads
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.URLEncoder

// Native version of the dashboard's Expiry register page (frontend/src/pages/Expiry.tsx). Backend: registers.py
private fun JSONObject?.expStr(k: String, d: String = ""): String =
    if (this == null || !has(k) || isNull(k)) d else optString(k, d)

private fun expEnc(s: String): String = URLEncoder.encode(s, "UTF-8")

private fun expFmtDaysLeft(days: Int): String {
    if (days < 0) {
        val abs = -days
        return "expired $abs day${if (abs == 1) "" else "s"} ago"
    }
    return "$days day${if (days == 1) "" else "s"} left"
}

private fun expStateTone(state: String): Tone = when (state) {
    "expired" -> Tone.Crit
    "due" -> Tone.Warn
    "soon" -> Tone.Info
    "ok" -> Tone.Ok
    else -> Tone.Neutral
}

private fun expCsvCell(v: String): String {
    val safe = if (v.isNotEmpty() && v[0] in charArrayOf('=', '+', '-', '@')) "'$v" else v
    return "\"" + safe.replace("\"", "\"\"") + "\""
}

private fun expBuildCsv(items: List<JSONObject>): ByteArray {
    val header = listOf(
        "ID", "Kind", "Title", "Number", "Owner", "Username", "Division",
        "Team", "Issued", "Expires", "Days left", "Status", "File", "Archived", "Notes"
    )
    val sb = StringBuilder()
    sb.append(header.joinToString(",") { expCsvCell(it) }).append("\n")
    items.forEach { it ->
        val owner = it.expStr("owner")
        val ownerName = it.expStr("owner_name").ifBlank { if (owner.isNotBlank()) owner else "Company" }
        val daysLeft = it.optInt("days_left", 0)
        val row = listOf(
            it.optInt("id").toString(),
            it.expStr("kind"),
            it.expStr("title"),
            it.expStr("number"),
            ownerName,
            owner,
            it.expStr("division"),
            it.expStr("team"),
            it.expStr("issued"),
            it.expStr("expires"),
            daysLeft.toString(),
            expFmtDaysLeft(daysLeft),
            it.expStr("file"),
            if (it.optBoolean("archived")) "Yes" else "No",
            it.expStr("notes")
        )
        sb.append(row.joinToString(",") { expCsvCell(it) }).append("\n")
    }
    return byteArrayOf(0xEF.toByte(), 0xBB.toByte(), 0xBF.toByte()) + sb.toString().toByteArray(Charsets.UTF_8)
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun ExpiryScreen(n: NativeNav) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()

    var scopeTab by remember { mutableStateOf("mine") }
    var fKind by remember { mutableStateOf("") }
    var fTeam by remember { mutableStateOf("") }
    var fWithin by remember { mutableStateOf("0") }
    var fArchived by remember { mutableStateOf(false) }

    val load = rememberLoad(listOf(scopeTab, fKind, fWithin, fArchived)) {
        val qs = buildString {
            append("scope=${expEnc(scopeTab)}&archived=${if (fArchived) "true" else "false"}")
            if (fKind.isNotBlank()) append("&kind=${expEnc(fKind)}")
            if (fWithin.isNotBlank() && fWithin != "0") append("&within=${expEnc(fWithin)}")
        }
        Net.getObj("/app/api/expiry/items?$qs")
    }

    val data = load.value
    val isManager = data?.optBoolean("manager") == true
    LaunchedEffect(data) {
        if (data != null && !data.optBoolean("manager") && scopeTab == "all") {
            scopeTab = "mine"
        }
    }

    val kinds = remember(data) {
        val arr = data?.optJSONArray("kinds")
        (0 until (arr?.length() ?: 0)).mapNotNull { arr?.optString(it)?.takeIf { s -> s.isNotBlank() && s != "null" } }
    }
    val teams = remember(data) {
        val arr = data?.optJSONArray("teams")
        (0 until (arr?.length() ?: 0)).mapNotNull { arr?.optString(it)?.takeIf { s -> s.isNotBlank() && s != "null" } }
    }
    val counts = data?.optJSONObject("counts") ?: JSONObject()
    val rawItems = data?.optJSONArray("items")?.objs().orEmpty()
    val visibleItems = remember(rawItems, fTeam) {
        if (fTeam.isBlank()) rawItems else rawItems.filter { it.expStr("team") == fTeam }
    }

    var renewBusyId by remember { mutableStateOf<Int?>(null) }
    var editItem by remember { mutableStateOf<JSONObject?>(null) } // empty JSONObject() = add, non-empty = edit

    fun startRenewal(item: JSONObject) {
        val id = item.optInt("id")
        if (renewBusyId != null) return
        renewBusyId = id
        scope.launch {
            runCatching { Net.post("/app/api/expiry/items/$id/renew", JSONObject()) }
                .onSuccess { res ->
                    val ref = res.expStr("ref")
                    GToast.show(if (ref.isNotBlank()) "Renewal started ($ref)" else "Renewal started")
                    val reqId = res.optInt("id", 0)
                    if (reqId > 0) n.open("/requests/$reqId")
                }
                .onFailure { GToast.show(it.message ?: "Could not start renewal.") }
            renewBusyId = null
        }
    }

    GPage(
        "Expiry register",
        "Passports, visas, work permits, licences, insurance, contracts and renewal reminders.",
        Icons.Outlined.EventNote,
        Color(0xFF2563EB) to Color(0xFF7C3AED),
        onBack = n::back,
        actions = {
            if (isManager) {
                GButton("Add document", small = true, primary = true, icon = Icons.Outlined.Add) {
                    editItem = JSONObject()
                }
            }
        }
    ) {
        when {
            data == null && load.error != null -> GError(load.error, load.reload)
            data == null -> GSkeleton(4)
            else -> PullToRefreshBox(load.loading, load.reload, Modifier.fillMaxSize()) {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    if (isManager) {
                        item {
                            GSegmented(listOf("mine" to "Mine", "all" to "Everything"), scopeTab) { scopeTab = it }
                        }
                    }

                    // KPI strip
                    item {
                        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                GTile("Expired", "${counts.optInt("expired")}", "past expiry date", Modifier.weight(1f), Tone.Crit)
                                GTile("Due ≤ 30 days", "${counts.optInt("due")}", "urgent renewal", Modifier.weight(1f), Tone.Warn)
                            }
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                GTile("Soon ≤ 60 days", "${counts.optInt("soon")}", "plan ahead", Modifier.weight(1f), Tone.Info)
                                GTile("OK", "${counts.optInt("ok")}", "over 60 days left", Modifier.weight(1f), Tone.Ok)
                            }
                        }
                    }

                    // Filters & export toolbar
                    item {
                        GCard(Modifier.fillMaxWidth()) {
                            if (kinds.isNotEmpty()) {
                                ExpFilterRow(listOf("" to "All kinds") + kinds.map { it to it }, fKind) { fKind = it }
                                Spacer(Modifier.height(6.dp))
                            }
                            if (teams.isNotEmpty()) {
                                ExpFilterRow(listOf("" to "All teams") + teams.map { it to it }, fTeam) { fTeam = it }
                                Spacer(Modifier.height(6.dp))
                            }
                            ExpFilterRow(
                                listOf("0" to "All dates", "30" to "Within 30 days", "60" to "Within 60 days", "90" to "Within 90 days"),
                                fWithin
                            ) { fWithin = it }
                            Spacer(Modifier.height(6.dp))
                            GSwitch("Archived", fArchived) { fArchived = it }
                            Spacer(Modifier.height(8.dp))
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                GButton("Refresh", small = true, icon = Icons.Outlined.Refresh) { load.reload() }
                                GButton("Download CSV", small = true, icon = Icons.Outlined.Download) {
                                    if (visibleItems.isEmpty()) {
                                        GToast.show("Nothing to export")
                                        return@GButton
                                    }
                                    scope.launch {
                                        val b64 = withContext(Dispatchers.IO) {
                                            Base64.encodeToString(expBuildCsv(visibleItems), Base64.NO_WRAP)
                                        }
                                        val err = withContext(Dispatchers.IO) {
                                            Downloads.save(ctx, "expiry-register-$scopeTab.csv", "text/csv", b64)
                                        }
                                        if (err != null) GToast.show(err)
                                        else GToast.show("Exported")
                                    }
                                }
                            }
                        }
                    }

                    if (visibleItems.isEmpty()) {
                        item { GEmpty("No documents match these filters.") }
                    } else {
                        items(visibleItems, key = { it.optInt("id") }) { item ->
                            val id = item.optInt("id")
                            val kind = item.expStr("kind", "Other")
                            val title = item.expStr("title").ifBlank { kind }
                            val number = item.expStr("number")
                            val owner = item.expStr("owner")
                            val ownerName = item.expStr("owner_name").ifBlank { if (owner.isNotBlank()) owner else "Company" }
                            val div = item.expStr("division")
                            val team = item.expStr("team")
                            val issued = item.expStr("issued")
                            val expires = item.expStr("expires")
                            val daysLeft = item.optInt("days_left", 0)
                            val state = item.expStr("state", "ok")
                            val notes = item.expStr("notes")
                            val fileName = item.expStr("file")
                            val archived = item.optBoolean("archived")

                            GCard(Modifier.fillMaxWidth()) {
                                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                    GBadge(expFmtDaysLeft(daysLeft), expStateTone(state))
                                    GBadge(kind, Tone.Neutral)
                                    if (number.isNotBlank()) GBadge("#$number", Tone.Neutral)
                                    if (archived) GBadge("Archived", Tone.Neutral)
                                }
                                Spacer(Modifier.height(6.dp))
                                Text(title, style = G.text(16, FontWeight.Bold, G.p.text))
                                Spacer(Modifier.height(4.dp))
                                val meta = buildList {
                                    add("$ownerName${if (div.isNotBlank()) " ($div)" else ""}")
                                    if (team.isNotBlank()) add("Team: $team")
                                    if (expires.isNotBlank()) add("Expires: $expires")
                                    if (issued.isNotBlank()) add("Issued: $issued")
                                }.joinToString(" · ")
                                GFaint(meta)
                                if (notes.isNotBlank()) {
                                    Spacer(Modifier.height(6.dp))
                                    Text(notes, style = G.text(13, color = G.p.text))
                                }
                                Spacer(Modifier.height(10.dp))
                                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    if (fileName.isNotBlank()) {
                                        GButton("View file", small = true, icon = Icons.Outlined.Visibility) {
                                            Downloads.fetch(ctx, "/app/api/expiry/items/$id/file", fileName)?.let { GToast.show(it) }
                                        }
                                    }
                                    GButton(
                                        text = if (renewBusyId == id) "Starting…" else "Start renewal",
                                        small = true,
                                        primary = true,
                                        icon = Icons.Outlined.Refresh
                                    ) { startRenewal(item) }
                                    if (isManager) {
                                        GButton("Edit", small = true, icon = Icons.Outlined.Edit) { editItem = item }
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

    editItem?.let { item ->
        ExpEditDialog(
            item = item,
            kinds = kinds.ifEmpty { listOf("Other") },
            teams = teams.ifEmpty { listOf("HR", "Accounts", "Admin", "IT", "Transport") },
            onDismiss = { editItem = null },
            onSaved = {
                editItem = null
                load.reload()
            }
        )
    }
}

@Composable
private fun ExpFilterRow(options: List<Pair<String, String>>, selected: String, onSelect: (String) -> Unit) {
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        options.forEach { (k, label) ->
            val on = k == selected
            Box(
                Modifier.defaultMinSize(minHeight = 48.dp).clip(CircleShape)
                    .background(if (on) G.p.accent else G.p.bg)
                    .border(1.dp, if (on) G.p.accent else G.p.line, CircleShape)
                    .clickable { onSelect(k) }
                    .padding(horizontal = 12.dp, vertical = 7.dp),
                contentAlignment = androidx.compose.ui.Alignment.Center
            ) {
                Text(label, style = G.text(12, FontWeight.SemiBold, if (on) G.p.onAccent else G.p.text))
            }
        }
    }
}

@Composable
private fun ExpEditDialog(
    item: JSONObject,
    kinds: List<String>,
    teams: List<String>,
    onDismiss: () -> Unit,
    onSaved: () -> Unit
) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val editId = item.optInt("id", 0).takeIf { it > 0 }
    val initOwner = item.expStr("owner")

    var kind by remember(item) { mutableStateOf(item.expStr("kind").ifBlank { kinds.firstOrNull() ?: "Other" }) }
    var team by remember(item) { mutableStateOf(item.expStr("team").ifBlank { teams.firstOrNull() ?: "HR" }) }
    var title by remember(item) { mutableStateOf(item.expStr("title")) }
    var number by remember(item) { mutableStateOf(item.expStr("number")) }
    var company by remember(item) { mutableStateOf(editId != null && initOwner.isBlank()) }
    var ownerHits by remember(item) {
        mutableStateOf(
            if (initOwner.isNotBlank()) listOf(Hit("user", initOwner, item.expStr("owner_name").ifBlank { initOwner }, item.expStr("division")))
            else emptyList()
        )
    }
    var issued by remember(item) { mutableStateOf(item.expStr("issued")) }
    var expires by remember(item) { mutableStateOf(item.expStr("expires")) }
    var notes by remember(item) { mutableStateOf(item.expStr("notes")) }
    var archived by remember(item) { mutableStateOf(item.optBoolean("archived")) }
    val existingFile = item.expStr("file")
    var pickedFile by remember(item) { mutableStateOf<Triple<String, String, String>?>(null) } // name, mime, b64
    var saving by remember { mutableStateOf(false) }

    val filePicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri: Uri? ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    val name = ctx.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                        if (c.moveToFirst()) c.getString(0) else null
                    } ?: "document"
                    val mime = ctx.contentResolver.getType(uri) ?: "application/octet-stream"
                    val bytes = ctx.contentResolver.openInputStream(uri)?.use { inp ->
                        val out = java.io.ByteArrayOutputStream()
                        val buf = ByteArray(16 * 1024)
                        var total = 0
                        while (true) {
                            val r = inp.read(buf)
                            if (r < 0) break
                            total += r
                            require(total <= 12 * 1024 * 1024) { "File must be 12 MB or smaller." }
                            out.write(buf, 0, r)
                        }
                        out.toByteArray()
                    } ?: error("Could not open file.")
                    Triple(name, mime, Base64.encodeToString(bytes, Base64.NO_WRAP))
                }
            }.onSuccess { pickedFile = it }
                .onFailure { GToast.show(it.message ?: "Could not read file") }
        }
    }

    GDialog(
        title = if (editId != null) "Edit document" else "Add document",
        onDismiss = onDismiss,
        footer = {
            GButton("Cancel", onClick = onDismiss)
            GButton(if (saving) "Saving…" else "Save", primary = true, icon = Icons.Outlined.Check) {
                if (saving) return@GButton
                if (expires.isBlank()) { GToast.show("Expiry date is required."); return@GButton }
                val ownerKey = ownerHits.firstOrNull()?.key?.trim() ?: ""
                if (!company && ownerKey.isBlank()) { GToast.show("Choose an owner or mark as Company document."); return@GButton }
                saving = true
                scope.launch {
                    val body = JSONObject()
                        .put("id", editId ?: JSONObject.NULL)
                        .put("kind", kind)
                        .put("title", title.trim())
                        .put("number", number.trim())
                        .put("owner", if (company) "" else ownerKey)
                        .put("team", team)
                        .put("issued", if (issued.isBlank()) JSONObject.NULL else issued)
                        .put("expires", expires)
                        .put("notes", notes.trim())
                        .put("archived", archived)
                        .put("file", pickedFile?.let { (nm, mm, b64) ->
                            JSONObject().put("name", nm).put("mime", mm).put("data", b64)
                        } ?: JSONObject.NULL)
                    runCatching { Net.put("/app/api/expiry/items", body) }
                        .onSuccess {
                            GToast.show(if (editId != null) "Document updated" else "Document added")
                            onSaved()
                        }
                        .onFailure {
                            GToast.show(it.message ?: "Could not save document.")
                            saving = false
                        }
                }
            }
        }
    ) {
        GFaint("Track expiry dates and schedule automatic reminders.")
        GChoice("Kind", kinds.map { it to it }, kind) { kind = it }
        GChoice("Team", teams.map { it to it }, team) { team = it }
        GField("Title", title, { title = it }, "e.g. UAE Residence Visa, Trade Licence")
        GField("Document number", number, { number = it }, "Passport / licence / policy number")
        GSwitch("Company document", company) { checked ->
            company = checked
            if (checked) ownerHits = emptyList()
        }
        if (!company) {
            GPersonPicker("Owner", ownerHits, { ownerHits = it }, single = true, placeholder = "Search document holder…")
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            GDateButton("Issued", issued, { issued = it }, allowClear = true, modifier = Modifier.weight(1f))
            GDateButton("Expires *", expires, { expires = it }, modifier = Modifier.weight(1f))
        }
        GField("Notes", notes, { notes = it }, "Renewal instructions, sponsor, insurer…", lines = 3)
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("Document copy (optional)", style = G.text(12, FontWeight.SemiBold, G.p.muted))
            if (existingFile.isNotBlank() && pickedFile == null) {
                GFaint("Current file: $existingFile (uploading a new file replaces it)")
            }
            pickedFile?.let { (nm, _, _) ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    GBadge(nm, Tone.Info)
                    GButton("Clear", small = true) { pickedFile = null }
                }
            }
            GButton("Choose file", small = true, icon = Icons.Outlined.UploadFile) { filePicker.launch("*/*") }
        }
        GSwitch("Archive this document (stop reminders)", archived) { archived = it }
    }
}
