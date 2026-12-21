package com.nexusgrid.workspace.ui.kit

import android.annotation.SuppressLint
import android.content.Context
import android.opengl.GLES30
import android.opengl.GLSurfaceView
import android.opengl.Matrix
import org.json.JSONObject
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import javax.microedition.khronos.egl.EGL10
import javax.microedition.khronos.egl.EGLConfig
import javax.microedition.khronos.egl.EGLDisplay
import javax.microedition.khronos.opengles.GL10
import kotlin.math.*

/*
 * Batch 67: the web's Infrastructure 3D engine (frontend lib/stack3d.ts, three.js r170) ported to OpenGL ES 3.0, part for part:
 * the same procedural models per kind (rack host with drive bays, VM, container with ribs, disk-stack pools that fill, NAS, firewall with a
 * brick top, switches with ports, printer, phone, camera, ISP mast, globe, Cloudflare cloud, tunnel arch, access point, site tiles), the same
 * layout (rows, grids, zones per group, shelves), the same slab spacing (22 + spread × 54), outlines in the text colour at 34 %, status lights
 * and service lights, the orthogonal links (riser → bus → branch → drop) with vias, the accent traffic path with packets, an orthographic
 * camera fitted beside a right-hand tier column, and the same lighting (hemisphere 1.9 + directional 1.5, physically correct, linear colour,
 * sRGB out). Labels, the tier column and the controls are Compose (screens/Infra3DScreen.kt); this file is data → geometry → GPU.
 */

// ── colour: linear floats (three.js keeps colours linear and encodes to sRGB at the end) ──
internal class LC(val r: Float, val g: Float, val b: Float) {
    fun mix(o: LC, t: Float) = LC(r + (o.r - r) * t, g + (o.g - g) * t, b + (o.b - b) * t)
    companion object {
        private fun lin(c: Float) = if (c <= 0.04045f) c / 12.92f else ((c + 0.055f) / 1.055f).toDouble().pow(2.4).toFloat()
        fun of(argb: Int) = LC(lin(((argb shr 16) and 255) / 255f), lin(((argb shr 8) and 255) / 255f), lin((argb and 255) / 255f))
        fun hex(s: String, fb: LC): LC = runCatching { of(android.graphics.Color.parseColor(s.trim())) }.getOrDefault(fb)
    }
}

class StackTheme(val paper: Int, val ink: Int, val muted: Int, val accent: Int, val ok: Int, val warn: Int, val crit: Int, val dark: Boolean)

internal class Pal(t: StackTheme, groups: Map<String, String>) {
    private val paper = LC.of(t.paper); val ink = LC.of(t.ink); val accent = LC.of(t.accent)
    val slab = paper.mix(ink, if (t.dark) .07f else .025f); val zone = paper.mix(ink, if (t.dark) .12f else .06f)
    val body = paper.mix(ink, if (t.dark) .16f else .035f); val detail = paper.mix(ink, if (t.dark) .5f else .62f)
    val accentTint = paper.mix(ink, if (t.dark) .16f else .03f).mix(accent, if (t.dark) .22f else .12f)
    val muted = LC.of(t.muted); val ok = LC.of(t.ok); val warn = LC.of(t.warn); val crit = LC.of(t.crit); val unknown = muted.mix(paper, .2f)
    val group: Map<String, LC> = groups.mapValues { LC.hex(it.value, muted) }
    val dark = t.dark
}

// ── geometry kit: triangles with normals + outline segments ──
internal class FA(cap: Int = 1024) {
    var a = FloatArray(cap); var n = 0
    fun add(v: Float) { if (n == a.size) a = a.copyOf(a.size * 2); a[n++] = v }
    fun add3(x: Float, y: Float, z: Float) { add(x); add(y); add(z) }
    fun arr() = a.copyOf(n)
}

/** One part in local coordinates: per-vertex positions + normals (triangle list) and outline segments. */
internal class Geo(val p: FloatArray, val nrm: FloatArray, val e: FloatArray) {
    fun map(f: (FloatArray, Int) -> Unit, fn: ((FloatArray, Int) -> Unit)? = null): Geo {
        val p2 = p.copyOf(); val n2 = nrm.copyOf(); val e2 = e.copyOf()
        var i = 0; while (i < p2.size) { f(p2, i); i += 3 }
        i = 0; while (i < e2.size) { f(e2, i); i += 3 }
        if (fn != null) { i = 0; while (i < n2.size) { fn(n2, i); i += 3 } }
        return Geo(p2, n2, e2)
    }
    fun tr(dx: Float, dy: Float, dz: Float) = map({ a, i -> a[i] += dx; a[i + 1] += dy; a[i + 2] += dz })
    /** three.js rotateX(π/2): y' = −z, z' = y */
    fun rotX90() = map({ a, i -> val y = a[i + 1]; a[i + 1] = -a[i + 2]; a[i + 2] = y }, { a, i -> val y = a[i + 1]; a[i + 1] = -a[i + 2]; a[i + 2] = y })
    fun scale(sx: Float, sy: Float, sz: Float) = map({ a, i -> a[i] *= sx; a[i + 1] *= sy; a[i + 2] *= sz }, { a, i ->
        val x = a[i] / sx; val y = a[i + 1] / sy; val z = a[i + 2] / sz; val l = sqrt(x * x + y * y + z * z).coerceAtLeast(1e-6f); a[i] = x / l; a[i + 1] = y / l; a[i + 2] = z / l })
}

private fun quad(p: FA, n: FA, a: FloatArray, b: FloatArray, c: FloatArray, d: FloatArray, nx: Float, ny: Float, nz: Float) {
    for (v in arrayOf(a, b, c, a, c, d)) { p.add3(v[0], v[1], v[2]); n.add3(nx, ny, nz) }
}

/** three.js BoxGeometry(w,h,d).translate(x, y + h/2, z): base at y. */
internal fun gbox(w: Float, h: Float, d: Float, x: Float, y: Float, z: Float): Geo {
    val p = FA(108); val n = FA(108); val e = FA(72)
    val x0 = x - w / 2; val x1 = x + w / 2; val y0 = y; val y1 = y + h; val z0 = z - d / 2; val z1 = z + d / 2
    fun v(a: Float, b: Float, c: Float) = floatArrayOf(a, b, c)
    quad(p, n, v(x0, y0, z1), v(x1, y0, z1), v(x1, y1, z1), v(x0, y1, z1), 0f, 0f, 1f)
    quad(p, n, v(x1, y0, z0), v(x0, y0, z0), v(x0, y1, z0), v(x1, y1, z0), 0f, 0f, -1f)
    quad(p, n, v(x1, y0, z1), v(x1, y0, z0), v(x1, y1, z0), v(x1, y1, z1), 1f, 0f, 0f)
    quad(p, n, v(x0, y0, z0), v(x0, y0, z1), v(x0, y1, z1), v(x0, y1, z0), -1f, 0f, 0f)
    quad(p, n, v(x0, y1, z1), v(x1, y1, z1), v(x1, y1, z0), v(x0, y1, z0), 0f, 1f, 0f)
    quad(p, n, v(x0, y0, z0), v(x1, y0, z0), v(x1, y0, z1), v(x0, y0, z1), 0f, -1f, 0f)
    val c = arrayOf(v(x0, y0, z0), v(x1, y0, z0), v(x1, y0, z1), v(x0, y0, z1), v(x0, y1, z0), v(x1, y1, z0), v(x1, y1, z1), v(x0, y1, z1))
    for ((i, j) in listOf(0 to 1, 1 to 2, 2 to 3, 3 to 0, 4 to 5, 5 to 6, 6 to 7, 7 to 4, 0 to 4, 1 to 5, 2 to 6, 3 to 7)) { e.add3(c[i][0], c[i][1], c[i][2]); e.add3(c[j][0], c[j][1], c[j][2]) }
    return Geo(p.arr(), n.arr(), e.arr())
}

