package com.pico.companion.messages

import android.content.Context
import android.content.SharedPreferences
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

/**
 * Persists opt-in Background Message Awareness, read-aloud rules, exclusions,
 * and lock-screen privacy preferences locally using SharedPreferences.
 * Always defaults to OFF and SENDER_ONLY for maximum privacy.
 */
class MessageAwarenessPreferences(context: Context) {

    private val prefs: SharedPreferences =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

    private val _config = MutableStateFlow(loadFromDisk())
    val config: StateFlow<MessageAwarenessConfig> = _config.asStateFlow()

    fun current(): MessageAwarenessConfig = _config.value

    private fun loadFromDisk(): MessageAwarenessConfig {
        val raw = prefs.getString(KEY_CONFIG, null) ?: return MessageAwarenessConfig()
        return runCatching {
            json.decodeFromString<MessageAwarenessConfig>(raw)
        }.getOrDefault(MessageAwarenessConfig())
    }

    /**
     * Saves the updated configuration synchronously with commit() and returns the verified
     * read-back snapshot from disk so chat/UI reports honestly what was persisted.
     */
    fun updateAndVerify(transform: (MessageAwarenessConfig) -> MessageAwarenessConfig): MessageAwarenessConfig {
        val next = transform(_config.value)
        val encoded = json.encodeToString(next)
        prefs.edit().putString(KEY_CONFIG, encoded).commit()
        val verified = loadFromDisk()
        _config.value = verified
        return verified
    }

    fun disableImmediately(): MessageAwarenessConfig {
        return updateAndVerify { it.copy(mode = MessageAwarenessMode.OFF) }
    }

    fun setVoiceSettingsSnapshot(rate: Float, offlinePreferred: Boolean, voiceName: String?) {
        prefs.edit()
            .putFloat(KEY_SPEECH_RATE, rate.coerceIn(0.6f, 1.5f))
            .putBoolean(KEY_OFFLINE_TTS, offlinePreferred)
            .putString(KEY_PREFERRED_VOICE, voiceName.orEmpty())
            .commit()
    }

    fun getSpeechRate(): Float = prefs.getFloat(KEY_SPEECH_RATE, 0.95f)
    fun isOfflineTtsPreferred(): Boolean = prefs.getBoolean(KEY_OFFLINE_TTS, true)
    fun getPreferredVoiceName(): String = prefs.getString(KEY_PREFERRED_VOICE, "").orEmpty()

    companion object {
        private const val PREFS_NAME = "pico_message_awareness_prefs"
        private const val KEY_CONFIG = "awareness_config_v1"
        private const val KEY_SPEECH_RATE = "preferred_speech_rate"
        private const val KEY_OFFLINE_TTS = "preferred_offline_tts"
        private const val KEY_PREFERRED_VOICE = "preferred_voice_name"
    }
}
