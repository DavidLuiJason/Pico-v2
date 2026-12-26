package com.pico.companion.voice

import android.content.Intent
import com.pico.companion.core.PicoCore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import java.util.UUID
import java.util.concurrent.atomic.AtomicLong

/**
 * Orchestrates PICO's two cleanly separated voice experiences:
 *
 *  1. **Dictation / Recording mode** (`startDictation` / `stopDictation` / `cancelDictation`):
 *     - Streams live partial text, inserts final text INTO the composer while preserving
 *       any existing typed text, lets the user edit before sending, and NEVER starts live voice chat.
 *
 *  2. **Dedicated Live Voice-Chat mode** (`startVoiceSession` / `toggleMute` / `interruptAndListen` / `endVoiceSession`):
 *     - Enforces explicit [VoiceSessionStateMachine] transitions.
 *     - Tracks generation IDs so late responses or TTS callbacks from an interrupted turn NEVER overwrite a newer turn.
 *     - Preserves pre-interruption user transcript fragments across interruption and merges chronologically
 *       with deduplicated boundary overlap via [VoiceTranscriptMerger].
 *     - Filters likely loudspeaker echo of PICO's own spoken output.
 *     - Initializes [VoiceSessionInstruction] ONCE per session.
 */
class VoiceConversationManager(
    private val speechRecognizer: OfflineSpeechRecognizer,
    private val speechOutput: SpeechOutputCoordinator,
    private val voiceModelManager: VoiceModelManager,
    private val picoCore: PicoCore,
    private val vadConfig: VadConfig = VadConfig()
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val vadDetector = AndroidVadEndpointDetector(vadConfig)
    private val generationCounter = AtomicLong(0L)

    private val _draftTranscript = MutableStateFlow("")
    val draftTranscript: StateFlow<String> = _draftTranscript.asStateFlow()

    private val _isDictating = MutableStateFlow(false)
    val isDictating: StateFlow<Boolean> = _isDictating.asStateFlow()

    private val _statusMessage = MutableStateFlow<String?>(null)
    val statusMessage: StateFlow<String?> = _statusMessage.asStateFlow()

    // Dedicated Live Voice-Chat state (kept cleanly separate from dictation/text-chat)
    private val _liveSessionActive = MutableStateFlow(false)
    val liveSessionActive: StateFlow<Boolean> = _liveSessionActive.asStateFlow()

    private val _liveSessionState = MutableStateFlow(LiveVoiceSessionState.IDLE)
    val liveSessionState: StateFlow<LiveVoiceSessionState> = _liveSessionState.asStateFlow()

    private val _liveSessionMuted = MutableStateFlow(false)
    val liveSessionMuted: StateFlow<Boolean> = _liveSessionMuted.asStateFlow()

    private val _liveUserTranscript = MutableStateFlow("")
    val liveUserTranscript: StateFlow<String> = _liveUserTranscript.asStateFlow()

    private val _liveAssistantCaption = MutableStateFlow("")
    val liveAssistantCaption: StateFlow<String> = _liveAssistantCaption.asStateFlow()

    private val _liveSessionError = MutableStateFlow<String?>(null)
    val liveSessionError: StateFlow<String?> = _liveSessionError.asStateFlow()

    private val _provisionalVoiceMessage = MutableStateFlow<ProvisionalVoiceMessage?>(null)
    val provisionalVoiceMessage: StateFlow<ProvisionalVoiceMessage?> = _provisionalVoiceMessage.asStateFlow()

    private var activeVoiceSession: VoiceSessionInstruction? = null
    private var currentTurn: VoiceTurnRecord? = null
    private var activeProvisionalMessageId: String? = null
    private var lastAssistantSpokenText: String = ""
    private var lastSubmittedUserText: String = ""
    private var liveSubmittingTurn = false

    val partialTranscript: StateFlow<String> = speechRecognizer.partialTranscript
    val rmsDb: StateFlow<Float> = speechRecognizer.rmsDb
    val ttsAvailability: StateFlow<OfflineVoiceAvailability> = speechOutput.availability
    val currentSentenceIndex: StateFlow<Int> = speechOutput.currentIndex
    val totalSentences: StateFlow<Int> = speechOutput.totalSentences

    val conversationState: StateFlow<VoiceConversationState> = combine(
        speechRecognizer.state,
        picoCore.isProcessing,
        speechOutput.state
    ) { recState, isProcessing, ttsState ->
        when {
            recState == VoiceConversationState.PERMISSION_REQUIRED -> VoiceConversationState.PERMISSION_REQUIRED
            recState == VoiceConversationState.LISTENING -> VoiceConversationState.LISTENING
            isProcessing || recState == VoiceConversationState.PROCESSING -> VoiceConversationState.PROCESSING
            ttsState == VoiceConversationState.PAUSED -> VoiceConversationState.PAUSED
            ttsState == VoiceConversationState.SPEAKING -> VoiceConversationState.SPEAKING
            recState == VoiceConversationState.ERROR || ttsState == VoiceConversationState.ERROR -> VoiceConversationState.ERROR
            else -> VoiceConversationState.READY
        }
    }.stateIn(scope, SharingStarted.Eagerly, VoiceConversationState.READY)

    init {
        // Loop back to listening automatically after PICO finishes speaking in Live Voice-Chat mode,
        // guarded by the active generation ID so stale TTS completion cannot revive a cancelled turn.
        speechOutput.setOnQueueCompletedListener {
            val expectedGen = generationCounter.get()
            scope.launch {
                if (expectedGen != generationCounter.get()) return@launch
                if (_liveSessionActive.value && !liveSubmittingTurn) {
                    if (_liveSessionMuted.value) {
                        transitionState(LiveVoiceSessionState.MUTED)
                    } else {
                        delay(120L)
                        if (expectedGen == generationCounter.get() && _liveSessionActive.value && !_liveSessionMuted.value) {
                            beginLiveListeningTurn(preserveRecovery = false)
                        }
                    }
                }
            }
        }
    }

    private fun transitionState(next: LiveVoiceSessionState) {
        _liveSessionState.value = VoiceSessionStateMachine.transition(_liveSessionState.value, next)
    }

    private fun updateProvisionalBubble(text: String, phase: String): String {
        val sessionId = activeVoiceSession?.sessionId ?: "voice_local"
        val id = activeProvisionalMessageId ?: UUID.randomUUID().toString().also {
            activeProvisionalMessageId = it
        }
        val existingCreatedAt = _provisionalVoiceMessage.value?.takeIf { it.id == id }?.createdAtMs
            ?: System.currentTimeMillis()
        _provisionalVoiceMessage.value = ProvisionalVoiceMessage(
            id = id,
            content = text,
            createdAtMs = existingCreatedAt,
            voiceSessionId = sessionId,
            phase = phase
        )
        return id
    }

    fun hasMicrophonePermission(): Boolean = speechRecognizer.hasMicrophonePermission()

    fun checkOfflineSttAvailability(): OfflineSpeechAvailability = speechRecognizer.checkAvailability()

    fun checkOfflineTtsAvailability(): OfflineVoiceAvailability = speechOutput.configureOfflineVoice()

    fun listModels(): List<VoiceModelDescriptor> = voiceModelManager.listModels()

    fun createInstallVoiceDataIntent(): Intent = speechOutput.createInstallVoiceDataIntent()

    fun updateDraftTranscript(text: String) {
        _draftTranscript.value = text
    }

    fun onPermissionDenied() {
        speechRecognizer.markPermissionRequired()
        _isDictating.value = false
        _statusMessage.value = speechRecognizer.lastError.value
        if (_liveSessionActive.value) {
            _liveSessionError.value = speechRecognizer.lastError.value
            transitionState(LiveVoiceSessionState.PERMISSION_REQUIRED)
        }
    }

    // ---- Mode 1: Dedicated Dictation / Recording (NEVER starts live voice chat) ----

    fun startDictation() {
        if (_liveSessionActive.value) return
        if (speechOutput.state.value == VoiceConversationState.SPEAKING ||
            speechOutput.state.value == VoiceConversationState.PAUSED
        ) {
            speechOutput.stop()
        }
        _statusMessage.value = null
        _isDictating.value = true
        speechRecognizer.startListening(
            silenceEndpointMs = vadConfig.silenceEndpointMs
        ) { transcript ->
            _isDictating.value = false
            appendTranscriptPreservingExistingText(transcript)
            _statusMessage.value = "Dictation added. Edit if needed, then tap Send."
        }
    }

    fun stopDictation() {
        if (!_isDictating.value) return
        _isDictating.value = false
        speechRecognizer.stopListeningAndKeepPartial()
    }

    fun cancelDictation() {
        _isDictating.value = false
        speechRecognizer.cancelListening()
        _statusMessage.value = "Dictation cancelled."
    }

    private fun appendTranscriptPreservingExistingText(transcript: String) {
        val clean = transcript.trim()
        if (clean.isEmpty()) return
        val existing = _draftTranscript.value.trim()
        _draftTranscript.value = if (existing.isEmpty()) clean else "$existing $clean"
    }

    fun startListening() = startDictation()
    fun cancelListening() = cancelDictation()

    // ---- Mode 2: Dedicated Live Voice-Chat Session ----

    fun startVoiceSession() {
        if (_isDictating.value) cancelDictation()
        speechOutput.stop()

        val session = VoiceSessionInstruction.createNew(vadConfig.clampedRecoveryWindowMs)
        activeVoiceSession = session
        generationCounter.incrementAndGet()
        currentTurn = null
        activeProvisionalMessageId = null
        lastAssistantSpokenText = ""
        lastSubmittedUserText = ""
        _liveSessionActive.value = true
        _liveSessionMuted.value = false
        _liveUserTranscript.value = ""
        _provisionalVoiceMessage.value = null
        _liveAssistantCaption.value = ""
        _liveSessionError.value = null
        liveSubmittingTurn = false
        _liveSessionState.value = LiveVoiceSessionState.IDLE
        transitionState(LiveVoiceSessionState.STARTING)
        vadDetector.resetTurn()

        if (!hasMicrophonePermission()) {
            _liveSessionError.value = "Microphone permission is required for live voice chat."
            transitionState(LiveVoiceSessionState.PERMISSION_REQUIRED)
            return
        }

        // Notify backend once per session (non-blocking; offline voice commands work immediately)
        scope.launch {
            picoCore.startRemoteVoiceSession(session.sessionId)
        }

        beginLiveListeningTurn(preserveRecovery = false)
    }

    private fun beginLiveListeningTurn(preserveRecovery: Boolean) {
        if (!_liveSessionActive.value || _liveSessionMuted.value) return
        val loopGen = generationCounter.get()
        vadDetector.resetTurn()
        _liveSessionError.value = null
        if (preserveRecovery) {
            transitionState(LiveVoiceSessionState.RECOVERING_USER_UTTERANCE)
        } else {
            transitionState(LiveVoiceSessionState.LISTENING)
        }

        speechRecognizer.startListening(
            silenceEndpointMs = vadConfig.silenceEndpointMs,
            onRms = { rms ->
                if (loopGen != generationCounter.get()) return@startListening
                val isSpeaking = speechOutput.state.value == VoiceConversationState.SPEAKING
                val preFrag = currentTurn?.preInterruptionFragment.orEmpty()
                val liveCombined = if (preFrag.isNotEmpty()) {
                    VoiceTranscriptMerger.merge(preFrag, speechRecognizer.partialTranscript.value)
                } else {
                    speechRecognizer.partialTranscript.value
                }
                val signal = vadDetector.processRms(
                    rmsdB = rms,
                    nowMs = System.currentTimeMillis(),
                    isAssistantSpeaking = isSpeaking,
                    currentTranscript = liveCombined,
                    recognizerHasActiveSpeech = liveCombined.isNotBlank()
                )
                when (signal) {
                    is VadSignal.BargeInDetected -> {
                        if (isSpeaking) interruptAndListen()
                    }
                    is VadSignal.SpeechStarted, is VadSignal.Speaking -> {
                        if (!isSpeaking && !liveSubmittingTurn && !preserveRecovery) {
                            transitionState(LiveVoiceSessionState.USER_SPEAKING)
                        }
                    }
                    is VadSignal.ShortPause, is VadSignal.ThinkingPause -> {
                        if (!isSpeaking && !liveSubmittingTurn) {
                            transitionState(LiveVoiceSessionState.USER_PAUSED)
                        }
                    }
                    is VadSignal.UtteranceComplete -> {
                        if (!isSpeaking && !liveSubmittingTurn && liveCombined.isNotBlank()) {
                            submitLiveUtterance(liveCombined)
                        }
                    }
                    else -> Unit
                }
            },
            onPartial = { partial ->
                if (!_liveSessionActive.value || loopGen != generationCounter.get()) return@startListening
                val isSpeaking = speechOutput.state.value == VoiceConversationState.SPEAKING
                if (isSpeaking && VoiceTranscriptMerger.isLikelyAssistantEcho(partial, lastAssistantSpokenText)) {
                    return@startListening
                }
                val preFrag = currentTurn?.preInterruptionFragment.orEmpty()
                val combined = if (preFrag.isNotEmpty()) {
                    VoiceTranscriptMerger.merge(preFrag, partial)
                } else {
                    partial
                }
                _liveUserTranscript.value = combined
                if (combined.isNotBlank()) {
                    val phase = if (preserveRecovery || _liveSessionState.value.canonical() == LiveVoiceSessionState.RECOVERING_USER_UTTERANCE) {
                        "recovering"
                    } else {
                        "listening"
                    }
                    updateProvisionalBubble(combined, phase)
                }
            },
            onResult = { finalTranscript ->
                if (!_liveSessionActive.value || _liveSessionMuted.value) return@startListening
                if (loopGen != generationCounter.get()) return@startListening
                val isSpeaking = speechOutput.state.value == VoiceConversationState.SPEAKING
                if (isSpeaking && VoiceTranscriptMerger.isLikelyAssistantEcho(finalTranscript, lastAssistantSpokenText)) {
                    return@startListening
                }
                submitLiveUtterance(finalTranscript)
            }
        )

        if (speechRecognizer.state.value == VoiceConversationState.ERROR) {
            if (preserveRecovery) {
                // Honest recovery failure: never invent missing words
                _liveSessionError.value = "I missed part of what you said. Please repeat it."
                currentTurn = null
                activeProvisionalMessageId = null
                _provisionalVoiceMessage.value = null
                transitionState(LiveVoiceSessionState.LISTENING)
            } else {
                _liveSessionError.value = speechRecognizer.lastError.value
                transitionState(LiveVoiceSessionState.ERROR)
            }
        }
    }

    private fun submitLiveUtterance(utterance: String) {
        val clean = utterance.trim()
        val session = activeVoiceSession ?: return
        if (clean.isEmpty() || liveSubmittingTurn) return

        val activeTurn = currentTurn
        if (activeTurn?.submitted == true) return
        val merged = if (activeTurn != null && activeTurn.preInterruptionFragment.isNotEmpty()) {
            VoiceTranscriptMerger.merge(activeTurn.preInterruptionFragment, clean)
        } else {
            clean
        }
        if (merged.isEmpty()) return

        currentTurn = null
        liveSubmittingTurn = true
        lastSubmittedUserText = merged
        val turnGen = generationCounter.incrementAndGet()
        _liveUserTranscript.value = merged
        _liveAssistantCaption.value = ""
        transitionState(LiveVoiceSessionState.FINALISING_TRANSCRIPT)
        val committedMessageId = updateProvisionalBubble(merged, "finalising")
        transitionState(LiveVoiceSessionState.SUBMITTING_USER_MESSAGE)
        updateProvisionalBubble(merged, "submitting")
        activeVoiceSession = session.copy(turnCount = session.turnCount + 1)

        scope.launch {
            try {
                // Clear provisional bubble when handing off the exact same ID to canonical Room persistence
                activeProvisionalMessageId = null
                _provisionalVoiceMessage.value = null
                transitionState(LiveVoiceSessionState.PROCESSING)

                val replyText = picoCore.handleVoiceSessionTurn(
                    rawInput = merged,
                    voiceSessionId = session.sessionId,
                    messageId = committedMessageId
                )
                // Ignore stale responses if the user interrupted or ended the session while waiting
                if (!_liveSessionActive.value || turnGen != generationCounter.get()) return@launch

                lastAssistantSpokenText = replyText.orEmpty()
                _liveAssistantCaption.value = replyText.orEmpty()
                if (!replyText.isNullOrBlank()) {
                    transitionState(LiveVoiceSessionState.ASSISTANT_SPEAKING)
                    val started = speechOutput.speak(replyText, requireOfflineVoice = true)
                    if (!started) {
                        _liveSessionError.value = speechOutput.lastError.value
                        transitionState(LiveVoiceSessionState.LISTENING)
                        delay(400L)
                        if (_liveSessionActive.value && !_liveSessionMuted.value && turnGen == generationCounter.get()) {
                            beginLiveListeningTurn(preserveRecovery = false)
                        }
                    }
                } else {
                    beginLiveListeningTurn(preserveRecovery = false)
                }
            } finally {
                if (turnGen == generationCounter.get()) {
                    liveSubmittingTurn = false
                }
            }
        }
    }

    /**
     * Stops PICO's speech immediately, invalidates the old response generation,
     * PRESERVES the user's pre-interruption transcript fragment, and opens a
     * recovering listening turn so the complete utterance is merged and sent once.
     */
    fun interruptAndListen() {
        if (!_liveSessionActive.value) return
        val nowMs = System.currentTimeMillis()
        val newGen = generationCounter.incrementAndGet()

        // Preserve any partial/pre-interruption fragment BEFORE stopping recognizer
        val existingPre = currentTurn?.preInterruptionFragment.orEmpty()
        val livePartial = speechRecognizer.partialTranscript.value.trim().ifEmpty {
            _liveUserTranscript.value.trim()
        }
        val seedBase = if (livePartial.isNotEmpty()) {
            livePartial
        } else if (_liveSessionState.value.canonical() == LiveVoiceSessionState.PROCESSING) {
            lastSubmittedUserText
        } else {
            ""
        }
        val preserved = VoiceTranscriptMerger.merge(existingPre, seedBase)

        speechOutput.stop()
        speechRecognizer.cancelListening()
        vadDetector.resetTurn()
        liveSubmittingTurn = false

        val recoveryWindow = activeVoiceSession?.recoveryWindowMs ?: vadConfig.clampedRecoveryWindowMs
        currentTurn = VoiceTurnRecord(
            turnId = "vt_${newGen}_$nowMs",
            generationId = newGen,
            startedAtMs = nowMs,
            preInterruptionFragment = preserved,
            mergedTranscript = preserved,
            interruptedAtMs = nowMs,
            recoveryDeadlineMs = nowMs + recoveryWindow,
            submitted = false,
            wasRecovered = preserved.isNotEmpty()
        )

        _liveUserTranscript.value = preserved
        if (preserved.isNotEmpty()) {
            updateProvisionalBubble(preserved, "recovering")
        } else {
            activeProvisionalMessageId = null
            _provisionalVoiceMessage.value = null
        }
        _liveSessionError.value = null
        transitionState(LiveVoiceSessionState.INTERRUPTING_ASSISTANT)

        scope.launch {
            delay(90L)
            if (!_liveSessionActive.value || newGen != generationCounter.get()) return@launch
            if (_liveSessionMuted.value) {
                transitionState(LiveVoiceSessionState.MUTED)
            } else {
                beginLiveListeningTurn(preserveRecovery = true)
            }
        }
    }

    fun toggleMute() {
        if (!_liveSessionActive.value) return
        val nextMuted = !_liveSessionMuted.value
        _liveSessionMuted.value = nextMuted
        if (nextMuted) {
            generationCounter.incrementAndGet()
            speechRecognizer.cancelListening()
            vadDetector.resetTurn()
            transitionState(LiveVoiceSessionState.MUTED)
        } else if (speechOutput.state.value != VoiceConversationState.SPEAKING) {
            beginLiveListeningTurn(preserveRecovery = false)
        }
    }

    fun endVoiceSession() {
        val endedId = activeVoiceSession?.sessionId
        transitionState(LiveVoiceSessionState.ENDING)
        generationCounter.incrementAndGet()
        activeVoiceSession = null
        currentTurn = null
        activeProvisionalMessageId = null
        lastAssistantSpokenText = ""
        lastSubmittedUserText = ""
        _liveSessionActive.value = false
        _liveSessionMuted.value = false
        liveSubmittingTurn = false
        _liveUserTranscript.value = ""
        _provisionalVoiceMessage.value = null
        _liveAssistantCaption.value = ""
        _liveSessionError.value = null
        vadDetector.resetTurn()
        speechRecognizer.cancelListening()
        speechOutput.stop()
        _liveSessionState.value = LiveVoiceSessionState.IDLE

        if (endedId != null) {
            scope.launch { picoCore.endRemoteVoiceSession(endedId) }
        }
    }

    fun submitDraftTranscript(speakReply: Boolean = true) {
        val text = _draftTranscript.value.trim()
        if (text.isEmpty()) return
        _draftTranscript.value = ""
        _statusMessage.value = null
        scope.launch {
            picoCore.handleUserInput(text, speakReply = speakReply)
            if (speechOutput.lastError.value != null) {
                _statusMessage.value = speechOutput.lastError.value
            }
        }
    }

    fun pauseSpeech() {
        speechOutput.pause()
        _statusMessage.value =
            "Paused at sentence ${speechOutput.currentIndex.value + 1} of ${speechOutput.totalSentences.value.coerceAtLeast(1)}."
    }

    fun resumeSpeech() {
        speechOutput.resume()
        _statusMessage.value = null
    }

    fun stopSpeech() {
        speechOutput.stop()
        _statusMessage.value = null
    }

    fun clearError() {
        speechRecognizer.clearError()
        _statusMessage.value = null
        _liveSessionError.value = null
    }

    fun onBackgrounded() {
        // Respect Android foreground/background rules: never leave mic capture active.
        if (_isDictating.value) cancelDictation()
        if (_liveSessionActive.value) {
            endVoiceSession()
            _statusMessage.value = "Live voice chat stopped because PICO moved to the background."
        }
        speechRecognizer.cancelListening()
    }

    fun shutdown() {
        if (_liveSessionActive.value) endVoiceSession()
        speechOutput.setOnQueueCompletedListener(null)
        speechRecognizer.shutdown()
        speechOutput.shutdown()
        voiceModelManager.releaseLoadedModel()
    }
}