/** three.js CylinderGeometry(r, r, h, seg).translate(x, y + h/2, z): smooth sides, flat caps; outlines = rims (+ verticals when facets ≥ 30°). */
internal fun gcyl(r: Float, h: Float, x: Float, y: Float, z: Float, seg: Int = 20): Geo {
    val p = FA(seg * 36); val n = FA(seg * 36); val e = FA(seg * 18)
    for (i in 0 until seg) {
        val a0 = (i.toFloat() / seg) * 2 * PI.toFloat(); val a1 = ((i + 1).toFloat() / seg) * 2 * PI.toFloat()
        val s0 = sin(a0); val c0 = cos(a0); val s1 = sin(a1); val c1 = cos(a1)
        val b0 = floatArrayOf(x + r * s0, y, z + r * c0); val b1 = floatArrayOf(x + r * s1, y, z + r * c1)
        val t0 = floatArrayOf(x + r * s0, y + h, z + r * c0); val t1 = floatArrayOf(x + r * s1, y + h, z + r * c1)
        for ((v, nn) in listOf(b0 to floatArrayOf(s0, 0f, c0), b1 to floatArrayOf(s1, 0f, c1), t1 to floatArrayOf(s1, 0f, c1), b0 to floatArrayOf(s0, 0f, c0), t1 to floatArrayOf(s1, 0f, c1), t0 to floatArrayOf(s0, 0f, c0))) {
            p.add3(v[0], v[1], v[2]); n.add3(nn[0], nn[1], nn[2]) }
        p.add3(x, y + h, z); p.add3(t0[0], t0[1], t0[2]); p.add3(t1[0], t1[1], t1[2]); repeat(3) { n.add3(0f, 1f, 0f) }
        p.add3(x, y, z); p.add3(b1[0], b1[1], b1[2]); p.add3(b0[0], b0[1], b0[2]); repeat(3) { n.add3(0f, -1f, 0f) }
        e.add3(b0[0], b0[1], b0[2]); e.add3(b1[0], b1[1], b1[2]); e.add3(t0[0], t0[1], t0[2]); e.add3(t1[0], t1[1], t1[2])
        if (seg <= 12) { e.add3(b0[0], b0[1], b0[2]); e.add3(t0[0], t0[1], t0[2]) }
    }
    return Geo(p.arr(), n.arr(), e.arr())
}

/** three.js SphereGeometry(r, ws, hs): smooth, centred at origin. */
internal fun gsphere(r: Float, ws: Int = 18, hs: Int = 12): Geo {
    val p = FA(); val n = FA()
    fun pt(i: Int, j: Int): FloatArray { val u = i.toFloat() / ws * 2 * PI.toFloat(); val v = j.toFloat() / hs * PI.toFloat()
        val nx = -cos(u) * sin(v); val ny = cos(v); val nz = sin(u) * sin(v); return floatArrayOf(nx, ny, nz) }
    for (j in 0 until hs) for (i in 0 until ws) {
        val a = pt(i, j); val b = pt(i + 1, j); val c = pt(i + 1, j + 1); val d = pt(i, j + 1)
        for (v in arrayOf(a, d, c, a, c, b)) { p.add3(v[0] * r, v[1] * r, v[2] * r); n.add3(v[0], v[1], v[2]) }
    }
    return Geo(p.arr(), n.arr(), FloatArray(0))
}

/** three.js IcosahedronGeometry(r, 1): flat faces. */
internal fun gico(r: Float): Geo {
    val t = ((1 + sqrt(5.0)) / 2).toFloat()
    val v = arrayOf(floatArrayOf(-1f, t, 0f), floatArrayOf(1f, t, 0f), floatArrayOf(-1f, -t, 0f), floatArrayOf(1f, -t, 0f), floatArrayOf(0f, -1f, t), floatArrayOf(0f, 1f, t),
        floatArrayOf(0f, -1f, -t), floatArrayOf(0f, 1f, -t), floatArrayOf(t, 0f, -1f), floatArrayOf(t, 0f, 1f), floatArrayOf(-t, 0f, -1f), floatArrayOf(-t, 0f, 1f))
    val f = intArrayOf(0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8, 3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1)
    fun nz(a: FloatArray): FloatArray { val l = sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]); return floatArrayOf(a[0] / l * r, a[1] / l * r, a[2] / l * r) }
    fun mid(a: FloatArray, b: FloatArray) = nz(floatArrayOf((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2))
    val p = FA(); val n = FA()
    fun tri(a: FloatArray, b: FloatArray, c: FloatArray) {
        val ux = b[0] - a[0]; val uy = b[1] - a[1]; val uz = b[2] - a[2]; val vx = c[0] - a[0]; val vy = c[1] - a[1]; val vz = c[2] - a[2]
        var nx = uy * vz - uz * vy; var ny = uz * vx - ux * vz; var nzz = ux * vy - uy * vx; val l = sqrt(nx * nx + ny * ny + nzz * nzz); nx /= l; ny /= l; nzz /= l
        for (q in arrayOf(a, b, c)) { p.add3(q[0], q[1], q[2]); n.add3(nx, ny, nzz) }
    }
    var i = 0
    while (i < f.size) {
        val a = nz(v[f[i]]); val b = nz(v[f[i + 1]]); val c = nz(v[f[i + 2]]); val ab = mid(a, b); val bc = mid(b, c); val ca = mid(c, a)
        tri(a, ab, ca); tri(ab, b, bc); tri(ca, bc, c); tri(ab, bc, ca); i += 3
    }
    return Geo(p.arr(), n.arr(), FloatArray(0))
}

/** three.js TorusGeometry(R, r, radial, tubular, arc): smooth. */
internal fun gtorus(R: Float, r: Float, radial: Int, tubular: Int, arc: Float): Geo {
    val p = FA(); val n = FA()
    fun pt(i: Int, j: Int): Pair<FloatArray, FloatArray> { val u = i.toFloat() / tubular * arc; val v = j.toFloat() / radial * 2 * PI.toFloat()
        return floatArrayOf((R + r * cos(v)) * cos(u), (R + r * cos(v)) * sin(u), r * sin(v)) to floatArrayOf(cos(v) * cos(u), cos(v) * sin(u), sin(v)) }
    for (j in 0 until radial) for (i in 0 until tubular) {
        val a = pt(i, j); val b = pt(i + 1, j); val c = pt(i + 1, j + 1); val d = pt(i, j + 1)
        for (q in arrayOf(a, b, d, b, c, d)) { p.add3(q.first[0], q.first[1], q.first[2]); n.add3(q.second[0], q.second[1], q.second[2]) }
    }
    return Geo(p.arr(), n.arr(), FloatArray(0))
}

// ── models (stack3d.ts model()) ──
internal class Part(val g: Geo, val c: LC, val edge: Boolean)
internal class Model(val parts: List<Part>, val w: Float, val d: Float, val h: Float, val led: FloatArray, val leds: List<FloatArray> = emptyList())

class SNode(val o: JSONObject) {
    val id: String = o.optString("id"); val label: String = o.optString("label"); val kind: String = o.optString("kind"); val group: String = o.optString("group")
    val status: String = o.optString("status"); val desc: String = o.optString("desc").takeIf { it != "null" } ?: ""
    val vmid: String = o.optString("vmid").takeIf { it != "null" } ?: ""; val ip: String = o.optString("ip").takeIf { it != "null" } ?: ""
    fun metric(k: String): Double? = o.optJSONObject("metrics")?.let { m -> if (m.has(k) && !m.isNull(k)) m.optDouble(k) else null }
}

val STACK_TIERS = listOf(
    Triple("net", "Internet & Cloudflare", "ISP, public checks, Cloudflare edge, tunnel, Zero Trust, public sites"),
    Triple("lan", "Firewall & LAN", "OPNsense, switching, access points, office devices"),
    Triple("host", "Host & storage", "Proxmox host, storage pools, NAS"),
    Triple("work", "Workloads", "Every VM and container, grouped by purpose"))

