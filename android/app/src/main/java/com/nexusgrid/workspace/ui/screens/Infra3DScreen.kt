package com.nexusgrid.workspace.ui.screens

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.Icon
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.launch
import org.json.JSONObject
import kotlin.math.*

/*
 * Batch 67: Infrastructure 3D as on the web (pages/Infra3D.tsx + lib/stack3d.ts), natively. The engine is kit/Stack3D.kt (the same models,
 * layout, lighting, links and camera as the three.js version); this screen is the page around it: link chips, find, camera views, the stage
 * (labels, tier column with leaders, status pill, zoom/reset/full screen, spread), legend, counters, details or tiers, and every system as a list.
 * Drag = turn, two fingers = pan + zoom, tap = details, double-tap = reset. Data: /api/infra every 15 s.
 */
private val KIND = mapOf("host" to "Proxmox host", "vm" to "Virtual machine", "ct" to "Container", "pool" to "Storage pool", "storage" to "Storage", "net" to "Network device",
    "printer" to "Printer", "phone" to "Phone system", "cctv" to "CCTV recorder", "internet" to "Internet check", "cloud" to "Cloudflare edge", "tunnel" to "Cloudflare tunnel",
    "access" to "Zero Trust Access", "site" to "Public site", "svc" to "Service", "other" to "Device")
private val LINKS = listOf("traffic" to "Traffic path", "lan" to "LAN", "auth" to "Sign-in (AD)", "sites" to "Public sites")
private val KEY = Regex("^(Cloudflare|Zero Trust Access|Tunnel|ISP next hop|OPNsense firewall|Core web switch|NAS)")
private val MONO = FontFamily.Monospace
private fun pc(v: Double?) = v?.let { "${(it * 100).roundToInt()}%" } ?: "—"
private fun statusText(s: String) = when (s) { "up" -> "Working"; "down" -> "Not responding"; else -> "No data" }

