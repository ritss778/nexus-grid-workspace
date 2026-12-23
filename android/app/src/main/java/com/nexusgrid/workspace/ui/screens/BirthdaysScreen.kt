package com.nexusgrid.workspace.ui.screens

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.Cake
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Auth
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.time.LocalDate
import java.time.YearMonth
import kotlin.random.Random

// Native version of the dashboard's Birthdays (frontend/src/pages/Birthdays.tsx). Backend: birthdays.py
// GET /app/api/birthdays, PUT/DELETE /app/api/birthdays/{user}, POST /{user}/wish {message}, GET /{user}/wishes.
private val MON = listOf("January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December")
private val IDEAS = listOf("Happy birthday! 🎉 Have a wonderful day.", "Many happy returns of the day! 🎂", "Wishing you a fantastic year ahead! 🥳", "Happy birthday — enjoy your special day! 🎈")

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BirthdaysScreen(nav: NativeNav) {
    val data = rememberLoad { Net.getObj("/app/api/birthdays") }
    val me = (Net.auth.collectAsState().value as? Auth.SignedIn)?.me?.username ?: ""
    var month by remember { mutableIntStateOf(LocalDate.now().monthValue - 1) }
    var wishTo by remember { mutableStateOf<JSONObject?>(null) }
    var mine by remember { mutableStateOf(false) }; var other by remember { mutableStateOf(false) }
    val d = data.value
    val people = d?.optJSONArray("people")?.objs().orEmpty()
    val meToday = people.firstOrNull { it.optString("username") == me && it.optBoolean("today") }
    val wishes = rememberLoad(key = meToday != null) { if (meToday != null) Net.getObj("/app/api/birthdays/$me/wishes") else JSONObject() }
    GPage("Birthdays", "Celebrate your colleagues — today's birthdays, this month and what's coming up", Icons.Outlined.Cake, Color(0xFFFF6AD5) to Color(0xFFFFD60A), onBack = nav::back,
        actions = {
            GButton(if (d?.optJSONObject("me")?.optBoolean("set") == true) "My birthday" else "Add mine", small = true) { mine = true }
            if (d?.optBoolean("can_edit_all") == true) { Spacer(Modifier.width(6.dp)); GButton("Add someone's", small = true) { other = true } }
        }) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(4)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    if (meToday != null) item {
                        Box(Modifier.fillMaxWidth()) {
                            GCard(Modifier.fillMaxWidth()) {
                                Text("🎂", style = G.text(40)); Text("Happy birthday, ${meToday.optString("first")}!", style = G.text(20, FontWeight.Bold, G.p.text))
                                GFaint("Everyone at NEXUS-GRID wishes you a wonderful day and a great year ahead.")
                                val ws = wishes.value?.optJSONArray("wishes")?.objs().orEmpty()
                                Spacer(Modifier.height(8.dp))
                                if (ws.isEmpty()) GFaint("Wishes from colleagues will appear here.")
                                ws.forEach { w -> GRow(w.optString("from"), w.optString("message")) }
                            }
                            Confetti(Modifier.matchParentSize())
                        }
                    }
                    val today = people.filter { it.optBoolean("today") && it.optString("username") != me }
                    if (today.isNotEmpty()) item {
                        Box(Modifier.fillMaxWidth()) {
                            GSection("🎉 Today") {
                                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                                    today.forEach { p ->
                                        Column(Modifier.width(130.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                                            GAvatar(p.optString("name"), p.optString("username"), p.optString("photo").takeIf { it.isNotBlank() && it != "null" }, 68.dp)
                                            Spacer(Modifier.height(6.dp))
                                            Text(p.optString("name"), style = G.text(13, FontWeight.SemiBold, G.p.text), textAlign = TextAlign.Center, maxLines = 2,
                                                modifier = Modifier.clickable { nav.open("/people/" + p.optString("username")) })
                                            Text(listOf(p.optString("title"), p.optString("department")).filter { it.isNotBlank() }.joinToString(" · "), style = G.text(11, color = G.p.muted), textAlign = TextAlign.Center, maxLines = 2)
                                            if (!p.isNull("age") && p.optInt("age") > 0) GBadge("${p.optInt("age")} today", Tone.Info)
                                            Spacer(Modifier.height(6.dp))
                                            if (p.optBoolean("wished")) GBadge("✓ You wished ${p.optString("first")}", Tone.Ok) else GButton("Wish ${p.optString("first")}", small = true, primary = true) { wishTo = p }
                                        }
                                    }
                                }
                            }
                            Confetti(Modifier.matchParentSize(), 24)
                        }
                    }
                    item { MonthCard(people, month, { month = (month + 11) % 12 }, { month = (month + 1) % 12 }) }
                    item {
                        val soon = people.filter { !it.optBoolean("today") && it.optInt("in_days") <= 45 }
                        GSection("Coming up") {
                            if (soon.isEmpty()) GFaint("No birthdays in the next 45 days.")
                            soon.forEach { p ->
                                val n = p.optInt("in_days")
                                GRow(p.optString("name"), "${p.optInt("day")} ${MON[(p.optInt("month") - 1).coerceIn(0, 11)]}${if (!p.isNull("age") && p.optInt("age") > 0) " · turns ${p.optInt("age")}" else ""}",
                                    onClick = { nav.open("/people/" + p.optString("username")) },
                                    leading = { GAvatar(p.optString("name"), p.optString("username"), p.optString("photo").takeIf { it.isNotBlank() && it != "null" }, 36.dp) },
                                    trailing = { GBadge(if (n == 1) "tomorrow" else "in $n days", if (n <= 7) Tone.Warn else Tone.Neutral) })
                            }
                            Spacer(Modifier.height(8.dp))
                            Text("${people.size} birthday(s) on the calendar · only day and month are shown, the age only if the person allows it.", style = G.text(11, color = G.p.muted))
                        }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
    wishTo?.let { p -> WishDialog(p, onDone = { wishTo = null; GToast.show("Wishes sent to ${p.optString("first")} 🎉"); data.reload() }, onDismiss = { wishTo = null }) }
    if (mine && d != null) MyBirthday(me, d.optJSONObject("me") ?: JSONObject(), onDone = { mine = false; data.reload() }, onDismiss = { mine = false })
    if (other) OtherBirthday(onDone = { other = false; data.reload() }, onDismiss = { other = false })
}

@Composable
private fun MonthCard(people: List<JSONObject>, month: Int, prev: () -> Unit, next: () -> Unit) {
    val p = G.p
    val y = LocalDate.now().year
    val ym = YearMonth.of(y, month + 1)
    val first = ym.atDay(1).dayOfWeek.value - 1
    val byDay = people.filter { it.optInt("month") == month + 1 }.groupBy { it.optInt("day") }
    GCard(Modifier.fillMaxWidth()) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            androidx.compose.material3.IconButton(onClick = prev, modifier = Modifier.size(48.dp)) { Icon(Icons.AutoMirrored.Outlined.KeyboardArrowLeft, "Previous month", tint = p.muted) }
            Text(MON[month], style = G.text(16, FontWeight.Bold, p.text), modifier = Modifier.weight(1f), textAlign = TextAlign.Center)
            androidx.compose.material3.IconButton(onClick = next, modifier = Modifier.size(48.dp)) { Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, "Next month", tint = p.muted) }
        }
        Spacer(Modifier.height(6.dp))
        Row { listOf("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun").forEach { Text(it, style = G.text(10, FontWeight.SemiBold, p.muted), modifier = Modifier.weight(1f), textAlign = TextAlign.Center) } }
        val cells = List(first) { 0 } + (1..ym.lengthOfMonth()).toList()
        cells.chunked(7).forEach { week ->
            Row(Modifier.fillMaxWidth()) {
                week.forEach { dd ->
                    val ps = byDay[dd].orEmpty()
                    val isToday = dd > 0 && month == LocalDate.now().monthValue - 1 && dd == LocalDate.now().dayOfMonth
                    Column(Modifier.weight(1f).heightIn(min = 54.dp).padding(1.dp).clip(RoundedCornerShape(8.dp))
                        .background(if (ps.isNotEmpty()) Color(0xFFFF6AD5).copy(alpha = .12f) else Color.Transparent)
                        .border(if (isToday) 1.5.dp else 0.dp, if (isToday) p.accent else Color.Transparent, RoundedCornerShape(8.dp)).padding(2.dp)) {
                        if (dd > 0) {
                            Text("$dd", style = G.text(10, FontWeight.SemiBold, if (isToday) p.accent else p.text))
                            ps.take(2).forEach { Text("🎂 ${it.optString("first")}", style = G.text(8, color = p.text), maxLines = 1) }
                            if (ps.size > 2) Text("+${ps.size - 2}", style = G.text(8, color = p.muted))
                        }
                    }
                }
                repeat(7 - week.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

/** Falling confetti (the web page's .confetti), drawn over a card; it does not take touches. */
@Composable
private fun Confetti(modifier: Modifier, count: Int = 46) {
    val bits = remember { List(count) { floatArrayOf(Random.nextFloat(), Random.nextFloat(), 3f + Random.nextFloat() * 4f, Random.nextFloat() * 360f, 6f + Random.nextFloat() * 6f, (it % 6).toFloat()) } }
    val colors = listOf(Color(0xFFFF6AD5), Color(0xFFFFD60A), Color(0xFF64D2FF), Color(0xFF30D158), Color(0xFFBF5AF2), Color(0xFFFF9F0A))
    val t by rememberInfiniteTransition(label = "cf").animateFloat(0f, 1f, infiniteRepeatable(tween(7000, easing = LinearEasing), RepeatMode.Restart), label = "t")
    Canvas(modifier) {
        bits.forEach { b ->
            val prog = ((t * 7f / b[2]) + b[1]) % 1f
            val x = b[0] * size.width; val y = prog * size.height
            rotate(b[3] + prog * 360f, Offset(x, y)) { drawRect(colors[b[5].toInt()].copy(alpha = .85f), Offset(x, y), Size(b[4].dp.toPx(), b[4].dp.toPx() * .45f)) }
        }
    }
}

@Composable
private fun WishDialog(p: JSONObject, onDone: () -> Unit, onDismiss: () -> Unit) {
    val scope = rememberCoroutineScope()
    var msg by remember { mutableStateOf(IDEAS[0]) }; var busy by remember { mutableStateOf(false) }
    GDialog("Wish ${p.optString("first")} a happy birthday 🎂", onDismiss, footer = {
        GButton("Cancel", onClick = onDismiss)
        GButton("Send", primary = true) {
            if (busy || msg.isBlank()) return@GButton
            busy = true
            scope.launch { runCatching { Net.post("/app/api/birthdays/${p.optString("username")}/wish", JSONObject().put("message", msg)) }.onSuccess { onDone() }.onFailure { GToast.show(it.message ?: "Failed"); busy = false } }
        }
    }) {
        GChoice("", IDEAS.map { it to it }, msg) { msg = it }
        GField("", msg, { msg = it.take(400) }, lines = 3)
        GFaint("${p.optString("first")} gets it as a notification and sees it on their birthday card.")
    }
}

@Composable
private fun MyBirthday(me: String, cur: JSONObject, onDone: () -> Unit, onDismiss: () -> Unit) {
    val scope = rememberCoroutineScope()
    val set = cur.optBoolean("set")
    fun pad(k: String) = cur.optInt(k).toString().padStart(2, '0')
    var date by remember { mutableStateOf(if (set) "${if (!cur.isNull("year")) cur.optInt("year") else 2000}-${pad("month")}-${pad("day")}" else "") }
    var keepYear by remember { mutableStateOf(set && !cur.isNull("year")) }
    var age by remember { mutableStateOf(cur.optBoolean("show_age")) }; var hidden by remember { mutableStateOf(cur.optBoolean("hidden")) }
    fun run(block: suspend () -> Unit, ok: String) = scope.launch { runCatching { block() }.onSuccess { GToast.show(ok); onDone() }.onFailure { GToast.show(it.message ?: "Failed") } }
    GDialog("My birthday", onDismiss, footer = {
        GButton("Cancel", onClick = onDismiss)
        if (set) GButton("Remove") { run({ Net.delete("/app/api/birthdays/$me") }, "Removed") }
        GButton("Save", primary = true) {
            if (date.isBlank()) return@GButton
            run({ Net.put("/app/api/birthdays/$me", JSONObject().put("date", if (keepYear) date else date.drop(5)).put("show_age", keepYear && age).put("hidden", hidden)) }, "Saved")
        }
    }) {
        GDateButton("Date", date, { date = it })
        GSwitch("Keep the year too", keepYear) { keepYear = it }
        if (keepYear) GSwitch("Show my age to colleagues", age) { age = it }
        GSwitch("Don't celebrate me (keep it private)", hidden) { hidden = it }
        GFaint("On your birthday everyone gets a notice to wish you, and you get a greeting from the team.")
    }
}

@Composable
private fun OtherBirthday(onDone: () -> Unit, onDismiss: () -> Unit) {
    val scope = rememberCoroutineScope()
    var who by remember { mutableStateOf<List<Hit>>(emptyList()) }; var date by remember { mutableStateOf("") }
    GDialog("Add a colleague's birthday", onDismiss, footer = {
        GButton("Cancel", onClick = onDismiss)
        GButton("Save", primary = true) {
            val u = who.firstOrNull() ?: return@GButton
            if (date.isBlank()) return@GButton
            scope.launch { runCatching { Net.put("/app/api/birthdays/${u.key}", JSONObject().put("date", date)) }.onSuccess { GToast.show("Saved ${u.label}'s birthday"); onDone() }.onFailure { GToast.show(it.message ?: "Failed") } }
        }
    }) {
        GPersonPicker("Person", who, { who = it.takeLast(1) }, single = true)
        GDateButton("Date of birth", date, { date = it })
        GFaint("Colleagues see the day and month only. New joiners are added automatically from the onboarding form.")
    }
}
