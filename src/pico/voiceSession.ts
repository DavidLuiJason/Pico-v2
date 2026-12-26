/**
 * Live Voice-Chat session state machine, dedicated voice-mode instruction,
 * multi-signal Voice Activity Detection (VAD) with hysteresis & transient rejection,
 * interruption-recovery transcript merging, and turn latency tracking.
 *
 * Strictly zero-cost: runs purely client-side and pairs with existing /api/pico/voice-session/* routes.
 */

export type LiveVoiceState =
  | 'idle'
  | 'starting'
  | 'listening'
  | 'user_speaking'
  | 'user_paused'
  | 'interrupting_assistant'
  | 'recovering_user_utterance'
  | 'finalising_transcript'
  | 'submitting_user_message'
  | 'processing'
  | 'assistant_speaking'
  | 'muted'
  | 'permission_required'
  | 'error'
  | 'ending'
  // Legacy aliases retained purely so older callers/components typecheck safely
  | 'speaking'
  | 'interrupted';

export interface ProvisionalVoiceMessage {
  id: string;
  content: string;
  createdAt: number;
  voiceSessionId: string;
  phase: 'listening' | 'transcribing' | 'recovering' | 'finalising' | 'submitting';
}

/** Normalize legacy aliases to the canonical explicit state machine values. */
export function normalizeVoiceState(state: LiveVoiceState): LiveVoiceState {
  if (state === 'speaking') return 'assistant_speaking';
  if (state === 'interrupted') return 'recovering_user_utterance';
  return state;
}

const ALLOWED_TRANSITIONS: Record<string, ReadonlySet<string>> = {
  idle: new Set(['starting', 'permission_required', 'error']),
  starting: new Set(['listening', 'muted', 'permission_required', 'error', 'ending', 'idle']),
  listening: new Set([
    'user_speaking',
    'finalising_transcript',
    'submitting_user_message',
    'processing',
    'assistant_speaking',
    'muted',
    'permission_required',
    'error',
    'ending',
  ]),
  user_speaking: new Set([
    'user_paused',
    'finalising_transcript',
    'submitting_user_message',
    'processing',
    'listening',
    'interrupting_assistant',
    'muted',
    'permission_required',
    'error',
    'ending',
  ]),
  user_paused: new Set([
    'user_speaking',
    'finalising_transcript',
    'submitting_user_message',
    'processing',
    'listening',
    'muted',
    'permission_required',
    'error',
    'ending',
  ]),
  interrupting_assistant: new Set([
    'recovering_user_utterance',
    'listening',
    'muted',
    'permission_required',
    'error',
    'ending',
  ]),
  recovering_user_utterance: new Set([
    'user_speaking',
    'user_paused',
    'finalising_transcript',
    'submitting_user_message',
    'processing',
    'listening',
    'interrupting_assistant',
    'muted',
    'permission_required',
    'error',
    'ending',
  ]),
  finalising_transcript: new Set([
    'submitting_user_message',
    'processing',
    'user_speaking',
    'listening',
    'interrupting_assistant',
    'recovering_user_utterance',
    'muted',
    'permission_required',
    'error',
    'ending',
  ]),
  submitting_user_message: new Set([
    'processing',
    'listening',
    'interrupting_assistant',
    'recovering_user_utterance',
    'muted',
    'error',
    'ending',
  ]),
  processing: new Set([
    'assistant_speaking',
    'listening',
    'interrupting_assistant',
    'recovering_user_utterance',
    'muted',
    'error',
    'ending',
  ]),
  assistant_speaking: new Set([
    'listening',
    'interrupting_assistant',
    'recovering_user_utterance',
    'muted',
    'error',
    'ending',
  ]),
  muted: new Set(['listening', 'assistant_speaking', 'error', 'ending', 'idle']),
  permission_required: new Set(['starting', 'listening', 'ending', 'idle', 'error']),
  error: new Set(['starting', 'listening', 'muted', 'permission_required', 'ending', 'idle']),
  ending: new Set(['idle']),
};

