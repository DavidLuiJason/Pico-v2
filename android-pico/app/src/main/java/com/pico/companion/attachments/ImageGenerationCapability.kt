package com.pico.companion.attachments

/**
 * Provider-independent Image Generation contract and strict zero-cost enforcement.
 *
 * Verified zero-cost finding (2026-12, no billing account allowed):
 *  - Gemini Developer API image-generation endpoints (Flash Image / "Nano Banana" / Imagen)
 *    list Free Tier as NOT AVAILABLE and require a linked Google Cloud Billing account.
 *  - Consumer Gemini app free daily generations are NOT available to API keys.
 *  - PICO's proxy (`gemini-3.5-flash-lite`) supports text + image *analysis* only.
 *  - Local offline Stable Diffusion 1.5 (FP16/INT8 via ONNX/LiteRT/MNN) requires roughly
 *    6–8 GB RAM and 2–4 GB free storage and explicit user consent before downloading.
 *
 * Therefore, PICO honestly reports image generation as UNAVAILABLE under the strict zero-cost rule.
 * No fake preview, text-only substitute, or silent switch to a paid endpoint is ever permitted.
 */
enum class ImageGenerationStatus {
    UNAVAILABLE_PAID_API,
    QUOTA_EXHAUSTED,
    CONSENT_REQUIRED_LOCAL_MODEL,
    INVALID_RESPONSE,
    AVAILABLE,
    ERROR
}

data class GeneratedImageArtifact(
    val bytes: ByteArray,
    val mimeType: String,
    val providerName: String
)

data class ImageGenerationResult(
    val ok: Boolean,
    val artifact: GeneratedImageArtifact? = null,
    val status: ImageGenerationStatus,
    val message: String,
    val billingRequired: Boolean = false
)

interface ImageGenerationProvider {
    val providerName: String
    val availableZeroCost: Boolean
    suspend fun generate(prompt: String): ImageGenerationResult
}

object ImageGenerationCapability {
    const val AVAILABLE_ZERO_COST: Boolean = false
    const val MAX_GENERATED_BYTES: Int = 8 * 1024 * 1024
    const val MINIMUM_LOCAL_RAM_MB: Long = 6144L
    const val MINIMUM_LOCAL_STORAGE_MB: Long = 3500L
    const val REASON: String =
        "Image generation is unavailable under the strict zero-cost rule: Gemini Developer API image-generation endpoints require a linked billing account (no free API tier), and no local open-source model is installed. Image analysis of attached photos continues to work normally."

    private val allowedMimes = setOf("image/png", "image/jpeg", "image/webp")

    /**
     * Validate actual returned image bytes and magic-byte header before any UI can claim success.
     * Rejects text-only responses, empty payloads, mismatched signatures, and unsupported MIME types.
     */
    fun validateReturnedImage(
        bytes: ByteArray?,
        mimeType: String?,
        providerName: String,
        quotaExhausted: Boolean = false
    ): ImageGenerationResult {
        if (quotaExhausted) {
            return ImageGenerationResult(
                ok = false,
                status = ImageGenerationStatus.QUOTA_EXHAUSTED,
                message = "Free-tier image generation quota is exhausted. PICO stopped requests and will not switch to a paid model."
            )
        }
        val mime = mimeType?.lowercase().orEmpty()
        if (!allowedMimes.contains(mime)) {
            return ImageGenerationResult(
                ok = false,
                status = ImageGenerationStatus.INVALID_RESPONSE,
                message = "Provider did not return a valid generated image (PNG, JPEG, or WebP)."
            )
        }
        if (bytes == null || bytes.size < 16 || bytes.size > MAX_GENERATED_BYTES) {
            return ImageGenerationResult(
                ok = false,
                status = ImageGenerationStatus.INVALID_RESPONSE,
                message = "Provider returned empty or out-of-range image bytes (text-only responses are never treated as generated images)."
            )
        }
        val signatureOk = when (mime) {
            "image/png" ->
                bytes[0] == 0x89.toByte() && bytes[1] == 0x50.toByte() &&
                    bytes[2] == 0x4E.toByte() && bytes[3] == 0x47.toByte()
            "image/jpeg" ->
                bytes[0] == 0xFF.toByte() && bytes[1] == 0xD8.toByte() && bytes[2] == 0xFF.toByte()
            "image/webp" ->
                bytes[0] == 0x52.toByte() && bytes[1] == 0x49.toByte() &&
                    bytes[2] == 0x46.toByte() && bytes[3] == 0x46.toByte()
            else -> false
        }
        if (!signatureOk) {
            return ImageGenerationResult(
                ok = false,
                status = ImageGenerationStatus.INVALID_RESPONSE,
                message = "Returned image bytes do not match the declared MIME type signature."
            )
        }
        return ImageGenerationResult(
            ok = true,
            artifact = GeneratedImageArtifact(bytes = bytes, mimeType = mime, providerName = providerName),
            status = ImageGenerationStatus.AVAILABLE,
            message = "Generated image validated."
        )
    }

    fun describeForDevice(totalRamMb: Long, freeStorageMb: Long): String {
        val localFeasible = totalRamMb >= MINIMUM_LOCAL_RAM_MB && freeStorageMb >= MINIMUM_LOCAL_STORAGE_MB
        return if (localFeasible) {
            "Cloud image generation is disabled (requires paid billing). This device meets rough RAM/storage thresholds for optional future local SD 1.5 (~2–4 GB download, explicit consent required)."
        } else {
            "Cloud image generation is disabled (requires paid billing), and this device has insufficient RAM/storage for local Stable Diffusion 1.5 (needs >= 6 GB RAM, >= 3.5 GB free storage)."
        }
    }
}

class UnavailableZeroCostImageProvider : ImageGenerationProvider {
    override val providerName: String = "None (zero-cost enforced)"
    override val availableZeroCost: Boolean = false

    override suspend fun generate(prompt: String): ImageGenerationResult {
        return ImageGenerationResult(
            ok = false,
            status = ImageGenerationStatus.UNAVAILABLE_PAID_API,
            message = ImageGenerationCapability.REASON,
            billingRequired = false
        )
    }
}
