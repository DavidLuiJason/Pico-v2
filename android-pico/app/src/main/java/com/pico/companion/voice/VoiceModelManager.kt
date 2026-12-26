package com.pico.companion.voice

import android.content.Context
import com.pico.companion.resources.DeviceResourceManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.TimeUnit

enum class VoiceModelKind {
    STT,
    TTS,
    WAKE_WORD
}

enum class VoiceModelStatus {
    NOT_DOWNLOADED,
    DOWNLOADING,
    INSUFFICIENT_RESOURCES,
    INSTALLED_IDLE,
    LOADED,
    FAILED
}

data class VoiceModelDescriptor(
    val id: String,
    val kind: VoiceModelKind,
    val displayName: String,
    val engineFamily: String,
    val language: String,
    val version: String,
    val diskSizeMb: Long,
    val estimatedRamMb: Long,
    val license: String,
    val downloadUrl: String?,
    val notes: String,
    val status: VoiceModelStatus,
    val downloadedBytes: Long = 0L,
    val progressPercent: Int = 0
)

/**
 * Honest registry and downloader for free, open-source offline voice models.
 * Never reports a model as installed, loaded, or running unless the local file exists on disk
 * AND the corresponding native inference runtime is integrated.
 */
class VoiceModelManager(
    private val context: Context,
    private val resourceManager: DeviceResourceManager
) {
    private val modelDir: File by lazy {
        File(context.filesDir, "offline_voice_models").apply { mkdirs() }
    }

    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .followRedirects(true)
        .build()

    private val _activeDownloadId = MutableStateFlow<String?>(null)
    val activeDownloadId: StateFlow<String?> = _activeDownloadId.asStateFlow()

    private val _downloadProgress = MutableStateFlow(0)
    val downloadProgress: StateFlow<Int> = _downloadProgress.asStateFlow()

    private val _lastError = MutableStateFlow<String?>(null)
    val lastError: StateFlow<String?> = _lastError.asStateFlow()

    private var loadedModelId: String? = null
    @Volatile private var cancelRequested = false

    fun listModels(): List<VoiceModelDescriptor> {
        val resources = resourceManager.snapshot()
        return listOf(
            describe(
                id = "stt_sherpa_zipformer_en_20m",
                kind = VoiceModelKind.STT,
                name = "Sherpa-ONNX Streaming Zipformer (English)",
                engineFamily = "sherpa-onnx",
                language = "en (General; evaluate Nigerian English accuracy on device)",
                version = "2023-02-21",
                diskMb = 45L,
                ramMb = 160L,
                license = "Apache-2.0",
                url = null, // Requires bundling native sherpa-onnx AAR / jniLibs in GitHub build before enabling one-tap download
                notes = "Recommended lightweight streaming STT candidate. Bundle libsherpa-onnx AAR before enabling runtime decoding.",
                resources = resources
            ),
            describe(
                id = "stt_vosk_small_en_us",
                kind = VoiceModelKind.STT,
                name = "Vosk Small Model (English US 0.15)",
                engineFamily = "vosk-android",
                language = "en-US",
                version = "0.15",
                diskMb = 40L,
                ramMb = 140L,
                license = "Apache-2.0",
                url = "https://alphacephei.com/vosk/models/vosk-model-small-en-us-0.15.zip",
                notes = "Compact Apache-2.0 offline English model. Note: Nigerian Pidgin requires custom adaptation or higher-tier acoustic models.",
                resources = resources
            ),
            describe(
                id = "tts_piper_en_us_lessac_medium",
                kind = VoiceModelKind.TTS,
                name = "Piper Lessac Medium (English US)",
                engineFamily = "sherpa-onnx / Piper",
                language = "en-US",
                version = "vits-piper-medium",
                diskMb = 63L,
                ramMb = 150L,
                license = "MIT / CC0 dataset",
                url = null,
                notes = "Natural local Piper voice via sherpa-onnx OfflineTts. System Android offline voices work immediately without bundling AAR.",
                resources = resources
            ),
            describe(
                id = "tts_piper_en_gb_alba_medium",
                kind = VoiceModelKind.TTS,
                name = "Piper Alba Medium (English UK)",
                engineFamily = "sherpa-onnx / Piper",
                language = "en-GB",
                version = "vits-piper-medium",
                diskMb = 63L,
                ramMb = 150L,
                license = "MIT / CC BY",
                url = null,
                notes = "Alternative British English Piper voice for local offline selection.",
                resources = resources
            ),
            describe(
                id = "wake_sherpa_kws_pico",
                kind = VoiceModelKind.WAKE_WORD,
                name = "Sherpa-ONNX KWS Keyword Spotter ('PICO' / 'Hey PICO')",
                engineFamily = "sherpa-onnx KWS",
                language = "en",
                version = "kws-zipformer-gigaspeech",
                diskMb = 8L,
                ramMb = 40L,
                license = "Apache-2.0",
                url = null,
                notes = "Low-RAM keyword spotting candidate (~8 MB). Requires bundling sherpa-onnx AAR + custom keywords.txt for 'PICO' and 'Hey PICO'.",
                resources = resources
            )
        )
    }

    private fun modelFile(id: String): File = File(modelDir, "$id.pkg")

    private fun describe(
        id: String,
        kind: VoiceModelKind,
        name: String,
        engineFamily: String,
        language: String,
        version: String,
        diskMb: Long,
        ramMb: Long,
        license: String,
        url: String?,
        notes: String,
        resources: com.pico.companion.resources.DeviceResourceSnapshot
    ): VoiceModelDescriptor {
        val file = modelFile(id)
        val exists = file.exists() && file.length() > 0L
        val status = when {
            _activeDownloadId.value == id -> VoiceModelStatus.DOWNLOADING
            loadedModelId == id -> VoiceModelStatus.LOADED
            exists -> VoiceModelStatus.INSTALLED_IDLE
            !resources.canLoadLargeOfflineModel(ramMb, diskMb + 100L) -> VoiceModelStatus.INSUFFICIENT_RESOURCES
            else -> VoiceModelStatus.NOT_DOWNLOADED
        }
        return VoiceModelDescriptor(
            id = id,
            kind = kind,
            displayName = name,
            engineFamily = engineFamily,
            language = language,
            version = version,
            diskSizeMb = diskMb,
            estimatedRamMb = ramMb,
            license = license,
            downloadUrl = url,
            notes = notes,
            status = status,
            downloadedBytes = if (exists) file.length() else 0L,
            progressPercent = if (_activeDownloadId.value == id) _downloadProgress.value else if (exists) 100 else 0
        )
    }

    suspend fun downloadModel(id: String): Result<File> = withContext(Dispatchers.IO) {
        val descriptor = listModels().firstOrNull { it.id == id }
            ?: return@withContext Result.failure(IllegalArgumentException("Unknown model: $id"))
        val url = descriptor.downloadUrl
            ?: return@withContext Result.failure(
                IllegalStateException("Direct download is disabled until the native ${descriptor.engineFamily} AAR runtime is bundled.")
            )

        val resources = resourceManager.snapshot()
        if (!resources.canLoadLargeOfflineModel(descriptor.estimatedRamMb, descriptor.diskSizeMb + 100L)) {
            return@withContext Result.failure(
                IllegalStateException("Not enough free RAM or storage for ${descriptor.displayName} (~${descriptor.diskSizeMb} MB).")
            )
        }

        cancelRequested = false
        _lastError.value = null
        _activeDownloadId.value = id
        _downloadProgress.value = 0

        val tempFile = File(modelDir, "$id.part")
        val targetFile = modelFile(id)
        try {
            val request = Request.Builder().url(url).build()
            httpClient.newCall(request).execute().use { response ->
                if (!response.isSuccessful) {
                    throw IllegalStateException("Download failed (HTTP ${response.code}).")
                }
                val body = response.body ?: throw IllegalStateException("Empty download response.")
                val total = body.contentLength().coerceAtLeast(1L)
                var downloaded = 0L

                body.byteStream().use { input ->
                    FileOutputStream(tempFile).use { output ->
                        val buffer = ByteArray(16 * 1024)
                        while (true) {
                            if (cancelRequested) {
                                throw InterruptedException("Download cancelled by user.")
                            }
                            val read = input.read(buffer)
                            if (read <= 0) break
                            output.write(buffer, 0, read)
                            downloaded += read
                            _downloadProgress.value = ((downloaded * 100L) / total).toInt().coerceIn(0, 100)
                        }
                    }
                }
            }

            if (tempFile.length() < 1024L) {
                throw IllegalStateException("Downloaded model file is unexpectedly small.")
            }
            if (targetFile.exists()) targetFile.delete()
            if (!tempFile.renameTo(targetFile)) {
                tempFile.copyTo(targetFile, overwrite = true)
                tempFile.delete()
            }
            _downloadProgress.value = 100
            Result.success(targetFile)
        } catch (err: Exception) {
            tempFile.delete()
            _lastError.value = err.message ?: "Model download failed."
            Result.failure(err)
        } finally {
            _activeDownloadId.value = null
        }
    }

    fun cancelDownload() {
        cancelRequested = true
    }

    fun removeModel(id: String): Boolean {
        if (loadedModelId == id) loadedModelId = null
        val file = modelFile(id)
        return if (file.exists()) file.delete() else false
    }

    fun hasModelFile(id: String): Boolean {
        val file = modelFile(id)
        return file.exists() && file.length() > 0L
    }

    fun getInstalledSttModel(): VoiceModelDescriptor? {
        return listModels().firstOrNull {
            it.kind == VoiceModelKind.STT &&
                (it.status == VoiceModelStatus.INSTALLED_IDLE || it.status == VoiceModelStatus.LOADED)
        }
    }

    fun getInstalledWakeWordModel(): VoiceModelDescriptor? {
        return listModels().firstOrNull {
            it.kind == VoiceModelKind.WAKE_WORD &&
                (it.status == VoiceModelStatus.INSTALLED_IDLE || it.status == VoiceModelStatus.LOADED)
        }
    }

    fun releaseLoadedModel() {
        loadedModelId = null
    }
}