export function canTransitionVoiceState(from: LiveVoiceState, to: LiveVoiceState): boolean {
  const f = normalizeVoiceState(from);
  const t = normalizeVoiceState(to);
  if (f === t) return true;
  return ALLOWED_TRANSITIONS[f]?.has(t) ?? false;
}

export function transitionVoiceState(current: LiveVoiceState, next: LiveVoiceState): LiveVoiceState {
  const f = normalizeVoiceState(current);
  const t = normalizeVoiceState(next);
  return canTransitionVoiceState(f, t) ? t : f;
}

export interface VadConfig {
  /** Minimum RMS energy above adaptive noise floor to START speech (0.0 - 1.0). */
  speechStartThreshold: number;
  /** Lower RMS hysteresis threshold to KEEP speech active once started (0.0 - 1.0). */
  speechStopThreshold: number;
  /** Noise-floor multiplier for speech start. */
  startNoiseMultiplier: number;
  /** Noise-floor multiplier for speech hold/stop (hysteresis < startNoiseMultiplier). */
  stopNoiseMultiplier: number;
  /** Minimum sustained speech duration (ms) before switching from noise/transient to active speech. */
  speechStartMinMs: number;
  /** Minimum fraction of voice-like frames required within the onset window (0.0 - 1.0). */
  onsetActiveRatioMin: number;
  /** Short natural pause allowance (ms) while user breathes mid-sentence. */
  shortPauseGraceMs: number;
  /** Silence duration (ms) after speech before automatically submitting an utterance. */
  silenceEndpointMs: number;
  /** Extra thinking pause allowance (ms) when transcript looks unfinished (e.g. ends with "and", "to"). */
  thinkingGraceMs: number;
  /** Higher RMS multiplier required to barge in / interrupt PICO while it is speaking. */
  bargeInMultiplier: number;
  /** Minimum sustained barge-in duration (ms) to avoid false interruptions from coughs/clicks/taps. */
  bargeInMinMs: number;
  /** Maximum zero-crossing rate allowed for speech onset (high ZCR rejects clicks, hissing, keyboard taps). */
  maxSpeechZcr: number;
  /** Minimum zero-crossing rate allowed for voiced speech onset (near-zero rejects DC hum/bumps). */
  minSpeechZcr: number;
  /** Maximum crest factor (peak/rms) before a frame is treated as an impulsive click/tap transient. */
  maxImpulsiveCrestFactor: number;
  /** Maximum single utterance capture duration (ms) for safety. */
  maxUtteranceMs: number;
  /** Configurable interruption-recovery allowance (clamped to 1000..5000ms). */
  interruptionRecoveryWindowMs: number;
}

export const DEFAULT_VAD_CONFIG: VadConfig = {
  speechStartThreshold: 0.024,
  speechStopThreshold: 0.015,
  startNoiseMultiplier: 2.8,
  stopNoiseMultiplier: 1.75,
  speechStartMinMs: 220,
  onsetActiveRatioMin: 0.6,
  shortPauseGraceMs: 480,
  silenceEndpointMs: 1450,
  thinkingGraceMs: 2200,
  bargeInMultiplier: 2.35,
  bargeInMinMs: 300,
  maxSpeechZcr: 0.42,
  minSpeechZcr: 0.012,
  maxImpulsiveCrestFactor: 8.5,
  maxUtteranceMs: 45_000,
  interruptionRecoveryWindowMs: 3000,
};

export function clampRecoveryWindowMs(ms: number): number {
  if (!Number.isFinite(ms)) return 3000;
  return Math.min(5000, Math.max(1000, Math.round(ms)));
}

export interface VoiceSessionInstruction {
  sessionId: string;
  initializedAt: number;
  mode: 'voice_live';
  instructionText: string;
  turnCount: number;
  recoveryWindowMs: number;
}

export interface VoiceTurnTiming {
  sessionId: string;
  turnId: string;
  turnNumber: number;
  micStartRequestMs?: number;
  listeningReadyMs?: number;
  firstSpeechDetectedMs?: number;
  firstInterimTranscriptMs?: number;
  speechEndMs?: number;
  finalTranscriptMs?: number;
  utteranceSubmitMs?: number;
  firstResponseTextMs?: number;
  firstSpokenAudioMs?: number;
  bargeInDetectedMs?: number;
  ttsStoppedMs?: number;
  recoveredTranscriptSubmittedMs?: number;
  nextListeningReadyMs?: number;
}

