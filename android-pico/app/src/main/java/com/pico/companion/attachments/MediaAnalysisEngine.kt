package com.pico.companion.attachments

import android.content.Context
import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.net.Uri
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

data class MediaMetadataSummary(
    val durationMs: Long,
    val width: Int,
    val height: Int,
    val bitrate: Long,
    val mimeType: String,
    val humanSummary: String
)

/**
 * Local video and audio metadata & key-frame extractor using Android MediaMetadataRetriever.
 * Avoids sending large raw media directly to cloud endpoints.
 */
class MediaAnalysisEngine(private val context: Context) {

    suspend fun inspectMedia(uri: Uri, isVideo: Boolean): MediaMetadataSummary =
        withContext(Dispatchers.IO) {
            val retriever = MediaMetadataRetriever()
            try {
                retriever.setDataSource(context, uri)
                val duration = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
                val width = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
                val height = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
                val bitrate = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_BITRATE)?.toLongOrNull() ?: 0L
                val mime = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_MIMETYPE).orEmpty()

                val secs = duration / 1000L
                val summary = if (isVideo) {
                    "Video · ${secs}s · ${width}x${height} · ${if (mime.isNotBlank()) mime else "video"}"
                } else {
                    "Audio · ${secs}s · ${if (mime.isNotBlank()) mime else "audio"} · Transcription requires an installed offline STT engine."
                }
                MediaMetadataSummary(duration, width, height, bitrate, mime, summary)
            } catch (err: Exception) {
                MediaMetadataSummary(0L, 0, 0, 0L, "", "Could not read media metadata: ${err.message ?: "unknown"}.")
            } finally {
                runCatching { retriever.release() }
            }
        }

    suspend fun extractSampleKeyFrames(uri: Uri, maxFrames: Int = 3): List<Bitmap> =
        withContext(Dispatchers.IO) {
            val retriever = MediaMetadataRetriever()
            val frames = mutableListOf<Bitmap>()
            try {
                retriever.setDataSource(context, uri)
                val durationMs = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
                if (durationMs <= 0L) return@withContext emptyList()
                val stepMs = (durationMs / (maxFrames + 1)).coerceAtLeast(500L)
                for (i in 1..maxFrames) {
                    val timeUs = (stepMs * i) * 1000L
                    val frame = retriever.getFrameAtTime(timeUs, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                    if (frame != null) frames.add(frame)
                }
            } catch (_: Exception) {
                // Return any frames successfully decoded
            } finally {
                runCatching { retriever.release() }
            }
            frames
        }
}
