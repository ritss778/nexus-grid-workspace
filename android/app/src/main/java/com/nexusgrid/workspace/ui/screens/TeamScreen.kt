package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Groups
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import org.json.JSONObject
import java.net.URLEncoder
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

// Native version of My team (frontend/src/pages/Team.tsx). Backend: hr.py
// GET /app/api/hr/team?scope=auto|reports|all, GET /app/api/hr/attendance?from=&to=&user=.

private fun teamStr(o: JSONObject?, key: String, fallback: String = ""): String =
    o?.optString(key)?.takeIf { it.isNotBlank() && it != "null" } ?: fallback

private fun teamEnc(s: String): String = URLEncoder.encode(s, "UTF-8").replace("+", "%20")

private fun teamAttTone(status: String): Tone {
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

private fun teamDateShort(iso: String): String {
    if (iso.isBlank()) return "—"
    return runCatching {
        LocalDate.parse(iso.take(10)).format(DateTimeFormatter.ofPattern("EEE, d MMM", Locale.UK))
    }.getOrDefault(iso)
}

private fun teamNum(v: Double): String =
    if (v % 1.0 == 0.0) v.toInt().toString() else String.format(Locale.UK, "%.1f", v)

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun TeamScreen(n: NativeNav) {
    var scope by remember { mutableStateOf("auto") }
    var q by remember { mutableStateOf("") }
    var selected by remember { mutableStateOf<JSONObject?>(null) }

    val data = rememberLoad(key = scope, every = 60_000) { Net.getObj("/app/api/hr/team?scope=$scope") }
    val d = data.value

    GPage(
        title = "My team",
        sub = "Today's attendance, leave schedule and upcoming birthdays.",
        icon = Icons.Outlined.Groups,
        colors = G.p.accent to G.p.accent2,
        onBack = n::back,
        actions = {
            GButton("My HR", small = true, icon = Icons.Outlined.Person) { n.open("/my-hr") }
        },
    ) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(4)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                val members = d.optJSONArray("members")?.objs().orEmpty()
                val calendar = d.optJSONArray("calendar")?.objs().orEmpty()
                val counts = d.optJSONObject("today")
                val isHr = d.optBoolean("is_hr")
                val activeScope = if (scope == "auto") (if (isHr) "all" else "reports") else scope

                val s = q.trim().lowercase(Locale.ROOT)
                val filtered = if (s.isEmpty()) members else members.filter { m ->
                    listOf(
                        teamStr(m, "name"),
                        teamStr(m, "username"),
                        teamStr(m, "title"),
                        teamStr(m, "division"),
                        teamStr(m, "department"),
                        teamStr(m, "today"),
                    ).joinToString(" ").lowercase(Locale.ROOT).contains(s)
                }

                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(14.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    if (isHr) {
                        item {
                            GSegmented(
                                options = listOf("reports" to "Direct reports", "all" to "All in scope"),
                                selected = activeScope,
                            ) { scope = it }
                        }
                    }

                    // KPI Chips
                    item {
                        GTileGrid(2) {
                            GTile("Members", "${counts?.optInt("members", members.size) ?: members.size}", "", Modifier.width(108.dp))
                            GTile("Present", "${counts?.optInt("present", 0) ?: 0}", "", Modifier.width(108.dp), Tone.Ok)
                            GTile("Late", "${counts?.optInt("late", 0) ?: 0}", "", Modifier.width(108.dp), Tone.Warn)
                            GTile("Absent", "${counts?.optInt("absent", 0) ?: 0}", "", Modifier.width(108.dp), Tone.Crit)
                            GTile("On leave", "${counts?.optInt("on_leave", 0) ?: 0}", "", Modifier.width(108.dp))
                        }
                    }

                    if (members.isEmpty()) {
                        item {
                            GEmpty("No team members found under your management scope.")
                        }
                    } else {
                        // Team Members
                        item {
                            GSection("Team members", filtered.size) {
                                Text("${filtered.size} of ${members.size} · tap a person for 30-day attendance", style = G.text(12, color = G.p.muted))
                                Spacer(Modifier.height(8.dp))
                                GSearch(q, { q = it }, "Filter by name, title, dept…", Modifier.fillMaxWidth())
                                Spacer(Modifier.height(8.dp))
                                if (filtered.isEmpty()) {
                                    GFaint("No members match “$q”.")
                                } else {
                                    filtered.forEach { m ->
                                        val uname = teamStr(m, "username")
                                        val name = teamStr(m, "name", uname)
                                        val title = teamStr(m, "title")
                                        val dept = listOf(teamStr(m, "department"), teamStr(m, "division")).filter { it.isNotBlank() }.joinToString(" · ")
                                        val firstIn = teamStr(m, "first_in")
                                        val todaySt = teamStr(m, "today")
                                        val nextLeave = m.optJSONObject("next_leave")
                                        val leaveStr = nextLeave?.let { nl ->
                                            val st = teamStr(nl, "start")
                                            val en = teamStr(nl, "end")
                                            val range = if (st == en) teamDateShort(st) else "${teamDateShort(st)} – ${teamDateShort(en)}"
                                            "Next leave: $range" + if (teamStr(nl, "status") == "pending") " (pending)" else ""
                                        }
                                        val sub = listOfNotNull(
                                            title.takeIf { it.isNotBlank() },
                                            dept.takeIf { it.isNotBlank() },
                                            firstIn.takeIf { it.isNotBlank() }?.let { "In $it" },
                                            leaveStr,
                                        ).joinToString(" · ")
                                        GRow(
                                            title = name,
                                            sub = sub,
                                            onClick = { selected = m },
                                            leading = { GAvatar(name, uname, size = 40.dp) },
                                            trailing = {
                                                if (todaySt.isNotBlank()) GBadge(todaySt, teamAttTone(todaySt))
                                            },
                                        )
                                    }
                                }
                            }
                        }

                        // 45-Day Team Calendar
                        item {
                            TeamCalendar45(
                                members = filtered,
                                calendar = calendar,
                                onSelectMember = { selected = it },
                            )
                        }
                    }

                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }

    selected?.let { m ->
        TeamMemberAttendanceDialog(
            member = m,
            onOpenProfile = {
                val uname = teamStr(m, "username")
                selected = null
                n.open("/people/${teamEnc(uname)}")
            },
            onDismiss = { selected = null },
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TeamCalendar45(
    members: List<JSONObject>,
    calendar: List<JSONObject>,
    onSelectMember: (JSONObject) -> Unit,
) {
    val p = G.p
    val base = remember { LocalDate.now() }
    val days = remember(base) { (0 until 45).map { base.plusDays(it.toLong()) } }
    val holidaySet = remember(calendar) {
        calendar.filter { teamStr(it, "kind") == "holiday" }.map { teamStr(it, "start") }.toSet()
    }
    val eventsByUser = remember(calendar) {
        calendar.filter { teamStr(it, "username").isNotBlank() && teamStr(it, "kind") != "holiday" }
            .groupBy { teamStr(it, "username") }
    }

    GSection("45-day team calendar") {
        Text("Approved & pending leave, birthdays and public holidays", style = G.text(12, color = p.muted))
        Spacer(Modifier.height(8.dp))
        if (members.isEmpty()) {
            GFaint("No matching members.")
        } else {
            Row(Modifier.horizontalScroll(rememberScrollState())) {
                Column(Modifier.widthIn(min = 100.dp, max = 140.dp)) {
                    Spacer(Modifier.height(38.dp))
                    members.forEach { m ->
                        val name = teamStr(m, "name", teamStr(m, "username"))
                        Box(
                            Modifier
                                .height(22.dp)
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(6.dp))
                                .clickable { onSelectMember(m) }
                                .padding(horizontal = 2.dp),
                            contentAlignment = Alignment.CenterStart,
                        ) {
                            Text(
                                name,
                                style = G.text(12, FontWeight.Medium, p.text),
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        Spacer(Modifier.height(4.dp))
                    }
                }
                Spacer(Modifier.width(8.dp))
                days.forEachIndexed { idx, day ->
                    val iso = day.toString()
                    val isWknd = day.dayOfWeek.value >= 6
                    val isHol = iso in holidaySet
                    val monthShort = if (day.dayOfMonth == 1 || idx == 0) day.format(DateTimeFormatter.ofPattern("MMM", Locale.UK)) else ""
                    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.width(20.dp)) {
                        Text(
                            monthShort,
                            style = G.text(9, FontWeight.SemiBold, if (idx == 0) p.accent else p.muted),
                            maxLines = 1,
                            modifier = Modifier.height(12.dp),
                        )
                        Text(
                            "${day.dayOfMonth}",
                            style = G.text(10, FontWeight.SemiBold, if (idx == 0) p.accent else if (isWknd) p.muted.copy(alpha = .5f) else p.text),
                        )
                        Text(
                            day.format(DateTimeFormatter.ofPattern("EEEEE", Locale.UK)),
                            style = G.text(9, color = p.muted),
                            modifier = Modifier.height(13.dp),
                        )
                        members.forEach { m ->
                            val evs = eventsByUser[teamStr(m, "username")].orEmpty()
                            val bday = evs.any { teamStr(it, "kind") == "birthday" && teamStr(it, "start") == iso }
                            val lv = evs.firstOrNull { teamStr(it, "kind") != "birthday" && iso >= teamStr(it, "start") && iso <= teamStr(it, "end") }
                            val cellColor = when {
                                lv != null && teamStr(lv, "status") == "pending" -> p.warn.copy(alpha = 0.28f)
                                lv != null && teamStr(lv, "kind") == "sick" -> p.warn.copy(alpha = 0.65f)
                                lv != null && teamStr(lv, "kind") == "unpaid" -> p.info.copy(alpha = 0.45f)
                                lv != null -> p.ok.copy(alpha = 0.65f)
                                isHol -> p.accent.copy(alpha = 0.22f)
                                isWknd -> p.muted.copy(alpha = 0.14f)
                                else -> p.line.copy(alpha = 0.45f)
                            }
                            Box(Modifier.size(18.dp, 22.dp).padding(vertical = 2.dp), contentAlignment = Alignment.Center) {
                                Canvas(Modifier.fillMaxSize()) {
                                    drawRoundRect(cellColor, cornerRadius = CornerRadius(4.dp.toPx()))
                                }
                                if (bday) {
                                    Text("🎂", style = G.text(9))
                                }
                            }
                            Spacer(Modifier.height(4.dp))
                        }
                    }
                }
            }
            Spacer(Modifier.height(10.dp))
            FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                TeamLegendItem("Approved leave", p.ok.copy(alpha = 0.65f))
                TeamLegendItem("Sick leave", p.warn.copy(alpha = 0.65f))
                TeamLegendItem("Pending leave", p.warn.copy(alpha = 0.28f))
                TeamLegendItem("Public holiday", p.accent.copy(alpha = 0.22f))
                Text("🎂 Birthday", style = G.text(11, color = p.muted))
            }
        }
    }
}

@Composable
private fun TeamLegendItem(label: String, color: Color) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Box(Modifier.size(10.dp).clip(RoundedCornerShape(3.dp)).background(color))
        Text(label, style = G.text(11, color = G.p.muted))
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TeamMemberAttendanceDialog(
    member: JSONObject,
    onOpenProfile: () -> Unit,
    onDismiss: () -> Unit,
) {
    val uname = teamStr(member, "username")
    val name = teamStr(member, "name", uname)
    val sub = listOf(teamStr(member, "title"), teamStr(member, "department"), teamStr(member, "division"))
        .filter { it.isNotBlank() }.joinToString(" · ").ifBlank { uname }

    val data = rememberLoad(key = uname) {
        val now = LocalDate.now()
        val d30 = now.minusDays(30)
        Net.getObj("/app/api/hr/attendance?from=${teamEnc(d30.toString())}&to=${teamEnc(now.toString())}&user=${teamEnc(uname)}")
    }
    val d = data.value
    val rows = d?.optJSONArray("rows")?.objs().orEmpty().sortedByDescending { teamStr(it, "date") }
    val sum = d?.optJSONObject("summary")

    GDialog(
        title = name,
        onDismiss = onDismiss,
        footer = {
            GButton("Directory profile", small = true) { onOpenProfile() }
            GButton("Done", primary = true) { onDismiss() }
        },
    ) {
        GFaint(sub)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            val todaySt = teamStr(member, "today")
            val firstIn = teamStr(member, "first_in")
            if (todaySt.isNotBlank()) GBadge("Today: $todaySt", teamAttTone(todaySt))
            if (firstIn.isNotBlank()) GBadge("First in today: $firstIn")
        }
        Text("Last 30 days attendance", style = G.text(14, FontWeight.SemiBold, G.p.text))
        if (sum != null) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                GBadge("Present ${sum.optInt("present", 0)}", Tone.Ok)
                GBadge("Late ${sum.optInt("late", 0)}", Tone.Warn)
                GBadge("Absent ${sum.optInt("absent", 0)}", Tone.Crit)
                GBadge("Hours ${teamNum(sum.optDouble("hours", 0.0))}")
            }
        }
        when {
            d == null && data.error != null -> Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(data.error, style = G.text(13, color = toneColor(Tone.Crit)))
                GButton("Retry", small = true) { data.reload() }
            }
            d == null -> GSkeleton(2)
            rows.isEmpty() -> GFaint("No attendance terminal records in the last 30 days.")
            else -> rows.forEach { r ->
                val first = teamStr(r, "first", "—")
                val last = teamStr(r, "last").ifBlank { teamStr(r, "last_out", "—") }
                val h = if (r.has("hours") && !r.isNull("hours")) "${teamNum(r.optDouble("hours"))} h" else "—"
                val st = teamStr(r, "status", "—")
                GRow(
                    title = teamDateShort(teamStr(r, "date")),
                    sub = "In: $first · Out: $last · $h",
                    trailing = { GBadge(st, teamAttTone(st)) },
                )
            }
        }
    }
}
