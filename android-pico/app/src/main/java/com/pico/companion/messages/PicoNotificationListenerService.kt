package com.pico.companion.messages

import android.app.Notification
import android.content.ComponentName
import android.content.Context
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import com.pico.companion.PicoApplication

/**
 * Strictly opt-in Android NotificationListenerService for background message awareness.
 *
 * Important platform limitations documented honestly:
 *  - Notification access ONLY sees incoming notifications posted while the service is enabled.
 *  - It does NOT expose complete past SMS history or third-party app chat databases.
 *  - It ignores ongoing/persistent system notifications, PICO's own notifications, and
 *    notifications when the user has set MessageAwarenessMode.OFF.
 *  - Keeps only a small bounded in-memory ring buffer (max 40 recent notifications) for
 *    session queries; never persists or uploads notification text silently.
 */
class PicoNotificationListenerService : NotificationListenerService() {

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn == null || sbn.isOngoing) return
        if (sbn.packageName == packageName) return

        val app = applicationContext as? PicoApplication ?: return
        val config = app.messageAwarenessPrefs.current()
        if (config.mode == MessageAwarenessMode.OFF) return

        val extras = sbn.notification?.extras ?: return
        val category = sbn.notification.category
        // Focus on messaging/email/communication notifications only
        val isLikelyMessage = category == Notification.CATEGORY_MESSAGE ||
            category == Notification.CATEGORY_EMAIL ||
            sbn.packageName.contains("messaging", ignoreCase = true) ||
            sbn.packageName.contains("sms", ignoreCase = true) ||
            sbn.packageName.contains("mms", ignoreCase = true) ||
            sbn.packageName.contains("whatsapp", ignoreCase = true) ||
            sbn.packageName.contains("telegram", ignoreCase = true) ||
            sbn.packageName.contains("signal", ignoreCase = true)
        if (!isLikelyMessage) return

        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
        val text = (extras.getCharSequence(Notification.EXTRA_BIG_TEXT)
            ?: extras.getCharSequence(Notification.EXTRA_TEXT))?.toString()?.trim().orEmpty()
        if (title.isEmpty() && text.isEmpty()) return

        val appLabel = runCatching {
            val ai = packageManager.getApplicationInfo(sbn.packageName, 0)
            packageManager.getApplicationLabel(ai).toString()
        }.getOrDefault(sbn.packageName)

        val record = PhoneMessageRecord(
            id = sbn.key ?: "${sbn.packageName}_${sbn.postTime}",
            source = MessageSource.NOTIFICATION_LISTENER,
            direction = MessageDirection.INCOMING,
            senderName = title.ifBlank { appLabel },
            senderAddress = "",
            appPackage = sbn.packageName,
            appLabel = appLabel,
            body = text,
            timestampMs = sbn.postTime,
            isRead = null,
            messageTypeLabel = "Notification"
        )

        recordRecentNotification(record)
        app.messageReadAloudQueue.enqueueAndMaybeSpeak(record, config)
    }

    companion object {
        private const val MAX_SESSION_BUFFER = 40
        private val recentBuffer = ArrayDeque<PhoneMessageRecord>()

        @Synchronized
        private fun recordRecentNotification(record: PhoneMessageRecord) {
            recentBuffer.addFirst(record)
            while (recentBuffer.size > MAX_SESSION_BUFFER) {
                recentBuffer.removeLast()
            }
        }

        @Synchronized
        fun getRecentSessionNotifications(): List<PhoneMessageRecord> = recentBuffer.toList()

        @Synchronized
        fun clearSessionBuffer() {
            recentBuffer.clear()
        }

        fun isNotificationAccessEnabled(context: Context): Boolean {
            val flat = Settings.Secure.getString(
                context.contentResolver,
                "enabled_notification_listeners"
            ).orEmpty()
            val expected = ComponentName(context, PicoNotificationListenerService::class.java).flattenToString()
            return flat.split(':').any { it.equals(expected, ignoreCase = true) }
        }
    }
}
