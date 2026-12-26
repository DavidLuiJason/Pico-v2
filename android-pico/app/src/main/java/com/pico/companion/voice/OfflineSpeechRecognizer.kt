package com.pico.companion.voice

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.core.content.ContextCompat
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.util.Locale

/**
 * Genuine on-device speech-to-text component for PICO Android.
 *
 * Explicit API-level compatibility (project minSdk = 26):
 *  - Android 12+ (API 31+): Uses `SpeechRecognizer.createOnDeviceSpeechRecognizer(context)`
 *    after checking `SpeechRecognizer.isOnDeviceRecognitionAvailable(context)`.
 *  - Android 8–11 (API 26–30, including Android 11 / API 30): `createOnDeviceSpeechRecognizer`
 *    does NOT exist on the platform. PICO checks [VoiceModelManager] for a local runtime model
 *    and NEVER silently falls back to a network-dependent cloud recognizer while claiming offline mode.
 *
 * Supports:
 *  - Incremental partial transcripts (`EXTRA_PARTIAL_RESULTS = true`).
 *  - Clean `stopListeningAndKeepPartial()` preserving best captured text (for dictation & recovery).
 *  - Clean `cancelListening()` discarding audio and releasing the recognizer immediately.
 *  - RMS forwarding (`onRmsChanged`). Note: RMS values alone are NOT raw PCM audio.
 */
