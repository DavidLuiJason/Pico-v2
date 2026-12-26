package com.pico.companion.voice

import android.content.Context
import android.content.Intent
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.util.Locale

/**
 * Offline-verified, sentence-queued Android TextToSpeech coordinator.
 *
 * Playback position precision:
 *  - Android TextToSpeech cannot reliably pause/resume at an arbitrary mid-word offset.
 *  - PICO splits responses into sentences and tracks `currentSentenceIndex`.
 *  - Calling [pause] stops active synthesis without advancing `currentSentenceIndex`
 *    (which only increments in `onDone` after a sentence finishes speaking).
 *  - Calling [resume] continues cleanly from `currentSentenceIndex` without repeating
 *    previously completed sentences.
 *
 * Offline honesty:
 *  - Inspects `Voice.isNetworkConnectionRequired` and selects an installed local voice
 *    when available. Never claims offline speech if only a network voice exists.
 */
class SpeechOutputCoordinator(
    private val context: Context
) : TextToSpeech.OnInitListener {

    private var tts: TextToSpeech? = TextToSpeech(context.applicationContext, this)
    private var isInitialized = false
    private var activeLocale: Locale = Locale.getDefault()
    private var speechRate: Float = 0.95f

    private var sessionCounter: Long = 0L
    private var activeSessionId: Long = 0L
    private var sentences: List<String> = emptyList()
    private var currentSentenceIndex: Int = 0
    private var onQueueCompleted: (() -> Unit)? = null

    fun setOnQueueCompletedListener(listener: (() -> Unit)?) {
        onQueueCompleted = listener
    }

    private val _state = MutableStateFlow(VoiceConversationState.READY)
    val state: StateFlow<VoiceConversationState> = _state.asStateFlow()

    private val _availability = MutableStateFlow(
        OfflineVoiceAvailability(
            available = false,
            voiceName = null,
            localeTag = activeLocale.toLanguageTag(),
            requiresNetwork = true,
            missingData = false,
            languageSupported = false,
            detail = "Initializing local TextToSpeech engine..."
        )
    )
    val availability: StateFlow<OfflineVoiceAvailability> = _availability.asStateFlow()

    private val _currentIndex = MutableStateFlow(0)
    val currentIndex: StateFlow<Int> = _currentIndex.asStateFlow()

    private val _totalSentences = MutableStateFlow(0)
    val totalSentences: StateFlow<Int> = _totalSentences.asStateFlow()

    private val _lastError = MutableStateFlow<String?>(null)
    val lastError: StateFlow<String?> = _lastError.asStateFlow()

    override fun onInit(status: Int) {
        if (status != TextToSpeech.SUCCESS) {
            isInitialized = false
            _state.value = VoiceConversationState.ERROR
            _lastError.value = "Local TextToSpeech engine could not be initialized."
            _availability.value = OfflineVoiceAvailability(
                available = false,
                voiceName = null,
                localeTag = activeLocale.toLanguageTag(),
                requiresNetwork = true,
                missingData = true,
                languageSupported = false,
                detail = "No working Android TextToSpeech engine was initialized."
            )
            return
        }

        isInitialized = true
        tts?.setSpeechRate(speechRate)
        installUtteranceListener()
        configureOfflineVoice(activeLocale)
    }

    private fun installUtteranceListener() {
        tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) {
                if (!matchesCurrentUtterance(utteranceId)) return
                if (_state.value != VoiceConversationState.PAUSED) {
                    _state.value = VoiceConversationState.SPEAKING
                }
            }

            override fun onDone(utteranceId: String?) {
                if (!matchesCurrentUtterance(utteranceId)) return
                if (_state.value == VoiceConversationState.PAUSED) {
                    // User paused mid-sentence; keep position without auto-advancing.
                    return
                }
                val nextIndex = currentSentenceIndex + 1
                if (nextIndex < sentences.size) {
                    currentSentenceIndex = nextIndex
                    _currentIndex.value = nextIndex
                    speakCurrentSentence()
                } else {
                    clearQueueLocked()
                    _state.value = VoiceConversationState.READY
                    val cb = onQueueCompleted
                    cb?.invoke()
                }
            }

            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String?) {
                handleUtteranceError(utteranceId, "Speech output failed.")
            }

            override fun onError(utteranceId: String?, errorCode: Int) {
                handleUtteranceError(utteranceId, "Speech output failed (error $errorCode).")
            }
        })
    }

    private fun handleUtteranceError(utteranceId: String?, message: String) {
        if (!matchesCurrentUtterance(utteranceId)) return
        if (_state.value == VoiceConversationState.PAUSED) return
        _lastError.value = message
        _state.value = VoiceConversationState.ERROR
    }

    private fun matchesCurrentUtterance(utteranceId: String?): Boolean {
        return utteranceId == buildUtteranceId(activeSessionId, currentSentenceIndex)
    }

    private fun buildUtteranceId(sessionId: Long, index: Int): String = "pico_${sessionId}_${index}"

    /**
     * Checks language support and prefers a genuinely offline voice (`!voice.isNetworkConnectionRequired`).
     */
    fun configureOfflineVoice(locale: Locale = activeLocale): OfflineVoiceAvailability {
        activeLocale = locale
        val engine = tts
        if (!isInitialized || engine == null) {
            return _availability.value
        }

        val langStatus = engine.isLanguageAvailable(locale)
        if (langStatus == TextToSpeech.LANG_MISSING_DATA) {
            val report = OfflineVoiceAvailability(
                available = false,
                voiceName = null,
                localeTag = locale.toLanguageTag(),
                requiresNetwork = true,
                missingData = true,
                languageSupported = true,
                detail = "Offline voice data for ${locale.displayName} is missing. Download the voice package in Android Text-to-speech settings."
            )
            _availability.value = report
            return report
        }

        if (langStatus == TextToSpeech.LANG_NOT_SUPPORTED) {
            val report = OfflineVoiceAvailability(
                available = false,
                voiceName = null,
                localeTag = locale.toLanguageTag(),
                requiresNetwork = true,
                missingData = false,
                languageSupported = false,
                detail = "Language ${locale.displayName} is not supported by the installed TextToSpeech engine."
            )
            _availability.value = report
            return report
        }

        engine.language = locale
        val voices = runCatching { engine.voices.orEmpty() }.getOrDefault(emptySet())
        val offlineCandidates = voices.filter { v ->
            !v.isNetworkConnectionRequired &&
                v.locale.language.equals(locale.language, ignoreCase = true)
        }

        val exactLocaleOffline = offlineCandidates.firstOrNull { v ->
            v.locale.country.equals(locale.country, ignoreCase = true)
        }
        val chosen: Voice? = exactLocaleOffline ?: offlineCandidates.firstOrNull()

        return if (chosen != null) {
            engine.voice = chosen
            val report = OfflineVoiceAvailability(
                available = true,
                voiceName = chosen.name,
                localeTag = chosen.locale.toLanguageTag(),
                requiresNetwork = false,
                missingData = false,
                languageSupported = true,
                detail = "Using installed offline voice: ${chosen.name} (${chosen.locale.toLanguageTag()})."
            )
            _availability.value = report
            report
        } else {
            val report = OfflineVoiceAvailability(
                available = false,
                voiceName = engine.voice?.name,
                localeTag = locale.toLanguageTag(),
                requiresNetwork = true,
                missingData = true,
                languageSupported = true,
                detail = "No offline voice is installed for ${locale.displayName}. The default voice requires a network connection."
            )
            _availability.value = report
            report
        }
    }

    fun listInstalledOfflineVoices(): List<String> {
        val engine = tts ?: return emptyList()
        return runCatching {
            engine.voices.orEmpty()
                .filter { !it.isNetworkConnectionRequired }
                .map { "${it.name} (${it.locale.toLanguageTag()})" }
                .sorted()
        }.getOrDefault(emptyList())
    }

    fun createInstallVoiceDataIntent(): Intent {
        return Intent(TextToSpeech.Engine.ACTION_INSTALL_TTS_DATA)
    }

    fun setSpeechRate(rate: Float) {
        speechRate = rate.coerceIn(0.6f, 1.6f)
        tts?.setSpeechRate(speechRate)
    }

    /**
     * Starts speaking a new response from sentence 0, cleanly interrupting any prior playback.
     */
    fun speak(text: String, requireOfflineVoice: Boolean = true): Boolean {
        _lastError.value = null
        val engine = tts
        if (!isInitialized || engine == null) {
            _lastError.value = "Local speech output is still starting or unavailable."
            _state.value = VoiceConversationState.ERROR
            return false
        }

        val currentAvail = _availability.value
        if (requireOfflineVoice && (!currentAvail.available || currentAvail.requiresNetwork)) {
            _lastError.value = currentAvail.detail
            _state.value = VoiceConversationState.ERROR
            return false
        }

        val chunks = SpeechSentenceSplitter.split(text)
        if (chunks.isEmpty()) return false

        // Replace any active playback session immediately.
        activeSessionId = ++sessionCounter
        sentences = chunks
        currentSentenceIndex = 0
        _currentIndex.value = 0
        _totalSentences.value = chunks.size
        _state.value = VoiceConversationState.SPEAKING

        engine.stop()
        speakCurrentSentence()
        return true
    }

    private fun speakCurrentSentence() {
        val engine = tts ?: return
        val sentence = sentences.getOrNull(currentSentenceIndex) ?: return
        val id = buildUtteranceId(activeSessionId, currentSentenceIndex)
        val result = engine.speak(sentence, TextToSpeech.QUEUE_FLUSH, null, id)
        if (result == TextToSpeech.ERROR) {
            _lastError.value = "Could not queue sentence ${currentSentenceIndex + 1} for playback."
            _state.value = VoiceConversationState.ERROR
        }
    }

    /**
     * Pauses playback at the current sentence without discarding the remaining text.
     */
    fun pause() {
        if (_state.value != VoiceConversationState.SPEAKING) return
        _state.value = VoiceConversationState.PAUSED
        tts?.stop()
    }

    /**
     * Resumes playback from the paused/uncompleted sentence index.
     */
    fun resume() {
        if (_state.value != VoiceConversationState.PAUSED) return
        if (currentSentenceIndex >= sentences.size) {
            clearQueueLocked()
            _state.value = VoiceConversationState.READY
            return
        }
        _state.value = VoiceConversationState.SPEAKING
        speakCurrentSentence()
    }

    /**
     * Stops playback completely and clears the sentence queue.
     */
    fun stop() {
        activeSessionId = ++sessionCounter
        tts?.stop()
        clearQueueLocked()
        _state.value = VoiceConversationState.READY
    }

    private fun clearQueueLocked() {
        sentences = emptyList()
        currentSentenceIndex = 0
        _currentIndex.value = 0
        _totalSentences.value = 0
    }

    fun shutdown() {
        activeSessionId = ++sessionCounter
        tts?.stop()
        tts?.shutdown()
        tts = null
        isInitialized = false
        clearQueueLocked()
        _state.value = VoiceConversationState.READY
    }
}