@Composable
fun Infra3DScreen(nav: NativeNav) {
    val d = rememberLoad(every = 15_000) { Net.getObj("/app/api/infra") }
    val p = G.p; val ctx = LocalContext.current
    val prefs = remember { ctx.getSharedPreferences("i3", Context.MODE_PRIVATE) }
    var modes by remember { mutableStateOf(prefs.getString("links", null)?.split(",")?.filter { m -> LINKS.any { it.first == m } }?.toSet() ?: setOf("traffic")) }
    var sel by remember { mutableStateOf<String?>(null) }
    var q by remember { mutableStateOf("") }
    var fs by remember { mutableStateOf(false) }
    val ctl = remember { StageCtl() }
    GPage("Infrastructure 3D", "", Icons.Outlined.AccountTree, Color(0xFF0A84FF) to Color(0xFF5E5CE6), onBack = nav::back) {
        val v = d.value
        when {
            v == null && d.error != null -> GError(d.error, d.reload)
            v == null -> GSkeleton(4)
            else -> {
                val nodesJ = v.optJSONArray("nodes")?.objs().orEmpty(); val edgesJ = v.optJSONArray("edges")?.objs().orEmpty(); val groupsJ = v.optJSONArray("groups")?.objs().orEmpty()
                val nodes = remember(v) { nodesJ.map { SNode(it) } }; val by = remember(v) { nodes.associateBy { it.id } }
                val groupName = remember(v) { groupsJ.associate { it.optString("key") to it.optString("name") } }
                val svcOf = remember(v) { val m = HashMap<String, MutableList<SNode>>(); for (e in edgesJ) if (e.optString("kind") == "serves") by[e.optString("b")]?.let { s -> m.getOrPut(e.optString("a")) { ArrayList() }.add(s) }; m }
                val hostOf = remember(v) { val m = HashMap<String, String>(); for ((h, l) in svcOf) for (s in l) m[s.id] = h; m }
                val drawn = nodes.filter { stackTierOf(it) != null }; val down = nodes.filter { it.status == "down" }
                val S = sel?.let { by[it] }
                fun pick(id: String) { sel = id; ctl.focus(hostOf[id] ?: id) }
                fun find(text: String) { val t = text.trim().lowercase(); if (t.isEmpty()) return
                    val hit = nodes.firstOrNull { it.label.lowercase() == t } ?: nodes.firstOrNull { it.label.lowercase().contains(t) || it.ip.contains(t) || it.vmid == t }
                    if (hit != null) pick(hit.id) }
                val screenH = LocalConfiguration.current.screenHeightDp
                LazyColumn(contentPadding = PaddingValues(start = 14.dp, end = 14.dp, top = 4.dp, bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    item { Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { GButton("Flat map") { nav.open("/infrastructure") }; GButton("Estate 3D") { nav.open("/estate3d") } } }
                    item {
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            LINKS.forEach { (k, name) -> LinkChip(k, name, k in modes) { modes = if (k in modes) modes - k else modes + k; prefs.edit().putString("links", modes.joinToString(",")).apply() } }
                        }
                    }
                    item {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            GField("", q, { q = it }, "Find a system, IP or VM ID", modifier = Modifier.weight(1f)); Spacer(Modifier.width(8.dp)); GButton("Find") { find(q) }
                        }
                    }
                    item {
                        Row(Modifier.clip(RoundedCornerShape(10.dp)).border(1.dp, p.line, RoundedCornerShape(10.dp)).background(p.card.copy(alpha = 1f))) {
                            listOf("iso" to "3D", "top" to "Top", "front" to "Front").forEachIndexed { i, (k, l) ->
                                if (i > 0) Box(Modifier.width(1.dp).heightIn(min = 48.dp).background(p.line))
                                Box(Modifier.heightIn(min = 48.dp).clickable { ctl.view(k) }.padding(horizontal = 16.dp, vertical = 10.dp), Alignment.Center) { Text(l, style = G.text(13, color = p.text)) }
                            }
                        }
                    }
                    item {
                        val h = if (fs) (screenH - 150).dp else (screenH * .54f).coerceIn(380f, 540f).dp
                        Stage(nodesJ, edgesJ, groupsJ, v, modes, sel, { id -> sel = if (id != null && id == sel) null else id }, ctl, fs, { fs = !fs }, down.size, Modifier.fillMaxWidth().height(h))
                    }
                    item { Legend() }
                    item {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Kpi("${drawn.size}", "Systems", p.text, Modifier.weight(1f))
                            Kpi("${nodes.count { it.kind == "svc" }}", "Services", p.ok, Modifier.weight(1f))
                            Kpi("${down.size}", "Not responding", if (down.isNotEmpty()) p.crit else p.text, Modifier.weight(1f))
                        }
                    }
                    if (S != null) item { Details(S, by, svcOf, hostOf, groupName, { sel = null }, ::pick, nav) }
                    else {
                        if (down.isNotEmpty()) item {
                            GCard { Text("Needs attention", style = G.text(14, FontWeight.SemiBold, p.text)); Spacer(Modifier.height(6.dp))
                                down.take(8).forEach { n -> SysRow(n.label, KIND[n.kind] ?: n.kind, true) { pick(n.id) } } }
                        }
                        item {
                            GCard { Text("Tiers", style = G.text(14, FontWeight.SemiBold, p.text)); Spacer(Modifier.height(4.dp))
                                STACK_TIERS.forEachIndexed { i, (k, name, sub) -> val list = drawn.filter { stackTierOf(it) == k }; val dn = list.count { it.status == "down" }
                                    if (i > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(p.line))
                                    Row(Modifier.fillMaxWidth().clickable { ctl.focusTier(i) }.padding(vertical = 8.dp, horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                                        Text("L${i + 1}", style = G.text(10, FontWeight.SemiBold, p.muted).copy(fontFamily = MONO), modifier = Modifier.width(28.dp))
                                        Column(Modifier.weight(1f)) { Text(name, style = G.text(13, FontWeight.SemiBold, p.text)); Text(sub, style = G.text(11, color = p.muted)) }
                                        Text("${list.size}${if (dn > 0) " · $dn down" else ""}", style = G.num(12, FontWeight.Normal, if (dn > 0) p.crit else p.text))
                                    }
                                } }
                        }
                        item { Text("Tap a system to see its details and links. Turn on Sign-in (AD) or Public sites above to see who connects to what.", style = G.text(12, color = p.muted), modifier = Modifier.padding(horizontal = 4.dp)) }
                    }
                    item { AllSystems(drawn, ::pick) }
                }
            }
        }
    }
}

/** Camera commands from the page to the stage (the stage owns the camera). */
private class StageCtl { var onFocus: (String) -> Unit = {}; var onTier: (Int) -> Unit = {}; var onView: (String) -> Unit = {}
    fun focus(id: String) = onFocus(id); fun focusTier(i: Int) = onTier(i); fun view(v: String) = onView(v) }

