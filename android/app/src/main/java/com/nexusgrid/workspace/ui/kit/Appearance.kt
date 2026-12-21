package com.nexusgrid.workspace.ui.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.DashTheme
import com.nexusgrid.workspace.ui.DashPalette
import com.nexusgrid.workspace.ui.NativeNav
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import kotlin.math.pow

/*
 * Batch 65: Appearance, natively (web components/ControlCentre.tsx "Style" + core/themes.ts). The same 13 themes, 10 accents, 6 drawn
 * wallpapers plus the person's own pictures and live videos, dim, glass and effects. A choice shows at once (the native palette is built
 * here), and is saved where the web keeps it — theme, accent, wallpaper and effects in the account (/api/me/prefs → theme), the theme preset,
 * dim and glass on this device (the page's localStorage) — so the web dashboard, other devices and the next start all agree.
 */
internal class ThemePreset(val id: String, val name: String, val sub: String, val dark: Boolean, val bg: String, val card: String, val text: String, val muted: String,
                           val line: String, val accent: String, val accent2: String, val ok: String, val warn: String, val crit: String, val info: String)

internal val THEME_PRESETS = listOf(
    ThemePreset("porcelain", "Daylight Porcelain", "Crisp white & cobalt slate", false, "#f4f6fb", "#ffffff", "#0f172a", "#4e5d73", "rgba(15, 23, 42, 0.085)", "#2563eb", "#4f46e5", "#059669", "#d97706", "#dc2626", "#0284c7"),
    ThemePreset("sandstone", "Warm Sandstone", "Architectural travertine", false, "#f6f2ea", "#fffefb", "#1e1915", "#615548", "rgba(74, 64, 54, 0.11)", "#c2410c", "#d97706", "#15803d", "#b45309", "#dc2626", "#0369a1"),
    ThemePreset("sapphire", "Nordic Sapphire", "Cool fjord ice glass", false, "#ebf2fc", "#ffffff", "#0b1f3a", "#516b8f", "rgba(11, 31, 58, 0.095)", "#1d4ed8", "#0284c7", "#059669", "#d97706", "#e11d48", "#0284c7"),
    ThemePreset("sage", "Sage Botanical", "Quiet mineral eucalyptus", false, "#edf3ef", "#ffffff", "#12261c", "#537061", "rgba(18, 38, 28, 0.095)", "#0f766e", "#059669", "#059669", "#d97706", "#dc2626", "#0284c7"),
    ThemePreset("lavender", "Morning Mist (M3)", "Expressive pastel alabaster", false, "#f4f2fa", "#ffffff", "#1d182d", "#5c5478", "rgba(45, 34, 84, 0.095)", "#6d28d9", "#4f46e5", "#059669", "#d97706", "#e11d48", "#0284c7"),
    ThemePreset("midnight", "Executive Midnight", "Low-glare navy slate", true, "#0b1120", "#141f36", "#f8fafc", "#94a3b8", "rgba(148, 163, 184, 0.14)", "#3b82f6", "#6366f1", "#22c55e", "#f59e0b", "#ef4444", "#38bdf8"),
    ThemePreset("graphite", "Obsidian Graphite", "Neutral carbon studio", true, "#101216", "#1b1f27", "#f3f4f6", "#9ca3af", "rgba(255, 255, 255, 0.095)", "#38bdf8", "#3b82f6", "#22c55e", "#f59e0b", "#ef4444", "#38bdf8"),
    ThemePreset("espresso", "Warm Espresso", "Executive walnut & bronze", true, "#141110", "#211b18", "#f8f4ee", "#b3a497", "rgba(248, 244, 238, 0.105)", "#f59e0b", "#ea580c", "#22c55e", "#fbbf24", "#f87171", "#38bdf8"),
    ThemePreset("frost", "Glacier Slate", "Deep steel blue dark", true, "#09131d", "#112131", "#f0f6fc", "#8ba4be", "rgba(139, 164, 190, 0.15)", "#0ea5e9", "#2563eb", "#22c55e", "#f59e0b", "#ef4444", "#38bdf8"),
    ThemePreset("emerald", "Deep Forest (M3)", "Calm botanical obsidian", true, "#091410", "#12261f", "#eef7f2", "#8bb09e", "rgba(139, 176, 158, 0.14)", "#10b981", "#0d9488", "#34d399", "#fbbf24", "#f87171", "#38bdf8"),
    ThemePreset("cyberpunk", "Neon Cyberpunk", "Neon glassy cybernetic", true, "#060714", "#0e122a", "#f0f9ff", "#7c93c3", "rgba(0, 240, 255, 0.24)", "#00f0ff", "#ff2a85", "#00ffa3", "#ffe600", "#ff2a6d", "#00f0ff"),
    ThemePreset("plasma", "Plasma Glow", "AI console — aurora light bleeding under every tile", true, "#07060d", "#100d1a", "#f3f0ff", "#9d95bd", "rgba(176, 124, 255, 0.16)", "#b07cff", "#ff4fd8", "#3ee8a6", "#fbbf24", "#ff6b8b", "#2ee6ff"),
    ThemePreset("android17", "Android 17", "Material 3 Expressive", true, "#0f0d18", "#1c182c", "#f5f2ff", "#a39bc7", "rgba(192, 132, 252, 0.20)", "#c084fc", "#60a5fa", "#4ade80", "#fbbf24", "#fb7185", "#60a5fa"),
)
internal val ACCENT_PRESETS = listOf(
    Triple("Cobalt Blue", "#2563eb", "#4f46e5"),
    Triple("Clear Sky", "#0ea5e9", "#2563eb"),
    Triple("Mineral Teal", "#0d9488", "#0284c7"),
    Triple("Emerald", "#059669", "#10b981"),
    Triple("Executive Indigo", "#4f46e5", "#7c3aed"),
    Triple("Royal Plum", "#7c3aed", "#a855f7"),
    Triple("Warm Amber", "#d97706", "#ea580c"),
    Triple("Ruby Rose", "#e11d48", "#db2777"),
    Triple("Botanical Sage", "#15803d", "#0d9488"),
    Triple("Steel Slate", "#475569", "#334155"),
)

