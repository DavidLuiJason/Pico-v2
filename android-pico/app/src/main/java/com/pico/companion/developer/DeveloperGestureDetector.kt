package com.pico.companion.developer

/**
 * Shared hidden Developer Settings gesture configuration and pure validator.
 * Mirrors src/pico/tapSequence.ts identically:
 *  - 8 rapid taps required
 *  - Maximum total sequence duration: 2,000 ms (since first tap)
 *  - Maximum interval between consecutive taps: 500 ms (since previous tap)
 *
 * Silent and discreet: never emits counters, hints, toasts, or accessibility announcements.
 */
object DeveloperGestureConfig {
    const val REQUIRED_TAPS: Int = 8
    const val MAX_TOTAL_WINDOW_MS: Long = 2000L
    const val MAX_TAP_INTERVAL_MS: Long = 500L
}

data class TapSequenceResult(
    val triggered: Boolean,
    val timestamps: List<Long>
)

object DeveloperGestureDetector {

    fun reset(): List<Long> = emptyList()

    fun registerTap(
        previousTimestamps: List<Long>,
        nowMs: Long,
        requiredTaps: Int = DeveloperGestureConfig.REQUIRED_TAPS,
        maxTotalWindowMs: Long = DeveloperGestureConfig.MAX_TOTAL_WINDOW_MS,
        maxIntervalMs: Long = DeveloperGestureConfig.MAX_TAP_INTERVAL_MS
    ): TapSequenceResult {
        if (previousTimestamps.isEmpty()) {
            return TapSequenceResult(triggered = false, timestamps = listOf(nowMs))
        }

        val firstTap = previousTimestamps.first()
        val lastTap = previousTimestamps.last()
        val sinceFirst = nowMs - firstTap
        val sinceLast = nowMs - lastTap

        val valid =
            sinceFirst >= 0L &&
                sinceLast >= 0L &&
                sinceFirst <= maxTotalWindowMs &&
                sinceLast <= maxIntervalMs

        if (!valid) {
            return TapSequenceResult(triggered = false, timestamps = listOf(nowMs))
        }

        val next = previousTimestamps + nowMs
        return if (next.size >= requiredTaps) {
            TapSequenceResult(triggered = true, timestamps = emptyList())
        } else {
            TapSequenceResult(triggered = false, timestamps = next)
        }
    }
}
