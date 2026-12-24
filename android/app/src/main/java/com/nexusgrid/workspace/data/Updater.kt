package com.nexusgrid.workspace.data

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInstaller
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import com.nexusgrid.workspace.BuildConfig
import com.nexusgrid.workspace.launcher.InstallStatusReceiver
import com.nexusgrid.workspace.policy.Policy
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.withContext
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest

/**
 * NEXUS-GRID keeps itself up to date from our own update server. The new APK is downloaded (Wi-Fi, or when the person asks), its checksum,
 * package and version are checked here, and Android itself refuses any APK that is not signed with NEXUS-GRID's key.
 * Company phones update while the screen is off; the normal app updates after it was closed. Headwind phones are updated by Headwind.
 */
object Updater {
    data class Offer(val version: String, val code: Long, val size: Long, val sha256: String, val file: String, val notes: String)
    enum class Step { NONE, FOUND, LOADING, READY, INSTALLING }
    data class State(val step: Step = Step.NONE, val offer: Offer? = null, val error: String = "")

    val state = MutableStateFlow(State())
    private const val REPO = "/app/api/launcher/apk/repo/"
    private val APP = when { BuildConfig.HMDM -> null; BuildConfig.PLAIN -> "nexus-app"; BuildConfig.FLAVOR == "full" -> "nexus-mdm-full"; else -> "nexus-mdm" }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val lock = Mutex()
    private var checkedAt = 0L
    var visible = false

