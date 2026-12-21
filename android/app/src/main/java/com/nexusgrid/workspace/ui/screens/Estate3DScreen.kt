package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ViewInAr
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.android.awaitFrame
import org.json.JSONObject
import kotlin.math.*

/*
 * Batch 57: Estate 3D natively (web pages/Estate3D.tsx and Home's 3D Explorer, which use three.js / WebGL). Drawn on a Compose Canvas with our own
 * perspective projection — no GPU library, light enough for older phones. Same live data: GET /app/api/infra every 15 s.
 * Scenes: Globe (every system on a sphere), Layers (edge → network → host & storage → servers → devices as stacked rings), Lobes (a cluster per
 * group). Wires are the infra edges. Drag = orbit, pinch = zoom, double-tap = reset; auto-spin (off in Light effects / Lite); Explode spreads it.
 * Tap a dot for its status, IP, CPU / RAM, connections and a link to the flat map.
 */
private data class V3(val x: Double, val y: Double, val z: Double) {
    operator fun plus(o: V3) = V3(x + o.x, y + o.y, z + o.z); operator fun times(k: Double) = V3(x * k, y * k, z * k)
}
private val TIER = listOf("edge", "cloudflare", "network", "compute", "identity", "business", "endpoint", "platform", "tools", "devices")

private fun layout(scene: String, nodes: List<JSONObject>, ex: Double): Map<String, V3> {
    val out = HashMap<String, V3>(); val n = nodes.size.coerceAtLeast(1)
    when (scene) {
        "layers" -> { val rings = listOf(listOf("edge", "cloudflare"), listOf("network"), listOf("compute"), listOf("identity", "business", "endpoint", "platform", "tools"), listOf("devices"))
            rings.forEachIndexed { ri, gs -> val list = nodes.filter { it.optString("group") in gs }; val y = (ri - 2) * (0.62 + ex * .5)
                list.forEachIndexed { i, nd -> val a = 2 * PI * i / list.size.coerceAtLeast(1); val r = 0.55 + 0.18 * ri + list.size * 0.012
                    out[nd.optString("id")] = V3(cos(a) * r * (1 + ex * .3), y, sin(a) * r * (1 + ex * .3)) } }
            nodes.filter { it.optString("id") !in out }.forEachIndexed { i, nd -> out[nd.optString("id")] = V3(cos(i * 1.7) * 1.6, 1.5, sin(i * 1.7) * 1.6) } }
        "lobes" -> { val groups = nodes.map { it.optString("group") }.distinct(); val gn = groups.size.coerceAtLeast(1)
            groups.forEachIndexed { gi, g -> val phi = acos(1 - 2 * (gi + .5) / gn); val th = PI * (1 + sqrt(5.0)) * gi
                val c = V3(sin(phi) * cos(th), cos(phi), sin(phi) * sin(th)) * (1.1 + ex * .9)
                val list = nodes.filter { it.optString("group") == g }
                list.forEachIndexed { i, nd -> val p2 = acos(1 - 2 * (i + .5) / list.size.coerceAtLeast(1)); val t2 = PI * (1 + sqrt(5.0)) * i; val r = .18 + list.size * .012
                    out[nd.optString("id")] = c + V3(sin(p2) * cos(t2), cos(p2), sin(p2) * sin(t2)) * r } } }
        else -> nodes.forEachIndexed { i, nd -> val phi = acos(1 - 2 * (i + .5) / n); val th = PI * (1 + sqrt(5.0)) * i; val r = (1.2 + (TIER.indexOf(nd.optString("group")).coerceAtLeast(0) % 3) * .14) * (1 + ex * .6)
            out[nd.optString("id")] = V3(r * sin(phi) * cos(th), r * cos(phi), r * sin(phi) * sin(th)) }
    }
    return out
}

