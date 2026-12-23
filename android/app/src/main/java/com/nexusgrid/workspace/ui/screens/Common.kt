package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.layout.width
import java.time.Duration
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter

// Small date helpers shared by the native screens (same wording as the web app).
internal fun parseTime(s: String): OffsetDateTime? = runCatching { OffsetDateTime.parse(s) }.getOrNull()
    ?: runCatching { java.time.LocalDateTime.parse(s).atZone(ZoneId.systemDefault()).toOffsetDateTime() }.getOrNull()

internal fun ago(s: String): String {
    val t = parseTime(s) ?: return s
    val m = Duration.between(t, OffsetDateTime.now()).toMinutes()
    return when {
        m < 1 -> "just now"; m < 60 -> "$m min ago"; m < 1440 -> "${m / 60} h ago"
        else -> t.atZoneSameInstant(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("d MMM yyyy"))
    }
}

internal fun dshort(s: String): String = runCatching { LocalDate.parse(s.take(10)).format(DateTimeFormatter.ofPattern("d MMM")) }.getOrDefault(s)

/** Several-of-many chips (systems for a maintenance window, links for a runbook…). */
@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@androidx.compose.runtime.Composable
internal fun MultiChips(options: List<Pair<String, String>>, selected: List<String>, onToggle: (String) -> Unit) {
    androidx.compose.foundation.layout.FlowRow(horizontalArrangement = androidx.compose.foundation.layout.Arrangement.spacedBy(6.dp),
        verticalArrangement = androidx.compose.foundation.layout.Arrangement.spacedBy(6.dp)) {
        options.forEach { (k, l) ->
            val on = k in selected
            androidx.compose.foundation.layout.Box(
                modifier = androidx.compose.ui.Modifier
                    .defaultMinSize(minHeight = 48.dp)
                    .clip(androidx.compose.foundation.shape.RoundedCornerShape(50))
                    .background(if (on) com.nexusgrid.workspace.ui.kit.G.p.accent else com.nexusgrid.workspace.ui.kit.G.p.card)
                    .clickable { onToggle(k) }
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                contentAlignment = androidx.compose.ui.Alignment.Center,
            ) {
                androidx.compose.material3.Text(
                    (if (on) "✓ " else "") + l,
                    style = com.nexusgrid.workspace.ui.kit.G.text(
                        12,
                        androidx.compose.ui.text.font.FontWeight.Medium,
                        if (on) com.nexusgrid.workspace.ui.kit.G.p.onAccent else com.nexusgrid.workspace.ui.kit.G.p.text,
                    ),
                )
            }
        }
    }
}

/** Systems from the Infrastructure map that work can be planned on (same filter as the web pages). */
internal suspend fun infraSystems(): List<Pair<String, String>> =
    com.nexusgrid.workspace.data.Net.getObj("/app/api/infra").optJSONArray("nodes")?.let { a -> (0 until a.length()).mapNotNull { a.optJSONObject(it) } }.orEmpty()
        .filter { it.optString("kind") in setOf("host", "ct", "vm", "svc", "net") }.map { it.optString("id") to it.optString("label").ifBlank { it.optString("id") } }

/** One "label … value" line (device facts, person details). Skips itself when the value is empty. */
@androidx.compose.runtime.Composable
internal fun KvRow(label: String, value: Any?, mono: Boolean = false) {
    val v = value?.toString()?.takeIf { it.isNotBlank() && it != "null" } ?: return
    androidx.compose.foundation.layout.Row(androidx.compose.ui.Modifier.padding(vertical = 3.dp)) {
        androidx.compose.material3.Text(label, style = com.nexusgrid.workspace.ui.kit.G.text(13, color = com.nexusgrid.workspace.ui.kit.G.p.muted), modifier = androidx.compose.ui.Modifier.width(120.dp))
        androidx.compose.material3.Text(v, style = com.nexusgrid.workspace.ui.kit.G.text(13, androidx.compose.ui.text.font.FontWeight.Medium, com.nexusgrid.workspace.ui.kit.G.p.text)
            .let { if (mono) it.copy(fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace) else it }, modifier = androidx.compose.ui.Modifier.weight(1f))
    }
}

/** "3 h ago" from epoch seconds / millis or an ISO string (the dashboard APIs use all three). */
internal fun agoAny(v: Any?): String = when (v) {
    null, org.json.JSONObject.NULL -> ""
    is Number -> v.toDouble().let { if (it <= 0) "" else ago(java.time.Instant.ofEpochMilli(if (it > 1e12) it.toLong() else (it * 1000).toLong()).toString()) }
    else -> v.toString().takeIf { it.isNotBlank() }?.let { s -> s.toDoubleOrNull()?.let { agoAny(it) } ?: ago(s) } ?: ""
}
