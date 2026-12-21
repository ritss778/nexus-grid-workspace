package com.nexusgrid.workspace.ui.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import kotlinx.coroutines.delay
import java.net.URLEncoder
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

/** A person or group found in the company directory (same as the web app's pickers: GET /api/directory/search). */
data class Hit(val kind: String, val key: String, val label: String, val sub: String)

/** Search colleagues and pick one or several (the web app's MultiPicker / PersonPicker). */
@Composable
fun GPersonPicker(label: String, value: List<Hit>, onChange: (List<Hit>) -> Unit, single: Boolean = false, placeholder: String = "Search a colleague…") {
    val p = G.p
    var q by remember { mutableStateOf("") }
    var hits by remember { mutableStateOf<List<Hit>>(emptyList()) }
    LaunchedEffect(q) {
        if (q.isBlank()) { hits = emptyList(); return@LaunchedEffect }
        delay(180)
        hits = runCatching {
            Net.getObj("/app/api/directory/search?kind=user&limit=10&q=" + URLEncoder.encode(q, "UTF-8")).optJSONArray("items")?.objs().orEmpty()
                .map { Hit(it.optString("kind"), it.optString("key"), it.optString("label"), it.optString("sub")) }.filter { it.kind == "user" && value.none { v -> v.key == it.key } }
        }.getOrDefault(emptyList())
    }
    Column {
        if (label.isNotBlank()) { Text(label, style = G.text(12, FontWeight.SemiBold, p.muted)); Spacer(Modifier.height(4.dp)) }
        if (value.isNotEmpty()) {
            @OptIn(ExperimentalLayoutApi::class)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                value.forEach { h ->
                    Row(Modifier.clip(CircleShape).background(p.accent.copy(alpha = .12f)).padding(start = 10.dp, end = 4.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(h.label, style = G.text(13, FontWeight.SemiBold, p.text))
                        Icon(Icons.Outlined.Close, "Remove", Modifier.size(22.dp).clip(CircleShape).clickable { onChange(value - h) }.padding(4.dp), tint = p.muted)
                    }
                }
            }
            Spacer(Modifier.height(6.dp))
        }
        if (!single || value.isEmpty()) GField("", q, { q = it }, placeholder)
        hits.forEach { h ->
            Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).clickable { onChange(if (single) listOf(h) else value + h); q = "" }.padding(horizontal = 6.dp, vertical = 7.dp),
                verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.Person, null, Modifier.size(18.dp), tint = p.muted); Spacer(Modifier.width(8.dp))
                Column { Text(h.label, style = G.text(14, FontWeight.Medium, p.text)); if (h.sub.isNotBlank()) Text(h.sub, style = G.text(11, color = p.muted)) }
            }
        }
    }
}

/** A button showing a date; tapping opens the Material 3 date picker. [value] is yyyy-MM-dd ("" = none). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun GDateButton(label: String, value: String, onChange: (String) -> Unit, allowClear: Boolean = false, modifier: Modifier = Modifier) {
    val p = G.p
    var open by remember { mutableStateOf(false) }
    Column(modifier) {
        if (label.isNotBlank()) { Text(label, style = G.text(12, FontWeight.SemiBold, p.muted)); Spacer(Modifier.height(4.dp)) }
        Row(verticalAlignment = Alignment.CenterVertically) {
            GButton(if (value.isBlank()) "Pick a day" else runCatching { LocalDate.parse(value).format(DateTimeFormatter.ofPattern("EEE, d MMM yyyy")) }.getOrDefault(value)) { open = true }
            if (allowClear && value.isNotBlank()) { Spacer(Modifier.width(6.dp)); GButton("Clear", small = true) { onChange("") } }
        }
    }
    if (open) {
        val init = runCatching { LocalDate.parse(value).atStartOfDay().toInstant(ZoneOffset.UTC).toEpochMilli() }.getOrNull()
        val st = rememberDatePickerState(initialSelectedDateMillis = init ?: LocalDate.now().atStartOfDay().toInstant(ZoneOffset.UTC).toEpochMilli())
        DatePickerDialog(onDismissRequest = { open = false }, confirmButton = {
            TextButton(onClick = { st.selectedDateMillis?.let { onChange(Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate().toString()) }; open = false }) { Text("OK") }
        }, dismissButton = { TextButton(onClick = { open = false }) { Text("Cancel") } }) { DatePicker(st) }
    }
}

/** A button showing a time (HH:mm); tapping opens the Material 3 time picker. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun GTimeButton(label: String, value: String, onChange: (String) -> Unit, modifier: Modifier = Modifier) {
    val p = G.p
    var open by remember { mutableStateOf(false) }
    Column(modifier) {
        if (label.isNotBlank()) { Text(label, style = G.text(12, FontWeight.SemiBold, p.muted)); Spacer(Modifier.height(4.dp)) }
        GButton(value.ifBlank { "--:--" }) { open = true }
    }
    if (open) {
        val t = runCatching { LocalTime.parse(value) }.getOrDefault(LocalTime.of(10, 0))
        val st = rememberTimePickerState(t.hour, t.minute, is24Hour = true)
        GDialog("Pick a time", { open = false }, footer = {
            GButton("Cancel") { open = false }
            GButton("OK", primary = true) { onChange("%02d:%02d".format(st.hour, st.minute)); open = false }
        }) { TimePicker(st) }
    }
}
