package com.pico.companion.learning

import com.pico.companion.core.RiskLevel
import com.pico.companion.memory.LearningConceptEntity
import com.pico.companion.memory.LearningDao
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

/**
 * Compact, risk-gated learning pipeline for PICO.
 * Stores deduplicated normalized expressions and intent slots instead of raw keystrokes.
 * Learning a pattern never grants execution authority — SecurityGuard still governs all actions.
 */
class LearningEngine(private val learningDao: LearningDao) {

    private val json = Json { encodeDefaults = true }

    fun normalize(input: String): String {
        return input.lowercase()
            .replace(Regex("^(hey\\s+pico[,\\s]*|pico[,\\s]*)"), "")
            .replace(Regex("[^a-z0-9\\s]"), " ")
            .replace(Regex("\\s+"), " ")
            .trim()
    }

    suspend fun observeAndRecord(
        rawInput: String,
        canonicalIntent: String,
        slots: Map<String, String>,
        riskLevel: RiskLevel
    ) {
        val normalized = normalize(rawInput)
        if (normalized.length < 3 || riskLevel == RiskLevel.CRITICAL) return

        val existing = learningDao.findByPhrase(normalized)
        val now = System.currentTimeMillis()
        val threshold = when (riskLevel) {
            RiskLevel.LOW -> 2
            RiskLevel.NORMAL -> 3
            RiskLevel.ELEVATED -> 5
            RiskLevel.HIGH -> 8
            RiskLevel.CRITICAL -> Int.MAX_VALUE
        }

        if (existing != null) {
            val nextObs = existing.observations + 1
            val nextConfidence = (existing.confidence + 0.15f).coerceAtMost(0.98f)
            learningDao.upsert(
                existing.copy(
                    observations = nextObs,
                    confidence = nextConfidence,
                    promoted = existing.promoted || nextObs >= threshold,
                    updatedAt = now
                )
            )
        } else {
            learningDao.upsert(
                LearningConceptEntity(
                    normalizedPhrase = normalized,
                    canonicalIntent = canonicalIntent,
                    extractedSlotsJson = json.encodeToString(slots),
                    riskLevel = riskLevel.name,
                    observations = 1,
                    confidence = 0.45f,
                    promoted = false,
                    updatedAt = now
                )
            )
        }
    }

    suspend fun findLearnedIntent(rawInput: String): LearningConceptEntity? {
        val normalized = normalize(rawInput)
        return learningDao.getPromotedConcepts().firstOrNull { it.normalizedPhrase == normalized }
    }

    suspend fun pruneOldCandidates(maxAgeDays: Long = 30L) {
        val cutoff = System.currentTimeMillis() - maxAgeDays * 24L * 60L * 60L * 1000L
        learningDao.pruneStaleCandidates(cutoff)
    }
}