fun stackTierOf(n: SNode): String? = when {
    n.kind == "svc" -> null
    n.group == "cloudflare" || n.kind == "internet" -> "net"
    n.kind == "host" || n.kind == "pool" || n.kind == "storage" -> "host"
    n.kind == "ct" || n.kind == "vm" -> "work"
    else -> "lan"
}

private fun v3(x: Float, y: Float, z: Float) = floatArrayOf(x, y, z)

internal fun model(n: SNode, P: Pal, svcCount: Int): Model {
    val B = P.body; val D = P.detail; val gc = P.group[n.group] ?: P.muted; val parts = ArrayList<Part>()
    fun add(g: Geo, c: LC, edge: Boolean = false) { parts.add(Part(g, c, edge)) }
    fun strip(w: Float, d: Float, h: Float) = add(gbox(w - 1.2f, .25f, 1.1f, 0f, h, -d / 2 + 1.1f), gc)
    fun svcLeds(w: Float, d: Float, h: Float) = (0 until min(svcCount, 8)).map { v3(-w / 2 + 1.6f + it * 1.5f, h + .3f, d / 2 - 1.2f) }
    when (n.kind) {
        "host" -> {
            val w = 56f; val d = 28f; val h = 12f
            add(gbox(w, h, d, 0f, 0f, 0f), P.accentTint, true)
            for (r in 0 until 3) for (c in 0 until 10) add(gbox(4.2f, 2f, .5f, -w / 2 + 4.6f + c * 5.2f, 1.6f + r * 3.1f, d / 2 + .2f), D)
            add(gbox(w - 6, .3f, d - 8, 0f, h, 1f), P.accentTint.mix(P.accent, .18f))
            val leds = (0 until min(svcCount, 12)).map { v3(-w / 2 + 4 + it * 2.2f, h + .3f, -d / 2 + 2.4f) }
            return Model(parts, w, d, h, v3(w / 2 - 3, h + .3f, d / 2 - 2.5f), leds)
        }
        "vm" -> { val w = 9f; val d = 8f; val h = 6f
            add(gbox(w, h, d, 0f, 0f, 0f), B, true); add(gbox(w - 2.4f, .3f, d - 3.4f, 0f, h, .4f), D); strip(w, d, h)
            return Model(parts, w, d, h, v3(w / 2 - 1.2f, h + .3f, d / 2 - 1.2f), svcLeds(w, d, h)) }
        "ct" -> { val w = 8f; val d = 8f; val h = 5f
            add(gbox(w, h, d, 0f, 0f, 0f), B, true); for (i in 0 until 3) add(gbox(w - 2, .5f, .55f, 0f, h, -.6f + i * 1.5f), D); strip(w, d, h)
            return Model(parts, w, d, h, v3(w / 2 - 1.2f, h + .3f, d / 2 - 1.2f), svcLeds(w, d, h)) }
        "pool" -> {
            val used = (n.metric("disk") ?: 0.0).coerceIn(0.0, 1.0); val filled = (used * 5).roundToInt()
            val hot = if (used > .9) P.crit else if (used > .75) P.warn else D
            for (i in 0 until 5) add(gcyl(4f, 1.4f, 0f, i * 2f, 0f, 28), if (i < filled) (if (i == filled - 1) hot else D) else B, true)
            add(gcyl(.7f, 10f, 0f, 0f, 0f, 10), P.muted)
            return Model(parts, 9f, 9f, 10f, v3(3.4f, 10.2f, 3.4f)) }
        "storage" -> { val w = 16f; val d = 12f; val h = 10f
            add(gbox(w, h, d, 0f, 0f, 0f), B, true); for (i in 0 until 4) add(gbox(2.6f, h - 3, .5f, -w / 2 + 2.6f + i * 3.6f, 1.5f, d / 2 + .2f), D)
            return Model(parts, w, d, h, v3(w / 2 - 1.5f, h + .3f, d / 2 - 1.5f)) }
        "net" -> {
            val core = Regex("OPNsense|firewall|Core", RegexOption.IGNORE_CASE).containsMatchIn(n.label); val fw = Regex("OPNsense|firewall", RegexOption.IGNORE_CASE).containsMatchIn(n.label)
            val w = if (fw) 28f else if (core) 24f else 16f; val d = if (fw) 14f else if (core) 10f else 8f; val h = if (fw) 6f else 3.2f
            add(gbox(w, h, d, 0f, 0f, 0f), B, true)
            if (fw) for (r in 0 until 2) for (c in 0 until 5 - r) add(gbox(4.2f, .35f, 2.2f, -10.4f + (if (r == 1) 2.6f else 0f) + c * 5.2f, h, -2f + r * 3.4f), D)
            val ports = if (fw) 6 else if (core) 12 else 6
            for (i in 0 until ports) add(gbox(1.2f, 1f, .5f, -w / 2 + 2 + i * ((w - 4) / ports), .9f, d / 2 + .2f), D)
            return Model(parts, w, d, h, v3(w / 2 - 1.4f, h + .3f, d / 2 - 1.4f)) }
        "printer" -> { val w = 10f; val d = 9f; val h = 6f
            add(gbox(w, h, d, 0f, 0f, 0f), B, true); add(gbox(7f, .3f, 3f, 0f, h, -1.8f), D); add(gbox(8f, .6f, 3f, 0f, 2f, d / 2 + 1.5f), B, true)
            return Model(parts, w, d + 3, h, v3(w / 2 - 1.2f, h + .3f, d / 2 - 1.2f)) }
        "phone" -> {
            add(gbox(7f, 1.6f, 8f, 0f, 0f, 0f), B, true); add(gbox(6.4f, 1.4f, 2.2f, 0f, 1.6f, -2.4f), D, true); add(gbox(4f, .2f, 3f, .6f, 1.6f, 1.6f), D)
            return Model(parts, 7f, 8f, 3f, v3(2.6f, 1.9f, 3f)) }
        "cctv" -> {
            add(gbox(4f, 1f, 4f, 0f, 0f, 0f), B, true); add(gcyl(.6f, 4f, 0f, 1f, 0f, 8), D)
            add(gcyl(1.7f, 6f, 0f, -3f, 0f, 16).rotX90().tr(0f, 6f, 1.4f), B, true); add(gcyl(1.1f, .3f, 0f, 5.5f, 4.5f, 12), D)
            return Model(parts, 4f, 8f, 8f, v3(1.4f, 1.3f, 1.4f)) }
        "internet" -> {
            if (Regex("ISP|PPPoE", RegexOption.IGNORE_CASE).containsMatchIn(n.label)) {
                add(gbox(6f, 1f, 6f, 0f, 0f, 0f), B, true); add(gcyl(.6f, 13f, 0f, 1f, 0f, 8), D)
                add(gbox(6f, .5f, .5f, 0f, 11f, 0f), D); add(gbox(4f, .5f, .5f, 0f, 8.5f, 0f), D)
                return Model(parts, 6f, 6f, 14f, v3(0f, 14.4f, 0f))
            }
            add(gico(4f).tr(0f, 4.4f, 0f), B, true); add(gcyl(2.2f, .6f, 0f, 0f, 0f, 16), D)
            return Model(parts, 8f, 8f, 9f, v3(2.6f, 8.4f, 2.6f)) }
        "cloud" -> {
            add(gbox(26f, 1.4f, 14f, 2.4f, 0f, 0f), B, true)
            val cc = B.mix(gc, .22f)
            add(gsphere(5f).scale(1f, .62f, 1f).tr(-3f, 4.4f, 0f), cc); add(gsphere(6.2f).scale(1f, .7f, 1f).tr(3.4f, 5f, -.6f), cc); add(gsphere(4.2f).scale(1f, .6f, 1f).tr(8.6f, 3.8f, .6f), cc)
            return Model(parts, 26f, 14f, 10f, v3(14f, 1.7f, 5.6f)) }
        "access" -> { val w = 12f; val d = 10f; val h = 7f
            add(gbox(w, h, d, 0f, 0f, 0f), B, true); add(gcyl(1.1f, .5f, 0f, -.25f, 0f, 14).rotX90().tr(0f, 4.4f, d / 2 + .2f), D); add(gbox(.9f, 2.2f, .5f, 0f, 2.2f, d / 2 + .2f), D)
            return Model(parts, w, d, h, v3(w / 2 - 1.3f, h + .3f, d / 2 - 1.3f)) }
        "tunnel" -> {
            add(gbox(16f, 1f, 8f, 0f, 0f, 0f), B, true); add(gtorus(5.4f, 1.4f, 10, 24, PI.toFloat()).tr(0f, 1f, 0f), B.mix(gc, .25f), true)
            return Model(parts, 16f, 8f, 8f, v3(6.6f, 1.3f, 2.6f)) }
        "site" -> { add(gbox(6f, 1.2f, 6f, 0f, 0f, 0f), B, true); return Model(parts, 6f, 6f, 1.2f, v3(1.6f, 1.5f, 1.6f)) }
        else -> { add(gbox(7f, 5f, 7f, 0f, 0f, 0f), B, true); return Model(parts, 7f, 7f, 5f, v3(2.4f, 5.3f, 2.4f)) }
    }
}

