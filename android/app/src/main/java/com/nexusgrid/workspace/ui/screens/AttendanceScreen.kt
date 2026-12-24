package com.nexusgrid.workspace.ui.screens

import android.Manifest
import android.content.Intent
import android.net.Uri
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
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
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Auth
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.policy.DeviceLocation
import com.nexusgrid.workspace.ui.Downloads
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlin.math.roundToInt

// Native version of the dashboard's Attendance page (frontend/src/pages/Attendance.tsx). Backend: attendance.py
private val ATT_WEEKDAYS = listOf("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
private val ATT_CODE_LABEL = mapOf(
    "present" to "Present", "late" to "Late", "remote" to "Worked remotely", "trip" to "Business trip",
    "half_day" to "Half day", "absent" to "Absent", "leave" to "On leave", "off" to "Day off", "none" to "No record"
)
private val ATT_CODE_SHORT = mapOf(
    "present" to "P", "late" to "L", "remote" to "R", "trip" to "T",
    "half_day" to "½", "absent" to "A", "leave" to "Lv", "off" to "–", "none" to ""
)
private val ATT_CORR_OPTIONS = listOf(
    "present" to "Present", "late" to "Late", "remote" to "Worked remotely", "trip" to "Business trip",
    "half_day" to "Half day", "absent" to "Absent", "leave" to "On leave", "off" to "Day off"
)

private fun JSONObject?.attStr(k: String, d: String = ""): String =
    if (this == null || !has(k) || isNull(k)) d else optString(k, d)

private fun attEnc(s: String): String = URLEncoder.encode(s, "UTF-8")
private fun attCurYm(): String = YearMonth.now().toString()
private fun attShiftYm(ym: String, delta: Int): String =
    runCatching { YearMonth.parse(ym).plusMonths(delta.toLong()).toString() }.getOrDefault(attCurYm())

private fun attMonthTitle(ym: String): String =
    runCatching { YearMonth.parse(ym).format(DateTimeFormatter.ofPattern("MMMM yyyy")) }.getOrDefault(ym)

private fun attFmtTimeIso(iso: String): String {
    if (iso.isBlank()) return "—"
    return parseTime(iso)?.atZoneSameInstant(ZoneId.systemDefault())?.format(DateTimeFormatter.ofPattern("HH:mm")) ?: iso
}

private fun attFmtDateShort(iso: String): String =
    runCatching { LocalDate.parse(iso.take(10)).format(DateTimeFormatter.ofPattern("EEE, d MMM")) }.getOrDefault(iso)

private fun attFmtDateLong(iso: String): String =
    runCatching { LocalDate.parse(iso.take(10)).format(DateTimeFormatter.ofPattern("EEE, d MMM yyyy")) }.getOrDefault(iso)

private fun attPyWeekday(iso: String): Int =
    runCatching { LocalDate.parse(iso.take(10)).dayOfWeek.value - 1 }.getOrDefault(0)

private fun attFormatWorkdays(arr: JSONArray?): String {
    val list = (0 until (arr?.length() ?: 0)).mapNotNull { i ->
        arr?.optInt(i, -1)?.takeIf { it in 0..6 }
    }.distinct().sorted().ifEmpty { listOf(0, 1, 2, 3, 4, 5) }
    val contiguous = list.indices.all { i -> i == 0 || list[i] == list[i - 1] + 1 }
    return if (contiguous && list.size >= 2) "${ATT_WEEKDAYS[list.first()]}–${ATT_WEEKDAYS[list.last()]}"
    else list.joinToString(", ") { ATT_WEEKDAYS[it] }
}

private fun attCodeTone(code: String): Tone = when (code) {
    "present" -> Tone.Ok
    "late" -> Tone.Warn
    "remote", "trip", "half_day" -> Tone.Info
    "absent" -> Tone.Crit
    else -> Tone.Neutral
}

@Composable
private fun attCodeColor(code: String): Color {
    val p = G.p
    return when (code) {
        "present" -> p.ok
        "late" -> p.warn
        "remote", "half_day" -> p.info
        "trip", "leave" -> Color(0xFF9333EA)
        "absent" -> p.crit
        "off" -> p.muted
        else -> p.line
    }
}

private fun attNumStr(o: JSONObject?, k: String): String {
    if (o == null || !o.has(k) || o.isNull(k)) return "0"
    val d = o.optDouble(k, 0.0)
    return if (d.isNaN()) "0" else if (d % 1.0 == 0.0) d.toInt().toString() else ((d * 10.0).roundToInt() / 10.0).toString()
}

private data class AttDayKey(val user: String, val name: String, val date: String, val initial: JSONObject? = null)

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun AttendanceScreen(n: NativeNav) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val authState by Net.auth.collectAsState()
    val appMe = (authState as? Auth.SignedIn)?.me

    var tab by remember { mutableStateOf("me") }
    var month by remember { mutableStateOf(attCurYm()) }
    val meLoad = rememberLoad(month, every = 60_000) { Net.getObj("/app/api/att/me?month=${attEnc(month)}") }
    val meData = meLoad.value

    var todaySnap by remember { mutableStateOf<JSONObject?>(null) }
    LaunchedEffect(meData) {
        if (meData != null && (meData.attStr("month") == attCurYm() || todaySnap == null)) {
            todaySnap = meData.optJSONObject("today")
        }
    }

    var punchBusy by remember { mutableStateOf(false) }
    var punchErr by remember { mutableStateOf("") }

    fun refreshTodayAndMe() {
        meLoad.reload()
        if (month != attCurYm()) {
            scope.launch {
                runCatching { Net.getObj("/app/api/att/me") }.onSuccess { cur ->
                    todaySnap = cur.optJSONObject("today")
                }
            }
        }
    }

    fun sendPunch(kind: String) {
        scope.launch {
            punchBusy = true
            punchErr = ""
            try {
                val loc = withTimeoutOrNull(5000) { DeviceLocation.current(ctx) }
                val body = JSONObject().put("kind", kind)
                if (loc != null && loc.has("lat") && loc.has("lon")) {
                    body.put("lat", loc.optDouble("lat")).put("lon", loc.optDouble("lon"))
                    if (loc.has("acc") && !loc.isNull("acc")) body.put("acc", loc.optDouble("acc"))
                } else {
                    body.put("lat", JSONObject.NULL).put("lon", JSONObject.NULL).put("acc", JSONObject.NULL)
                }
                Net.post("/app/api/att/punch", body)
                GToast.show(if (kind == "in") "Checked in" else "Checked out")
                refreshTodayAndMe()
            } catch (e: Exception) {
                val msg = e.message ?: "Could not record punch."
                punchErr = msg
                GToast.show(msg)
            } finally {
                punchBusy = false
            }
        }
    }

    var pendingPunchKind by remember { mutableStateOf<String?>(null) }
    val locPerm = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        val k = pendingPunchKind ?: return@rememberLauncherForActivityResult
        pendingPunchKind = null
        sendPunch(k)
    }

    fun triggerPunch(kind: String) {
        if (punchBusy) return
        if (DeviceLocation.permitted(ctx)) {
            sendPunch(kind)
        } else {
            pendingPunchKind = kind
            locPerm.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
        }
    }

    // Team sheet state
    var teamMonth by remember { mutableStateOf(attCurYm()) }
    var teamScope by remember { mutableStateOf("auto") }
    var teamDiv by remember { mutableStateOf("") }
    var teamQ by remember { mutableStateOf("") }
    val canTeam = meData?.optBoolean("can_team") == true
    val isEditor = meData?.optBoolean("is_editor") == true
    val sheetLoad = rememberLoad(Triple(tab == "sheet" && canTeam, teamMonth, Pair(teamScope, teamDiv))) {
        if (tab != "sheet" || !canTeam) JSONObject()
        else Net.getObj("/app/api/att/sheet?month=${attEnc(teamMonth)}&scope=${attEnc(teamScope)}&division=${attEnc(teamDiv)}")
    }

    // Corrections tab state
    val recentLoad = rememberLoad(tab == "corrections" && isEditor) {
        if (tab != "corrections" || !isEditor) JSONObject()
        else Net.getObj("/app/api/att/corrections?days=31")
    }
    val editorsLoad = rememberLoad(tab == "corrections" && isEditor) {
        if (tab != "corrections" || !isEditor) JSONObject()
        else Net.getObj("/app/api/att/editors")
    }

    var daySheet by remember { mutableStateOf<AttDayKey?>(null) }

    val activeTab = when {
        tab == "sheet" && canTeam -> "sheet"
        tab == "corrections" && isEditor -> "corrections"
        else -> "me"
    }

    GPage(
        "Attendance",
        "Daily check-ins, monthly records and team attendance.",
        Icons.Outlined.Schedule,
        Color(0xFF2563EB) to Color(0xFF9333EA),
        onBack = n::back,
        actions = {
            GButton("Ask for a correction", small = true) { n.open("/requests?new=attendance_fix") }
        }
    ) {
        when {
            meData == null && meLoad.error != null -> GError(meLoad.error, meLoad.reload)
            meData == null -> GSkeleton(4)
            else -> PullToRefreshBox(
                isRefreshing = meLoad.loading || (activeTab == "sheet" && sheetLoad.loading) || (activeTab == "corrections" && (recentLoad.loading || editorsLoad.loading)),
                onRefresh = {
                    refreshTodayAndMe()
                    if (activeTab == "sheet") sheetLoad.reload()
                    if (activeTab == "corrections") { recentLoad.reload(); editorsLoad.reload() }
                },
                modifier = Modifier.fillMaxSize()
            ) {
                val tabs = buildList {
                    add("me" to "Me")
                    if (canTeam) add("sheet" to "Team")
                    if (isEditor) add("corrections" to "Corrections")
                }

                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    if (tabs.size > 1) {
                        item { val ic = mapOf("me" to Icons.Outlined.Person, "sheet" to Icons.Outlined.Assignment, "corrections" to Icons.Outlined.EditNote)
                            GTabs(tabs.map { (k, l) -> GTab(k, l, ic[k]) }, activeTab) { tab = it }; Box(Modifier.fillMaxWidth().height(1.dp).background(G.p.line)) }
                    }

                    if (activeTab == "me") {
                        val activeToday = todaySnap ?: meData.optJSONObject("today")
                        val todayRec = activeToday?.optJSONObject("record")
                        val checkedIn = activeToday?.optBoolean("checked_in") == true
                        val lastPunch = activeToday?.optJSONObject("last_punch")
                        val sum = meData.optJSONObject("summary")
                        val hrs = meData.optJSONObject("hours")
                        val holidays = (0 until (meData.optJSONArray("holidays")?.length() ?: 0)).mapNotNull {
                            meData.optJSONArray("holidays")?.optString(it)?.takeIf { s -> s.isNotBlank() && s != "null" }
                        }
                        val days = meData.optJSONArray("days")?.objs().orEmpty()
                        val dayMap = days.associateBy { it.attStr("date") }

                        // Today punch card
                        item {
                            GCard(Modifier.fillMaxWidth()) {
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Text("Today", style = G.text(18, FontWeight.Bold, G.p.text), modifier = Modifier.weight(1f))
                                    if (todayRec != null) {
                                        val code = todayRec.attStr("code", "none")
                                        GBadge(todayRec.attStr("status").ifBlank { ATT_CODE_LABEL[code] ?: code }, attCodeTone(code))
                                    } else {
                                        GBadge(if (checkedIn) "Checked in" else "Not checked in yet", if (checkedIn) Tone.Ok else Tone.Neutral)
                                    }
                                }
                                Spacer(Modifier.height(10.dp))
                                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                    val firstIn = todayRec.attStr("first").ifBlank {
                                        if (checkedIn && lastPunch != null) attFmtTimeIso(lastPunch.attStr("at")) else "—"
                                    }
                                    val lastOut = todayRec.attStr("last").ifBlank { "—" }
                                    val hoursVal = todayRec?.optDouble("hours", 0.0)?.takeIf { !it.isNaN() && it > 0 }?.let { "$it h" } ?: "—"
                                    Column(Modifier.weight(1f)) {
                                        Text("First in", style = G.text(11, color = G.p.muted))
                                        Text(firstIn, style = G.num(16, FontWeight.Bold, G.p.text))
                                    }
                                    Column(Modifier.weight(1f)) {
                                        Text("Last out", style = G.text(11, color = G.p.muted))
                                        Text(lastOut, style = G.num(16, FontWeight.Bold, G.p.text))
                                    }
                                    Column(Modifier.weight(1f)) {
                                        Text("Hours", style = G.text(11, color = G.p.muted))
                                        Text(hoursVal, style = G.num(16, FontWeight.Bold, G.p.text))
                                    }
                                }
                                if (lastPunch != null && lastPunch.attStr("at").isNotBlank()) {
                                    Spacer(Modifier.height(6.dp))
                                    val lpKind = if (lastPunch.attStr("kind") == "out") "Check out" else "Check in"
                                    GFaint("Last punch: $lpKind at ${attFmtTimeIso(lastPunch.attStr("at"))} (${attFmtDateShort(lastPunch.attStr("at"))})")
                                }
                                if (punchErr.isNotBlank()) {
                                    Spacer(Modifier.height(6.dp))
                                    Text(punchErr, style = G.text(12, color = G.p.crit))
                                }
                                Spacer(Modifier.height(12.dp))
                                // the web's punch card: one big full-width button (green to check in, orange to check out), the correction link under it
                                val punchC = if (checkedIn) Color(0xFFEA580C) else Color(0xFF15803D)
                                Row(Modifier.fillMaxWidth().heightIn(min = 54.dp).clip(RoundedCornerShape(G.p.rCtl)).background(punchC.copy(alpha = if (punchBusy) .6f else 1f))
                                    .clickable(enabled = !punchBusy) { triggerPunch(if (checkedIn) "out" else "in") }.padding(vertical = 8.dp), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                                    Icon(Icons.Outlined.Schedule, null, tint = Color.White, modifier = Modifier.size(20.dp)); Spacer(Modifier.width(8.dp))
                                    Text(when { punchBusy -> "Sending…"; checkedIn -> "Check out"; else -> "Check in" }, style = G.text(17, FontWeight.SemiBold, Color.White))
                                }
                                Spacer(Modifier.height(8.dp))
                                Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(RoundedCornerShape(G.p.rCtl)).border(1.dp, G.p.line, RoundedCornerShape(G.p.rCtl)).background(G.p.card)
                                    .clickable { n.open("/requests?new=attendance_fix") }.padding(vertical = 8.dp), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                                    Icon(Icons.Outlined.EditCalendar, null, tint = G.p.text, modifier = Modifier.size(15.dp)); Spacer(Modifier.width(6.dp))
                                    Text("Ask for a correction", style = G.text(14, FontWeight.Medium, G.p.text))
                                }
                            }
                        }

                        // Month picker, summary chips, and calendar grid
                        item {
                            val ym = meData.attStr("month", month).ifBlank { month }
                            GCard(Modifier.fillMaxWidth()) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    IconButton(onClick = { month = attShiftYm(month, -1) }) {
                                        Icon(Icons.AutoMirrored.Outlined.KeyboardArrowLeft, "Previous month", tint = G.p.text)
                                    }
                                    Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                                        Text(attMonthTitle(ym), style = G.text(16, FontWeight.Bold, G.p.text))
                                        if (meLoad.loading) GFaint("Refreshing…")
                                    }
                                    IconButton(onClick = { month = attShiftYm(month, 1) }) {
                                        Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, "Next month", tint = G.p.text)
                                    }
                                }
                                if (sum != null) {
                                    Spacer(Modifier.height(8.dp))
                                    val rate = if (sum.isNull("rate")) "—" else "${attNumStr(sum, "rate")}%"
                                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                        GBadge("Rate $rate", Tone.Ok)
                                        GBadge("Worked ${attNumStr(sum, "worked")}", Tone.Neutral)
                                        GBadge("Late ${sum.optInt("late")}", Tone.Warn)
                                        GBadge("Absent ${sum.optInt("absent")}", Tone.Crit)
                                        GBadge("Leave ${sum.optInt("leave")}", Tone.Info)
                                        GBadge("Hours ${attNumStr(sum, "hours")} h", Tone.Neutral)
                                        if (sum.optInt("corrected") > 0) GBadge("Corrected ${sum.optInt("corrected")}", Tone.Info)
                                    }
                                }
                                Spacer(Modifier.height(12.dp))
                                AttCalendarGrid(
                                    ym = ym,
                                    dayMap = dayMap,
                                    onPickDay = { dateStr, rec ->
                                        daySheet = AttDayKey(
                                            user = appMe?.username ?: "",
                                            name = appMe?.name ?: "",
                                            date = dateStr,
                                            initial = rec
                                        )
                                    }
                                )
                                Spacer(Modifier.height(10.dp))
                                FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                    listOf(
                                        "present" to "Present", "late" to "Late", "remote" to "Remote / Trip",
                                        "half_day" to "Half day", "absent" to "Absent", "leave" to "Leave", "off" to "Off"
                                    ).forEach { (code, lbl) ->
                                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                            Box(Modifier.size(8.dp).clip(CircleShape).background(attCodeColor(code)))
                                            Text(lbl, style = G.text(11, color = G.p.muted))
                                        }
                                    }
                                }
                            }
                        }

                        // Daily log
                        item {
                            GSection("Daily log") {
                                GFaint("Tap any day for check-in locations, times and correction details")
                                Spacer(Modifier.height(8.dp))
                                if (days.isEmpty()) {
                                    GFaint("No attendance days recorded for ${attMonthTitle(meData.attStr("month", month))}.")
                                } else {
                                    days.forEach { r ->
                                        val code = r.attStr("code", "none")
                                        val statusLabel = r.attStr("status").ifBlank { ATT_CODE_LABEL[code] ?: code }
                                        val times = listOf(r.attStr("first").ifBlank { "—" }, r.attStr("last").ifBlank { "—" }).joinToString(" – ")
                                        val hrsTxt = r.optDouble("hours", 0.0).takeIf { !it.isNaN() && it > 0 }?.let { " · $it h" } ?: ""
                                        GRow(
                                            title = attFmtDateShort(r.attStr("date")),
                                            sub = "$times$hrsTxt",
                                            onClick = {
                                                daySheet = AttDayKey(
                                                    user = r.attStr("username").ifBlank { appMe?.username ?: "" },
                                                    name = r.attStr("name").ifBlank { appMe?.name ?: "" },
                                                    date = r.attStr("date"),
                                                    initial = r
                                                )
                                            },
                                            trailing = {
                                                Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                                                    if (r.optBoolean("corrected")) GBadge("Corrected", Tone.Info)
                                                    GBadge(statusLabel, attCodeTone(code))
                                                }
                                            }
                                        )
                                    }
                                }
                            }
                        }

                        // Schedule & Upcoming holidays
                        item {
                            GSection("Schedule") {
                                val start = hrs.attStr("start", "10:30")
                                val end = hrs.attStr("end", "19:30")
                                val grace = hrs?.optInt("grace_min", 10) ?: 10
                                Text(
                                    "Working hours $start–$end, grace $grace min, ${attFormatWorkdays(hrs?.optJSONArray("workdays"))}",
                                    style = G.text(13, color = G.p.text)
                                )
                            }
                        }
                        item {
                            GSection("Upcoming holidays") {
                                if (holidays.isEmpty()) GFaint("No upcoming holidays listed.")
                                else FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                    holidays.forEach { h -> GBadge(attFmtDateShort(h), Tone.Info) }
                                }
                            }
                        }
                    }

                    if (activeTab == "sheet" && canTeam) {
                        val sheet = sheetLoad.value
                        val divisions = (0 until (sheet?.optJSONArray("divisions")?.length() ?: 0)).mapNotNull {
                            sheet?.optJSONArray("divisions")?.optString(it)?.takeIf { s -> s.isNotBlank() && s != "null" }
                        }
                        val allPeople = sheet?.optJSONArray("people")?.objs().orEmpty()
                        val q = teamQ.trim().lowercase()
                        val filteredPeople = if (q.isBlank()) allPeople else allPeople.filter { p ->
                            listOf(p.attStr("name"), p.attStr("username"), p.attStr("division"), p.attStr("title"))
                                .joinToString(" ").lowercase().contains(q)
                        }
                        val effectiveScope = if (teamScope == "auto") {
                            if (isEditor || appMe?.role == "viewer" || appMe?.hr == true) "all" else "reports"
                        } else teamScope

                        item {
                            GCard(Modifier.fillMaxWidth()) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Column(Modifier.weight(1f)) {
                                        Text("Team attendance sheet", style = G.text(16, FontWeight.Bold, G.p.text))
                                        GFaint("${attMonthTitle(sheet.attStr("month", teamMonth))} · ${filteredPeople.size} ${if (filteredPeople.size == 1) "person" else "people"}")
                                    }
                                    GButton("Export CSV", small = true, icon = Icons.Outlined.Download) {
                                        Downloads.fetch(
                                            ctx,
                                            "/app/api/att/export.csv?month=${attEnc(teamMonth)}&scope=${attEnc(teamScope)}",
                                            "attendance_$teamMonth.csv"
                                        )?.let { GToast.show(it) }
                                    }
                                }
                                Spacer(Modifier.height(8.dp))
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    IconButton(onClick = { teamMonth = attShiftYm(teamMonth, -1) }) {
                                        Icon(Icons.AutoMirrored.Outlined.KeyboardArrowLeft, "Previous month", tint = G.p.text)
                                    }
                                    Text(attMonthTitle(teamMonth), style = G.text(15, FontWeight.SemiBold, G.p.text), modifier = Modifier.weight(1f), textAlign = TextAlign.Center)
                                    IconButton(onClick = { teamMonth = attShiftYm(teamMonth, 1) }) {
                                        Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, "Next month", tint = G.p.text)
                                    }
                                }
                                Spacer(Modifier.height(8.dp))
                                GChoice(
                                    "",
                                    listOf("reports" to "Direct reports", "all" to "Everyone I can see"),
                                    effectiveScope
                                ) { teamScope = it }
                                if (divisions.isNotEmpty()) {
                                    Spacer(Modifier.height(8.dp))
                                    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                        val opts = listOf("" to "All divisions") + divisions.map { it to it }
                                        opts.forEach { (k, lbl) ->
                                            val on = k == teamDiv
                                            Box(
                                                Modifier.defaultMinSize(minHeight = 48.dp).clip(CircleShape)
                                                    .background(if (on) G.p.accent else G.p.bg)
                                                    .border(1.dp, if (on) G.p.accent else G.p.line, CircleShape)
                                                    .clickable { teamDiv = k }
                                                    .padding(horizontal = 12.dp, vertical = 7.dp),
                                                contentAlignment = Alignment.Center
                                            ) {
                                                Text(lbl, style = G.text(12, FontWeight.SemiBold, if (on) G.p.onAccent else G.p.text))
                                            }
                                        }
                                    }
                                }
                                Spacer(Modifier.height(10.dp))
                                GSearch(teamQ, { teamQ = it }, "Search person…", Modifier.fillMaxWidth())
                            }
                        }

                        if (sheetLoad.error != null && sheet == null) {
                            item { GError(sheetLoad.error, sheetLoad.reload) }
                        } else if (sheetLoad.loading && sheet == null) {
                            item { GSkeleton(4) }
                        } else if (filteredPeople.isEmpty()) {
                            item { GEmpty("No attendance rows match your filters.") }
                        } else {
                            val sheetDays = sheet?.optJSONArray("days")?.objs().orEmpty()
                            val sheetHolidays = (0 until (sheet?.optJSONArray("holidays")?.length() ?: 0)).mapNotNull {
                                sheet?.optJSONArray("holidays")?.optString(it)
                            }.toSet()
                            val sheetWorkdays = (0 until (sheet?.optJSONArray("workdays")?.length() ?: 0)).mapNotNull {
                                sheet?.optJSONArray("workdays")?.optInt(it, -1)?.takeIf { d -> d in 0..6 }
                            }.toSet().ifEmpty { setOf(0, 1, 2, 3, 4, 5) }

                            // Totals summary
                            item {
                                var tWorked = 0.0; var tLate = 0; var tAbsent = 0; var tLeave = 0; var tHours = 0.0
                                filteredPeople.forEach { p ->
                                    val s = p.optJSONObject("summary")
                                    tWorked += s?.optDouble("worked", 0.0) ?: 0.0
                                    tLate += s?.optInt("late", 0) ?: 0
                                    tAbsent += s?.optInt("absent", 0) ?: 0
                                    tLeave += s?.optInt("leave", 0) ?: 0
                                    tHours += s?.optDouble("hours", 0.0) ?: 0.0
                                }
                                GCard(Modifier.fillMaxWidth()) {
                                    Text("Totals (${filteredPeople.size})", style = G.text(13, FontWeight.SemiBold, G.p.muted))
                                    Spacer(Modifier.height(6.dp))
                                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                        GBadge("Work ${(tWorked * 10.0).roundToInt() / 10.0}", Tone.Ok)
                                        GBadge("Late $tLate", Tone.Warn)
                                        GBadge("Abs $tAbsent", Tone.Crit)
                                        GBadge("Lv $tLeave", Tone.Info)
                                        GBadge("Hrs ${(tHours * 10.0).roundToInt() / 10.0}", Tone.Neutral)
                                    }
                                }
                            }

                            items(filteredPeople, key = { it.attStr("username") }) { person ->
                                val pName = person.attStr("name").ifBlank { person.attStr("username") }
                                val pUser = person.attStr("username")
                                val pSub = listOf(person.attStr("division"), person.attStr("title")).filter { it.isNotBlank() }.joinToString(" · ")
                                val pSum = person.optJSONObject("summary")
                                val rate = if (pSum == null || pSum.isNull("rate")) "—" else "${attNumStr(pSum, "rate")}%"
                                val cells = person.optJSONObject("cells") ?: JSONObject()

                                GCard(Modifier.fillMaxWidth()) {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Column(Modifier.weight(1f)) {
                                            Text(pName, style = G.text(15, FontWeight.Bold, G.p.text), maxLines = 1, overflow = TextOverflow.Ellipsis)
                                            if (pSub.isNotBlank()) GFaint(pSub)
                                        }
                                        GBadge(rate, Tone.Info)
                                    }
                                    Spacer(Modifier.height(8.dp))
                                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                        GBadge("Work ${attNumStr(pSum, "worked")}", Tone.Neutral)
                                        GBadge("Late ${pSum?.optInt("late") ?: 0}", Tone.Warn)
                                        GBadge("Abs ${pSum?.optInt("absent") ?: 0}", Tone.Crit)
                                        GBadge("Lv ${pSum?.optInt("leave") ?: 0}", Tone.Info)
                                        GBadge("Hrs ${attNumStr(pSum, "hours")}", Tone.Neutral)
                                    }
                                    if (sheetDays.isNotEmpty()) {
                                        Spacer(Modifier.height(10.dp))
                                        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                            sheetDays.forEach { d ->
                                                val dateStr = d.attStr("date")
                                                val cell = cells.optJSONObject(dateStr)
                                                val c = cell.attStr("code", "none")
                                                val isHol = dateStr in sheetHolidays
                                                val isWknd = attPyWeekday(dateStr) !in sheetWorkdays
                                                val bg = when {
                                                    c != "none" -> attCodeColor(c).copy(alpha = .16f)
                                                    isHol || isWknd -> G.p.line.copy(alpha = .35f)
                                                    else -> G.p.bg
                                                }
                                                Column(
                                                    Modifier.defaultMinSize(minWidth = 38.dp, minHeight = 48.dp).clip(RoundedCornerShape(8.dp))
                                                        .background(bg)
                                                        .border(1.dp, if (cell?.optBoolean("corrected") == true) G.p.info else G.p.line, RoundedCornerShape(8.dp))
                                                        .clickable { daySheet = AttDayKey(pUser, pName, dateStr) }
                                                        .padding(vertical = 4.dp, horizontal = 4.dp),
                                                    horizontalAlignment = Alignment.CenterHorizontally,
                                                    verticalArrangement = Arrangement.Center
                                                ) {
                                                    Text("${d.optInt("day")}", style = G.num(10, FontWeight.SemiBold, G.p.muted))
                                                    Text(
                                                        ATT_CODE_SHORT[c]?.ifBlank { "·" } ?: "·",
                                                        style = G.text(11, FontWeight.Bold, if (c == "none") G.p.muted else attCodeColor(c))
                                                    )
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }

                    if (activeTab == "corrections" && isEditor) {
                        item {
                            AttBulkCorrectionSection(
                                onDone = {
                                    recentLoad.reload()
                                    refreshTodayAndMe()
                                    if (canTeam) sheetLoad.reload()
                                }
                            )
                        }
                        item {
                            val recent = recentLoad.value?.optJSONArray("items")?.objs().orEmpty()
                            GSection("Recent corrections (last 31 days)", recent.size) {
                                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                                    GButton("Refresh", small = true, icon = Icons.Outlined.Refresh) { recentLoad.reload() }
                                }
                                Spacer(Modifier.height(6.dp))
                                when {
                                    recentLoad.error != null && recentLoad.value == null -> GError(recentLoad.error, recentLoad.reload)
                                    recentLoad.loading && recentLoad.value == null -> GSkeleton(3)
                                    recent.isEmpty() -> GFaint("No corrections recorded in the last 31 days.")
                                    else -> recent.forEach { c ->
                                        val code = c.attStr("code", "present")
                                        val label = c.attStr("label").ifBlank { ATT_CODE_LABEL[code] ?: code }
                                        val times = listOf(c.attStr("first_in"), c.attStr("last_out")).filter { it.isNotBlank() }.joinToString(" – ")
                                        val sub = listOfNotNull(
                                            c.attStr("date"),
                                            times.takeIf { it.isNotBlank() },
                                            c.attStr("was").takeIf { it.isNotBlank() }?.let { "was $it" },
                                            "by ${c.attStr("by")}",
                                            c.attStr("reason").takeIf { it.isNotBlank() },
                                            c.attStr("ref").takeIf { it.isNotBlank() }
                                        ).joinToString(" · ")
                                        GRow(
                                            title = c.attStr("name").ifBlank { c.attStr("username") },
                                            sub = sub,
                                            onClick = { daySheet = AttDayKey(c.attStr("username"), c.attStr("name"), c.attStr("date")) },
                                            trailing = { GBadge(label, attCodeTone(code)) }
                                        )
                                    }
                                }
                            }
                        }
                        item {
                            AttEditorsSection(
                                editorsLoad = editorsLoad,
                                onSaved = {
                                    editorsLoad.reload()
                                    refreshTodayAndMe()
                                }
                            )
                        }
                    }

                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }

    daySheet?.let { ds ->
        AttDayBottomSheet(
            dayKey = ds,
            isEditor = isEditor,
            onClose = { daySheet = null },
            onChanged = {
                refreshTodayAndMe()
                if (canTeam) sheetLoad.reload()
                if (isEditor) recentLoad.reload()
            }
        )
    }
}

