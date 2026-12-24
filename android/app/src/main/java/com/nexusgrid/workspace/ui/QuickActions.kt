package com.nexusgrid.workspace.ui

import android.Manifest
import android.app.Activity
import android.app.NotificationManager
import android.app.admin.DevicePolicyManager
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.location.LocationManager
import android.media.AudioManager
import android.net.Uri
import android.net.wifi.WifiManager
import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.view.KeyEvent
import androidx.core.content.ContextCompat
import com.nexusgrid.workspace.policy.NexusDeviceAdminReceiver
import com.nexusgrid.workspace.policy.Policy
import org.json.JSONObject

/**
 * Phone quick settings used by the dashboard's own Control Centre (through the bridge) and by the native panel.
 * Tap = switch it when Android lets apps do that, otherwise open the matching system panel.
 */
object QuickActions {
    private var torchOn = false
    private var torchId: String? = null
    private var watching = false

    private fun watchTorch(ctx: Context) {
        if (watching) return
        watching = true
        val cam = ctx.getSystemService(Context.CAMERA_SERVICE) as CameraManager
        torchId = runCatching { cam.cameraIdList.firstOrNull { cam.getCameraCharacteristics(it).get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true } }.getOrNull()
        runCatching { cam.registerTorchCallback(object : CameraManager.TorchCallback() {
            override fun onTorchModeChanged(id: String, enabled: Boolean) { if (id == torchId) torchOn = enabled }
        }, Handler(Looper.getMainLooper())) }
    }

