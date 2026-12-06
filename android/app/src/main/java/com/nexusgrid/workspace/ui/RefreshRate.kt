package com.nexusgrid.workspace.ui

import android.app.Activity
import android.os.Build
import android.view.Display
import kotlin.math.abs

/**
 * Asks Android for the screen mode that matches the dashboard's "Refresh rate & smoothness" choice.
 * Auto / 120 Hz+ = the fastest mode the panel has at the current resolution (many phones keep apps at 60 Hz unless asked).
 */
object RefreshRate {
    var mode: String = "auto"; private set

    @Suppress("DEPRECATION")
    private fun display(a: Activity): Display? = if (Build.VERSION.SDK_INT >= 30) a.display else a.windowManager.defaultDisplay

    fun modes(a: Activity): List<Float> = display(a)?.let { d ->
        val cur = d.mode
        d.supportedModes.filter { it.physicalWidth == cur.physicalWidth && it.physicalHeight == cur.physicalHeight }.map { it.refreshRate }.distinct().sorted()
    } ?: emptyList()

    fun current(a: Activity): Float = display(a)?.refreshRate ?: 60f

    fun apply(a: Activity, wanted: String = mode) {
        mode = wanted
        val d = display(a) ?: return
        val cur = d.mode
        val same = d.supportedModes.filter { it.physicalWidth == cur.physicalWidth && it.physicalHeight == cur.physicalHeight }
        if (same.isEmpty()) return
        val pick = when (wanted) {
            "60", "lite" -> same.minByOrNull { abs(it.refreshRate - 60f) }
            "90" -> same.minByOrNull { abs(it.refreshRate - 90f) }
            else -> same.maxByOrNull { it.refreshRate }
        } ?: return
        val lp = a.window.attributes
        if (lp.preferredDisplayModeId != pick.modeId) { lp.preferredDisplayModeId = pick.modeId; a.window.attributes = lp }
    }
}