@Composable
private fun AttCalendarGrid(
    ym: String,
    dayMap: Map<String, JSONObject>,
    onPickDay: (String, JSONObject?) -> Unit
) {
    val parsed = runCatching { YearMonth.parse(ym) }.getOrNull() ?: return
    val first = parsed.atDay(1)
    val leading = first.dayOfWeek.value - 1
    val daysCount = parsed.lengthOfMonth()
    val todayIso = LocalDate.now().toString()
    val cells = buildList<LocalDate?> {
        repeat(leading) { add(null) }
        for (d in 1..daysCount) add(parsed.atDay(d))
        while (size % 7 != 0) add(null)
    }

    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(Modifier.fillMaxWidth()) {
            ATT_WEEKDAYS.forEach { d ->
                Text(d, style = G.text(11, FontWeight.SemiBold, G.p.muted), textAlign = TextAlign.Center, modifier = Modifier.weight(1f))
            }
        }
        cells.chunked(7).forEach { week ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                week.forEach { date ->
                    if (date == null) {
                        Spacer(Modifier.weight(1f).height(52.dp))
                    } else {
                        val iso = date.toString()
                        val rec = dayMap[iso]
                        val code = rec.attStr("code", "none")
                        val isToday = iso == todayIso
                        val col = attCodeColor(code)
                        val bg = if (code == "none") G.p.bg else col.copy(alpha = .13f)
                        val hrs = rec?.optDouble("hours", 0.0)?.takeIf { !it.isNaN() && it > 0 }
                        Box(
                            Modifier.weight(1f).heightIn(min = 52.dp)
                                .clip(RoundedCornerShape(10.dp))
                                .background(bg)
                                .border(if (isToday) 2.dp else 1.dp, if (isToday) G.p.accent else G.p.line, RoundedCornerShape(10.dp))
                                .clickable { onPickDay(iso, rec) }
                                .padding(3.dp)
                        ) {
                            if (rec?.optBoolean("corrected") == true) {
                                Box(Modifier.size(6.dp).align(Alignment.TopEnd).clip(CircleShape).background(G.p.info))
                            }
                            Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.SpaceBetween) {
                                Text("${date.dayOfMonth}", style = G.num(11, FontWeight.SemiBold, G.p.text))
                                Text(ATT_CODE_SHORT[code] ?: "", style = G.text(11, FontWeight.Bold, if (code == "none") G.p.muted else col))
                                Text(if (hrs != null) "${hrs}h" else "", style = G.num(9, FontWeight.Medium, G.p.muted), maxLines = 1)
                            }
                        }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AttDayBottomSheet(
    dayKey: AttDayKey,
    isEditor: Boolean,
    onClose: () -> Unit,
    onChanged: () -> Unit
) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val dayLoad = rememberLoad(dayKey.user to dayKey.date) {
        Net.getObj("/app/api/att/day?user=${attEnc(dayKey.user)}&date=${attEnc(dayKey.date)}")
    }
    val detail = dayLoad.value
    val record = detail?.optJSONObject("record") ?: dayKey.initial
    val history = detail?.optJSONArray("correction_history")?.objs().orEmpty()

    var code by remember(dayKey) { mutableStateOf("present") }
    var firstIn by remember(dayKey) { mutableStateOf("") }
    var lastOut by remember(dayKey) { mutableStateOf("") }
    var reason by remember(dayKey) { mutableStateOf("") }
    var formErr by remember(dayKey) { mutableStateOf("") }
    var saving by remember { mutableStateOf(false) }

    var removingOpen by remember(dayKey) { mutableStateOf(false) }
    var removeReason by remember(dayKey) { mutableStateOf("") }
    var removing by remember { mutableStateOf(false) }

    LaunchedEffect(record) {
        if (record != null) {
            val c = record.attStr("code")
            if (c.isNotBlank() && c != "none") code = c
            firstIn = record.attStr("first").take(5)
            lastOut = record.attStr("last").take(5)
        }
    }

    val whoTitle = if (dayKey.name.isNotBlank()) "${dayKey.name} (${dayKey.user})" else dayKey.user

    GDialog(
        title = attFmtDateLong(dayKey.date),
        onDismiss = onClose,
        footer = { GButton("Close", onClick = onClose) }
    ) {
        GFaint(whoTitle)
        if (record != null) {
            val rc = record.attStr("code", "none")
            GBadge(record.attStr("status").ifBlank { ATT_CODE_LABEL[rc] ?: rc }, attCodeTone(rc))
        }

        when {
            dayLoad.loading && record == null -> GSkeleton(3)
            dayLoad.error != null && record == null -> GError(dayLoad.error, dayLoad.reload)
            record == null -> GFaint("No attendance record for this day.")
            else -> {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Column(Modifier.weight(1f)) { GFaint("First in"); Text(record.attStr("first").ifBlank { "—" }, style = G.num(14, FontWeight.Bold, G.p.text)) }
                    Column(Modifier.weight(1f)) { GFaint("Last out"); Text(record.attStr("last").ifBlank { "—" }, style = G.num(14, FontWeight.Bold, G.p.text)) }
                    Column(Modifier.weight(1f)) {
                        GFaint("Hours")
                        val h = record.optDouble("hours", 0.0).takeIf { !it.isNaN() && it > 0 }?.let { "$it h" } ?: "—"
                        Text(h, style = G.num(14, FontWeight.Bold, G.p.text))
                    }
                    Column(Modifier.weight(1f)) { GFaint("Source"); Text(record.attStr("source").ifBlank { "—" }, style = G.text(13, FontWeight.Medium, G.p.text)) }
                }
                val rc = record.attStr("code", "none")
                val lateMin = record.optInt("late_min", 0)
                KvRow("Status", "${record.attStr("status").ifBlank { ATT_CODE_LABEL[rc] ?: "—" }}${if (lateMin > 0) " ($lateMin min late)" else ""}")

                val appPunches = record.optJSONArray("app")?.objs().orEmpty()
                if (appPunches.isNotEmpty()) {
                    Text("App check-ins (${appPunches.size})", style = G.text(13, FontWeight.SemiBold, G.p.text))
                    appPunches.forEach { p ->
                        val pKind = if (p.attStr("kind") == "out") "Check out" else "Check in"
                        val acc = if (!p.isNull("acc")) " ±${p.optDouble("acc", 0.0).roundToInt()} m" else ""
                        val hasLoc = !p.isNull("lat") && !p.isNull("lon")
                        val lat = p.optDouble("lat", Double.NaN); val lon = p.optDouble("lon", Double.NaN)
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            GBadge(pKind, if (p.attStr("kind") == "out") Tone.Warn else Tone.Ok)
                            Text("${attFmtTimeIso(p.attStr("at"))}$acc", style = G.num(13, FontWeight.Medium, G.p.text), modifier = Modifier.weight(1f))
                            if (hasLoc && !lat.isNaN() && !lon.isNaN()) {
                                GButton("Map", small = true, icon = Icons.Outlined.Place) {
                                    runCatching {
                                        ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://www.openstreetmap.org/?mlat=$lat&mlon=$lon")))
                                    }
                                }
                            }
                        }
                    }
                }

                val corr = record.optJSONObject("correction")
                if (record.optBoolean("corrected") && corr != null) {
                    Text("Correction", style = G.text(13, FontWeight.SemiBold, G.p.text))
                    val atTxt = corr.attStr("at").takeIf { it.isNotBlank() }?.let { " · ${attFmtTimeIso(it)} (${attFmtDateShort(it)})" } ?: ""
                    KvRow("By", corr.attStr("by").ifBlank { "—" } + atTxt)
                    KvRow("Reason", corr.attStr("reason").ifBlank { "—" })
                    KvRow("Request ref", corr.attStr("ref"), mono = true)
                    val was = corr.optJSONObject("was")
                    if (was != null) {
                        val wc = was.attStr("code")
                        val wt = if (was.attStr("first").isNotBlank() || was.attStr("last").isNotBlank()) " (${was.attStr("first").ifBlank { "—" }} – ${was.attStr("last").ifBlank { "—" }})" else ""
                        val wh = was.optDouble("hours", 0.0).takeIf { !it.isNaN() && it > 0 }?.let { " · $it h" } ?: ""
                        KvRow("Before", "${ATT_CODE_LABEL[wc] ?: wc.ifBlank { "—" }}$wt$wh")
                    }
                }

                if (history.size > 1) {
                    Text("Correction history (${history.size})", style = G.text(13, FontWeight.SemiBold, G.p.text))
                    history.forEach { h ->
                        val hc = h.attStr("code")
                        val ht = if (h.attStr("first_in").isNotBlank() || h.attStr("last_out").isNotBlank()) " (${h.attStr("first_in").ifBlank { "—" }} – ${h.attStr("last_out").ifBlank { "—" }})" else ""
                        val cur = if (h.optBoolean("current")) " [Current]" else ""
                        val hSub = listOf(h.attStr("by").ifBlank { "—" }, h.attStr("reason").ifBlank { "—" }, h.attStr("ref")).filter { it.isNotBlank() }.joinToString(" · ")
                        GRow("${ATT_CODE_LABEL[hc] ?: hc}$ht$cur", hSub)
                    }
                }
            }
        }

        if (isEditor) {
            Spacer(Modifier.height(4.dp))
            Text("Correct this day", style = G.text(15, FontWeight.Bold, G.p.text))
            GChoice("Status", ATT_CORR_OPTIONS, code) { code = it }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.Bottom) {
                Column(Modifier.weight(1f)) {
                    GTimeButton("First in", firstIn, { firstIn = it })
                    if (firstIn.isNotBlank()) { Spacer(Modifier.height(4.dp)); GButton("Clear", small = true) { firstIn = "" } }
                }
                Column(Modifier.weight(1f)) {
                    GTimeButton("Last out", lastOut, { lastOut = it })
                    if (lastOut.isNotBlank()) { Spacer(Modifier.height(4.dp)); GButton("Clear", small = true) { lastOut = "" } }
                }
            }
            GField("Reason *", reason, { reason = it }, "Why is this day being corrected?")
            if (formErr.isNotBlank()) Text(formErr, style = G.text(12, color = G.p.crit))
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                GButton(if (saving) "Saving…" else "Save correction", primary = true, icon = Icons.Outlined.Check) {
                    if (saving) return@GButton
                    formErr = ""
                    val r = reason.trim()
                    if (r.length < 3) { formErr = "Please enter a reason (at least 3 characters)."; return@GButton }
                    val fi = firstIn.take(5)
                    val lo = lastOut.take(5)
                    if (fi.isNotBlank() && lo.isNotBlank() && lo <= fi) { formErr = "Last out must be after first in."; return@GButton }
                    saving = true
                    scope.launch {
                        runCatching {
                            Net.put("/app/api/att/corrections", JSONObject()
                                .put("username", dayKey.user).put("date_from", dayKey.date).put("code", code)
                                .put("first_in", fi).put("last_out", lo).put("reason", r))
                        }.onSuccess {
                            GToast.show("Attendance corrected")
                            reason = ""
                            dayLoad.reload()
                            onChanged()
                        }.onFailure { formErr = it.message ?: "Could not save correction." }
                        saving = false
                    }
                }
                val hasCorrection = record?.optBoolean("corrected") == true || history.isNotEmpty()
                if (hasCorrection && !removingOpen) {
                    GButton("Remove correction", icon = Icons.Outlined.Delete) {
                        formErr = ""
                        removingOpen = true
                    }
                }
            }
            if (removingOpen) {
                GField("Reason for removing correction *", removeReason, { removeReason = it }, "Enter reason (min 3 characters)…")
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    GButton("Cancel", small = true) { removingOpen = false; removeReason = "" }
                    GButton(if (removing) "Removing…" else "Confirm remove", small = true, primary = true) {
                        if (removing) return@GButton
                        val r = removeReason.trim()
                        if (r.length < 3) { formErr = "Please enter a reason to remove the correction (at least 3 characters)."; return@GButton }
                        removing = true
                        scope.launch {
                            runCatching {
                                Net.delete("/app/api/att/corrections?user=${attEnc(dayKey.user)}&date=${attEnc(dayKey.date)}&reason=${attEnc(r)}")
                            }.onSuccess {
                                GToast.show("Correction removed")
                                removingOpen = false
                                removeReason = ""
                                dayLoad.reload()
                                onChanged()
                            }.onFailure { formErr = it.message ?: "Could not remove correction." }
                            removing = false
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun AttBulkCorrectionSection(onDone: () -> Unit) {
    val scope = rememberCoroutineScope()
    var who by remember { mutableStateOf<List<Hit>>(emptyList()) }
    var fromDate by remember { mutableStateOf(LocalDate.now().toString()) }
    var toDate by remember { mutableStateOf(LocalDate.now().toString()) }
    var code by remember { mutableStateOf("present") }
    var firstIn by remember { mutableStateOf("") }
    var lastOut by remember { mutableStateOf("") }
    var workdaysOnly by remember { mutableStateOf(true) }
    var reason by remember { mutableStateOf("") }
    var err by remember { mutableStateOf("") }
    var doneMsg by remember { mutableStateOf("") }
    var confirmOpen by remember { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }

    GSection("Bulk attendance correction") {
        GFaint("Apply a correction to one day or a date range (up to 3 months)")
        Spacer(Modifier.height(8.dp))
        GPersonPicker("Person *", who, { who = it }, single = true)
        Spacer(Modifier.height(8.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            GDateButton("From date *", fromDate, { fromDate = it }, modifier = Modifier.weight(1f))
            GDateButton("To date", toDate, { toDate = it }, modifier = Modifier.weight(1f))
        }
        Spacer(Modifier.height(8.dp))
        GChoice("Status", ATT_CORR_OPTIONS, code) { code = it }
        Spacer(Modifier.height(8.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Column(Modifier.weight(1f)) {
                GTimeButton("First in", firstIn, { firstIn = it })
                if (firstIn.isNotBlank()) { Spacer(Modifier.height(4.dp)); GButton("Clear", small = true) { firstIn = "" } }
            }
            Column(Modifier.weight(1f)) {
                GTimeButton("Last out", lastOut, { lastOut = it })
                if (lastOut.isNotBlank()) { Spacer(Modifier.height(4.dp)); GButton("Clear", small = true) { lastOut = "" } }
            }
        }
        Spacer(Modifier.height(8.dp))
        GSwitch("Working days only (skip weekly days off and holidays)", workdaysOnly) { workdaysOnly = it }
        Spacer(Modifier.height(8.dp))
        GField("Reason *", reason, { reason = it }, "Reason for this correction…", lines = 2)
        if (err.isNotBlank()) { Spacer(Modifier.height(6.dp)); Text(err, style = G.text(12, color = G.p.crit)) }
        if (doneMsg.isNotBlank()) { Spacer(Modifier.height(6.dp)); Text(doneMsg, style = G.text(12, color = G.p.ok)) }
        Spacer(Modifier.height(10.dp))
        GButton(if (saving) "Saving…" else "Apply correction", primary = true, icon = Icons.Outlined.Check) {
            if (saving) return@GButton
            err = ""; doneMsg = ""
            val person = who.firstOrNull()
            if (person == null) { err = "Please select a person."; return@GButton }
            if (fromDate.isBlank()) { err = "Please choose a start date."; return@GButton }
            val end = toDate.ifBlank { fromDate }
            if (end < fromDate) { err = "End date cannot be before start date."; return@GButton }
            val fi = firstIn.take(5); val lo = lastOut.take(5)
            if (fi.isNotBlank() && lo.isNotBlank() && lo <= fi) { err = "Last out must be after first in."; return@GButton }
            if (reason.trim().length < 3) { err = "Please enter a reason (at least 3 characters)."; return@GButton }
            confirmOpen = true
        }
    }

    if (confirmOpen) {
        val person = who.firstOrNull()
        val end = toDate.ifBlank { fromDate }
        val rangeText = if (end != fromDate) "$fromDate to $end" else fromDate
        val timesText = if (firstIn.isNotBlank() || lastOut.isNotBlank()) "\nTimes: ${firstIn.ifBlank { "—" }} – ${lastOut.ifBlank { "—" }}" else ""
        GConfirm(
            title = "Save attendance correction",
            text = "Apply ${ATT_CODE_LABEL[code] ?: code} for ${person?.label ?: ""} (${person?.key ?: ""})?\nRange: $rangeText${if (workdaysOnly) " (working days only)" else " (all days)"}$timesText",
            confirm = "Save",
            onDismiss = { confirmOpen = false }
        ) {
            confirmOpen = false
            saving = true
            scope.launch {
                runCatching {
                    Net.put("/app/api/att/corrections", JSONObject()
                        .put("username", person?.key ?: "")
                        .put("date_from", fromDate)
                        .put("date_to", end)
                        .put("code", code)
                        .put("first_in", firstIn.take(5))
                        .put("last_out", lastOut.take(5))
                        .put("workdays_only", workdaysOnly)
                        .put("reason", reason.trim()))
                }.onSuccess { res ->
                    val count = res.optInt("days", 0)
                    val msg = "Corrected $count day${if (count == 1) "" else "s"}."
                    doneMsg = msg
                    GToast.show(msg)
                    reason = ""
                    onDone()
                }.onFailure { err = it.message ?: "Could not save correction."; GToast.show(err) }
                saving = false
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AttEditorsSection(editorsLoad: Loaded<JSONObject>, onSaved: () -> Unit) {
    val scope = rememberCoroutineScope()
    val serverList = editorsLoad.value?.optJSONArray("editors")?.objs().orEmpty()
    val savedKey = remember(serverList) { serverList.map { it.attStr("username") }.sorted().joinToString(",") }
    var draft by remember(savedKey) {
        mutableStateOf(serverList.map { it.attStr("username").lowercase() to it.attStr("name").ifBlank { it.attStr("username") } })
    }
    var addPick by remember { mutableStateOf<List<Hit>>(emptyList()) }
    var confirmOpen by remember { mutableStateOf(false) }
    val dirty = draft.map { it.first }.sorted().joinToString(",") != savedKey

    GSection("Attendance editors") {
        GFaint("Only these people can change or remove attendance records")
        Spacer(Modifier.height(8.dp))
        when {
            editorsLoad.error != null && editorsLoad.value == null -> GError(editorsLoad.error, editorsLoad.reload)
            editorsLoad.loading && editorsLoad.value == null -> GSkeleton(2)
            else -> {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    draft.forEach { (u, name) ->
                        Row(
                            Modifier.clip(CircleShape).background(G.p.accent.copy(alpha = .12f)).padding(start = 10.dp, end = 6.dp, top = 4.dp, bottom = 4.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text("$name ($u)", style = G.text(13, FontWeight.SemiBold, G.p.text))
                            if (draft.size > 1) {
                                IconButton(onClick = { draft = draft.filterNot { it.first == u } }, modifier = Modifier.size(48.dp)) {
                                    Icon(Icons.Outlined.Close, "Remove", Modifier.size(18.dp), tint = G.p.muted)
                                }
                            }
                        }
                    }
                }
                Spacer(Modifier.height(10.dp))
                GPersonPicker("Add an attendance editor…", addPick, { hits ->
                    val h = hits.firstOrNull() ?: return@GPersonPicker
                    val key = h.key.trim().lowercase()
                    if (key.isNotBlank() && draft.none { it.first == key }) {
                        draft = draft + (key to h.label.ifBlank { key })
                    }
                    addPick = emptyList()
                }, single = true, placeholder = "Add an attendance editor…")
                Spacer(Modifier.height(10.dp))
                if (dirty && draft.isNotEmpty()) {
                    GButton("Save editors", primary = true, icon = Icons.Outlined.Check) { confirmOpen = true }
                }
            }
        }
    }

    if (confirmOpen) {
        GConfirm(
            title = "Update attendance editors",
            text = "Set the attendance editors to:\n${draft.joinToString(", ") { "${it.second} (${it.first})" }}",
            confirm = "Save",
            onDismiss = { confirmOpen = false }
        ) {
            confirmOpen = false
            scope.launch {
                runCatching {
                    Net.put("/app/api/att/editors", JSONObject().put("users", JSONArray(draft.map { it.first })))
                }.onSuccess {
                    GToast.show("Attendance editors updated")
                    onSaved()
                }.onFailure { GToast.show(it.message ?: "Could not save editors") }
            }
        }
    }
}