@Composable
internal fun Estate3DView(d: JSONObject, modifier: Modifier = Modifier, height: androidx.compose.ui.unit.Dp = 360.dp, sel: String?, onSel: (String?) -> Unit, scene: String, explode: Float) {
    val p = G.p
    val nodes = d.optJSONArray("nodes")?.objs().orEmpty(); val edges = d.optJSONArray("edges")?.objs().orEmpty()
    val gcol = d.optJSONArray("groups")?.objs().orEmpty().associate { it.optString("key") to col(it.optString("color"), p.accent) }
    val pos = remember(d, scene, explode) { layout(scene, nodes, explode.toDouble()) }
    var rotY by remember { mutableDoubleStateOf(.6) }; var rotX by remember { mutableDoubleStateOf(.28) }; var zoom by remember { mutableFloatStateOf(1f) }
    var dragging by remember { mutableStateOf(false) }
    LaunchedEffect(p.motion) { var last = 0L; while (p.motion) { val t = awaitFrame(); if (last != 0L && !dragging) rotY += (t - last) / 1e9 * .18; last = t } }   // gentle auto-spin
    val proj = remember { mutableStateMapOf<String, Triple<Float, Float, Float>>() }               // id → screen x, y, depth (for tapping)
    val linked = remember(sel, edges) { sel?.let { s -> edges.filter { it.optString("a") == s || it.optString("b") == s }.flatMap { listOf(it.optString("a"), it.optString("b")) }.toSet() + s } ?: emptySet() }
    Canvas(modifier.fillMaxWidth().height(height).clip(RoundedCornerShape(G.radius)).background(if (p.dark) Color(0xFF070B14) else Color(0xFFEEF2F8))
        .pointerInput(Unit) { detectTransformGestures { _, pan, z, _ -> dragging = true; rotY += pan.x / 220.0; rotX = (rotX + pan.y / 220.0).coerceIn(-1.3, 1.3); zoom = (zoom * z).coerceIn(.5f, 3f); dragging = false } }
        .pointerInput(proj.size) { detectTapGestures(onDoubleTap = { rotY = .6; rotX = .28; zoom = 1f }, onTap = { o ->
            val hit = proj.entries.filter { (_, v) -> hypot(v.first - o.x, v.second - o.y) < 28.dp.toPx() }.maxByOrNull { it.value.third }?.key
            onSel(if (hit == sel) null else hit) }) }) {
        val cx = size.width / 2; val cy = size.height / 2; val s = min(size.width, size.height) * .3f * zoom
        val cyR = cos(rotY); val syR = sin(rotY); val cxR = cos(rotX); val sxR = sin(rotX)
        fun project(v: V3): Triple<Float, Float, Float> { val x1 = v.x * cyR - v.z * syR; val z1 = v.x * syR + v.z * cyR; val y2 = v.y * cxR - z1 * sxR; val z2 = v.y * sxR + z1 * cxR
            val f = 3.6 / (3.6 + z2); return Triple((cx + x1 * f * s).toFloat(), (cy - y2 * f * s).toFloat(), z2.toFloat()) }
        proj.clear(); pos.forEach { (id, v) -> proj[id] = project(v) }
        // wires
        edges.forEach { e -> val a = proj[e.optString("a")] ?: return@forEach; val b = proj[e.optString("b")] ?: return@forEach
            val hot = sel != null && (e.optString("a") == sel || e.optString("b") == sel)
            if (!hot && e.optString("kind") == "serves" && sel != null) return@forEach
            val depth = ((a.third + b.third) / 2 + 2f) / 4f
            drawLine((if (hot) p.accent else gcol[by(nodes, e.optString("a"))?.optString("group")] ?: p.muted).copy(alpha = if (hot) .95f else if (sel != null) .06f else (.35f - depth * .2f).coerceIn(.08f, .4f)),
                Offset(a.first, a.second), Offset(b.first, b.second), strokeWidth = if (hot) 2.5.dp.toPx() else 1.dp.toPx()) }
        // dots, far to near
        proj.entries.sortedByDescending { it.value.third }.forEach { (id, v) -> val nd = by(nodes, id) ?: return@forEach
            val st = nd.optString("status"); val c = when (st) { "up" -> gcol[nd.optString("group")] ?: p.ok; "down" -> p.crit; else -> p.warn }
            val near = ((2f - v.third) / 4f).coerceIn(.25f, 1f); val dim = sel != null && id !in linked
            val r = (3.5f + 5f * near) * density / 2.2f * (if (id == sel) 1.6f else 1f)
            if (st == "down") drawCircle(p.crit.copy(alpha = .25f), r * 2.4f, Offset(v.first, v.second))
            drawCircle(c.copy(alpha = if (dim) .15f else .45f + .55f * near), r, Offset(v.first, v.second))
            if (id == sel) drawCircle(p.text, r + 3.dp.toPx(), Offset(v.first, v.second), style = androidx.compose.ui.graphics.drawscope.Stroke(1.5.dp.toPx())) }
    }
}
private fun by(nodes: List<JSONObject>, id: String) = nodes.firstOrNull { it.optString("id") == id }