internal val WALLPAPERS = listOf(
    Triple("off", "Clean Studio", "Solid architectural matte"), Triple("living", "Living Sky", "Follows the time of day"),
    Triple("aurora", "Soft Aurora", "Flowing pastel mesh"), Triple("waves", "Material Waves", "Topographic tonal ribbons"),
    Triple("network", "3D Mesh", "Geometric constellation"), Triple("stars", "Horizon Stars", "Calm evening starfield"))

private fun rgb(c: String): Triple<Int, Int, Int>? {
    val h = c.trim().removePrefix("#")
    if (Regex("^[0-9a-fA-F]{6}$").matches(h)) return Triple(h.substring(0, 2).toInt(16), h.substring(2, 4).toInt(16), h.substring(4, 6).toInt(16))
    return Regex("rgba?\\(\\s*(\\d+)[\\s,]+(\\d+)[\\s,]+(\\d+)").find(c)?.destructured?.let { (r, g, b) -> Triple(r.toInt(), g.toInt(), b.toInt()) }
}
private fun chan(v: Int) = (v / 255.0).let { if (it <= .03928) it / 12.92 else ((it + .055) / 1.055).pow(2.4) }
private fun lum(c: Triple<Int, Int, Int>): Double = .2126 * chan(c.first) + .7152 * chan(c.second) + .0722 * chan(c.third)
private fun contrast(a: Triple<Int, Int, Int>, b: Triple<Int, Int, Int>): Double { val x = lum(a); val y = lum(b); return (maxOf(x, y) + .05) / (minOf(x, y) + .05) }
private fun hex(r: Double, g: Double, b: Double) = "#%02x%02x%02x".format(r.toInt().coerceIn(0, 255), g.toInt().coerceIn(0, 255), b.toInt().coerceIn(0, 255))
/** web accentInk: the accent moved toward black / white until it reads at 4.5:1 on the page */
private fun accentInk(accent: String, bg: String, dark: Boolean): String {
    val a = rgb(accent) ?: return accent; val b = rgb(bg) ?: return accent; val to = if (dark) 255.0 else 0.0
    var k = 0.0
    while (k <= .8) { val c = Triple((a.first + (to - a.first) * k).toInt(), (a.second + (to - a.second) * k).toInt(), (a.third + (to - a.third) * k).toInt())
        if (contrast(c, b) >= 4.5) return hex(c.first.toDouble(), c.second.toDouble(), c.third.toDouble()); k += .08 }
    return if (dark) "#f8fafc" else "#0f172a"
}
private fun onAccent(a1: String, a2: String): String {
    val x = rgb(a1) ?: return "#ffffff"; val y = rgb(a2); val w = Triple(255, 255, 255); val d = Triple(11, 18, 32)
    val cw = minOf(contrast(w, x), y?.let { contrast(w, it) } ?: 99.0); val cd = minOf(contrast(d, x), y?.let { contrast(d, it) } ?: 99.0)
    return if (cw >= 3 || cw >= cd) "#ffffff" else "#0b1220"
}