    private fun dir(ctx: Context) = File(ctx.cacheDir, "update").apply { mkdirs() }
    private fun apk(ctx: Context, o: Offer) = File(dir(ctx), "${o.code}.apk")
    private fun prefs(ctx: Context) = ctx.getSharedPreferences("updater", 0)
    private fun wifi(ctx: Context) = runCatching { (ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager).let { it.getNetworkCapabilities(it.activeNetwork)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED) == true } }.getOrDefault(false)
    fun allowed(ctx: Context) = Policy.isDeviceOwner() || ctx.packageManager.canRequestPackageInstalls()

    /** Company phones: install as soon as the screen has been off for a minute. */
    fun start(ctx: Context) {
        if (APP == null || BuildConfig.PLAIN) return
        ctx.registerReceiver(object : BroadcastReceiver() {
            override fun onReceive(c: Context, i: Intent) { scope.launch { delay(60_000); check(ctx); if (!awake(ctx)) quietly(ctx) } }
        }, IntentFilter(Intent.ACTION_SCREEN_OFF))
    }
    private fun awake(ctx: Context) = (ctx.getSystemService(Context.POWER_SERVICE) as PowerManager).isInteractive

    /** Called while NEXUS-GRID runs; asks the server at most every 6 hours. */
    suspend fun check(ctx: Context, force: Boolean = false) = withContext(Dispatchers.IO) {
        val app = APP ?: return@withContext
        if (!force && System.currentTimeMillis() - checkedAt < 6 * 3600_000L && state.value.step != Step.FOUND) return@withContext
        if (!lock.tryLock()) return@withContext
        try {
            val e = Net.client.newCall(Request.Builder().url(Net.BASE + REPO + "stable.json").build()).execute().use { r -> if (!r.isSuccessful) return@withContext; JSONObject(r.body.string()) }
                .optJSONObject("apps")?.optJSONObject(app)
            checkedAt = System.currentTimeMillis()
            val o = e?.let { Offer(it.optString("version"), it.optLong("version_code"), it.optLong("size"), it.optString("sha256"), it.optString("file"), it.optString("notes")) }
            if (o == null || e.optBoolean("hold") || o.code <= BuildConfig.VERSION_CODE || !o.sha256.matches(Regex("[0-9a-f]{64}")) || !o.file.matches(Regex("$app/[A-Za-z0-9.-]+\\.apk"))) {
                dir(ctx).listFiles()?.forEach { it.delete() }; state.value = State(); return@withContext
            }
            dir(ctx).listFiles()?.filter { it != apk(ctx, o) }?.forEach { it.delete() }
            if (state.value.step != Step.READY || state.value.offer != o) state.value = State(Step.FOUND, o)
            if (force || wifi(ctx) || apk(ctx, o).exists()) load(ctx, o)
        } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (_: Exception) { if (state.value.step == Step.LOADING) state.value = state.value.copy(step = Step.FOUND, error = "The download stopped. Check the connection.") }
        finally { lock.unlock() }
    }

    private fun load(ctx: Context, o: Offer) {
        val f = apk(ctx, o)
        if (!f.exists() || hash(f) != o.sha256) {
            state.value = State(Step.LOADING, o); val part = File(f.path + ".part")
            Net.client.newCall(Request.Builder().url(Net.BASE + REPO + o.file).build()).execute().use { r -> if (!r.isSuccessful) error("download ${r.code}"); part.outputStream().use { out -> r.body.byteStream().copyTo(out, 1 shl 16) } }
            if (hash(part) != o.sha256) { part.delete(); error("checksum") }
            part.renameTo(f)
        }
        @Suppress("DEPRECATION") val p = ctx.packageManager.getPackageArchiveInfo(f.path, 0)
        if (p == null || p.packageName != ctx.packageName || (if (Build.VERSION.SDK_INT >= 28) p.longVersionCode else @Suppress("DEPRECATION") p.versionCode.toLong()) != o.code) { f.delete(); error("not this app") }
        state.value = State(Step.READY, o)
    }
    private fun hash(f: File): String { val d = MessageDigest.getInstance("SHA-256"); f.inputStream().use { i -> val b = ByteArray(1 shl 16); while (true) { val n = i.read(b); if (n < 0) break; d.update(b, 0, n) } }; return d.digest().joinToString("") { "%02x".format(it) } }

    /** Without any question: only where Android allows that (device owner, or Android 12+ after the person allowed updates once). At most 3 tries per version. */
    fun quietly(ctx: Context) {
        val o = state.value.offer ?: return
        if (state.value.step != Step.READY || !allowed(ctx) || !(Policy.isDeviceOwner() || Build.VERSION.SDK_INT >= 31)) return
        val n = prefs(ctx).getInt("tries_${o.code}", 0); if (n >= 3) return
        prefs(ctx).edit().clear().putInt("tries_${o.code}", n + 1).apply(); runCatching { commit(ctx, o) }.onFailure { com.nexusgrid.workspace.launcher.AppControl.busy = false; state.value = State(Step.READY, o); android.util.Log.w("NexusUpdate", it) }
    }
    /** The normal app was left: update a few seconds later if it is still closed. */
    fun left(ctx: Context) { visible = false; if (BuildConfig.PLAIN) scope.launch { delay(8_000); if (!visible) quietly(ctx) } }

    /** The person pressed Update. */
    fun install(ctx: Context) {
        val app = ctx.applicationContext
        if (!allowed(app)) { runCatching { ctx.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${ctx.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }; return }
        scope.launch {
            if (state.value.step == Step.FOUND) check(app, force = true)
            val o = state.value.offer; if (o != null && state.value.step == Step.READY) runCatching { commit(app, o) }.onFailure { com.nexusgrid.workspace.launcher.AppControl.busy = false; state.value = State(Step.READY, o, "The update could not be installed.") }
        }
    }

    @Synchronized private fun commit(ctx: Context, o: Offer) {
        if (state.value.step == Step.INSTALLING) return
        val f = apk(ctx, o); if (!f.exists()) { state.value = State(Step.FOUND, o); return }
        com.nexusgrid.workspace.launcher.AppControl.openDoor(ctx)
        state.value = State(Step.INSTALLING, o); val pi = ctx.packageManager.packageInstaller
        pi.mySessions.filter { it.appPackageName == ctx.packageName }.forEach { s -> runCatching { pi.abandonSession(s.sessionId) } }
        val p = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply { setAppPackageName(ctx.packageName); setSize(f.length()); if (Build.VERSION.SDK_INT >= 31) setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED) }
        pi.openSession(pi.createSession(p)).use { s ->
            s.openWrite("nexus.apk", 0, f.length()).use { out -> f.inputStream().use { it.copyTo(out, 1 shl 16) }; s.fsync(out) }
            s.commit(PendingIntent.getBroadcast(ctx, 7, Intent(ctx, InstallStatusReceiver::class.java).putExtra("self", true), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE).intentSender)
        }
    }
    /** The installer's answer for our own update: success replaces the app, so only a failure or "ask the person" arrives here. */
    fun result(status: Int) { if (status != PackageInstaller.STATUS_PENDING_USER_ACTION) com.nexusgrid.workspace.launcher.AppControl.busy = false
        android.util.Log.i("NexusUpdate", "installer answered $status"); if (status != PackageInstaller.STATUS_SUCCESS) state.value.offer?.let { state.value = State(Step.READY, it, if (status == PackageInstaller.STATUS_PENDING_USER_ACTION || status == PackageInstaller.STATUS_FAILURE_ABORTED) "" else "The update could not be installed.") } }
}
