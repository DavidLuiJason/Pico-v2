package com.pico.companion.voice

import java.util.UUID

/**
 * Explicit state machine for PICO's dedicated Live Voice-Chat mode.
 * Kept cleanly separate from normal text-chat and one-shot dictation states.
 * Legacy entries [SPEAKING] and [INTERRUPTED] are normalized via [canonical]
 * for backward compatibility with older callers.
 */
enum class LiveVoiceSessionState {
    IDLE,
    STARTING,
    LISTENING,
    USER_SPEAKING,
    USER_PAUSED,
    INTERRUPTING_ASSISTANT,
    RECOVERING_USER_UTTERANCE,
    FINALISING_TRANSCRIPT,
    SUBMITTING_USER_MESSAGE,
    PROCESSING,
    ASSISTANT_SPEAKING,
    MUTED,
    PERMISSION_REQUIRED,
    ERROR,
    ENDING,
    // Legacy aliases normalized via canonical()
    SPEAKING,
    INTERRUPTED;

    fun canonical(): LiveVoiceSessionState = when (this) {
        SPEAKING -> ASSISTANT_SPEAKING
        INTERRUPTED -> RECOVERING_USER_UTTERANCE
        else -> this
    }
}

/**
 * Enforces allowed state transitions so impossible states (such as speaking
 * from an invalidated turn or listening while ended) cannot occur.
 */
