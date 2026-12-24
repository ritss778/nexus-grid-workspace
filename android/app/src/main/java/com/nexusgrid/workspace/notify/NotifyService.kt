package com.nexusgrid.workspace.notify

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.speech.tts.TextToSpeech
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.app.ServiceCompat
import com.nexusgrid.workspace.MainActivity
import com.nexusgrid.workspace.R
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.SecureStore
import com.nexusgrid.workspace.data.objs
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.util.Locale
import java.util.concurrent.TimeUnit

/** A call that rings: what the call screen and the notification show. */
data class Ring(val id: String, val name: String, val text: String, val sub: String, val group: String, val video: Boolean, val link: String, val test: Boolean)

/**
 * The person's notifications on this phone: calls, meetings, messages, notices and alerts, without Google's push service.
 * One WebSocket to the dashboard (/app/api/launcher/v2/notify) with a token that can only listen and decline a call. The token is made once
 * after sign-in and removed on sign-out. When somebody calls, the phone rings and KILO says who it is (not on silent, vibrate or Do Not Disturb).
 */
class NotifyService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    @Volatile private var ws: WebSocket? = null
    @Volatile private var kick = CompletableDeferred<Unit>()
    @Volatile private var ringJob: Job? = null
    private var tts: TextToSpeech? = null
    @Volatile private var ttsOk = false
    @Volatile private var tone: android.media.Ringtone? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        instance = this
        channels(this)
        val n = NotificationCompat.Builder(this, CH_LINK).setSmallIcon(R.drawable.ic_stat_nexus).setContentTitle("KILO-Workspace").setContentText("Ready for calls and messages")
            .setOngoing(true).setPriority(NotificationCompat.PRIORITY_MIN).setContentIntent(open(this, "/", 0)).build()
        ServiceCompat.startForeground(this, 43, n, if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0)
        tts = TextToSpeech(this) { ok -> ttsOk = ok == TextToSpeech.SUCCESS && (tts?.setLanguage(Locale.UK) ?: -2) >= 0 }
        scope.launch { run() }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int { kick.complete(Unit); return START_STICKY }

    override fun onDestroy() {
        instance = null; stopRing(); runCatching { ws?.close(1000, "bye") }; runCatching { tts?.shutdown() }; scope.cancel()
        super.onDestroy()
    }

    private suspend fun run() {
        var backoff = 2_000L
        val client = Net.client.newBuilder().cookieJar(okhttp3.CookieJar.NO_COOKIES).pingInterval(50, TimeUnit.SECONDS).readTimeout(0, TimeUnit.MILLISECONDS).build()
        while (scope.isActive) {
            val tok = store(this).get("token") ?: break
            val closed = CompletableDeferred<Unit>(); var refused = 0
            ws = client.newWebSocket(Request.Builder().url("${Net.BASE}/app/api/launcher/v2/notify").header("X-Notify-Token", tok).build(), object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) { backoff = 2_000L; webSocket.send(JSONObject().put("since", last()).toString()) }
                override fun onMessage(webSocket: WebSocket, text: String) { awake { runCatching { got(JSONObject(text)) } } }
                override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { if (code == 4401) refused = 401; webSocket.close(1000, null) }
                override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { closed.complete(Unit) }
                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { response?.code?.let { refused = it }; closed.complete(Unit) }
            })
            closed.await()
            // the token was removed (device removed on the website, account locked): the server answers 403 to it. Ask again after sign-in.
            if (refused == 401 || refused == 403) { fails++; if (fails >= 3) { store(this).put("token", null); store(this).put("user", null); break }; backoff = 60_000L } else fails = 0
            kick = CompletableDeferred(); withTimeoutOrNull(backoff) { kick.await() }
            backoff = (backoff * 2).coerceAtMost(60_000L)
        }
        stopSelf()
    }
    private var fails = 0

    /** The phone may be asleep: keep it awake for the moment it takes to show this. */
    private inline fun awake(f: () -> Unit) {
        val w = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "nexus:notify").apply { setReferenceCounted(false) }
        w.acquire(15_000); try { f() } finally { if (ringing.value == null) runCatching { w.release() } }      // a ringing call keeps it for its first seconds
    }

    private fun prefs() = getSharedPreferences("nexus_notify_state", 0)
    private fun last() = prefs().getLong("last", 0)

    private fun got(o: JSONObject) {
        fails = 0
        if (o.optString("kind") == "hello") {
            o.optJSONArray("missed")?.objs()?.forEach { show(it) }
            prefs().edit().putLong("last", o.optLong("id")).apply(); return
        }
        if (o.optLong("id") > last()) prefs().edit().putLong("last", o.optLong("id")).apply()
        show(o)
    }

    private fun show(o: JSONObject) {
        val nm = getSystemService(NotificationManager::class.java); val tag = o.optString("tag", "nexus"); val title = o.optString("title")
        when (o.optString("kind")) {
            "call" -> ring(Ring(o.optString("call_id"), o.optString("name", "Somebody"), title, o.optString("body"), o.optString("group"), o.optString("media") == "video", o.optString("link", "/chat"), o.optBoolean("test")), o.optString("say", title))
            "call_end" -> if (ringing.value?.id == o.optString("call_id")) stopRing()
            else -> {
                if (title.isBlank()) return
                val body = o.optString("body"); val hot = o.optString("kind") == "message" || o.optString("sev") == "critical" || o.optString("sub") == "meeting.soon"
                nm.notify(tag, 1, NotificationCompat.Builder(this, if (o.optString("kind") == "message") CH_MSG else if (hot) CH_HOT else CH_NOTE).setSmallIcon(R.drawable.ic_stat_nexus).setContentTitle(title).setContentText(body)
                    .setStyle(NotificationCompat.BigTextStyle().bigText(body)).setAutoCancel(true).setWhen(o.optLong("at", System.currentTimeMillis())).setShowWhen(true)
                    .setPriority(if (hot) NotificationCompat.PRIORITY_HIGH else NotificationCompat.PRIORITY_DEFAULT)
                    .setCategory(if (o.optString("kind") == "message") NotificationCompat.CATEGORY_MESSAGE else NotificationCompat.CATEGORY_STATUS)
                    .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setContentIntent(open(this, o.optString("link", "/inbox"), tag.hashCode())).build())
                o.optString("say").takeIf { it.isNotBlank() && loud() }?.let { say(it) }
            }
        }
    }

    // ------------------------------------------------------------------ a call
    /** Ringer on and no Do Not Disturb. */
    private fun loud() = getSystemService(AudioManager::class.java).ringerMode == AudioManager.RINGER_MODE_NORMAL &&
        getSystemService(NotificationManager::class.java).currentInterruptionFilter.let { it == NotificationManager.INTERRUPTION_FILTER_ALL || it == NotificationManager.INTERRUPTION_FILTER_UNKNOWN }

    private fun ring(r: Ring, words: String) {
        if (ringing.value != null) return                                   // one call at a time; the other one shows as missed in the chat
        ringing.value = r
        val full = PendingIntent.getActivity(this, 7, Intent(this, CallActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val who = Person.Builder().setName(if (r.group.isNotBlank()) "${r.name} · ${r.group}" else r.name).setImportant(true).build()
        val no = PendingIntent.getBroadcast(this, 8, Intent(this, CallReceiver::class.java).setAction("decline").putExtra("id", r.id), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val n = NotificationCompat.Builder(this, CH_CALL).setSmallIcon(R.drawable.ic_stat_nexus).setContentTitle(r.text).setContentText("KILO: ${r.text}")
            .setCategory(NotificationCompat.CATEGORY_CALL).setPriority(NotificationCompat.PRIORITY_MAX).setOngoing(true).setFullScreenIntent(full, true).setContentIntent(full).setTimeoutAfter(RING_MS)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC).setStyle(NotificationCompat.CallStyle.forIncomingCall(who, no, answer(this, r)).setIsVideo(r.video)).build()
        getSystemService(NotificationManager::class.java).notify(CALL, n)
        ringJob = scope.launch {
            val vib = getSystemService(Vibrator::class.java); val am = getSystemService(AudioManager::class.java)
            withTimeoutOrNull(RING_MS) {
                while (isActive) {                                           // ring, then KILO says who, again and again
                    val quiet = getSystemService(NotificationManager::class.java).currentInterruptionFilter.let { it > NotificationManager.INTERRUPTION_FILTER_ALL }
                    if (am.ringerMode != AudioManager.RINGER_MODE_SILENT && !quiet) runCatching { vib.vibrate(VibrationEffect.createWaveform(longArrayOf(0, 600, 300, 600), -1)) }
                    if (loud()) {
                        val rt = runCatching { RingtoneManager.getRingtone(this@NotifyService, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)) }.getOrNull()
                        if (!isActive || ringing.value?.id != r.id) return@withTimeoutOrNull                  // answered while the sound was being opened
                        tone = rt; try { rt?.audioAttributes = SOUND; runCatching { rt?.play() }; delay(3_000) } finally { runCatching { rt?.stop() } }
                        say(words); delay(3_500)
                    } else delay(3_000)
                }
            }
            if (ringing.value?.id == r.id) stopRing()
        }
    }

    private fun say(text: String) { if (ttsOk) runCatching { tts?.setAudioAttributes(SOUND); tts?.speak(text, TextToSpeech.QUEUE_FLUSH, null, "kilo") } }

    fun stopRing() {
        ringJob?.cancel(); ringJob = null; runCatching { tone?.stop() }; tone = null; runCatching { tts?.stop() }
        runCatching { getSystemService(Vibrator::class.java).cancel() }
        getSystemService(NotificationManager::class.java).cancel(CALL)
        ringing.value = null
    }

    fun decline(id: String) { ws?.send(JSONObject().put("decline", id).toString()); stopRing() }

    companion object {
        const val CH_LINK = "nexus-ready"; const val CH_CALL = "nexus-calls"; const val CH_MSG = "nexus-messages"; const val CH_HOT = "nexus-important"; const val CH_NOTE = "nexus-notices"
        private const val CALL = 44; private const val RING_MS = 50_000L
        private val SOUND = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
        @Volatile var instance: NotifyService? = null
        val ringing = MutableStateFlow<Ring?>(null)
        private fun store(ctx: Context) = SecureStore(ctx, "nexus_notify")

        fun channels(ctx: Context) {
            val nm = ctx.getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(NotificationChannel(CH_LINK, "Connection", NotificationManager.IMPORTANCE_MIN).apply { setShowBadge(false) })
            // the service plays the ringtone itself, so KILO can say the name in between
            nm.createNotificationChannel(NotificationChannel(CH_CALL, "Calls", NotificationManager.IMPORTANCE_HIGH).apply { setSound(null, null); enableVibration(false); lockscreenVisibility = android.app.Notification.VISIBILITY_PUBLIC })
            nm.createNotificationChannel(NotificationChannel(CH_MSG, "Messages", NotificationManager.IMPORTANCE_HIGH))
            nm.createNotificationChannel(NotificationChannel(CH_HOT, "Important alerts and meetings", NotificationManager.IMPORTANCE_HIGH))
            nm.createNotificationChannel(NotificationChannel(CH_NOTE, "Notices", NotificationManager.IMPORTANCE_DEFAULT))
        }

        fun allowed(ctx: Context) = Build.VERSION.SDK_INT < 33 || ctx.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

        /** Android may cut the connection of a sleeping phone unless NEXUS-GRID is excepted from battery saving. */
        fun unrestricted(ctx: Context) = ctx.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(ctx.packageName)

        private fun open(ctx: Context, link: String, req: Int): PendingIntent = PendingIntent.getActivity(ctx, req,
            Intent(ctx, MainActivity::class.java).setAction("nexus.open").putExtra("path", link).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

        fun answerIntent(ctx: Context, r: Ring): Intent = Intent(ctx, AnswerActivity::class.java).putExtra("id", r.id).putExtra("link", r.link).putExtra("test", r.test).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        private fun answer(ctx: Context, r: Ring): PendingIntent = PendingIntent.getActivity(ctx, 9, answerIntent(ctx, r), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

        /** Run while this phone has a token and may show notifications. */
        fun apply(ctx: Context) {
            if (store(ctx).get("token") != null && allowed(ctx)) runCatching { ctx.startForegroundService(Intent(ctx, NotifyService::class.java)) }
        }

        /** After sign-in: get this phone its own token (a new one when somebody else signed in). */
        suspend fun register(ctx: Context, username: String) {
            val s = store(ctx)
            if (s.get("token") != null && s.get("user") == username) { apply(ctx); return }
            runCatching {
                val o = Net.post("/app/api/notify/phone", JSONObject().put("name", "${Build.MANUFACTURER.replaceFirstChar { it.uppercase() }} ${Build.MODEL}".take(120)).put("old", s.get("token") ?: ""))
                s.put("token", o.getString("token")); s.put("user", username)
                ctx.getSharedPreferences("nexus_notify_state", 0).edit().remove("last").apply()
                instance?.let { runCatching { it.ws?.close(1000, "new") } }
                apply(ctx)
            }
        }

        /** Signed out on purpose: nothing of this person shows up on the phone any more. */
        fun forget(ctx: Context) {
            val s = store(ctx); val tok = s.get("token"); s.put("token", null); s.put("user", null)
            ctx.stopService(Intent(ctx, NotifyService::class.java)); ctx.getSystemService(NotificationManager::class.java).cancelAll()
            if (tok != null) CoroutineScope(Dispatchers.IO).launch { runCatching { Net.client.newCall(Request.Builder().url("${Net.BASE}/app/api/launcher/v2/notify").header("X-Notify-Token", tok).delete().build()).execute().close() } }
        }
    }
}

/** Decline in the notification. */
class CallReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) { if (intent.action == "decline") NotifyService.instance?.decline(intent.getStringExtra("id") ?: "") }
}

