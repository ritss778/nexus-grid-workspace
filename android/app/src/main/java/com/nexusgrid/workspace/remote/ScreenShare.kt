package com.nexusgrid.workspace.remote

import android.app.Activity
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import com.nexusgrid.workspace.R
import org.json.JSONObject
import java.io.ByteArrayOutputStream

/**
 * Asks the person on the phone, with Android's own screen-recording prompt, whether IT may see the screen.
 * Android shows this prompt every time; nothing is captured unless they tap "Start". If the phone cannot open it from the
 * background, a notification "IT wants to see your screen" opens it instead.
 */
class ScreenConsentActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val mpm = getSystemService(MediaProjectionManager::class.java)
        @Suppress("DEPRECATION")
        startActivityForResult(mpm.createScreenCaptureIntent(), 7)
        LinkService.send(JSONObject().put("op", "screen.state").put("state", "asking"))
    }

    @Deprecated("Activity result API is not used in this translucent helper")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION") super.onActivityResult(requestCode, resultCode, data)
        getSystemService(NotificationManager::class.java).cancel(NOTE_ASK)
        if (resultCode == RESULT_OK && data != null) {
            startForegroundService(Intent(this, ScreenShareService::class.java).putExtra("code", resultCode).putExtra("data", data)
                .putExtra("by", intent.getStringExtra("by") ?: "IT"))
        } else LinkService.send(JSONObject().put("op", "screen.state").put("state", "declined"))
        finish()
    }

    companion object {
        const val NOTE_ASK = 51          // 43 and 44 belong to NotifyService
        fun ask(ctx: Context, by: String, control: Boolean) {
            if (ScreenShareService.running) { LinkService.send(JSONObject().put("op", "screen.state").put("state", "sharing")); return }
            val i = Intent(ctx, ScreenConsentActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK).putExtra("by", by).putExtra("control", control)
            runCatching { ctx.startActivity(i) }
            // backup when Android blocks starting it from the background: a high-priority notification that opens the prompt
            val pi = PendingIntent.getActivity(ctx, 3, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            ctx.getSystemService(NotificationManager::class.java).notify(NOTE_ASK, NotificationCompat.Builder(ctx, LinkService.CH_MSG)
                .setSmallIcon(R.drawable.ic_stat_location).setContentTitle("$by wants to see your screen").setContentText("Tap to allow or refuse")
                .setPriority(NotificationCompat.PRIORITY_HIGH).setCategory(NotificationCompat.CATEGORY_CALL).setAutoCancel(true)
                .setContentIntent(pi).setFullScreenIntent(pi, true).setTimeoutAfter(120_000).build())
        }
    }
}

/** Captures the screen while the person allowed it, sends JPEG frames over the live link (only when the picture changed). */
class ScreenShareService : Service() {
    private var projection: MediaProjection? = null
    private var display: VirtualDisplay? = null
    private var reader: ImageReader? = null
    private var thread: HandlerThread? = null
    private var lastHash = 0
    private var lastSent = 0L

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val by = intent?.getStringExtra("by") ?: "IT"
        val stop = PendingIntent.getService(this, 5, Intent(this, ScreenShareService::class.java).setAction("stop"), PendingIntent.FLAG_IMMUTABLE)
        if (intent?.action == "stop") { LinkService.send(JSONObject().put("op", "screen.state").put("state", "stopped")); stopSelf(); return START_NOT_STICKY }
        val n = NotificationCompat.Builder(this, LinkService.CH_MSG).setSmallIcon(R.drawable.ic_stat_location)
            .setContentTitle("$by is viewing your screen").setContentText("Tap Stop to end it at any time").setOngoing(true)
            .addAction(0, "Stop", stop).setPriority(NotificationCompat.PRIORITY_HIGH).build()
        ServiceCompat.startForeground(this, 52, n, if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION else 0)
        val code = intent?.getIntExtra("code", 0) ?: 0
        @Suppress("DEPRECATION") val data: Intent? = intent?.getParcelableExtra("data")
        if (projection != null) return START_NOT_STICKY
        if (data == null) { stopSelf(); return START_NOT_STICKY }
        val mpm = getSystemService(MediaProjectionManager::class.java)
        projection = runCatching { mpm.getMediaProjection(code, data) }.getOrNull() ?: run { stopSelf(); return START_NOT_STICKY }
        thread = HandlerThread("nexus-screen").also { it.start() }
        val h = Handler(thread!!.looper)
        projection!!.registerCallback(object : MediaProjection.Callback() { override fun onStop() { stopSelf() } }, h)
        start(h)
        running = true; me = this
        LinkService.send(JSONObject().put("op", "screen.state").put("state", "sharing").put("control", NexusControlService.instance != null))
        return START_NOT_STICKY
    }

    private fun start(h: Handler) {
        val dm = resources.displayMetrics
        val big = maxOf(dm.widthPixels, dm.heightPixels).toFloat()
        val scale = (maxSide / big).coerceAtMost(1f)
        val w = (dm.widthPixels * scale).toInt() / 2 * 2; val hgt = (dm.heightPixels * scale).toInt() / 2 * 2
        display?.release(); reader?.close()
        reader = ImageReader.newInstance(w, hgt, PixelFormat.RGBA_8888, 2)
        display = projection!!.createVirtualDisplay("nexus-screen", w, hgt, dm.densityDpi, DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, reader!!.surface, null, h)
        LinkService.send(JSONObject().put("op", "screen.info").put("w", w).put("h", hgt))
        reader!!.setOnImageAvailableListener({ r ->
            val img = runCatching { r.acquireLatestImage() }.getOrNull() ?: return@setOnImageAvailableListener
            try {
                val now = System.currentTimeMillis()
                if (now - lastSent < 1000L / fps) return@setOnImageAvailableListener
                val pl = img.planes[0]; val rowPad = pl.rowStride - pl.pixelStride * img.width
                val bmp = Bitmap.createBitmap(img.width + rowPad / pl.pixelStride, img.height, Bitmap.Config.ARGB_8888)
                bmp.copyPixelsFromBuffer(pl.buffer)
                val crop = if (rowPad > 0) Bitmap.createBitmap(bmp, 0, 0, img.width, img.height) else bmp
                val out = ByteArrayOutputStream(); crop.compress(Bitmap.CompressFormat.JPEG, 55, out)
                val bytes = out.toByteArray(); val hsh = bytes.contentHashCode()
                if (hsh != lastHash || now - lastSent > 3000) { if (LinkService.sendFrame(bytes)) { lastHash = hsh; lastSent = now } }
                if (crop !== bmp) crop.recycle(); bmp.recycle()
            } finally { img.close() }
        }, h)
    }

    override fun onDestroy() {
        running = false; me = null
        runCatching { display?.release(); reader?.close(); projection?.stop() }
        thread?.quitSafely()
        LinkService.send(JSONObject().put("op", "screen.state").put("state", "stopped"))
        super.onDestroy()
    }

    companion object {
        @Volatile var running = false
        @Volatile private var me: ScreenShareService? = null
        @Volatile var maxSide = 720; @Volatile var fps = 5
        fun stop(ctx: Context) { if (running) ctx.stopService(Intent(ctx, ScreenShareService::class.java)) }
        fun quality(max: Int, f: Int) {
            maxSide = max.coerceIn(360, 1440); fps = f.coerceIn(1, 15)
            me?.let { s -> s.thread?.let { t -> Handler(t.looper).post { if (s.projection != null) runCatching { s.start(Handler(t.looper)) } } } }
        }
    }
}