object VoiceSessionStateMachine {
    private val allowed: Map<LiveVoiceSessionState, Set<LiveVoiceSessionState>> = mapOf(
        LiveVoiceSessionState.IDLE to setOf(
            LiveVoiceSessionState.STARTING,
            LiveVoiceSessionState.PERMISSION_REQUIRED,
            LiveVoiceSessionState.ERROR
        ),
        LiveVoiceSessionState.STARTING to setOf(
            LiveVoiceSessionState.LISTENING,
            LiveVoiceSessionState.MUTED,
            LiveVoiceSessionState.PERMISSION_REQUIRED,
            LiveVoiceSessionState.ERROR,
            LiveVoiceSessionState.ENDING,
            LiveVoiceSessionState.IDLE
        ),
        LiveVoiceSessionState.LISTENING to setOf(
            LiveVoiceSessionState.USER_SPEAKING,
            LiveVoiceSessionState.FINALISING_TRANSCRIPT,
            LiveVoiceSessionState.SUBMITTING_USER_MESSAGE,
            LiveVoiceSessionState.PROCESSING,
            LiveVoiceSessionState.ASSISTANT_SPEAKING,
            LiveVoiceSessionState.MUTED,
            LiveVoiceSessionState.PERMISSION_REQUIRED,
            LiveVoiceSessionState.ERROR,
            LiveVoiceSessionState.ENDING
        ),
        LiveVoiceSessionState.USER_SPEAKING to setOf(
            LiveVoiceSessionState.USER_PAUSED,
            LiveVoiceSessionState.FINALISING_TRANSCRIPT,
            LiveVoiceSessionState.SUBMITTING_USER_MESSAGE,
            LiveVoiceSessionState.PROCESSING,
            LiveVoiceSessionState.LISTENING,
            LiveVoiceSessionState.INTERRUPTING_ASSISTANT,
            LiveVoiceSessionState.MUTED,
            LiveVoiceSessionState.PERMISSION_REQUIRED,
            LiveVoiceSessionState.ERROR,
            LiveVoiceSessionState.ENDING
        ),
        LiveVoiceSessionState.USER_PAUSED to setOf(
            LiveVoiceSessionState.USER_SPEAKING,
            LiveVoiceSessionState.FINALISING_TRANSCRIPT,
            LiveVoiceSessionState.SUBMITTING_USER_MESSAGE,
            LiveVoiceSessionState.PROCESSING,
            LiveVoiceSessionState.LISTENING,
            LiveVoiceSessionState.MUTED,
            LiveVoiceSessionState.PERMISSION_REQUIRED,
            LiveVoiceSessionState.ERROR,
            LiveVoiceSessionState.ENDING
        ),
        LiveVoiceSessionState.INTERRUPTING_ASSISTANT to setOf(
            LiveVoiceSessionState.RECOVERING_USER_UTTERANCE,
            LiveVoiceSessionState.LISTENING,
            LiveVoiceSessionState.MUTED,
            LiveVoiceSessionState.PERMISSION_REQUIRED,
            LiveVoiceSessionState.ERROR,
            LiveVoiceSessionState.ENDING
        ),
        LiveVoiceSessionState.RECOVERING_USER_UTTERANCE to setOf(
            LiveVoiceSessionState.USER_SPEAKING,
            LiveVoiceSessionState.USER_PAUSED,
            LiveVoiceSessionState.FINALISING_TRANSCRIPT,
            LiveVoiceSessionState.SUBMITTING_USER_MESSAGE,
            LiveVoiceSessionState.PROCESSING,
            LiveVoiceSessionState.LISTENING,
            LiveVoiceSessionState.INTERRUPTING_ASSISTANT,
            LiveVoiceSessionState.MUTED,
            LiveVoiceSessionState.PERMISSION_REQUIRED,
            LiveVoiceSessionState.ERROR,
            LiveVoiceSessionState.ENDING
        ),
        LiveVoiceSessionState.FINALISING_TRANSCRIPT to setOf(
            LiveVoiceSessionState.SUBMITTING_USER_MESSAGE,
            LiveVoiceSessionState.PROCESSING,
            LiveVoiceSessionState.USER_SPEAKING,
            LiveVoiceSessionState.LISTENING,
            LiveVoiceSessionState.INTERRUPTING_ASSISTANT,
            LiveVoiceSessionState.RECOVERING_USER_UTTERANCE,
            LiveVoiceSessionState.MUTED,
            LiveVoiceSessionState.PERMISSION_REQUIRED,
            LiveVoiceSessionState.ERROR,
            LiveVoiceSessionState.ENDING
        ),
        LiveVoiceSessionState.SUBMITTING_USER_MESSAGE to setOf(
            LiveVoiceSessionState.PROCESSING,
            LiveVoiceSessionState.LISTENING,
            LiveVoiceSessionState.INTERRUPTING_ASSISTANT,
            LiveVoiceSessionState.RECOVERING_USER_UTTERANCE,
            LiveVoiceSessionState.MUTED,
            LiveVoiceSessionState.ERROR,
            LiveVoiceSessionState.ENDING
        ),
        LiveVoiceSessionState.PROCESSING to setOf(
            LiveVoiceSessionState.ASSISTANT_SPEAKING,
            LiveVoiceSessionState.LISTENING,
            LiveVoiceSessionState.INTERRUPTING_ASSISTANT,
            LiveVoiceSessionState.RECOVERING_USER_UTTERANCE,
            LiveVoiceSessionState.MUTED,
            LiveVoiceSessionState.ERROR,
            LiveVoiceSessionState.ENDING
        ),
        LiveVoiceSessionState.ASSISTANT_SPEAKING to setOf(
            LiveVoiceSessionState.LISTENING,
            LiveVoiceSessionState.INTERRUPTING_ASSISTANT,
            LiveVoiceSessionState.RECOVERING_USER_UTTERANCE,
            LiveVoiceSessionState.MUTED,
            LiveVoiceSessionState.ERROR,
            LiveVoiceSessionState.ENDING
        ),
        LiveVoiceSessionState.MUTED to setOf(
            LiveVoiceSessionState.LISTENING,
            LiveVoiceSessionState.ASSISTANT_SPEAKING,
            LiveVoiceSessionState.ERROR,
            LiveVoiceSessionState.ENDING,
            LiveVoiceSessionState.IDLE
        ),
        LiveVoiceSessionState.PERMISSION_REQUIRED to setOf(
            LiveVoiceSessionState.STARTING,
            LiveVoiceSessionState.LISTENING,
            LiveVoiceSessionState.ENDING,
            LiveVoiceSessionState.IDLE,
            LiveVoiceSessionState.ERROR
        ),
        LiveVoiceSessionState.ERROR to setOf(
            LiveVoiceSessionState.STARTING,
            LiveVoiceSessionState.LISTENING,
            LiveVoiceSessionState.MUTED,
            LiveVoiceSessionState.PERMISSION_REQUIRED,
            LiveVoiceSessionState.ENDING,
            LiveVoiceSessionState.IDLE
        ),
        LiveVoiceSessionState.ENDING to setOf(
            LiveVoiceSessionState.IDLE
        )
    )

    fun canTransition(from: LiveVoiceSessionState, to: LiveVoiceSessionState): Boolean {
        val f = from.canonical()
        val t = to.canonical()
        if (f == t) return true
        return allowed[f]?.contains(t) == true
    }

    fun transition(current: LiveVoiceSessionState, next: LiveVoiceSessionState): LiveVoiceSessionState {
        val f = current.canonical()
        val t = next.canonical()
        return if (canTransition(f, t)) t else f
    }
}

