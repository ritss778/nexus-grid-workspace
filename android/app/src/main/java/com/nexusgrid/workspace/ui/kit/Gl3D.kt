package com.nexusgrid.workspace.ui.kit

import android.annotation.SuppressLint
import android.content.Context
import android.opengl.GLES30
import android.opengl.GLSurfaceView
import android.opengl.Matrix
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import javax.microedition.khronos.egl.EGL10
import javax.microedition.khronos.egl.EGLConfig
import javax.microedition.khronos.egl.EGLDisplay
import javax.microedition.khronos.opengles.GL10
import kotlin.math.*

/*
 * Batch 61: a small GPU renderer (OpenGL ES 3.0) for the native 3D views. A scene is lit boxes (one colour each) and coloured lines, drawn in
 * one draw call per kind from vertex buffers on the GPU. 4x MSAA when the phone offers it. Orbit (drag), pinch zoom, double-tap reset, tap
 * picking (ray against each box's bounding sphere, done on the CPU with the same matrices). Renders only when something changed or while
 * the scene spins, so it costs nothing when idle.
 */
data class GlBox(val id: String, val x: Float, val y: Float, val z: Float, val w: Float, val h: Float, val d: Float, val rgb: Int)
data class GlLine(val x1: Float, val y1: Float, val z1: Float, val x2: Float, val y2: Float, val z2: Float, val rgb: Int)
class GlScene(val boxes: List<GlBox>, val lines: List<GlLine>, val background: Int, val radius: Float)

private const val VS = """#version 300 es
uniform mat4 uMvp; layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNor; layout(location=2) in vec3 aCol;
out vec3 vCol; out vec3 vNor;
void main(){ gl_Position = uMvp * vec4(aPos,1.0); vCol = aCol; vNor = aNor; }"""
private const val FS = """#version 300 es
precision mediump float; in vec3 vCol; in vec3 vNor; uniform float uLit; out vec4 o;
void main(){ vec3 l = normalize(vec3(0.4,0.9,0.5)); float d = max(dot(normalize(vNor),l),0.0);
  vec3 c = mix(vCol, vCol*(0.45+0.65*d), uLit); o = vec4(c,1.0); }"""

private fun fb(a: FloatArray): FloatBuffer = ByteBuffer.allocateDirect(a.size * 4).order(ByteOrder.nativeOrder()).asFloatBuffer().apply { put(a); position(0) }
private fun r(c: Int) = ((c shr 16) and 255) / 255f
private fun g(c: Int) = ((c shr 8) and 255) / 255f
private fun b(c: Int) = (c and 255) / 255f

private class Renderer : GLSurfaceView.Renderer {
    @Volatile var scene: GlScene? = null
    @Volatile var dirty = true
    @Volatile var yaw = 35f; @Volatile var pitch = 28f; @Volatile var dist = 0f; @Volatile var spin = false
    @Volatile var sel: String? = null
    private var prog = 0; private var uMvp = 0; private var uLit = 0
    private var triVbo = 0; private var triCount = 0; private var lineVbo = 0; private var lineCount = 0
    private val proj = FloatArray(16); private val view = FloatArray(16); val mvp = FloatArray(16)
    var w = 1; var h = 1
    private var built: GlScene? = null; private var builtSel: String? = null

    override fun onSurfaceCreated(gl: GL10?, cfg: EGLConfig?) {
        fun sh(t: Int, s: String) = GLES30.glCreateShader(t).also { GLES30.glShaderSource(it, s); GLES30.glCompileShader(it) }
        prog = GLES30.glCreateProgram().also { GLES30.glAttachShader(it, sh(GLES30.GL_VERTEX_SHADER, VS)); GLES30.glAttachShader(it, sh(GLES30.GL_FRAGMENT_SHADER, FS)); GLES30.glLinkProgram(it) }
        uMvp = GLES30.glGetUniformLocation(prog, "uMvp"); uLit = GLES30.glGetUniformLocation(prog, "uLit")
        val ids = IntArray(2); GLES30.glGenBuffers(2, ids, 0); triVbo = ids[0]; lineVbo = ids[1]
        GLES30.glEnable(GLES30.GL_DEPTH_TEST); GLES30.glEnable(GLES30.GL_CULL_FACE)
        built = null
    }