export interface AudioFrameMetrics {
  rms: number;
  peak: number;
  zcr: number;
  crestFactor: number;
  isClipped: boolean;
  isValid: boolean;
}

/**
 * Compute multi-signal metrics from a PCM float frame in [-1, 1].
 * Rejects NaN/Infinity frames and identifies clipping and sharp impulsive transients.
 */
export function analyzeAudioFrame(samples: Float32Array): AudioFrameMetrics {
  if (!samples || samples.length === 0) {
    return { rms: 0, peak: 0, zcr: 0, crestFactor: 0, isClipped: false, isValid: false };
  }
  let sumSq = 0;
  let peak = 0;
  let crossings = 0;
  let clippedCount = 0;
  let prev = samples[0];
  if (!Number.isFinite(prev)) {
    return { rms: 0, peak: 0, zcr: 0, crestFactor: 0, isClipped: false, isValid: false };
  }

  for (let i = 0; i < samples.length; i += 1) {
    const v = samples[i];
    if (!Number.isFinite(v)) {
      return { rms: 0, peak: 0, zcr: 0, crestFactor: 0, isClipped: false, isValid: false };
    }
    const absV = Math.abs(v);
    if (absV >= 0.985) clippedCount += 1;
    if (absV > peak) peak = absV;
    sumSq += v * v;
    if (i > 0 && ((prev >= 0 && v < 0) || (prev < 0 && v >= 0))) {
      crossings += 1;
    }
    prev = v;
  }

  const rms = Math.sqrt(sumSq / samples.length);
  const zcr = samples.length > 1 ? crossings / (samples.length - 1) : 0;
  const crestFactor = rms > 1e-6 ? peak / rms : 0;
  const isClipped = clippedCount >= Math.max(3, Math.floor(samples.length * 0.02));
  return { rms, peak, zcr, crestFactor, isClipped, isValid: true };
}

export function computeRms(samples: Float32Array): number {
  return analyzeAudioFrame(samples).rms;
}

const THINKING_TAIL_PATTERN =
  /\b(um+|uh+|er+|well|and|but|or|so|because|like|maybe|actually|if|when|that|the|to|of|a|an|wait|whether|with|for|about|in|on)\s*$/i;

export function buildVoiceSessionInstruction(): string {
  return [
    'Speak naturally, warmly, and conversationally.',
    'Prefer concise, direct spoken answers unless asked for detail.',
    'Avoid headings, markdown, long lists, or formatting that sounds unnatural aloud.',
    'Ask only one question at a time when clarification is needed.',
    'Respond naturally to interruptions and topic changes.',
    'Preserve the active conversation context.',
    'Never invent facts or pretend an action succeeded.',
    'Clearly state uncertainty when unsure.',
  ].join(' ');
}

