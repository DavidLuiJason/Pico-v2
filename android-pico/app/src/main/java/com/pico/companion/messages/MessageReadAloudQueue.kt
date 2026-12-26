package com.pico.companion.messages

import android.app.KeyguardManager
import android.content.Context
import android.media.AudioManager
import com.pico.companion.voice.SpeechOutputCoordinator
import java.util.ArrayDeque

/**
 * Coordinates eligible incoming message read-aloud with PICO's offline TTS engine.
 * Enforces:
 *  - Deduplication (never reads the same notification repeatedly).
 *  - Opt-in awareness rules (OFF / ANNOUNCE / READ_ALL / SELECTED_CONTACTS / SELECTED_APPS).
 *  - Contact & application exclusions.
 *  - Lock-screen privacy, silent ringer, and active phone call suppression.
 *  - Spoken control commands: repeat, stop, skip, who sent it, next message.
 */
class MessageReadAloudQueue(
    private val context: Context,
    private val speechOutput: SpeechOutputCoordinator
) {
    private val queue = ArrayDeque<PhoneMessageRecord>()
    private val seenKeys = LinkedHashMap<String, Long>()
    private var lastSpokenMessage: PhoneMessageRecord? = null

    fun evaluateEligibility(
        message: PhoneMessageRecord,
        config: MessageAwarenessConfig,
        isDeviceLocked: Boolean,
        isRingerSilent: Boolean,
        isInCall: Boolean
    ): ReadAloudDecision {
        if (config.mode == MessageAwarenessMode.OFF) {
            return ReadAloudDecision(false, "Background message awareness is turned off.")
        }

        val sender = message.senderName.ifBlank { message.senderAddress.ifBlank { "Someone" } }
        val senderLower = sender.lowercase()
        val addrLower = message.senderAddress.lowercase()
        val pkgLower = message.appPackage.orEmpty().lowercase()

        // Exclusions always win
        if (config.excludedContacts.any { ex ->
                val clean = ex.trim().lowercase()
                clean.isNotEmpty() && (senderLower.contains(clean) || addrLower.contains(clean))
            }
        ) {
            return ReadAloudDecision(false, "Sender is excluded from read-aloud.")
        }
        if (pkgLower.isNotEmpty() && config.excludedAppPackages.any { ex ->
                val clean = ex.trim().lowercase()
                clean.isNotEmpty() && pkgLower == clean
            }
        ) {
            return ReadAloudDecision(false, "Application is excluded from read-aloud.")
        }

        // Mode-specific allow rules
        when (config.mode) {
            MessageAwarenessMode.READ_SELECTED_CONTACTS -> {
                val allowed = config.selectedContacts.any { sel ->
                    val clean = sel.trim().lowercase()
                    clean.isNotEmpty() && (senderLower.contains(clean) || addrLower.contains(clean))
                }
                if (!allowed) return ReadAloudDecision(false, "Sender is not in selected contacts.")
            }
            MessageAwarenessMode.READ_SELECTED_APPS -> {
                val allowed = pkgLower.isNotEmpty() && config.selectedAppPackages.any { sel ->
                    val clean = sel.trim().lowercase()
                    clean.isNotEmpty() && pkgLower == clean
                }
                if (!allowed) return ReadAloudDecision(false, "App is not in selected apps.")
            }
            else -> Unit
        }

        // Environmental & lock-screen privacy guards
        if (isInCall && config.suppressWhenInCall) {
            return ReadAloudDecision(false, "Suppressed while on a phone call.")
        }
        if (isRingerSilent && config.suppressWhenRingerSilent) {
            return ReadAloudDecision(false, "Suppressed because the device is muted or silent.")
        }

        val appLabel = message.appLabel?.takeIf { it.isNotBlank() }?.let { " on $it" }.orEmpty()
        val forceSenderOnly = isDeviceLocked && !config.allowOnLockScreen
        val effectiveDetail = when {
            config.mode == MessageAwarenessMode.ANNOUNCE_INCOMING -> ReadAloudDetail.SENDER_ONLY
            forceSenderOnly -> ReadAloudDetail.SENDER_ONLY
            else -> config.detail
        }

        val spoken = if (effectiveDetail == ReadAloudDetail.SENDER_ONLY) {
            if (forceSenderOnly) {
                "New message from $sender$appLabel. Unlock your phone to hear the message."
            } else {
                "New message from $sender$appLabel."
            }
        } else {
            val cleanBody = message.body.replace(Regex("\\s+"), " ").trim().take(320)
            "Message from $sender$appLabel: $cleanBody"
        }

        return ReadAloudDecision(
            eligible = true,
            reason = if (forceSenderOnly) "Eligible (sender only due to lock-screen privacy)" else "Eligible",
            spokenText = spoken,
            senderLabel = sender
        )
    }

    fun isDuplicate(message: PhoneMessageRecord, nowMs: Long = System.currentTimeMillis()): Boolean {
        // Prune keys older than 10 minutes
        val iter = seenKeys.entries.iterator()
        while (iter.hasNext()) {
            if (nowMs - iter.next().value > 600_000L) iter.remove()
        }
        val key = "${message.appPackage.orEmpty()}|${message.senderAddress}|${message.body.trim().take(120)}"
        if (seenKeys.containsKey(key)) return true
        seenKeys[key] = nowMs
        if (seenKeys.size > 200) {
            val oldest = seenKeys.entries.firstOrNull()?.key
            if (oldest != null) seenKeys.remove(oldest)
        }
        return false
    }

    fun enqueueAndMaybeSpeak(message: PhoneMessageRecord, config: MessageAwarenessConfig): ReadAloudDecision {
        if (isDuplicate(message)) {
            return ReadAloudDecision(false, "Duplicate notification skipped.")
        }
        val decision = evaluateEligibility(
            message = message,
            config = config,
            isDeviceLocked = isDeviceLocked(),
            isRingerSilent = isRingerSilent(),
            isInCall = isInCall()
        )
        if (!decision.eligible) return decision
        queue.addLast(message)
        if (lastSpokenMessage == null || queue.size == 1) {
            speakNext(config)
        }
        return decision
    }

    fun speakNext(config: MessageAwarenessConfig): String {
        val next = queue.pollFirst()
            ?: return "There are no more queued messages to read."
        lastSpokenMessage = next
        val decision = evaluateEligibility(next, config, isDeviceLocked(), isRingerSilent(), isInCall())
        return if (decision.eligible) {
            speechOutput.speak(decision.spokenText, requireOfflineVoice = true)
            decision.spokenText
        } else {
            decision.reason
        }
    }

    fun repeatLast(config: MessageAwarenessConfig): String {
        val msg = lastSpokenMessage ?: return "I have not read a message yet."
        val decision = evaluateEligibility(msg, config, isDeviceLocked(), isRingerSilent(), isInCall())
        if (!decision.eligible) return decision.reason
        speechOutput.speak(decision.spokenText, requireOfflineVoice = true)
        return decision.spokenText
    }

    fun skipCurrent(config: MessageAwarenessConfig): String {
        speechOutput.stop()
        return if (queue.isNotEmpty()) {
            speakNext(config)
        } else {
            "Skipped. There are no more queued messages."
        }
    }

    fun stopReading(): String {
        speechOutput.stop()
        return "Stopped reading aloud."
    }

    fun whoSentLast(): String {
        val msg = lastSpokenMessage ?: return "I have not announced a message yet."
        val sender = msg.senderName.ifBlank { msg.senderAddress.ifBlank { "Unknown sender" } }
        val app = msg.appLabel?.takeIf { it.isNotBlank() }?.let { " via $it" }.orEmpty()
        return "The last message was from $sender$app."
    }

    private fun isDeviceLocked(): Boolean = runCatching {
        val km = context.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
        km?.isKeyguardLocked == true
    }.getOrDefault(false)

    private fun isRingerSilent(): Boolean = runCatching {
        val am = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        am?.ringerMode == AudioManager.RINGER_MODE_SILENT
    }.getOrDefault(false)

    private fun isInCall(): Boolean = runCatching {
        val am = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        val mode = am?.mode ?: AudioManager.MODE_NORMAL
        mode == AudioManager.MODE_IN_CALL || mode == AudioManager.MODE_IN_COMMUNICATION
    }.getOrDefault(false)
}