private class Lbl(val text: String, val x: Float, val y: Float, val z: Float, val cx: Float, val cy: Float, val prio: Int, val zone: Boolean, val bad: Boolean = false, val on: Boolean = false, val color: Color = Color.Unspecified)

@Composable
private fun Stage(nodesJ: List<JSONObject>, edgesJ: List<JSONObject>, groupsJ: List<JSONObject>, data: JSONObject, modes: Set<String>, sel: String?, onPick: (String?) -> Unit,
                  ctl: StageCtl, fs: Boolean, toggleFs: () -> Unit, downN: Int, modifier: Modifier) {
    val p = G.p; val dens = LocalDensity.current.density; val scope = rememberCoroutineScope()
    val theme = StackTheme(p.card.copy(alpha = 1f).toArgb(), p.text.toArgb(), p.muted.toArgb(), p.accent.toArgb(), p.ok.toArgb(), p.warn.toArgb(), p.crit.toArgb(), p.dark)
    val built = remember(data, p.dark, p.accent, p.card, p.text) { buildStack3D(nodesJ, edgesJ, groupsJ, theme) }
    var spreadTarget by remember { mutableFloatStateOf(.45f) }
    val spreadAnim = remember { Animatable(if (p.motion) 0f else .45f) }
    LaunchedEffect(Unit) { if (p.motion) spreadAnim.animateTo(.45f, tween(1100, easing = CubicBezierEasing(.33f, 1f, .68f, 1f))) }
    val gap = stackGap(spreadAnim.value)
    val links = remember(built, modes, sel, gap) { buildStackLinks(built, nodesJ, edgesJ, modes, sel, gap, theme) }
    val cam = remember { StackCam() }
    var camV by remember { mutableIntStateOf(0) }; var fitted by remember { mutableStateOf(false) }
    var size by remember { mutableStateOf(IntSize.Zero) }
    val colDp = 112f
    fun doFit() { if (size.width == 0) return; cam.w = size.width; cam.h = size.height
        cam.fit(built, stackGap(spreadTarget), colDp * dens, 10 * dens, 40 * dens, 8 * dens); camV++ }
    fun view(v: String) {
        val g = stackGap(spreadTarget); cam.tx = 0f; cam.ty = (stackTierY(0, g) + 15 - SLAB_T) / 2; cam.tz = 0f
        when (v) { "top" -> cam.setDir(0f, 1f, .0001f); "front" -> cam.setDir(0f, .12f, 1f); else -> cam.setDir(1f, .82f, 1.15f) }
        doFit()
    }
    LaunchedEffect(size, built) { if (size.width > 0) { if (!fitted) { view("iso"); fitted = true } else doFit() } }
    ctl.onView = { view(it) }
    ctl.onFocus = { id -> built.byId[id]?.let { pl -> cam.tx = pl.x; cam.ty = stackTierY(pl.tier, gap) + pl.h / 2; cam.tz = pl.z; cam.zoom = max(cam.zoom, 2.2f); cam.update(); camV++ } }
    ctl.onTier = { i -> cam.tx = 0f; cam.ty = stackTierY(i, gap); cam.tz = 0f; cam.zoom = 1.6f; cam.update(); camV++ }
    val surface = remember { arrayOfNulls<StackSurface>(1) }
    val tierY = FloatArray(4) { stackTierY(it, gap) }
    val dotCol = p.text.copy(alpha = .13f).toArgb(); val bg = p.card.copy(alpha = 1f).toArgb(); val accent = p.accent.toArgb()
    val pulses = "traffic" in modes && p.motion && links.path.isNotEmpty()
    val v = camV
    SideEffect {
        if (v >= 0) { cam.update(); surface[0]?.show(StackFrame(built, links, cam.vp.copyOf(), tierY, stackRing(built, sel, gap, 1.6f, accent), bg, dotCol, dens, accent, pulses)) }
    }
    val shape = RoundedCornerShape(12.dp)
    Box(modifier.clip(shape).border(1.dp, p.line, shape).onSizeChanged { size = it }) {
        AndroidView(factory = { c -> StackSurface(c).also { surface[0] = it } }, modifier = Modifier.fillMaxSize(), update = { s ->
            s.show(StackFrame(built, links, cam.vp.copyOf(), tierY, stackRing(built, sel, gap, 1.6f, accent), bg, dotCol, dens, accent, pulses)) })
        DisposableEffect(Unit) { onDispose { surface[0]?.onPause(); surface[0] = null } }
        // touch: one finger turns, two fingers pan + pinch, tap picks, double-tap resets
        Box(Modifier.fillMaxSize()
            .pointerInput(built, gap) { detectTapGestures(onDoubleTap = { view("iso"); onPick(null) }, onTap = { o -> onPick(stackPick(built, cam, gap, o.x, o.y, 24 * dens)) }) }
            .pointerInput(Unit) {
                awaitEachGesture {
                    awaitFirstDown(requireUnconsumed = false); var moved = false
                    while (true) {
                        val ev = awaitPointerEvent(); val ps = ev.changes.filter { it.pressed }; if (ps.isEmpty()) break
                        if (ps.size == 1) {
                            val dlt = ps[0].positionChange(); if (!moved && abs(dlt.x) + abs(dlt.y) < 2f) continue
                            moved = true; val hh = cam.h.coerceAtLeast(1)
                            cam.theta -= (2 * PI.toFloat() * dlt.x / hh); cam.phi = (cam.phi - 2 * PI.toFloat() * dlt.y / hh).coerceIn(.001f, PI.toFloat() * .49f)
                            ps[0].consume(); cam.update(); camV++
                        } else {
                            val a = ps[0]; val b = ps[1]; val pa = a.previousPosition; val pb = b.previousPosition
                            val d0 = (pa - pb).getDistance().coerceAtLeast(1f); val d1 = (a.position - b.position).getDistance().coerceAtLeast(1f)
                            val dc = (a.position + b.position) / 2f - (pa + pb) / 2f
                            cam.zoom = (cam.zoom * d1 / d0).coerceIn(.5f, 8f)
                            val wpp = (cam.right - cam.left) / cam.zoom / cam.w.coerceAtLeast(1)
                            val rx = cam.view[0]; val ry = cam.view[4]; val rz = cam.view[8]; val ux = cam.view[1]; val uy = cam.view[5]; val uz = cam.view[9]
                            cam.tx += (-rx * dc.x + ux * dc.y) * wpp; cam.ty += (-ry * dc.x + uy * dc.y) * wpp; cam.tz += (-rz * dc.x + uz * dc.y) * wpp
                            moved = true; ev.changes.forEach { it.consume() }; cam.update(); camV++
                        }
                    }
                }
            })
        Labels(built, cam, v, gap, sel, colDp * dens)
        Row(Modifier.align(Alignment.TopEnd).padding(12.dp).clip(RoundedCornerShape(8.dp)).background(p.card.copy(alpha = 1f)).border(1.dp, p.line, RoundedCornerShape(8.dp)).padding(horizontal = 12.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically) {
            val c = if (downN > 0) p.crit else p.ok
            Box(Modifier.size(8.dp).clip(RoundedCornerShape(50)).background(c)); Spacer(Modifier.width(8.dp))
            Text(if (downN > 0) "$downN not responding" else "All systems working", style = G.text(12, FontWeight.SemiBold, c))
        }
        Row(Modifier.align(Alignment.BottomEnd).padding(12.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            CtlBtn(Icons.Outlined.Add, "Zoom in") { cam.zoom = min(8f, cam.zoom * 1.25f); cam.update(); camV++ }
            CtlBtn(Icons.Outlined.Remove, "Zoom out") { cam.zoom = max(.5f, cam.zoom * .8f); cam.update(); camV++ }
            CtlBtn(Icons.Outlined.Refresh, "Reset view") { view("iso"); onPick(null) }
            CtlBtn(if (fs) Icons.Outlined.FullscreenExit else Icons.Outlined.Fullscreen, "Full screen") { toggleFs() }
        }
        Box(Modifier.align(Alignment.BottomStart).padding(12.dp).height(40.dp).clip(RoundedCornerShape(8.dp)).background(p.card.copy(alpha = 1f)).border(1.dp, p.line, RoundedCornerShape(8.dp)).padding(horizontal = 10.dp),
            Alignment.Center) {
            Slider(spreadAnim.value, { nv -> spreadTarget = nv; scope.launch { spreadAnim.snapTo(nv) } }, Modifier.width(110.dp),
                colors = SliderDefaults.colors(thumbColor = p.accent, activeTrackColor = p.accent, inactiveTrackColor = p.line))
        }
    }
}

/** Node labels (key systems, anything down, the selection), zone labels and the tier column with leaders — positioned from the camera. */
@Composable
private fun Labels(b: StackBuilt, cam: StackCam, camV: Int, gap: Float, sel: String?, colPx: Float) {
    val p = G.p; val dens = LocalDensity.current.density
    val lbls = ArrayList<Lbl>()
    for (z in b.zones) lbls.add(Lbl("${z.label} · ${z.count}".uppercase(), z.x - z.w / 2 + 2, stackTierY(z.tier, gap) + .4f, z.z - z.d / 2 + 2.6f, 0f, .5f, 5, true, color = Color(z.color)))
    for (pl in b.placed) {
        val down = pl.n.status == "down"; val key = pl.n.kind == "host" || KEY.containsMatchIn(pl.n.label)
        if (down || key || pl.n.id == sel) lbls.add(Lbl(pl.n.label, pl.x, stackTierY(pl.tier, gap) + pl.h + 2.2f, pl.z, .5f, 1f,
            if (pl.n.id == sel) 0 else if (down) 1 else if (pl.n.kind == "host") 3 else 4, false, bad = down, on = pl.n.id == sel))
    }
    lbls.sortBy { it.prio }
    val tierCounts = STACK_TIERS.indices.map { ti -> val list = b.placed.filter { it.tier == ti }; list.size to list.count { it.n.status == "down" } }
    val leaders = remember { LeaderHolder() }
    Layout(content = {
        lbls.forEach { l ->
            if (l.zone) Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(8.dp, 3.dp).clip(RoundedCornerShape(1.dp)).background(l.color)); Spacer(Modifier.width(6.dp))
                Text(l.text, style = G.text(9, FontWeight.SemiBold, p.muted).copy(fontFamily = MONO, letterSpacing = .9.sp), maxLines = 1)
            } else Text(l.text, style = G.text(11, FontWeight.SemiBold, if (l.bad) p.crit else p.text), maxLines = 1, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.widthIn(max = 200.dp).clip(RoundedCornerShape(4.dp)).background(p.card.copy(alpha = 1f))
                    .border(if (l.on) 2.dp else 1.dp, if (l.on) p.accent else if (l.bad) p.crit else p.line, RoundedCornerShape(4.dp)).padding(horizontal = 7.dp, vertical = 3.dp))
        }
        STACK_TIERS.forEachIndexed { i, (_, name, _) -> val (cnt, dn) = tierCounts[i]
            Column(Modifier.width((colPx / dens - 10).dp)) {
                Text("L${i + 1}", style = G.text(9, FontWeight.SemiBold, p.muted).copy(fontFamily = MONO, letterSpacing = 1.sp))
                Text(name, style = G.text(11, FontWeight.SemiBold, p.text).copy(lineHeight = 13.sp))
                Text("$cnt system${if (cnt == 1) "" else "s"}${if (dn > 0) " · $dn down" else ""}", style = G.text(9, FontWeight.Medium, if (dn > 0) p.crit else p.muted).copy(fontFamily = MONO))
            }
        }
    }, modifier = Modifier.fillMaxSize().drawBehind {
        if (camV < 0) return@drawBehind
        val path = Path(); val c = p.text
        for (r in leaders.rows) {
            path.moveTo(r[0] + 4, r[1])
            if (abs(r[2] - r[1]) < 1) path.lineTo(r[3] - 4, r[1]) else { path.lineTo(r[3] - 16, r[1]); path.lineTo(r[3] - 16, r[2]); path.lineTo(r[3] - 4, r[2]) }
        }
        drawPath(path, c.copy(alpha = .42f), style = Stroke(.8f * density))
        for (r in leaders.rows) drawCircle(c.copy(alpha = .6f), 2f * density, Offset(r[0] + 2, r[1]))
    }) { ms, cons ->
        val w = cons.maxWidth; val h = cons.maxHeight
        val pl = ms.map { it.measure(Constraints(0, w, 0, h)) }
        val out = FloatArray(2); val taken = ArrayList<FloatArray>(); val colX = w - colPx
        taken.add(floatArrayOf(w - (4 * 46 + 16) * dens, h - 60 * dens, w.toFloat(), h.toFloat())); taken.add(floatArrayOf(0f, h - 60 * dens, 190 * dens, h.toFloat()))
        taken.add(floatArrayOf(w - 230 * dens, 0f, w.toFloat(), 52 * dens))
        val pos = arrayOfNulls<IntArray>(pl.size)
        if (cam.w == w && cam.h == h && camV >= 0) {
            lbls.forEachIndexed { i, l ->
                cam.project(l.x, l.y, l.z, out); val pw = pl[i].width; val ph = pl[i].height
                val x0 = out[0] - pw * l.cx; val y0 = out[1] - ph * l.cy; val r = floatArrayOf(x0 - 2, y0 - 2, x0 + pw + 2, y0 + ph + 2)
                val hit = r[2] > colX - 4 || r[0] < 0 || r[1] < 0 || r[3] > h || taken.any { t -> r[0] < t[2] && r[2] > t[0] && r[1] < t[3] && r[3] > t[1] }
                if (!hit || l.prio == 0) { taken.add(r); pos[i] = intArrayOf(x0.roundToInt(), y0.roundToInt()) }
            }
            val rowsL = ArrayList<FloatArray>()
            STACK_TIERS.indices.forEach { ti ->
                val y = stackTierY(ti, gap) - SLAB_T / 2; val W = b.W[ti]; val D = b.D[ti]; var ax = -Float.MAX_VALUE; var ay = 0f
                for (X in floatArrayOf(-W / 2, W / 2)) for (Z in floatArrayOf(-D / 2, D / 2)) { cam.project(X, y, Z, out); if (out[0] > ax) { ax = out[0]; ay = out[1] } }
                rowsL.add(floatArrayOf(ti.toFloat(), ax, ay, ay))
            }
            rowsL.sortBy { it[2] }
            val hh = { k: Int -> max(26 * dens, pl[lbls.size + k].height.toFloat()) }
            val need = { a: Int, c: Int -> hh(a) / 2 + hh(c) / 2 + 8 }
            for (i in 1 until rowsL.size) rowsL[i][3] = max(rowsL[i][3], rowsL[i - 1][3] + need(rowsL[i - 1][0].toInt(), rowsL[i][0].toInt()))
            val last = rowsL.last(); val over = last[3] + hh(last[0].toInt()) / 2 - (h - 8); if (over > 0) rowsL.forEach { it[3] -= over }
            for (i in rowsL.size - 2 downTo 0) rowsL[i][3] = min(rowsL[i][3], rowsL[i + 1][3] - need(rowsL[i][0].toInt(), rowsL[i + 1][0].toInt()))
            val colLeft = colX + 6
            leaders.rows = rowsL.filter { it[1] < colLeft - 14 }.map { floatArrayOf(it[1], it[2], it[3], colLeft) }
            rowsL.forEach { r -> val k = r[0].toInt(); pos[lbls.size + k] = intArrayOf(colLeft.roundToInt(), (r[3] - pl[lbls.size + k].height / 2f).roundToInt()) }
        } else leaders.rows = emptyList()
        layout(w, h) { pl.forEachIndexed { i, x -> pos[i]?.let { q -> x.place(q[0], q[1]) } } }
    }
}
private class LeaderHolder { var rows: List<FloatArray> = emptyList() }