class OfflineSpeechRecognizer(
    private val context: Context,
    private val voiceModelManager: VoiceModelManager
) {
    private val mainHandler = Handler(Looper.getMainLooper())
    private var recognizer: SpeechRecognizer? = null
    private var activeSessionId: Long = 0L

    private val _state = MutableStateFlow(VoiceConversationState.READY)
    val state: StateFlow<VoiceConversationState> = _state.asStateFlow()

    private val _partialTranscript = MutableStateFlow("")
    val partialTranscript: StateFlow<String> = _partialTranscript.asStateFlow()

    private val _rmsDb = MutableStateFlow(0f)
    val rmsDb: StateFlow<Float> = _rmsDb.asStateFlow()

    private val _lastError = MutableStateFlow<String?>(null)
    val lastError: StateFlow<String?> = _lastError.asStateFlow()

    private var onFinalTranscript: ((String) -> Unit)? = null
    private var onRmsListener: ((Float) -> Unit)? = null
    private var onPartialListener: ((String) -> Unit)? = null

    fun hasMicrophonePermission(): Boolean {
        return ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED
    }

    fun supportsOnDeviceApi31(): Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S

    fun apiCompatibilitySummary(): String = when {
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ->
            "API ${Build.VERSION.SDK_INT} (Android 12+): Platform on-device SpeechRecognizer API is supported if local language packs are installed."
        Build.VERSION.SDK_INT == Build.VERSION_CODES.R ->
            "API 30 (Android 11): SpeechRecognizer.createOnDeviceSpeechRecognizer is NOT available on Android 11. Offline STT requires a bundled local engine/model."
        else ->
            "API ${Build.VERSION.SDK_INT} (below Android 12 / API 31): On-device SpeechRecognizer API is unavailable. Offline STT requires a bundled local engine/model."
    }

    fun checkAvailability(): OfflineSpeechAvailability {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val onDeviceAvailable = runCatching {
                SpeechRecognizer.isOnDeviceRecognitionAvailable(context)
            }.getOrDefault(false)

            if (onDeviceAvailable) {
                return OfflineSpeechAvailability(
                    available = true,
                    engineName = "Android On-Device SpeechRecognizer (API ${Build.VERSION.SDK_INT})",
                    isOnDevice = true,
                    detail = "On-device speech recognition is supported by this Android device. Verify offline language packs are installed locally."
                )
            }
        }

        val localModel = voiceModelManager.getInstalledSttModel()
        if (localModel != null) {
            return OfflineSpeechAvailability(
                available = false,
                engineName = "Local STT Model (${localModel.displayName})",
                isOnDevice = true,
                detail = "A local model file is present, but native runtime inference decoding (Vosk/Sherpa-ONNX) is not bundled in this build yet."
            )
        }

        return OfflineSpeechAvailability(
            available = false,
            engineName = "None available offline",
            isOnDevice = false,
            detail = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                "This device does not report an on-device speech recognition service and no offline STT model is installed. PICO will not silently use a cloud recognizer."
            } else {
                apiCompatibilitySummary()
            }
        )
    }

    fun startListening(
        locale: Locale = Locale.getDefault(),
        silenceEndpointMs: Long = 1450L,
        onRms: ((Float) -> Unit)? = null,
        onPartial: ((String) -> Unit)? = null,
        onResult: (String) -> Unit
    ) {
        _lastError.value = null
        _partialTranscript.value = ""
        _rmsDb.value = 0f

        if (!hasMicrophonePermission()) {
            _state.value = VoiceConversationState.PERMISSION_REQUIRED
            _lastError.value = "Microphone permission is required to listen."
            return
        }

        val availability = checkAvailability()
        if (!availability.available || !availability.isOnDevice) {
            _state.value = VoiceConversationState.ERROR
            _lastError.value = availability.detail
            return
        }

        onFinalTranscript = onResult
        onRmsListener = onRms
        onPartialListener = onPartial
        val sessionId = ++activeSessionId

        mainHandler.post {
            if (sessionId != activeSessionId) return@post
            try {
                destroyInternal()

                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
                    _state.value = VoiceConversationState.ERROR
                    _lastError.value = apiCompatibilitySummary()
                    return@post
                }

                val sr = SpeechRecognizer.createOnDeviceSpeechRecognizer(context.applicationContext)
                recognizer = sr
                sr.setRecognitionListener(createListener(sessionId))

                val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                    putExtra(
                        RecognizerIntent.EXTRA_LANGUAGE_MODEL,
                        RecognizerIntent.LANGUAGE_MODEL_FREE_FORM
                    )
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE, locale.toLanguageTag())
                    putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                    putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
                    putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
                    putExtra(
                        RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS,
                        silenceEndpointMs
                    )
                    putExtra(
                        RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS,
                        (silenceEndpointMs * 0.7).toLong().coerceAtLeast(500L)
                    )
                }

                _state.value = VoiceConversationState.LISTENING
                sr.startListening(intent)
            } catch (err: Exception) {
                _state.value = VoiceConversationState.ERROR
                _lastError.value = "Could not start on-device listening: ${err.message ?: "unknown error"}."
                destroyInternal()
            }
        }
    }

    /**
     * Stops active capture gracefully and immediately delivers the best partial transcript
     * if the recognizer doesn't return a separate final callback (ideal for dictation mode).
     */
    fun stopListeningAndKeepPartial() {
        val currentPartial = _partialTranscript.value.trim()
        val callback = onFinalTranscript
        activeSessionId++
        onFinalTranscript = null
        onRmsListener = null
        onPartialListener = null
        _rmsDb.value = 0f

        mainHandler.post {
            runCatching { recognizer?.stopListening() }
            destroyInternal()
            _state.value = VoiceConversationState.READY
            if (currentPartial.isNotEmpty()) {
                callback?.invoke(currentPartial)
            }
        }
    }

    fun cancelListening() {
        activeSessionId++
        onFinalTranscript = null
        onRmsListener = null
        onPartialListener = null
        _partialTranscript.value = ""
        _rmsDb.value = 0f
        mainHandler.post {
            runCatching { recognizer?.cancel() }
            destroyInternal()
            if (_state.value == VoiceConversationState.LISTENING) {
                _state.value = VoiceConversationState.READY
            }
        }
    }

    fun markPermissionRequired() {
        _state.value = VoiceConversationState.PERMISSION_REQUIRED
        _lastError.value = "Microphone permission was denied. You can allow it in App Settings or keep typing."
    }

    fun clearError() {
        _lastError.value = null
        if (_state.value == VoiceConversationState.ERROR || _state.value == VoiceConversationState.PERMISSION_REQUIRED) {
            _state.value = VoiceConversationState.READY
        }
    }

    fun shutdown() {
        activeSessionId++
        onFinalTranscript = null
        onRmsListener = null
        onPartialListener = null
        mainHandler.post {
            destroyInternal()
            _state.value = VoiceConversationState.READY
        }
    }

    private fun destroyInternal() {
        runCatching { recognizer?.destroy() }
        recognizer = null
    }

    private fun createListener(sessionId: Long): RecognitionListener = object : RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) {
            if (sessionId == activeSessionId) _state.value = VoiceConversationState.LISTENING
        }

        override fun onBeginningOfSpeech() {}

        override fun onRmsChanged(rmsdB: Float) {
            if (sessionId != activeSessionId) return
            val safe = if (rmsdB.isFinite()) rmsdB.coerceAtLeast(0f) else 0f
            _rmsDb.value = safe
            onRmsListener?.invoke(safe)
        }

        override fun onBufferReceived(buffer: ByteArray?) {}

        override fun onEndOfSpeech() {
            if (sessionId == activeSessionId) _state.value = VoiceConversationState.PROCESSING
        }

        override fun onPartialResults(partialResults: Bundle?) {
            if (sessionId != activeSessionId) return
            val matches = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
            val best = matches?.firstOrNull()?.trim().orEmpty()
            if (best.isNotEmpty()) {
                _partialTranscript.value = best
                onPartialListener?.invoke(best)
            }
        }

        override fun onResults(results: Bundle?) {
            if (sessionId != activeSessionId) return
            val matches = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
            val transcript = matches?.firstOrNull()?.trim().orEmpty().ifEmpty { _partialTranscript.value.trim() }
            _partialTranscript.value = transcript
            _rmsDb.value = 0f
            _state.value = VoiceConversationState.READY
            val callback = onFinalTranscript
            onFinalTranscript = null
            onRmsListener = null
            onPartialListener = null
            destroyInternal()
            if (transcript.isNotEmpty()) {
                callback?.invoke(transcript)
            } else {
                _state.value = VoiceConversationState.ERROR
                _lastError.value = "I did not catch any words. Please try speaking again."
            }
        }

        override fun onError(error: Int) {
            if (sessionId != activeSessionId) return
            onFinalTranscript = null
            onRmsListener = null
            onPartialListener = null
            _rmsDb.value = 0f
            destroyInternal()
            _state.value = if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) {
                VoiceConversationState.PERMISSION_REQUIRED
            } else {
                VoiceConversationState.ERROR
            }
            _lastError.value = mapErrorMessage(error)
        }

        override fun onEvent(eventType: Int, params: Bundle?) {}
    }

    private fun mapErrorMessage(errorCode: Int): String = when (errorCode) {
        SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS ->
            "Microphone permission is required for voice input."
        SpeechRecognizer.ERROR_NO_MATCH ->
            "I did not hear a clear command. Please try again or type below."
        SpeechRecognizer.ERROR_SPEECH_TIMEOUT ->
            "Listening timed out before speech was detected."
        SpeechRecognizer.ERROR_AUDIO ->
            "Audio recording error. Check that another app is not using the microphone."
        SpeechRecognizer.ERROR_RECOGNIZER_BUSY ->
            "The speech recognizer is busy. Wait a moment and try again."
        SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED,
        SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE ->
            "Offline speech data for this language is not installed on the device."
        SpeechRecognizer.ERROR_NETWORK,
        SpeechRecognizer.ERROR_NETWORK_TIMEOUT ->
            "Recognition failed because it attempted to use a network service while offline. Check installed on-device language packs."
        else ->
            "Speech recognition could not complete (code $errorCode)."
    }
}