/** The palette message the web page would send for these choices (same fields as lib/launcher.ts sendTheme). */
internal fun paletteFor(t: ThemePreset, accent: String?, accent2: String?, wall: String, dim: Float, glass: Float, effects: String, old: DashPalette): JSONObject {
    val a1 = accent ?: t.accent; val a2 = accent2 ?: t.accent2
    return JSONObject().put("mode", if (t.dark) "dark" else "light").put("bg", t.bg).put("card", t.card).put("text", t.text).put("muted", t.muted).put("line", t.line)
        .put("accent", a1).put("accent2", a2).put("markA", t.accent).put("markB", t.accent2).put("ok", t.ok).put("warn", t.warn).put("crit", t.crit).put("info", t.info)
        .put("ink", accentInk(a1, t.bg, t.dark)).put("onAccent", onAccent(a1, a2)).put("wall", if (wall == old.wallKind) old.wall else "").put("wallKind", wall)
        .put("dim", dim.toDouble()).put("glass", glass.toDouble()).put("effects", effects).put("density", old.density).put("perf", old.perf).put("ui", "next")
}

/** Remembers the theme preset this phone uses (the web keeps it in the page's localStorage; the app keeps its own copy too). */
internal object Look {
    private const val K = "look"
    fun preset(ctx: android.content.Context) = ctx.getSharedPreferences(K, 0).getString("preset", null)
    fun setPreset(ctx: android.content.Context, id: String) = ctx.getSharedPreferences(K, 0).edit().putString("preset", id).apply()
}

@OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)
@Composable
fun AppearanceSheet(nav: NativeNav, onClose: () -> Unit) {
    val p = G.p; val ctx = androidx.compose.ui.platform.LocalContext.current; val scope = rememberCoroutineScope()
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    // where the choices start: this phone's preset (else the closest match to the current colours), the account's theme
    var preset by remember { mutableStateOf(Look.preset(ctx) ?: THEME_PRESETS.firstOrNull { col(it.bg) == p.bg }?.id ?: if (p.dark) "midnight" else "porcelain") }
    var accent by remember { mutableStateOf<Pair<String, String>?>(null) }
    var wall by remember { mutableStateOf(p.wallKind.ifBlank { "off" }) }
    var dim by remember { mutableFloatStateOf(p.dim) }; var glass by remember { mutableFloatStateOf(p.glass) }; var effects by remember { mutableStateOf(p.effects) }
    val prefs = rememberLoad { Net.getObj("/app/api/me").optJSONObject("prefs") ?: JSONObject() }
    LaunchedEffect(prefs.value) { prefs.value?.optJSONObject("theme")?.let { t -> if (t.optString("accent").isNotBlank()) accent = t.optString("accent") to t.optString("accent2").ifBlank { t.optString("accent") } } }
    val mine = rememberLoad { runCatching { Net.getObj("/app/svc/media/wall/list").optJSONArray("items")?.objs().orEmpty() }.getOrDefault(emptyList()) }
    var dirty by remember { mutableIntStateOf(0) }
    fun show() { val t = THEME_PRESETS.firstOrNull { it.id == preset } ?: THEME_PRESETS[0]
        DashTheme.update(paletteFor(t, accent?.first, accent?.second, wall, dim, glass, effects, p)); Look.setPreset(ctx, preset); dirty++ }
    // save shortly after the last change: account theme on the server, then the page underneath (its localStorage) and a reload so it agrees
    LaunchedEffect(dirty) {
        if (dirty == 0) return@LaunchedEffect
        delay(900)
        runCatching {
            val pr = Net.getObj("/app/api/me").optJSONObject("prefs") ?: JSONObject()
            val th = pr.optJSONObject("theme") ?: JSONObject()
            th.put("wallpaper", wall).put("effects", effects)
            if (accent != null) th.put("accent", accent!!.first).put("accent2", accent!!.second) else { th.remove("accent"); th.remove("accent2") }
            Net.put("/app/api/me/prefs", JSONObject().put("data", pr.put("theme", th)))
        }.onFailure { GToast.show("Couldn't save the look to your account: ${it.message ?: "offline"}") }
        val vis = JSONObject().put("dim", dim.toDouble()).put("glass", glass.toDouble())
        nav.js("(function(){try{var id=${JSONObject.quote(preset)};localStorage.setItem('ga-studio-preset',id);localStorage.setItem('ga-studio-mode',${JSONObject.quote(if (THEME_PRESETS.firstOrNull { it.id == preset }?.dark == true) "dark" else "light")});" +
            "var v=JSON.parse(localStorage.getItem('ga-studio-visual')||'{}');var n=$vis;v.dim=n.dim;v.glass=n.glass;v.presetId=id;localStorage.setItem('ga-studio-visual',JSON.stringify(v));setTimeout(function(){location.reload()},150);return 1}catch(e){return 0}})()")
    }
    ModalBottomSheet(onDismissRequest = onClose, sheetState = sheet, containerColor = p.card, contentColor = p.text, dragHandle = {
        Box(Modifier.padding(vertical = 10.dp).size(36.dp, 4.dp).clip(CircleShape).background(p.line)) }) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = 18.dp, end = 18.dp, bottom = 28.dp)) {
            Text("Appearance", style = G.text(20, FontWeight.Bold, p.text))
            Text("Saved to your account — the web dashboard follows too", style = G.text(13, color = p.muted))
            Spacer(Modifier.height(16.dp))
            Head("Theme")
            listOf(false to "Light", true to "Dark").forEach { (dk, lbl) ->
                Text(lbl, style = G.text(12, FontWeight.Medium, p.muted), modifier = Modifier.padding(top = 4.dp, bottom = 6.dp))
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    THEME_PRESETS.filter { it.dark == dk }.forEach { t -> ThemeSwatch(t, t.id == preset) { preset = t.id; show() } }
                }
            }
            Spacer(Modifier.height(18.dp)); Head("Accent colour")
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                val on0 = accent == null
                Box(Modifier.size(38.dp).clip(CircleShape).border(2.dp, if (on0) p.text else p.line, CircleShape).clickable { accent = null; show() }, Alignment.Center) {
                    Text("Auto", style = G.text(10, FontWeight.SemiBold, p.muted)) }
                ACCENT_PRESETS.forEach { (name, a1, a2) -> val on = accent?.first.equals(a1, true)
                    Box(Modifier.size(38.dp).clip(CircleShape).border(if (on) 3.dp else 0.dp, p.text, CircleShape).padding(if (on) 4.dp else 0.dp).clip(CircleShape)
                        .background(Brush.linearGradient(listOf(col(a1), col(a2)))).clickable { accent = a1 to a2; show() }) }
            }
            Spacer(Modifier.height(18.dp)); Head("Wallpaper")
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                WALLPAPERS.forEach { (id, name, sub) -> WallTile(name, sub, id == wall, preview = { WallPreview(id) }) { wall = id; show() } }
            }
            val pics = mine.value.orEmpty()
            if (pics.isNotEmpty()) {
                Text("Your pictures and videos", style = G.text(12, FontWeight.Medium, p.muted), modifier = Modifier.padding(top = 12.dp, bottom = 6.dp))
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    if (pics.size > 1) WallTile("Slideshow", "All my pictures", wall == "slideshow", preview = { Icon(Icons.Outlined.Slideshow, null, Modifier.size(26.dp), tint = p.muted) }) { wall = "slideshow"; show() }
                    pics.forEach { it -> val f = it.optString("file").ifBlank { it.optString("url").substringAfterLast('/') }; val video = it.optString("kind") == "video"
                        val img = (it.optString("poster").takeIf { s -> s.isNotBlank() }?.let { s -> Net.BASE + "/app/svc" + s }) ?: (Net.BASE + "/app/svc/media/wall/f/" + android.net.Uri.encode(f))
                        WallTile(it.optString("name").ifBlank { f }, if (video) "Live video" else "Picture", wall == "media:$f", preview = {
                            coil3.compose.AsyncImage(img, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
                            if (video) Icon(Icons.Outlined.PlayCircle, null, Modifier.size(22.dp), tint = Color.White) }) { wall = "media:$f"; show() } }
                }
            }
            Spacer(Modifier.height(14.dp))
            if (wall != "off") {
                SliderRow("Backdrop dim", dim, 0f..0.8f) { dim = it; show() }
                SliderRow("Card glass", glass, 0.25f..0.95f) { glass = it; show() }
            }
            Spacer(Modifier.height(10.dp)); Head("Effects")
            GSegmented(listOf("full" to "Full", "balanced" to "Balanced", "light" to "Light (saves battery)"), effects) { effects = it; show() }
        }
    }
}

private fun col(s: String) = runCatching { Color(android.graphics.Color.parseColor(s)) }.getOrDefault(Color.Gray)

@Composable private fun Head(t: String) = Text(t, style = G.text(15, FontWeight.SemiBold, G.p.text), modifier = Modifier.padding(bottom = 8.dp))