/**
 * Configurable Voice Activity Detection (VAD) and utterance endpointing thresholds.
 * Uses hysteresis (separate start and stop thresholds), sustained onset windowing,
 * adaptive noise floor locked during active speech, and configurable interruption recovery.
 *
 * NOTE: Android SpeechRecognizer.onRmsChanged provides device-dependent energy values,
 * NOT raw PCM samples. Raw PCM pre-roll recovery requires a single-owner AudioRecord pipeline.
 */
data class VadConfig(
    val minSpeechStartRmsDb: Float = 2.6f,
    val minSpeechStopRmsDb: Float = 1.4f,
    val startNoiseOffsetDb: Float = 2.4f,
    val stopNoiseOffsetDb: Float = 1.2f,
    val bargeInRmsDb: Float = 7.2f,
    val speechStartMinMs: Long = 220L,
    val onsetActiveRatioMin: Float = 0.6f,
    val bargeInMinMs: Long = 300L,
    val shortPauseGraceMs: Long = 480L,
    val silenceEndpointMs: Long = 1450L,
    val thinkingGraceMs: Long = 2200L,
    val maxUtteranceMs: Long = 45_000L,
    val interruptionRecoveryWindowMs: Long = 3000L
) {
    val clampedRecoveryWindowMs: Long
        get() = interruptionRecoveryWindowMs.coerceIn(1000L, 5000L)
}

/**
 * Single explicit turn object tracking pre-interruption fragments and merged recovery state.
 */
data class VoiceTurnRecord(
    val turnId: String,
    val generationId: Long,
    val startedAtMs: Long,
    val preInterruptionFragment: String = "",
    val mergedTranscript: String = "",
    val interruptedAtMs: Long? = null,
    val recoveryDeadlineMs: Long? = null,
    val submitted: Boolean = false,
    val wasRecovered: Boolean = false
)

/**
 * In-progress live voice transcript rendered inside the normal conversation stream.
 * Replaced seamlessly by the committed Room MessageEntity using the exact same [id].
 */
data class ProvisionalVoiceMessage(
    val id: String,
    val content: String,
    val createdAtMs: Long,
    val voiceSessionId: String,
    val phase: String = "listening" // "listening" | "recovering" | "finalising" | "submitting"
)

/**
 * Measured latency checkpoints for voice-chat diagnostics (no fabricated timings).
 */
data class VoiceTurnLatency(
    val sessionId: String,
    val turnId: String,
    val micStartRequestMs: Long? = null,
    val listeningReadyMs: Long? = null,
    val firstSpeechDetectedMs: Long? = null,
    val firstInterimTranscriptMs: Long? = null,
    val speechEndMs: Long? = null,
    val finalTranscriptMs: Long? = null,
    val utteranceSubmitMs: Long? = null,
    val firstResponseTextMs: Long? = null,
    val firstSpokenAudioMs: Long? = null,
    val bargeInDetectedMs: Long? = null,
    val ttsStoppedMs: Long? = null,
    val recoveredTranscriptSubmittedMs: Long? = null,
    val nextListeningReadyMs: Long? = null
)

/**
 * Dedicated voice-mode session instruction initialized ONCE when a Live Voice-Chat
 * session starts and associated with that session ID (never re-injected into every chunk).
 */
data class VoiceSessionInstruction(
    val sessionId: String,
    val initializedAtMs: Long,
    val instructionText: String,
    val turnCount: Int = 0,
    val recoveryWindowMs: Long = 3000L
) {
    companion object {
        const val DEFAULT_VOICE_INSTRUCTION: String =
            "Speak naturally, warmly, and conversationally. Prefer concise, direct spoken answers " +
                "unless the user asks for more detail. Avoid headings, markdown, long lists, or " +
                "formatting that sounds unnatural aloud. Ask only one question at a time when " +
                "clarification is needed. Respond naturally to interruptions and subject changes. " +
                "Preserve the context of the active conversation. Never invent information or pretend " +
                "an action succeeded. Clearly communicate uncertainty."

        fun createNew(recoveryWindowMs: Long = 3000L): VoiceSessionInstruction = VoiceSessionInstruction(
            sessionId = "vs_${UUID.randomUUID().toString().replace("-", "").take(16)}",
            initializedAtMs = System.currentTimeMillis(),
            instructionText = DEFAULT_VOICE_INSTRUCTION,
            turnCount = 0,
            recoveryWindowMs = recoveryWindowMs.coerceIn(1000L, 5000L)
        )
    }
}

