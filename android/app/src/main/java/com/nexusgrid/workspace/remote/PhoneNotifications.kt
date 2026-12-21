package com.nexusgrid.workspace.remote

import android.app.Notification
import android.content.ComponentName
import android.content.Context
import android.graphics.drawable.Icon
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

data class PhoneNote(val key: String, val pkg: String, val app: String, val title: String, val text: String, val time: Long,
                     val clearable: Boolean, val icon: Icon?, val intent: android.app.PendingIntent?, val ongoing: Boolean)

/**
 * Shows the phone's own notifications inside NEXUS-GRID's control centre, so IT can switch off Android's status bar and
 * notification shade on managed phones. The list stays on the phone (nothing is sent to the dashboard).
 */
class PhoneNotifications : NotificationListenerService() {
    override fun onListenerConnected() { instance = this; refresh() }
    override fun onListenerDisconnected() { instance = null; _list.value = emptyList() }
    override fun onNotificationPosted(sbn: StatusBarNotification?) = refresh()
    override fun onNotificationRemoved(sbn: StatusBarNotification?) = refresh()

    private fun refresh() {
        val pm = packageManager
        val items = runCatching { activeNotifications }.getOrNull().orEmpty()
            .filter { it.packageName != packageName && it.notification.flags and Notification.FLAG_GROUP_SUMMARY == 0 }
            .mapNotNull { s ->
                val e = s.notification.extras
                val title = e.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()
                val text = (e.getCharSequence(Notification.EXTRA_BIG_TEXT) ?: e.getCharSequence(Notification.EXTRA_TEXT))?.toString().orEmpty()
                if (title.isBlank() && text.isBlank()) return@mapNotNull null
                val app = runCatching { pm.getApplicationLabel(pm.getApplicationInfo(s.packageName, 0)).toString() }.getOrDefault(s.packageName)
                PhoneNote(s.key, s.packageName, app, title, text, s.postTime, s.isClearable, s.notification.smallIcon, s.notification.contentIntent, s.isOngoing)
            }.sortedByDescending { it.time }
        _list.value = items
    }

    companion object {
        @Volatile private var instance: PhoneNotifications? = null
        private val _list = MutableStateFlow<List<PhoneNote>>(emptyList())
        val list: StateFlow<List<PhoneNote>> = _list

        fun granted(ctx: Context): Boolean = Settings.Secure.getString(ctx.contentResolver, "enabled_notification_listeners").orEmpty()
            .contains(ComponentName(ctx, PhoneNotifications::class.java).flattenToString())
        fun dismiss(key: String) { runCatching { instance?.cancelNotification(key) } }
        fun dismissAll() { runCatching { instance?.cancelAllNotifications() } }
        fun open(n: PhoneNote) { runCatching { n.intent?.send() }; if (!n.ongoing && n.clearable) dismiss(n.key) }
        fun controlOn(ctx: Context): Boolean = Settings.Secure.getString(ctx.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES).orEmpty()
            .contains(ComponentName(ctx, NexusControlService::class.java).flattenToString())
    }
}
