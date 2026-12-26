export interface TapSequenceConfig {
  requiredTaps: number;
  maxTotalWindowMs: number;
  maxIntervalMs: number;
}

/**
 * Shared hidden Developer Settings gesture timing configuration.
 * Keep in sync with android-pico/.../developer/DeveloperGestureDetector.kt
 */
export const DEFAULT_DEV_TAP_CONFIG: TapSequenceConfig = {
  requiredTaps: 8,
  maxTotalWindowMs: 2000,
  maxIntervalMs: 500,
};

export interface TapSequenceResult {
  triggered: boolean;
  timestamps: number[];
  count: number;
}

export function resetTapSequence(): number[] {
  return [];
}

/**
 * Silent, strict multi-tap sequence validator.
 * Checks BOTH:
 *  - elapsed time since the FIRST tap <= maxTotalWindowMs (2000 ms)
 *  - elapsed time since the PREVIOUS tap <= maxIntervalMs (500 ms)
 *
 * If either bound is exceeded (or clock moves backwards), the entire prior
 * sequence is discarded and a fresh sequence starts at nowMs.
 */
export function registerTap(
  previousTimestamps: number[],
  nowMs: number,
  config: TapSequenceConfig = DEFAULT_DEV_TAP_CONFIG
): TapSequenceResult {
  if (previousTimestamps.length === 0) {
    return { triggered: false, timestamps: [nowMs], count: 1 };
  }

  const firstTap = previousTimestamps[0];
  const lastTap = previousTimestamps[previousTimestamps.length - 1];
  const sinceFirst = nowMs - firstTap;
  const sinceLast = nowMs - lastTap;

  const sequenceValid =
    sinceFirst >= 0 &&
    sinceLast >= 0 &&
    sinceFirst <= config.maxTotalWindowMs &&
    sinceLast <= config.maxIntervalMs;

  if (!sequenceValid) {
    // Discard incomplete sequence entirely; start fresh from this tap.
    return { triggered: false, timestamps: [nowMs], count: 1 };
  }

  const next = [...previousTimestamps, nowMs];
  if (next.length >= config.requiredTaps) {
    return { triggered: true, timestamps: [], count: 0 };
  }

  return { triggered: false, timestamps: next, count: next.length };
}
