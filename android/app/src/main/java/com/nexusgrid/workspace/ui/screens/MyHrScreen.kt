package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.Downloads
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.net.URLEncoder
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale

// Native version of My HR (frontend/src/pages/MyHr.tsx). Backend: hr.py
// GET /app/api/hr/me, PUT /app/api/hr/me, GET /app/api/hr/attendance?from=&to=&user=, GET /app/api/hr/payslips/{id}/file.

private val MY_HR_BLOOD_GROUPS = listOf("", "A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-")
private val MY_HR_LEAVE_LABELS = mapOf(
    "annual" to "Annual leave",
    "sick" to "Sick leave",
    "unpaid" to "Unpaid leave",
    "other" to "Other",
)
private val MY_HR_TABS = listOf(
    "attendance" to "Attendance",
    "payslips" to "Payslips",
    "leave" to "Leave",
    "details" to "My details",
    "docs" to "Documents & letters",
    "holidays" to "Holidays",
)

private fun myHrStr(o: JSONObject?, key: String, fallback: String = ""): String =
    o?.optString(key)?.takeIf { it.isNotBlank() && it != "null" } ?: fallback

private fun myHrEnc(s: String): String = URLEncoder.encode(s, "UTF-8").replace("+", "%20")

private fun myHrNum(v: Double): String =
    if (v % 1.0 == 0.0) v.toInt().toString() else String.format(Locale.UK, "%.1f", v)

private fun myHrAttTone(status: String): Tone {
    val s = status.lowercase(Locale.ROOT)
    return when {
        s.isEmpty() -> Tone.Neutral
        s.startsWith("absent") -> Tone.Crit
        s.startsWith("late") || s.contains("left early") -> Tone.Warn
        s.startsWith("on leave") -> Tone.Info
        s.startsWith("present") -> Tone.Ok
        else -> Tone.Neutral
    }
}

private fun myHrDateShort(iso: String): String {
    if (iso.isBlank()) return "—"
    return runCatching {
        LocalDate.parse(iso.take(10)).format(DateTimeFormatter.ofPattern("EEE, d MMM", Locale.UK))
    }.getOrDefault(iso)
}

private fun myHrMonthLabel(ym: String): String =
    runCatching {
        YearMonth.parse(ym).format(DateTimeFormatter.ofPattern("MMMM yyyy", Locale.UK))
    }.getOrDefault(ym)

private fun myHrDocTone(daysLeft: Int): Tone = when {
    daysLeft < 0 -> Tone.Crit
    daysLeft <= 30 -> Tone.Crit
    daysLeft <= 60 -> Tone.Warn
    else -> Tone.Ok
}

private fun myHrDocLabel(daysLeft: Int): String = when {
    daysLeft < 0 -> {
        val abs = -daysLeft
        "Expired $abs day${if (abs == 1) "" else "s"} ago"
    }
    daysLeft == 0 -> "Expires today"
    else -> "$daysLeft day${if (daysLeft == 1) "" else "s"} left"
}

