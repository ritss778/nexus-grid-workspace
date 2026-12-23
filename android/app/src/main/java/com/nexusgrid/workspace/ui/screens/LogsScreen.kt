package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.automirrored.outlined.ReceiptLong
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.Downloads
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.URLEncoder
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

// Native version of the dashboard's Logs (frontend/src/pages/Logs.tsx). Backend: logs.py GET /app/api/logs/meta → {host,job,unit,level},
// GET /app/api/logs/query?minutes&limit&host&unit&level&q → {rows[{t,host,unit,level,line}], volume[[t,n]], truncated}. IT staff only (Loki).
// Live mode re-runs the search every 5 s while the screen is open; Download saves the lines to the phone's Downloads (control files_save).
private val RANGES = listOf("15" to "15 min", "60" to "1 hour", "360" to "6 hours", "1440" to "24 hours", "10080" to "7 days")
private fun lvlTone(l: String) = when { Regex("^(err|error|crit|critical|alert|emerg|fatal)", RegexOption.IGNORE_CASE).containsMatchIn(l) -> Tone.Crit
    Regex("^warn", RegexOption.IGNORE_CASE).containsMatchIn(l) -> Tone.Warn; else -> Tone.Neutral }
private val TS = DateTimeFormatter.ofPattern("d MMM HH:mm:ss")

@Composable
private fun Drop(label: String, options: List<String>, value: String, modifier: Modifier = Modifier, onChange: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box(modifier) {
        Box(
            Modifier.defaultMinSize(minHeight = 48.dp).clip(RoundedCornerShape(50)).background(if (value.isBlank()) G.p.card else G.p.accent.copy(alpha = .2f)).clickable { open = true }.padding(horizontal = 12.dp, vertical = 8.dp),
            contentAlignment = androidx.compose.ui.Alignment.Center,
        ) {
            Text("$label: ${value.ifBlank { "all" }} ▾", style = G.text(13, FontWeight.Medium, G.p.text), maxLines = 1)
        }
        DropdownMenu(open, { open = false }) {
            DropdownMenuItem({ Text("All") }, { onChange(""); open = false })
            options.forEach { o -> DropdownMenuItem({ Text(o) }, { onChange(o); open = false }) }
        }
    }
}