    override fun onSurfaceChanged(gl: GL10?, width: Int, height: Int) { w = width; h = max(1, height); GLES30.glViewport(0, 0, w, h); dirty = true }

    private fun upload(s: GlScene, selId: String?) {
        // 36 vertices per box × (pos, normal, colour)
        val faces = arrayOf(
            floatArrayOf(0f, 0f, 1f) to arrayOf(floatArrayOf(-1f, -1f, 1f), floatArrayOf(1f, -1f, 1f), floatArrayOf(1f, 1f, 1f), floatArrayOf(-1f, 1f, 1f)),
            floatArrayOf(0f, 0f, -1f) to arrayOf(floatArrayOf(1f, -1f, -1f), floatArrayOf(-1f, -1f, -1f), floatArrayOf(-1f, 1f, -1f), floatArrayOf(1f, 1f, -1f)),
            floatArrayOf(1f, 0f, 0f) to arrayOf(floatArrayOf(1f, -1f, 1f), floatArrayOf(1f, -1f, -1f), floatArrayOf(1f, 1f, -1f), floatArrayOf(1f, 1f, 1f)),
            floatArrayOf(-1f, 0f, 0f) to arrayOf(floatArrayOf(-1f, -1f, -1f), floatArrayOf(-1f, -1f, 1f), floatArrayOf(-1f, 1f, 1f), floatArrayOf(-1f, 1f, -1f)),
            floatArrayOf(0f, 1f, 0f) to arrayOf(floatArrayOf(-1f, 1f, 1f), floatArrayOf(1f, 1f, 1f), floatArrayOf(1f, 1f, -1f), floatArrayOf(-1f, 1f, -1f)),
            floatArrayOf(0f, -1f, 0f) to arrayOf(floatArrayOf(-1f, -1f, -1f), floatArrayOf(1f, -1f, -1f), floatArrayOf(1f, -1f, 1f), floatArrayOf(-1f, -1f, 1f)))
        val tri = FloatArray(s.boxes.size * 36 * 9); var i = 0
        for (bx in s.boxes) {
            val hi = bx.id == selId
            val c = bx.rgb; val cr = if (hi) min(1f, r(c) * 1.4f + .2f) else r(c); val cg = if (hi) min(1f, g(c) * 1.4f + .2f) else g(c); val cb = if (hi) min(1f, b(c) * 1.4f + .2f) else b(c)
            val sx = bx.w / 2 * (if (hi) 1.15f else 1f); val sy = bx.h / 2 * (if (hi) 1.15f else 1f); val sz = bx.d / 2 * (if (hi) 1.15f else 1f)
            for ((n, v) in faces) for (k in intArrayOf(0, 1, 2, 0, 2, 3)) {
                tri[i++] = bx.x + v[k][0] * sx; tri[i++] = bx.y + v[k][1] * sy; tri[i++] = bx.z + v[k][2] * sz
                tri[i++] = n[0]; tri[i++] = n[1]; tri[i++] = n[2]; tri[i++] = cr; tri[i++] = cg; tri[i++] = cb
            }
        }
        triCount = s.boxes.size * 36
        GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, triVbo); GLES30.glBufferData(GLES30.GL_ARRAY_BUFFER, tri.size * 4, fb(tri), GLES30.GL_STATIC_DRAW)
        val ln = FloatArray(s.lines.size * 2 * 9); i = 0
        for (l in s.lines) for (e in 0..1) {
            ln[i++] = if (e == 0) l.x1 else l.x2; ln[i++] = if (e == 0) l.y1 else l.y2; ln[i++] = if (e == 0) l.z1 else l.z2
            ln[i++] = 0f; ln[i++] = 1f; ln[i++] = 0f; ln[i++] = r(l.rgb); ln[i++] = g(l.rgb); ln[i++] = b(l.rgb)
        }
        lineCount = s.lines.size * 2
        GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, lineVbo); GLES30.glBufferData(GLES30.GL_ARRAY_BUFFER, max(4, ln.size * 4), fb(if (ln.isEmpty()) FloatArray(1) else ln), GLES30.GL_STATIC_DRAW)
        built = s; builtSel = selId
    }

    fun matrices(out: FloatArray = mvp) {
        val s = scene ?: return
        // fit the bounding sphere in the narrower of the two view angles (a phone view is taller than wide)
        val half = kotlin.math.min(Math.toRadians(22.5), kotlin.math.atan(kotlin.math.tan(Math.toRadians(22.5)) * w.toDouble() / h.coerceAtLeast(1)))
        val d = if (dist > 0) dist else (s.radius / kotlin.math.sin(half)).toFloat() * .9f
        val py = Math.toRadians(pitch.toDouble()); val yw = Math.toRadians(yaw.toDouble())
        val ex = (d * cos(py) * sin(yw)).toFloat(); val ey = (d * sin(py)).toFloat(); val ez = (d * cos(py) * cos(yw)).toFloat()
        Matrix.perspectiveM(proj, 0, 45f, w.toFloat() / h, max(.1f, d / 50), d * 4 + s.radius * 4)
        Matrix.setLookAtM(view, 0, ex, ey, ez, 0f, 0f, 0f, 0f, 1f, 0f)
        Matrix.multiplyMM(out, 0, proj, 0, view, 0)
    }

    private fun attrib(stride: Int) {
        for (a in 0..2) { GLES30.glEnableVertexAttribArray(a); GLES30.glVertexAttribPointer(a, 3, GLES30.GL_FLOAT, false, stride, a * 12) }
    }

    override fun onDrawFrame(gl: GL10?) {
        val s = scene
        val bg = s?.background ?: 0
        GLES30.glClearColor(r(bg), g(bg), b(bg), 1f)
        GLES30.glClear(GLES30.GL_COLOR_BUFFER_BIT or GLES30.GL_DEPTH_BUFFER_BIT)
        if (s == null) return
        if (built !== s || builtSel != sel) upload(s, sel)
        if (spin) yaw += .25f
        matrices()
        GLES30.glUseProgram(prog); GLES30.glUniformMatrix4fv(uMvp, 1, false, mvp, 0)
        GLES30.glUniform1f(uLit, 1f); GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, triVbo); attrib(36)
        GLES30.glDrawArrays(GLES30.GL_TRIANGLES, 0, triCount)
        if (lineCount > 0) { GLES30.glUniform1f(uLit, 0f); GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, lineVbo); attrib(36); GLES30.glLineWidth(2f); GLES30.glDrawArrays(GLES30.GL_LINES, 0, lineCount) }
        dirty = false
    }

    /** The box under a tap at (px, py), by projecting each box centre and taking the nearest within its on-screen radius. */
    fun pick(px: Float, py: Float): String? {
        val s = scene ?: return null; val m = FloatArray(16); matrices(m)
        var best: String? = null; var bestZ = Float.MAX_VALUE
        val v = FloatArray(4); val o = FloatArray(4)
        for (bx in s.boxes) {
            v[0] = bx.x; v[1] = bx.y; v[2] = bx.z; v[3] = 1f; Matrix.multiplyMV(o, 0, m, 0, v, 0)
            if (o[3] <= 0f) continue
            val sx = (o[0] / o[3] * .5f + .5f) * w; val sy = (1f - (o[1] / o[3] * .5f + .5f)) * h
            val rad = max(24f, max(bx.w, max(bx.h, bx.d)) / o[3] * h * .9f)
            if (hypot(sx - px, sy - py) < rad && o[3] < bestZ) { bestZ = o[3]; best = bx.id }
        }
        return best
    }
}

