package com.pico.companion.voice

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.pico.companion.MainActivity
import com.pico.companion.PicoApplication
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

enum class WakeWordRuntimeState {
    DISABLED,
    PERMISSION_REQUIRED,
    ENGINE_UNAVAILABLE,
    ACTIVE,
    STOPPED_BY_OS
}

/**
 * Honest foreground microphone service shell for optional user-enabled wake-word detection
 * ("PICO" / "Hey PICO").
 *
 * Strictly enforces:
 *  - RECORD_AUDIO permission check before starting.
 *  - Persistent notification with explicit user "Stop" action.
 *  - Android 14+ foregroundServiceType="microphone".
 *  - NEVER claims wake-word detection is ACTIVE unless a real local KeywordSpotter
 *    model & native runtime (e.g., sherpa-onnx KWS AAR) are installed and loaded.
 */
class WakeWordForegroundService : Service() {

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelfCleanly(WakeWordRuntimeState.DISABLED, "Wake-word listening stopped by user.")
            return START_NOT_STICKY
        }

        val hasMicPermission = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED

        if (!hasMicPermission) {
            stopSelfCleanly(
                WakeWordRuntimeState.PERMISSION_REQUIRED,
                "Microphone permission is required for wake-word detection."
            )
            return START_NOT_STICKY
        }

        val modelManager = (application as PicoApplication).voiceModelManager
        val wakeModel = modelManager.getInstalledWakeWordModel()
        if (wakeModel == null) {
            // Honest refusal: do not keep a fake always-listening notification alive with no engine!
            stopSelfCleanly(
                WakeWordRuntimeState.ENGINE_UNAVAILABLE,
                "No local wake-word engine/model (sherpa-onnx KWS) is bundled or installed yet."
            )
            return START_NOT_STICKY
        }

        ensureNotificationChannel()
        val notification = buildNotification("Wake-word model present; native KWS decoder awaiting AAR integration.")

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        // Native KeywordSpotter inference hooks in here once libsherpa-onnx AAR is bundled.
        _runtimeState.value = WakeWordRuntimeState.ENGINE_UNAVAILABLE
        _statusDetail.value = "Model ${wakeModel.displayName} found, but native KWS decoding is not bundled in this build."
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        if (_runtimeState.value == WakeWordRuntimeState.ACTIVE) {
            _runtimeState.value = WakeWordRuntimeState.STOPPED_BY_OS
            _statusDetail.value = "Wake-word service was stopped."
        }
        super.onDestroy()
    }

    private fun stopSelfCleanly(state: WakeWordRuntimeState, detail: String) {
        _runtimeState.value = state
        _statusDetail.value = detail
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "PICO Wake-Word Listening",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Shown when user-enabled local wake-word detection is active."
            }
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.createNotificationChannel(channel)
        }
    }

    private fun buildNotification(text: String): Notification {
        val openIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val stopIntent = PendingIntent.getService(
            this,
            1,
            Intent(this, WakeWordForegroundService::class.java).apply { action = ACTION_STOP },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("PICO")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentIntent(openIntent)
            .setOngoing(true)
            .addAction(0, "Stop", stopIntent)
            .build()
    }

    companion object {
        const val CHANNEL_ID = "pico_wake_word_channel"
        const val NOTIFICATION_ID = 4101
        const val ACTION_STOP = "com.pico.companion.action.STOP_WAKE_WORD"

        private val _runtimeState = MutableStateFlow(WakeWordRuntimeState.DISABLED)
        val runtimeState: StateFlow<WakeWordRuntimeState> = _runtimeState.asStateFlow()

        private val _statusDetail = MutableStateFlow("Disabled (opt-in only).")
        val statusDetail: StateFlow<String> = _statusDetail.asStateFlow()

        fun start(context: Context) {
            val intent = Intent(context, WakeWordForegroundService::class.java)
            ContextCompat.startForegroundService(context, intent)
        }

        fun stop(context: Context) {
            val intent = Intent(context, WakeWordForegroundService::class.java).apply {
                action = ACTION_STOP
            }
            context.startService(intent)
        }
    }
}
