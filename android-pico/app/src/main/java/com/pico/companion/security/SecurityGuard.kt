package com.pico.companion.security

import com.pico.companion.core.ActionDefinition
import com.pico.companion.core.RiskLevel
import com.pico.companion.memory.AuditLogDao
import com.pico.companion.memory.AuditLogEntity

/**
 * Independent native security guard.
 * Enforces risk classification, critical-operation isolation, and sensitive-data redaction
 * before any text or screen context leaves the device.
 */
class SecurityGuard(private val auditLogDao: AuditLogDao) {

    private val criticalKeywords = listOf(
        "bank", "transfer money", "wire transfer", "send money", "pay ", "payment",
        "password", "passcode", "pin code", "otp", "one-time code", "2fa",
        "credit card", "cvv", "social security", "routing number"
    )

    private val protectedPackagePrefixes = listOf(
        "com.android.settings.password",
        "com.google.android.gms.auth",
        "com.android.vending.billing"
    )

    private val cardPattern = Regex("\\b(?:\\d[ -]*?){13,16}\\b")
    private val ssnPattern = Regex("\\b\\d{3}-\\d{2}-\\d{4}\\b")
    private val secretAssignPattern = Regex(
        "(?i)(password|passcode|pin|otp|secret|cvv)\\s*[:=]?\\s*\\S+"
    )

    fun isCriticalRequest(text: String): Boolean {
        val lower = text.lowercase()
        val isReadOnlyMessageCheck =
            Regex("\\b(find|search|show|check|verify|did i receive|have i received|confirmation)\\b").containsMatchIn(lower) &&
                Regex("\\b(message|messages|sms|text|texts|airtime|transaction|payment|receipt|delivery)\\b").containsMatchIn(lower) &&
                !Regex("\\b(password|passcode|pin code|otp|one-time code|2fa|credit card|cvv|social security|routing number|transfer money|wire transfer|send money|bank account)\\b").containsMatchIn(lower)
        if (isReadOnlyMessageCheck) return false
        return criticalKeywords.any { lower.contains(it) }
    }

    fun isProtectedPackage(packageName: String?): Boolean {
        if (packageName.isNullOrBlank()) return false
        val lower = packageName.lowercase()
        if (protectedPackagePrefixes.any { lower.startsWith(it) }) return true
        return lower.contains("bank") || lower.contains("wallet") || lower.contains("password") || lower.contains("authenticator")
    }

    /**
     * Strips sensitive credentials before external AI requests or persistent history logging.
     */
    fun redactSensitiveText(input: String): String {
        var sanitized = input
        sanitized = secretAssignPattern.replace(sanitized) { match ->
            "${match.groupValues[1]}: [REDACTED]"
        }
        sanitized = cardPattern.replace(sanitized, "[REDACTED_CARD]")
        sanitized = ssnPattern.replace(sanitized, "[REDACTED_ID]")
        return sanitized
    }

    fun requiresUserConfirmation(action: ActionDefinition): Boolean {
        return action.riskLevel == RiskLevel.ELEVATED ||
            action.riskLevel == RiskLevel.HIGH ||
            action.riskLevel == RiskLevel.CRITICAL
    }

    suspend fun logEvent(category: String, riskLevel: RiskLevel, summary: String, outcome: String) {
        auditLogDao.insert(
            AuditLogEntity(
                timestamp = System.currentTimeMillis(),
                category = category,
                riskLevel = riskLevel.name,
                summary = redactSensitiveText(summary).take(240),
                outcome = outcome
            )
        )
    }
}
