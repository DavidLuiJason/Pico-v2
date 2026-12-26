package com.pico.companion.attachments

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import androidx.core.content.FileProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream

/**
 * Manages safe, persistent local storage for attachments selected through PICO's (+) picker
 * or captured with the camera.
 *
 * Root cause fixed:
 * Previously, PICO only stored temporary `content://` URIs (and `cacheDir/captures/` paths)
 * without calling `takePersistableUriPermission` or copying files to managed app storage.
 * After navigation or process restart, Android revoked the URI grant and attachments failed to open.
 *
 * Now every attachment is:
 *  1. Persisted with `takePersistableUriPermission` when the provider supports it.
 *  2. Stream-copied (64 KB buffer on Dispatchers.IO) into `filesDir/pico_media/`, which is already
 *     exposed via FileProvider in `res/xml/pico_file_paths.xml`.
 *  3. Never deleted while still referenced by any saved conversation message.
 */
class AttachmentStorage(private val context: Context) {

    private val mediaDir: File by lazy {
        File(context.filesDir, "pico_media").apply { mkdirs() }
    }

    /**
     * Attempts to persist read permission and copies the source stream into app-managed storage.
     * Never loads the whole file into memory.
     */
    suspend fun persistAttachment(
        sourceUri: Uri,
        assetId: String,
        displayName: String,
        mimeType: String
    ): Result<PersistedAttachmentFile> = withContext(Dispatchers.IO) {
        // 1. Try persistable URI permission when provider grants FLAG_GRANT_PERSISTABLE_URI_PERMISSION
        runCatching {
            context.contentResolver.takePersistableUriPermission(
                sourceUri,
                Intent.FLAG_GRANT_READ_URI_PERMISSION
            )
        }

        val safeName = sanitizeFileName(displayName.ifBlank { "attachment" })
        val targetFile = File(mediaDir, "${assetId}_${safeName}")

        try {
            val input = context.contentResolver.openInputStream(sourceUri)
                ?: return@withContext Result.failure(IllegalStateException("Source file stream could not be opened."))

            var totalBytes = 0L
            input.use { src ->
                FileOutputStream(targetFile).use { dst ->
                    val buffer = ByteArray(64 * 1024)
                    while (true) {
                        val read = src.read(buffer)
                        if (read <= 0) break
                        dst.write(buffer, 0, read)
                        totalBytes += read
                    }
                    dst.fd.sync()
                }
            }

            if (!targetFile.exists() || totalBytes <= 0L) {
                targetFile.delete()
                return@withContext Result.failure(IllegalStateException("Copied attachment file is empty."))
            }

            val providerUri = FileProvider.getUriForFile(
                context,
                "${context.packageName}.fileprovider",
                targetFile
            )

            Result.success(
                PersistedAttachmentFile(
                    localPath = targetFile.absolutePath,
                    providerUriString = providerUri.toString(),
                    sizeBytes = totalBytes,
                    mimeType = mimeType
                )
            )
        } catch (err: Exception) {
            runCatching { if (targetFile.exists()) targetFile.delete() }
            Result.failure(err)
        }
    }

    /**
     * Resolves an openable URI preferring the managed local copy when it exists,
     * falling back to the original URI if still readable.
     */
    fun resolveOpenableUri(localPath: String, fallbackUriString: String): Uri? {
        if (localPath.isNotBlank()) {
            val file = File(localPath)
            if (file.exists() && file.canRead() && file.length() > 0L) {
                return runCatching {
                    FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
                }.getOrNull()
            }
        }
        if (fallbackUriString.isNotBlank()) {
            val candidate = runCatching { Uri.parse(fallbackUriString) }.getOrNull() ?: return null
            val readable = runCatching {
                context.contentResolver.openInputStream(candidate)?.use { true } ?: false
            }.getOrDefault(false)
            if (readable) return candidate
        }
        return null
    }

    fun resolveLocalFile(localPath: String): File? {
        if (localPath.isBlank()) return null
        val file = File(localPath)
        return if (file.exists() && file.canRead() && file.length() > 0L) file else null
    }

    /**
     * Deletes a managed attachment file ONLY if no conversation message references its assetId.
     */
    suspend fun deleteIfUnreferenced(
        assetId: String,
        localPath: String,
        referencedAssetIds: Set<String>
    ): Boolean = withContext(Dispatchers.IO) {
        if (assetId in referencedAssetIds) return@withContext false
        if (localPath.isBlank()) return@withContext false
        val file = File(localPath)
        val canonicalMedia = runCatching { mediaDir.canonicalPath }.getOrNull() ?: return@withContext false
        val canonicalTarget = runCatching { file.canonicalPath }.getOrNull() ?: return@withContext false
        if (!canonicalTarget.startsWith(canonicalMedia + File.separator)) return@withContext false
        if (file.exists()) file.delete() else false
    }

    /**
     * Memory-safe two-pass sampled bitmap loader honoring EXIF rotation for full-screen preview.
     */
    suspend fun decodeSampledBitmap(
        uri: Uri,
        localPath: String = "",
        maxDimension: Int = 2048
    ): Bitmap? = withContext(Dispatchers.IO) {
        runCatching {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            openStream(uri, localPath)?.use { BitmapFactory.decodeStream(it, null, bounds) } ?: return@runCatching null
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return@runCatching null

            var sampleSize = 1
            while (bounds.outWidth / sampleSize > maxDimension || bounds.outHeight / sampleSize > maxDimension) {
                sampleSize *= 2
            }

            val opts = BitmapFactory.Options().apply { inSampleSize = sampleSize }
            val decoded = openStream(uri, localPath)?.use { BitmapFactory.decodeStream(it, null, opts) }
                ?: return@runCatching null

            val rotationDegrees = readExifRotation(uri, localPath)
            if (rotationDegrees != 0f) {
                val matrix = Matrix().apply { postRotate(rotationDegrees) }
                val rotated = Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, matrix, true)
                if (rotated !== decoded) decoded.recycle()
                rotated
            } else {
                decoded
            }
        }.getOrNull()
    }

    private fun openStream(uri: Uri, localPath: String) =
        if (localPath.isNotBlank() && File(localPath).exists()) {
            File(localPath).inputStream()
        } else {
            context.contentResolver.openInputStream(uri)
        }

    private fun readExifRotation(uri: Uri, localPath: String): Float = runCatching {
        val exif = if (localPath.isNotBlank() && File(localPath).exists()) {
            ExifInterface(localPath)
        } else {
            context.contentResolver.openInputStream(uri)?.use { ExifInterface(it) } ?: return 0f
        }
        when (exif.getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
            ExifInterface.ORIENTATION_ROTATE_90 -> 90f
            ExifInterface.ORIENTATION_ROTATE_180 -> 180f
            ExifInterface.ORIENTATION_ROTATE_270 -> 270f
            else -> 0f
        }
    }.getOrDefault(0f)

    private fun sanitizeFileName(raw: String): String {
        val cleaned = raw.replace(Regex("[^a-zA-Z0-9._-]"), "_").trim('_')
        return cleaned.take(80).ifBlank { "file" }
    }
}

data class PersistedAttachmentFile(
    val localPath: String,
    val providerUriString: String,
    val sizeBytes: Long,
    val mimeType: String
)