/**
 * Chronologically merge two transcript fragments while deduplicating overlapping
 * boundary words (without deleting meaningful repeated words elsewhere).
 */
object VoiceTranscriptMerger {
    private fun norm(word: String): String =
        word.lowercase().trim { !it.isLetterOrDigit() }

    fun merge(before: String, after: String): String {
        val cleanBefore = before.trim().replace(Regex("\\s+"), " ")
        val cleanAfter = after.trim().replace(Regex("\\s+"), " ")
        if (cleanBefore.isEmpty()) return cleanAfter
        if (cleanAfter.isEmpty()) return cleanBefore

        val aWords = cleanBefore.split(" ")
        val bWords = cleanAfter.split(" ")
        val aNorm = aWords.map(::norm)
        val bNorm = bWords.map(::norm)

        val aJoined = aNorm.joinToString(" ")
        val bJoined = bNorm.joinToString(" ")
        if (aJoined.isNotEmpty() && bJoined.startsWith(aJoined)) return cleanAfter
        if (bJoined.isNotEmpty() && aJoined.endsWith(bJoined)) return cleanBefore

        val maxOverlap = minOf(12, aWords.size, bWords.size)
        var overlapLen = 0
        for (len in maxOverlap downTo 1) {
            var allMatch = true
            for (i in 0 until len) {
                val aw = aNorm[aWords.size - len + i]
                val bw = bNorm[i]
                if (aw.isEmpty() || bw.isEmpty() || aw != bw) {
                    allMatch = false
                    break
                }
            }
            if (allMatch) {
                overlapLen = len
                break
            }
        }
        return (aWords + bWords.drop(overlapLen)).joinToString(" ").trim()
    }

    /**
     * Heuristic check to avoid echoing PICO's own loudspeaker output back as user speech.
     */
    fun isLikelyAssistantEcho(candidate: String, assistantText: String): Boolean {
        val c = candidate.lowercase().replace(Regex("[^\\p{L}\\p{N}\\s]"), "").replace(Regex("\\s+"), " ").trim()
        val a = assistantText.lowercase().replace(Regex("[^\\p{L}\\p{N}\\s]"), "").replace(Regex("\\s+"), " ").trim()
        if (c.length < 6 || a.isEmpty()) return false
        if (a.contains(c)) return true
        val cWords = c.split(" ").filter { it.length >= 2 }
        if (cWords.size < 3) return false
        val aSet = a.split(" ").toSet()
        val matched = cWords.count { aSet.contains(it) }
        return matched.toFloat() / cWords.size.toFloat() >= 0.85f
    }
}

sealed class VadSignal {
    data object Noise : VadSignal()
    data object SpeechStarted : VadSignal()
    data object Speaking : VadSignal()
    data class ShortPause(val silenceMs: Long) : VadSignal()
    data class ThinkingPause(val silenceMs: Long) : VadSignal()
    data class UtteranceComplete(val silenceMs: Long, val reason: String) : VadSignal()
    data class BargeInDetected(val rmsDb: Float) : VadSignal()
}

/**
 * Upgraded adaptive RMS-based Voice Activity & Endpoint Detector with:
 *  - Invalid/non-finite frame guard
 *  - Hysteresis (higher start threshold, lower hold/stop threshold)
 *  - Sustained onset window + active-frame ratio (rejects bumps/clicks/taps)
 *  - Noise-floor adaptation locked during active speech
 *  - Natural pause & unfinished-phrase grace periods
 */
