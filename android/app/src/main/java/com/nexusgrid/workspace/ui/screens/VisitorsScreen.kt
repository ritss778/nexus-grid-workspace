package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Badge
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.net.URLEncoder
import java.time.Duration
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter

// Native version of the dashboard's Visitors (frontend/src/pages/Visitors.tsx). Backend: extras.py
// GET /app/api/visitors?q=, POST /app/api/visitors (reception check-in), POST /expect, POST /{id}/arrive|out|cancel.
private fun hmLocal(s: String) = parseTime(s)?.atZoneSameInstant(ZoneId.systemDefault())?.format(DateTimeFormatter.ofPattern("HH:mm")) ?: ""
private fun since(s: String): String { val t = parseTime(s) ?: return ""; val m = Duration.between(t, OffsetDateTime.now()).toMinutes(); return if (m < 60) "$m min" else "${m / 60} h ${m % 60} min" }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun VisitorsScreen(nav: NativeNav) {
    var q by remember { mutableStateOf("") }; var dq by remember { mutableStateOf("") }
    LaunchedEffect(q) { delay(250); dq = q }
    val data = rememberLoad(key = dq, every = 30_000) { Net.getObj("/app/api/visitors?q=" + URLEncoder.encode(dq, "UTF-8")) }
    val scope = rememberCoroutineScope()
    var form by remember { mutableStateOf<String?>(null) }
    val d = data.value
    val reception = d?.optBoolean("reception") == true
    fun act(path: String, ok: String) = scope.launch { runCatching { Net.post(path) }.onSuccess { GToast.show(ok) }.onFailure { GToast.show(it.message ?: "Failed") }; data.reload() }
    @Composable fun row(v: JSONObject, kind: String) {
        val sub = listOfNotNull(v.optString("host_name").takeIf { it.isNotBlank() && it != "null" }?.let { "to see $it" } ?: "no host", v.optString("purpose").takeIf { it.isNotBlank() },
            v.optString("badge").takeIf { it.isNotBlank() }?.let { "badge $it" },
            when (kind) { "inside" -> "in ${since(v.optString("arrived"))}"; "past" -> "${dshort(v.optString("arrived"))} ${hmLocal(v.optString("arrived"))}–${if (v.isNull("left")) "?" else hmLocal(v.optString("left"))}"; else -> v.optString("when").takeIf { it.isNotBlank() && it != "null" } }).joinToString(" · ")
        GRow(v.optString("name") + (v.optString("company").takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""), sub, trailing = {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                if (kind == "inside" && reception) GButton("Check out", small = true, primary = true) { act("/app/api/visitors/${v.optInt("id")}/out", "${v.optString("name")} checked out") }
                if (kind == "expected" && reception) GButton("Arrived", small = true, primary = true) { act("/app/api/visitors/${v.optInt("id")}/arrive", "${v.optString("name")} checked in") }
                if (kind == "expected") GButton("Remove", small = true) { act("/app/api/visitors/${v.optInt("id")}/cancel", "Removed") }
                if (kind == "past" && v.isNull("left")) GBadge("no check-out", Tone.Warn)
            }
        })
    }
    GPage("Visitors", if (reception) "Check visitors in and out. Their host is told when they arrive." else "Your visitors, and tell reception who you expect.",
        Icons.Outlined.Badge, Color(0xFF5EF0E0) to Color(0xFF5E5CE6), onBack = nav::back, actions = {
            GButton("I'm expecting someone", small = true, icon = Icons.Outlined.Add) { form = "expect" }
            if (reception) { Spacer(Modifier.width(6.dp)); GButton("Check in a visitor", small = true, primary = true, icon = Icons.Outlined.Check) { form = "in" } }
        }) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(3)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                val inside = d.optJSONArray("inside")?.objs().orEmpty(); val expected = d.optJSONArray("expected")?.objs().orEmpty()
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    item {
                        val c = d.optJSONObject("counts")
                        BoxWithConstraints(Modifier.fillMaxWidth()) {
                            if (maxWidth < 340.dp) {
                                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    GTile("In the building", "${c?.optInt("inside") ?: 0}", modifier = Modifier.fillMaxWidth(), tone = if ((c?.optInt("inside") ?: 0) > 0) Tone.Info else Tone.Neutral)
                                    GTile("Visited today", "${c?.optInt("today") ?: 0}", modifier = Modifier.fillMaxWidth())
                                    GTile("Expected", "${expected.size}", modifier = Modifier.fillMaxWidth())
                                }
                            } else {
                                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                    GTile("In the building", "${c?.optInt("inside") ?: 0}", modifier = Modifier.weight(1f), tone = if ((c?.optInt("inside") ?: 0) > 0) Tone.Info else Tone.Neutral)
                                    GTile("Visited today", "${c?.optInt("today") ?: 0}", modifier = Modifier.weight(1f))
                                    GTile("Expected", "${expected.size}", modifier = Modifier.weight(1f))
                                }
                            }
                        }
                    }
                    item { GSection("In the building now") { if (inside.isEmpty()) GEmptyInline("Nobody."); inside.forEach { row(it, "inside") } } }
                    if (expected.isNotEmpty()) item { GSection("Expected") { expected.forEach { row(it, "expected") } } }
                    item {
                        GSection("Recent visitors") {
                            GFaint("last 14 days"); Spacer(Modifier.height(6.dp))
                            GSearch(q, { q = it }, "Find a name, company, host or badge…", Modifier.fillMaxWidth())
                            Spacer(Modifier.height(6.dp))
                            val recent = d.optJSONArray("recent")?.objs().orEmpty().filter { v -> !v.isNull("left") || inside.none { it.optInt("id") == v.optInt("id") } }.take(60)
                            if (recent.isEmpty()) GFaint("No visitors.")
                            recent.forEach { row(it, "past") }
                        }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
    form?.let { mode -> VisitorForm(mode, onDone = { form = null; data.reload() }, onDismiss = { form = null }) }
}

