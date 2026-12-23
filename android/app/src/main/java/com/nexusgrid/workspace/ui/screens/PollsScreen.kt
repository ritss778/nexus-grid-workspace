package com.nexusgrid.workspace.ui.screens

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.BarChart
import androidx.compose.material.icons.outlined.CheckBox
import androidx.compose.material.icons.outlined.CheckBoxOutlineBlank
import androidx.compose.material.icons.outlined.RadioButtonChecked
import androidx.compose.material.icons.outlined.RadioButtonUnchecked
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
import org.json.JSONArray
import org.json.JSONObject

// Native version of the dashboard's Polls (frontend/src/pages/Polls.tsx). Backend: engage.py
// GET /app/api/polls, POST /{id}/vote {options}, POST /{id}/close (makers), POST /app/api/polls (makers).
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun PollsScreen(nav: NativeNav) {
    val data = rememberLoad(every = 30_000) { Net.getObj("/app/api/polls") }
    val scope = rememberCoroutineScope()
    val pick = remember { mutableStateMapOf<Int, List<Int>>() }
    var form by remember { mutableStateOf(false) }
    val d = data.value
    val maker = d?.optBoolean("maker") == true
    fun act(path: String, ok: String, body: JSONObject = JSONObject()) = scope.launch { runCatching { Net.post(path, body) }.onSuccess { GToast.show(ok) }.onFailure { GToast.show(it.message ?: "Failed") }; data.reload() }
    GPage("Polls", "Quick questions to the whole company. One vote each; results are anonymous.", Icons.Outlined.BarChart, Color(0xFFBF5AF2) to Color(0xFF5E5CE6), onBack = nav::back,
        actions = { if (maker) GButton("New poll", small = true, primary = true, icon = Icons.Outlined.Add) { form = true } }) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(3)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                val items = d.optJSONArray("items")?.objs().orEmpty()
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    if (items.isEmpty()) item { GEmpty("No polls yet.") }
                    items(items, key = { it.optInt("id") }) { pl ->
                        val id = pl.optInt("id"); val multi = pl.optBoolean("multi"); val closed = pl.optBoolean("closed")
                        val mine = pl.optJSONArray("mine")?.let { a -> (0 until a.length()).map { a.optInt(it) } }.orEmpty()
                        val counts = pl.optJSONArray("counts")?.let { a -> (0 until a.length()).map { a.optInt(it) } }
                        val options = pl.optJSONArray("options")?.let { a -> (0 until a.length()).map { a.optString(it) } }.orEmpty()
                        val total = counts?.sum() ?: 0; val max = (counts?.maxOrNull() ?: 1).coerceAtLeast(1)
                        GCard(Modifier.fillMaxWidth()) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(pl.optString("question"), style = G.text(16, FontWeight.Bold, G.p.text), modifier = Modifier.weight(1f))
                                if (closed) GBadge("closed") else if (mine.isNotEmpty()) GBadge("you voted", Tone.Ok) else GBadge("open", Tone.Warn)
                            }
                            Spacer(Modifier.height(10.dp))
                            options.forEachIndexed { i, o ->
                                if (counts != null) {
                                    val frac by animateFloatAsState(if (total > 0) counts[i].toFloat() / max else 0f, spring(dampingRatio = .7f, stiffness = 120f), label = "bar")
                                    Box(Modifier.fillMaxWidth().padding(vertical = 3.dp).heightIn(min = 48.dp).clip(RoundedCornerShape(12.dp)).background(G.p.bg).border(1.dp, if (i in mine) G.p.accent else G.p.line, RoundedCornerShape(12.dp))) {
                                        Box(Modifier.matchParentSize()) {
                                            Box(Modifier.fillMaxWidth(frac).fillMaxHeight().background(G.p.accent.copy(alpha = .22f)))
                                        }
                                        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                                            Text(o + if (i in mine) " ✓" else "", style = G.text(14, FontWeight.Medium, G.p.text), modifier = Modifier.weight(1f))
                                            Spacer(Modifier.width(8.dp))
                                            Text("${counts[i]}${if (total > 0) " · ${Math.round(counts[i] * 100f / total)}%" else ""}", style = G.text(13, FontWeight.Bold, G.p.text))
                                        }
                                    }
                                } else {
                                    val on = i in (pick[id] ?: emptyList())
                                    Row(Modifier.fillMaxWidth().padding(vertical = 3.dp).heightIn(min = 48.dp).clip(RoundedCornerShape(12.dp)).background(if (on) G.p.accent.copy(alpha = .1f) else G.p.bg)
                                        .border(1.dp, if (on) G.p.accent else G.p.line, RoundedCornerShape(12.dp))
                                        .clickable(enabled = !closed) { val cur = pick[id] ?: emptyList(); pick[id] = if (multi) (if (i in cur) cur - i else cur + i) else listOf(i) }
                                        .padding(horizontal = 12.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                                        Icon(if (multi) (if (on) Icons.Outlined.CheckBox else Icons.Outlined.CheckBoxOutlineBlank) else (if (on) Icons.Outlined.RadioButtonChecked else Icons.Outlined.RadioButtonUnchecked),
                                            null, Modifier.size(20.dp), tint = if (on) G.p.accent else G.p.muted)
                                        Spacer(Modifier.width(10.dp)); Text(o, style = G.text(14, color = G.p.text))
                                    }
                                }
                            }
                            Spacer(Modifier.height(8.dp))
                            FlowRow(
                                Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                                itemVerticalAlignment = Alignment.CenterVertically,
                            ) {
                                val closes = pl.optString("closes").takeIf { it.isNotBlank() && it != "null" && !closed }?.let { " · closes ${dshort(it)}" } ?: ""
                                Text("${pl.optString("by")} · ${pl.optInt("voters")} vote${if (pl.optInt("voters") == 1) "" else "s"}${if (multi) " · pick several" else ""}$closes",
                                    style = G.text(12, color = G.p.muted))
                                if (!closed && mine.isEmpty() && counts == null) GButton("Vote", small = true, primary = true) {
                                    val sel = pick[id].orEmpty(); if (sel.isEmpty()) return@GButton
                                    act("/app/api/polls/$id/vote", "Vote counted", JSONObject().put("options", JSONArray(sel)))
                                }
                                if (!closed && maker) GButton("Close poll", small = true) { act("/app/api/polls/$id/close", "Poll closed") }
                            }
                        }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
    if (form) NewPoll(onDone = { form = false; data.reload() }, onDismiss = { form = false })
}

