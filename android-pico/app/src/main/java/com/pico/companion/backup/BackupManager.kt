package com.pico.companion.backup

import com.pico.companion.memory.LearningConceptEntity
import com.pico.companion.security.SecurityGuard
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

@Serializable
data class BackupConversationDto(
    val id: String,
    val title: String,
    val summary: String,
    val updatedAt: Long
)

@Serializable
data class BackupLearningDto(
    val normalizedPhrase: String,
    val canonicalIntent: String,
    val riskLevel: String,
    val observations: Int,
    val promoted: Boolean
)

@Serializable
data class PicoBackupSnapshot(
    val schemaVersion: Int = 1,
    val exportedAtMillis: Long,
    val conversations: List<BackupConversationDto> = emptyList(),
    val learningConcepts: List<BackupLearningDto> = emptyList()
)

/**
 * Serializes user-owned PICO records for SAF export/import while stripping any
 * sensitive credential patterns before data leaves the Room database.
 */
class BackupManager(private val securityGuard: SecurityGuard) {

    private val json = Json { prettyPrint = false; ignoreUnknownKeys = true; encodeDefaults = true }

    fun encodeSnapshot(
        conversations: List<BackupConversationDto>,
        concepts: List<LearningConceptEntity>
    ): String {
        val redactedConversations = conversations.map {
            it.copy(
                title = securityGuard.redactSensitiveText(it.title),
                summary = securityGuard.redactSensitiveText(it.summary)
            )
        }
        val learningDtos = concepts.map {
            BackupLearningDto(
                normalizedPhrase = it.normalizedPhrase,
                canonicalIntent = it.canonicalIntent,
                riskLevel = it.riskLevel,
                observations = it.observations,
                promoted = it.promoted
            )
        }
        return json.encodeToString(
            PicoBackupSnapshot(
                exportedAtMillis = System.currentTimeMillis(),
                conversations = redactedConversations,
                learningConcepts = learningDtos
            )
        )
    }

    fun decodeSnapshot(rawJson: String): PicoBackupSnapshot {
        val snapshot = json.decodeFromString<PicoBackupSnapshot>(rawJson)
        require(snapshot.schemaVersion == 1) { "Unsupported backup schema version: ${snapshot.schemaVersion}" }
        return snapshot
    }
}
