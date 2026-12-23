package com.nexusgrid.workspace.ui.screens

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Assignment
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlin.math.roundToInt

// Native version of the dashboard's Shift handover page (frontend/src/pages/Shift.tsx). Backend: shift.py
private val SHIFT_LIST = listOf("A", "B", "C", "Day", "Night")
private val SHIFT_SAFETY_LABEL = mapOf("ok" to "Safe / OK", "near_miss" to "Near miss", "incident" to "Incident")

private fun JSONObject?.shiftStr(k: String, d: String = ""): String =
    if (this == null || !has(k) || isNull(k)) d else optString(k, d)

private fun shiftEnc(s: String): String = URLEncoder.encode(s, "UTF-8")

private fun shiftFmtTime(iso: String): String {
    if (iso.isBlank()) return "—"
    return parseTime(iso)?.atZoneSameInstant(ZoneId.systemDefault())
        ?.format(DateTimeFormatter.ofPattern("d MMM, HH:mm")) ?: iso
}

private fun shiftSafetyTone(safety: String): Tone = when (safety) {
    "ok" -> Tone.Ok
    "near_miss" -> Tone.Warn
    "incident" -> Tone.Crit
    else -> Tone.Neutral
}

private fun shiftAreaKey(site: String, area: String): String =
    "${site.trim().lowercase()}::${area.trim().lowercase()}"

private fun shiftLoadRememberedKeys(ctx: Context, site: String, area: String): List<String> {
    if (site.trim().isEmpty()) return emptyList()
    return runCatching {
        val prefs = ctx.getSharedPreferences("nexus_shift_keys", Context.MODE_PRIVATE)
        val raw = JSONObject(prefs.getString("keys", "{}") ?: "{}")
        val arr = raw.optJSONArray(shiftAreaKey(site, area)) ?: return emptyList()
        (0 until arr.length()).mapNotNull { arr.optString(it).takeIf { s -> s.isNotBlank() } }
    }.getOrDefault(emptyList())
}

private fun shiftSaveRememberedKeys(ctx: Context, site: String, area: String, keys: List<String>) {
    if (site.trim().isEmpty()) return
    val clean = keys.map { it.trim() }.filter { it.isNotEmpty() }
    if (clean.isEmpty()) return
    runCatching {
        val prefs = ctx.getSharedPreferences("nexus_shift_keys", Context.MODE_PRIVATE)
        val raw = runCatching { JSONObject(prefs.getString("keys", "{}") ?: "{}") }.getOrDefault(JSONObject())
        raw.put(shiftAreaKey(site, area), JSONArray(clean))
        prefs.edit().putString("keys", raw.toString()).apply()
    }
}

private fun shiftFmtNum(v: Double): String {
    if (v.isNaN()) return "—"
    return if (v % 1.0 == 0.0) v.toInt().toString() else ((v * 100.0).roundToInt() / 100.0).toString()
}

