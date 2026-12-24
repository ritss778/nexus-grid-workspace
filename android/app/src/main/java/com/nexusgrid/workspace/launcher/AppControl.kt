package com.nexusgrid.workspace.launcher

import android.app.PendingIntent
import android.app.admin.DevicePolicyManager
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import android.util.Base64
import androidx.core.graphics.drawable.toBitmap
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.policy.NexusDeviceAdminReceiver
import com.nexusgrid.workspace.policy.PolicyState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream

/**
 * IT's control over apps: which apps are shown, blocked or removed and which must be installed.
 * Everywhere: NEXUS-GRID's own screens obey the rules (hidden apps are not listed, blocked apps do not open).
 * Device Owner (managed device): blocked apps are suspended system-wide, required apps cannot be uninstalled,
 * "remove" uninstalls silently and required apps with an https APK link install silently.
 */
object AppControl {
    /** True while NEXUS-GRID itself is installing / removing an app IT asked for (install & uninstall restrictions wait). */
    @Volatile var busy = false
    private fun pm(ctx: Context) = ctx.packageManager
    private val iconCache = HashMap<String, String>()

    fun launchable(ctx: Context): List<String> =
        pm(ctx).queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), PackageManager.MATCH_ALL)
            .map { it.activityInfo.packageName }.filter { it != ctx.packageName }.distinct()

    /** Installed apps reported to the dashboard: everything with an icon plus every app the user installed. */
    fun inventory(ctx: Context): JSONArray {
        val p = pm(ctx)
        val launch = launchable(ctx).toSet()
        val arr = JSONArray()
        p.getInstalledApplications(PackageManager.GET_META_DATA).filter { it.packageName != ctx.packageName && (it.packageName in launch || it.flags and ApplicationInfo.FLAG_SYSTEM == 0) }
            .sortedBy { it.packageName }.forEach { ai ->
                val v = runCatching { p.getPackageInfo(ai.packageName, 0).versionName }.getOrNull() ?: ""
                arr.put(JSONObject().put("pkg", ai.packageName).put("label", ai.loadLabel(p).toString()).put("version", v).put("system", ai.flags and ApplicationInfo.FLAG_SYSTEM != 0))
            }
        return arr
    }

    fun iconDataUrl(ctx: Context, pkg: String): String = iconCache.getOrPut(pkg) {
        runCatching {
            val bmp = pm(ctx).getApplicationIcon(pkg).toBitmap(96, 96)
            val out = ByteArrayOutputStream(); bmp.compress(Bitmap.CompressFormat.PNG, 100, out)
            "data:image/png;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
        }.getOrDefault("")
    }

    fun installed(ctx: Context, pkg: String) = runCatching { pm(ctx).getPackageInfo(pkg, 0) }.isSuccess

    fun open(ctx: Context, pkg: String, state: PolicyState): String? {
        when (state.appState(pkg)) { "block" -> return "This app is blocked on this device by IT."; "remove", "hide" -> return "This app is not available on this device." }
        val i = pm(ctx).getLaunchIntentForPackage(pkg) ?: return "This app can't be opened."
        ctx.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); return null
    }

    private fun dpm(ctx: Context) = ctx.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
    private fun admin(ctx: Context) = ComponentName(ctx, NexusDeviceAdminReceiver::class.java)
    private fun owner(ctx: Context) = !com.nexusgrid.workspace.BuildConfig.HMDM && dpm(ctx).isDeviceOwnerApp(ctx.packageName)

    /** Apply the rules at system level (Device Owner only); called after every policy sync. */
    suspend fun enforce(ctx: Context, s: PolicyState) = withContext(Dispatchers.IO) {
        if (com.nexusgrid.workspace.BuildConfig.HMDM || !owner(ctx)) return@withContext      // Headwind build: Headwind installs/removes apps
        val d = dpm(ctx); val a = admin(ctx)
        val needInstall = s.required.any { !installed(ctx, it.pkg) && it.url.startsWith("https://") }
        val gone = s.appRules.filterValues { it == "remove" }.keys.filter { it != ctx.packageName && installed(ctx, it) }; val needRemove = gone.isNotEmpty()
        busy = needInstall || needRemove
        if (busy) {
            runCatching { d.clearUserRestriction(a, android.os.UserManager.DISALLOW_INSTALL_APPS) }
            runCatching { d.clearUserRestriction(a, android.os.UserManager.DISALLOW_UNINSTALL_APPS) }
        }
        val prefs = ctx.getSharedPreferences("appcontrol", 0)
        val userApps = pm(ctx).getInstalledApplications(0).filter { it.flags and ApplicationInfo.FLAG_SYSTEM == 0 && it.packageName != ctx.packageName }.map { it.packageName }
        val launch = launchable(ctx)
        // blocked = explicitly blocked, plus (allow-list mode) user-installed apps that are not shown
        val block = (launch + userApps).distinct().filter { pkg -> val st = s.appState(pkg); st == "block" || (s.appMode == "allowlist" && st == "hide" && pkg in userApps) }
        val before = prefs.getStringSet("suspended", emptySet())!!
        runCatching { val lift = (before - block.toSet()).toTypedArray(); if (lift.isNotEmpty()) d.setPackagesSuspended(a, lift, false) }
        val failed = runCatching { d.setPackagesSuspended(a, block.toTypedArray(), true).toSet() }.getOrDefault(emptySet())
        prefs.edit().putStringSet("suspended", (block.toSet() - failed)).apply()
        // required apps can't be uninstalled; missing ones with an APK link are installed silently
        s.required.forEach { r ->
            if (installed(ctx, r.pkg)) runCatching { d.setUninstallBlocked(a, r.pkg, true) }
            else if (r.url.startsWith("https://")) runCatching { silentInstall(ctx, r.url, r.pkg) }.onFailure { busy = false; android.util.Log.w("NexusApps", "${r.pkg}: ${it.message}") }
        }
        // apps IT removed
        gone.forEach { pkg ->
            runCatching { d.setUninstallBlocked(a, pkg, false); pm(ctx).packageInstaller.uninstall(pkg, statusIntent(ctx).intentSender) }.onFailure { busy = false }
        }
    }

    /** our own update on a managed phone: the "no new apps" rule waits until it is in (the next policy sync closes the door again). */
    fun openDoor(ctx: Context) {
        if (!owner(ctx)) return
        busy = true; runCatching { dpm(ctx).clearUserRestriction(admin(ctx), android.os.UserManager.DISALLOW_INSTALL_APPS) }
    }

    private fun statusIntent(ctx: Context) = PendingIntent.getBroadcast(ctx, 0, Intent(ctx, InstallStatusReceiver::class.java),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE)

    /** The download goes to a file (never whole in memory) and must be the app IT named. */
    private suspend fun silentInstall(ctx: Context, url: String, pkg: String) = withContext(Dispatchers.IO) {
        val f = java.io.File(ctx.cacheDir, "it-${pkg.hashCode()}.apk")
        try {
            Net.client.newBuilder().followRedirects(true).followSslRedirects(false).build().newCall(Request.Builder().url(url).build()).execute().use { r ->
                if (!r.isSuccessful) error("download ${r.code}")
                f.outputStream().use { out -> r.body.byteStream().use { i -> val b = ByteArray(1 shl 16); var n = 0L; while (true) { val k = i.read(b); if (k < 0) break; n += k; if (n > MAX_APK) error("too large"); out.write(b, 0, k) } } }
            }
            if (pm(ctx).getPackageArchiveInfo(f.path, 0)?.packageName != pkg) error("the file behind the link is not $pkg")
            val inst = pm(ctx).packageInstaller
            val id = inst.createSession(PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply { setAppPackageName(pkg); setSize(f.length()) })
            runCatching { inst.openSession(id).use { s ->
                s.openWrite("app.apk", 0, f.length()).use { out -> f.inputStream().use { it.copyTo(out, 1 shl 16) }; s.fsync(out) }
                s.commit(statusIntent(ctx).intentSender)
            } }.onFailure { runCatching { inst.abandonSession(id) }; throw it }
        } finally { f.delete() }
    }
    private const val MAX_APK = 1_500_000_000L

    /** "Install" asked from the dashboard page: silent on a managed device, otherwise the APK link or the Play Store page. */
    suspend fun install(ctx: Context, pkg: String, url: String) {
        if (owner(ctx) && url.startsWith("https://")) { silentInstall(ctx, url, pkg); return }
        val target = if (url.startsWith("https://")) Uri.parse(url) else Uri.parse("market://details?id=$pkg")
        withContext(Dispatchers.Main) {
            runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, target).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                .onFailure { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=$pkg")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
        }
    }

    fun uninstall(ctx: Context, pkg: String, store: String = "") {
        if (owner(ctx)) runCatching {
            dpm(ctx).setUninstallBlocked(admin(ctx), pkg, false)
            if (store != "") { busy = true; dpm(ctx).clearUserRestriction(admin(ctx), android.os.UserManager.DISALLOW_UNINSTALL_APPS) }
            val answer = if (store == "") statusIntent(ctx) else PendingIntent.getBroadcast(ctx, pkg.hashCode(), Intent(ctx, InstallStatusReceiver::class.java).putExtra("store", pkg).putExtra("name", store).putExtra("removed", true), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE)
            pm(ctx).packageInstaller.uninstall(pkg, answer.intentSender); return }.onFailure { busy = false }
        ctx.startActivity(Intent(Intent.ACTION_DELETE, Uri.parse("package:$pkg")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
}

/** Install/uninstall results. If Android still wants the person to confirm (not Device Owner), show that screen. */
class InstallStatusReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        val st = i.getIntExtra(PackageInstaller.EXTRA_STATUS, -999)
        if (st != PackageInstaller.STATUS_PENDING_USER_ACTION) AppControl.busy = false          // done or failed: the next policy sync closes the door again
        if (i.getBooleanExtra("self", false)) com.nexusgrid.workspace.data.Updater.result(i.getIntExtra(PackageInstaller.EXTRA_STATUS, -999))
        i.getStringExtra("store")?.let { com.nexusgrid.workspace.data.KiloStore.result(c.applicationContext, it, i.getStringExtra("name") ?: it, i.getBooleanExtra("removed", false), i.getIntExtra(PackageInstaller.EXTRA_STATUS, -999)) }
        if (i.getIntExtra(PackageInstaller.EXTRA_STATUS, -999) == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            @Suppress("DEPRECATION") val confirm = if (android.os.Build.VERSION.SDK_INT >= 33) i.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java) else i.getParcelableExtra(Intent.EXTRA_INTENT)
            confirm?.let { c.startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
        }
    }
}
