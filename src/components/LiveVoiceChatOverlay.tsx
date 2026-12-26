import { Mic, MicOff, PhoneOff, Hand, Radio } from 'lucide-react';
import type { LiveVoiceState } from '../pico/voiceSession';

interface LiveVoiceChatOverlayProps {
  open: boolean;
  state: LiveVoiceState;
  isMuted: boolean;
  audioLevel: number; // 0.0 - 1.0
  engineStatus: string;
  userTranscript: string;
  assistantCaption: string;
  errorMessage: string | null;
  onToggleMute: () => void;
  onInterrupt: () => void;
  onEndSession: () => void;
}

const STATE_LABELS: Record<LiveVoiceState, { title: string; subtitle: string }> = {
  idle: { title: 'Starting…', subtitle: 'Preparing your live voice session.' },
  starting: { title: 'Starting…', subtitle: 'Preparing your live voice session.' },
  listening: { title: 'Listening', subtitle: 'Speak naturally — I will send when you finish.' },
  user_speaking: { title: 'Hearing you', subtitle: 'Keep speaking — I am listening.' },
  user_paused: { title: 'Listening', subtitle: 'Holding briefly while you pause.' },
  interrupting_assistant: { title: 'Stopping reply', subtitle: 'Switching back to your voice.' },
  recovering_user_utterance: {
    title: 'Continuing your message',
    subtitle: 'Keeping what you said before the interruption.',
  },
  finalising_transcript: { title: 'Finalising', subtitle: 'Completing what you said…' },
  submitting_user_message: { title: 'Sending', subtitle: 'Adding your message to the chat…' },
  processing: { title: 'Processing', subtitle: 'Thinking about what you said…' },
  assistant_speaking: { title: 'Speaking', subtitle: 'Start speaking anytime to interrupt.' },
  speaking: { title: 'Speaking', subtitle: 'Start speaking anytime to interrupt.' },
  interrupted: { title: 'Interrupted', subtitle: 'Stopped speaking — listening to you now.' },
  muted: { title: 'Muted', subtitle: 'Microphone is muted. Tap unmute to speak.' },
  error: { title: 'Voice issue', subtitle: 'Check microphone or connection status.' },
  permission_required: {
    title: 'Permission needed',
    subtitle: 'Allow microphone access to use live voice chat.',
  },
  ending: { title: 'Ending…', subtitle: 'Closing your live voice session.' },
};

