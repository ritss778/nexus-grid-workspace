package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.SwapHoriz
import androidx.compose.material.icons.outlined.Translate
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.delay
import org.json.JSONObject

// Native version of the dashboard's Translate (frontend/src/pages/Translate.tsx). Backend: extras.py POST /app/api/translate {q, source, target}
// → {text, detected} (LibreTranslate on our own server). Translates as you type, after a short pause, like the web page.
private val LANGS = listOf("en" to "English", "fr" to "French", "ar" to "Arabic", "hi" to "Hindi")
private fun lname(c: String?) = LANGS.firstOrNull { it.first == c }?.second ?: c.orEmpty()
private val PHRASES = listOf("Greeting" to "Hello, how can I help you?", "Invoice" to "Please send the invoice by email.", "Shipment" to "The shipment will arrive tomorrow.",
    "IT help" to "Please restart your computer and try again.", "Meeting" to "The meeting is moved to 3 pm.", "Thanks" to "Thank you for your patience.")

@Suppress("DEPRECATION")
@Composable
fun TranslateScreen(path: String, nav: NativeNav) {
    val clip = LocalClipboardManager.current
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val prefs = remember { ctx.getSharedPreferences("nexus_translate", 0) }
    var src by remember { mutableStateOf(prefs.getString("src", "auto")!!) }
    var dst by remember { mutableStateOf(prefs.getString("dst", "fr")!!) }
    var q by remember { mutableStateOf(Regex("[?&]text=([^&]*)").find(path)?.groupValues?.get(1)?.let { java.net.URLDecoder.decode(it, "UTF-8") } ?: "") }
    var out by remember { mutableStateOf("") }; var det by remember { mutableStateOf<String?>(null) }; var busy by remember { mutableStateOf(false) }; var err by remember { mutableStateOf("") }
    LaunchedEffect(src, dst) { prefs.edit().putString("src", src).putString("dst", dst).apply() }
    LaunchedEffect(q, src, dst) {
        if (q.isBlank()) { out = ""; det = null; err = ""; return@LaunchedEffect }
        delay(600)
        busy = true; err = ""
        runCatching { Net.post("/app/api/translate", JSONObject().put("q", q).put("source", src).put("target", dst)) }
            .onSuccess { out = it.optString("text"); det = it.optString("detected").takeIf { d -> d.isNotBlank() && d != "null" } }
            .onFailure { err = it.message ?: "Failed" }
        busy = false
    }
    GPage("Translate", "English ⇄ French, Arabic and Hindi — runs on our own server, so private text never leaves the company.", Icons.Outlined.Translate,
        Color(0xFF5E5CE6) to Color(0xFF64D2FF), onBack = nav::back) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            GCard(Modifier.fillMaxWidth()) {
                GChoice("From", listOf("auto" to (if (src == "auto" && det != null) "Detect (${lname(det)})" else "Detect")) + LANGS, src) { src = it }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = { val from = if (src == "auto") det ?: "en" else src; src = dst; dst = from; q = out }) { Icon(Icons.Outlined.SwapHoriz, "Swap languages", tint = G.p.accent) }
                    GFaint("Swap")
                }
                GChoice("To", LANGS, dst) { dst = it }
            }
            GCard(Modifier.fillMaxWidth()) {
                GField("Text", q, { q = it.take(20000) }, "Type or paste text…", lines = 5)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    GFaint("${q.length} / 20,000"); Spacer(Modifier.weight(1f))
                    if (q.isNotEmpty()) GButton("Clear", small = true) { q = "" }
                }
            }
            GCard(Modifier.fillMaxWidth()) {
                Text(when { err.isNotBlank() -> err; out.isNotBlank() -> out; else -> "Translation appears here" },
                    style = G.text(16, color = when { err.isNotBlank() -> toneColor(Tone.Crit); out.isNotBlank() -> G.p.text; else -> G.p.muted })
                        .copy(textDirection = if (dst == "ar") TextDirection.Rtl else TextDirection.Content), modifier = Modifier.fillMaxWidth().heightIn(min = 90.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    GFaint(if (busy) "Translating…" else if (out.isNotBlank()) lname(dst) else ""); Spacer(Modifier.weight(1f))
                    if (out.isNotBlank()) GButton("Copy", small = true, icon = Icons.Outlined.ContentCopy) { clip.setText(androidx.compose.ui.text.AnnotatedString(out)); GToast.show("Copied") }
                }
            }
            GSection("Quick phrases") {
                PHRASES.forEach { (l, p) -> GRow(l, p, onClick = { q = p }) }
            }
            Spacer(Modifier.height(80.dp))
        }
    }
}