// ── layout (grid / rows / shelves) ──
internal class It(val n: SNode, val m: Model, var x: Float = 0f, var z: Float = 0f)
internal class Block(val w: Float, var d: Float, val items: List<It>, var zone: Pair<String, String>? = null)

internal fun grid(list: List<It>, cols: Int, pitchX: Float? = null, pitchZ: Float? = null, pad: Float = 0f): Block {
    val cw = pitchX ?: (list.maxOf { it.m.w } + 4); val cd = pitchZ ?: (list.maxOf { it.m.d } + 4)
    val c = max(1, min(cols, list.size)); val r = ceil(list.size / c.toFloat()).toInt()
    val w = c * cw - 4 + pad * 2; val d = r * cd - 4 + pad * 2
    list.forEachIndexed { i, it -> it.x = -w / 2 + pad + (i % c) * cw + (cw - 4) / 2; it.z = -d / 2 + pad + (i / c) * cd + (cd - 4) / 2 }
    return Block(w, d, list)
}
internal class Laid(val out: List<Triple<Block, Float, Float>>, val W: Float, val D: Float)
internal fun rows(blocks: List<List<Block>>, gapX: Float = 8f, gapZ: Float = 10f): Laid {
    val out = ArrayList<Triple<Block, Float, Float>>(); val H = blocks.map { r -> r.maxOfOrNull { it.d } ?: 0f }
    var z = -(H.sum() + gapZ * max(0, H.size - 1)) / 2
    blocks.forEachIndexed { i, r -> val W = r.sumOf { it.w.toDouble() }.toFloat() + gapX * max(0, r.size - 1); var x = -W / 2
        r.forEach { b -> out.add(Triple(b, x + b.w / 2, z + H[i] / 2)); x += b.w + gapX }; z += H[i] + gapZ }
    val W = blocks.maxOfOrNull { r -> r.sumOf { it.w.toDouble() }.toFloat() + gapX * max(0, r.size - 1) } ?: 0f
    return Laid(out, W, H.sum() + gapZ * max(0, H.size - 1))
}
internal fun shelves(bs: List<Block>, maxW: Float, gap: Float = 8f): List<List<Block>> {
    val r = arrayListOf(ArrayList<Block>()); var w = 0f
    for (b in bs) { if (w > 0 && w + gap + b.w > maxW) { r.add(ArrayList()); w = 0f }; r.last().add(b); w += (if (w > 0) gap else 0f) + b.w }
    return r
}

// ── the built scene ──
const val SLAB_T = 3f
private const val PAD = 12f
class Placed(val n: SNode, val x: Float, val z: Float, val w: Float, val d: Float, val h: Float, val tier: Int)
class ZoneLbl(val key: String, val label: String, val count: Int, val x: Float, val z: Float, val w: Float, val d: Float, val tier: Int, val color: Int)
/** GPU arrays per tier (vertex = pos3 nor3 rgba4) + what Compose needs for labels and picking. */
class StackBuilt(
    val lit: List<FloatArray>, val edges: List<FloatArray>, val leds: List<FloatArray>,
    val W: List<Float>, val D: List<Float>, val placed: List<Placed>, val byId: Map<String, Placed>, val zones: List<ZoneLbl>, val svcOf: Map<String, List<SNode>>,
)

internal fun pushV(f: FA, x: Float, y: Float, z: Float, nx: Float, ny: Float, nz: Float, c: LC, a: Float) { f.add3(x, y, z); f.add3(nx, ny, nz); f.add(c.r); f.add(c.g); f.add(c.b); f.add(a) }
private fun pushGeo(lit: FA, edges: FA?, g: Geo, c: LC, ox: Float, oz: Float, edgeC: LC, edgeA: Float) {
    var i = 0; while (i < g.p.size) { pushV(lit, g.p[i] + ox, g.p[i + 1], g.p[i + 2] + oz, g.nrm[i], g.nrm[i + 1], g.nrm[i + 2], c, 1f); i += 3 }
    if (edges != null) { i = 0; while (i < g.e.size) { pushV(edges, g.e[i] + ox, g.e[i + 1], g.e[i + 2] + oz, 0f, 1f, 0f, edgeC, edgeA); i += 3 } }
}

