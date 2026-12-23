package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CardGiftcard
import androidx.compose.material.icons.outlined.Flag
import androidx.compose.material.icons.outlined.Lightbulb
import androidx.compose.material.icons.outlined.Mood
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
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

// Native versions of the dashboard's engagement pages (frontend/src/pages/Ideas.tsx, Pulse.tsx, Progress.tsx, Rewards.tsx).
// Backend: grow.py — /app/api/ideas, /app/api/pulse, /app/api/progress, /app/api/goals, /app/api/rewards.

private fun fail(t: Throwable) = GToast.show(t.message ?: "Failed")

@Composable
internal fun GBar(pct: Int, done: Boolean = false, height: Int = 10) {
    Box(Modifier.fillMaxWidth().height(height.dp).clip(RoundedCornerShape(6.dp)).background(Color(0x337F7F7F))) {
        Box(Modifier.fillMaxWidth(pct.coerceIn(0, 100) / 100f).fillMaxHeight().clip(RoundedCornerShape(6.dp)).background(if (done) Color(0xFF30D158) else Color(0xFF5AC8FA)))
    }
}

@Composable
internal fun GoalLine(g: JSONObject) {
    Spacer(Modifier.height(4.dp)); GBar(g.optInt("pct"), g.optBoolean("done"))
    val due = g.optString("due").takeIf { it.isNotBlank() && it != "null" }?.let { " · due $it" } ?: ""
    Text("${num(g.optDouble("current"))} / ${num(g.optDouble("target"))} ${g.optString("unit")} · ${g.optInt("pct")}%$due", style = G.text(11, color = G.p.muted))
}

private fun num(d: Double) = if (d == Math.floor(d)) d.toLong().toString() else "%.1f".format(d)

