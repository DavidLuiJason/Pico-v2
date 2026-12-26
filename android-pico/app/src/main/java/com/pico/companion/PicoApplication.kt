package com.pico.companion

import android.app.Application
import com.pico.companion.attachments.AttachmentStorage
import com.pico.companion.attachments.DocumentIntelligenceEngine
import com.pico.companion.attachments.MediaAnalysisEngine
import com.pico.companion.core.ActionRegistry
import com.pico.companion.core.PicoCore
import com.pico.companion.execution.ExecutionEngine
import com.pico.companion.intelligence.FreeTierGuard
import com.pico.companion.intelligence.GeminiProxyProvider
import com.pico.companion.intelligence.OfflineIntelligenceEngine
import com.pico.companion.learning.LearningEngine
import com.pico.companion.memory.PicoDatabase
import com.pico.companion.messages.MessageAwarenessPreferences
import com.pico.companion.messages.MessageReadAloudQueue
import com.pico.companion.messages.MessageSearchEngine
import com.pico.companion.network.ConnectivityObserver
import com.pico.companion.resources.DeviceResourceManager
import com.pico.companion.security.SecurityGuard
import com.pico.companion.voice.OfflineSpeechRecognizer
import com.pico.companion.voice.SpeechOutputCoordinator
import com.pico.companion.voice.VoiceConversationManager
import com.pico.companion.voice.VoiceCoordinator
import com.pico.companion.voice.VoiceModelManager

/**
 * Application-scoped dependency graph for PICO.
 * Lazy initialization keeps cold-start memory low on entry-level Android devices.
 */
class PicoApplication : Application() {

    val database: PicoDatabase by lazy { PicoDatabase.getInstance(this) }
    val actionRegistry: ActionRegistry by lazy { ActionRegistry() }
    val securityGuard: SecurityGuard by lazy { SecurityGuard(database.auditLogDao()) }
    val connectivityObserver: ConnectivityObserver by lazy { ConnectivityObserver(this) }
    val resourceManager: DeviceResourceManager by lazy { DeviceResourceManager(this) }
    val learningEngine: LearningEngine by lazy { LearningEngine(database.learningDao()) }
    val offlineEngine: OfflineIntelligenceEngine by lazy { OfflineIntelligenceEngine(learningEngine) }
    val messageAwarenessPrefs: MessageAwarenessPreferences by lazy { MessageAwarenessPreferences(this) }
    val messageSearchEngine: MessageSearchEngine by lazy { MessageSearchEngine(this) }
    val speechOutputCoordinator: SpeechOutputCoordinator by lazy { SpeechOutputCoordinator(this) }
    val messageReadAloudQueue: MessageReadAloudQueue by lazy {
        MessageReadAloudQueue(this, speechOutputCoordinator)
    }
    val executionEngine: ExecutionEngine by lazy {
        ExecutionEngine(
            context = this,
            actionRegistry = actionRegistry,
            securityGuard = securityGuard,
            messageSearchEngine = messageSearchEngine,
            messageAwarenessPrefs = messageAwarenessPrefs,
            messageReadAloudQueue = messageReadAloudQueue,
            speechOutput = speechOutputCoordinator
        )
    }
    val freeTierGuard: FreeTierGuard by lazy { FreeTierGuard() }
    val attachmentStorage: AttachmentStorage by lazy { AttachmentStorage(this) }
    val documentEngine: DocumentIntelligenceEngine by lazy { DocumentIntelligenceEngine(this) }
    val mediaEngine: MediaAnalysisEngine by lazy { MediaAnalysisEngine(this) }
    val externalAiProvider: GeminiProxyProvider by lazy {
        GeminiProxyProvider(
            proxyBaseUrl = BuildConfig.PICO_AI_PROXY_URL,
            actionRegistry = actionRegistry,
            freeTierGuard = freeTierGuard
        )
    }

    val voiceModelManager: VoiceModelManager by lazy { VoiceModelManager(this, resourceManager) }
    val offlineSpeechRecognizer: OfflineSpeechRecognizer by lazy {
        OfflineSpeechRecognizer(this, voiceModelManager)
    }
    val voiceCoordinator: VoiceCoordinator by lazy { VoiceCoordinator(speechOutputCoordinator) }

    val picoCore: PicoCore by lazy {
        PicoCore(
            database = database,
            offlineEngine = offlineEngine,
            externalAiProvider = externalAiProvider,
            executionEngine = executionEngine,
            securityGuard = securityGuard,
            learningEngine = learningEngine,
            connectivityObserver = connectivityObserver,
            voiceCoordinator = voiceCoordinator
        )
    }

    val voiceConversationManager: VoiceConversationManager by lazy {
        VoiceConversationManager(
            speechRecognizer = offlineSpeechRecognizer,
            speechOutput = speechOutputCoordinator,
            voiceModelManager = voiceModelManager,
            picoCore = picoCore
        )
    }
}
