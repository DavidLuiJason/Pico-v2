package com.pico.companion.core

import com.pico.companion.attachments.PendingAttachment
import com.pico.companion.attachments.StoredMessageAttachment
import com.pico.companion.execution.ExecutionEngine
import com.pico.companion.intelligence.ExternalAiProvider
import com.pico.companion.intelligence.ExternalAiRequest
import com.pico.companion.intelligence.InlineImagePayload
import com.pico.companion.intelligence.OfflineIntelligenceEngine
import com.pico.companion.learning.LearningEngine
import com.pico.companion.memory.ConversationEntity
import com.pico.companion.memory.MediaAssetEntity
import com.pico.companion.memory.MessageEntity
import com.pico.companion.memory.PicoDatabase
import com.pico.companion.network.ConnectivityObserver
import com.pico.companion.network.NetworkState
import com.pico.companion.security.SecurityGuard
import com.pico.companion.voice.VoiceCoordinator
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.encodeToString
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.json.Json
import java.util.UUID

data class PendingConfirmation(
    val action: ProposedAction,
    val prompt: String
)

/**
 * Central application coordinator for PICO.
 * Always prioritizes local offline execution before contacting any external AI provider.
 */
class PicoCore(
    private val database: PicoDatabase,
    private val offlineEngine: OfflineIntelligenceEngine,
    private val externalAiProvider: ExternalAiProvider,
    private val executionEngine: ExecutionEngine,
    private val securityGuard: SecurityGuard,
    private val learningEngine: LearningEngine,
    private val connectivityObserver: ConnectivityObserver,
    private val voiceCoordinator: VoiceCoordinator
) {
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

    private val _activeConversationId = MutableStateFlow<String?>(null)
    val activeConversationId: StateFlow<String?> = _activeConversationId.asStateFlow()

    private val _pendingConfirmation = MutableStateFlow<PendingConfirmation?>(null)
    val pendingConfirmation: StateFlow<PendingConfirmation?> = _pendingConfirmation.asStateFlow()

    private val _isProcessing = MutableStateFlow(false)
    val isProcessing: StateFlow<Boolean> = _isProcessing.asStateFlow()

    val networkState: StateFlow<NetworkState> = connectivityObserver.state

    suspend fun initialize() {
        connectivityObserver.start()
        learningEngine.pruneOldCandidates()
        if (_activeConversationId.value == null) {
            startNewConversation()
        }
    }

    fun observeMessages(conversationId: String): Flow<List<MessageEntity>> {
        return database.conversationDao().observeMessages(conversationId)
    }

    /**
     * Generates a collision-safe PICO_MEDIA identifier that stays unique even after deletions.
     */
    suspend fun nextMediaAssetId(): String {
        val count = database.mediaAssetDao().count()
        val suffix = UUID.randomUUID().toString().replace("-", "").take(4).uppercase()
        val tsTail = (System.currentTimeMillis() % 100_000L).toString().padStart(5, '0')
        return "PICO_MEDIA_${String.format("%06d", count + 1)}_${tsTail}_$suffix"
    }

    suspend fun getReferencedAssetIds(): Set<String> {
        val rows = database.conversationDao().getAllAttachmentsJson()
        val ids = mutableSetOf<String>()
        rows.forEach { raw ->
            runCatching {
                json.decodeFromString<List<StoredMessageAttachment>>(raw)
                    .forEach { ids.add(it.assetId) }
            }
        }
        return ids
    }

    suspend fun startNewConversation(): String {
        val id = UUID.randomUUID().toString()
        val now = System.currentTimeMillis()
        database.conversationDao().upsert(
            ConversationEntity(id = id, title = "New conversation", createdAt = now, updatedAt = now)
        )
        _activeConversationId.value = id
        return id
    }

    suspend fun startRemoteVoiceSession(sessionId: String) {
        if (connectivityObserver.currentNetworkState() == NetworkState.VALIDATED_INTERNET) {
            externalAiProvider.startVoiceSession(sessionId)
        }
    }

    suspend fun endRemoteVoiceSession(sessionId: String) {
        if (connectivityObserver.currentNetworkState() == NetworkState.VALIDATED_INTERNET) {
            externalAiProvider.endVoiceSession(sessionId)
        }
    }

    /**
     * Handles a single turn inside a dedicated Live Voice-Chat session through PICO's
     * single canonical submission pipeline. Returns the spoken reply without calling
     * voiceCoordinator.speak() directly (VoiceConversationManager owns the live-session
     * TTS queue and barge-in loop).
     */
    suspend fun handleVoiceSessionTurn(
        rawInput: String,
        voiceSessionId: String,
        messageId: String? = null
    ): String? {
        return submitCanonicalMessage(
            rawInput = rawInput,
            attachments = emptyList(),
            inlineImages = emptyList(),
            speakReply = false,
            voiceMode = true,
            voiceSessionId = voiceSessionId,
            messageId = messageId
        )
    }

    suspend fun handleUserInput(rawInput: String, speakReply: Boolean = false) {
        handleUserInputWithAttachments(
            rawInput = rawInput,
            attachments = emptyList(),
            inlineImages = emptyList(),
            speakReply = speakReply
        )
    }

    suspend fun handleUserInputWithAttachments(
        rawInput: String,
        attachments: List<PendingAttachment>,
        inlineImages: List<InlineImagePayload>,
        speakReply: Boolean = false
    ) {
        submitCanonicalMessage(
            rawInput = rawInput,
            attachments = attachments,
            inlineImages = inlineImages,
            speakReply = speakReply,
            voiceMode = false,
            voiceSessionId = null,
            messageId = null
        )
    }

    /**
     * Single canonical message submission pipeline shared by typed chat, dictation submits,
     * and continuous live voice chat. Ensures consistent history, IDs, redaction, local-first
     * routing, recentTurns context, and voice-session instruction attachment.
     */
    private suspend fun submitCanonicalMessage(
        rawInput: String,
        attachments: List<PendingAttachment>,
        inlineImages: List<InlineImagePayload>,
        speakReply: Boolean,
        voiceMode: Boolean,
        voiceSessionId: String?,
        messageId: String?
    ): String? {
        val trimmed = rawInput.trim()
        if (trimmed.isEmpty() && attachments.isEmpty()) return null

        val convId = _activeConversationId.value ?: startNewConversation()
        val effectiveUserText = if (trimmed.isNotEmpty()) trimmed else "Please inspect the attached file(s)."
        val storedAttachments = attachments.map { StoredMessageAttachment.fromPending(it) }
        val attachmentsJson = if (storedAttachments.isNotEmpty()) {
            json.encodeToString(storedAttachments)
        } else {
            "[]"
        }
        val safeHistoryText = securityGuard.redactSensitiveText(effectiveUserText)

        // Load recent conversation history BEFORE inserting current turn so multi-turn context stays accurate
        val priorTurns = database.conversationDao()
            .getRecentMessages(convId, 8)
            .reversed()
            .filter { it.content.isNotBlank() }
            .map { it.role to securityGuard.redactSensitiveText(it.content).take(320) }

        val userMessageId = messageId?.takeIf { it.isNotBlank() } ?: UUID.randomUUID().toString()
        saveMessage(convId, "user", safeHistoryText, "local", attachmentsJson, explicitId = userMessageId)

        // Persist attachment metadata and durable localPath to Room media_assets table.
        val now = System.currentTimeMillis()
        attachments.forEach { att ->
            database.mediaAssetDao().upsert(
                MediaAssetEntity(
                    assetId = att.assetId,
                    uriReference = att.uriString,
                    mediaType = att.mimeType.ifBlank { att.category.name.lowercase() },
                    description = att.summaryNote.ifBlank { att.displayName },
                    tags = att.category.name.lowercase(),
                    conversationId = convId,
                    createdAt = now,
                    localPath = att.localPath,
                    displayName = att.displayName,
                    sizeBytes = att.sizeBytes,
                    summaryNote = att.summaryNote,
                    extractedText = att.extractedText.take(12_000)
                )
            )
        }

        _isProcessing.value = true
        try {
            // 1. Critical operations are never delegated to external AI.
            if (securityGuard.isCriticalRequest(effectiveUserText)) {
                securityGuard.logEvent("security", RiskLevel.CRITICAL, "Blocked sensitive financial/auth request", "blocked")
                val msg = "For your safety, I do not handle banking, payments, passwords, or security codes automatically. Please open the app directly and complete it yourself."
                saveMessage(convId, "assistant", msg, "local")
                if (speakReply) voiceCoordinator.speak(msg)
                return msg
            }

            // 1b. Honest zero-cost image-generation boundary (preserves existing image analysis).
            if (attachments.isEmpty() && isImageGenerationRequest(effectiveUserText)) {
                saveMessage(convId, "assistant", IMAGE_GEN_UNAVAILABLE_MESSAGE, "local")
                if (speakReply) voiceCoordinator.speak(IMAGE_GEN_UNAVAILABLE_MESSAGE)
                return IMAGE_GEN_UNAVAILABLE_MESSAGE
            }

            // 2. Local-first intelligence engine handles plain commands offline when no attachments are included.
            if (attachments.isEmpty()) {
                val localAction = offlineEngine.classify(effectiveUserText)
                if (localAction != null) {
                    val result = executionEngine.execute(localAction, userConfirmed = false)
                    if (result.outcome == ExecutionOutcome.NEEDS_CONFIRMATION && result.pendingAction != null) {
                        _pendingConfirmation.value = PendingConfirmation(result.pendingAction, result.userMessage)
                    } else {
                        learningEngine.observeAndRecord(effectiveUserText, localAction.actionId, localAction.arguments, RiskLevel.LOW)
                    }
                    saveMessage(convId, "assistant", result.userMessage, "local")
                    if (speakReply) voiceCoordinator.speak(result.userMessage)
                    return result.userMessage
                }
            }

            // Build local extracted document context (never uploads raw large binary files).
            val docContext = attachments
                .filter { it.extractedText.isNotBlank() || it.summaryNote.isNotBlank() }
                .joinToString("\n\n") { att ->
                    val header = "=== ${att.assetId}: ${att.displayName} (${att.category.name}, ${att.status.name}) ==="
                    val body = if (att.extractedText.isNotBlank()) att.extractedText else att.summaryNote
                    "$header\n$body"
                }
                .take(12_000)
                .ifBlank { null }

            // 3. Online assistance only when validated internet exists.
            if (connectivityObserver.currentNetworkState() != NetworkState.VALIDATED_INTERNET) {
                val msg = if (attachments.isNotEmpty()) {
                    val localNotes = attachments.joinToString("\n") { "• ${it.displayName}: ${it.summaryNote.ifBlank { "Saved locally as ${it.assetId}." }}" }
                    "You are offline right now. I saved and inspected your file(s) locally:\n$localNotes\nConnect to the internet if you want deeper online analysis."
                } else {
                    "You are offline right now, so I can help with calculations, volume, flashlight, opening apps, contacts, battery, and reading your saved text. Connect to the internet when you want broader help."
                }
                saveMessage(convId, "assistant", msg, "local")
                if (speakReply) voiceCoordinator.speak(msg)
                return msg
            }

            val aiResponse = externalAiProvider.requestAssistance(
                ExternalAiRequest(
                    userMessage = safeHistoryText,
                    recentTurns = priorTurns,
                    images = inlineImages,
                    documentContext = docContext,
                    voiceMode = voiceMode,
                    voiceSessionId = voiceSessionId
                )
            )
            if (aiResponse.error != null) {
                saveMessage(convId, "assistant", aiResponse.error, "external")
                return aiResponse.error
            }

            val reply = aiResponse.replyText.trim()
            if (reply.isNotEmpty()) {
                saveMessage(convId, "assistant", reply, "external")
                if (speakReply) voiceCoordinator.speak(reply)
            }

            aiResponse.proposedActions.firstOrNull()?.let { proposal ->
                val result = executionEngine.execute(proposal, userConfirmed = false)
                if (result.outcome == ExecutionOutcome.NEEDS_CONFIRMATION && result.pendingAction != null) {
                    _pendingConfirmation.value = PendingConfirmation(result.pendingAction, result.userMessage)
                } else {
                    saveMessage(convId, "assistant", result.userMessage, "local")
                }
            }
            return reply.ifBlank { null }
        } finally {
            _isProcessing.value = false
        }
    }

    suspend fun confirmPendingAction(approved: Boolean) {
        val pending = _pendingConfirmation.value ?: return
        _pendingConfirmation.value = null
        val convId = _activeConversationId.value ?: return
        if (!approved) {
            saveMessage(convId, "assistant", "Okay, I cancelled that action.", "local")
            return
        }
        val result = executionEngine.execute(pending.action, userConfirmed = true)
        saveMessage(convId, "assistant", result.userMessage, "local")
    }

    private suspend fun saveMessage(
        conversationId: String,
        role: String,
        content: String,
        source: String,
        attachmentsJson: String = "[]",
        explicitId: String? = null
    ) {
        database.conversationDao().insertMessage(
            MessageEntity(
                id = explicitId ?: UUID.randomUUID().toString(),
                conversationId = conversationId,
                role = role,
                content = content,
                source = source,
                createdAt = System.currentTimeMillis(),
                attachmentsJson = attachmentsJson
            )
        )
    }

    companion object {
        private val IMAGE_GEN_REGEX = Regex(
            "\\b(generate|create|draw|paint|make|render|design|produce)\\s+(?:me\\s+)?(?:an?\\s+|the\\s+)?(?:new\\s+)?(?:ai\\s+)?(?:image|picture|photo|illustration|artwork|drawing|logo|wallpaper|poster)\\b",
            RegexOption.IGNORE_CASE
        )
        private val IMAGE_ANALYSIS_REGEX = Regex(
            "\\b(describe|explain|analyze|analyse|inspect|read|check|what is in|about this|from this)\\b",
            RegexOption.IGNORE_CASE
        )
        const val IMAGE_GEN_UNAVAILABLE_MESSAGE =
            "I can analyze images you attach, but free image generation is not available in this build. " +
                "All image-generation models on the configured Gemini API currently require a paid billing tier, " +
                "which PICO keeps disabled so everything stays free."

        fun isImageGenerationRequest(input: String): Boolean {
            return IMAGE_GEN_REGEX.containsMatchIn(input) && !IMAGE_ANALYSIS_REGEX.containsMatchIn(input)
        }
    }
}