/** One-tap anonymous weekly pulse (used on Today and on the Pulse page). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun PulseAsk(onDone: () -> Unit) {
    val scope = rememberCoroutineScope(); var busy by remember { mutableStateOf(false) }
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        listOf(3 to "😀 Good", 2 to "😐 OK", 1 to "🙁 Not great").forEach { (s, l) ->
            GButton(l, small = true) {
                if (busy) return@GButton; busy = true
                scope.launch { runCatching { Net.post("/app/api/pulse", JSONObject().put("score", s)) }.onSuccess { GToast.show("Thanks — answered anonymously 💬 +2 points"); onDone() }.onFailure(::fail); busy = false }
            }
        }
    }
}

// ------------------------------------------------------------------ Ideas
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun IdeasScreen(nav: NativeNav) {
    var sort by remember { mutableStateOf("top") }
    val data = rememberLoad(sort, every = 60_000) { Net.getObj("/app/api/ideas?sort=$sort") }
    val scope = rememberCoroutineScope()
    var form by remember { mutableStateOf(false) }; var title by remember { mutableStateOf("") }; var text by remember { mutableStateOf("") }
    var decide by remember { mutableStateOf<Pair<JSONObject, String>?>(null) }; var reply by remember { mutableStateOf("") }
    val label = mapOf("open" to "Open", "planned" to "Accepted", "done" to "Done ✔", "declined" to "Not now")
    val tone = mapOf("open" to Tone.Info, "planned" to Tone.Warn, "done" to Tone.Ok, "declined" to Tone.Neutral)
    val d = data.value
    GPage("Ideas", "Share ideas, vote for the best ones. ${d?.optInt("done_total") ?: 0} made real so far.", Icons.Outlined.Lightbulb, Color(0xFFFFD60A) to Color(0xFFFF9F0A), onBack = nav::back,
        actions = { GButton("New idea", small = true, primary = true) { form = true } }) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(3)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                val mgr = d.optBoolean("manager"); val items = d.optJSONArray("items")?.objs().orEmpty()
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    item { GSegmented(listOf("top" to "Most votes", "new" to "Newest", "done" to "Made real"), sort) { sort = it } }
                    if (items.isEmpty()) item { GEmpty(if (sort == "done") "No ideas made real yet — yours could be the first." else "No ideas yet. Got one? Share it!") }
                    items(items, key = { it.optInt("id") }) { i ->
                        val st = i.optString("status")
                        GCard(Modifier.fillMaxWidth()) {
                            Row(verticalAlignment = Alignment.Top) {
                                Column(Modifier.weight(1f)) {
                                    Text(i.optString("title"), style = G.text(15, FontWeight.Bold, G.p.text))
                                    Text("by ${i.optString("by")}", style = G.text(11, color = G.p.muted))
                                }
                                GBadge(label[st] ?: st, tone[st] ?: Tone.Neutral)
                            }
                            if (i.optString("text").isNotBlank()) { Spacer(Modifier.height(6.dp)); Text(i.optString("text"), style = G.text(14, color = G.p.text)) }
                            if (i.optString("reply").isNotBlank()) { Spacer(Modifier.height(6.dp)); Text("Management: ${i.optString("reply")}", style = G.text(13, FontWeight.SemiBold, G.p.accent)) }
                            Spacer(Modifier.height(8.dp))
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                                if (st != "done" && st != "declined") GButton("▲ ${i.optInt("votes")}", small = true, primary = i.optBoolean("voted")) {
                                    scope.launch { runCatching { Net.post("/app/api/ideas/${i.optInt("id")}/vote") }.onFailure(::fail); data.reload() }
                                } else GBadge("▲ ${i.optInt("votes")}")
                                if (i.optBoolean("can_remove")) GButton("Remove", small = true) {
                                    scope.launch { runCatching { Net.delete("/app/api/ideas/${i.optInt("id")}") }.onFailure(::fail); data.reload() }
                                }
                            }
                            if (mgr) {
                                @OptIn(ExperimentalLayoutApi::class)
                                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(top = 6.dp)) {
                                    listOf("planned", "done", "declined").filter { it != st }.forEach { s -> GButton(label[s] ?: s, small = true) { reply = i.optString("reply"); decide = i to s } }
                                }
                            }
                        }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
    if (form) GDialog("Share an idea", { form = false }, footer = {
        GButton("Cancel") { form = false }
        GButton("Share idea", primary = true) {
            if (title.trim().length < 5) { GToast.show("Describe the idea in at least 5 characters"); return@GButton }
            scope.launch { runCatching { Net.post("/app/api/ideas", JSONObject().put("title", title).put("text", text)) }
                .onSuccess { GToast.show("Idea shared 💡 +2 points"); title = ""; text = ""; form = false }.onFailure(::fail); data.reload() }
        } }) {
        GField("Your idea in one line", title, { title = it.take(160) }, "e.g. Shared car pool for the north site")
        Spacer(Modifier.height(8.dp)); GField("Why it helps (optional)", text, { text = it.take(3000) }, lines = 3)
        Spacer(Modifier.height(6.dp)); GFaint("Everyone sees your name with it. For something private, use the Suggestion box.")
    }
    decide?.let { (i, s) -> GDialog("${label[s]}: ${i.optString("title")}", { decide = null }, footer = {
        GButton("Cancel") { decide = null }
        GButton("Save", primary = true) { decide = null; scope.launch { runCatching { Net.post("/app/api/ideas/${i.optInt("id")}/status", JSONObject().put("status", s).put("reply", reply)) }
            .onSuccess { GToast.show("Saved — the author was told") }.onFailure(::fail); data.reload() } } }) {
        GField("Message to the author (optional)", reply, { reply = it.take(2000) }, lines = 3)
    } }
}

// ------------------------------------------------------------------ Pulse
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PulseScreen(nav: NativeNav) {
    val data = rememberLoad(every = 120_000) { Net.getObj("/app/api/pulse") }
    val d = data.value
    GPage("Weekly pulse", "One question a week. Anonymous: nobody can see who answered what.", Icons.Outlined.Mood, Color(0xFFFF6A88) to Color(0xFFBF5AF2), onBack = nav::back) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(2)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                val min = d.optInt("min_group", 5)
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    item { GSection("How was your week?") { if (d.optBoolean("done")) GFaint("Thanks for answering this week. A new question opens on Monday.") else PulseAsk(data.reload) } }
                    item {
                        GSection("Company mood") {
                            GFaint("last 8 weeks · shown when $min+ people answered"); Spacer(Modifier.height(6.dp))
                            d.optJSONArray("company")?.objs().orEmpty().forEach { t ->
                                val sc = if (t.isNull("score")) null else t.optInt("score")
                                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(vertical = 3.dp)) {
                                    Text(t.optString("week").drop(5), style = G.text(12, color = G.p.muted), modifier = Modifier.width(44.dp))
                                    Box(Modifier.weight(1f)) { GBar(sc ?: 0) }
                                    Text(sc?.let { "$it" } ?: "–", style = G.text(12, FontWeight.Bold, G.p.text), modifier = Modifier.width(36.dp).padding(start = 8.dp))
                                }
                            }
                        }
                    }
                    if (d.optBoolean("manager")) item {
                        GSection("This week by department") {
                            val deps = d.optJSONArray("departments")?.objs().orEmpty()
                            if (deps.isEmpty()) GFaint("No answers yet this week.")
                            deps.forEach { x ->
                                val hidden = x.isNull("n")
                                GRow(x.optString("dept"), if (hidden) "fewer than $min answers — hidden to protect anonymity" else "${x.optInt("n")} answers · 😀 ${x.optInt("good")} · 😐 ${x.optInt("ok")} · 🙁 ${x.optInt("bad")}",
                                    trailing = { if (!hidden) { val s = x.optInt("score"); GBadge("$s/100", if (s >= 66) Tone.Ok else if (s >= 40) Tone.Warn else Tone.Crit) } })
                            }
                            val cm = d.optJSONArray("comments"); if (cm != null && cm.length() > 0) { Spacer(Modifier.height(8.dp)); Text("Anonymous comments", style = G.text(14, FontWeight.Bold, G.p.text)); for (k in 0 until cm.length()) GRow(cm.optString(k)) }
                        }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
}

// ------------------------------------------------------------------ My progress
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ProgressScreen(nav: NativeNav) {
    val data = rememberLoad(every = 60_000) { Net.getObj("/app/api/progress") }
    val scope = rememberCoroutineScope()
    var form by remember { mutableStateOf<String?>(null) }; var gt by remember { mutableStateOf("") }; var target by remember { mutableStateOf("100") }; var unit by remember { mutableStateOf("%") }
    var upd by remember { mutableStateOf<JSONObject?>(null) }; var cur by remember { mutableStateOf("") }
    val d = data.value
    GPage("My progress", "Your badges, goals and points. Only you see this page.", Icons.Outlined.Flag, Color(0xFF30D158) to Color(0xFF5AC8FA), onBack = nav::back,
        actions = { GButton("Rewards", small = true) { nav.open("/rewards") } }) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(3)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                val goals = d.optJSONObject("goals") ?: JSONObject(); val bs = d.optJSONArray("badges")?.objs().orEmpty(); val rules = d.optJSONObject("rules") ?: JSONObject()
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    item {
                        GSection("Points") {
                            Text("${d.optInt("points")}", style = G.text(40, FontWeight.ExtraBold, G.p.text)); GFaint("+${d.optInt("month")} in the last 30 days")
                            Spacer(Modifier.height(8.dp)); GButton("Spend points", small = true, primary = true) { nav.open("/rewards") }
                        }
                    }
                    item {
                        GSection("Badges", bs.count { it.optBoolean("earned") }) {
                            bs.chunked(2).forEach { row ->
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(vertical = 4.dp)) {
                                    row.forEach { b ->
                                        GCard(Modifier.weight(1f).alpha(if (b.optBoolean("earned")) 1f else .55f)) {
                                            Text(b.optString("icon"), style = G.text(28)); Text(b.optString("title"), style = G.text(13, FontWeight.Bold, G.p.text)); Text(b.optString("desc"), style = G.text(11, color = G.p.muted))
                                            if (!b.optBoolean("earned")) { Spacer(Modifier.height(4.dp)); GBar(100 * b.optInt("have") / maxOf(1, b.optInt("need")), height = 6); Text("${b.optInt("have")} / ${b.optInt("need")}", style = G.text(11, color = G.p.muted)) }
                                        }
                                    }
                                    if (row.size == 1) Spacer(Modifier.weight(1f))
                                }
                            }
                        }
                    }
                    item { GoalSection("My goals", goals.optJSONArray("mine")?.objs().orEmpty(), "No personal goals yet. Add one — small ones count too.", true, { form = "me" }, { upd = it; cur = num(it.optDouble("current")) }) { g ->
                        scope.launch { runCatching { Net.delete("/app/api/goals/${g.optInt("id")}") }.onFailure(::fail); data.reload() } } }
                    item { GoalSection("Team & company goals", goals.optJSONArray("team")?.objs().orEmpty(), "No team goals yet.", goals.optBoolean("manager"), { form = "team" }, { upd = it; cur = num(it.optDouble("current")) }) { g ->
                        scope.launch { runCatching { Net.delete("/app/api/goals/${g.optInt("id")}") }.onFailure(::fail); data.reload() } } }
                    item {
                        GSection("How to earn") {
                            listOf("kudos_in" to "Shout-out from a colleague", "kudos_out" to "Thank a colleague (3 a week)", "training" to "Finish a training course", "idea" to "Share an idea",
                                "idea_planned" to "Idea accepted", "idea_done" to "Idea made real", "pulse" to "Answer the weekly pulse", "goal" to "Reach a goal").forEach { (k, l) -> GRow(l, trailing = { GBadge("+${rules.optInt(k)}", Tone.Ok) }) }
                        }
                    }
                    item {
                        GSection("Points history") {
                            val h = d.optJSONArray("history")?.objs().orEmpty()
                            if (h.isEmpty()) GFaint("Nothing yet — thank a colleague or share an idea to get started.")
                            h.forEach { x -> val p = x.optInt("points"); GRow(x.optString("reason"), ago(x.optString("at")), trailing = { GBadge("${if (p > 0) "+" else ""}$p", if (p > 0) Tone.Ok else Tone.Warn) }) }
                        }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
    form?.let { scopeName -> GDialog(if (scopeName == "me") "New personal goal" else "New team or company goal", { form = null }, footer = {
        GButton("Cancel") { form = null }
        GButton("Add goal", primary = true) {
            val t = target.toDoubleOrNull()
            if (gt.trim().length < 3 || t == null || t <= 0) { GToast.show("Give the goal a name and a target above 0"); return@GButton }
            scope.launch { runCatching { Net.post("/app/api/goals", JSONObject().put("title", gt).put("scope", scopeName).put("target", t).put("unit", unit)) }
                .onSuccess { GToast.show("Goal added"); gt = ""; form = null }.onFailure(::fail); data.reload() }
        } }) {
        if (scopeName != "me") GSegmented(listOf("team" to "My team", "company" to "Whole company"), scopeName) { form = it }
        GField("Goal", gt, { gt = it.take(200) }, if (scopeName == "me") "e.g. Finish the forklift safety course" else "e.g. 95% on-time deliveries this month")
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            GField("Target", target, { target = it.filter { c -> c.isDigit() || c == '.' }.take(12) }, modifier = Modifier.weight(1f))
            GField("Unit", unit, { unit = it.take(24) }, modifier = Modifier.weight(1f))
        }
    } }
    upd?.let { g -> GDialog(g.optString("title"), { upd = null }, footer = {
        GButton("Cancel") { upd = null }
        GButton("Save", primary = true) {
            val v = cur.toDoubleOrNull() ?: run { GToast.show("Numbers only"); return@GButton }
            upd = null
            scope.launch { runCatching { Net.post("/app/api/goals/${g.optInt("id")}", JSONObject().put("current", v)) }
                .onSuccess { if (it.optBoolean("done") && !g.optBoolean("done")) GToast.show("🎯 Goal reached — well done! 🎉") }.onFailure(::fail); data.reload() }
        } }) {
        GField("How far are you? (out of ${num(g.optDouble("target"))} ${g.optString("unit")})", cur, { cur = it.filter { c -> c.isDigit() || c == '.' }.take(12) })
    } }
}

@Composable
private fun GoalSection(title: String, rows: List<JSONObject>, empty: String, canAdd: Boolean, onAdd: () -> Unit, onUpdate: (JSONObject) -> Unit, onRemove: (JSONObject) -> Unit) {
    var remove by remember { mutableStateOf<JSONObject?>(null) }
    GSection(title) {
        if (canAdd) { GButton("Add goal", small = true) { onAdd() }; Spacer(Modifier.height(6.dp)) }
        if (rows.isEmpty()) GFaint(empty)
        rows.forEach { g ->
            Column(Modifier.padding(vertical = 6.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text((if (g.optBoolean("done")) "✅ " else "") + g.optString("title"), style = G.text(14, FontWeight.SemiBold, G.p.text), modifier = Modifier.weight(1f))
                    if (g.optString("scope") != "me") GBadge(if (g.optString("scope") == "company") "company" else g.optString("owner"), Tone.Info)
                }
                GoalLine(g)
                if (g.optBoolean("edit")) Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(top = 4.dp)) {
                    if (!g.optBoolean("done")) GButton("Update", small = true) { onUpdate(g) }
                    GButton("Remove", small = true) { remove = g }
                }
            }
        }
    }
    remove?.let { g -> GConfirm("Remove this goal?", g.optString("title"), "Remove", danger = true, onDismiss = { remove = null }) { remove = null; onRemove(g) } }
}

// ------------------------------------------------------------------ Rewards
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun RewardsScreen(nav: NativeNav) {
    val data = rememberLoad(every = 60_000) { Net.getObj("/app/api/rewards") }
    val scope = rememberCoroutineScope()
    var ask by remember { mutableStateOf<JSONObject?>(null) }; var decide by remember { mutableStateOf<Pair<JSONObject, String>?>(null) }; var note by remember { mutableStateOf("") }
    var edit by remember { mutableStateOf<JSONObject?>(null) }; var award by remember { mutableStateOf(false) }
    var who by remember { mutableStateOf<List<Hit>>(emptyList()) }; var pts by remember { mutableStateOf("25") }; var why by remember { mutableStateOf("") }
    val d = data.value
    val tone = mapOf("pending" to Tone.Warn, "approved" to Tone.Info, "delivered" to Tone.Ok, "rejected" to Tone.Crit)
    GPage("Rewards", d?.let { "You have ${it.optInt("points")} points. Small thank-yous for real contributions." } ?: "", Icons.Outlined.CardGiftcard, Color(0xFFFFD60A) to Color(0xFF30D158), onBack = nav::back,
        actions = { if (d?.optBoolean("manager") == true) { GButton("Award", small = true) { award = true }; GButton("New", small = true, primary = true) { edit = JSONObject().put("id", 0).put("icon", "🎁").put("cost", 100).put("stock", -1).put("active", true) } } }) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(3)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                val mine = d.optInt("points"); val mgr = d.optBoolean("manager")
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    val items = d.optJSONArray("items")?.objs().orEmpty()
                    if (items.isEmpty()) item { GEmpty("No rewards yet — management is setting them up.") }
                    items(items, key = { it.optInt("id") }) { r ->
                        val cost = r.optInt("cost"); val active = r.optBoolean("active")
                        GCard(Modifier.fillMaxWidth().alpha(if (active) 1f else .6f)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(r.optString("icon"), style = G.text(30)); Spacer(Modifier.width(10.dp))
                                Column(Modifier.weight(1f)) { Text(r.optString("title"), style = G.text(15, FontWeight.Bold, G.p.text)); Text(r.optString("text"), style = G.text(12, color = G.p.muted)) }
                            }
                            Spacer(Modifier.height(8.dp))
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                                GBadge("$cost pts", Tone.Info); if (!active) GBadge("draft"); if (r.optInt("stock") >= 0) GFaint("${r.optInt("stock")} left")
                                Spacer(Modifier.weight(1f))
                                if (mgr) GButton("Edit", small = true) { edit = JSONObject(r.toString()) }
                                if (active) GButton(if (mine < cost) "${cost - mine} to go" else "Get it", small = true, primary = mine >= cost) { if (mine >= cost && r.optInt("stock") != 0) ask = r }
                            }
                        }
                    }
                    if (mgr) item {
                        GSection("Requests to handle", d.optJSONArray("queue")?.length() ?: 0) {
                            val q = d.optJSONArray("queue")?.objs().orEmpty(); if (q.isEmpty()) GFaint("Nothing waiting.")
                            q.forEach { x ->
                                GRow("${x.optString("name")}: ${x.optString("title")}", "${x.optInt("cost")} pts · ${x.optString("status")}")
                                @OptIn(ExperimentalLayoutApi::class)
                                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                    if (x.optString("status") == "pending") GButton("Approve", small = true, primary = true) { note = ""; decide = x to "approved" }
                                    GButton("Delivered", small = true) { note = ""; decide = x to "delivered" }; GButton("Decline", small = true) { note = ""; decide = x to "rejected" }
                                }
                            }
                        }
                    }
                    item {
                        GSection("My requests") {
                            val m = d.optJSONArray("mine")?.objs().orEmpty(); if (m.isEmpty()) GFaint("You haven't used any points yet.")
                            m.forEach { x -> GRow(x.optString("title"), "${x.optInt("cost")} pts${x.optString("note").takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""}", trailing = { GBadge(x.optString("status"), tone[x.optString("status")] ?: Tone.Neutral) }) }
                        }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
    ask?.let { r -> GConfirm(r.optString("title"), "Use ${r.optInt("cost")} points for this? Management will confirm it.", "Use points", onDismiss = { ask = null }) {
        ask = null; scope.launch { runCatching { Net.post("/app/api/rewards/${r.optInt("id")}/redeem") }.onSuccess { GToast.show("Request sent 🎁") }.onFailure(::fail); data.reload() } } }
    decide?.let { (x, s) -> GDialog("${mapOf("approved" to "Approve", "delivered" to "Mark delivered", "rejected" to "Decline")[s]}: ${x.optString("title")}", { decide = null }, footer = {
        GButton("Cancel") { decide = null }
        GButton("Save", primary = true) { decide = null; scope.launch { runCatching { Net.post("/app/api/redemptions/${x.optInt("id")}", JSONObject().put("status", s).put("note", note)) }.onFailure(::fail); data.reload() } } }) {
        GField("Note to the employee (optional)", note, { note = it.take(500) })
    } }
    edit?.let { e -> var t by remember(e) { mutableStateOf(e.optString("title")) }; var tx by remember(e) { mutableStateOf(e.optString("text")) }; var ic by remember(e) { mutableStateOf(e.optString("icon", "🎁")) }
        var c by remember(e) { mutableStateOf(e.optInt("cost", 100).toString()) }; var stk by remember(e) { mutableStateOf(e.optInt("stock", -1).toString()) }; var act by remember(e) { mutableStateOf(e.optBoolean("active", true)) }
        GDialog(if (e.optInt("id") == 0) "New reward" else "Edit reward", { edit = null }, footer = {
            GButton("Cancel") { edit = null }
            GButton("Save", primary = true) {
                val cost = c.toIntOrNull(); val stock = stk.toIntOrNull()
                if (t.trim().length < 3 || cost == null || cost < 1 || stock == null || stock < -1) { GToast.show("Check the title, cost and stock"); return@GButton }
                edit = null
                scope.launch { runCatching { Net.post("/app/api/rewards?rid=${e.optInt("id")}", JSONObject().put("title", t).put("text", tx).put("icon", ic).put("cost", cost).put("stock", stock).put("active", act)) }
                    .onSuccess { GToast.show("Saved") }.onFailure(::fail); data.reload() }
            } }) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { GField("Icon", ic, { ic = it.take(8) }, modifier = Modifier.width(80.dp)); GField("Title", t, { t = it.take(120) }, modifier = Modifier.weight(1f)) }
            GField("Description", tx, { tx = it.take(500) }, lines = 2)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { GField("Cost (points)", c, { c = it.filter(Char::isDigit).take(6) }, modifier = Modifier.weight(1f)); GField("Stock (-1 = unlimited)", stk, { stk = it.filter { ch -> ch.isDigit() || ch == '-' }.take(6) }, modifier = Modifier.weight(1f)) }
            GSwitch("Visible to staff", act) { act = it }
        } }
    if (award) GDialog("Award points", { award = false }, footer = {
        GButton("Cancel") { award = false }
        GButton("Award", primary = true) {
            val to = who.firstOrNull(); val n = pts.toIntOrNull()
            if (to == null || n == null || n !in 1..500 || why.trim().length < 3) { GToast.show("Pick a colleague, 1–500 points and a reason"); return@GButton }
            scope.launch { runCatching { Net.post("/app/api/points/award", JSONObject().put("to", to.key).put("points", n).put("reason", why)) }
                .onSuccess { GToast.show("Points awarded ⭐"); award = false; who = emptyList(); why = "" }.onFailure(::fail) }
        } }) {
        GPersonPicker("Who?", who, { who = it.takeLast(1) }, single = true)
        GField("Points (1–500)", pts, { pts = it.filter(Char::isDigit).take(3) })
        GField("Why?", why, { why = it.take(200) }, "e.g. Handled the audit visit brilliantly")
    }
}
