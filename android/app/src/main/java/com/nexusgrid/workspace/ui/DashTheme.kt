package com.nexusgrid.workspace.ui

import android.content.Context
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import org.json.JSONObject

/**
 * The dashboard's current look, sent by the web app, so NEXUS-GRID's native screens match it exactly:
 * theme preset colours + accent, status colours, readable accent text ("ink") and text-on-accent, the wallpaper,
 * panel opacity ("glass"), effects level (full / balanced / light), size (compact … huge) and smoothness (full / lite).
 */
data class DashPalette(
    val dark: Boolean, val bg: Color, val card: Color, val text: Color, val muted: Color, val line: Color, val accent: Color, val accent2: Color,
    val ok: Color = Color(0xFF059669), val warn: Color = Color(0xFFD97706), val crit: Color = Color(0xFFDC2626), val info: Color = Color(0xFF0284C7),
    val ink: Color = accent, val onAccent: Color = Color.White,
    /** the theme's own accent colours (web --st-theme-accent*): the NEXUS-GRID mark follows the theme even when a person picks another accent */
    val markA: Color = accent, val markB: Color = accent2,
    val wall: String = "", val wallKind: String = "off", val dim: Float = 0f, val glass: Float = .78f,
    val effects: String = "full", val density: String = "studio", val perf: String = "full",
    /** The redesigned dashboard is on (web data-ui="next"): flat accent, hairlines, tighter corners, no shadows. */
    val next: Boolean = true,   // classic retired 30 Nov 2026 — always the new design
) {
    /** Card / panel corner radius in the current design. */
    val radius: androidx.compose.ui.unit.Dp get() = if (next) 12.dp else 18.dp
    /** Control corner radius (buttons, search, segments). */
    val rCtl: androidx.compose.ui.unit.Dp get() = if (next) 8.dp else 12.dp
    /** Animations and press springs: off in "Light" effects or "Lite" smoothness (old phones, TVs, kiosks). */
    val motion: Boolean get() = effects != "light" && perf != "lite"
    /** Same size steps as the web page (unify.css --ga-zoom). */
    val scale: Float get() = when (density) { "compact" -> .94f; "comfortable" -> 1.05f; "large" -> 1.12f; "huge" -> 1.25f; else -> 1f }
    val hasWall: Boolean get() = wallKind != "off" && wallKind.isNotBlank()
    /** Card colour over a wallpaper: never below a readable opacity (web: --wall-floor), solid when blur is off. */
    val cardOnWall: Color get() = if (!hasWall) card else card.copy(alpha = if (!motion) .92f else glass.coerceIn(.62f, 1f))
}

object DashTheme {
    // Daylight Porcelain, the dashboard's default
    private val DEFAULT = DashPalette(false, Color(0xFFF4F6FB), Color(0xFFFFFFFF), Color(0xFF0F172A), Color(0xFF64748B), Color(0xFFE2E8F0), Color(0xFF2563EB), Color(0xFF7C3AED),
        ink = Color(0xFF2563EB))
    private val _p = MutableStateFlow(DEFAULT)
    val palette: StateFlow<DashPalette> = _p
    private var prefs: android.content.SharedPreferences? = null

    fun init(ctx: Context) {
        prefs = ctx.getSharedPreferences("dash_theme", 0)
        prefs?.getString("p", null)?.let { runCatching { _p.value = parse(JSONObject(it)) } }
    }

    private fun col(s: String?, d: Color): Color = runCatching {
        val v = s!!.trim()
        when {
            v.startsWith("#") -> Color(android.graphics.Color.parseColor(if (v.length == 4) "#" + v.drop(1).map { "$it$it" }.joinToString("") else v))
            v.startsWith("rgb") -> {                                                  // rgba(r, g, b, a) as the web sometimes reports it
                val n = Regex("[\\d.]+").findAll(v).map { it.value.toFloat() }.toList()
                Color(n[0] / 255f, n[1] / 255f, n[2] / 255f, if (n.size > 3) n[3] else 1f)
            }
            else -> d
        }
    }.getOrDefault(d)

    private fun parse(o: JSONObject): DashPalette {
        val accent = col(o.optString("accent"), DEFAULT.accent)
        val host = com.nexusgrid.workspace.data.Net.BASE
        val wall = o.optString("wall").takeIf { it.startsWith("$host/") } ?: ""          // only the dashboard's own wallpapers, loaded with the sign-in cookies
        return DashPalette(o.optString("mode") == "dark", col(o.optString("bg"), DEFAULT.bg), col(o.optString("card"), DEFAULT.card),
            col(o.optString("text"), DEFAULT.text), col(o.optString("muted"), DEFAULT.muted), col(o.optString("line"), DEFAULT.line), accent, col(o.optString("accent2"), DEFAULT.accent2),
            ok = col(o.optString("ok"), DEFAULT.ok), warn = col(o.optString("warn"), DEFAULT.warn), crit = col(o.optString("crit"), DEFAULT.crit), info = col(o.optString("info"), DEFAULT.info),
            ink = col(o.optString("ink"), accent), onAccent = col(o.optString("onAccent"), Color.White),
            markA = col(o.optString("markA"), accent), markB = col(o.optString("markB"), col(o.optString("accent2"), DEFAULT.accent2)),
            wall = wall, wallKind = o.optString("wallKind", "off"), dim = o.optDouble("dim", 0.0).toFloat().coerceIn(0f, .85f),
            glass = o.optDouble("glass", .78).toFloat().coerceIn(.25f, 1f), effects = o.optString("effects", "full"),
            density = o.optString("density", "studio"), perf = o.optString("perf", "full"), next = true)
    }

    fun update(o: JSONObject) { _p.value = parse(o); prefs?.edit()?.putString("p", o.toString())?.apply() }
}
