package com.pico.companion.voice

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Backward-compatible facade over [SpeechOutputCoordinator].
 * Keeps existing callers (such as [com.pico.companion.core.PicoCore]) cleanly wired
 * to the offline-verified, sentence-queued TTS engine with tracked pause/resume/stop.
 */
class VoiceCoordinator(
    private val outputCoordinator: SpeechOutputCoordinator
) {
    constructor(context: Context) : this(SpeechOutputCoordinator(context.applicationContext))

    private val _isSpeaking = MutableStateFlow(false)
    val isSpeaking: StateFlow<Boolean> = _isSpeaking.asStateFlow()

    val state: StateFlow<VoiceConversationState> = outputCoordinator.state
    val availability: StateFlow<OfflineVoiceAvailability> = outputCoordinator.availability

    fun speak(text: String, flushQueue: Boolean = true) {
        if (!flushQueue && outputCoordinator.state.value == VoiceConversationState.SPEAKING) {
            return
        }
        val started = outputCoordinator.speak(text, requireOfflineVoice = true)
        _isSpeaking.value = started
    }

    fun pauseSpeaking() {
        outputCoordinator.pause()
        _isSpeaking.value = false
    }

    fun resumeSpeaking() {
        outputCoordinator.resume()
        _isSpeaking.value = outputCoordinator.state.value == VoiceConversationState.SPEAKING
    }

    fun stopSpeaking() {
        outputCoordinator.stop()
        _isSpeaking.value = false
    }

    fun shutdown() {
        outputCoordinator.shutdown()
        _isSpeaking.value = false
    }
}
