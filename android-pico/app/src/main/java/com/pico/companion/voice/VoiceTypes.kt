package com.pico.companion.voice

/**
 * Explicit voice conversation lifecycle states surfaced honestly in the UI.
 */
enum class VoiceConversationState {
    READY,
    LISTENING,
    PROCESSING,
    SPEAKING,
    PAUSED,
    ERROR,
    PERMISSION_REQUIRED
}

/**
 * Genuine on-device speech-recognition availability report.
 * Never marks network-dependent services as offline-ready.
 */
data class OfflineSpeechAvailability(
    val available: Boolean,
    val engineName: String,
    val isOnDevice: Boolean,
    val detail: String
)

/**
 * Genuine local TextToSpeech voice availability report.
 */
data class OfflineVoiceAvailability(
    val available: Boolean,
    val voiceName: String?,
    val localeTag: String,
    val requiresNetwork: Boolean,
    val missingData: Boolean,
    val languageSupported: Boolean,
    val detail: String
)

/**
 * Splits a response into sentence-sized units for tracked pause/resume playback.
 * Android TextToSpeech does not guarantee mid-word pause/resume across engines,
 * so sentence-level queuing preserves position cleanly without repeating earlier text.
 */
object SpeechSentenceSplitter {
    private val sentenceBoundary = Regex("(?<=[.!?])\\s+")

    fun split(text: String): List<String> {
        val cleaned = text.trim()
        if (cleaned.isEmpty()) return emptyList()

        val rawParts = cleaned.split(sentenceBoundary)
            .map { it.trim() }
            .filter { it.isNotEmpty() }

        val result = mutableListOf<String>()
        for (part in rawParts) {
            if (part.length <= 240) {
                result.add(part)
            } else {
                // Further chunk very long sentences on commas/semicolons for responsive pause.
                val subParts = part.split(Regex("(?<=[,;:])\\s+"))
                    .map { it.trim() }
                    .filter { it.isNotEmpty() }
                if (subParts.size > 1) result.addAll(subParts) else result.add(part)
            }
        }
        return result
    }
}
