package com.nexusgrid.workspace.remote

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.os.Bundle
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import org.json.JSONObject

/**
 * Remote control during a screen share (taps, swipes, Back/Home/Recents, typing). Only works while the phone is sharing its
 * screen, only when IT allowed remote control for the device, and only after this service was switched on in Android's
 * Accessibility settings on the phone. Coordinates arrive as 0..1 fractions of the screen.
 */
class NexusControlService : AccessibilityService() {
    override fun onServiceConnected() { instance = this; LinkService.send(JSONObject().put("op", "control.state").put("on", true)) }
    override fun onUnbind(intent: android.content.Intent?): Boolean { instance = null; return super.onUnbind(intent) }
    override fun onAccessibilityEvent(event: AccessibilityEvent?) {}
    override fun onInterrupt() {}

    private fun px(x: Double, y: Double): Pair<Float, Float> {
        val m = resources.displayMetrics
        return (x.coerceIn(0.0, 1.0) * m.widthPixels).toFloat() to (y.coerceIn(0.0, 1.0) * m.heightPixels).toFloat()
    }

    private fun gesture(o: JSONObject) {
        val (x1, y1) = px(o.optDouble("x"), o.optDouble("y"))
        val p = Path().apply { moveTo(x1, y1) }
        var dur = 60L
        if (o.optString("op") == "input.swipe") { val (x2, y2) = px(o.optDouble("x2"), o.optDouble("y2")); p.lineTo(x2, y2); dur = o.optLong("ms", 300).coerceIn(50, 3000) }
        else if (o.optBoolean("long")) dur = 800
        dispatchGesture(GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(p, 0, dur)).build(), null, null)
    }

    private fun key(k: String) {
        performGlobalAction(when (k) {
            "back" -> GLOBAL_ACTION_BACK; "home" -> GLOBAL_ACTION_HOME; "recents" -> GLOBAL_ACTION_RECENTS
            "notifications" -> GLOBAL_ACTION_NOTIFICATIONS; "lock" -> GLOBAL_ACTION_LOCK_SCREEN; else -> return
        })
    }

    private fun type(text: String) {
        val n = rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return
        val cur = n.text?.toString().orEmpty()
        val next = if (text == "\b") cur.dropLast(1) else cur + text
        n.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, next) })
    }

    companion object {
        @Volatile var instance: NexusControlService? = null
        fun input(o: JSONObject) {
            val s = instance ?: return
            if (!ScreenShareService.running) return            // control only while the person can see that their screen is shared
            when (o.optString("op")) {
                "input.tap", "input.swipe" -> s.gesture(o)
                "input.key" -> s.key(o.optString("key"))
                "input.text" -> s.type(o.optString("text"))
            }
        }
    }
}
