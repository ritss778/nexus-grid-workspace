package com.nexusgrid.workspace.remote

import android.app.ActivityManager
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.wifi.WifiManager
import android.os.BatteryManager
import android.os.Build
import android.os.Environment
import android.os.PowerManager
import android.os.StatFs
import android.os.SystemClock
import android.provider.Settings
import android.util.Base64
import androidx.core.app.NotificationCompat
import com.nexusgrid.workspace.R
import com.nexusgrid.workspace.policy.Policy
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.NetworkInterface

/** NEXUS-GRID-MDM requests from IT over the live link: full device information and the phone's shared storage (no camera, no microphone). */
object RemoteOps {
    private const val MAX_READ = 10L * 1024 * 1024

    fun info(ctx: Context): JSONObject {
        val o = JSONObject()
        o.put("manufacturer", Build.MANUFACTURER).put("model", Build.MODEL).put("device", Build.DEVICE).put("brand", Build.BRAND)
            .put("android", Build.VERSION.RELEASE).put("sdk", Build.VERSION.SDK_INT).put("security_patch", Build.VERSION.SECURITY_PATCH)
            .put("build", Build.DISPLAY).put("serial", runCatching { if (Policy.isDeviceOwner()) Build.getSerial() else "" }.getOrDefault(""))
            .put("android_id", Settings.Secure.getString(ctx.contentResolver, Settings.Secure.ANDROID_ID) ?: "")
            .put("uptime_s", SystemClock.elapsedRealtime() / 1000)
            .put("nexus_version", runCatching { ctx.packageManager.getPackageInfo(ctx.packageName, 0).versionName }.getOrDefault(""))
            .put("device_owner", Policy.isDeviceOwner()).put("kiosk", Policy.state.value.kioskMode)
            .put("control_service", NexusControlService.instance != null)
        // battery
        val b = ctx.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        if (b != null) {
            val lvl = b.getIntExtra(BatteryManager.EXTRA_LEVEL, -1); val sc = b.getIntExtra(BatteryManager.EXTRA_SCALE, 100)
            o.put("battery_pct", if (lvl >= 0) lvl * 100 / sc.coerceAtLeast(1) else -1)
                .put("charging", b.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0)
                .put("battery_temp_c", b.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, 0) / 10.0)
                .put("battery_health", when (b.getIntExtra(BatteryManager.EXTRA_HEALTH, 0)) { BatteryManager.BATTERY_HEALTH_GOOD -> "good"; BatteryManager.BATTERY_HEALTH_OVERHEAT -> "overheat"; BatteryManager.BATTERY_HEALTH_DEAD -> "dead"; else -> "unknown" })
        }
        // storage + memory
        runCatching { val s = StatFs(Environment.getDataDirectory().path); o.put("storage_total", s.totalBytes).put("storage_free", s.availableBytes) }
        runCatching {
            val mi = ActivityManager.MemoryInfo(); (ctx.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).getMemoryInfo(mi)
            o.put("ram_total", mi.totalMem).put("ram_free", mi.availMem)
        }
        // screen / power
        runCatching { val pm = ctx.getSystemService(Context.POWER_SERVICE) as PowerManager; o.put("screen_on", pm.isInteractive).put("power_saver", pm.isPowerSaveMode) }
        // network
        runCatching {
            val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            val nc = cm.getNetworkCapabilities(cm.activeNetwork)
            o.put("network", when { nc == null -> "none"; nc.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"; nc.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "mobile"; nc.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"; else -> "other" })
            @Suppress("DEPRECATION") val wi = (ctx.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager).connectionInfo
            if (wi != null) o.put("wifi_ssid", wi.ssid?.trim('"') ?: "").put("wifi_rssi", wi.rssi).put("wifi_link_mbps", wi.linkSpeed)
            o.put("wifi_on", (ctx.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager).isWifiEnabled)
        }
        runCatching {
            val ips = JSONArray()
            NetworkInterface.getNetworkInterfaces()?.toList()?.filter { it.isUp && !it.isLoopback }?.forEach { ni ->
                ni.inetAddresses.toList().filter { !it.isLinkLocalAddress }.forEach { ips.put("${ni.name} ${it.hostAddress?.substringBefore('%')}") }
            }
            o.put("ip", ips)
        }
        runCatching {
            val tm = ctx.getSystemService(Context.TELEPHONY_SERVICE) as android.telephony.TelephonyManager
            o.put("carrier", tm.networkOperatorName ?: "").put("sim_country", tm.simCountryIso ?: "").put("roaming", tm.isNetworkRoaming)
        }
        o.put("airplane", Settings.Global.getInt(ctx.contentResolver, Settings.Global.AIRPLANE_MODE_ON, 0) == 1)
            .put("bluetooth_on", runCatching { (ctx.getSystemService(Context.BLUETOOTH_SERVICE) as android.bluetooth.BluetoothManager).adapter?.isEnabled == true }.getOrDefault(false))
            .put("location_on", runCatching { (ctx.getSystemService(Context.LOCATION_SERVICE) as android.location.LocationManager).isLocationEnabled }.getOrDefault(false))
            .put("files_access", Build.VERSION.SDK_INT < 30 || Environment.isExternalStorageManager())
        val apps = ctx.packageManager.getInstalledApplications(0)
        o.put("apps_total", apps.size).put("apps_user", apps.count { (it.flags and android.content.pm.ApplicationInfo.FLAG_SYSTEM) == 0 })
        return o
    }

    private fun root(): File = Environment.getExternalStorageDirectory()

    private fun resolve(path: String): File {
        val r = root().canonicalFile
        val f = File(r, path.trimStart('/')).canonicalFile
        require(f.path == r.path || f.path.startsWith(r.path + "/")) { "Outside the phone's storage" }
        return f
    }

    private fun notice(ctx: Context, by: String) {       // the person holding the phone always knows
        runCatching {
            val nm = ctx.getSystemService(NotificationManager::class.java)
            nm.notify(7311, NotificationCompat.Builder(ctx, LinkService.CH_MSG).setSmallIcon(R.drawable.ic_stat_location)
                .setContentTitle("IT is looking at files on this phone").setContentText("$by opened the phone's storage from NEXUS-GRID-MDM")
                .setPriority(NotificationCompat.PRIORITY_DEFAULT).setAutoCancel(true).build())
        }
    }

    /** Returns the answer's data; throws with a readable message on refusal. */
    fun files(ctx: Context, o: JSONObject): JSONObject {
        require(Build.VERSION.SDK_INT < 30 || Environment.isExternalStorageManager()) { "Allow \"All files access\" for KILO-Workspace on the phone (Settings → Apps → KILO-Workspace)" }
        val f = resolve(o.optString("path"))
        val out = JSONObject()
        when (o.optString("op").removePrefix("files.")) {
            "list" -> {
                notice(ctx, o.optString("by", "IT"))
                require(f.isDirectory) { "Not a folder" }
                val arr = JSONArray()
                (f.listFiles() ?: emptyArray()).sortedWith(compareBy({ !it.isDirectory }, { it.name.lowercase() })).take(2000).forEach {
                    arr.put(JSONObject().put("name", it.name).put("dir", it.isDirectory).put("size", if (it.isFile) it.length() else 0).put("modified", it.lastModified() / 1000))
                }
                val rp = f.canonicalPath.removePrefix(root().canonicalPath).ifEmpty { "/" }
                out.put("path", rp).put("items", arr)
                runCatching { val s = StatFs(root().path); out.put("free", s.availableBytes).put("total", s.totalBytes) }
            }
            "read" -> {
                require(f.isFile) { "Not a file" }
                require(f.length() <= MAX_READ) { "File is larger than 10 MB" }
                out.put("name", f.name).put("size", f.length()).put("data", Base64.encodeToString(f.readBytes(), Base64.NO_WRAP))
            }
            "write" -> {
                require(!f.isDirectory) { "That is a folder" }
                f.parentFile?.mkdirs()
                f.writeBytes(Base64.decode(o.optString("data"), Base64.DEFAULT))
                out.put("size", f.length())
            }
            "delete" -> { require(f != root().canonicalFile) { "Will not delete the whole storage" }; require(f.deleteRecursively()) { "Could not delete" } }
            "mkdir" -> require(f.mkdirs() || f.isDirectory) { "Could not create the folder" }
            "rename" -> { val t = resolve(o.optString("to")); require(!t.exists()) { "Target exists" }; require(f.renameTo(t)) { "Could not rename" } }
            else -> throw IllegalArgumentException("Unknown file request")
        }
        return out
    }
}