/** After a restart or an update of the app. */
class NotifyStart : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) { if (intent.action == Intent.ACTION_BOOT_COMPLETED || intent.action == Intent.ACTION_MY_PACKAGE_REPLACED) NotifyService.apply(ctx) }
}

/** Answer: the call opens in the phone's browser, which asks for the microphone itself. The app needs no microphone or camera permission. */
class AnswerActivity : android.app.Activity() {
    override fun onCreate(b: android.os.Bundle?) {
        super.onCreate(b)
        NotifyService.instance?.stopRing()
        val link = intent.getStringExtra("link").orEmpty()
        if (!intent.getBooleanExtra("test", false) && link.startsWith("/") && !link.startsWith("//")) {
            val url = Uri.parse(Net.BASE + link)
            val go = { runCatching { androidx.browser.customtabs.CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(this, url) }.onFailure { runCatching { startActivity(Intent(Intent.ACTION_VIEW, url)) } }; finish() }
            val km = getSystemService(android.app.KeyguardManager::class.java)
            if (km.isKeyguardLocked) { setShowWhenLocked(true); km.requestDismissKeyguard(this, object : android.app.KeyguardManager.KeyguardDismissCallback() {
                override fun onDismissSucceeded() { go() }
                override fun onDismissCancelled() { finish() }
                override fun onDismissError() { go() }
            }) } else go()
        } else finish()
    }
}
