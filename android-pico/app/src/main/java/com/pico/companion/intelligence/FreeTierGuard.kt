package com.pico.companion.intelligence

import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

data class FreeTierStatus(
    val modelName: String,
    val billingRequired: Boolean,
    val requestsToday: Int,
    val dailySoftCap: Int,
    val quotaExhausted: Boolean,
    val message: String
)

/**
 * Enforces PICO's strict zero-cost rule for external free-tier AI requests.
 *  - Stops sending requests when HTTP 429 or daily soft cap is reached.
 *  - NEVER retries into or switches to a paid model.
 */
class FreeTierGuard(
    private val modelName: String = "gemini-3.5-flash-lite",
    private val dailySoftCap: Int = 200
) {
    private var dayKey: String = todayKey()
    private var requestsToday: Int = 0
    private var exhaustedToday: Boolean = false

    private fun todayKey(): String = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())

    @Synchronized
    private fun rollIfNewDay() {
        val current = todayKey()
        if (current != dayKey) {
            dayKey = current
            requestsToday = 0
            exhaustedToday = false
        }
    }

    @Synchronized
    fun canMakeRequest(): Boolean {
        rollIfNewDay()
        return !exhaustedToday && requestsToday < dailySoftCap
    }

    @Synchronized
    fun recordRequest() {
        rollIfNewDay()
        requestsToday += 1
    }

    @Synchronized
    fun markQuotaExhausted() {
        rollIfNewDay()
        exhaustedToday = true
    }

    @Synchronized
    fun status(): FreeTierStatus {
        rollIfNewDay()
        val blocked = exhaustedToday || requestsToday >= dailySoftCap
        val message = if (blocked) {
            "Free-tier quota reached for today. PICO paused online AI calls and will NOT switch to a paid model. Offline tools continue working."
        } else {
            "Free-tier guard active ($requestsToday/$dailySoftCap local daily cap). No billing enabled."
        }
        return FreeTierStatus(
            modelName = modelName,
            billingRequired = false,
            requestsToday = requestsToday,
            dailySoftCap = dailySoftCap,
            quotaExhausted = blocked,
            message = message
        )
    }
}
