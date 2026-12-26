package com.pico.companion.intelligence

import com.pico.companion.core.ActionRegistry
import com.pico.companion.core.ProposedAction
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.concurrent.TimeUnit

@Serializable
data class InlineImagePayload(
    val mimeType: String,
    val dataBase64: String
)

@Serializable
data class ExternalAiRequest(
    val userMessage: String,
    val conversationSummary: String = "",
    val recentTurns: List<Pair<String, String>> = emptyList(),
    val screenSummary: String? = null,
    val images: List<InlineImagePayload> = emptyList(),
    val documentContext: String? = null,
    val voiceMode: Boolean = false,
    val voiceSessionId: String? = null
)

data class ExternalAiResponse(
    val replyText: String,
    val proposedActions: List<ProposedAction> = emptyList(),
    val error: String? = null,
    val quotaExhausted: Boolean = false
)

/**
 * Provider-independent contract so Gemini can be supplemented or replaced later
 * without changing PICO Core.
 */
interface ExternalAiProvider {
    val providerName: String
    suspend fun requestAssistance(request: ExternalAiRequest): ExternalAiResponse
    suspend fun startVoiceSession(sessionId: String) {}
    suspend fun endVoiceSession(sessionId: String) {}
}

/**
 * Communicates with PICO's server-side free-tier Gemini proxy endpoint.
 * Never embeds a private API key in the distributable Android APK.
 * Enforces FreeTierGuard (stops on HTTP 429 or daily soft cap; never switches to paid models).
 * Validates all proposed actions strictly against PICO's ActionRegistry.
 */
class GeminiProxyProvider(
    private val proxyBaseUrl: String,
    private val actionRegistry: ActionRegistry,
    private val freeTierGuard: FreeTierGuard = FreeTierGuard()
) : ExternalAiProvider {

    override val providerName: String = "Gemini Free Tier (via PICO Proxy)"

    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }
    private val client = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .writeTimeout(20, TimeUnit.SECONDS)
        .build()

    @Serializable
    private data class ProxyImageDto(
        val mimeType: String,
        val base64Data: String
    )

    @Serializable
    private data class ProxyTurnDto(
        val role: String,
        val content: String
    )

    @Serializable
    private data class ProxyPayload(
        val message: String,
        val summary: String,
        val recentTurns: List<ProxyTurnDto> = emptyList(),
        val capabilities: List<String>,
        val screenContext: String? = null,
        val images: List<ProxyImageDto> = emptyList(),
        val documentContext: String? = null,
        val voiceMode: Boolean = false,
        val voiceSessionId: String? = null,
        val stream: Boolean = false
    )

    @Serializable
    private data class VoiceSessionPayload(
        val sessionId: String
    )

    @Serializable
    private data class ProxyResponseDto(
        val reply: String = "",
        val proposedActions: List<ProposedAction> = emptyList(),
        val error: String? = null,
        val quotaExhausted: Boolean = false
    )

    override suspend fun startVoiceSession(sessionId: String) {
        if (proxyBaseUrl.isBlank()) return
        withContext(Dispatchers.IO) {
            runCatching {
                val req = Request.Builder()
                    .url("${proxyBaseUrl.trimEnd('/')}/api/pico/voice-session/start")
                    .post(json.encodeToString(VoiceSessionPayload(sessionId)).toRequestBody("application/json".toMediaType()))
                    .build()
                client.newCall(req).execute().close()
            }
        }
    }

    override suspend fun endVoiceSession(sessionId: String) {
        if (proxyBaseUrl.isBlank()) return
        withContext(Dispatchers.IO) {
            runCatching {
                val req = Request.Builder()
                    .url("${proxyBaseUrl.trimEnd('/')}/api/pico/voice-session/end")
                    .post(json.encodeToString(VoiceSessionPayload(sessionId)).toRequestBody("application/json".toMediaType()))
                    .build()
                client.newCall(req).execute().close()
            }
        }
    }

    override suspend fun requestAssistance(request: ExternalAiRequest): ExternalAiResponse =
        withContext(Dispatchers.IO) {
            if (proxyBaseUrl.isBlank()) {
                return@withContext ExternalAiResponse(
                    replyText = "",
                    error = "Online assistant endpoint is not configured in this build. Local commands still work offline."
                )
            }

            if (!freeTierGuard.canMakeRequest()) {
                val status = freeTierGuard.status()
                return@withContext ExternalAiResponse(
                    replyText = "",
                    error = status.message,
                    quotaExhausted = true
                )
            }

            val payload = ProxyPayload(
                message = request.userMessage,
                summary = request.conversationSummary,
                recentTurns = request.recentTurns.takeLast(8).map { (role, content) ->
                    ProxyTurnDto(role = role, content = content)
                },
                capabilities = actionRegistry.listAll().map { it.id },
                screenContext = request.screenSummary,
                images = request.images.take(3).map { ProxyImageDto(it.mimeType, it.dataBase64) },
                documentContext = request.documentContext?.take(12_000),
                voiceMode = request.voiceMode,
                voiceSessionId = request.voiceSessionId,
                stream = false
            )

            val httpRequest = Request.Builder()
                .url("${proxyBaseUrl.trimEnd('/')}/api/pico/chat")
                .post(json.encodeToString(payload).toRequestBody("application/json".toMediaType()))
                .build()

            freeTierGuard.recordRequest()

            try {
                client.newCall(httpRequest).execute().use { response ->
                    val bodyStr = response.body?.string().orEmpty()
                    if (response.code == 429) {
                        freeTierGuard.markQuotaExhausted()
                        return@withContext ExternalAiResponse(
                            replyText = "",
                            error = "Free-tier quota reached. PICO stopped online requests and will not switch to a paid model. Offline tools still work.",
                            quotaExhausted = true
                        )
                    }
                    if (!response.isSuccessful) {
                        return@withContext ExternalAiResponse(
                            replyText = "",
                            error = "Online service returned HTTP ${response.code}."
                        )
                    }
                    val dto = json.decodeFromString<ProxyResponseDto>(bodyStr)
                    if (dto.quotaExhausted) {
                        freeTierGuard.markQuotaExhausted()
                    }
                    // Independently validate every proposed action against PICO's registry.
                    val safeActions = dto.proposedActions.filter { actionRegistry.isAllowed(it.actionId) }
                    ExternalAiResponse(
                        replyText = dto.reply,
                        proposedActions = safeActions,
                        error = dto.error,
                        quotaExhausted = dto.quotaExhausted
                    )
                }
            } catch (ex: Exception) {
                ExternalAiResponse(
                    replyText = "",
                    error = "Could not reach the online assistant (${ex.message ?: "network error"})."
                )
            }
        }
}