@Suppress("DEPRECATION")
@Composable
fun LogsScreen(nav: NativeNav) {
    val ctx = LocalContext.current
    val clip = LocalClipboardManager.current
    val scope = rememberCoroutineScope()
    val meta = rememberLoad { Net.getObj("/app/api/logs/meta") }
    var host by remember { mutableStateOf("") }; var unit by remember { mutableStateOf("") }; var level by remember { mutableStateOf("") }
    var q by remember { mutableStateOf("") }; var minutes by remember { mutableStateOf("60") }; var live by remember { mutableStateOf(false) }
    var res by remember { mutableStateOf<JSONObject?>(null) }; var err by remember { mutableStateOf("") }; var busy by remember { mutableStateOf(false) }; var open by remember { mutableIntStateOf(-1) }
    var seq by remember { mutableIntStateOf(0) }
    suspend fun run() {
        val my = ++seq; busy = true
        val p = buildString { append("minutes=$minutes&limit=400"); listOf("host" to host, "unit" to unit, "level" to level, "q" to q).forEach { (k, v) -> if (v.isNotBlank()) append("&$k=" + URLEncoder.encode(v, "UTF-8")) } }
        runCatching { Net.getObj("/app/api/logs/query?$p") }.onSuccess { if (my == seq) { res = it; err = "" } }.onFailure { if (my == seq) err = it.message ?: "Failed" }
        if (my == seq) busy = false
    }
    LaunchedEffect(host, unit, level, minutes) { run() }
    LaunchedEffect(live) { while (live) { delay(5000); run() } }
    val arr = { k: String -> meta.value?.optJSONArray(k)?.let { a -> (0 until a.length()).map { a.optString(it) } }.orEmpty() }
    val rows = res?.optJSONArray("rows")?.objs().orEmpty()
    GPage("Logs", "Search what the servers, firewall, domain controller and apps have written — all in one place.", Icons.AutoMirrored.Outlined.ReceiptLong,
        Color(0xFF64D2FF) to Color(0xFF5E5CE6), onBack = nav::back) {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            item {
                GCard(Modifier.fillMaxWidth()) {
                    GSearch(q, { q = it.take(200) }, "Search the text, e.g. failed password", Modifier.fillMaxWidth())
                    Spacer(Modifier.height(8.dp))
                    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Drop("Machine", arr("host"), host) { host = it }; Drop("Service", arr("unit"), unit) { unit = it }; Drop("Level", arr("level"), level) { level = it }
                    }
                    Spacer(Modifier.height(8.dp))
                    GSegmented(RANGES, minutes) { minutes = it }
                    Spacer(Modifier.height(8.dp))
                    @OptIn(ExperimentalLayoutApi::class)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        GButton(if (busy) "Searching…" else "Search", primary = true) { scope.launch { run() } }
                        GButton(if (live) "Live ●" else "Live", small = true) { live = !live }
                        GButton("Download", small = true, icon = Icons.Outlined.Download) {
                            if (rows.isEmpty()) return@GButton
                            val txt = rows.joinToString("\n") { r -> "${Instant.ofEpochMilli(r.optLong("t"))}\t${r.optString("host")}\t${r.optString("unit")}\t${r.optString("level")}\t${r.optString("line")}" }
                            scope.launch { withContext(Dispatchers.IO) { Downloads.save(ctx, "logs.txt", "text/plain", android.util.Base64.encodeToString(txt.toByteArray(), android.util.Base64.NO_WRAP)) }?.let { GToast.show(it) } }
                        }
                    }
                    if (err.isNotBlank()) Text(err, style = G.text(13, color = toneColor(Tone.Crit)))
                    res?.let { r ->
                        val vol = r.optJSONArray("volume")?.let { a -> (0 until a.length()).map { a.optJSONArray(it)?.optDouble(1) ?: 0.0 } }.orEmpty()
                        if (vol.size >= 2) {
                            Spacer(Modifier.height(8.dp)); val col = G.p.accent
                            Canvas(Modifier.fillMaxWidth().height(46.dp)) {
                                val max = vol.max().coerceAtLeast(1.0); val bw = size.width / vol.size
                                vol.forEachIndexed { i, v -> val h = (v / max * (size.height - 4) + 2).toFloat()
                                    drawRoundRect(col.copy(alpha = .7f), Offset(i * bw + 1, size.height - h), Size((bw - 2).coerceAtLeast(1f), h), CornerRadius(2f, 2f)) }
                            }
                        }
                        GFaint("${rows.size}${if (r.optBoolean("truncated")) "+" else ""} lines · newest first" + if (r.optBoolean("truncated")) " · showing the latest 400, narrow the search to see more" else "")
                    }
                }
            }
            if (res != null && rows.isEmpty()) item { GEmpty("Nothing matched. Try a longer time range or fewer filters.") }
            itemsIndexed(rows) { i, r ->
                val tone = lvlTone(r.optString("level"))
                Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(if (tone == Tone.Neutral) G.p.card else toneColor(tone).copy(alpha = .12f))
                    .clickable { open = if (open == i) -1 else i }.padding(10.dp)) {
                    GFaint("${Instant.ofEpochMilli(r.optLong("t")).atZone(ZoneId.systemDefault()).format(TS)} · ${r.optString("host")} · ${r.optString("unit")}")
                    Text(r.optString("line"), style = G.text(12, color = G.p.text).copy(fontFamily = FontFamily.Monospace), maxLines = if (open == i) Int.MAX_VALUE else 3)
                    if (open == i) GButton("Copy line", small = true) { clip.setText(AnnotatedString("${Instant.ofEpochMilli(r.optLong("t"))} ${r.optString("host")} ${r.optString("unit")} ${r.optString("line")}")); GToast.show("Copied") }
                }
            }
            item { Spacer(Modifier.height(80.dp)) }
        }
    }
}