@Composable
private fun CtlBtn(icon: ImageVector, desc: String, onClick: () -> Unit) {
    val p = G.p
    Box(Modifier.size(48.dp).clip(RoundedCornerShape(8.dp)).background(p.card.copy(alpha = 1f)).border(1.dp, p.line, RoundedCornerShape(8.dp)).clickable(onClick = onClick), Alignment.Center) {
        Icon(icon, desc, tint = p.text, modifier = Modifier.size(18.dp)) }
}

private fun over(fg: Color, bg: Color): Color { val a = fg.alpha; return Color(fg.red * a + bg.red * (1 - a), fg.green * a + bg.green * (1 - a), fg.blue * a + bg.blue * (1 - a), 1f) }

@Composable
private fun LinkChip(k: String, name: String, on: Boolean, onClick: () -> Unit) {
    val p = G.p; val shape = RoundedCornerShape(10.dp); val card = p.card.copy(alpha = 1f)
    Row(Modifier.heightIn(min = 48.dp).clip(shape).background(if (on) over(p.text.copy(alpha = .06f), card) else card)
        .border(1.dp, if (on) p.text.copy(alpha = .45f) else p.line, shape).clickable(onClick = onClick).padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        val lc = if (k == "traffic") p.accent else p.muted
        Box(Modifier.width(18.dp).height(if (k == "traffic") 3.dp else 2.dp).background(if (on) lc else lc.copy(alpha = .45f))); Spacer(Modifier.width(8.dp))
        Text(name, style = G.text(13, if (on) FontWeight.SemiBold else FontWeight.Normal, if (on) p.text else p.muted))
    }
}

