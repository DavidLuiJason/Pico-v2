package com.pico.companion.attachments

import kotlinx.serialization.Serializable

enum class AttachmentCategory {
    IMAGE,
    VIDEO,
    AUDIO,
    DOCUMENT,
    ARCHIVE,
    OTHER
}

enum class AttachmentProcessingStatus {
    ATTACHED,
    PROCESSING,
    EXTRACTED,
    NEEDS_OCR,
    UNSUPPORTED_PARSER,
    ERROR
}

data class ExtractedDocumentResult(
    val category: AttachmentCategory,
    val status: AttachmentProcessingStatus,
    val extractedText: String,
    val pageOrSectionCount: Int,
    val summaryNote: String,
    val metadata: Map<String, String> = emptyMap(),
    val truncated: Boolean = false
)

data class PendingAttachment(
    val assetId: String,
    val uriString: String,
    val localPath: String = "",
    val displayName: String,
    val mimeType: String,
    val sizeBytes: Long,
    val category: AttachmentCategory,
    val status: AttachmentProcessingStatus = AttachmentProcessingStatus.ATTACHED,
    val extractedText: String = "",
    val summaryNote: String = "",
    val metadata: Map<String, String> = emptyMap()
)

/**
 * Serializable representation persisted inside MessageEntity.attachmentsJson
 * so sent attachments remain individually tappable and openable after leaving
 * a conversation or restarting the app.
 */
@Serializable
data class StoredMessageAttachment(
    val assetId: String,
    val uriString: String,
    val localPath: String = "",
    val displayName: String,
    val mimeType: String,
    val sizeBytes: Long,
    val category: String,
    val status: String = AttachmentProcessingStatus.ATTACHED.name,
    val summaryNote: String = "",
    val extractedText: String = ""
) {
    fun toPendingAttachment(): PendingAttachment = PendingAttachment(
        assetId = assetId,
        uriString = uriString,
        localPath = localPath,
        displayName = displayName,
        mimeType = mimeType,
        sizeBytes = sizeBytes,
        category = runCatching { AttachmentCategory.valueOf(category) }.getOrDefault(AttachmentCategory.OTHER),
        status = runCatching { AttachmentProcessingStatus.valueOf(status) }.getOrDefault(AttachmentProcessingStatus.ATTACHED),
        extractedText = extractedText,
        summaryNote = summaryNote
    )

    companion object {
        fun fromPending(att: PendingAttachment): StoredMessageAttachment = StoredMessageAttachment(
            assetId = att.assetId,
            uriString = att.uriString,
            localPath = att.localPath,
            displayName = att.displayName,
            mimeType = att.mimeType,
            sizeBytes = att.sizeBytes,
            category = att.category.name,
            status = att.status.name,
            summaryNote = att.summaryNote,
            extractedText = att.extractedText.take(12_000)
        )
    }
}

object AttachmentClassifier {
    fun classify(mimeType: String, fileName: String): AttachmentCategory {
        val mime = mimeType.lowercase()
        val ext = fileName.substringAfterLast('.', "").lowercase()

        return when {
            mime.startsWith("image/") || ext in setOf("jpg", "jpeg", "png", "webp", "gif", "heic", "heif", "bmp") ->
                AttachmentCategory.IMAGE
            mime.startsWith("video/") || ext in setOf("mp4", "webm", "3gp", "mkv", "mov") ->
                AttachmentCategory.VIDEO
            mime.startsWith("audio/") || ext in setOf("mp3", "wav", "m4a", "aac", "ogg", "flac", "opus") ->
                AttachmentCategory.AUDIO
            ext in setOf("zip", "tar", "gz", "tgz", "7z", "rar") || mime == "application/zip" ->
                AttachmentCategory.ARCHIVE
            mime.startsWith("text/") || ext in setOf(
                "pdf", "txt", "md", "doc", "docx", "rtf", "odt",
                "xls", "xlsx", "csv", "ods", "ppt", "pptx", "odp",
                "xml", "json", "html", "htm", "kt", "ts", "tsx", "js", "py", "java", "gradle", "kts", "toml", "yaml", "yml"
            ) -> AttachmentCategory.DOCUMENT
            else -> AttachmentCategory.OTHER
        }
    }
}