fun buildStack3D(nodesJ: List<JSONObject>, edgesJ: List<JSONObject>, groupsJ: List<JSONObject>, theme: StackTheme): StackBuilt {
    val P = Pal(theme, groupsJ.associate { it.optString("key") to it.optString("color") })
    val nodes = nodesJ.map { SNode(it) }; val byNode = nodes.associateBy { it.id }
    val svcOf = HashMap<String, MutableList<SNode>>()
    for (e in edgesJ) if (e.optString("kind") == "serves") byNode[e.optString("b")]?.let { s -> svcOf.getOrPut(e.optString("a")) { ArrayList() }.add(s) }
    val by = mapOf("net" to ArrayList<SNode>(), "lan" to ArrayList(), "host" to ArrayList(), "work" to ArrayList())
    for (n in nodes) stackTierOf(n)?.let { by[it]!!.add(n) }
    fun M(n: SNode) = It(n, model(n, P, svcOf[n.id]?.size ?: 0))
    fun one(n: SNode): Block { val it = M(n); return Block(it.m.w, it.m.d, listOf(it)) }
    val cmp = Comparator<SNode> { a, b -> natCmp(a.label, b.label) }
    val L = HashMap<String, List<List<Block>>>()
    run { val net = by["net"]!!; val isp = net.filter { Regex("ISP|PPPoE", RegexOption.IGNORE_CASE).containsMatchIn(it.label) }; val checks = net.filter { it.kind == "internet" && it !in isp }
        val cf = listOf("cloud", "tunnel", "access").mapNotNull { k -> net.firstOrNull { it.kind == k } }; val sites = net.filter { it.kind == "site" }.sortedWith(cmp)
        L["net"] = listOf(isp.map(::one) + checks.map(::one) + cf.map(::one) + (if (sites.isNotEmpty()) listOf(grid(sites.map(::M), 8, 8f, 8f)) else emptyList())) }
    run { val lan = by["lan"]!!; val fwR = Regex("OPNsense|firewall", RegexOption.IGNORE_CASE); val fw = lan.filter { fwR.containsMatchIn(it.label) }
        val core = lan.filter { Regex("Core", RegexOption.IGNORE_CASE).containsMatchIn(it.label) && it !in fw }
        val net = lan.filter { it.kind == "net" && it !in fw && it !in core }.sortedWith(cmp)
        val dev = lan.filter { it.kind != "net" }.sortedWith(compareBy<SNode> { it.kind }.then(cmp))
        L["lan"] = listOf(fw.map(::one) + core.map(::one) + (if (net.isNotEmpty()) listOf(grid(net.map(::M), 3)) else emptyList()) + (if (dev.isNotEmpty()) listOf(grid(dev.map(::M), 5)) else emptyList())) }
    run { val h = by["host"]!!; val hostN = h.filter { it.kind == "host" }; val pools = h.filter { it.kind == "pool" }.sortedWith(cmp); val nas = h.filter { it.kind == "storage" }
        L["host"] = listOf((if (pools.isNotEmpty()) listOf(grid(pools.map(::M), 5, 14f, 14f)) else emptyList()) + hostN.map(::one) + nas.map(::one)) }
    run { val work = by["work"]!!
        val groups = groupsJ.filter { g -> work.any { it.group == g.optString("key") } }
        val zones = groups.map { g -> val list = work.filter { it.group == g.optString("key") }.sortedBy { it.vmid.toIntOrNull() ?: 0 }
            val b = grid(list.map(::M), ceil(sqrt(list.size * 1.6)).toInt(), 13f, 13f, 5f); b.d += 6; b.items.forEach { it.z += 3 }; b.zone = g.optString("key") to g.optString("name"); b }
            .sortedByDescending { it.items.size }
        L["work"] = shelves(zones, 190f, 8f) }

    val lit = ArrayList<FloatArray>(); val edg = ArrayList<FloatArray>(); val leds = ArrayList<FloatArray>(); val Ws = ArrayList<Float>(); val Ds = ArrayList<Float>()
    val allPlaced = ArrayList<Placed>(); val byId = HashMap<String, Placed>(); val zoneLbls = ArrayList<ZoneLbl>()
    val edgeA = if (theme.dark) .32f else .34f
    val st = { n: SNode? -> if (n == null) P.unknown else if (n.status == "down") P.crit else if (n.status == "up") (if (n.kind == "site" && n.desc.startsWith("NOT behind Access")) P.warn else P.ok) else P.unknown }
    STACK_TIERS.forEachIndexed { ti, t ->
        val l = rows(L[t.first] ?: emptyList())
        val W = max(l.W + PAD * 2, 96f); val D = max(l.D + PAD * 2, 56f)
        val f = FA(1 shl 16); val e = FA(1 shl 14); val ld = FA(4096)
        pushGeo(f, e, gbox(W, SLAB_T, D, 0f, -SLAB_T, 0f), P.slab, 0f, 0f, P.ink, edgeA)
        for ((b, x, z) in l.out) {
            b.zone?.let { (k, label) ->
                pushGeo(f, e, gbox(b.w, .12f, b.d, x, 0f, z), P.zone.mix(P.group[k] ?: P.muted, if (theme.dark) .1f else .07f), 0f, 0f, P.ink, edgeA)
                zoneLbls.add(ZoneLbl(k, label, b.items.size, x, z, b.w, b.d, ti, runCatching { android.graphics.Color.parseColor(groupsJ.first { it.optString("key") == k }.optString("color")) }.getOrDefault(theme.muted)))
            }
            for (it in b.items) {
                val px = x + it.x; val pz = z + it.z
                for (part in it.m.parts) pushGeo(f, if (part.edge) e else null, part.g, part.c, px, pz, P.ink, edgeA)
                val pl = Placed(it.n, px, pz, it.m.w, it.m.d, it.m.h, ti); allPlaced.add(pl); byId[it.n.id] = pl
                val led = gbox(1f, .6f, 1f, px + it.m.led[0], it.m.led[1], pz + it.m.led[2])
                pushGeo(ld, null, led, st(it.n), 0f, 0f, P.ink, 0f)
                val sv = svcOf[it.n.id].orEmpty()
                it.m.leds.forEachIndexed { i, v -> sv.getOrNull(i)?.let { s -> pushGeo(ld, null, gbox(.7f, .6f, .7f, px + v[0], v[1], pz + v[2]), st(s), 0f, 0f, P.ink, 0f); byId[s.id] = pl } }
                for (s in sv) byId[s.id] = pl
            }
        }
        lit.add(f.arr()); edg.add(e.arr()); leds.add(ld.arr()); Ws.add(W); Ds.add(D)
    }
    return StackBuilt(lit, edg, leds, Ws, Ds, allPlaced, byId, zoneLbls, svcOf)
}

/** localeCompare(..., { numeric: true }) for labels like "VM 9" < "VM 10". */
fun natCmp(a: String, b: String): Int {
    val ra = Regex("\\d+|\\D+").findAll(a.lowercase()).map { it.value }.toList(); val rb = Regex("\\d+|\\D+").findAll(b.lowercase()).map { it.value }.toList()
    for (i in 0 until min(ra.size, rb.size)) {
        val x = ra[i]; val y = rb[i]
        val c = if (x[0].isDigit() && y[0].isDigit()) (x.toBigInteger().compareTo(y.toBigInteger())) else x.compareTo(y)
        if (c != 0) return c
    }
    return ra.size - rb.size
}

fun stackGap(spread: Float) = 22f + spread * 54f
fun stackTierY(ti: Int, gap: Float) = (STACK_TIERS.size - 1 - ti) * gap

// ── links (drawLinks / route) ──
class StackLinks(val lines: FloatArray, val tubes: FloatArray, val path: List<List<FloatArray>>)

