package com.nexusgrid.workspace.ui.kit

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.ui.screens.conIcon
import org.json.JSONObject

// Native version of the dashboard's icon tile (frontend/src/icons/AppIcon.tsx + icons.css). What it shows follows the same rules and the person's
// own icon settings (localStorage "ga-icons", read from the web page underneath): 1. their per-app choice, 2. the product's logo (brands.json —
// Simple Icons shape in the tile colour, or the full-colour logo), 3. the icon pack (line, or Fluent 3D from /app/icons/3d via map3d.json).
// brands.json and map3d.json are the web app's own files, copied into the assets at every build.
object IconKit {
    class Brand(val key: String, val rx: Regex, val path: String?, val hex: String?, val color: String?)
    private var brands: List<Brand> = emptyList()
    private var map3d: Map<String, String> = emptyMap()
    private var loaded = false
    private val vectors = HashMap<String, ImageVector>()
    /** the person's icon settings, as the web page keeps them */
    var prefs by mutableStateOf(JSONObject())

    fun load(ctx: Context) {
        if (loaded) return; loaded = true
        runCatching {
            val b = JSONObject(ctx.assets.open("brands.json").bufferedReader().use { it.readText() })
            brands = b.keys().asSequence().mapNotNull { k -> val o = b.optJSONObject(k) ?: return@mapNotNull null
                runCatching { Brand(k, Regex(o.optString("match"), RegexOption.IGNORE_CASE), o.optString("path").ifBlank { null }, o.optString("hex").ifBlank { null }, o.optString("color").ifBlank { null }) }.getOrNull() }.toList()
        }
        runCatching {
            val m = JSONObject(ctx.assets.open("map3d.json").bufferedReader().use { it.readText() })
            map3d = m.keys().asSequence().associateWith { m.optString(it) }
        }
    }
    fun setPrefs(raw: String?) { prefs = runCatching { JSONObject(org.json.JSONArray("[$raw]").optString(0)) }.getOrDefault(JSONObject()) }

    /** the product behind an app, from its name and address (not its description, which mentions other products) */
    fun brandFor(label: String, id: String): Brand? { val hay = "$label $id".lowercase(); return brands.firstOrNull { it.rx.containsMatchIn(hay) } }
    fun brand(key: String) = brands.firstOrNull { it.key == key }
    fun slug3d(line: String) = map3d[line]

    fun vector(b: Brand): ImageVector? = b.path?.let { d -> vectors.getOrPut(b.key) {
        ImageVector.Builder(b.key, 24.dp, 24.dp, 24f, 24f).addPath(addPathNodes(d), fill = SolidColor(Color.Black)).build() } }

    sealed interface R { data class Line(val name: String) : R; data class D3(val slug: String) : R; data class Logo(val b: Brand, val colour: Boolean) : R }

    fun resolve(dark: Boolean, id: String, label: String, line: String): R {
        val p = prefs; val o = p.optJSONObject("overrides")?.optJSONObject(id)
        when (o?.optString("kind")) {
            "line" -> return R.Line(o.optString("name"))
            "3d" -> slug3d(o.optString("name"))?.let { return R.D3(it) }
            "brand" -> brand(o.optString("key"))?.let { return R.Logo(it, o.optBoolean("colour")) }
        }
        val logos = p.optString("logos", "theme")
        if (logos != "off") brandFor(label, id)?.let { b -> return R.Logo(b, logos == "brand" || b.path == null) }
        val pack = p.optString("pack", "line")
        if (pack == "3d" || (pack == "auto" && dark)) slug3d(line)?.let { return R.D3(it) }
        return R.Line(line)
    }
}

/** apps without a colour of their own get one from a fixed palette, stable per app (as the web's hueFor) */
private val PALETTE = listOf(0xFF3B82F6, 0xFF8B5CF6, 0xFF14B8A6, 0xFF22C55E, 0xFFF59E0B, 0xFFF43F5E, 0xFF06B6D4, 0xFF6366F1)
fun hueFor(id: String): Color { var h = 0; for (c in id) h = h * 31 + c.code; return Color(PALETTE[Math.floorMod(h, PALETTE.size)]) }

/** One icon tile, as the web's AppIcon: [id] = stable route/key, [icon] = the web's line-icon name, [hue] = the app's own colour. */
@Composable
fun AppIcon(id: String, label: String, icon: String = "app", hue: Color? = null, size: Int = 44, modifier: Modifier = Modifier) {
    IconKit.load(LocalContext.current)
    val p = G.p
    val r = IconKit.resolve(p.dark, id, label, icon)
    val tintMode = IconKit.prefs.optString("tint", "app")
    val h = when (tintMode) { "accent" -> p.accent; "mono" -> p.muted; else -> hue ?: hueFor(id) }
    val plate = r is IconKit.R.D3 || (r is IconKit.R.Logo && r.colour)
    val fg = if (tintMode == "mono") p.text.copy(alpha = .8f) else if (p.dark) lerp(Color.White, h, .70f) else lerp(p.text, h, .82f)
    val shape = RoundedCornerShape((size * .28f).dp)
    val bg: Brush = when {
        tintMode == "mono" -> SolidColor(lerp(p.card, p.line, .5f))
        plate && p.dark -> Brush.radialGradient(listOf(lerp(p.card, h, .26f), p.card))
        plate -> SolidColor(lerp(p.card, h, .07f))
        p.dark -> SolidColor(lerp(p.card, h, .20f))
        else -> SolidColor(lerp(p.card, h, .13f))
    }
    val ring = if (tintMode == "mono") p.line else h.copy(alpha = if (p.dark) .30f else .20f)
    Box(modifier.size(size.dp).clip(shape).background(bg, shape).border(1.dp, ring, shape), contentAlignment = Alignment.Center) {
        when (r) {
            is IconKit.R.D3 -> coil3.compose.AsyncImage("${Net.BASE}/app/icons/3d/${r.slug}.webp", null,
                Modifier.size((size * .74f).dp).shadow(0.dp), contentScale = ContentScale.Fit)
            is IconKit.R.Logo -> {
                val v = IconKit.vector(r.b)
                if (r.colour && r.b.color != null) coil3.compose.AsyncImage("${Net.BASE}/app${r.b.color}", null, Modifier.size((size * .60f).dp), contentScale = ContentScale.Fit)
                else if (v != null) Icon(v, null, Modifier.size((size * .50f).dp), tint = if (r.colour && r.b.hex != null) Color(android.graphics.Color.parseColor("#" + r.b.hex.removePrefix("#"))) else fg)
                else if (r.b.color != null) coil3.compose.AsyncImage("${Net.BASE}/app${r.b.color}", null, Modifier.size((size * .54f).dp), contentScale = ContentScale.Fit,
                    colorFilter = androidx.compose.ui.graphics.ColorFilter.tint(fg))
                else Icon(conIcon(icon), null, Modifier.size((size * .46f).dp), tint = fg)
            }
            is IconKit.R.Line -> Icon(conIcon(r.name), null, Modifier.size((size * .46f).dp), tint = fg)
        }
    }
}

/** remember-free helper for places that have only a colour string */
fun hexColor(s: String?): Color? = runCatching { Color(android.graphics.Color.parseColor(s ?: "")) }.getOrNull()

