package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Build
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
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
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter

// Native version of the dashboard's Maintenance windows (frontend/src/pages/Maintenance.tsx). Backend: maintenance.py
// GET /app/api/maintenance → {windows[{id,title,note,start,end,targets,by}], can_edit, now}; superadmins: POST / {title, note, start, end, targets}, DELETE /{id}.
// Systems to pick come from GET /app/api/infra (hosts, containers, VMs, services, network).
private val FMT = DateTimeFormatter.ofPattern("EEE d MMM, HH:mm")
private fun fmt(t: Long) = Instant.ofEpochSecond(t).atZone(ZoneId.systemDefault()).format(FMT)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MaintenanceScreen(nav: NativeNav) {
    val data = rememberLoad(every = 30_000) { Net.getObj("/app/api/maintenance") }
    val scope = rememberCoroutineScope()
    val d = data.value
    val canEdit = d?.optBoolean("can_edit") == true
    val systems = rememberLoad(key = canEdit) { if (canEdit) runCatching { infraSystems() }.getOrDefault(emptyList()) else emptyList() }
    // next half hour → two hours later, like the web form
    val t0 = remember { LocalDateTime.now().withSecond(0).withNano(0).let { n -> n.plusMinutes(((30 - n.minute % 30) % 30).toLong()) } }
    var title by remember { mutableStateOf("") }; var note by remember { mutableStateOf("") }; var pick by remember { mutableStateOf(listOf<String>()) }
    var sd by remember { mutableStateOf(t0.toLocalDate().toString()) }; var st by remember { mutableStateOf(t0.toLocalTime().toString().take(5)) }
    var ed by remember { mutableStateOf(t0.plusHours(2).toLocalDate().toString()) }; var et by remember { mutableStateOf(t0.plusHours(2).toLocalTime().toString().take(5)) }
    var busy by remember { mutableStateOf(false) }; var showSys by remember { mutableStateOf(false) }; var del by remember { mutableStateOf<String?>(null) }
    fun epoch(dd: String, tt: String) = runCatching { LocalDateTime.of(LocalDate.parse(dd), LocalTime.parse(tt)).atZone(ZoneId.systemDefault()).toEpochSecond() }.getOrNull()
    GPage("Maintenance windows", "Planned work. During a window the chosen systems are marked 'in maintenance' and Down watch stays quiet about them.", Icons.Rounded.Build,
        Color(0xFF64D2FF) to Color(0xFF5E5CE6), onBack = nav::back) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(3)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                val wins = d.optJSONArray("windows")?.objs().orEmpty(); val now = d.optLong("now", System.currentTimeMillis() / 1000)
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    if (canEdit) item {
                        GSection("Schedule maintenance") {
                            GField("What is being done?", title, { title = it }, "e.g. Proxmox update")
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { GDateButton("From", sd, { sd = it }, modifier = Modifier.weight(1f)); GTimeButton("", st, { st = it }, Modifier.weight(1f)) }
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { GDateButton("Until", ed, { ed = it }, modifier = Modifier.weight(1f)); GTimeButton("", et, { et = it }, Modifier.weight(1f)) }
                            GField("Note (optional)", note, { note = it })
                            Spacer(Modifier.height(6.dp))
                            GRow("Affects: " + if (pick.isEmpty()) "the whole estate" else "${pick.size} system(s)", if (showSys) "Tap systems to choose" else "Choose specific systems", onClick = { showSys = !showSys })
                            if (showSys) MultiChips(systems.value.orEmpty(), pick) { k -> pick = if (k in pick) pick - k else pick + k }
                            Spacer(Modifier.height(8.dp))
                            GButton(if (busy) "Scheduling…" else "Schedule", primary = true) {
                                val s = epoch(sd, st); val e = epoch(ed, et)
                                when {
                                    busy || title.trim().length < 2 -> GToast.show("Say what is being done")
                                    s == null || e == null || e <= s -> GToast.show("The end must be after the start")
                                    else -> { busy = true; scope.launch {
                                        runCatching { Net.post("/app/api/maintenance", JSONObject().put("title", title).put("note", note).put("start", s).put("end", e).put("targets", JSONArray(pick))) }
                                            .onSuccess { GToast.show("Scheduled"); title = ""; note = ""; pick = emptyList() }.onFailure { GToast.show(it.message ?: "Failed") }
                                        busy = false; data.reload() } }
                                }
                            }
                        }
                    }
                    item { Text("Windows · this week and later", style = G.text(15, FontWeight.SemiBold, G.p.text)) }
                    if (wins.isEmpty()) item { GCard(Modifier.fillMaxWidth()) { GFaint("No maintenance planned.") } }
                    items(wins, key = { it.optString("id") }) { w ->
                        val (l, tone) = when { w.optLong("end") <= now -> "Finished" to Tone.Neutral; w.optLong("start") <= now -> "Running now" to Tone.Ok; else -> "Planned" to Tone.Info }
                        val n = w.optJSONArray("targets")?.length() ?: 0
                        GCard(Modifier.fillMaxWidth()) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Column(Modifier.weight(1f)) {
                                    Text(w.optString("title"), style = G.text(14, FontWeight.SemiBold, G.p.text))
                                    GFaint("${fmt(w.optLong("start"))} → ${fmt(w.optLong("end"))}")
                                    GFaint((if (n > 0) "$n system(s)" else "whole estate") + (w.optString("note").takeIf { it.isNotBlank() }?.let { " · $it" } ?: "") + " · ${w.optString("by")}")
                                }
                                GBadge(l, tone)
                                if (canEdit) IconButton(onClick = { del = w.optString("id") }) { Icon(Icons.Rounded.Close, "Remove", tint = G.p.muted) }
                            }
                        }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
    del?.let { id -> GConfirm("Remove this maintenance window?", "Down watch will report these systems again.", "Remove", danger = true, onDismiss = { del = null }) {
        del = null; scope.launch { runCatching { Net.delete("/app/api/maintenance/$id") }.onFailure { GToast.show(it.message ?: "Failed") }; data.reload() } } }
}