fun buildStackLinks(b: StackBuilt, nodes: List<JSONObject>, edgesJ: List<JSONObject>, modes: Set<String>, sel: String?, gap: Float, theme: StackTheme): StackLinks {
    val ink = LC.of(theme.ink); val muted = LC.of(theme.muted); val accent = LC.of(theme.accent)
    fun anchor(id: String, top: Boolean): Pair<Placed, FloatArray>? { val p = b.byId[id] ?: return null; val y = stackTierY(p.tier, gap); return p to floatArrayOf(p.x, y + if (top) p.h else 0f, p.z) }
    fun route(a: String, bb: String, lane: Int): List<FloatArray>? {
        val A = anchor(a, true) ?: return null; val B0 = anchor(bb, false) ?: return null; if (A.first === B0.first) return null
        val ia = A.first.tier; val ib = B0.first.tier; val ay = stackTierY(ia, gap); val by = stackTierY(ib, gap)
        if (ia == ib) { val y = ay + max(A.first.h, B0.first.h) + 3 + lane * .8f
            val s = floatArrayOf(A.second[0], A.first.h + ay, A.second[2]); val e = floatArrayOf(B0.second[0], by + B0.first.h, B0.second[2])
            return listOf(s, floatArrayOf(s[0], y, s[2]), floatArrayOf(e[0], y, s[2]), floatArrayOf(e[0], y, e[2]), e) }
        val down = ia < ib; val lowerTop = if (down) by else ay
        val busY = lowerTop + min(gap - SLAB_T - 4, 14 + lane * 1.1f)
        val s = floatArrayOf(A.second[0], if (down) ay else A.second[1], A.second[2])
        val e = floatArrayOf(B0.second[0], if (down) by + B0.first.h else by - SLAB_T, B0.second[2])
        return listOf(s, floatArrayOf(s[0], busY, s[2]), floatArrayOf(e[0], busY, s[2]), floatArrayOf(e[0], busY, e[2]), e)
    }
    val byLab = nodes.associate { it.optString("label") to it.optString("id") }
    val fw = byLab["OPNsense firewall"]; val core = byLab["Core web switch"]; val isp = nodes.firstOrNull { Regex("ISP next hop").containsMatchIn(it.optString("label")) }?.optString("id")
    val traffic = ArrayList<Pair<String, String>>()
    if (isp != null && fw != null) traffic.add(isp to fw)
    if (nodes.any { it.optString("id") == "cf:tunnel" } && fw != null) { traffic.add("cf:edge" to "cf:tunnel"); traffic.add("cf:tunnel" to fw) }
    if (fw != null && core != null) traffic.add(fw to core)
    (core ?: fw)?.let { traffic.add(it to "host") }
    class Set_(val pairs: List<Pair<String, String>>, val c: LC, val a: Float, val tube: Boolean)
    val sets = ArrayList<Set_>()
    fun want(k: String) = (k == "lan" && "lan" in modes) || ((k == "auth" || k == "auth-pending") && "auth" in modes) || (k == "cf-site" && "sites" in modes)
    val other = edgesJ.filter { want(it.optString("kind")) && !(it.optString("kind") == "cf-site" && it.optString("a") == "cf:tunnel") }.map { it.optString("a") to it.optString("b") }
    if (other.isNotEmpty()) sets.add(Set_(other, muted, if (theme.dark) .75f else .7f, false))
    if (sel != null) {
        val host = b.byId[sel]; val ids = hashSetOf(sel); if (host != null) for ((k, v) in b.byId) if (v === host) ids.add(k)
        val mine = edgesJ.filter { (it.optString("a") in ids || it.optString("b") in ids) && it.optString("kind") !in setOf("serves", "runs", "storage") }.map { it.optString("a") to it.optString("b") }
        if (mine.isNotEmpty()) sets.add(Set_(mine, ink, if (theme.dark) .6f else .5f, false))
    }
    if ("traffic" in modes && traffic.isNotEmpty()) sets.add(Set_(traffic, accent, 1f, true))
    val lanes = HashMap<String, Int>(); val lines = FA(4096); val tubes = FA(8192); val path = ArrayList<List<FloatArray>>()
    for (s in sets) for ((a, bb) in s.pairs) {
        val k = a + ">" + (b.byId[bb]?.tier ?: ""); val lane = lanes[k] ?: (lanes.size % 6); lanes[k] = lane
        val pts = route(a, bb, lane) ?: continue
        for (i in 0 until pts.size - 1) {
            val p0 = pts[i]; val p1 = pts[i + 1]
            if ((p0[0] - p1[0]).pow(2) + (p0[1] - p1[1]).pow(2) + (p0[2] - p1[2]).pow(2) < 1e-4f) continue
            if (s.tube) { val t = .42f
                val g = gbox(max(abs(p1[0] - p0[0]), 0f) + t * 2, max(abs(p1[1] - p0[1]), 0f) + t * 2, max(abs(p1[2] - p0[2]), 0f) + t * 2, (p0[0] + p1[0]) / 2, min(p0[1], p1[1]) - t, (p0[2] + p1[2]) / 2)
                var j = 0; while (j < g.p.size) { pushV(tubes, g.p[j], g.p[j + 1], g.p[j + 2], 0f, 1f, 0f, s.c, 1f); j += 3 }
            } else { pushV(lines, p0[0], p0[1], p0[2], 0f, 1f, 0f, s.c, s.a); pushV(lines, p1[0], p1[1], p1[2], 0f, 1f, 0f, s.c, s.a) }
            // a small square via where a riser passes through a slab
            if (abs(p0[0] - p1[0]) < 1e-3f && abs(p0[2] - p1[2]) < 1e-3f) for (ti in STACK_TIERS.indices) {
                val y = stackTierY(ti, gap); val lo = min(p0[1], p1[1]); val hi = max(p0[1], p1[1])
                if ((y > lo + .5f && y < hi - .5f) || (y - SLAB_T > lo + .5f && y - SLAB_T < hi - .5f)) { val v = 1.3f; val yy = y + .2f
                    val sq = arrayOf(floatArrayOf(-v, -v), floatArrayOf(v, -v), floatArrayOf(v, v), floatArrayOf(-v, v))
                    for (q in 0 until 4) { val c0 = sq[q]; val c1 = sq[(q + 1) % 4]
                        pushV(lines, p0[0] + c0[0], yy, p0[2] + c0[1], 0f, 1f, 0f, s.c, s.a); pushV(lines, p0[0] + c1[0], yy, p0[2] + c1[1], 0f, 1f, 0f, s.c, s.a) } }
            }
        }
        if (s.tube) path.add(pts)
    }
    return StackLinks(lines.arr(), tubes.arr(), path)
}

// ── camera (OrbitControls on an orthographic camera, fitted like StackMap.fit) ──
class StackCam {
    var tx = 0f; var ty = 0f; var tz = 0f
    var theta = 0f; var phi = 1f; var zoom = 1f
    var left = -1f; var right = 1f; var top = 1f; var bottom = -1f
    var w = 1; var h = 1
    val view = FloatArray(16); val proj = FloatArray(16); val vp = FloatArray(16); private val inv = FloatArray(16)
    fun dirOf(): FloatArray = floatArrayOf(sin(phi) * sin(theta), cos(phi), sin(phi) * cos(theta))
    fun setDir(x: Float, y: Float, z: Float) { val l = sqrt(x * x + y * y + z * z); phi = acos((y / l).coerceIn(-1f, 1f)); theta = atan2(x, z) }
    fun update() {
        val d = dirOf(); val R = 900f
        Matrix.setLookAtM(view, 0, tx + d[0] * R, ty + d[1] * R, tz + d[2] * R, tx, ty, tz, 0f, 1f, 0f)
        val cx = (left + right) / 2; val cy = (top + bottom) / 2; val hw = (right - left) / 2 / zoom; val hh = (top - bottom) / 2 / zoom
        Matrix.orthoM(proj, 0, cx - hw, cx + hw, cy - hh, cy + hh, -2000f, 4000f)
        Matrix.multiplyMM(vp, 0, proj, 0, view, 0); Matrix.invertM(inv, 0, vp, 0)
    }
    /** world → screen px (x, y); y down. */
    fun project(x: Float, y: Float, z: Float, out: FloatArray) {
        val v = floatArrayOf(x, y, z, 1f); val o = FloatArray(4); Matrix.multiplyMV(o, 0, vp, 0, v, 0)
        out[0] = (o[0] / o[3] + 1) / 2 * w; out[1] = (1 - o[1] / o[3]) / 2 * h
    }
    fun viewSpace(x: Float, y: Float, z: Float): FloatArray { val v = floatArrayOf(x, y, z, 1f); val o = FloatArray(4); Matrix.multiplyMV(o, 0, view, 0, v, 0); return o }
    fun ray(px: Float, py: Float): Pair<FloatArray, FloatArray> {
        val nx = px / w * 2 - 1; val ny = 1 - py / h * 2
        fun un(z: Float): FloatArray { val o = FloatArray(4); Matrix.multiplyMV(o, 0, inv, 0, floatArrayOf(nx, ny, z, 1f), 0); return floatArrayOf(o[0] / o[3], o[1] / o[3], o[2] / o[3]) }
        val a = un(-1f); val b = un(1f); return a to floatArrayOf(b[0] - a[0], b[1] - a[1], b[2] - a[2])
    }
    /** Fit the settled stack into the stage left of the tier column (StackMap.fit). */
    fun fit(b: StackBuilt, gap: Float, colPx: Float, padPx: Float, extraPx: Float, edgePx: Float) {
        update()
        var x0 = Float.MAX_VALUE; var x1 = -Float.MAX_VALUE; var y0 = Float.MAX_VALUE; var y1 = -Float.MAX_VALUE
        for (ti in STACK_TIERS.indices) { val y = stackTierY(ti, gap); val W = b.W.getOrElse(ti) { 96f }; val D = b.D.getOrElse(ti) { 56f }
            for (X in floatArrayOf(-W / 2, W / 2)) for (Y in floatArrayOf(y - SLAB_T, y + 15)) for (Z in floatArrayOf(-D / 2, D / 2)) {
                val v = viewSpace(X, Y, Z); x0 = min(x0, v[0]); x1 = max(x1, v[0]); y0 = min(y0, v[1]); y1 = max(y1, v[1]) } }
        val avail = max(120f, w - colPx - padPx * 2); val availH = max(120f, h - padPx * 2 - extraPx)
        val s = max((x1 - x0) / avail, (y1 - y0) / availH); val cx = (x0 + x1) / 2; val cy = (y0 + y1) / 2; val shift = -colPx / 2
        left = cx - (w / 2 + shift) * s; right = cx + (w / 2 - shift) * s; top = cy + (h / 2 - edgePx) * s; bottom = cy - (h / 2 + edgePx) * s
        zoom = 1f; update()
    }
}

