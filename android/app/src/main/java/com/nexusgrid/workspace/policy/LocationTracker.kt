package com.nexusgrid.workspace.policy

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.nexusgrid.workspace.MainActivity
import com.nexusgrid.workspace.R
import com.nexusgrid.workspace.data.AuthExpired
import com.nexusgrid.workspace.data.Net
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/*
 * Location tracking with history (Traccar-client style), only while IT has turned it on for this device.
 * - A foreground service, so Android keeps it alive; it always shows the "Location shared with IT" notification.
 * - Moving: a fix every `trackSeconds` (default 30 s) and at least every 25 m. Still: the distance filter stops the stream and a
 *   heartbeat records one fix every `locationInterval` minutes, so the map still says where the phone is.
 * - Every fix goes into a queue file first (survives no signal, flight mode, reboots); batches of up to 500 are uploaded every
 *   minute to /api/launcher/v2/locations with the device token. The server forwards them to Traccar (routes, stops, trips).
 */
class LocationTracker : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val main = Handler(Looper.getMainLooper())
    private var lm: LocationManager? = null
    private var listening = false
    private var last: Location? = null
    private var lastQueuedAt = 0L

    private val listener = LocationListener { l -> onFix(l) }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        lm = getSystemService(Context.LOCATION_SERVICE) as LocationManager
        // without the permission Android refuses this kind of service (it was taken away, then the phone restarted us)
        if (!DeviceLocation.permitted(this) || runCatching { startAsForeground() }.isFailure) stopSelf()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val s = Policy.state.value
        if (!s.trackLocation || !DeviceLocation.permitted(this)) { stopSelf(); return START_NOT_STICKY }
        listen(s.trackSeconds)
        main.removeCallbacks(heartbeat); main.postDelayed(heartbeat, 5_000)
        main.removeCallbacks(uploader); main.postDelayed(uploader, 20_000)
        running = true
        return START_STICKY
    }

    override fun onDestroy() {
        running = false
        main.removeCallbacksAndMessages(null)
        runCatching { lm?.removeUpdates(listener) }
        listening = false
        scope.launch { upload(this@LocationTracker) }.invokeOnCompletion { scope.cancel() }
        super.onDestroy()
    }

    private fun startAsForeground() {
        val nm = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CH) == null)
            nm.createNotificationChannel(NotificationChannel(CH, "Location shared with IT", NotificationManager.IMPORTANCE_LOW).apply {
                description = "Shown whenever this company device shares its location with IT"; setShowBadge(false)
            })
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val n: Notification = NotificationCompat.Builder(this, CH)
            .setSmallIcon(R.drawable.ic_stat_location).setContentTitle("Location shared with IT")
            .setContentText("This company device reports where it is, as set by IT.")
            .setOngoing(true).setOnlyAlertOnce(true).setCategory(NotificationCompat.CATEGORY_SERVICE).setContentIntent(open)
            .setPriority(NotificationCompat.PRIORITY_LOW).build()
        if (Build.VERSION.SDK_INT >= 29) startForeground(NOTE, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION) else startForeground(NOTE, n)
    }

    @SuppressLint("MissingPermission")
    private fun listen(seconds: Int) {
        val m = lm ?: return
        if (listening) runCatching { m.removeUpdates(listener) }
        val ms = seconds.coerceIn(5, 900) * 1000L
        val providers = m.getProviders(true)
        val fused = Build.VERSION.SDK_INT >= 31 && LocationManager.FUSED_PROVIDER in providers
        if (fused) runCatching { m.requestLocationUpdates(LocationManager.FUSED_PROVIDER, ms, MIN_METRES, listener, Looper.getMainLooper()) }
        else {
            if (LocationManager.GPS_PROVIDER in providers) runCatching { m.requestLocationUpdates(LocationManager.GPS_PROVIDER, ms, MIN_METRES, listener, Looper.getMainLooper()) }
            if (LocationManager.NETWORK_PROVIDER in providers) runCatching { m.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, ms, MIN_METRES, listener, Looper.getMainLooper()) }
        }
        listening = true
    }

    private fun onFix(l: Location) {
        if (l.hasAccuracy() && l.accuracy > 150) return                          // a poor network fix while GPS is warming up
        val p = last
        if (p != null) {
            // a network fix that is worse than the GPS fix we just had, a few seconds later, adds only noise
            if (l.time <= p.time) return
            if (l.time - p.time < 4_000 && l.accuracy > p.accuracy * 2) return
        }
        last = l
        queue(l)
    }

    private val heartbeat = object : Runnable {
        override fun run() {
            val s = Policy.state.value
            if (!s.trackLocation) { stopSelf(); return }
            val gap = s.locationInterval.coerceAtLeast(5) * 60_000L
            if (System.currentTimeMillis() - lastQueuedAt >= gap - 5_000) {
                scope.launch {
                    DeviceLocation.current(this@LocationTracker)?.let { o ->
                        val l = Location("heartbeat").apply { latitude = o.getDouble("lat"); longitude = o.getDouble("lon"); accuracy = o.optDouble("acc", 0.0).toFloat(); time = o.optLong("t") * 1000 }
                        if (l.time > (last?.time ?: 0)) { last = l; queue(l) }
                    }
                }
            }
            main.postDelayed(this, 60_000)
        }
    }

    private val uploader = object : Runnable {
        override fun run() {
            scope.launch { upload(this@LocationTracker) }
            main.postDelayed(this, 60_000)
        }
    }

    private fun queue(l: Location) {
        lastQueuedAt = System.currentTimeMillis()
        val bm = getSystemService(Context.BATTERY_SERVICE) as BatteryManager
        val o = JSONObject().put("t", l.time / 1000.0).put("lat", l.latitude).put("lon", l.longitude)
        if (l.hasAccuracy()) o.put("acc", l.accuracy.toDouble())
        if (l.hasSpeed()) o.put("spd", l.speed.toDouble())
        if (l.hasBearing()) o.put("brg", l.bearing.toDouble())
        if (l.hasAltitude()) o.put("alt", l.altitude)
        o.put("batt", bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)).put("chg", bm.isCharging).put("prov", l.provider ?: "")
        @Suppress("DEPRECATION") val mock = if (Build.VERSION.SDK_INT >= 31) l.isMock else l.isFromMockProvider
        if (mock) o.put("mock", true)
        scope.launch { append(this@LocationTracker, o) }
    }

    companion object {
        private const val CH = "nexus-location"
        private const val NOTE = 4711
        private const val MIN_METRES = 25f
        private const val MAX_QUEUE = 20_000
        @Volatile var running = false
        private val lock = Mutex()

        private fun file(ctx: Context) = File(ctx.filesDir, "loc-queue.jsonl")

        private suspend fun append(ctx: Context, o: JSONObject) = lock.withLock {
            val f = file(ctx)
            f.appendText(o.toString() + "\n")
            if (f.length() > 3_000_000) {                       // ~20 000 fixes: keep the newest
                val lines = f.readLines(); if (lines.size > MAX_QUEUE) f.writeText(lines.takeLast(MAX_QUEUE).joinToString("\n", postfix = "\n"))
            }
        }

        /** One fix taken outside the service (watchdog fallback when Android would not start the service). */
        suspend fun record(ctx: Context, o: JSONObject) = append(ctx, o)

        /** Sends what is queued, oldest first, 500 at a time. Safe to call from the service, the watchdog or the app. */
        suspend fun upload(ctx: Context) = lock.withLock {
            val token = Policy.deviceToken() ?: return@withLock
            val f = file(ctx)
            repeat(20) {
                if (!f.exists()) return@withLock
                val lines = f.readLines().filter { it.isNotBlank() }
                if (lines.isEmpty()) return@withLock
                val chunk = lines.take(500)
                val arr = JSONArray(); chunk.forEach { runCatching { arr.put(JSONObject(it)) } }
                val res = try {
                    Net.post("/app/api/launcher/v2/locations", JSONObject().put("device_id", Policy.deviceId).put("points", arr), mapOf("X-Device-Token" to token))
                } catch (_: AuthExpired) { return@withLock } catch (_: Exception) { return@withLock }   // offline: keep them for later
                val rest = lines.drop(chunk.size)
                if (!res.optBoolean("tracking", true)) { f.delete(); ctx.stopService(Intent(ctx, LocationTracker::class.java)); return@withLock }
                if (rest.isEmpty()) f.delete() else f.writeText(rest.joinToString("\n", postfix = "\n"))
            }
        }

        /** Start or stop to match the policy. Called after every policy sync and by the watchdog. */
        fun apply(ctx: Context) {
            val s = Policy.state.value
            val want = s.trackLocation && DeviceLocation.permitted(ctx)
            val i = Intent(ctx, LocationTracker::class.java)
            if (want) runCatching { ContextCompat.startForegroundService(ctx, i) }
            else if (running) ctx.stopService(i)
        }

        fun hasNotificationPermission(ctx: Context) = Build.VERSION.SDK_INT < 33 ||
            ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
    }
}