@Composable
private fun ThemeSwatch(t: ThemePreset, on: Boolean, onClick: () -> Unit) {
    val p = G.p
    Column(Modifier.width(112.dp).clip(RoundedCornerShape(12.dp)).border(if (on) 2.dp else 1.dp, if (on) p.accent else p.line, RoundedCornerShape(12.dp)).clickable(onClick = onClick)) {
        Box(Modifier.fillMaxWidth().height(64.dp).background(col(t.bg)).padding(8.dp)) {
            Column(Modifier.fillMaxSize().clip(RoundedCornerShape(6.dp)).background(col(t.card)).padding(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Box(Modifier.size(34.dp, 5.dp).clip(CircleShape).background(col(t.text).copy(alpha = .8f)))
                Box(Modifier.size(52.dp, 4.dp).clip(CircleShape).background(col(t.muted).copy(alpha = .6f)))
                Box(Modifier.size(22.dp, 8.dp).clip(RoundedCornerShape(3.dp)).background(col(t.accent)))
            }
            if (on) Icon(Icons.Outlined.CheckCircle, null, Modifier.align(Alignment.TopEnd).size(16.dp), tint = col(t.accent))
        }
        Text(t.name, style = G.text(12, FontWeight.SemiBold, p.text), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = 8.dp, end = 8.dp, top = 6.dp))
        Text(t.sub, style = G.text(10, color = p.muted), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = 8.dp, end = 8.dp, bottom = 7.dp))
    }
}

@Composable
private fun WallTile(name: String, sub: String, on: Boolean, preview: @Composable BoxScope.() -> Unit, onClick: () -> Unit) {
    val p = G.p
    Column(Modifier.width(112.dp).clickable(onClick = onClick)) {
        Box(Modifier.fillMaxWidth().height(74.dp).clip(RoundedCornerShape(10.dp)).background(p.bg).border(if (on) 2.dp else 1.dp, if (on) p.accent else p.line, RoundedCornerShape(10.dp)), Alignment.Center, content = preview)
        Text(name, style = G.text(12, FontWeight.SemiBold, if (on) p.ink else p.text), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 5.dp))
        Text(sub, style = G.text(10, color = p.muted), maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** A still thumbnail of a drawn wallpaper in the current colours. */
@Composable
private fun WallPreview(id: String) {
    val p = G.p
    androidx.compose.foundation.Canvas(Modifier.fillMaxSize()) {
        val w = size.width; val h = size.height
        when (id) {
            "living", "aurora" -> listOf(p.accent, p.accent2, if (id == "living") Color(0xFF38BDF8) else Color(0xFF22D3EE)).forEachIndexed { k, c ->
                val o = androidx.compose.ui.geometry.Offset(w * (.2f + .3f * k), h * (.35f + .2f * (k % 2))); drawCircle(Brush.radialGradient(listOf(c.copy(alpha = .55f), c.copy(alpha = 0f)), o, w * .45f), w * .45f, o) }
            "waves" -> for (r in 0 until 3) { val path = androidx.compose.ui.graphics.Path().apply { moveTo(0f, h); var x = 0f
                while (x <= w) { lineTo(x, h * (.45f + r * .15f) + kotlin.math.sin(x * .06f + r) * h * .07f); x += 4f }; lineTo(w, h); close() }
                drawPath(path, (if (r % 2 == 0) p.accent else p.accent2).copy(alpha = .3f + r * .1f)) }
            "network" -> { val pts = listOf(.15f to .3f, .4f to .2f, .7f to .35f, .85f to .7f, .5f to .65f, .25f to .75f).map { androidx.compose.ui.geometry.Offset(it.first * w, it.second * h) }
                pts.forEachIndexed { i, a -> pts.drop(i + 1).forEach { b -> if ((a - b).getDistance() < w * .45f) drawLine(p.accent.copy(alpha = .5f), a, b, 2f) }; drawCircle(p.accent, 4f, a) } }
            "stars" -> { drawRect(Color(0xFF0B1220)); val r = kotlin.random.Random(3); repeat(26) { drawCircle(Color.White.copy(alpha = .4f + r.nextFloat() * .6f), 1.5f + r.nextFloat() * 2f, androidx.compose.ui.geometry.Offset(r.nextFloat() * w, r.nextFloat() * h)) } }
            else -> drawRect(p.bg)
        }
    }
}

@Composable
private fun SliderRow(label: String, v: Float, range: ClosedFloatingPointRange<Float>, onChange: (Float) -> Unit) {
    val p = G.p
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, style = G.text(13, FontWeight.Medium, p.text), modifier = Modifier.width(112.dp))
        Slider(v, onChange, Modifier.weight(1f), valueRange = range, colors = SliderDefaults.colors(thumbColor = p.accent, activeTrackColor = p.accent, inactiveTrackColor = p.line))
    }
}