export function createVoiceSession(
  existingId?: string,
  recoveryWindowMs = DEFAULT_VAD_CONFIG.interruptionRecoveryWindowMs
): VoiceSessionInstruction {
  const sessionId =
    existingId || `vs_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  return {
    sessionId,
    initializedAt: Date.now(),
    mode: 'voice_live',
    instructionText: buildVoiceSessionInstruction(),
    turnCount: 0,
    recoveryWindowMs: clampRecoveryWindowMs(recoveryWindowMs),
  };
}

export interface VoiceTurnRecord {
  turnId: string;
  generationId: number;
  startedAtMs: number;
  preInterruptionFragment: string;
  recoveryFragments: string[];
  mergedTranscript: string;
  interruptedAtMs: number | null;
  recoveryDeadlineMs: number | null;
  submitted: boolean;
  wasRecovered: boolean;
}

export function createVoiceTurnRecord(
  generationId: number,
  nowMs: number
): VoiceTurnRecord {
  return {
    turnId: `vt_${generationId}_${nowMs}`,
    generationId,
    startedAtMs: nowMs,
    preInterruptionFragment: '',
    recoveryFragments: [],
    mergedTranscript: '',
    interruptedAtMs: null,
    recoveryDeadlineMs: null,
    submitted: false,
    wasRecovered: false,
  };
}

function normalizeToken(word: string): string {
  return word.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

/**
 * Chronologically merge two transcript fragments while deduplicating overlapping
 * boundary words (e.g. "whether the spare part" + "spare part is compatible"
 * -> "whether the spare part is compatible") without deleting meaningful repeats.
 */
export function mergeTranscriptFragments(before: string, after: string): string {
  const cleanBefore = before.trim().replace(/\s+/g, ' ');
  const cleanAfter = after.trim().replace(/\s+/g, ' ');
  if (!cleanBefore) return cleanAfter;
  if (!cleanAfter) return cleanBefore;

  const aWords = cleanBefore.split(' ');
  const bWords = cleanAfter.split(' ');
  const aNorm = aWords.map(normalizeToken);
  const bNorm = bWords.map(normalizeToken);

  // If the newer fragment already fully contains the earlier fragment (common on cumulative STT)
  const bJoined = bNorm.join(' ');
  const aJoined = aNorm.join(' ');
  if (aJoined && bJoined.startsWith(aJoined)) return cleanAfter;
  if (bJoined && aJoined.endsWith(bJoined)) return cleanBefore;

  const maxOverlap = Math.min(12, aWords.length, bWords.length);
  let overlapLen = 0;
  for (let len = maxOverlap; len >= 1; len -= 1) {
    let allMatch = true;
    for (let i = 0; i < len; i += 1) {
      const aw = aNorm[aWords.length - len + i];
      const bw = bNorm[i];
      if (!aw || !bw || aw !== bw) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) {
      overlapLen = len;
      break;
    }
  }

  return [...aWords, ...bWords.slice(overlapLen)].join(' ').trim();
}

/**
 * Check if a candidate transcript looks like accidental echo of PICO's own spoken output.
 */
export function isLikelyAssistantEcho(candidate: string, assistantSpokenText: string): boolean {
  const c = candidate.trim().toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ');
  const a = assistantSpokenText.trim().toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ');
  if (!c || !a || c.length < 6) return false;
  if (a.includes(c)) return true;
  const cWords = c.split(' ').filter((w) => w.length >= 2);
  if (cWords.length < 3) return false;
  const aSet = new Set(a.split(' '));
  let matched = 0;
  for (const w of cWords) {
    if (aSet.has(w)) matched += 1;
  }
  return matched / cWords.length >= 0.85;
}

export type EndpointSignal =
  | { type: 'noise'; reason?: 'invalid_frame' | 'impulsive_transient' | 'below_threshold' | 'zcr_out_of_range' }
  | { type: 'speech_started' }
  | { type: 'speaking' }
  | { type: 'short_pause'; silenceMs: number }
  | { type: 'thinking_pause'; silenceMs: number }
  | { type: 'utterance_complete'; silenceMs: number; reason: 'silence' | 'max_duration' }
  | { type: 'barge_in_detected'; rms: number };

/**
 * Multi-signal stateful Voice Activity & Endpoint Detector.
 * Uses:
 *  - Adaptive noise-floor calibration (locked while user is speaking so voice isn't learned as noise)
 *  - Hysteresis (separate higher start threshold and lower stop/hold threshold)
 *  - Sustained onset window + active-frame ratio (rejects taps, bumps, isolated loud clicks)
 *  - Optional ZCR & crest-factor filtering when raw PCM metrics are provided
 *  - Invalid/clipped frame protection
 *  - Natural short-pause and unfinished-phrase ("and", "because", "if", "to") grace periods
 *  - Safe max-utterance termination preserving captured transcript
 */
export class VoiceEndpointDetector {
  private readonly config: VadConfig;
  private noiseFloor = 0.008;
  private speechCandidateStartMs: number | null = null;
  private onsetWindowFrames: boolean[] = [];
  private speechStartedAtMs: number | null = null;
  private lastVoiceMs: number | null = null;
  private bargeInCandidateStartMs: number | null = null;
  private bargeInWindowFrames: boolean[] = [];
  private isInSpeech = false;

  constructor(config: Partial<VadConfig> = {}) {
    this.config = {
      ...DEFAULT_VAD_CONFIG,
      ...config,
      interruptionRecoveryWindowMs: clampRecoveryWindowMs(
        config.interruptionRecoveryWindowMs ?? DEFAULT_VAD_CONFIG.interruptionRecoveryWindowMs
      ),
    };
  }

  getConfig(): VadConfig {
    return this.config;
  }

  getNoiseFloor(): number {
    return this.noiseFloor;
  }

  getEffectiveStartThreshold(): number {
    return Math.max(
      this.config.speechStartThreshold,
      this.noiseFloor * this.config.startNoiseMultiplier
    );
  }

  getEffectiveStopThreshold(): number {
    return Math.max(
      this.config.speechStopThreshold,
      this.noiseFloor * this.config.stopNoiseMultiplier
    );
  }

  /** Backward-compatible alias for start threshold. */
  getEffectiveThreshold(): number {
    return this.getEffectiveStartThreshold();
  }

  getBargeInThreshold(): number {
    return Math.max(
      this.config.speechStartThreshold * this.config.bargeInMultiplier,
      this.noiseFloor * 4.2
    );
  }

  resetTurn(): void {
    this.speechCandidateStartMs = null;
    this.onsetWindowFrames = [];
    this.speechStartedAtMs = null;
    this.lastVoiceMs = null;
    this.bargeInCandidateStartMs = null;
    this.bargeInWindowFrames = [];
    this.isInSpeech = false;
  }

  private pushWindow(arr: boolean[], value: boolean, maxLen = 10): number {
    arr.push(value);
    if (arr.length > maxLen) arr.shift();
    let count = 0;
    for (const v of arr) if (v) count += 1;
    return count / arr.length;
  }

  processFrame(params: {
    rms: number;
    nowMs: number;
    isAssistantSpeaking: boolean;
    currentTranscript: string;
    metrics?: AudioFrameMetrics;
    /** Optional secondary signal from SpeechRecognizer partial activity. */
    recognizerHasActiveSpeech?: boolean;
  }): EndpointSignal {
    const { rms, nowMs, isAssistantSpeaking, currentTranscript, metrics, recognizerHasActiveSpeech } =
      params;

    // Guard invalid/non-finite frames
    if (!Number.isFinite(rms) || rms < 0 || (metrics && !metrics.isValid)) {
      return { type: 'noise', reason: 'invalid_frame' };
    }

    // Reject sharp impulsive transients (keyboard taps, bumps, isolated clicks)
    const isImpulsive =
      metrics !== undefined &&
      metrics.crestFactor > this.config.maxImpulsiveCrestFactor &&
      rms < this.getBargeInThreshold();

    const zcrOutOfRange =
      metrics !== undefined &&
      metrics.rms >= this.config.speechStartThreshold &&
      (metrics.zcr < this.config.minSpeechZcr || metrics.zcr > this.config.maxSpeechZcr);

    // 1. Check sustained barge-in interruption while PICO is actively speaking
    if (isAssistantSpeaking) {
      const bargeThreshold = this.getBargeInThreshold();
      const strongVoiceLike =
        rms >= bargeThreshold &&
        !isImpulsive &&
        !zcrOutOfRange &&
        !(metrics?.isClipped && metrics.crestFactor > 6.5);
      const ratio = this.pushWindow(this.bargeInWindowFrames, strongVoiceLike, 12);

      if (strongVoiceLike) {
        if (this.bargeInCandidateStartMs === null) {
          this.bargeInCandidateStartMs = nowMs;
        }
        if (
          nowMs - this.bargeInCandidateStartMs >= this.config.bargeInMinMs &&
          ratio >= 0.55
        ) {
          this.bargeInCandidateStartMs = null;
          this.bargeInWindowFrames = [];
          this.isInSpeech = true;
          this.speechStartedAtMs = nowMs;
          this.lastVoiceMs = nowMs;
          return { type: 'barge_in_detected', rms };
        }
      } else if (ratio < 0.25) {
        this.bargeInCandidateStartMs = null;
      }
      return {
        type: 'noise',
        reason: isImpulsive
          ? 'impulsive_transient'
          : zcrOutOfRange
            ? 'zcr_out_of_range'
            : 'below_threshold',
      };
    }

    this.bargeInCandidateStartMs = null;
    this.bargeInWindowFrames = [];

    // 2. Hysteresis threshold: higher to START, lower to HOLD active speech
    const startThreshold = this.getEffectiveStartThreshold();
    const stopThreshold = this.getEffectiveStopThreshold();

    if (!this.isInSpeech) {
      const meetsStartEnergy = rms >= startThreshold;
      const voiceCandidate = meetsStartEnergy && !isImpulsive && !zcrOutOfRange;

      // Adapt background noise floor slowly ONLY during quiet, non-speech, non-impulsive frames
      if (!voiceCandidate && !isImpulsive && !recognizerHasActiveSpeech) {
        const clampedSample = Math.min(rms, Math.max(0.035, this.noiseFloor * 1.4));
        this.noiseFloor = this.noiseFloor * 0.96 + clampedSample * 0.04;
      }

      const activeRatio = this.pushWindow(this.onsetWindowFrames, voiceCandidate, 8);

      if (voiceCandidate) {
        if (this.speechCandidateStartMs === null) {
          this.speechCandidateStartMs = nowMs;
        }
        if (
          nowMs - this.speechCandidateStartMs >= this.config.speechStartMinMs &&
          activeRatio >= this.config.onsetActiveRatioMin
        ) {
          this.isInSpeech = true;
          this.speechStartedAtMs = this.speechCandidateStartMs;
          this.lastVoiceMs = nowMs;
          this.onsetWindowFrames = [];
          return { type: 'speech_started' };
        }
      } else if (activeRatio < 0.25) {
        this.speechCandidateStartMs = null;
      }

      return {
        type: 'noise',
        reason: isImpulsive
          ? 'impulsive_transient'
          : zcrOutOfRange
            ? 'zcr_out_of_range'
            : 'below_threshold',
      };
    }

    // 3. Active speech turn: hold speech while above lower stop hysteresis threshold
    const isHoldingVoice = rms >= stopThreshold && !isImpulsive;
    if (isHoldingVoice) {
      this.lastVoiceMs = nowMs;
      if (
        this.speechStartedAtMs !== null &&
        nowMs - this.speechStartedAtMs >= this.config.maxUtteranceMs
      ) {
        this.resetTurn();
        return {
          type: 'utterance_complete',
          silenceMs: 0,
          reason: 'max_duration',
        };
      }
      return { type: 'speaking' };
    }

    // Check max duration even across trailing silence
    if (
      this.speechStartedAtMs !== null &&
      nowMs - this.speechStartedAtMs >= this.config.maxUtteranceMs
    ) {
      this.resetTurn();
      return {
        type: 'utterance_complete',
        silenceMs: this.lastVoiceMs !== null ? Math.max(0, nowMs - this.lastVoiceMs) : 0,
        reason: 'max_duration',
      };
    }

    const silenceMs = this.lastVoiceMs !== null ? Math.max(0, nowMs - this.lastVoiceMs) : 0;
    const trimmed = currentTranscript.trim();
    const looksIncomplete = trimmed.length > 0 && THINKING_TAIL_PATTERN.test(trimmed);
    const requiredSilence = looksIncomplete
      ? this.config.thinkingGraceMs
      : this.config.silenceEndpointMs;

    if (silenceMs >= requiredSilence) {
      this.resetTurn();
      return {
        type: 'utterance_complete',
        silenceMs,
        reason: 'silence',
      };
    }

    if (looksIncomplete && silenceMs >= this.config.shortPauseGraceMs) {
      return { type: 'thinking_pause', silenceMs };
    }

    if (silenceMs >= this.config.shortPauseGraceMs) {
      return { type: 'short_pause', silenceMs };
    }

    return { type: 'speaking' };
  }
}

export interface RecognitionResultAlternativeLike {
  transcript?: string;
}

export interface RecognitionResultLike {
  isFinal?: boolean;
  0?: RecognitionResultAlternativeLike;
}

export interface ExtractedRecognitionTranscript {
  finalText: string;
  interimText: string;
  combinedText: string;
  hasFinal: boolean;
  hasInterim: boolean;
}

/**
 * Safely extract cumulative final and current interim transcript text from a browser
 * SpeechRecognitionResultList. Scans from index 0 so desktop and Android Chrome quirks
 * never drop earlier words, while deduplicating overlapping/cumulative segments.
 */
export function extractRecognitionTranscript(
  results: ArrayLike<RecognitionResultLike> | null | undefined,
  _resultIndex = 0
): ExtractedRecognitionTranscript {
  if (!results || typeof results.length !== 'number' || results.length === 0) {
    return {
      finalText: '',
      interimText: '',
      combinedText: '',
      hasFinal: false,
      hasInterim: false,
    };
  }

  let finalText = '';
  let interimText = '';
  let hasFinal = false;
  let hasInterim = false;

  for (let i = 0; i < results.length; i += 1) {
    const item = results[i];
    const seg = (item?.[0]?.transcript ?? '').trim();
    if (!seg) continue;
    if (item?.isFinal) {
      hasFinal = true;
      finalText = mergeTranscriptFragments(finalText, seg);
    } else {
      hasInterim = true;
      interimText = mergeTranscriptFragments(interimText, seg);
    }
  }

  return {
    finalText,
    interimText,
    combinedText: mergeTranscriptFragments(finalText, interimText),
    hasFinal,
    hasInterim,
  };
}

export function looksLikeIncompleteUtterance(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length > 0 && THINKING_TAIL_PATTERN.test(trimmed);
}

/**
 * Authoritative live-voice transcript endpoint policy:
 * - When a final result arrived and no interim result remains, use a short natural-pause
 *   settle window (still extended for unfinished connector words like "and"/"to"/"but").
 * - When only interim text exists, wait generously so brief pauses never cause premature replies.
 */
export function computeTranscriptEndpointWaitMs(params: {
  text: string;
  isFinalReady: boolean;
  config?: VadConfig;
}): number {
  const cfg = params.config ?? DEFAULT_VAD_CONFIG;
  const incomplete = looksLikeIncompleteUtterance(params.text);
  if (params.isFinalReady) {
    return incomplete ? cfg.thinkingGraceMs : 800;
  }
  return incomplete ? cfg.thinkingGraceMs + 1600 : cfg.silenceEndpointMs + 1600;
}

export interface LiveVoiceCoordinatorCallbacks {
  onProvisionalUpdate: (msg: ProvisionalVoiceMessage) => void;
  onSubmitFinal: (params: {
    messageId: string;
    text: string;
    voiceSessionId: string;
  }) => void;
  onAssistantEchoIgnored?: (text: string) => void;
  onStateHint?: (state: 'listening' | 'user_speaking' | 'finalising_transcript') => void;
}

/**
 * Single authoritative per-utterance coordinator shared by the live voice session
 * and deterministic mock SpeechRecognition stream tests.
 * Enforces: stable provisional message ID, in-place interim updates, no interim submission,
 * no empty submission, no duplicate submission across onresult/onspeechend/onend/timers.
 */
export class LiveVoiceTurnCoordinator {
  private readonly voiceSessionId: string;
  private utteranceId: string | null = null;
  private utteranceCreatedAt = 0;
  private preFragment = '';
  private latestText = '';
  private hasFinal = false;
  private hasInterim = false;
  private submitted = false;
  private idCounter = 0;

  constructor(voiceSessionId: string) {
    this.voiceSessionId = voiceSessionId;
  }

  getUtteranceId(): string | null {
    return this.utteranceId;
  }

  getLatestText(): string {
    return this.latestText;
  }

  isFinalReady(): boolean {
    return this.hasFinal && !this.hasInterim && this.latestText.trim().length > 0;
  }

  hasPendingInterim(): boolean {
    return this.hasInterim;
  }

  seedRecovery(fragment: string, nowMs = Date.now()): void {
    const cleaned = fragment.trim();
    this.preFragment = cleaned;
    this.latestText = cleaned;
    this.hasFinal = false;
    this.hasInterim = false;
    this.submitted = false;
    if (cleaned) {
      if (!this.utteranceId) {
        this.idCounter += 1;
        this.utteranceId = `msg_u_${nowMs}_${this.idCounter}`;
        this.utteranceCreatedAt = nowMs;
      }
    } else {
      this.utteranceId = null;
      this.utteranceCreatedAt = 0;
    }
  }

  resetTurn(): void {
    this.utteranceId = null;
    this.utteranceCreatedAt = 0;
    this.preFragment = '';
    this.latestText = '';
    this.hasFinal = false;
    this.hasInterim = false;
    this.submitted = false;
  }

  handleRecognitionEvent(
    results: ArrayLike<RecognitionResultLike> | null | undefined,
    resultIndex: number,
    options: {
      isAssistantSpeaking?: boolean;
      assistantSpokenText?: string;
      isRecovering?: boolean;
      nowMs?: number;
      callbacks: LiveVoiceCoordinatorCallbacks;
    }
  ): {
    accepted: boolean;
    combinedText: string;
    isFinalReady: boolean;
    hasInterim: boolean;
  } {
    if (this.submitted) {
      return { accepted: false, combinedText: this.latestText, isFinalReady: false, hasInterim: false };
    }
    const extracted = extractRecognitionTranscript(results, resultIndex);
    if (!extracted.combinedText) {
      return { accepted: false, combinedText: '', isFinalReady: false, hasInterim: false };
    }
    if (
      options.isAssistantSpeaking &&
      options.assistantSpokenText &&
      isLikelyAssistantEcho(extracted.combinedText, options.assistantSpokenText)
    ) {
      options.callbacks.onAssistantEchoIgnored?.(extracted.combinedText);
      return { accepted: false, combinedText: this.latestText, isFinalReady: false, hasInterim: false };
    }

    const combined = this.preFragment
      ? mergeTranscriptFragments(this.preFragment, extracted.combinedText)
      : extracted.combinedText;
    if (!combined.trim()) {
      return { accepted: false, combinedText: '', isFinalReady: false, hasInterim: false };
    }

    const nowMs = options.nowMs ?? Date.now();
    if (!this.utteranceId) {
      this.idCounter += 1;
      this.utteranceId = `msg_u_${nowMs}_${this.idCounter}`;
      this.utteranceCreatedAt = nowMs;
    }

    this.latestText = combined;
    this.hasFinal = extracted.hasFinal;
    this.hasInterim = extracted.hasInterim;

    options.callbacks.onProvisionalUpdate({
      id: this.utteranceId,
      content: combined,
      createdAt: this.utteranceCreatedAt,
      voiceSessionId: this.voiceSessionId,
      phase: options.isRecovering ? 'recovering' : 'transcribing',
    });
    if (!options.isAssistantSpeaking && !options.isRecovering) {
      options.callbacks.onStateHint?.('user_speaking');
    }

    return {
      accepted: true,
      combinedText: combined,
      isFinalReady: extracted.hasFinal && !extracted.hasInterim,
      hasInterim: extracted.hasInterim,
    };
  }

  commitCurrentUtterance(callbacks: LiveVoiceCoordinatorCallbacks): boolean {
    if (this.submitted) return false;
    const text = this.latestText.trim();
    if (!text || !this.utteranceId) return false;

    this.submitted = true;
    const messageId = this.utteranceId;
    callbacks.onStateHint?.('finalising_transcript');
    callbacks.onProvisionalUpdate({
      id: messageId,
      content: text,
      createdAt: this.utteranceCreatedAt,
      voiceSessionId: this.voiceSessionId,
      phase: 'finalising',
    });
    callbacks.onSubmitFinal({
      messageId,
      text,
      voiceSessionId: this.voiceSessionId,
    });
    this.resetTurn();
    return true;
  }
}
