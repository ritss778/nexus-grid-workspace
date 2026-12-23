package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Handyman
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.security.SecureRandom

// Native version of the dashboard's IT toolbox (frontend/src/pages/Toolbox.tsx). Network checks go to toolbox.py
// (POST /app/api/tools/ping|port|dns {host, port}; company network only, IT staff). The subnet calculator and the password generator
// run on the phone and never send anything (SecureRandom, no modulo bias).
private val WORDS = ("amber anchor apple arrow aspen atlas badge basil beach birch bison blaze bloom bridge cedar cliff cloud cobalt comet coral crane daisy delta dune eagle ember " +
    "falcon fern flint forest frost garnet glade grove harbor hazel heron iris island ivory jade jasper juniper kettle lagoon lantern lemon lilac lotus maple marble meadow mist " +
    "moss nectar oak ocean olive onyx opal orchid otter pearl pebble pine plum quartz raven reef ridge river robin sage sierra silver slate spruce summit sunset thistle tulip " +
    "valley velvet willow zephyr").split(" ")
private const val PWSET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%*-_"
private val rng = SecureRandom()
private fun ip2n(s: String): Long? { val p = s.trim().split("."); if (p.size != 4 || p.any { it.toIntOrNull()?.let { x -> x !in 0..255 } ?: true }) return null; return p.fold(0L) { a, x -> a * 256 + x.toLong() } }
private fun n2ip(n: Long) = listOf(24, 16, 8, 0).joinToString(".") { ((n shr it) and 255).toString() }

@OptIn(ExperimentalLayoutApi::class)
@Suppress("DEPRECATION")
@Composable
fun ToolboxScreen(nav: NativeNav) {
    val clip = LocalClipboardManager.current
    val scope = rememberCoroutineScope()
    var host by remember { mutableStateOf("") }; var port by remember { mutableStateOf("443") }; var busy by remember { mutableStateOf(false) }
    var out by remember { mutableStateOf<Triple<String, Boolean, String>?>(null) }
    fun check(kind: String) {
        if (busy || host.isBlank()) return; busy = true; out = null
        scope.launch {
            runCatching { Net.post("/app/api/tools/$kind", JSONObject().put("host", host.trim()).apply { if (kind == "port") put("port", port.toIntOrNull() ?: 0) }) }
                .onSuccess { r -> out = when (kind) {
                    "ping" -> Triple("Ping ${r.optString("ip")}", r.optBoolean("ok"), r.optString("out"))
                    "port" -> Triple("${r.optString("ip")}:${r.optInt("port")}", r.optBoolean("ok"), if (r.optBoolean("ok")) "Open — answered in ${r.opt("ms")} ms" else "Closed or filtered (${r.optString("why")})")
                    else -> Triple("DNS $host", r.optBoolean("ok"), if (r.optBoolean("ok")) (r.optJSONArray("addrs")?.let { a -> (0 until a.length()).joinToString("\n") { a.optString(it) } } ?: "") +
                        (r.optString("reverse").takeIf { it.isNotBlank() && it != "null" }?.let { "\nreverse: $it" } ?: "") else "No answer")
                } }
                .onFailure { out = Triple("Could not check", false, it.message ?: "Failed") }
            busy = false
        }
    }
    var cidr by remember { mutableStateOf("192.168.1.0/24") }
    var kind by remember { mutableStateOf("phrase") }; var n by remember { mutableFloatStateOf(4f) }; var seed by remember { mutableIntStateOf(0) }
    val pw = remember(kind, n.toInt(), seed) {
        if (kind == "phrase") (1..n.toInt()).joinToString("-") { WORDS[rng.nextInt(WORDS.size)] } + "-" + (10 + rng.nextInt(90))
        else (1..(n.toInt() + 12)).map { PWSET[rng.nextInt(PWSET.length)] }.joinToString("")
    }
    GPage("IT toolbox", "Quick checks and helpers for day-to-day IT work.", Icons.Outlined.Handyman, Color(0xFFFFD60A) to Color(0xFFFF9F0A), onBack = nav::back) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            GSection("Network check · company network only") {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    GField("Name or IP", host, { host = it.take(253) }, "e.g. 192.168.1.20 or dc", modifier = Modifier.weight(1f))
                    GField("Port", port, { port = it.filter(Char::isDigit).take(5) }, modifier = Modifier.width(90.dp))
                }
                Spacer(Modifier.height(8.dp))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    GButton(if (busy) "…" else "Ping", small = true) { check("ping") }
                    GButton("Test port", small = true) { check("port") }
                    GButton("DNS lookup", small = true) { check("dns") }
                }
                out?.let { (t, ok, txt) ->
                    Spacer(Modifier.height(8.dp))
                    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(toneColor(if (ok) Tone.Ok else Tone.Crit).copy(alpha = .12f)).padding(10.dp)) {
                        Text(t, style = G.text(13, FontWeight.Bold, toneColor(if (ok) Tone.Ok else Tone.Crit)))
                        Text(txt, style = G.text(12, color = G.p.text).copy(fontFamily = FontFamily.Monospace))
                    }
                }
            }
            GSection("Subnet calculator · offline") {
                GField("Network (CIDR)", cidr, { cidr = it.take(40) })
                val parts = cidr.trim().split("/"); val ip = ip2n(parts[0]); val m = parts.getOrNull(1)?.toIntOrNull()
                if (ip == null || m == null || m !in 0..32) GFaint("Type a network like 192.168.1.0/24.")
                else {
                    val size = 1L shl (32 - m); val net = ip / size * size; val bc = net + size - 1
                    listOf("Network" to n2ip(net), "Mask" to n2ip(if (m == 0) 0 else (0xFFFFFFFFL - size + 1)),
                        "Usable range" to (if (m >= 31) "${n2ip(net)} – ${n2ip(bc)}" else "${n2ip(net + 1)} – ${n2ip(bc - 1)}"),
                        "Broadcast" to n2ip(bc), "Usable hosts" to "%,d".format(if (m >= 31) size else maxOf(0, size - 2))).forEach { (k, v) -> GRow(k, trailing = { Text(v, style = G.text(14, FontWeight.SemiBold, G.p.text).copy(fontFamily = FontFamily.Monospace)) }) }
                }
            }
            GSection("Password generator · made on this phone, never sent anywhere") {
                GSegmented(listOf("phrase" to "Passphrase", "pw" to "Random"), kind) { kind = it; n = if (it == "phrase") 4f else 8f }
                GFaint((if (kind == "phrase") "Words" else "Extra length") + ": ${n.toInt()}")
                Slider(n, { n = it }, valueRange = 3f..(if (kind == "phrase") 8f else 20f), steps = if (kind == "phrase") 4 else 16)
                Text(pw, style = G.text(16, FontWeight.SemiBold, G.p.text).copy(fontFamily = FontFamily.Monospace), modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(G.p.bg).padding(12.dp))
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    GButton("New", small = true) { seed++ }
                    GButton("Copy", small = true, primary = true) { clip.setText(AnnotatedString(pw)); GToast.show("Copied") }
                }
            }
            Spacer(Modifier.height(80.dp))
        }
    }
}
