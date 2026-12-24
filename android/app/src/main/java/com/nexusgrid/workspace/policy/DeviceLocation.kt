package com.nexusgrid.workspace.policy

import android.Manifest
import android.annotation.SuppressLint
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.os.Build
import androidx.core.content.ContextCompat
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume

/** Device location sharing with IT: only when the dashboard policy turns it on, always with an on-screen notice. */
object DeviceLocation {
    fun permitted(ctx: Context) = ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
        ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

    fun backgroundPermitted(ctx: Context) = Build.VERSION.SDK_INT < 29 ||
        ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED

    /** A managed device (Device Owner) grants the permissions itself; elsewhere the person is asked. */
    fun autoGrant(ctx: Context) {
        val dpm = ctx.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
        if (com.nexusgrid.workspace.BuildConfig.HMDM || !dpm.isDeviceOwnerApp(ctx.packageName)) return
        val admin = ComponentName(ctx, NexusDeviceAdminReceiver::class.java)
        listOfNotNull(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION, if (Build.VERSION.SDK_INT >= 29) Manifest.permission.ACCESS_BACKGROUND_LOCATION else null,
            if (Build.VERSION.SDK_INT >= 33) Manifest.permission.POST_NOTIFICATIONS else null)
            .forEach { runCatching { dpm.setPermissionGrantState(admin, ctx.packageName, it, DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED) } }
    }

    @SuppressLint("MissingPermission")
    suspend fun current(ctx: Context): JSONObject? {
        if (!permitted(ctx)) return null
        val lm = ctx.getSystemService(Context.LOCATION_SERVICE) as LocationManager
        val providers = lm.getProviders(true)
        var best: Location? = null
        if (Build.VERSION.SDK_INT >= 30) {
            val p = listOf(LocationManager.FUSED_PROVIDER, LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER).firstOrNull { it in providers }
            if (p != null) best = withTimeoutOrNull(25_000) {
                suspendCancellableCoroutine { c ->
                    val signal = android.os.CancellationSignal()
                    c.invokeOnCancellation { signal.cancel() }
                    lm.getCurrentLocation(p, signal, ContextCompat.getMainExecutor(ctx)) { l -> if (c.isActive) c.resume(l) }
                }
            }
        }
        if (best == null) best = providers.mapNotNull { runCatching { lm.getLastKnownLocation(it) }.getOrNull() }.maxByOrNull { it.time }
        val l = best ?: return null
        return JSONObject().put("lat", l.latitude).put("lon", l.longitude).put("acc", l.accuracy.toDouble()).put("t", l.time / 1000)
    }

    /** Background reports (Android allows every 15 minutes at most for periodic work). */
    fun schedule(ctx: Context, on: Boolean, minutes: Int) {
        val wm = WorkManager.getInstance(ctx)
        if (!on) { wm.cancelUniqueWork("nexus-location"); return }
        val req = PeriodicWorkRequestBuilder<LocationWorker>(minutes.coerceAtLeast(15).toLong(), TimeUnit.MINUTES).build()
        wm.enqueueUniquePeriodicWork("nexus-location", ExistingPeriodicWorkPolicy.UPDATE, req)
    }
}

class LocationWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {
    /** Watchdog (every 15 min): keeps the tracking service running; if Android refuses to start it, records one fix itself. */
    override suspend fun doWork(): Result {
        val ctx = applicationContext
        Policy.sync()
        if (!Policy.state.value.trackLocation) return Result.success()
        LocationTracker.apply(ctx)
        if (!LocationTracker.running) DeviceLocation.current(ctx)?.let { LocationTracker.record(ctx, it.put("t", it.optLong("t").toDouble())) }
        LocationTracker.upload(ctx)
        return Result.success()
    }
}