@Composable
private fun NewPoll(onDone: () -> Unit, onDismiss: () -> Unit) {
    val scope = rememberCoroutineScope()
    var q by remember { mutableStateOf("") }
    val opts = remember { mutableStateListOf("", "") }
    var multi by remember { mutableStateOf(false) }; var days by remember { mutableStateOf("7") }; var busy by remember { mutableStateOf(false) }
    GDialog("New poll", onDismiss, footer = {
        GButton("Cancel", onClick = onDismiss)
        GButton("Publish", primary = true) {
            val o = opts.filter { it.isNotBlank() }
            if (busy || q.trim().length < 3 || o.size < 2) { GToast.show("A question and at least two options"); return@GButton }
            busy = true
            scope.launch {
                runCatching { Net.post("/app/api/polls", JSONObject().put("question", q).put("options", JSONArray(o)).put("multi", multi).put("days", days.toIntOrNull() ?: 0)) }
                    .onSuccess { GToast.show("Poll published"); onDone() }.onFailure { GToast.show(it.message ?: "Failed"); busy = false }
            }
        }
    }) {
        GField("Question", q, { q = it })
        opts.forEachIndexed { i, o -> GField("Option ${i + 1}", o, { opts[i] = it }) }
        if (opts.size < 10) GButton("+ add an option", small = true) { opts.add("") }
        GField("Closes after (days, 0 = never)", days, { v -> days = v.filter(Char::isDigit).take(2) })
        GSwitch("Allow several answers", multi) { multi = it }
    }
}
