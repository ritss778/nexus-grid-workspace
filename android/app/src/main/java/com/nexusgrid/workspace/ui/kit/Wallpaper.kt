package com.nexusgrid.workspace.ui.kit

import android.graphics.SurfaceTexture
import android.media.MediaPlayer
import android.view.Surface
import android.view.TextureView
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.LifecycleResumeEffect
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.DashPalette
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext
import java.io.File
import kotlin.math.*
import kotlin.random.Random

/*
 * Batch 65: the dashboard's wallpapers, natively (web components/LiveWallpaper.tsx). The app gets the web's choice (theme.wallpaper) in the
 * palette as wallKind: "off", the five drawn ones (living, aurora, waves, network, stars), "media:<file>" (a picture or a live video
 * uploaded in the control centre), "slideshow" (the person's pictures, one every 18 s) or "url:<address>". Videos are saved once to the
 * app's cache and looped silently; while the video downloads, its poster picture shows. Drawn wallpapers stand still on "Light" effects
 * or "Lite" smoothness, like the web's calm mode, and everything pauses while the app is in the background.
 */
private const val MEDIA = "/app/svc/media/wall/f/"

@Composable
internal fun LiveWallpaper(p: DashPalette) {
    val kind = p.wallKind
    when {
        kind.startsWith("media:") -> MediaWall(kind.removePrefix("media:"), p)
        kind == "slideshow" -> SlideshowWall(p)
        kind.startsWith("url:") -> coil3.compose.AsyncImage(kind.removePrefix("url:").takeIf { it.startsWith("https://") }, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        kind == "living" || kind == "aurora" -> OrbsWall(p, living = kind == "living")
        kind == "waves" || kind == "network" || kind == "stars" -> DrawnWall(p, kind)
        p.wall.isNotBlank() -> coil3.compose.AsyncImage(p.wall, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
    }
}

private val VIDEO = Regex("\\.(mp4|webm|mov|m4v|mkv|avi)$", RegexOption.IGNORE_CASE)

@Composable
private fun MediaWall(file: String, p: DashPalette) {
    if (!VIDEO.containsMatchIn(file)) { coil3.compose.AsyncImage(Net.BASE + MEDIA + android.net.Uri.encode(file), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop); return }
    val ctx = LocalContext.current
    // the poster first (the media service makes one per video), then the video once it is on the phone
    val poster = remember(file) { mutableStateOf<String?>(null) }
    var local by remember(file) { mutableStateOf<File?>(null) }
    LaunchedEffect(file) {
        runCatching { Net.getObj("/app/svc/media/wall/list").optJSONArray("items")?.objs().orEmpty()
            .firstOrNull { (it.optString("file").ifBlank { it.optString("url").substringAfterLast('/') }) == file }?.optString("poster")?.takeIf { it.isNotBlank() } }
            .getOrNull()?.let { poster.value = Net.BASE + "/app/svc" + it }
        local = withContext(Dispatchers.IO) {
            val dir = File(ctx.cacheDir, "wall").apply { mkdirs() }
            val f = File(dir, file.replace(Regex("[^A-Za-z0-9._-]"), "_"))
            if (!f.exists() || f.length() == 0L) runCatching {
                dir.listFiles()?.filter { it != f }?.forEach { it.delete() }            // keep only the current wallpaper
                Net.saveTo(MEDIA + android.net.Uri.encode(file), f)
            }
            f.takeIf { it.exists() && it.length() > 0 }
        }
    }
    Box(Modifier.fillMaxSize()) {
        poster.value?.let { coil3.compose.AsyncImage(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
        local?.let { if (p.motion) LoopVideo(it) }
    }
}

/** A silent looping video filling the screen (centre-cropped like CSS object-fit: cover); paused while the app is in the background. */
@Composable
private fun LoopVideo(f: File) {
    val player = remember(f) { MediaPlayer() }
    var size by remember { mutableStateOf(0 to 0) }
    var view by remember { mutableStateOf<TextureView?>(null) }
    DisposableEffect(f) { onDispose { runCatching { player.release() } } }
    LifecycleResumeEffect(player) { runCatching { player.start() }; onPauseOrDispose { runCatching { if (player.isPlaying) player.pause() } } }
    fun crop(v: TextureView) {
        val (vw, vh) = size; if (vw == 0 || vh == 0 || v.width == 0) return
        val s = max(v.width.toFloat() / vw, v.height.toFloat() / vh)
        val m = android.graphics.Matrix(); m.setScale(vw * s / v.width, vh * s / v.height, v.width / 2f, v.height / 2f); v.setTransform(m)
    }
    LaunchedEffect(size, view) { view?.let { crop(it) } }
    AndroidView({ c ->
        TextureView(c).apply {
            surfaceTextureListener = object : TextureView.SurfaceTextureListener {
                override fun onSurfaceTextureAvailable(st: SurfaceTexture, w: Int, h: Int) {
                    runCatching {
                        player.reset(); player.setSurface(Surface(st)); player.setDataSource(f.path); player.isLooping = true; player.setVolume(0f, 0f)
                        player.setOnVideoSizeChangedListener { _, vw, vh -> size = vw to vh }
                        player.setOnPreparedListener { it.start() }; player.prepareAsync()
                    }
                }
                override fun onSurfaceTextureSizeChanged(st: SurfaceTexture, w: Int, h: Int) { crop(this@apply) }
                override fun onSurfaceTextureDestroyed(st: SurfaceTexture): Boolean { runCatching { player.setSurface(null) }; return true }
                override fun onSurfaceTextureUpdated(st: SurfaceTexture) {}
            }
            view = this
        }
    }, Modifier.fillMaxSize())
}

@Composable
private fun SlideshowWall(p: DashPalette) {
    val files = rememberLoad { Net.getObj("/app/svc/media/wall/list").optJSONArray("items")?.objs().orEmpty()
        .filter { it.optString("kind") != "video" }.map { it.optString("file").ifBlank { it.optString("url").substringAfterLast('/') } }.filter { it.isNotBlank() } }
    var i by remember { mutableIntStateOf(0) }
    val list = files.value.orEmpty()
    LaunchedEffect(list.size) { while (list.size > 1 && isActive) { delay(18_000); i = (i + 1) % list.size } }
    androidx.compose.animation.Crossfade(list.getOrNull(i % max(1, list.size)), Modifier.fillMaxSize(), androidx.compose.animation.core.tween(1200), label = "slides") { f ->
        if (f != null) coil3.compose.AsyncImage(Net.BASE + MEDIA + android.net.Uri.encode(f), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
    }
}

/** Seconds since this wallpaper appeared, ticking every frame while visible (0 and still when motion is off). */
@Composable
private fun clock(run: Boolean): State<Float> {
    val t = remember { mutableFloatStateOf(0f) }
    var on by remember { mutableStateOf(true) }
    LifecycleResumeEffect(Unit) { on = true; onPauseOrDispose { on = false } }
    LaunchedEffect(run, on) {
        if (!run || !on) return@LaunchedEffect
        val start = withFrameNanos { it } - (t.floatValue * 1e9).toLong()
        while (isActive) withFrameNanos { n -> t.floatValue = (n - start) / 1e9f }
    }
    return t
}

/** Living sky / Soft aurora: three large soft colour orbs drifting slowly (web .st-orb o1–o3); Living sky tints them by time of day. */
@Composable
private fun OrbsWall(p: DashPalette, living: Boolean) {
    val t by clock(p.motion)
    val hr = java.time.LocalTime.now().hour
    val tone = when { !living -> null; hr in 6..11 -> Color(0xFFFBBF24); hr in 12..17 -> Color(0xFF38BDF8); else -> Color(0xFF8B5CF6) }
    val cols = listOf(p.accent, p.accent2, tone ?: lerp(p.accent, Color(0xFF22D3EE), .5f))
    Canvas(Modifier.fillMaxSize()) {
        val a = if (p.dark) .42f else .30f
        cols.forEachIndexed { k, c ->
            val ph = t * (0.05f + k * 0.017f) + k * 2.1f
            val cx = size.width * (0.25f + 0.5f * (0.5f + 0.5f * sin(ph))) + (k - 1) * size.width * .18f
            val cy = size.height * (0.2f + 0.6f * (0.5f + 0.5f * cos(ph * 0.8f + k)))
            val r = size.maxDimension * (0.42f + 0.08f * sin(ph * 1.3f))
            drawCircle(Brush.radialGradient(listOf(c.copy(alpha = a), c.copy(alpha = 0f)), Offset(cx, cy), r), r, Offset(cx, cy))
        }
    }
}

/** Material waves, 3D mesh and Horizon stars, drawn the way the web canvas draws them. */
@Composable
private fun DrawnWall(p: DashPalette, kind: String) {
    val t by clock(p.motion)
    val stars = kind == "stars"
    // node positions as fractions of the screen, moving at the web's speeds (px per frame at 60 fps → per second)
    class N(var x: Float, var y: Float, val vx: Float, val vy: Float, val r: Float, val a: Float)
    val nodes = remember(kind) { val rnd = Random(7); List(if (stars) 95 else 44) {
        N(rnd.nextFloat(), rnd.nextFloat(), (rnd.nextFloat() - .5f) * (if (stars) .14f else .32f) * 60, (rnd.nextFloat() - .5f) * (if (stars) .14f else .32f) * 60,
            if (stars) .8f + rnd.nextFloat() * 1.9f else 2f + rnd.nextFloat() * 2.2f, .28f + rnd.nextFloat() * .52f) } }
    Canvas(Modifier.fillMaxSize()) {
        val w = size.width; val h = size.height; val dp = density
        val tick = t * .72f                                            // web: += 0.012 per frame
        when (kind) {
            "waves" -> for (r in 0 until 4) {
                val baseY = h * (.36f + r * .15f); val amp = (26 + r * 9) * dp
                val path = Path().apply {
                    moveTo(0f, h); var x = 0f
                    while (x <= w + 32 * dp) {
                        val wave = sin(x / dp * .0032f + tick * (.7f + r * .18f) + r * 1.3f) * amp + cos(x / dp * .0017f - tick * .45f + r) * (amp * .45f)
                        lineTo(x, baseY + wave); x += 16 * dp
                    }
                    lineTo(w, h); close()
                }
                drawPath(path, (if (r % 2 == 0) p.accent else p.accent2).copy(alpha = if (p.dark) .22f + r * .05f else .16f + r * .04f))
            }
            else -> {
                // positions at time t: wrap (stars) or bounce (mesh) — computed from t, so nothing is stored between frames
                val pts = nodes.map { n ->
                    var x = n.x * w + n.vx * dp * t; var y = n.y * h + n.vy * dp * t
                    if (stars) { x = ((x % w) + w) % w; y = ((y % h) + h) % h }
                    else { x = abs(((x % (2 * w)) + 2 * w) % (2 * w)).let { if (it > w) 2 * w - it else it }; y = abs(((y % (2 * h)) + 2 * h) % (2 * h)).let { if (it > h) 2 * h - it else it } }
                    Offset(x, y)
                }
                if (stars) pts.forEachIndexed { i, o -> val n = nodes[i]
                    drawCircle(if (p.dark) Color(0xFFF8FAFC) else p.accent, n.r * 1.15f * dp, o, alpha = if (p.dark) min(1f, n.a + .35f) else min(1f, n.a * .75f)) }
                else {
                    val lim = 155 * dp
                    for (i in pts.indices) {
                        for (j in i + 1 until pts.size) { val d = (pts[i] - pts[j]).getDistance()
                            if (d < lim) drawLine(p.accent, pts[i], pts[j], 1.25f * dp, alpha = (1 - d / lim) * (if (p.dark) .45f else .34f)) }
                        drawCircle(p.accent, nodes[i].r * dp, pts[i], alpha = if (p.dark) .78f else .62f)
                    }
                }
            }
        }
    }
}
