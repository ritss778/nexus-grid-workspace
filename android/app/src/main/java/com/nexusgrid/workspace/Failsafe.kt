package com.nexusgrid.workspace

import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.provider.Settings
import android.view.Gravity
import android.view.ViewGroup
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/** Ways out of the launcher that do not depend on the Compose UI working. */
object Failsafe {
    private const val PREFS = "failsafe"

    /** Called from the crash handler: two crashes within two minutes put the launcher in safe mode. */
    fun recordCrash(ctx: Context) {
        val p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val now = System.currentTimeMillis()
        val recent = (p.getString("crashes", "") ?: "").split(",").mapNotNull { it.toLongOrNull() }.filter { now - it < 120_000 } + now
        p.edit().putString("crashes", recent.joinToString(",")).putBoolean("safe", recent.size >= 2).commit()   // commit: the process is about to die
    }

    fun safeMode(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("safe", false)
    fun clear(ctx: Context) { ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().commit() }

    /** Other home apps installed on the phone (the one you used before). */
    fun otherLaunchers(ctx: Context): List<Pair<String, ComponentName>> =
        ctx.packageManager.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME), PackageManager.MATCH_ALL)
            .filter { it.activityInfo.packageName != ctx.packageName }
            .map { it.loadLabel(ctx.packageManager).toString() to ComponentName(it.activityInfo.packageName, it.activityInfo.name) }

    fun openOther(ctx: Context, c: ComponentName) =
        ctx.startActivity(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).setComponent(c).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP))

    /** System screen where the default home app is chosen (always available, even in safe mode). */
    fun chooseDefaultHome(ctx: Context) =
        ctx.startActivity(Intent(Settings.ACTION_HOME_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))

    fun uninstallSelf(ctx: Context) =
        ctx.startActivity(Intent(Intent.ACTION_DELETE, Uri.parse("package:${ctx.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))

    /** Plain Android views (no Compose, no network, no policy): shown instead of the launcher after repeated crashes. */
    fun showSafeScreen(a: Activity, onRetry: () -> Unit) {
        fun dp(v: Int) = (v * a.resources.displayMetrics.density).toInt()
        val col = LinearLayout(a).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(24), dp(48), dp(24), dp(24)); setBackgroundColor(Color.parseColor("#FF101418")) }
        fun text(s: String, size: Float, bold: Boolean = false) = TextView(a).apply { text = s; textSize = size; setTextColor(Color.WHITE); if (bold) setTypeface(null, Typeface.BOLD); setPadding(0, 0, 0, dp(12)) }
        fun button(s: String, f: () -> Unit) = Button(a).apply { text = s; isAllCaps = false; setOnClickListener { f() } }.also {
            col.addView(it, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(10) })
        }
        col.addView(text(if (BuildConfig.PLAIN) "KILO-Workspace - safe mode" else "KILO-Workspace launcher - safe mode", 24f, true))
        col.addView(text((if (BuildConfig.PLAIN) "KILO-Workspace" else "The launcher") + " stopped unexpectedly more than once, so the normal screen is switched off. Pick what to do:", 16f))
        if (!BuildConfig.PLAIN) button("Choose another home app") { chooseDefaultHome(a) }
        if (!BuildConfig.PLAIN) otherLaunchers(a).forEach { (label, c) -> button("Open $label") { openOther(a, c) } }
        button("Try KILO-Workspace again") { clear(a); onRetry() }
        if (!BuildConfig.PLAIN) button("Uninstall KILO-Workspace") { uninstallSelf(a) }
        col.gravity = Gravity.TOP
        a.setContentView(ScrollView(a).apply { addView(col) })
    }
}