    private fun btGranted(ctx: Context) = Build.VERSION.SDK_INT < 31 || ContextCompat.checkSelfPermission(ctx, Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED

    fun state(ctx: Context): JSONObject {
        watchTorch(ctx)
        val cr = ctx.contentResolver
        val audio = ctx.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val bm = ctx.getSystemService(Context.BATTERY_SERVICE) as BatteryManager
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val dpm = ctx.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
        val pol = Policy.state.value
        val allowed = JSONObject(); pol.permissions.forEach { (k, v) -> allowed.put(k, v) }
        val controls = JSONObject(); KEYS.values.plus(listOf("qs_panel", "phone_settings", "cc_appearance", "exit_launcher", "apps_page", "app_requests")).distinct()
            .forEach { controls.put(it, pol.level(it)) }
        return JSONObject()
            .put("wifi", runCatching { (ctx.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager).isWifiEnabled }.getOrDefault(false))
            .put("bt", runCatching { btGranted(ctx) && (ctx.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager).adapter?.isEnabled == true }.getOrDefault(false))
            .put("dnd", nm.currentInterruptionFilter > NotificationManager.INTERRUPTION_FILTER_ALL)
            .put("location", runCatching { if (Build.VERSION.SDK_INT >= 28) (ctx.getSystemService(Context.LOCATION_SERVICE) as LocationManager).isLocationEnabled else true }.getOrDefault(false))
            .put("saver", (ctx.getSystemService(Context.POWER_SERVICE) as PowerManager).isPowerSaveMode)
            .put("airplane", Settings.Global.getInt(cr, Settings.Global.AIRPLANE_MODE_ON, 0) == 1)
            .put("rotate", Settings.System.getInt(cr, Settings.System.ACCELEROMETER_ROTATION, 1) == 1)
            .put("torch", torchOn).put("hasTorch", torchId != null)
            .put("battery", bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)).put("charging", bm.isCharging)
            .put("brightness", Settings.System.getInt(cr, Settings.System.SCREEN_BRIGHTNESS, 128) / 255.0)
            .put("volume", audio.getStreamVolume(AudioManager.STREAM_MUSIC).toDouble() / audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1))
            .put("music", audio.isMusicActive)
            .put("canWrite", Settings.System.canWrite(ctx)).put("dndAccess", nm.isNotificationPolicyAccessGranted)
            .put("canLock", dpm.isAdminActive(ComponentName(ctx, NexusDeviceAdminReceiver::class.java)))
            .put("kiosk", pol.kioskMode && Policy.isDeviceOwner()).put("allowed", allowed).put("controls", controls)
    }

    private fun open(ctx: Context, action: String, data: Uri? = null) =
        runCatching { ctx.startActivity(Intent(action, data).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }.isSuccess

    private fun needWrite(ctx: Context) = open(ctx, Settings.ACTION_MANAGE_WRITE_SETTINGS, Uri.parse("package:${ctx.packageName}"))

    /** Returns an error message, or null when done. [askBt] asks for the Bluetooth permission (needs the activity). */
    /** quick-settings switch -> the dashboard control that governs it */
    val KEYS = mapOf("wifi" to "qs_wifi", "bt" to "qs_bluetooth", "torch" to "qs_torch", "rotate" to "qs_rotate", "dnd" to "qs_dnd", "location" to "qs_location",
        "saver" to "qs_saver", "airplane" to "qs_airplane", "hotspot" to "qs_hotspot", "cast" to "qs_cast", "lock" to "qs_lock", "settings" to "phone_settings",
        "nfc" to "phone_settings", "display" to "phone_settings", "brightness" to "qs_brightness", "volume" to "qs_volume", "media" to "qs_media")

    private fun gate(key: String): String? {
        val pol = Policy.state.value
        val c = KEYS[key] ?: return null
        if (!pol.canChange("qs_panel") && c.startsWith("qs_")) return "Quick settings are view-only on this device."
        return when (pol.level(c)) { "change", "allow" -> null; "view" -> "View only on this device (set by IT)."; else -> "Not available on this device." }
    }

    fun toggle(ctx: Context, key: String, askBt: () -> Unit = {}): String? {
        gate(key)?.let { return it }
        val pol = Policy.state.value
        fun allowed(p: String) = pol.allows(p)
        when (key) {
            "wifi" -> if (!allowed("allow_wifi")) return "Not allowed on this device." else open(ctx, if (Build.VERSION.SDK_INT >= 29) Settings.Panel.ACTION_INTERNET_CONNECTIVITY else Settings.ACTION_WIFI_SETTINGS)
            "bt" -> {
                if (!allowed("allow_bluetooth")) return "Not allowed on this device."
                if (!btGranted(ctx)) { askBt(); return null }
                val on = runCatching { (ctx.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager).adapter?.isEnabled == true }.getOrDefault(false)
                if (!on) open(ctx, BluetoothAdapter.ACTION_REQUEST_ENABLE) else open(ctx, Settings.ACTION_BLUETOOTH_SETTINGS)
            }
            "torch" -> {
                if (!allowed("allow_flashlight")) return "Not allowed on this device."
                watchTorch(ctx)
                val id = torchId ?: return "This device has no torch."
                runCatching { (ctx.getSystemService(Context.CAMERA_SERVICE) as CameraManager).setTorchMode(id, !torchOn); torchOn = !torchOn }
            }
            "rotate" -> {
                if (!allowed("allow_rotation")) return "Not allowed on this device."
                if (!Settings.System.canWrite(ctx)) { needWrite(ctx); return null }
                val cur = Settings.System.getInt(ctx.contentResolver, Settings.System.ACCELEROMETER_ROTATION, 1)
                Settings.System.putInt(ctx.contentResolver, Settings.System.ACCELEROMETER_ROTATION, if (cur == 1) 0 else 1)
            }
            "dnd" -> {
                val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                if (!nm.isNotificationPolicyAccessGranted) open(ctx, Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS)
                else nm.setInterruptionFilter(if (nm.currentInterruptionFilter > NotificationManager.INTERRUPTION_FILTER_ALL) NotificationManager.INTERRUPTION_FILTER_ALL else NotificationManager.INTERRUPTION_FILTER_PRIORITY)
            }
            "location" -> if (!allowed("allow_location")) return "Not allowed on this device." else open(ctx, Settings.ACTION_LOCATION_SOURCE_SETTINGS)
            "saver" -> open(ctx, Settings.ACTION_BATTERY_SAVER_SETTINGS)
            "airplane" -> open(ctx, Settings.ACTION_AIRPLANE_MODE_SETTINGS)
            "hotspot" -> if (!allowed("allow_hotspot")) return "Not allowed on this device." else open(ctx, Settings.ACTION_WIRELESS_SETTINGS)
            "cast" -> open(ctx, Settings.ACTION_CAST_SETTINGS)
            "nfc" -> open(ctx, Settings.ACTION_NFC_SETTINGS)
            "display" -> open(ctx, Settings.ACTION_DISPLAY_SETTINGS)
            "settings" -> if (!allowed("allow_settings")) return "Not allowed on this device." else open(ctx, Settings.ACTION_SETTINGS)
            "lock" -> runCatching { (ctx.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager).lockNow() }.onFailure { return "Lock screen needs KILO-Workspace as device admin." }
            "write" -> needWrite(ctx)
            else -> return "Unknown switch"
        }
        return null
    }

    fun set(ctx: Context, key: String, v: Double): String? {
        gate(key)?.let { return it }
        val x = v.coerceIn(0.0, 1.0)
        when (key) {
            "brightness" -> {
                if (!Policy.state.value.allows("allow_brightness")) return "Not allowed on this device."
                if (!Settings.System.canWrite(ctx)) { needWrite(ctx); return "Allow KILO-Workspace to change system settings, then try again." }
                Settings.System.putInt(ctx.contentResolver, Settings.System.SCREEN_BRIGHTNESS_MODE, Settings.System.SCREEN_BRIGHTNESS_MODE_MANUAL)
                Settings.System.putInt(ctx.contentResolver, Settings.System.SCREEN_BRIGHTNESS, (x * 255).toInt().coerceIn(8, 255))
            }
            "volume" -> {
                if (!Policy.state.value.allows("allow_volume")) return "Not allowed on this device."
                val a = ctx.getSystemService(Context.AUDIO_SERVICE) as AudioManager
                a.setStreamVolume(AudioManager.STREAM_MUSIC, (x * a.getStreamMaxVolume(AudioManager.STREAM_MUSIC)).toInt(), 0)
            }
            else -> return "Unknown setting"
        }
        return null
    }

    fun media(ctx: Context, action: String) {
        if (gate("media") != null) return
        val code = when (action) { "prev" -> KeyEvent.KEYCODE_MEDIA_PREVIOUS; "next" -> KeyEvent.KEYCODE_MEDIA_NEXT; else -> KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE }
        val a = ctx.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val t = SystemClock.uptimeMillis()
        a.dispatchMediaKeyEvent(KeyEvent(t, t, KeyEvent.ACTION_DOWN, code, 0)); a.dispatchMediaKeyEvent(KeyEvent(t, t, KeyEvent.ACTION_UP, code, 0))
    }

    @Suppress("unused") fun activity(a: Activity) = a
}
