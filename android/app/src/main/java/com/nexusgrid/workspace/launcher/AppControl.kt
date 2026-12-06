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
        val needRemove = s.appRules.filterValues { it == "remove" }.keys.any { installed(ctx, it) }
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
            else if (r.url.startsWith("https://")) runCatching { silentInstall(ctx, r.url) }
        }
        // apps IT removed
        s.appRules.filterValues { it == "remove" }.keys.filter { installed(ctx, it) }.forEach { pkg ->
            runCatching { d.setUninstallBlocked(a, pkg, false); pm(ctx).packageInstaller.uninstall(pkg, statusIntent(ctx).intentSender) }
        }
    }

    private fun statusIntent(ctx: Context) = PendingIntent.getBroadcast(ctx, 0, Intent(ctx, InstallStatusReceiver::class.java),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE)

    private suspend fun silentInstall(ctx: Context, url: String) = withContext(Dispatchers.IO) {
        val body = Net.client.newCall(Request.Builder().url(url).build()).execute().use { r -> if (!r.isSuccessful) error("download ${r.code}"); r.body.bytes() }
        val inst = pm(ctx).packageInstaller
        val id = inst.createSession(PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL))
        inst.openSession(id).use { s ->
            s.openWrite("app.apk", 0, body.size.toLong()).use { out -> out.write(body); s.fsync(out) }
            s.commit(statusIntent(ctx).intentSender)
        }
    }

    /** "Install" asked from the dashboard page: silent on a managed device, otherwise the APK link or the Play Store page. */
    suspend fun install(ctx: Context, pkg: String, url: String) {
        if (owner(ctx) && url.startsWith("https://")) { silentInstall(ctx, url); return }
        val target = if (url.startsWith("https://")) Uri.parse(url) else Uri.parse("market://details?id=$pkg")
        withContext(Dispatchers.Main) {
            runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, target).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                .onFailure { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=$pkg")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
        }
    }

    fun uninstall(ctx: Context, pkg: String) {
        if (owner(ctx)) runCatching { dpm(ctx).setUninstallBlocked(admin(ctx), pkg, false); pm(ctx).packageInstaller.uninstall(pkg, statusIntent(ctx).intentSender); return }
        ctx.startActivity(Intent(Intent.ACTION_DELETE, Uri.parse("package:$pkg")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
}

/** Install/uninstall results. If Android still wants the person to confirm (not Device Owner), show that screen. */
class InstallStatusReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        if (i.getIntExtra(PackageInstaller.EXTRA_STATUS, -999) == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            @Suppress("DEPRECATION") val confirm = if (android.os.Build.VERSION.SDK_INT >= 33) i.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java) else i.getParcelableExtra(Intent.EXTRA_INTENT)
            confirm?.let { c.startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
        }
    }
}