@Composable
private fun LegendDot(c: Color, t: String) {
    Row(verticalAlignment = Alignment.CenterVertically) { Box(Modifier.size(9.dp, 6.dp).clip(RoundedCornerShape(1.dp)).background(c)); Spacer(Modifier.width(7.dp)); Text(t, style = G.text(12, color = G.p.text)) }
}
@Composable
private fun LegendLine(c: Color, th: Int, t: String) {
    Row(verticalAlignment = Alignment.CenterVertically) { Box(Modifier.size(22.dp, th.dp).background(c)); Spacer(Modifier.width(7.dp)); Text(t, style = G.text(12, color = G.p.text)) }
}

@Composable
private fun Legend() {
    val p = G.p
    Column(Modifier.fillMaxWidth().drawBehind { drawLine(p.line, Offset(0f, 0f), Offset(size.width, 0f), 1.dp.toPx()) }.padding(horizontal = 4.dp, vertical = 8.dp)) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(18.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            LegendDot(p.ok, "Working"); LegendDot(p.crit, "Not responding"); LegendDot(p.warn, "Public site without sign-in"); LegendDot(p.muted.copy(alpha = .6f), "No data")
            LegendLine(p.accent, 3, "Traffic path"); LegendLine(p.muted, 1, "Other links")
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(16.dp, 4.dp).clip(RoundedCornerShape(1.dp)).background(Brush.horizontalGradient(listOf(Color(0xFF30D158), Color(0xFF0A84FF), Color(0xFFBF5AF2), Color(0xFFFF9F0A)))))
                Spacer(Modifier.width(7.dp)); Text("Group colour", style = G.text(12, color = p.text)) }
        }
        Spacer(Modifier.height(6.dp))
        Text("Small lights on a server are its monitored services. Disk stacks fill as the pool fills.", style = G.text(12, color = p.muted))
    }
}