@Composable
private fun VisitorForm(mode: String, onDone: () -> Unit, onDismiss: () -> Unit) {
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf("") }; var company by remember { mutableStateOf("") }; var purpose by remember { mutableStateOf("") }
    var phone by remember { mutableStateOf("") }; var badge by remember { mutableStateOf("") }; var whenTxt by remember { mutableStateOf("") }
    var host by remember { mutableStateOf<List<Hit>>(emptyList()) }; var busy by remember { mutableStateOf(false) }
    GDialog(if (mode == "in") "Check in a visitor" else "I'm expecting someone", onDismiss, footer = {
        GButton("Cancel", onClick = onDismiss)
        GButton(if (mode == "in") "Check in" else "Tell reception", primary = true) {
            if (busy || name.isBlank()) return@GButton
            busy = true
            scope.launch {
                runCatching {
                    if (mode == "in") Net.post("/app/api/visitors", JSONObject().put("name", name).put("company", company).put("purpose", purpose).put("phone", phone).put("badge", badge).put("note", "").put("when", "").put("host", host.firstOrNull()?.key ?: ""))
                    else Net.post("/app/api/visitors/expect", JSONObject().put("name", name).put("company", company).put("purpose", purpose).put("when", whenTxt))
                }.onSuccess { GToast.show(if (mode == "in") "Visitor checked in" else "Reception has been told"); onDone() }.onFailure { GToast.show(it.message ?: "Failed"); busy = false }
            }
        }
    }) {
        GField("Visitor's name", name, { name = it })
        GField("Company", company, { company = it })
        GField("Purpose", purpose, { purpose = it }, "Meeting, delivery, interview…")
        if (mode == "in") {
            GPersonPicker("Visiting (they get a notice)", host, { host = it.takeLast(1) }, single = true)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { GField("Phone", phone, { phone = it }, modifier = Modifier.weight(1f)); GField("Badge no.", badge, { badge = it }, modifier = Modifier.weight(1f)) }
        } else GField("When (optional)", whenTxt, { whenTxt = it }, "Tomorrow 11:00")
    }
}