// ── GPU ──
private const val VS = """#version 300 es
uniform mat4 uVP; uniform float uOffY;
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNor; layout(location=2) in vec4 aCol;
out vec3 vNor; out vec4 vCol;
void main(){ gl_Position = uVP * vec4(aPos.x, aPos.y + uOffY, aPos.z, 1.0); vNor = aNor; vCol = aCol; }"""
private const val FS = """#version 300 es
precision highp float; in vec3 vNor; in vec4 vCol; uniform float uLit; out vec4 o;
const vec3 L = vec3(-0.4796, 0.7993, 0.3597); const vec3 GROUND = vec3(0.479, 0.503, 0.565);
void main(){ vec3 c = vCol.rgb;
  if (uLit > 0.5) { vec3 n = normalize(vNor); vec3 hemi = mix(GROUND, vec3(1.0), 0.5 * n.y + 0.5) * 1.9; c = c * (hemi + vec3(1.5 * max(dot(n, L), 0.0))) / 3.14159265; }
  c = clamp(c, 0.0, 1.0); c = mix(c * 12.92, 1.055 * pow(c, vec3(1.0/2.4)) - 0.055, step(0.0031308, c)); o = vec4(c, vCol.a); }"""
private const val BG_VS = """#version 300 es
layout(location=0) in vec2 aPos; void main(){ gl_Position = vec4(aPos, 0.0, 1.0); }"""
private const val BG_FS = """#version 300 es
precision highp float; uniform vec3 uBg; uniform vec4 uDot; uniform float uSp; uniform float uR; out vec4 o;
void main(){ vec2 q = mod(gl_FragCoord.xy, uSp) - uSp * 0.5; float d = length(q); float a = (1.0 - smoothstep(uR, uR + 1.0, d)) * uDot.a;
  o = vec4(mix(uBg, uDot.rgb, a), 1.0); }"""

private fun fbuf(a: FloatArray): FloatBuffer = ByteBuffer.allocateDirect(max(4, a.size * 4)).order(ByteOrder.nativeOrder()).asFloatBuffer().apply { put(a); position(0) }

/** What the GL thread draws; replaced as a whole from the UI thread. */
class StackFrame(val built: StackBuilt?, val links: StackLinks?, val vp: FloatArray, val tierY: FloatArray, val ring: FloatArray?, val bg: Int, val dot: Int, val density: Float,
                 val accent: Int, val pulses: Boolean)

private class StackRenderer : GLSurfaceView.Renderer {
    @Volatile var frame: StackFrame? = null
    private var prog = 0; private var uVP = 0; private var uOff = 0; private var uLit = 0
    private var bgProg = 0; private var uBg = 0; private var uDot = 0; private var uSp = 0; private var uR = 0; private var bgVbo = 0
    private val vbo = IntArray(16); private val cnt = IntArray(16)
    private var upBuilt: StackBuilt? = null; private var upLinks: StackLinks? = null
    private var pulseVbo = 0; private val t0 = System.nanoTime()

    override fun onSurfaceCreated(gl: GL10?, cfg: EGLConfig?) {
        fun sh(t: Int, s: String) = GLES30.glCreateShader(t).also { GLES30.glShaderSource(it, s); GLES30.glCompileShader(it) }
        fun pr(v: String, f: String) = GLES30.glCreateProgram().also { GLES30.glAttachShader(it, sh(GLES30.GL_VERTEX_SHADER, v)); GLES30.glAttachShader(it, sh(GLES30.GL_FRAGMENT_SHADER, f)); GLES30.glLinkProgram(it) }
        prog = pr(VS, FS); uVP = GLES30.glGetUniformLocation(prog, "uVP"); uOff = GLES30.glGetUniformLocation(prog, "uOffY"); uLit = GLES30.glGetUniformLocation(prog, "uLit")
        bgProg = pr(BG_VS, BG_FS); uBg = GLES30.glGetUniformLocation(bgProg, "uBg"); uDot = GLES30.glGetUniformLocation(bgProg, "uDot"); uSp = GLES30.glGetUniformLocation(bgProg, "uSp"); uR = GLES30.glGetUniformLocation(bgProg, "uR")
        GLES30.glGenBuffers(16, vbo, 0)
        val ids = IntArray(2); GLES30.glGenBuffers(2, ids, 0); bgVbo = ids[0]; pulseVbo = ids[1]
        GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, bgVbo); val q = floatArrayOf(-1f, -1f, 1f, -1f, 1f, 1f, -1f, -1f, 1f, 1f, -1f, 1f)
        GLES30.glBufferData(GLES30.GL_ARRAY_BUFFER, q.size * 4, fbuf(q), GLES30.GL_STATIC_DRAW)
        upBuilt = null; upLinks = null
    }
    override fun onSurfaceChanged(gl: GL10?, width: Int, height: Int) { GLES30.glViewport(0, 0, width, max(1, height)) }

    private fun put(slot: Int, a: FloatArray) { GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, vbo[slot]); GLES30.glBufferData(GLES30.GL_ARRAY_BUFFER, max(4, a.size * 4), fbuf(a), GLES30.GL_STATIC_DRAW); cnt[slot] = a.size / 10 }
    private fun attrib() { val s = 40
        GLES30.glEnableVertexAttribArray(0); GLES30.glVertexAttribPointer(0, 3, GLES30.GL_FLOAT, false, s, 0)
        GLES30.glEnableVertexAttribArray(1); GLES30.glVertexAttribPointer(1, 3, GLES30.GL_FLOAT, false, s, 12)
        GLES30.glEnableVertexAttribArray(2); GLES30.glVertexAttribPointer(2, 4, GLES30.GL_FLOAT, false, s, 24) }
    private fun draw(slot: Int, mode: Int, lit: Boolean, offY: Float) {
        if (cnt[slot] == 0) return
        GLES30.glUniform1f(uLit, if (lit) 1f else 0f); GLES30.glUniform1f(uOff, offY)
        GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, vbo[slot]); attrib(); GLES30.glDrawArrays(mode, 0, cnt[slot])
    }
    private fun c(v: Int, s: Int) = ((v shr s) and 255) / 255f

    override fun onDrawFrame(gl: GL10?) {
        val f = frame
        GLES30.glDisable(GLES30.GL_DEPTH_TEST); GLES30.glDisable(GLES30.GL_BLEND)
        GLES30.glClearColor(0f, 0f, 0f, 1f); GLES30.glClear(GLES30.GL_COLOR_BUFFER_BIT or GLES30.GL_DEPTH_BUFFER_BIT)
        if (f == null) return
        // dotted paper (the web stage's 22 px dot grid)
        GLES30.glUseProgram(bgProg); GLES30.glUniform3f(uBg, c(f.bg, 16), c(f.bg, 8), c(f.bg, 0)); GLES30.glUniform4f(uDot, c(f.dot, 16), c(f.dot, 8), c(f.dot, 0), c(f.dot, 24))
        GLES30.glUniform1f(uSp, 22f * f.density); GLES30.glUniform1f(uR, 1f * f.density)
        GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, bgVbo); GLES30.glEnableVertexAttribArray(0); GLES30.glVertexAttribPointer(0, 2, GLES30.GL_FLOAT, false, 8, 0)
        GLES30.glDisableVertexAttribArray(1); GLES30.glDisableVertexAttribArray(2); GLES30.glDrawArrays(GLES30.GL_TRIANGLES, 0, 6)
        val b = f.built ?: return
        if (upBuilt !== b) { for (i in 0 until 4) { put(i, b.lit.getOrElse(i) { FloatArray(0) }); put(4 + i, b.edges.getOrElse(i) { FloatArray(0) }); put(8 + i, b.leds.getOrElse(i) { FloatArray(0) }) }; upBuilt = b }
        val lk = f.links; if (lk != null && upLinks !== lk) { put(12, lk.lines); put(13, lk.tubes); upLinks = lk }
        put(14, f.ring ?: FloatArray(0))
        GLES30.glUseProgram(prog); GLES30.glUniformMatrix4fv(uVP, 1, false, f.vp, 0)
        GLES30.glEnable(GLES30.GL_DEPTH_TEST); GLES30.glDepthFunc(GLES30.GL_LEQUAL)
        GLES30.glEnable(GLES30.GL_POLYGON_OFFSET_FILL); GLES30.glPolygonOffset(1f, 1f)
        for (i in 0 until 4) { draw(i, GLES30.GL_TRIANGLES, true, f.tierY[i]); draw(8 + i, GLES30.GL_TRIANGLES, false, f.tierY[i]) }
        if (lk != null) draw(13, GLES30.GL_TRIANGLES, false, 0f)
        GLES30.glDisable(GLES30.GL_POLYGON_OFFSET_FILL)
        GLES30.glEnable(GLES30.GL_BLEND); GLES30.glBlendFunc(GLES30.GL_SRC_ALPHA, GLES30.GL_ONE_MINUS_SRC_ALPHA); GLES30.glDepthMask(false)
        GLES30.glLineWidth(max(1f, f.density * .9f))
        for (i in 0 until 4) draw(4 + i, GLES30.GL_LINES, false, f.tierY[i])
        if (lk != null) { GLES30.glLineWidth(max(1f, f.density * 1.1f)); draw(12, GLES30.GL_LINES, false, 0f) }
        GLES30.glDisable(GLES30.GL_DEPTH_TEST); GLES30.glLineWidth(max(1f, f.density * 1.6f)); draw(14, GLES30.GL_LINES, false, 0f)
        GLES30.glDepthMask(true); GLES30.glDisable(GLES30.GL_BLEND); GLES30.glEnable(GLES30.GL_DEPTH_TEST)
        // packets flowing down the traffic path
        if (f.pulses && lk != null && lk.path.isNotEmpty()) {
            val now = (System.nanoTime() - t0) / 1e6; val out = FA(4096); val acc = LC.of(f.accent); val per = 3
            lk.path.forEachIndexed { pi, pts ->
                val lens = (1 until pts.size).map { i -> sqrt((pts[i][0] - pts[i - 1][0]).pow(2) + (pts[i][1] - pts[i - 1][1]).pow(2) + (pts[i][2] - pts[i - 1][2]).pow(2)) }
                val L = lens.sum().takeIf { it > 0 } ?: 1f
                for (j in 0 until per) {
                    var t = (((now / 2600.0) + j.toDouble() / per + pi * .17) % 1.0).toFloat() * L; var i = 0
                    while (i < lens.size - 1 && t > lens[i]) { t -= lens[i]; i++ }
                    val k = if (lens[i] > 0) t / lens[i] else 0f; val a = pts[i]; val bb = pts[i + 1]
                    val g = gbox(1.8f, 1.8f, 1.8f, a[0] + (bb[0] - a[0]) * k, a[1] + (bb[1] - a[1]) * k - .9f, a[2] + (bb[2] - a[2]) * k)
                    var q = 0; while (q < g.p.size) { pushV(out, g.p[q], g.p[q + 1], g.p[q + 2], 0f, 1f, 0f, acc, 1f); q += 3 }
                }
            }
            put(15, out.arr()); draw(15, GLES30.GL_TRIANGLES, false, 0f)
        }
    }
}