@Composable
private fun Kpi(v: String, label: String, c: Color, modifier: Modifier) {
    val p = G.p
    Column(modifier.clip(RoundedCornerShape(10.dp)).border(1.dp, p.line, RoundedCornerShape(10.dp)).background(p.cardOnWall).padding(horizontal = 12.dp, vertical = 10.dp)) {
        Text(v, style = G.num(24, FontWeight.Bold, c)); Text(label, style = G.text(12, color = p.muted), maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun SysRow(title: String, sub: String, bad: Boolean, onClick: () -> Unit) {
    val p = G.p
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).clickable(onClick = onClick).padding(vertical = 7.dp, horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(7.dp).clip(RoundedCornerShape(2.dp)).background(if (bad) p.crit else p.muted)); Spacer(Modifier.width(8.dp))
        Text(title, style = G.text(13, FontWeight.Medium, if (bad) p.crit else p.text), modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(sub, style = G.text(11, color = p.muted), maxLines = 1)
    }
}

@Composable
private fun Details(S: SNode, by: Map<String, SNode>, svcOf: Map<String, List<SNode>>, hostOf: Map<String, String>, groupName: Map<String, String>, close: () -> Unit, pick: (String) -> Unit, nav: NativeNav) {
    val p = G.p; val ctx = LocalContext.current
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(p.radius)).background(p.cardOnWall).border(1.dp, p.accent.copy(alpha = .55f), RoundedCornerShape(p.radius)).padding(16.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(S.label, style = G.text(17, FontWeight.Bold, p.text), modifier = Modifier.weight(1f))
            Box(Modifier.size(32.dp).clip(RoundedCornerShape(6.dp)).clickable(onClick = close), Alignment.Center) { Icon(Icons.Outlined.Close, "Close details", tint = p.text, modifier = Modifier.size(16.dp)) }
        }
        Text(listOfNotNull(KIND[S.kind] ?: S.kind, groupName[S.group], S.vmid.takeIf { it.isNotBlank() }?.let { "${if (S.kind == "vm") "VM" else "CT"} $it" }).joinToString(" · "), style = G.text(12, color = p.muted))
        val sc = when (S.status) { "up" -> p.ok; "down" -> p.crit; else -> p.muted }
        Row(Modifier.padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(8.dp).clip(RoundedCornerShape(2.dp)).background(sc)); Spacer(Modifier.width(8.dp))
            Text(statusText(S.status) + (S.o.optString("maint").takeIf { it.isNotBlank() && it != "null" }?.let { " · maintenance: $it" } ?: ""), style = G.text(13, FontWeight.SemiBold, sc))
        }
        if (S.kind == "svc") hostOf[S.id]?.let { h -> Row(Modifier.padding(top = 8.dp)) { Text("Runs on ", style = G.text(13, color = p.text)); Text(by[h]?.label ?: h, style = G.text(13, color = p.accent), modifier = Modifier.clickable { pick(h) }) } }
        if (S.desc.isNotBlank()) Text(S.desc, style = G.text(13, color = p.text), modifier = Modifier.padding(top = 8.dp))
        if (S.ip.isNotBlank()) Text(S.ip, style = G.text(13, color = p.muted).copy(fontFamily = MONO), modifier = Modifier.padding(top = 8.dp))
        listOf("cpu" to "CPU", "mem" to "Memory", "disk" to "Disk").forEach { (k, l) -> S.metric(k)?.let { m ->
            Row(Modifier.padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(l, style = G.text(12, color = p.text), modifier = Modifier.width(64.dp))
                Box(Modifier.weight(1f).height(6.dp).clip(RoundedCornerShape(2.dp)).background(p.text.copy(alpha = .1f))) {
                    Box(Modifier.fillMaxHeight().fillMaxWidth(m.toFloat().coerceIn(0f, 1f)).background(if (m > .9) p.crit else if (m > .75) p.warn else p.ok)) }
                Text(pc(m), style = G.num(12, FontWeight.Normal, p.muted), modifier = Modifier.width(44.dp).padding(start = 8.dp))
            } } }
        svcOf[S.id]?.takeIf { it.isNotEmpty() }?.let { sv ->
            Text("Services", style = G.text(13, FontWeight.SemiBold, p.text), modifier = Modifier.padding(top = 12.dp, bottom = 4.dp))
            sv.forEach { s -> Row(Modifier.padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                val c = when (s.status) { "up" -> p.ok; "down" -> p.crit; else -> p.muted }
                Box(Modifier.size(7.dp).clip(RoundedCornerShape(2.dp)).background(c)); Spacer(Modifier.width(8.dp)); Text(s.label, style = G.text(13, color = if (s.status == "down") p.crit else p.text)) } }
        }
        S.o.optJSONObject("meta")?.let { m -> val keys = m.keys().asSequence().filter { m.optString(it).isNotBlank() && m.optString(it) != "null" }.take(8).toList()
            if (keys.isNotEmpty()) Column(Modifier.padding(top = 10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) { keys.forEach { k ->
                Row { Text(k, style = G.text(12, color = p.muted), modifier = Modifier.width(110.dp)); Text(m.optString(k), style = G.text(12, color = p.text)) } } } }
        Row(Modifier.padding(top = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            val link = S.o.optString("link").takeIf { it.isNotBlank() && it != "null" && (it.startsWith("/") || it.startsWith("https://") || it.startsWith("http://")) }
            if (link != null) GButton("Open", primary = true) {
                if (link.startsWith("/")) nav.open(link) else runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(link)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } }
            GButton("Flat map") { nav.open("/infrastructure") }
        }
    }
}

@Composable
private fun AllSystems(drawn: List<SNode>, pick: (String) -> Unit) {
    val p = G.p; var open by remember { mutableStateOf(false) }
    GCard {
        Row(Modifier.fillMaxWidth().clickable { open = !open }.heightIn(min = 28.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(if (open) Icons.Outlined.ExpandMore else Icons.AutoMirrored.Outlined.KeyboardArrowRight, null, tint = p.text, modifier = Modifier.size(18.dp)); Spacer(Modifier.width(6.dp))
            Text("Every system, as a list", style = G.text(13, FontWeight.SemiBold, p.text)) }
        if (open) STACK_TIERS.forEach { (k, name, _) ->
            Text(name.uppercase(), style = G.text(10, FontWeight.SemiBold, p.muted).copy(fontFamily = MONO, letterSpacing = 1.2.sp), modifier = Modifier.padding(top = 12.dp, bottom = 4.dp))
            drawn.filter { stackTierOf(it) == k }.sortedWith { a, b -> natCmp(a.label, b.label) }.forEach { n -> SysRow(n.label, n.ip.ifBlank { KIND[n.kind] ?: "" }, n.status == "down") { pick(n.id) } }
        }
    }
}