private fun myHrLetterTone(status: String): Tone = when (status.lowercase(Locale.ROOT)) {
    "approved", "done", "completed", "closed" -> Tone.Ok
    "rejected", "cancelled" -> Tone.Crit
    "returned", "pending" -> Tone.Warn
    else -> Tone.Info
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun MyHrScreen(n: NativeNav) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val data = rememberLoad(every = 120_000) { Net.getObj("/app/api/hr/me") }
    var tab by remember { mutableStateOf("attendance") }

    val nowYm = remember { YearMonth.now().toString() }
    var attMonth by remember { mutableStateOf("") }
    var attRows by remember { mutableStateOf<List<JSONObject>?>(null) }
    var attSum by remember { mutableStateOf<JSONObject?>(null) }
    var attLoading by remember { mutableStateOf(false) }
    var attErr by remember { mutableStateOf("") }
    var attRetry by remember { mutableIntStateOf(0) }

    val viewedIds = remember { mutableStateListOf<Int>() }

    var phone by remember { mutableStateOf("") }
    var personalEmail by remember { mutableStateOf("") }
    var emergencyName by remember { mutableStateOf("") }
    var emergencyPhone by remember { mutableStateOf("") }
    var emergencyRelation by remember { mutableStateOf("") }
    var address by remember { mutableStateOf("") }
    var bloodGroup by remember { mutableStateOf("") }
    var saving by remember { mutableStateOf(false) }

    val d = data.value
    val profile = d?.optJSONObject("profile")
    val username = myHrStr(profile, "username")
    val attObj = d?.optJSONObject("attendance")
    val serverMonth = myHrStr(attObj, "month", nowYm)

    LaunchedEffect(profile) {
        if (profile == null) return@LaunchedEffect
        phone = myHrStr(profile, "phone")
        personalEmail = myHrStr(profile, "personal_email")
        emergencyName = myHrStr(profile, "emergency_name")
        emergencyPhone = myHrStr(profile, "emergency_phone")
        emergencyRelation = myHrStr(profile, "emergency_relation")
        address = myHrStr(profile, "address")
        bloodGroup = myHrStr(profile, "blood_group")
    }

    LaunchedEffect(serverMonth) {
        if (attMonth.isBlank()) attMonth = serverMonth
    }

    LaunchedEffect(username, attMonth, serverMonth, attRetry) {
        if (username.isBlank() || attMonth.isBlank() || attMonth == serverMonth) {
            attRows = null
            attSum = null
            attErr = ""
            attLoading = false
            return@LaunchedEffect
        }
        attLoading = true
        attErr = ""
        val ym = runCatching { YearMonth.parse(attMonth) }.getOrNull()
        if (ym == null) {
            attLoading = false
            attErr = "Invalid month."
            return@LaunchedEffect
        }
        val from = ym.atDay(1).toString()
        val to = ym.atEndOfMonth().toString()
        runCatching {
            Net.getObj("/app/api/hr/attendance?from=${myHrEnc(from)}&to=${myHrEnc(to)}&user=${myHrEnc(username)}")
        }.onSuccess { res ->
            attRows = res.optJSONArray("rows")?.objs().orEmpty().sortedByDescending { myHrStr(it, "date") }
            attSum = res.optJSONObject("summary")
        }.onFailure { ex ->
            attRows = emptyList()
            attSum = null
            attErr = ex.message ?: "Could not load attendance."
        }
        attLoading = false
    }

    GPage(
        title = "My HR",
        sub = "Your profile, attendance, leave, payslips and HR documents.",
        icon = Icons.Outlined.Person,
        colors = G.p.accent to G.p.accent2,
        onBack = n::back,
        actions = {
            if (d?.optBoolean("has_team") == true) {
                GButton("My team", small = true, icon = Icons.Outlined.Groups) { n.open("/team") }
                Spacer(Modifier.width(6.dp))
            }
            if (d?.optBoolean("is_hr") == true) {
                GButton("HR desk", small = true, icon = Icons.Outlined.Badge) { n.open("/hr") }
            }
        },
    ) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null || profile == null -> GSkeleton(4)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                val leave = d.optJSONObject("leave") ?: JSONObject()
                val att = attObj ?: JSONObject()
                val payslips = d.optJSONArray("payslips")?.objs().orEmpty()
                val docs = d.optJSONArray("documents")?.objs().orEmpty()
                val letters = d.optJSONArray("letters")?.objs().orEmpty()
                val holidays = d.optJSONArray("holidays")?.let { a -> (0 until a.length()).mapNotNull { a.optString(it).takeIf { s -> s.isNotBlank() && s != "null" } } }.orEmpty()
                val openRequests = d.optInt("open_requests", 0)
                val unviewedCount = payslips.count { !it.optBoolean("viewed") && it.optInt("id") !in viewedIds }
                val expiringSoon = docs.count { it.optInt("days_left", 999) <= 60 }

                val deptDiv = listOf(myHrStr(profile, "department"), myHrStr(profile, "division")).filter { it.isNotBlank() }.joinToString(" · ")
                val empNo = myHrStr(profile, "emp_no")
                val lineManager = myHrStr(profile, "line_manager")
                val lineManagerName = myHrStr(profile, "line_manager_name")
                val site = myHrStr(profile, "site")
                val email = myHrStr(profile, "email")
                val years = if (profile.has("years") && !profile.isNull("years")) profile.optDouble("years") else null
                val onTerminal = att.optBoolean("on_terminal")
                val curAttSum = att.optJSONObject("summary") ?: JSONObject()

                val tabOptions = MY_HR_TABS.map { (k, label) ->
                    if (k == "payslips" && unviewedCount > 0) k to "$label ($unviewedCount)" else k to label
                }

                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(14.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    // Profile Header Card
                    item {
                        GCard(Modifier.fillMaxWidth()) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                GAvatar(myHrStr(profile, "name", username), username, size = 54.dp)
                                Spacer(Modifier.width(12.dp))
                                Column(Modifier.weight(1f)) {
                                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        Text(myHrStr(profile, "name", username), style = G.text(18, FontWeight.Bold, G.p.text), modifier = Modifier.weight(1f, fill = false))
                                        if (empNo.isNotBlank()) GBadge("#$empNo", Tone.Info)
                                    }
                                    val roleLine = listOf(myHrStr(profile, "title"), deptDiv).filter { it.isNotBlank() }.joinToString(" · ").ifBlank { username }
                                    Text(roleLine, style = G.text(13, color = G.p.muted))
                                }
                            }
                            Spacer(Modifier.height(10.dp))
                            if (lineManager.isNotBlank()) {
                                GRow(
                                    title = "Line manager: ${lineManagerName.ifBlank { lineManager }}",
                                    sub = "Tap to view profile",
                                    onClick = { n.open("/people/${myHrEnc(lineManager)}") },
                                    leading = { Icon(Icons.Outlined.Groups, null, tint = G.p.muted, modifier = Modifier.size(18.dp)) },
                                )
                            } else {
                                KvRow("Line manager", "Not set")
                            }
                            if (site.isNotBlank()) KvRow("Site", site)
                            if (email.isNotBlank()) KvRow("Email", email)
                            Row(horizontalArrangement = Arrangement.spacedBy(16.dp), modifier = Modifier.padding(top = 6.dp)) {
                                Column {
                                    Text("Employee no", style = G.text(11, color = G.p.muted))
                                    Text(empNo.ifBlank { "—" }, style = G.num(14, FontWeight.Bold, G.p.text))
                                }
                                Column {
                                    Text("Service", style = G.text(11, color = G.p.muted))
                                    val yrText = years?.let { "${myHrNum(it)} yr${if (it == 1.0) "" else "s"}" } ?: "—"
                                    Text(yrText, style = G.num(14, FontWeight.Bold, G.p.text))
                                }
                            }
                        }
                    }

                    // Top KPI Tiles
                    item {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                GTile(
                                    label = "Annual leave left",
                                    value = "${myHrNum(leave.optDouble("left", 0.0))} d",
                                    hint = "${myHrNum(leave.optDouble("entitled", 0.0))} entitled · ${myHrNum(leave.optDouble("used", 0.0))} used · ${myHrNum(leave.optDouble("pending", 0.0))} pending",
                                    modifier = Modifier.weight(1f),
                                    tone = Tone.Ok,
                                )
                                GTile(
                                    label = "This month's attendance",
                                    value = if (onTerminal) "${curAttSum.optInt("present", 0)} present" else "—",
                                    hint = if (onTerminal) "${curAttSum.optInt("late", 0)} late · ${curAttSum.optInt("absent", 0)} absent · ${myHrNum(curAttSum.optDouble("hours", 0.0))} h"
                                    else "Your site has no attendance terminal yet",
                                    modifier = Modifier.weight(1f),
                                )
                            }
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                GTile(
                                    label = "Open requests",
                                    value = "$openRequests",
                                    hint = "View submitted →",
                                    modifier = Modifier.weight(1f),
                                    tone = if (openRequests > 0) Tone.Warn else Tone.Neutral,
                                )
                                GTile(
                                    label = "Documents expiring",
                                    value = "$expiringSoon",
                                    hint = "${docs.size} tracked · register →",
                                    modifier = Modifier.weight(1f),
                                    tone = if (expiringSoon > 0) Tone.Warn else Tone.Neutral,
                                )
                            }
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                GButton("Request leave", small = true, primary = true, icon = Icons.Outlined.Add) { n.open("/leave") }
                                GButton("Requests", small = true) { n.open("/requests?box=mine") }
                                GButton("Expiry register", small = true) { n.open("/expiry") }
                            }
                        }
                    }

                    // Tabs
                    item {
                        GSegmented(tabOptions, tab) { tab = it }
                    }

                    // Tab: Attendance
                    if (tab == "attendance") {
                        item {
                            val activeMonth = attMonth.ifBlank { serverMonth }
                            val isCurrent = activeMonth == serverMonth
                            val shownDays = if (!isCurrent) attRows.orEmpty() else att.optJSONArray("days")?.objs().orEmpty()
                            val shownSummary = if (!isCurrent) attSum else curAttSum
                            val hrs = att.optJSONObject("hours")
                            val shiftSub = if (hrs != null && myHrStr(hrs, "start").isNotBlank() && myHrStr(hrs, "end").isNotBlank()) {
                                val grace = if (hrs.has("grace_min") && !hrs.isNull("grace_min")) " (${hrs.optInt("grace_min")} min grace)" else ""
                                "Shift ${myHrStr(hrs, "start")} – ${myHrStr(hrs, "end")}$grace"
                            } else {
                                "Daily clock-in and clock-out times"
                            }
                            val canNext = runCatching { YearMonth.parse(activeMonth).isBefore(YearMonth.parse(nowYm)) }.getOrDefault(false)

                            GSection("Attendance") {
                                Text(shiftSub, style = G.text(12, color = G.p.muted))
                                Spacer(Modifier.height(8.dp))
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    IconButton(onClick = {
                                        runCatching { YearMonth.parse(activeMonth).minusMonths(1).toString() }.getOrNull()?.let { attMonth = it }
                                    }) {
                                        Icon(Icons.AutoMirrored.Outlined.KeyboardArrowLeft, "Previous month", tint = G.p.text)
                                    }
                                    Text(
                                        myHrMonthLabel(activeMonth),
                                        style = G.text(14, FontWeight.SemiBold, G.p.text),
                                        modifier = Modifier.weight(1f),
                                    )
                                    if (!isCurrent) {
                                        GButton("Current", small = true) { attMonth = serverMonth }
                                        Spacer(Modifier.width(4.dp))
                                    }
                                    IconButton(
                                        enabled = canNext,
                                        onClick = {
                                            runCatching { YearMonth.parse(activeMonth).plusMonths(1).toString() }.getOrNull()?.let { attMonth = it }
                                        },
                                    ) {
                                        Icon(
                                            Icons.AutoMirrored.Outlined.KeyboardArrowRight,
                                            "Next month",
                                            tint = if (canNext) G.p.text else G.p.muted.copy(alpha = 0.35f),
                                        )
                                    }
                                }
                                if (shownSummary != null) {
                                    Spacer(Modifier.height(6.dp))
                                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                        GBadge("Present ${shownSummary.optInt("present", 0)}", Tone.Ok)
                                        GBadge("Late ${shownSummary.optInt("late", 0)}", Tone.Warn)
                                        GBadge("Absent ${shownSummary.optInt("absent", 0)}", Tone.Crit)
                                        GBadge("Hours ${myHrNum(shownSummary.optDouble("hours", 0.0))}")
                                        val lateMin = shownSummary.optInt("late_min", 0)
                                        if (lateMin > 0) GBadge("Late total $lateMin min", Tone.Warn)
                                    }
                                }
                                Spacer(Modifier.height(10.dp))
                                when {
                                    attLoading -> GSkeleton(2)
                                    attErr.isNotBlank() -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                        Text(attErr, style = G.text(13, color = toneColor(Tone.Crit)))
                                        GButton("Retry", small = true) { attRetry++ }
                                    }
                                    shownDays.isEmpty() -> GFaint(
                                        if (onTerminal || !isCurrent) "No attendance records for this month."
                                        else "Your site has no attendance terminal yet.",
                                    )
                                    else -> shownDays.forEach { row ->
                                        val first = myHrStr(row, "first", "—")
                                        val last = myHrStr(row, "last").ifBlank { myHrStr(row, "last_out", "—") }
                                        val h = if (row.has("hours") && !row.isNull("hours")) "${myHrNum(row.optDouble("hours"))} h" else "—"
                                        val status = myHrStr(row, "status", "—")
                                        GRow(
                                            title = myHrDateShort(myHrStr(row, "date")),
                                            sub = "In: $first · Out: $last · $h",
                                            trailing = { GBadge(status, myHrAttTone(status)) },
                                        )
                                    }
                                }
                            }
                        }
                    }

                    // Tab: Payslips
                    if (tab == "payslips") {
                        item {
                            val grouped = payslips.groupBy { myHrStr(it, "month") }
                            GSection("Payslips", payslips.size) {
                                Text("${payslips.size} document${if (payslips.size == 1) "" else "s"}", style = G.text(12, color = G.p.muted))
                                Spacer(Modifier.height(8.dp))
                                if (grouped.isEmpty()) {
                                    GFaint("No payslips uploaded yet.")
                                } else {
                                    grouped.forEach { (month, items) ->
                                        Text(
                                            myHrMonthLabel(month).uppercase(Locale.ROOT),
                                            style = G.text(11, FontWeight.SemiBold, G.p.muted),
                                            modifier = Modifier.padding(top = 8.dp, bottom = 4.dp),
                                        )
                                        items.forEach { s ->
                                            val sid = s.optInt("id")
                                            val kind = myHrStr(s, "kind", "Payslip")
                                            val fname = myHrStr(s, "name", "${kind}_$month.pdf")
                                            val isNew = !s.optBoolean("viewed") && sid !in viewedIds
                                            GRow(
                                                title = if (isNew) "$kind · new" else kind,
                                                sub = "$fname · Uploaded ${myHrDateShort(myHrStr(s, "at"))}",
                                                trailing = {
                                                    GButton("Open", small = true, primary = true, icon = Icons.Outlined.Download) {
                                                        if (sid !in viewedIds) viewedIds.add(sid)
                                                        Downloads.fetch(ctx, "/app/api/hr/payslips/$sid/file", fname)?.let { GToast.show(it) }
                                                    }
                                                },
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }

                    // Tab: Leave
                    if (tab == "leave") {
                        item {
                            val byKind = leave.optJSONObject("by_kind") ?: JSONObject()
                            GSection("Leave balance (${LocalDate.now().year})") {
                                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                                    Text("Entitlement and days taken this year", style = G.text(12, color = G.p.muted), modifier = Modifier.weight(1f))
                                    GButton("Request leave", small = true, primary = true, icon = Icons.Outlined.Add) { n.open("/leave") }
                                }
                                Spacer(Modifier.height(8.dp))
                                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                    GBadge("Entitled ${myHrNum(leave.optDouble("entitled", 0.0))} d")
                                    GBadge("Used ${myHrNum(leave.optDouble("used", 0.0))} d")
                                    GBadge("Pending ${myHrNum(leave.optDouble("pending", 0.0))} d", Tone.Warn)
                                    GBadge("Left ${myHrNum(leave.optDouble("left", 0.0))} d", Tone.Ok)
                                }
                                Spacer(Modifier.height(10.dp))
                                Text("Approved days by kind", style = G.text(13, FontWeight.SemiBold, G.p.muted))
                                Spacer(Modifier.height(4.dp))
                                val keys = byKind.keys().asSequence().toList()
                                if (keys.isEmpty()) {
                                    GFaint("No approved leave taken this year.")
                                } else {
                                    keys.forEach { k ->
                                        GRow(
                                            title = MY_HR_LEAVE_LABELS[k] ?: k,
                                            trailing = { GBadge("${myHrNum(byKind.optDouble(k, 0.0))} d", Tone.Info) },
                                        )
                                    }
                                }
                            }
                        }
                        item {
                            val upcoming = leave.optJSONArray("upcoming")?.objs().orEmpty()
                            GSection("Upcoming leave", upcoming.size) {
                                Text("Approved and pending", style = G.text(12, color = G.p.muted))
                                Spacer(Modifier.height(6.dp))
                                if (upcoming.isEmpty()) {
                                    GFaint("No upcoming leave scheduled.")
                                } else {
                                    upcoming.forEach { u ->
                                        val kind = myHrStr(u, "kind")
                                        val st = myHrStr(u, "start")
                                        val en = myHrStr(u, "end")
                                        val days = u.optDouble("days", 0.0)
                                        val status = myHrStr(u, "status")
                                        val range = if (st == en) myHrDateShort(st) else "${myHrDateShort(st)} – ${myHrDateShort(en)}"
                                        GRow(
                                            title = MY_HR_LEAVE_LABELS[kind] ?: kind,
                                            sub = "$range · ${myHrNum(days)} day${if (days == 1.0) "" else "s"}",
                                            trailing = { GBadge(status, if (status == "approved") Tone.Ok else Tone.Warn) },
                                        )
                                    }
                                }
                            }
                        }
                    }

                    // Tab: My details
                    if (tab == "details") {
                        item {
                            GSection("Contact & emergency details") {
                                Text("Keep your personal phone and emergency contact up to date", style = G.text(12, color = G.p.muted))
                                Spacer(Modifier.height(10.dp))
                                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                    GField("Mobile / phone", phone, { phone = it.take(40) }, myHrStr(profile, "ad_mobile", "+971 50 …"))
                                    GField("Personal email", personalEmail, { personalEmail = it.take(200) }, "name@example.com")
                                    GField("Emergency contact name", emergencyName, { emergencyName = it.take(200) })
                                    GField("Emergency contact phone", emergencyPhone, { emergencyPhone = it.take(40) })
                                    GField("Emergency relation", emergencyRelation, { emergencyRelation = it.take(64) }, "Spouse, Parent, Sibling…")
                                    GChoice(
                                        label = "Blood group",
                                        options = MY_HR_BLOOD_GROUPS.map { it to it.ifBlank { "Not specified" } },
                                        selected = bloodGroup,
                                    ) { bloodGroup = it }
                                    GField("Address", address, { address = it.take(2000) }, lines = 3)
                                    GButton(if (saving) "Saving…" else "Save details", primary = true, icon = Icons.Outlined.Check) {
                                        if (saving) return@GButton
                                        saving = true
                                        scope.launch {
                                            runCatching {
                                                Net.put(
                                                    "/app/api/hr/me",
                                                    JSONObject()
                                                        .put("phone", phone)
                                                        .put("personal_email", personalEmail)
                                                        .put("emergency_name", emergencyName)
                                                        .put("emergency_phone", emergencyPhone)
                                                        .put("emergency_relation", emergencyRelation)
                                                        .put("address", address)
                                                        .put("blood_group", bloodGroup),
                                                )
                                            }.onSuccess {
                                                GToast.show("Personal details updated")
                                                data.reload()
                                            }.onFailure {
                                                GToast.show(it.message ?: "Save failed")
                                            }
                                            saving = false
                                        }
                                    }
                                }
                            }
                        }
                        item {
                            GSection("Bank details") {
                                Text("Salary bank account on file", style = G.text(12, color = G.p.muted))
                                Spacer(Modifier.height(6.dp))
                                KvRow("Bank", myHrStr(profile, "bank_name", "Not set"))
                                KvRow("IBAN / Account", myHrStr(profile, "iban", "Not set"), mono = true)
                                Spacer(Modifier.height(6.dp))
                                GFaint("For security, bank details are updated only through an approved request checked by HR and Accounts.")
                                Spacer(Modifier.height(10.dp))
                                GButton("Change bank details", icon = Icons.Outlined.AccountBalance) { n.open("/requests?new=bank_change") }
                            }
                        }
                    }

                    // Tab: Documents & letters
                    if (tab == "docs") {
                        item {
                            GSection("Documents", docs.size, open = { n.open("/expiry") }) {
                                Text("From the expiry register", style = G.text(12, color = G.p.muted))
                                Spacer(Modifier.height(6.dp))
                                if (docs.isEmpty()) {
                                    GFaint("No documents tracked under your name.")
                                } else {
                                    docs.forEach { doc ->
                                        val daysLeft = doc.optInt("days_left", 0)
                                        val kind = myHrStr(doc, "kind")
                                        GRow(
                                            title = myHrStr(doc, "title").ifBlank { kind },
                                            sub = "$kind · Expires ${myHrDateShort(myHrStr(doc, "expires"))}",
                                            onClick = { n.open("/expiry") },
                                            trailing = { GBadge(myHrDocLabel(daysLeft), myHrDocTone(daysLeft)) },
                                        )
                                    }
                                }
                            }
                        }
                        item {
                            GSection("HR letters", letters.size) {
                                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                                    Text("Salary certificates, NOCs and employment letters", style = G.text(12, color = G.p.muted), modifier = Modifier.weight(1f))
                                    Spacer(Modifier.width(8.dp))
                                    GButton("Request a letter", small = true, primary = true, icon = Icons.Outlined.Add) { n.open("/requests?new=hr_letter") }
                                }
                                Spacer(Modifier.height(6.dp))
                                if (letters.isEmpty()) {
                                    GFaint("No HR letters requested yet.")
                                } else {
                                    letters.forEach { l ->
                                        val id = l.optInt("id")
                                        val ref = myHrStr(l, "ref")
                                        val st = myHrStr(l, "status")
                                        GRow(
                                            title = myHrStr(l, "title").ifBlank { ref },
                                            sub = ref,
                                            onClick = { n.open("/requests/$id") },
                                            trailing = { GBadge(st, myHrLetterTone(st)) },
                                        )
                                    }
                                }
                            }
                        }
                    }

                    // Tab: Holidays
                    if (tab == "holidays") {
                        item {
                            val today = LocalDate.now()
                            GSection("Upcoming public holidays", holidays.size) {
                                Text("${holidays.size} upcoming", style = G.text(12, color = G.p.muted))
                                Spacer(Modifier.height(6.dp))
                                if (holidays.isEmpty()) {
                                    GFaint("No upcoming public holidays configured.")
                                } else {
                                    holidays.forEach { h ->
                                        val dDate = runCatching { LocalDate.parse(h.take(10)) }.getOrNull()
                                        val full = dDate?.format(DateTimeFormatter.ofPattern("EEEE, d MMMM yyyy", Locale.UK)) ?: h
                                        val diff = dDate?.let { ChronoUnit.DAYS.between(today, it) } ?: 0L
                                        val badgeLabel = when {
                                            diff == 0L -> "Today"
                                            diff == 1L -> "Tomorrow"
                                            diff > 1L -> "In $diff days"
                                            else -> h
                                        }
                                        GRow(
                                            title = full,
                                            sub = h,
                                            trailing = { GBadge(badgeLabel, if (diff == 0L) Tone.Ok else Tone.Info) },
                                        )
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
