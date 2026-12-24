package com.nexusgrid.workspace.data

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.provider.Settings
import com.nexusgrid.workspace.BuildConfig
import com.nexusgrid.workspace.launcher.AppControl
import com.nexusgrid.workspace.launcher.InstallStatusReceiver
import com.nexusgrid.workspace.policy.Policy
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest

/**
 * KILO Store on this phone: company apps IT put into NEXUS-GRID's repository folder. The APK comes from the dashboard over the signed-in connection;
 * its checksum, package and version are checked here before Android's own installer gets it. Managed phones install without a question.
 */
object KiloStore {
    data class Job(val step: String = "", val percent: Int = 0, val error: String = "")
    /** What is going on, by package name. */
    val jobs = MutableStateFlow<Map<String, Job>>(emptyMap())
    /** Goes up whenever something was installed or removed, so that the screen looks again. */
    val changed = MutableStateFlow(0)
    /** Packages installed from the store: they stay usable on phones that only show listed apps. */
    @Volatile var mine: Set<String> = emptySet(); private set
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val one = Mutex()

    fun init(ctx: Context) { mine = ctx.getSharedPreferences("kilo_store", 0).getStringSet("mine", emptySet())!!.toSet() }
    private fun keep(ctx: Context, set: Set<String>) { mine = set; ctx.getSharedPreferences("kilo_store", 0).edit().putStringSet("mine", set).apply() }
    private fun set(pkg: String, j: Job?) = jobs.update { if (j == null) it - pkg else it + (pkg to j) }

    /** version code and name of an installed app, or null */
    @Suppress("DEPRECATION")
    fun installed(ctx: Context, pkg: String): Pair<Long, String>? = runCatching { ctx.packageManager.getPackageInfo(pkg, 0).let { (if (Build.VERSION.SDK_INT >= 28) it.longVersionCode else it.versionCode.toLong()) to (it.versionName ?: "") } }.getOrNull()

    /** "" when this phone can run it, else why not. */
    fun fits(a: JSONObject): String {
        val abis = a.optString("abis").split(' ').filter { it.isNotBlank() }
        return when { a.optInt("min_sdk") > Build.VERSION.SDK_INT -> "Needs a newer Android version."; abis.isNotEmpty() && abis.none { it in Build.SUPPORTED_ABIS } -> "Not made for this phone."; else -> "" }
    }

    fun install(ctx: Context, a: JSONObject) {
        val app = ctx.applicationContext; val pkg = a.optString("package"); val name = a.optString("name")
        if (!Updater.allowed(app)) { runCatching { ctx.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${ctx.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }; return }
        if (jobs.value[pkg]?.step?.isNotEmpty() == true) return
        set(pkg, Job("Waiting"))
        scope.launch {
            one.withLock {
                val f = File(File(app.cacheDir, "store").apply { mkdirs() }, "${a.optInt("id")}.apk")
                try {
                    val size = a.optLong("size"); val sha = a.optString("sha256")
                    if (app.cacheDir.usableSpace < size * 3) throw Problem("There is not enough free space on this phone.")
                    set(pkg, Job("Downloading")); val d = MessageDigest.getInstance("SHA-256")
                    Net.client.newCall(Request.Builder().url("${Net.BASE}/app/api/store/${a.optInt("id")}/file").build()).execute().use { r ->
                        if (r.code != 200) throw Problem(if (r.code == 404) "This app is no longer offered." else "The download did not start. Try again.")
                        f.outputStream().use { out -> r.body.byteStream().use { i ->
                            val b = ByteArray(1 shl 16); var n = 0L; var shown = -1
                            while (true) { val k = i.read(b); if (k < 0) break; out.write(b, 0, k); d.update(b, 0, k); n += k; if (n > size) throw Problem("The download is not the file that was published.")
                                val p = (n * 100 / size.coerceAtLeast(1)).toInt(); if (p != shown) { shown = p; set(pkg, Job("Downloading", p)) } } } }
                    }
                    if (d.digest().joinToString("") { "%02x".format(it) } != sha) throw Problem("The download arrived damaged. Try again.")
                    val p = app.packageManager.getPackageArchiveInfo(f.path, 0)
                    if (p == null || p.packageName != pkg || pkg == app.packageName) throw Problem("This file is not the app it should be. Tell IT.")
                    set(pkg, Job("Installing")); AppControl.openDoor(app)
                    val pi = app.packageManager.packageInstaller
                    pi.mySessions.filter { it.appPackageName == pkg }.forEach { s -> runCatching { pi.abandonSession(s.sessionId) } }
                    val sp = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply { setAppPackageName(pkg); setSize(f.length()); if (Build.VERSION.SDK_INT >= 31) setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED) }
                    val id = pi.createSession(sp)
                    pi.openSession(id).use { s ->
                        s.openWrite("app.apk", 0, f.length()).use { out -> f.inputStream().use { it.copyTo(out, 1 shl 16) }; s.fsync(out) }
                        s.commit(PendingIntent.getBroadcast(app, id, Intent(app, InstallStatusReceiver::class.java).putExtra("store", pkg).putExtra("name", name), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE).intentSender)
                    }
                } catch (e: Problem) { AppControl.busy = false; set(pkg, Job(error = e.message!!)) }
                catch (e: Exception) { AppControl.busy = false; android.util.Log.w("KiloStore", e); set(pkg, Job(error = "It could not be installed. Check the connection and try again.")) }
                finally { f.delete() }
            }
        }
    }
    private class Problem(m: String) : Exception(m)

    /** The installer's answer (InstallStatusReceiver). */
    fun result(ctx: Context, pkg: String, name: String, removed: Boolean, status: Int) {
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) { set(pkg, null); return }  // Android asks the person now; its answer comes here too, but only if they give one
        AppControl.busy = false; android.util.Log.i("KiloStore", "$pkg: installer answered $status")
        if (status == PackageInstaller.STATUS_SUCCESS) { keep(ctx, if (removed) mine - pkg else mine + pkg); set(pkg, null); changed.update { it + 1 }; com.nexusgrid.workspace.ui.kit.GToast.show(if (removed) "$name is removed" else "$name is installed"); return }
        set(pkg, Job(error = when (status) {
            PackageInstaller.STATUS_FAILURE_ABORTED -> ""                                      // they pressed Cancel
            PackageInstaller.STATUS_FAILURE_CONFLICT -> "Another copy of $name from a different source is on this phone. Remove it first, then install."
            PackageInstaller.STATUS_FAILURE_STORAGE -> "There is not enough free space on this phone."
            PackageInstaller.STATUS_FAILURE_INCOMPATIBLE -> "Not made for this phone."
            PackageInstaller.STATUS_FAILURE_BLOCKED -> "This phone's security settings blocked it. Ask IT."
            else -> if (removed) "It could not be removed." else "It could not be installed. Ask IT."
        }).takeIf { it.error.isNotEmpty() })
    }

    fun open(ctx: Context, pkg: String): String? {
        if (!BuildConfig.PLAIN) return AppControl.open(ctx, pkg, Policy.state.value)
        val i = ctx.packageManager.getLaunchIntentForPackage(pkg) ?: return "This app has no screen of its own to open."
        ctx.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); return null
    }
    /** Managed phones remove it here; the normal app may not remove others, so Android's own page for that app opens (Uninstall is on it). */
    fun remove(ctx: Context, pkg: String, name: String) {
        if (BuildConfig.PLAIN) { runCatching { ctx.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$pkg")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }; return }
        AppControl.uninstall(ctx, pkg, name)
    }
}
