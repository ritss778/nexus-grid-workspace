package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.format.DateTimeFormatter

// Native version of the dashboard's Today page (frontend/src/pages/Today.tsx). Data: GET /app/api/today (backend engage.py).
private val ACTIONS = listOf(
    Triple("/notes", Icons.Outlined.Edit, "New note") to Color(0xFFFFD60A), Triple("/bookings", Icons.Outlined.CalendarMonth, "Book a room") to Color(0xFF5AC8FA),
    Triple("/leave", Icons.Outlined.Schedule, "Request leave") to Color(0xFF30D158), Triple("/kudos", Icons.Outlined.Favorite, "Give a shout-out") to Color(0xFFFF6A88), Triple("/ideas", Icons.Outlined.Lightbulb, "Share an idea") to Color(0xFFFF9F0A),
    Triple("/ask", Icons.Outlined.AutoAwesome, "Ask the assistant") to Color(0xFFBF5AF2), Triple("/tickets", Icons.Outlined.ConfirmationNumber, "New ticket") to Color(0xFFFF9F0A))

private fun day(s: String): String = runCatching {
    val d = if (s.length == 10) LocalDate.parse(s) else OffsetDateTime.parse(s).toLocalDate()
    d.format(DateTimeFormatter.ofPattern("EEE, d MMM"))
}.getOrDefault(s)
private fun hm(s: String): String = runCatching { OffsetDateTime.parse(s).atZoneSameInstant(java.time.ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("HH:mm")) }.getOrDefault("")

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TodayScreen(nav: NativeNav) {
    val data = rememberLoad(every = 60_000) { Net.getObj("/app/api/today") }
    val scope = rememberCoroutineScope()
    val d = data.value
    val p = G.p
    GPage(title = d?.let { "${it.optString("greeting", "Hello")}, ${it.optString("name")}" } ?: "Today",
        sub = d?.optString("date")?.takeIf { it.isNotBlank() }?.let { runCatching { LocalDate.parse(it).format(DateTimeFormatter.ofPattern("EEEE, d MMMM yyyy")) }.getOrDefault(it) } ?: "",
        icon = Icons.Outlined.CalendarMonth, colors = Color(0xFFFFD60A) to Color(0xFFFF9F0A), onBack = nav::back) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(4)
            else -> PullToRefreshBox(isRefreshing = data.loading, onRefresh = data.reload, modifier = Modifier.fillMaxSize()) {
                LazyVerticalGrid(GridCells.Adaptive(300.dp), contentPadding = PaddingValues(14.dp), horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.fillMaxSize()) {
                    item(span = { GridItemSpan(maxLineSpan) }) { QuickActions(nav) }
                    if (d.optBoolean("pulse_due")) item(span = { GridItemSpan(maxLineSpan) }) { GSection("💬 How was your week?") { GFaint("anonymous · 1 tap"); Spacer(Modifier.height(6.dp)); PulseAsk(data.reload) } }
                    val appr = d.optInt("approvals"); val trn = d.optInt("training_due")
                    if (appr + trn > 0) item {
                        GSection("Waiting for you") {
                            if (appr > 0) GRow("Approvals", "requests waiting for your decision", onClick = { nav.open("/requests?box=todo") }, trailing = { GBadge("$appr", Tone.Warn) })
                            if (trn > 0) GRow("Training", "courses to complete", onClick = { nav.open("/training") }, trailing = { GBadge("$trn", Tone.Info) })
                        }
                    }
                    d.optJSONObject("featured")?.let { f -> item { GSection("🌟 Shout-out of the week", open = { nav.open("/kudos") }) {
                        Text("${f.optString("from")} → ${f.optString("to")}", style = G.text(13, FontWeight.SemiBold, p.accent)); Text(f.optString("message"), style = G.text(14, color = p.text)) } } }
                    val ann = d.optJSONArray("anniversaries")?.objs().orEmpty()
                    if (ann.isNotEmpty()) item { GSection("🎉 Work anniversaries today") { ann.forEach { a -> val y = a.optInt("years"); GRow(a.optString("name"), "$y year${if (y == 1) "" else "s"} with us") } } }
                    if (d.has("points")) item {
                        GSection("My progress", open = { nav.open("/progress") }) {
                            Row(verticalAlignment = Alignment.CenterVertically) { Text("${d.optInt("points")}", style = G.text(26, FontWeight.Bold, p.text)); Text("  points", style = G.text(12, color = p.muted)); Spacer(Modifier.weight(1f)); GButton("Rewards", small = true) { nav.open("/rewards") } }
                            val gs = d.optJSONArray("goals")?.objs().orEmpty()
                            if (gs.isEmpty()) GFaint("No open goals — set one on your progress page.")
                            gs.forEach { g -> Spacer(Modifier.height(6.dp)); Text(g.optString("title"), style = G.text(13, FontWeight.SemiBold, p.text)); GoalLine(g) }
                        }
                    }
                    item { NewsCard(d, nav) }
                    item {
                        val n = d.optInt("notices")
                        GSection("Inbox", n, open = { nav.open("/inbox") }) { if (n > 0) GFaint("$n unread notification${if (n == 1) "" else "s"}") else GEmptyInline("No unread notifications.") }
                    }
                    item {
                        val list = d.optJSONArray("bookings")?.objs().orEmpty()
                        GSection("Meetings & bookings", open = { nav.open("/bookings") }) {
                            if (list.isEmpty()) GEmptyInline("Nothing booked today or tomorrow.")
                            list.forEach { b -> GRow(b.optString("title"), "${day(b.optString("start"))} · ${hm(b.optString("start"))}–${hm(b.optString("end"))}") }
                        }
                    }
                    item {
                        val list = d.optJSONArray("leave")?.objs().orEmpty()
                        GSection("My leave", open = { nav.open("/leave") }) {
                            if (list.isEmpty()) GEmptyInline("No upcoming leave.")
                            list.forEach { l -> GRow("${day(l.optString("start"))} → ${day(l.optString("end"))}", l.optString("kind"),
                                trailing = { GBadge(l.optString("status"), if (l.optString("status") == "approved") Tone.Ok else Tone.Warn) }) }
                        }
                    }
                    d.optJSONArray("team_out")?.objs()?.takeIf { it.isNotEmpty() }?.let { list ->
                        item { GSection("Out today in your team") { list.forEach { t -> GRow(t.optString("name"), "back after ${day(t.optString("until"))}") } } }
                    }
                    d.optJSONArray("visitors")?.objs()?.takeIf { it.isNotEmpty() }?.let { list ->
                        item {
                            GSection("Your visitors", open = { nav.open("/visitors") }) {
                                list.forEach { v -> GRow(v.optString("name") + (v.optString("company").takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""),
                                    trailing = { GBadge(if (v.optString("state") == "here") "in the building" else "expected", if (v.optString("state") == "here") Tone.Ok else Tone.Info) }) }
                            }
                        }
                    }
                    d.optJSONArray("birthdays")?.objs()?.takeIf { it.isNotEmpty() }?.let { list ->
                        item {
                            GSection("🎂 Birthdays today", open = { nav.open("/birthdays") }) {
                                list.forEach { b ->
                                    GRow(b.optString("name"), trailing = {
                                        if (b.optBoolean("wished")) GBadge("wished", Tone.Ok)
                                        else GButton("Wish them", small = true) {
                                            scope.launch { runCatching { Net.post("/app/api/birthdays/${b.optString("username")}/wish", JSONObject().put("message", "Happy birthday! 🎉")) }; data.reload() }
                                        }
                                    })
                                }
                            }
                        }
                    }
                    d.optJSONArray("coming_up")?.objs()?.takeIf { it.isNotEmpty() }?.let { list ->
                        item {
                            GSection("Coming up", open = { nav.open("/calendar") }) {
                                list.forEach { e ->
                                    val n = e.optInt("in_days")
                                    GRow(e.optString("title"), "${if (n == 0) "today" else if (n == 1) "tomorrow" else "in $n days"} · ${e.optString("site")}")
                                }
                            }
                        }
                    }
                    item {
                        GSection("Community") {
                            val polls = d.optInt("polls_open"); val kudos = d.optInt("kudos_month")
                            GRow("Polls", if (polls > 0) "$polls waiting for your vote" else "nothing waiting", onClick = { nav.open("/polls") },
                                trailing = { if (polls > 0) GBadge(polls.toString(), Tone.Warn) })
                            GRow("Shout-outs", if (kudos > 0) "$kudos thank-you${if (kudos == 1) "" else "s"} for you this month" else "say thanks to a colleague", onClick = { nav.open("/kudos") })
                            GRow("Ideas", "share and vote on ideas", onClick = { nav.open("/ideas") })
                            GRow("Notes", "${d.optInt("notes")} saved", onClick = { nav.open("/notes") })
                        }
                    }
                    item(span = { GridItemSpan(maxLineSpan) }) { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
}

@Composable
private fun QuickActions(nav: NativeNav) {
    val p = G.p
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val cols = if (maxWidth < 340.dp) 1 else 2
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            ACTIONS.chunked(cols).forEach { row ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    row.forEach { (a, c) ->
                        val (to, icon, label) = a
                        GCard(Modifier.weight(1f), padding = PaddingValues(horizontal = 12.dp, vertical = 10.dp), onClick = { nav.open(to) }) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Box(Modifier.size(38.dp).clip(RoundedCornerShape(13.dp)).background(c.copy(alpha = .2f)), Alignment.Center) { Icon(icon, null, tint = c, modifier = Modifier.size(20.dp)) }
                                Spacer(Modifier.width(10.dp))
                                Text(label, style = G.text(13, FontWeight.SemiBold, p.text), maxLines = 2)
                            }
                        }
                    }
                    if (cols == 2 && row.size == 1) Spacer(Modifier.weight(1f))
                }
            }
        }
    }
}

@Composable
private fun NewsCard(d: JSONObject, nav: NativeNav) {
    val list = d.optJSONArray("announcements")?.objs().orEmpty()
    GSection("News for you", d.optInt("announcements_unread"), open = { nav.open("/announcements") }) {
        if (list.isEmpty()) GEmptyInline("You're all caught up.")
        list.forEach { a ->
            val lvl = a.optString("level")
            GRow(a.optString("title"), onClick = { nav.open("/announcements") },
                trailing = { GBadge(lvl, when (lvl) { "urgent" -> Tone.Crit; "important" -> Tone.Warn; else -> Tone.Info }) })
        }
    }
}