/** MSAA 4x when available, else a plain RGB565/888 config with depth. */
private class MsaaChooser : GLSurfaceView.EGLConfigChooser {
    override fun chooseConfig(egl: EGL10, display: EGLDisplay): EGLConfig {
        fun pick(samples: Int): EGLConfig? {
            val attrs = intArrayOf(EGL10.EGL_RED_SIZE, 8, EGL10.EGL_GREEN_SIZE, 8, EGL10.EGL_BLUE_SIZE, 8, EGL10.EGL_DEPTH_SIZE, 16,
                EGL10.EGL_RENDERABLE_TYPE, 0x40 /* EGL_OPENGL_ES3_BIT_KHR */, EGL10.EGL_SAMPLE_BUFFERS, if (samples > 0) 1 else 0, EGL10.EGL_SAMPLES, samples, EGL10.EGL_NONE)
            val n = IntArray(1); val cfgs = arrayOfNulls<EGLConfig>(1)
            return if (egl.eglChooseConfig(display, attrs, cfgs, 1, n) && n[0] > 0) cfgs[0] else null
        }
        return pick(4) ?: pick(0) ?: error("No OpenGL ES 3 config")
    }
}

@SuppressLint("ClickableViewAccessibility")
private class GlView(ctx: Context, val onPick: (String?) -> Unit) : GLSurfaceView(ctx) {
    val rnd = Renderer()
    private var lx = 0f; private var ly = 0f; private var moved = false; private var lastTap = 0L
    private val scale = ScaleGestureDetector(ctx, object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
        override fun onScale(d: ScaleGestureDetector): Boolean {
            val s = rnd.scene ?: return true
            val cur = if (rnd.dist > 0) rnd.dist else s.radius * 2.8f
            rnd.dist = (cur / d.scaleFactor).coerceIn(s.radius * .6f, s.radius * 8f); requestRender(); return true
        }
    })
    init {
        setEGLContextClientVersion(3)
        setEGLConfigChooser(MsaaChooser())
        preserveEGLContextOnPause = true
        setRenderer(rnd)
        renderMode = RENDERMODE_WHEN_DIRTY
    }
    override fun onTouchEvent(e: MotionEvent): Boolean {
        scale.onTouchEvent(e)
        when (e.actionMasked) {
            MotionEvent.ACTION_DOWN -> { lx = e.x; ly = e.y; moved = false; parent?.requestDisallowInterceptTouchEvent(true) }
            MotionEvent.ACTION_MOVE -> if (e.pointerCount == 1 && !scale.isInProgress) {
                val dx = e.x - lx; val dy = e.y - ly
                if (abs(dx) + abs(dy) > 6) moved = true
                rnd.yaw -= dx * .3f; rnd.pitch = (rnd.pitch + dy * .3f).coerceIn(-10f, 85f); lx = e.x; ly = e.y; requestRender()
            }
            MotionEvent.ACTION_UP -> {
                parent?.requestDisallowInterceptTouchEvent(false)
                if (!moved) {
                    val now = System.currentTimeMillis()
                    if (now - lastTap < 300) { rnd.yaw = 35f; rnd.pitch = 28f; rnd.dist = 0f; requestRender() }
                    else { val x = e.x; val y = e.y; queueEvent { val id = rnd.pick(x, y); post { onPick(id) } } }
                    lastTap = now
                }
            }
        }
        return true
    }
}

/** A GPU-rendered 3D scene. [spin] = slow auto-rotate (continuous rendering only while it spins). */
@Composable
fun Gl3DView(scene: GlScene?, selected: String?, spin: Boolean, onPick: (String?) -> Unit, modifier: Modifier = Modifier) {
    val holder = remember { arrayOfNulls<GlView>(1) }
    AndroidView(factory = { c -> GlView(c, onPick).also { holder[0] = it } }, modifier = modifier, update = { v ->
        v.rnd.scene = scene; v.rnd.sel = selected; v.rnd.spin = spin
        v.renderMode = if (spin) GLSurfaceView.RENDERMODE_CONTINUOUSLY else GLSurfaceView.RENDERMODE_WHEN_DIRTY
        v.requestRender()
    })
    DisposableEffect(Unit) {
        onDispose { holder[0]?.let { v -> v.queueEvent { GLES30.glFinish() }; v.onPause() }; holder[0] = null }
    }
}
