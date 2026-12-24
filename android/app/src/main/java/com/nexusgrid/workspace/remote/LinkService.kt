package com.nexusgrid.workspace.remote

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.RingtoneManager
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import com.nexusgrid.workspace.MainActivity
import com.nexusgrid.workspace.R
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.policy.DeviceLocation
import com.nexusgrid.workspace.policy.NexusDeviceAdminReceiver
import com.nexusgrid.workspace.policy.LocationTracker
import com.nexusgrid.workspace.policy.Policy
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * The phone's live link to the dashboard: one WebSocket over HTTPS (works through Cloudflare, no extra ports).
 * IT can ask for a screen share (the phone shows Android's own consent prompt and a permanent notification while it runs),
 * ring, lock, locate, sync or message the phone. Runs as a quiet foreground service while the device is enrolled.
 */
class LinkService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var ws: WebSocket? = null
    private var loop: Job? = null
    @Volatile private var connected = false
    @Volatile private var kick = kotlinx.coroutines.CompletableDeferred<Unit>()

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        instance = this
        channel(this)
        val n = NotificationCompat.Builder(this, CH).setSmallIcon(R.drawable.ic_stat_location).setContentTitle("Managed by NEXUS-GRID IT")
            .setContentText("This device is connected to the company dashboard").setOngoing(true).setPriority(NotificationCompat.PRIORITY_MIN)
            .setContentIntent(PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)).build()
        ServiceCompat.startForeground(this, 41, n, if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0)
        loop = scope.launch { run() }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int = START_STICKY

    override fun onDestroy() {
        instance = null
        runCatching { ws?.close(1000, "bye") }
        scope.cancel()
        super.onDestroy()
    }

    private suspend fun run() {
        var backoff = 2_000L
        while (scope.isActive) {
            val tok = Policy.deviceToken()
            if (tok.isNullOrBlank()) { delay(30_000); continue }
            val closed = kotlinx.coroutines.CompletableDeferred<Unit>()
            val req = Request.Builder().url("${Net.BASE}/app/api/launcher/v2/link").header("X-Device-Id", Policy.deviceId).header("X-Device-Token", tok).build()
            val client = Net.client.newBuilder().pingInterval(25, TimeUnit.SECONDS).readTimeout(0, TimeUnit.MILLISECONDS).build()
            ws = client.newWebSocket(req, object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) { connected = true; backoff = 2_000L }
                override fun onMessage(webSocket: WebSocket, text: String) { runCatching { handle(JSONObject(text)) } }
                override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { connected = false; closed.complete(Unit) }
                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                    connected = false
                    if (response?.code == 403 || response?.code == 401) backoff = 60_000L     // not enrolled / blocked by the gateway: retry slowly
                    closed.complete(Unit)
                }
            })
            closed.await()
            ScreenShareService.stop(this)
            kick = kotlinx.coroutines.CompletableDeferred(); kotlinx.coroutines.withTimeoutOrNull(backoff) { kick.await() }; backoff = (backoff * 2).coerceAtMost(30_000L)
        }
    }

    private fun reply(id: String, ok: Boolean, msg: String = "") = send(JSONObject().put("op", "reply").put("id", id).put("ok", ok).put("message", msg))

    private fun handle(o: JSONObject) {
        val id = o.optString("id")
        when (o.optString("op")) {
            "screen.start" -> ScreenConsentActivity.ask(this, o.optString("by", "IT"), o.optBoolean("control"))
            "screen.stop" -> ScreenShareService.stop(this)
            "screen.quality" -> ScreenShareService.quality(o.optInt("max", 720), o.optInt("fps", 5))
            "input.tap", "input.swipe", "input.key", "input.text" -> {
                if (!Policy.state.value.remoteControl) return
                NexusControlService.input(o)
            }
            "cmd.sync" -> scope.launch { Policy.sync(); LocationTracker.apply(this@LinkService); reply(id, true, "Policy refreshed") }
            "cmd.locate" -> scope.launch {
                val loc = runCatching { DeviceLocation.current(this@LinkService) }.getOrNull()
                if (loc != null) { LocationTracker.record(this@LinkService, loc); LocationTracker.upload(this@LinkService); reply(id, true, "Position sent") }
                else reply(id, false, "No position (location off or no permission)")
            }
            "cmd.ring" -> { ring(); reply(id, true, "Ringing for 30 seconds") }
            "cmd.ring_stop" -> { runCatching { ringing?.stop() }; ringing = null; reply(id, true, "Stopped ringing") }
            "cmd.lock" -> {
                val dpm = getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
                if (dpm.isAdminActive(ComponentName(this, NexusDeviceAdminReceiver::class.java))) { runCatching { dpm.lockNow() }; reply(id, true, "Locked") }
                else reply(id, false, "KILO-Workspace is not a device admin on this phone")
            }
            "cmd.reboot" -> {
                val dpm = getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
                if (Policy.isDeviceOwner()) { reply(id, true, "Restarting"); runCatching { dpm.reboot(ComponentName(this, NexusDeviceAdminReceiver::class.java)) } }
                else reply(id, false, "Only managed (QR-enrolled) devices can be restarted remotely")
            }
            "cmd.info" -> scope.launch(Dispatchers.IO) {
                runCatching { RemoteOps.info(this@LinkService) }.onSuccess { send(JSONObject().put("op", "reply").put("id", id).put("ok", true).put("data", it)) }
                    .onFailure { reply(id, false, it.message ?: "Could not read device info") }
            }
            "files.list", "files.read", "files.write", "files.delete", "files.mkdir", "files.rename" -> scope.launch(Dispatchers.IO) {
                runCatching { RemoteOps.files(this@LinkService, o) }.onSuccess { send(JSONObject().put("op", "reply").put("id", id).put("ok", true).put("data", it)) }
                    .onFailure { reply(id, false, it.message ?: "File request failed") }
            }
            "cmd.message" -> { message(o.optString("by", "IT"), o.optString("text")); reply(id, true, "Shown on the phone") }
        }
    }

    @Volatile private var ringing: android.media.Ringtone? = null

    private fun ring() {
        val am = getSystemService(Context.AUDIO_SERVICE) as AudioManager
        runCatching { am.setStreamVolume(AudioManager.STREAM_ALARM, am.getStreamMaxVolume(AudioManager.STREAM_ALARM), 0) }
        runCatching { ringing?.stop() }
        val r = RingtoneManager.getRingtone(this, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)) ?: return
        ringing = r
        r.audioAttributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build()
        runCatching { r.play() }
        scope.launch { delay(30_000); runCatching { r.stop() }; if (ringing === r) ringing = null }
    }

    private fun message(by: String, text: String) {
        val nm = getSystemService(NotificationManager::class.java)
        nm.notify((System.currentTimeMillis() % 100000).toInt(), NotificationCompat.Builder(this, CH_MSG).setSmallIcon(R.drawable.ic_stat_location)
            .setContentTitle("Message from $by").setContentText(text).setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setPriority(NotificationCompat.PRIORITY_HIGH).setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(this, 1, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)).build())
    }

    companion object {
        const val CH = "nexus-link"; const val CH_MSG = "nexus-it-messages"
        @Volatile var instance: LinkService? = null

        fun channel(ctx: Context) {
            val nm = ctx.getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(NotificationChannel(CH, "Device management", NotificationManager.IMPORTANCE_MIN))
            nm.createNotificationChannel(NotificationChannel(CH_MSG, "Messages from IT", NotificationManager.IMPORTANCE_HIGH))
        }

        fun send(o: JSONObject): Boolean = instance?.ws?.send(o.toString()) ?: false
        fun sendFrame(jpeg: ByteArray): Boolean = instance?.ws?.let { w ->
            if (w.queueSize() > 1_500_000) return true          // slow network: drop this frame rather than queue up seconds of video
            w.send((byteArrayOf(1) + jpeg).toByteString())
        } ?: false

        /** IT is waiting for this phone (sync said so): reconnect now instead of after the back-off. */
        fun wake(ctx: Context) { val i = instance; if (i == null) apply(ctx) else if (!i.connected) i.kick.complete(Unit) }

        /** Start (or keep) the link while the device is enrolled; stop it otherwise. */
        fun apply(ctx: Context) {
            val want = !Policy.deviceToken().isNullOrBlank()
            if (want && instance == null) runCatching { ctx.startForegroundService(Intent(ctx, LinkService::class.java)) }
            if (!want && instance != null) ctx.stopService(Intent(ctx, LinkService::class.java))
        }
    }

    @Suppress("unused") private fun bytes(b: ByteString) = b
    @Suppress("unused") private fun note(): Notification? = null
}