export function LiveVoiceChatOverlay({
  open,
  state,
  isMuted,
  audioLevel,
  engineStatus,
  userTranscript,
  assistantCaption,
  errorMessage,
  onToggleMute,
  onInterrupt,
  onEndSession,
}: LiveVoiceChatOverlayProps) {
  if (!open) return null;

  const copy = STATE_LABELS[state];
  const ringScale =
    state === 'listening' || state === 'speaking'
      ? 1 + Math.min(0.45, audioLevel * 1.9)
      : state === 'processing'
        ? 1.08
        : 1;

  const ringColor =
    state === 'muted'
      ? 'bg-pico-subtle border-pico-border'
      : state === 'interrupted'
        ? 'bg-amber-100 border-amber-400'
        : state === 'error' || state === 'permission_required'
          ? 'bg-red-50 border-red-300'
          : state === 'speaking'
            ? 'bg-pico-accent-soft border-pico-accent'
            : 'bg-pico-accent/10 border-pico-accent/60';

  const coreColor =
    state === 'muted'
      ? 'bg-pico-muted text-white'
      : state === 'error' || state === 'permission_required'
        ? 'bg-pico-danger text-white'
        : 'bg-pico-accent text-white';

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-pico-canvas text-pico-ink"
      role="dialog"
      aria-modal="true"
      aria-label="Live voice chat with PICO"
    >
      {/* Header status */}
      <div className="flex shrink-0 items-center justify-between gap-4 border-b border-pico-border bg-pico-surface px-5 py-4">
        <div className="min-w-0">
          <h1 className="font-display text-lg font-semibold tracking-tight text-pico-ink">
            PICO Live Voice
          </h1>
          <p className="flex items-center gap-1.5 text-xs text-pico-muted truncate">
            <Radio className="h-3.5 w-3.5 text-pico-accent shrink-0" />
            <span className="truncate">{engineStatus}</span>
          </p>
        </div>

        <button
          type="button"
          onClick={onEndSession}
          className="inline-flex min-h-[42px] items-center gap-2 rounded-full border border-pico-border bg-pico-surface px-4 text-sm font-medium text-pico-ink hover:bg-pico-subtle whitespace-nowrap"
        >
          End
        </button>
      </div>

      {/* Main voice orb & live captions */}
      <div className="flex flex-1 flex-col items-center justify-center gap-8 overflow-y-auto px-6 py-8 text-center">
        <div className="relative flex h-48 w-48 items-center justify-center">
          <div
            style={{ transform: `scale(${ringScale})` }}
            className={`absolute inset-0 rounded-full border-2 transition-transform duration-150 ${ringColor}`}
            aria-hidden="true"
          />
          <button
            type="button"
            onClick={() => {
              if (state === 'speaking') onInterrupt();
              else onToggleMute();
            }}
            aria-label={
              state === 'speaking'
                ? 'Interrupt PICO and listen'
                : isMuted
                  ? 'Unmute microphone'
                  : 'Mute microphone'
            }
            className={`relative z-10 flex h-28 w-28 items-center justify-center rounded-full shadow-md transition-colors ${coreColor}`}
          >
            {isMuted ? (
              <MicOff className="h-10 w-10" />
            ) : state === 'speaking' ? (
              <Hand className="h-10 w-10" />
            ) : (
              <Mic className="h-10 w-10" />
            )}
          </button>
        </div>

        <div className="max-w-lg space-y-2">
          <p className="font-display text-2xl font-semibold text-pico-ink" aria-live="polite">
            {copy.title}
          </p>
          <p className="text-[15px] text-pico-muted">
            {errorMessage || copy.subtitle}
          </p>
        </div>

        {(userTranscript || assistantCaption) && (
          <div className="w-full max-w-xl space-y-3 text-left">
            {userTranscript && (
              <div className="rounded-2xl border border-pico-border bg-pico-surface px-4 py-3">
                <p className="text-[11px] font-medium uppercase tracking-wide text-pico-muted mb-1">
                  You
                </p>
                <p className="text-[15px] text-pico-ink leading-relaxed">{userTranscript}</p>
              </div>
            )}
            {assistantCaption && (
              <div className="rounded-2xl border border-pico-accent/25 bg-pico-accent-soft/60 px-4 py-3">
                <p className="text-[11px] font-medium uppercase tracking-wide text-pico-accent mb-1">
                  PICO
                </p>
                <p className="text-[15px] text-pico-ink leading-relaxed">{assistantCaption}</p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom controls */}
      <div className="shrink-0 border-t border-pico-border bg-pico-surface px-6 py-5">
        <div className="mx-auto flex max-w-md items-center justify-center gap-6">
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={isMuted ? 'Unmute microphone' : 'Mute microphone'}
            className={`flex h-16 w-16 flex-col items-center justify-center rounded-full border transition-colors ${
              isMuted
                ? 'border-pico-ink bg-pico-ink text-white'
                : 'border-pico-border bg-pico-canvas text-pico-ink hover:bg-pico-subtle'
            }`}
          >
            {isMuted ? <MicOff className="h-6 w-6" /> : <Mic className="h-6 w-6" />}
          </button>

          {state === 'speaking' && (
            <button
              type="button"
              onClick={onInterrupt}
              aria-label="Interrupt speaking"
              className="flex h-16 w-16 items-center justify-center rounded-full border border-pico-accent bg-pico-accent-soft text-pico-accent hover:bg-pico-accent hover:text-white transition-colors"
            >
              <Hand className="h-6 w-6" />
            </button>
          )}

          <button
            type="button"
            onClick={onEndSession}
            aria-label="End live voice chat"
            className="flex h-16 w-16 items-center justify-center rounded-full bg-pico-danger text-white hover:opacity-90 transition-opacity"
          >
            <PhoneOff className="h-6 w-6" />
          </button>
        </div>
        <div className="mx-auto mt-2.5 flex max-w-md items-center justify-center gap-12 text-xs text-pico-muted">
          <span>{isMuted ? 'Unmute' : 'Mute'}</span>
          {state === 'speaking' && <span>Interrupt</span>}
          <span>End session</span>
        </div>
      </div>
    </div>
  );
}