private data class ShiftNumRow(val key: String, val value: String)

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun ShiftScreen(n: NativeNav) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()

    var tab by remember { mutableStateOf("logs") }
    var fSite by remember { mutableStateOf("") }
    var fArea by remember { mutableStateOf("") }
    var fDays by remember { mutableIntStateOf(14) }
    var fMine by remember { mutableStateOf(false) }

    val logsLoad = rememberLoad(listOf(fSite, fArea, fDays, fMine)) {
        val qs = buildString {
            append("days=$fDays")
            if (fSite.isNotBlank()) append("&site=${shiftEnc(fSite)}")
            if (fArea.isNotBlank()) append("&area=${shiftEnc(fArea)}")
            if (fMine) append("&mine=true")
        }
        Net.getObj("/app/api/shift/logs?$qs")
    }

    var sumDays by remember { mutableIntStateOf(30) }
    val sumLoad = rememberLoad((tab == "summary") to sumDays) {
        if (tab != "summary") JSONObject()
        else Net.getObj("/app/api/shift/summary?days=$sumDays")
    }

    var ackBusyId by remember { mutableStateOf<Int?>(null) }

    // Handover form state
    var formOpen by remember { mutableStateOf(true) }
    var siteSelect by remember { mutableStateOf("") }
    var customSite by remember { mutableStateOf("") }
    var area by remember { mutableStateOf("") }
    var shift by remember { mutableStateOf("Day") }
    var summaryText by remember { mutableStateOf("") }
    var issues by remember { mutableStateOf("") }
    var safety by remember { mutableStateOf("ok") }
    var safetyNote by remember { mutableStateOf("") }
    var numRows by remember { mutableStateOf(listOf(ShiftNumRow("", ""))) }
    var staffPresent by remember { mutableStateOf("") }
    var handedTo by remember { mutableStateOf<List<Hit>>(emptyList()) }
    var formErr by remember { mutableStateOf("") }
    var formBusy by remember { mutableStateOf(false) }

    val logsData = logsLoad.value
    val sites = remember(logsData) {
        val arr = logsData?.optJSONArray("sites")
        (0 until (arr?.length() ?: 0)).mapNotNull { arr?.optString(it)?.takeIf { s -> s.isNotBlank() && s != "null" } }
    }
    val areas = remember(logsData) {
        val arr = logsData?.optJSONArray("areas")
        (0 until (arr?.length() ?: 0)).mapNotNull { arr?.optString(it)?.takeIf { s -> s.isNotBlank() && s != "null" } }
    }
    val items = logsData?.optJSONArray("items")?.objs().orEmpty()
    val toAck = logsData?.optJSONArray("to_ack")?.objs().orEmpty()

    LaunchedEffect(sites) {
        if (siteSelect.isBlank() && logsData != null) {
            siteSelect = if (sites.isNotEmpty()) sites.first() else "__custom__"
        }
    }

    val activeSite = if (sites.isEmpty() || siteSelect == "__custom__") customSite.trim() else siteSelect.trim()

    LaunchedEffect(activeSite, area) {
        if (activeSite.isBlank()) return@LaunchedEffect
        val saved = shiftLoadRememberedKeys(ctx, activeSite, area)
        if (numRows.none { it.value.trim().isNotEmpty() } && saved.isNotEmpty()) {
            numRows = saved.map { ShiftNumRow(it, "") }
        }
    }

    fun ackLog(id: Int) {
        if (ackBusyId != null) return
        ackBusyId = id
        scope.launch {
            runCatching { Net.post("/app/api/shift/logs/$id/ack", JSONObject()) }
                .onSuccess { GToast.show("Marked as read"); logsLoad.reload() }
                .onFailure { GToast.show(it.message ?: "Failed") }
            ackBusyId = null
        }
    }

    fun submitHandover() {
        if (formBusy) return
        if (activeSite.isBlank()) { formErr = "Enter or choose a site."; return }
        if (summaryText.trim().length < 2) { formErr = "Write a brief summary of the shift."; return }
        if (safety != "ok" && safetyNote.trim().isBlank()) { formErr = "Describe the near miss or incident."; return }
        val staffNum = if (staffPresent.trim().isEmpty()) null else staffPresent.trim().toIntOrNull()
        if (staffPresent.trim().isNotEmpty() && (staffNum == null || staffNum < 0 || staffNum > 5000)) {
            formErr = "Staff present must be a valid number (0–5000)."; return
        }
        val numbersObj = JSONObject()
        val keysUsed = mutableListOf<String>()
        for (r in numRows) {
            val k = r.key.trim()
            val v = r.value.trim()
            if (k.isEmpty()) continue
            keysUsed.add(k)
            if (v.isEmpty()) continue
            val asDouble = v.toDoubleOrNull()
            if (asDouble != null && !asDouble.isNaN() && !asDouble.isInfinite()) {
                if (asDouble % 1.0 == 0.0 && v.toLongOrNull() != null) numbersObj.put(k, v.toLong())
                else numbersObj.put(k, asDouble)
            } else {
                numbersObj.put(k, v)
            }
        }

        formBusy = true
        formErr = ""
        scope.launch {
            val body = JSONObject()
                .put("site", activeSite)
                .put("area", area.trim())
                .put("shift", shift)
                .put("summary", summaryText.trim())
                .put("issues", issues.trim())
                .put("safety", safety)
                .put("safety_note", safetyNote.trim())
                .put("numbers", numbersObj)
                .put("staff_present", staffNum ?: JSONObject.NULL)
                .put("handed_to", handedTo.firstOrNull()?.key ?: "")
            runCatching { Net.post("/app/api/shift/logs", body) }
                .onSuccess {
                    shiftSaveRememberedKeys(ctx, activeSite, area, keysUsed)
                    GToast.show("Shift handover saved")
                    summaryText = ""; issues = ""; safety = "ok"; safetyNote = ""
                    staffPresent = ""; handedTo = emptyList()
                    numRows = if (keysUsed.isNotEmpty()) keysUsed.map { ShiftNumRow(it, "") } else listOf(ShiftNumRow("", ""))
                    logsLoad.reload()
                    if (tab == "summary") sumLoad.reload()
                }
                .onFailure {
                    val msg = it.message ?: "Could not save shift handover."
                    formErr = msg
                    GToast.show(msg)
                }
            formBusy = false
        }
    }

    GPage(
        "Shift handover",
        "Hand over your shift, acknowledge incoming notes, and review safety & production",
        Icons.AutoMirrored.Outlined.Assignment,
        Color(0xFF2563EB) to Color(0xFF7C3AED),
        onBack = n::back,
        actions = {
            GButton("Refresh", small = true, icon = Icons.Outlined.Refresh) {
                if (tab == "summary") sumLoad.reload() else logsLoad.reload()
            }
        }
    ) {
        PullToRefreshBox(
            isRefreshing = if (tab == "summary") sumLoad.loading else logsLoad.loading,
            onRefresh = { if (tab == "summary") sumLoad.reload() else logsLoad.reload() },
            modifier = Modifier.fillMaxSize()
        ) {
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (toAck.isNotEmpty()) {
                    item {
                        GSection("Waiting for your acknowledgement", toAck.size) {
                            GBadge("Action needed", Tone.Warn)
                            Spacer(Modifier.height(8.dp))
                            toAck.forEach { item ->
                                val sid = item.optInt("id")
                                val itemSafety = item.shiftStr("safety", "ok")
                                Column(
                                    Modifier.fillMaxWidth().padding(vertical = 6.dp)
                                        .clip(RoundedCornerShape(12.dp))
                                        .background(G.p.bg)
                                        .border(1.dp, G.p.line, RoundedCornerShape(12.dp))
                                        .padding(12.dp),
                                    verticalArrangement = Arrangement.spacedBy(6.dp)
                                ) {
                                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                        Text(
                                            item.shiftStr("site") + (item.shiftStr("area").takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""),
                                            style = G.text(14, FontWeight.Bold, G.p.text)
                                        )
                                        if (item.shiftStr("shift").isNotBlank()) GBadge("Shift ${item.shiftStr("shift")}", Tone.Info)
                                        GBadge(SHIFT_SAFETY_LABEL[itemSafety] ?: itemSafety, shiftSafetyTone(itemSafety))
                                    }
                                    GFaint("from ${item.shiftStr("author_name").ifBlank { item.shiftStr("author") }} · ${shiftFmtTime(item.shiftStr("at"))}")
                                    Text(item.shiftStr("summary"), style = G.text(14, color = G.p.text))
                                    if (item.shiftStr("issues").isNotBlank()) {
                                        Text("Open issues: ${item.shiftStr("issues")}", style = G.text(13, FontWeight.SemiBold, G.p.warn))
                                    }
                                    if (itemSafety != "ok" && item.shiftStr("safety_note").isNotBlank()) {
                                        Text("Safety: ${item.shiftStr("safety_note")}", style = G.text(13, FontWeight.SemiBold, G.p.crit))
                                    }
                                    GButton(
                                        text = if (ackBusyId == sid) "Saving…" else "I've read it",
                                        primary = true,
                                        icon = Icons.Outlined.Check
                                    ) { ackLog(sid) }
                                }
                            }
                        }
                    }
                }

                item {
                    GTabs(listOf(GTab("logs", "Handover & logs", Icons.Outlined.Assignment), GTab("summary", "Summary", Icons.Outlined.BarChart)), tab) { tab = it }
                    Box(Modifier.fillMaxWidth().height(1.dp).background(G.p.line))
                }

                if (tab == "logs") {
                    // Hand over my shift form
                    item {
                        GCard(Modifier.fillMaxWidth()) {
                            Row(
                                Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).clickable { formOpen = !formOpen },
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column(Modifier.weight(1f)) {
                                    Text("Hand over my shift", style = G.text(16, FontWeight.Bold, G.p.text))
                                    GFaint("Site, safety, production numbers & person taking over")
                                }
                                GButton(if (formOpen) "Hide" else "Open form", small = true) { formOpen = !formOpen }
                            }

                            if (formOpen) {
                                Spacer(Modifier.height(12.dp))
                                if (formErr.isNotBlank()) {
                                    Text(formErr, style = G.text(13, FontWeight.SemiBold, G.p.crit))
                                    Spacer(Modifier.height(8.dp))
                                }

                                if (sites.isNotEmpty()) {
                                    GChoice("Site *", sites.map { it to it } + ("__custom__" to "+ Other / new site…"), siteSelect) { siteSelect = it }
                                    if (siteSelect == "__custom__") {
                                        Spacer(Modifier.height(8.dp))
                                        GField("New site name", customSite, { customSite = it }, "Type site name (e.g. North plant)")
                                    }
                                } else {
                                    GField("Site *", customSite, { customSite = it }, "Site name (e.g. North plant)")
                                }

                                Spacer(Modifier.height(10.dp))
                                GField("Area / line", area, { area = it }, "e.g. Rolling mill, Packaging, Gate")
                                if (areas.isNotEmpty()) {
                                    Spacer(Modifier.height(6.dp))
                                    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                        areas.forEach { a ->
                                            val on = area == a
                                            Box(
                                                Modifier.defaultMinSize(minHeight = 48.dp)
                                                    .clip(CircleShape)
                                                    .background(if (on) G.p.accent else G.p.bg)
                                                    .border(1.dp, if (on) G.p.accent else G.p.line, CircleShape)
                                                    .clickable { area = a }
                                                    .padding(horizontal = 12.dp, vertical = 8.dp),
                                                contentAlignment = Alignment.Center,
                                            ) {
                                                Text(a, style = G.text(11, FontWeight.SemiBold, if (on) G.p.onAccent else G.p.muted))
                                            }
                                        }
                                    }
                                }

                                Spacer(Modifier.height(10.dp))
                                GChoice("Shift", SHIFT_LIST.map { it to it }, shift) { shift = it }

                                Spacer(Modifier.height(10.dp))
                                GField("What happened on this shift *", summaryText, { summaryText = it }, "Output, work completed, status of equipment…", lines = 3)

                                Spacer(Modifier.height(10.dp))
                                GField("Open problems / follow-ups", issues, { issues = it }, "Anything the next shift must watch or finish…", lines = 2)

                                Spacer(Modifier.height(10.dp))
                                GChoice("Safety", listOf("ok" to "OK", "near_miss" to "Near miss", "incident" to "Incident"), safety) { safety = it }

                                if (safety != "ok") {
                                    Spacer(Modifier.height(10.dp))
                                    GField(
                                        "Describe the ${if (safety == "incident") "incident" else "near miss"} *",
                                        safetyNote,
                                        { safetyNote = it },
                                        "What happened, where, who was involved, immediate action taken…",
                                        lines = 3
                                    )
                                    Spacer(Modifier.height(8.dp))
                                    GButton("File a full incident report", icon = Icons.Outlined.Warning) {
                                        n.open("/requests?new=safety_incident")
                                    }
                                }

                                Spacer(Modifier.height(12.dp))
                                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                    Text("Production & shift numbers", style = G.text(12, FontWeight.SemiBold, G.p.muted), modifier = Modifier.weight(1f))
                                    GButton("Add number", small = true, icon = Icons.Outlined.Add) {
                                        numRows = numRows + ShiftNumRow("", "")
                                    }
                                }
                                Spacer(Modifier.height(6.dp))
                                numRows.forEachIndexed { idx, row ->
                                    Row(Modifier.fillMaxWidth().padding(bottom = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                                        GField("", row.key, { v -> numRows = numRows.mapIndexed { i, x -> if (i == idx) x.copy(key = v) else x } }, "e.g. Billets (t)", modifier = Modifier.weight(1.2f))
                                        GField("", row.value, { v -> numRows = numRows.mapIndexed { i, x -> if (i == idx) x.copy(value = v) else x } }, "Value", modifier = Modifier.weight(0.8f))
                                        IconButton(onClick = {
                                            numRows = if (numRows.size > 1) numRows.filterIndexed { i, _ -> i != idx } else listOf(ShiftNumRow("", ""))
                                        }) {
                                            Icon(Icons.Outlined.Close, "Remove row", tint = G.p.muted)
                                        }
                                    }
                                }

                                Spacer(Modifier.height(8.dp))
                                GField("Staff present", staffPresent, { v -> staffPresent = v.filter(Char::isDigit).take(4) }, "Optional headcount")
                                Spacer(Modifier.height(10.dp))
                                GPersonPicker("Handed over to", handedTo, { handedTo = it }, single = true, placeholder = "Person taking over the next shift…")
                                Spacer(Modifier.height(12.dp))
                                GButton(
                                    text = if (formBusy) "Saving handover…" else "Submit shift handover",
                                    primary = true,
                                    icon = Icons.AutoMirrored.Outlined.Send
                                ) { submitHandover() }
                            }
                        }
                    }

                    // Filters
                    item {
                        GCard(Modifier.fillMaxWidth()) {
                            if (sites.isNotEmpty()) {
                                ShiftFilterRow(listOf("" to "All sites") + sites.map { it to it }, fSite) { fSite = it }
                                Spacer(Modifier.height(6.dp))
                            }
                            if (areas.isNotEmpty()) {
                                ShiftFilterRow(listOf("" to "All areas") + areas.map { it to it }, fArea) { fArea = it }
                                Spacer(Modifier.height(6.dp))
                            }
                            ShiftFilterRow(
                                listOf("7" to "Last 7 days", "14" to "Last 14 days", "30" to "Last 30 days", "90" to "Last 90 days"),
                                fDays.toString()
                            ) { fDays = it.toIntOrNull() ?: 14 }
                            Spacer(Modifier.height(6.dp))
                            GSwitch("Only mine", fMine) { fMine = it }
                        }
                    }

                    // Log cards
                    when {
                        logsLoad.loading && logsData == null -> item { GSkeleton(4) }
                        logsLoad.error != null -> item { GError(logsLoad.error, logsLoad.reload) }
                        items.isEmpty() -> item { GEmpty("No shift handovers match these filters.") }
                        else -> items(items, key = { it.optInt("id") }) { item ->
                            val itemSafety = item.shiftStr("safety", "ok")
                            val isAlert = itemSafety == "near_miss" || itemSafety == "incident"
                            val numsObj = item.optJSONObject("numbers")
                            val numKeys = numsObj?.keys()?.asSequence()?.toList().orEmpty()

                            GCard(Modifier.fillMaxWidth()) {
                                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                    Text(item.shiftStr("site"), style = G.text(16, FontWeight.Bold, G.p.text))
                                    if (item.shiftStr("area").isNotBlank()) GBadge(item.shiftStr("area"), Tone.Neutral)
                                    if (item.shiftStr("shift").isNotBlank()) GBadge("Shift ${item.shiftStr("shift")}", Tone.Info)
                                    GBadge(SHIFT_SAFETY_LABEL[itemSafety] ?: itemSafety, shiftSafetyTone(itemSafety))
                                }
                                Spacer(Modifier.height(4.dp))
                                GFaint("${item.shiftStr("day")} · ${shiftFmtTime(item.shiftStr("at"))}")
                                Spacer(Modifier.height(8.dp))
                                Text(item.shiftStr("summary"), style = G.text(14, color = G.p.text))

                                if (item.shiftStr("issues").isNotBlank()) {
                                    Spacer(Modifier.height(6.dp))
                                    Text("Open problems: ${item.shiftStr("issues")}", style = G.text(13, FontWeight.SemiBold, G.p.warn))
                                }
                                if (itemSafety != "ok" && item.shiftStr("safety_note").isNotBlank()) {
                                    Spacer(Modifier.height(6.dp))
                                    Text(
                                        item.shiftStr("safety_note"),
                                        style = G.text(13, FontWeight.SemiBold, if (itemSafety == "near_miss") G.p.warn else G.p.crit)
                                    )
                                }
                                if (isAlert) {
                                    Spacer(Modifier.height(8.dp))
                                    GButton("File a full incident report", small = true, icon = Icons.Outlined.Warning) {
                                        n.open("/requests?new=safety_incident")
                                    }
                                }
                                if (numKeys.isNotEmpty()) {
                                    Spacer(Modifier.height(8.dp))
                                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                        numKeys.forEach { k ->
                                            val v = numsObj?.opt(k)?.toString() ?: ""
                                            GBadge("$k: $v", Tone.Neutral)
                                        }
                                    }
                                }
                                Spacer(Modifier.height(8.dp))
                                val metaParts = buildList {
                                    add("By ${item.shiftStr("author_name").ifBlank { item.shiftStr("author") }}")
                                    if (!item.isNull("staff_present")) add("${item.optInt("staff_present")} staff")
                                    val to = item.shiftStr("handed_to")
                                    if (to.isNotBlank()) {
                                        val acked = item.shiftStr("acked_at")
                                        add("To $to" + if (acked.isNotBlank()) " · Read ${shiftFmtTime(acked)}" else " · Waiting ack")
                                    }
                                }
                                GFaint(metaParts.joinToString(" · "))
                            }
                        }
                    }
                } else {
                    // Summary tab
                    item {
                        GCard(Modifier.fillMaxWidth()) {
                            GChoice(
                                "Summary period",
                                listOf("7" to "Last 7 days", "30" to "Last 30 days", "90" to "Last 90 days", "365" to "Last 365 days"),
                                sumDays.toString()
                            ) { sumDays = it.toIntOrNull() ?: 30 }
                        }
                    }

                    val sum = sumLoad.value
                    when {
                        sumLoad.loading && (sum == null || sum.length() == 0) -> item { GSkeleton(4) }
                        sumLoad.error != null -> item { GError(sumLoad.error, sumLoad.reload) }
                        sum != null && sum.length() > 0 -> {
                            val days = sum.optInt("days", sumDays)
                            val dwi = sum.optInt("days_without_incident", days)
                            val sObj = sum.optJSONObject("safety") ?: JSONObject()
                            val okCount = sObj.optInt("ok", 0)
                            val nmCount = sObj.optInt("near_miss", 0)
                            val incCount = sObj.optInt("incident", 0)
                            val siteList = sum.optJSONArray("sites")?.objs().orEmpty()

                            item {
                                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                        GTile("Days without incident", "$dwi", "in last $days days", Modifier.weight(1f), if (dwi >= 14) Tone.Ok else Tone.Warn)
                                        GTile("Shifts OK", "$okCount", "no safety issues", Modifier.weight(1f), Tone.Ok)
                                    }
                                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                        GTile("Near misses", "$nmCount", "reported", Modifier.weight(1f), if (nmCount > 0) Tone.Warn else Tone.Neutral)
                                        GTile("Incidents", "$incCount", "reported", Modifier.weight(1f), if (incCount > 0) Tone.Crit else Tone.Neutral)
                                    }
                                }
                            }

                            item {
                                GSection("By site") {
                                    GFaint("Last $days days")
                                    Spacer(Modifier.height(8.dp))
                                    if (siteList.isEmpty()) {
                                        GFaint("No shift logs in this period.")
                                    } else {
                                        siteList.forEach { s ->
                                            val nums = s.optJSONObject("numbers")
                                            val nKeys = nums?.keys()?.asSequence()?.toList().orEmpty()
                                            Column(
                                                Modifier.fillMaxWidth().padding(vertical = 6.dp)
                                                    .clip(RoundedCornerShape(12.dp))
                                                    .background(G.p.bg)
                                                    .border(1.dp, G.p.line, RoundedCornerShape(12.dp))
                                                    .padding(12.dp),
                                                verticalArrangement = Arrangement.spacedBy(6.dp)
                                            ) {
                                                Text(s.shiftStr("site"), style = G.text(15, FontWeight.Bold, G.p.text))
                                                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                                    GBadge("Logs ${s.optInt("logs")}", Tone.Neutral)
                                                    GBadge("Near misses ${s.optInt("near_miss")}", if (s.optInt("near_miss") > 0) Tone.Warn else Tone.Neutral)
                                                    GBadge("Incidents ${s.optInt("incident")}", if (s.optInt("incident") > 0) Tone.Crit else Tone.Neutral)
                                                    nKeys.forEach { k ->
                                                        val v = nums?.optDouble(k, Double.NaN) ?: Double.NaN
                                                        GBadge("$k: ${shiftFmtNum(v)}", Tone.Info)
                                                    }
                                                }
                                            }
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

@Composable
private fun ShiftFilterRow(options: List<Pair<String, String>>, selected: String, onSelect: (String) -> Unit) {
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        options.forEach { (k, label) ->
            val on = k == selected
            Box(
                Modifier.defaultMinSize(minHeight = 48.dp)
                    .clip(CircleShape)
                    .background(if (on) G.p.accent else G.p.bg)
                    .border(1.dp, if (on) G.p.accent else G.p.line, CircleShape)
                    .clickable { onSelect(k) }
                    .padding(horizontal = 14.dp, vertical = 8.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(label, style = G.text(12, FontWeight.SemiBold, if (on) G.p.onAccent else G.p.text))
            }
        }
    }
}