class AndroidVadEndpointDetector(
    private val config: VadConfig = VadConfig()
) {
    private var noiseFloorDb: Float = 0.5f
    private var speechCandidateStartMs: Long? = null
    private var onsetWindow: ArrayDeque<Boolean> = ArrayDeque()
    private var speechStartedAtMs: Long? = null
    private var lastVoiceMs: Long? = null
    private var bargeInCandidateStartMs: Long? = null
    private var bargeInWindow: ArrayDeque<Boolean> = ArrayDeque()
    private var inSpeech: Boolean = false

    private val thinkingTail = Regex(
        "\\b(um+|uh+|er+|well|and|but|or|so|because|like|maybe|actually|if|when|that|the|to|of|a|an|wait|whether|with|for|about|in|on)\\s*$",
        RegexOption.IGNORE_CASE
    )

    fun currentNoiseFloorDb(): Float = noiseFloorDb

    fun resetTurn() {
        speechCandidateStartMs = null
        onsetWindow.clear()
        speechStartedAtMs = null
        lastVoiceMs = null
        bargeInCandidateStartMs = null
        bargeInWindow.clear()
        inSpeech = false
    }

    private fun pushWindow(window: ArrayDeque<Boolean>, value: Boolean, maxLen: Int): Float {
        window.addLast(value)
        while (window.size > maxLen) window.removeFirst()
        return window.count { it }.toFloat() / window.size.toFloat()
    }

    fun processRms(
        rmsdB: Float,
        nowMs: Long,
        isAssistantSpeaking: Boolean,
        currentTranscript: String,
        recognizerHasActiveSpeech: Boolean = false
    ): VadSignal {
        if (!rmsdB.isFinite() || rmsdB < 0f) {
            return VadSignal.Noise
        }

        if (isAssistantSpeaking) {
            val bargeThreshold = maxOf(config.bargeInRmsDb, noiseFloorDb + 6.0f)
            val isStrong = rmsdB >= bargeThreshold
            val ratio = pushWindow(bargeInWindow, isStrong, 12)
            if (isStrong) {
                val start = bargeInCandidateStartMs ?: nowMs.also { bargeInCandidateStartMs = it }
                if (nowMs - start >= config.bargeInMinMs && ratio >= 0.55f) {
                    bargeInCandidateStartMs = null
                    bargeInWindow.clear()
                    inSpeech = true
                    speechStartedAtMs = nowMs
                    lastVoiceMs = nowMs
                    return VadSignal.BargeInDetected(rmsdB)
                }
            } else if (ratio < 0.25f) {
                bargeInCandidateStartMs = null
            }
            return VadSignal.Noise
        }

        bargeInCandidateStartMs = null
        bargeInWindow.clear()

        val startThreshold = maxOf(config.minSpeechStartRmsDb, noiseFloorDb + config.startNoiseOffsetDb)
        val stopThreshold = maxOf(config.minSpeechStopRmsDb, noiseFloorDb + config.stopNoiseOffsetDb)

        if (!inSpeech) {
            val isCandidate = rmsdB >= startThreshold
            // Adapt noise floor ONLY during quiet, non-speech frames
            if (!isCandidate && !recognizerHasActiveSpeech) {
                val clamped = rmsdB.coerceIn(0f, maxOf(3.0f, noiseFloorDb + 1.2f))
                noiseFloorDb = noiseFloorDb * 0.96f + clamped * 0.04f
            }

            val ratio = pushWindow(onsetWindow, isCandidate, 8)
            if (isCandidate) {
                val start = speechCandidateStartMs ?: nowMs.also { speechCandidateStartMs = it }
                if (nowMs - start >= config.speechStartMinMs && ratio >= config.onsetActiveRatioMin) {
                    inSpeech = true
                    speechStartedAtMs = start
                    lastVoiceMs = nowMs
                    onsetWindow.clear()
                    return VadSignal.SpeechStarted
                }
            } else if (ratio < 0.25f) {
                speechCandidateStartMs = null
            }
            return VadSignal.Noise
        }

        // Hysteresis hold while already in speech
        if (rmsdB >= stopThreshold) {
            lastVoiceMs = nowMs
            val started = speechStartedAtMs
            if (started != null && nowMs - started >= config.maxUtteranceMs) {
                resetTurn()
                return VadSignal.UtteranceComplete(0L, "max_duration")
            }
            return VadSignal.Speaking
        }

        val started = speechStartedAtMs
        if (started != null && nowMs - started >= config.maxUtteranceMs) {
            val silenceMs = (nowMs - (lastVoiceMs ?: nowMs)).coerceAtLeast(0L)
            resetTurn()
            return VadSignal.UtteranceComplete(silenceMs, "max_duration")
        }

        val silenceMs = (nowMs - (lastVoiceMs ?: nowMs)).coerceAtLeast(0L)
        val trimmed = currentTranscript.trim()
        val looksIncomplete = trimmed.isNotEmpty() && thinkingTail.containsMatchIn(trimmed)
        val endpointMs = if (looksIncomplete) config.thinkingGraceMs else config.silenceEndpointMs

        return when {
            silenceMs >= endpointMs -> {
                resetTurn()
                VadSignal.UtteranceComplete(silenceMs, "silence")
            }
            looksIncomplete && silenceMs >= config.shortPauseGraceMs ->
                VadSignal.ThinkingPause(silenceMs)
            silenceMs >= config.shortPauseGraceMs ->
                VadSignal.ShortPause(silenceMs)
            else -> VadSignal.Speaking
        }
    }
}
