export type VoiceUiState =
  | 'ready'
  | 'listening'
  | 'processing'
  | 'speaking'
  | 'paused'
  | 'error'
  | 'permission_required';

export interface SentenceQueueState {
  sessionId: number;
  sentences: string[];
  currentIndex: number;
  status: 'idle' | 'speaking' | 'paused';
}

/**
 * Splits a response into sentence-sized units for tracked pause/resume playback.
 * Mirrors SpeechSentenceSplitter in android-pico/.../voice/VoiceTypes.kt.
 */
export function splitIntoSentences(text: string): string[] {
  const cleaned = text.trim();
  if (!cleaned) return [];

  const parts = cleaned
    .split(/(?<=[.!?])\s+/)
    .map((p) => p.trim())
    .filter(Boolean);

  const out: string[] = [];
  for (const part of parts) {
    if (part.length <= 240) {
      out.push(part);
    } else {
      const sub = part
        .split(/(?<=[,;:])\s+/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (sub.length > 1) out.push(...sub);
      else out.push(part);
    }
  }
  return out;
}

export function createIdleQueue(sessionId = 0): SentenceQueueState {
  return { sessionId, sentences: [], currentIndex: 0, status: 'idle' };
}

export function startQueue(sessionId: number, text: string): SentenceQueueState {
  const sentences = splitIntoSentences(text);
  if (sentences.length === 0) return createIdleQueue(sessionId);
  return { sessionId, sentences, currentIndex: 0, status: 'speaking' };
}

export function pauseQueue(state: SentenceQueueState): SentenceQueueState {
  if (state.status !== 'speaking') return state;
  return { ...state, status: 'paused' };
}

export function resumeQueue(state: SentenceQueueState): SentenceQueueState {
  if (state.status !== 'paused') return state;
  if (state.currentIndex >= state.sentences.length) {
    return createIdleQueue(state.sessionId);
  }
  return { ...state, status: 'speaking' };
}

export function advanceQueue(state: SentenceQueueState, sessionId: number): SentenceQueueState {
  if (state.sessionId !== sessionId || state.status !== 'speaking') return state;
  const nextIndex = state.currentIndex + 1;
  if (nextIndex >= state.sentences.length) {
    return createIdleQueue(sessionId);
  }
  return { ...state, currentIndex: nextIndex };
}

export function stopQueue(sessionId: number): SentenceQueueState {
  return createIdleQueue(sessionId);
}