private class StackChooser : GLSurfaceView.EGLConfigChooser {
    override fun chooseConfig(egl: EGL10, display: EGLDisplay): EGLConfig {
        fun pick(samples: Int): EGLConfig? {
            val attrs = intArrayOf(EGL10.EGL_RED_SIZE, 8, EGL10.EGL_GREEN_SIZE, 8, EGL10.EGL_BLUE_SIZE, 8, EGL10.EGL_DEPTH_SIZE, 16,
                EGL10.EGL_RENDERABLE_TYPE, 0x40, EGL10.EGL_SAMPLE_BUFFERS, if (samples > 0) 1 else 0, EGL10.EGL_SAMPLES, samples, EGL10.EGL_NONE)
            val n = IntArray(1); val cfgs = arrayOfNulls<EGLConfig>(1)
            return if (egl.eglChooseConfig(display, attrs, cfgs, 1, n) && n[0] > 0) cfgs[0] else null
        }
        return pick(4) ?: pick(0) ?: error("No OpenGL ES 3 config")
    }
}

/** The GL surface; touch is handled by the Compose layer above it. */
@SuppressLint("ViewConstructor")
class StackSurface(ctx: Context) : GLSurfaceView(ctx) {
    private val rnd = StackRenderer()
    init { setEGLContextClientVersion(3); setEGLConfigChooser(StackChooser()); preserveEGLContextOnPause = true; setRenderer(rnd); renderMode = RENDERMODE_WHEN_DIRTY }
    fun show(f: StackFrame) { rnd.frame = f; renderMode = if (f.pulses) RENDERMODE_CONTINUOUSLY else RENDERMODE_WHEN_DIRTY; requestRender() }
}

/** Selection ring (a square outline on the slab around a system), as line vertices. */
fun stackRing(b: StackBuilt, id: String?, gap: Float, pad: Float, color: Int): FloatArray? {
    val p = id?.let { b.byId[it] } ?: return null; val y = stackTierY(p.tier, gap) + .25f; val w = p.w / 2 + pad; val d = p.d / 2 + pad; val c = LC.of(color)
    val pts = arrayOf(floatArrayOf(p.x - w, p.z - d), floatArrayOf(p.x + w, p.z - d), floatArrayOf(p.x + w, p.z + d), floatArrayOf(p.x - w, p.z + d)); val f = FA(80)
    for (i in 0 until 4) { val a = pts[i]; val bb = pts[(i + 1) % 4]; pushV(f, a[0], y, a[1], 0f, 1f, 0f, c, 1f); pushV(f, bb[0], y, bb[1], 0f, 1f, 0f, c, 1f) }
    return f.arr()
}

/** The system under a tap: ray against each system's pick box (model size + 1). */
fun stackPick(b: StackBuilt, cam: StackCam, gap: Float, px: Float, py: Float, slopPx: Float = 0f): String? {
    val (o, d) = cam.ray(px, py); var best: String? = null; var bt = Float.MAX_VALUE
    for (p in b.placed) {
        val y0 = stackTierY(p.tier, gap) - .5f; val mn = floatArrayOf(p.x - (p.w + 1) / 2, y0, p.z - (p.d + 1) / 2); val mx = floatArrayOf(p.x + (p.w + 1) / 2, y0 + p.h + 1, p.z + (p.d + 1) / 2)
        var t0 = -Float.MAX_VALUE; var t1 = Float.MAX_VALUE; var ok = true
        for (k in 0..2) {
            if (abs(d[k]) < 1e-9f) { if (o[k] < mn[k] || o[k] > mx[k]) { ok = false; break } }
            else { var a = (mn[k] - o[k]) / d[k]; var c = (mx[k] - o[k]) / d[k]; if (a > c) { val t = a; a = c; c = t }; t0 = max(t0, a); t1 = min(t1, c); if (t0 > t1) { ok = false; break } }
        }
        if (ok && t0 < bt) { bt = t0; best = p.n.id }
    }
    if (best == null && slopPx > 0) {      // a fingertip is wider than most models on a phone: take the nearest system within reach
        val o2 = FloatArray(2); var bd = slopPx * slopPx
        for (p in b.placed) { cam.project(p.x, stackTierY(p.tier, gap) + p.h / 2, p.z, o2); val dd = (o2[0] - px) * (o2[0] - px) + (o2[1] - py) * (o2[1] - py); if (dd < bd) { bd = dd; best = p.n.id } }
    }
    return best
}