@Composable
fun Estate3DScreen(nav: NativeNav) {
    val p = G.p
    val data = rememberLoad(every = 15_000) { Net.getObj("/app/api/infra") }
    var scene by remember { mutableStateOf("globe") }; var ex by remember { mutableFloatStateOf(0f) }; var sel by remember { mutableStateOf<String?>(null) }
    val d = data.value
    GPage("Estate 3D", "The live estate in 3D — drag to orbit, pinch to zoom, tap anything for details", Icons.Outlined.ViewInAr, Color(0xFF64D2FF) to Color(0xFF5E5CE6), onBack = nav::back,
        actions = { GButton("Flat map", small = true) { nav.open("/infrastructure") } }) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(3)
            else -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                val nodes = d.optJSONArray("nodes")?.objs().orEmpty(); val edges = d.optJSONArray("edges")?.objs().orEmpty()
                item { GSegmented(listOf("globe" to "Globe", "layers" to "Layers", "lobes" to "Lobes"), scene) { scene = it } }
                item { GFaint(when (scene) { "layers" -> "Edge, network, host, servers and devices as stacked rings."; "lobes" -> "One cluster per group; the wires carry the links."; else -> "Every system on a sphere; red pulses are down." }) }
                item { Estate3DView(d, height = 380.dp, sel = sel, onSel = { sel = it }, scene = scene, explode = ex) }
                item { Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) { Text("Explode", style = G.text(13, color = p.muted)); Spacer(Modifier.width(8.dp))
                    Slider(ex, { ex = it }, Modifier.weight(1f), colors = SliderDefaults.colors(thumbColor = p.accent, activeTrackColor = p.accent)) } }
                val c = d.optJSONObject("counts") ?: JSONObject()
                item { Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    GTile("Systems", "${nodes.size}", modifier = Modifier.weight(1f)); GTile("Up", "${c.optInt("up")}", modifier = Modifier.weight(1f), tone = Tone.Ok)
                    GTile("Down", "${c.optInt("down")}", modifier = Modifier.weight(1f), tone = if (c.optInt("down") > 0) Tone.Crit else Tone.Neutral) } }
                sel?.let { id -> by(nodes, id) }?.let { n -> item { GCard(Modifier.fillMaxWidth()) {
                    Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) { Text(n.optString("label"), style = G.text(16, FontWeight.Bold, p.text), modifier = Modifier.weight(1f))
                        GBadge(n.optString("status"), when (n.optString("status")) { "up" -> Tone.Ok; "down" -> Tone.Crit; else -> Tone.Warn }) }
                    n.optString("desc").takeIf { it.isNotBlank() && it != "null" }?.let { GFaint(it) }
                    KvRow("Kind", n.optString("kind")); KvRow("IP", n.opt("ip"), true)
                    n.optJSONObject("metrics")?.let { m -> if (!m.isNull("cpu") && m.has("cpu")) KvRow("CPU", "${(m.optDouble("cpu") * 100).toInt()}%"); if (!m.isNull("mem") && m.has("mem")) KvRow("RAM", "${(m.optDouble("mem") * 100).toInt()}%") }
                    val id = n.optString("id")
                    edges.filter { it.optString("a") == id || it.optString("b") == id }.take(12).forEach { e -> val o = by(nodes, if (e.optString("a") == id) e.optString("b") else e.optString("a")) ?: return@forEach
                        GRow(o.optString("label"), e.optString("kind"), onClick = { sel = o.optString("id") }) }
                    GButton("Show on the flat map", small = true) { nav.open("/infrastructure") }
                } } }
                val top = nodes.filter { it.optString("kind") in setOf("ct", "vm") && it.optJSONObject("metrics")?.let { m -> m.has("cpu") && !m.isNull("cpu") } == true }
                    .sortedByDescending { it.optJSONObject("metrics")!!.optDouble("cpu") }.take(6)
                if (top.isNotEmpty()) item { GSection("Busiest servers") { top.forEach { n -> GRow(n.optString("label"), "CPU ${(n.optJSONObject("metrics")!!.optDouble("cpu") * 100).toInt()}%", onClick = { sel = n.optString("id") }) } } }
                item { Spacer(Modifier.height(60.dp)) }
            }
        }
    }
}
