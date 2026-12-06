package com.nexusgrid.workspace.launcher

import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.Uri
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.core.graphics.drawable.toBitmap
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.withContext

data class AppEntry(val label: String, val pkg: String, val cls: String, val icon: ImageBitmap) {
    val key get() = "$pkg/$cls"
}

/** Installed apps (everything with a launcher icon) + the pinned list; refreshed when apps are installed or removed. */
object Apps {
    private val _all = MutableStateFlow<List<AppEntry>>(emptyList())
    val all: StateFlow<List<AppEntry>> = _all
    private val _pins = MutableStateFlow<List<String>>(emptyList())
    val pins: StateFlow<List<String>> = _pins
    private var registered = false

    suspend fun load(ctx: Context) {
        val pm = ctx.packageManager
        val list = withContext(Dispatchers.Default) {
            pm.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), PackageManager.MATCH_ALL)
                .filter { it.activityInfo.packageName != ctx.packageName }
                .map { AppEntry(it.loadLabel(pm).toString(), it.activityInfo.packageName, it.activityInfo.name, it.loadIcon(pm).toBitmap(144, 144).asImageBitmap()) }
                .sortedBy { it.label.lowercase() }
        }
        _all.value = list
        val saved = ctx.getSharedPreferences("launcher", 0).getString("pins", null)
        _pins.value = saved?.split("|")?.filter { it.isNotBlank() } ?: list.filter { it.pkg in DEFAULT_PINS }.map { it.key }
    }

    fun watch(ctx: Context, onChange: () -> Unit) {
        if (registered) return
        registered = true
        val f = IntentFilter().apply { addAction(Intent.ACTION_PACKAGE_ADDED); addAction(Intent.ACTION_PACKAGE_REMOVED); addAction(Intent.ACTION_PACKAGE_CHANGED); addDataScheme("package") }
        ctx.applicationContext.registerReceiver(object : BroadcastReceiver() { override fun onReceive(c: Context?, i: Intent?) = onChange() }, f)
    }

    fun setPins(ctx: Context, keys: List<String>) {
        _pins.value = keys
        ctx.getSharedPreferences("launcher", 0).edit().putString("pins", keys.joinToString("|")).apply()
    }

    fun togglePin(ctx: Context, key: String) = setPins(ctx, if (key in _pins.value) _pins.value - key else (_pins.value + key).takeLast(24))

    fun visible(pkg: String) = com.nexusgrid.workspace.policy.Policy.state.value.appState(pkg) !in setOf("hide", "remove")

    fun launch(ctx: Context, a: AppEntry) {
        if (com.nexusgrid.workspace.policy.Policy.state.value.appState(a.pkg) == "block") {
            android.widget.Toast.makeText(ctx, "${a.label} is blocked on this device by IT.", android.widget.Toast.LENGTH_SHORT).show(); return
        }
        ctx.startActivity(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setComponent(ComponentName(a.pkg, a.cls)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    fun appInfo(ctx: Context, a: AppEntry) = ctx.startActivity(Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${a.pkg}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    fun uninstall(ctx: Context, a: AppEntry) = ctx.startActivity(Intent(Intent.ACTION_DELETE, Uri.parse("package:${a.pkg}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))

    private val DEFAULT_PINS = setOf("com.android.chrome", "com.google.android.dialer", "com.google.android.apps.messaging", "com.google.android.apps.photos",
        "com.android.camera", "com.google.android.GoogleCamera", "com.android.settings", "com.google.android.gm", "com.whatsapp")
}
