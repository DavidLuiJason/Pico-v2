import { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  AudioLines,
  Camera,
  Check,
  FileText,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Mic,
  MicOff,
  Music,
  Pause,
  Phone,
  Play,
  Plus,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import { formatBytes } from '../pico/backup';
import type { ChatAttachment, ChatMessage, UserPreferences } from '../pico/types';
import type { VoiceUiState } from '../pico/voicePlayback';
import { normalizeVoiceState, type LiveVoiceState, type ProvisionalVoiceMessage } from '../pico/voiceSession';
import { CurvedVoiceWaveform } from './CurvedVoiceWaveform';

interface ConversationViewProps {
  messages: ChatMessage[];
  input: string;
  onInputChange: (val: string) => void;
  onSend: (text?: string) => void;
  pendingAttachments: ChatAttachment[];
  onAttachFiles: (files: FileList | File[]) => void;
  onRemoveAttachment: (assetId: string) => void;
  onPreviewAttachments: (attachments: ChatAttachment[], index: number) => void;
  isProcessing: boolean;
  isDictating: boolean;
  dictationInterimText: string;
  isSpeaking: boolean;
  isPaused: boolean;
  voiceState: VoiceUiState;
  sentencePosition: { index: number; total: number };
  onStartDictation: () => void;
  onStopDictation: () => void;
  onCancelDictation: () => void;
  onStartLiveVoiceChat: () => void;
  onEndLiveVoiceChat: () => void;
  onInterruptLiveVoice: () => void;
  onToggleLiveVoiceMute?: () => void;
  isLiveVoiceActive: boolean;
  liveVoiceMuted?: boolean;
  liveVoiceState: LiveVoiceState;
  liveAudioLevel: number;
  liveUserTranscript: string;
  provisionalVoiceMessage?: ProvisionalVoiceMessage | null;
  liveErrorMessage: string | null;
  onSpeakMessage: (text: string) => void;
  onPauseSpeaking: () => void;
  onResumeSpeaking: () => void;
  onStopSpeaking: () => void;
  onCancelRequest: () => void;
  onConfirmAction: (messageId: string, approved: boolean) => void;
  speechNotice: string | null;
  isOffline: boolean;
  fontSize: UserPreferences['fontSize'];
}

const STARTER_REQUESTS = [
  'What is 145 * 8?',
  'Convert 5 miles to km',
  'What time is it?',
  'Take a note: buy milk and bread',
  'Find my downloaded documents',
  'Turn on my flashlight',
];

interface MessageBubbleProps {
  msg: ChatMessage;
  proseClass: string;
  isLastProcessing: boolean;
  onPreviewAttachments: (attachments: ChatAttachment[], index: number) => void;
  onConfirmAction: (messageId: string, approved: boolean) => void;
  onSpeakMessage: (text: string) => void;
}

const MessageBubble = memo(function MessageBubble({
  msg,
  proseClass,
  isLastProcessing,
  onPreviewAttachments,
  onConfirmAction,
  onSpeakMessage,
}: MessageBubbleProps) {
  const isUser = msg.role === 'user';

  return (
    <div className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
      <div
        className={`max-w-[90%] sm:max-w-[78%] rounded-2xl px-5 py-3.5 ${
          isUser
            ? 'bg-pico-accent text-white'
            : 'bg-pico-surface text-pico-ink border border-pico-border'
        }`}
      >
        {msg.attachments && msg.attachments.length > 0 && (
          <div className="mb-3 space-y-2">
            {msg.attachments.map((att, attIdx) => (
              <button
                key={att.assetId}
                type="button"
                onClick={() => onPreviewAttachments(msg.attachments!, attIdx)}
                aria-label={`Open attachment ${att.name}`}
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-xs transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 ${
                  isUser
                    ? 'bg-white/15 text-white hover:bg-white/25'
                    : 'bg-pico-canvas text-pico-ink border border-pico-border hover:border-pico-accent'
                }`}
              >
                {att.previewDataUrl && att.category === 'image' ? (
                  <img
                    src={att.previewDataUrl}
                    alt={att.name}
                    className="h-12 w-12 rounded-lg object-cover shrink-0"
                  />
                ) : att.category === 'video' ? (
                  <Film className="h-4 w-4 shrink-0" />
                ) : att.category === 'audio' ? (
                  <Music className="h-4 w-4 shrink-0" />
                ) : (
                  <FileText className="h-4 w-4 shrink-0" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="font-medium truncate">{att.name}</p>
                  <p className={isUser ? 'text-white/80' : 'text-pico-muted'}>
                    {att.category} · {formatBytes(att.sizeBytes)} · Tap to open
                  </p>
                </div>
              </button>
            ))}
          </div>
        )}

        <p className={`${proseClass} whitespace-pre-wrap break-words`}>
          {msg.content || (isLastProcessing ? 'Thinking...' : '')}
        </p>

        {msg.pendingAction && msg.actionState === 'pending' && (
          <div className="mt-4 flex flex-wrap items-center gap-2.5 border-t border-pico-border pt-3.5">
            {msg.telHref ? (
              <a
                href={msg.telHref}
                onClick={() => onConfirmAction(msg.id, true)}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-pico-accent px-4 py-2 text-sm font-medium text-white hover:bg-pico-accent-hover transition-colors whitespace-nowrap"
              >
                <Phone className="h-4 w-4" />
                Open dialer
              </a>
            ) : (
              <button
                type="button"
                onClick={() => onConfirmAction(msg.id, true)}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-pico-accent px-4 py-2 text-sm font-medium text-white hover:bg-pico-accent-hover transition-colors whitespace-nowrap"
              >
                <Check className="h-4 w-4" />
                Confirm
              </button>
            )}
            <button
              type="button"
              onClick={() => onConfirmAction(msg.id, false)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-pico-border bg-pico-surface px-4 py-2 text-sm font-medium text-pico-ink hover:bg-pico-subtle transition-colors whitespace-nowrap"
            >
              <X className="h-4 w-4" />
              Cancel
            </button>
          </div>
        )}

        {msg.pendingAction && msg.actionState && msg.actionState !== 'pending' && (
          <p className="mt-2.5 text-xs text-pico-muted">
            {msg.actionState === 'confirmed' ? 'Confirmed by you.' : 'Cancelled.'}
          </p>
        )}

        {!isUser && msg.sources && msg.sources.length > 0 && (
          <div className="mt-3 border-t border-pico-border pt-2.5 text-xs text-pico-muted">
            <p className="mb-1.5 font-medium text-pico-ink">Sources</p>
            <ul className="space-y-1">
              {msg.sources.map((src) => (
                <li key={src.url}>
                  <a
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-pico-accent underline underline-offset-2 hover:text-pico-accent-hover break-all"
                  >
                    {src.title || src.url}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}

        {!isUser && msg.content && (
          <div className="mt-2.5 flex items-center gap-3 text-xs text-pico-muted">
            <button
              type="button"
              onClick={() => onSpeakMessage(msg.content)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-2 py-1 text-pico-muted hover:bg-pico-subtle hover:text-pico-ink transition-colors whitespace-nowrap"
              aria-label="Read this reply aloud"
            >
              <Volume2 className="h-3.5 w-3.5" />
              Listen
            </button>
          </div>
        )}
      </div>
    </div>
  );
});

export function ConversationView({
  messages,
  input,
  onInputChange,
  onSend,
  pendingAttachments,
  onAttachFiles,
  onRemoveAttachment,
  onPreviewAttachments,
  isProcessing,
  isDictating,
  dictationInterimText,
  isSpeaking,
  isPaused,
  voiceState,
  sentencePosition,
  onStartDictation,
  onStopDictation,
  onCancelDictation,
  onStartLiveVoiceChat,
  onEndLiveVoiceChat,
  onInterruptLiveVoice,
  onToggleLiveVoiceMute,
  isLiveVoiceActive,
  liveVoiceMuted = false,
  liveVoiceState,
  liveAudioLevel,
  liveUserTranscript,
  provisionalVoiceMessage = null,
  liveErrorMessage,
  onSpeakMessage,
  onPauseSpeaking,
  onResumeSpeaking,
  onStopSpeaking,
  onCancelRequest,
  onConfirmAction,
  speechNotice,
  isOffline,
  fontSize,
}: ConversationViewProps) {
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const lastCountRef = useRef(messages.length);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const docInputRef = useRef<HTMLInputElement | null>(null);
  const anyFileInputRef = useRef<HTMLInputElement | null>(null);

  const syncTextareaHeight = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const minHeight = isLiveVoiceActive ? 52 : 44;
    const nextHeight = Math.min(144, Math.max(minHeight, el.scrollHeight));
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > 144 ? 'auto' : 'hidden';
  }, [isLiveVoiceActive]);

  useEffect(() => {
    syncTextareaHeight();
  }, [input, isLiveVoiceActive, syncTextareaHeight]);

  useEffect(() => {
    const isNewMessage = messages.length !== lastCountRef.current;
    lastCountRef.current = messages.length;
    bottomRef.current?.scrollIntoView({
      behavior: isNewMessage ? 'smooth' : 'auto',
      block: 'end',
    });
  }, [messages.length, messages[messages.length - 1]?.content, provisionalVoiceMessage?.content]);

  const proseClass =
    fontSize === 'xlarge'
      ? 'text-[19px] leading-[1.6]'
      : fontSize === 'large'
        ? 'text-[17px] leading-[1.58]'
        : 'text-[15px] leading-[1.55]';

  const showSuggestions = messages.length <= 1;
  const hasContent = input.trim().length > 0 || pendingAttachments.length > 0;
  const canSend = hasContent && !isProcessing;

  function handlePicked(files: FileList | null) {
    if (files && files.length > 0) {
      onAttachFiles(files);
    }
    setAttachMenuOpen(false);
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-6">
        <div className="mx-auto w-full max-w-3xl space-y-5">
          {messages.map((msg, idx) => (
            <MessageBubble
              key={msg.id}
              msg={msg}
              proseClass={proseClass}
              isLastProcessing={isProcessing && idx === messages.length - 1}
              onPreviewAttachments={onPreviewAttachments}
              onConfirmAction={onConfirmAction}
              onSpeakMessage={onSpeakMessage}
            />
          ))}

          {/* Incremental in-progress live voice transcript bubble (replaces into same ID on commit) */}
          {provisionalVoiceMessage &&
            provisionalVoiceMessage.content.trim().length > 0 &&
            !messages.some((m) => m.id === provisionalVoiceMessage.id) && (
              <div
                className="flex justify-end"
                role="status"
                aria-live="polite"
                aria-label="Live spoken transcript"
              >
                <div className="max-w-[90%] sm:max-w-[78%] rounded-2xl px-5 py-3.5 bg-pico-accent text-white border border-white/20 transition-opacity duration-150">
                  <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-white/85">
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 rounded-full bg-white ${
                        provisionalVoiceMessage.phase === 'listening' ||
                        provisionalVoiceMessage.phase === 'transcribing' ||
                        provisionalVoiceMessage.phase === 'recovering'
                          ? 'animate-pulse'
                          : ''
                      }`}
                    />
                    <span>
                      {provisionalVoiceMessage.phase === 'recovering'
                        ? 'Continuing…'
                        : provisionalVoiceMessage.phase === 'transcribing'
                          ? 'Transcribing…'
                          : provisionalVoiceMessage.phase === 'finalising'
                            ? 'Finalising…'
                            : provisionalVoiceMessage.phase === 'submitting'
                              ? 'Sending…'
                              : 'Listening…'}
                    </span>
                  </div>
                  <p className={`${proseClass} whitespace-pre-wrap break-words`}>
                    {provisionalVoiceMessage.content}
                  </p>
                </div>
              </div>
            )}

          {showSuggestions && (
            <div className="pt-4">
              <p className="mb-3 text-sm text-pico-muted">Try asking</p>
              <div className="flex flex-wrap gap-2.5">
                {STARTER_REQUESTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => onSend(prompt)}
                    className="min-h-[44px] rounded-xl border border-pico-border bg-pico-surface px-4 py-2 text-left text-[15px] text-pico-ink hover:border-pico-accent hover:text-pico-accent transition-colors"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div ref={bottomRef} />
        </div>
      </div>

      {/* Hidden pickers wired to the approved (+) attachment menu */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          handlePicked(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          handlePicked(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={videoInputRef}
        type="file"
        accept="video/*"
        multiple
        className="hidden"
        onChange={(e) => {
          handlePicked(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={audioInputRef}
        type="file"
        accept="audio/*"
        multiple
        className="hidden"
        onChange={(e) => {
          handlePicked(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={docInputRef}
        type="file"
        accept=".pdf,.txt,.md,.doc,.docx,.rtf,.odt,.xls,.xlsx,.csv,.ods,.ppt,.pptx,.odp,.xml,.json,.html,.htm"
        multiple
        className="hidden"
        onChange={(e) => {
          handlePicked(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={anyFileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          handlePicked(e.target.files);
          e.target.value = '';
        }}
      />

      <div className="relative border-t border-pico-border bg-pico-canvas/95 px-3 py-3 sm:px-6">
        <div className="mx-auto w-full max-w-3xl">
          {/* Dedicated Dictation Recording Bar (separate from Live Voice Chat) */}
          {isDictating && !isLiveVoiceActive && (
            <div className="mb-2.5 flex items-center justify-between gap-3 rounded-2xl border border-pico-accent/30 bg-pico-accent-soft px-3.5 py-2.5 text-sm">
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-pico-accent animate-pulse" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-pico-accent">Recording dictation</p>
                  <p className="truncate text-[13px] text-pico-ink">
                    {dictationInterimText || 'Listening… speak clearly to transcribe into your message.'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={onCancelDictation}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-pico-muted hover:bg-pico-surface hover:text-pico-ink"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={onStopDictation}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-pico-accent px-3 py-1 text-xs font-medium text-white hover:bg-pico-accent-hover"
                >
                  <Square className="h-3 w-3 fill-current" />
                  Stop
                </button>
              </div>
            </div>
          )}

          {/* Status & playback bar (hidden during active voice chat — no pause clutter) */}
          {!isDictating &&
            !isLiveVoiceActive &&
            (isProcessing || isSpeaking || isPaused || voiceState === 'permission_required' || speechNotice || isOffline) && (
              <div className="mb-2 flex flex-wrap items-center justify-between gap-3 px-1 text-sm text-pico-muted">
                <span>
                  {isProcessing
                    ? 'Working on your request…'
                    : isPaused
                      ? sentencePosition.total > 1
                        ? `Paused (${sentencePosition.index + 1}/${sentencePosition.total}).`
                        : 'Paused.'
                      : isSpeaking
                        ? sentencePosition.total > 1
                          ? `Speaking aloud (${sentencePosition.index + 1}/${sentencePosition.total}).`
                          : 'Speaking aloud.'
                        : speechNotice
                          ? speechNotice
                          : voiceState === 'permission_required'
                            ? 'Microphone permission is required for voice input.'
                            : 'Offline mode — local tools are still ready.'}
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  {isProcessing && (
                    <button
                      type="button"
                      onClick={onCancelRequest}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-2.5 py-1 text-sm font-medium text-pico-muted hover:bg-pico-subtle hover:text-pico-ink transition-colors whitespace-nowrap"
                    >
                      <X className="h-3.5 w-3.5" />
                      Cancel
                    </button>
                  )}
                  {isSpeaking && !isPaused && (
                    <button
                      type="button"
                      onClick={onPauseSpeaking}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-2.5 py-1 text-sm font-medium text-pico-ink hover:bg-pico-subtle transition-colors whitespace-nowrap"
                    >
                      <Pause className="h-3.5 w-3.5" />
                      Pause
                    </button>
                  )}
                  {isPaused && (
                    <button
                      type="button"
                      onClick={onResumeSpeaking}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-2.5 py-1 text-sm font-medium text-pico-accent hover:bg-pico-accent-soft transition-colors whitespace-nowrap"
                    >
                      <Play className="h-3.5 w-3.5" />
                      Resume
                    </button>
                  )}
                  {(isSpeaking || isPaused) && (
                    <button
                      type="button"
                      onClick={onStopSpeaking}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-2.5 py-1 text-sm font-medium text-pico-accent hover:bg-pico-accent-soft transition-colors whitespace-nowrap"
                    >
                      <Square className="h-3.5 w-3.5 fill-current" />
                      Stop
                    </button>
                  )}
                </div>
              </div>
            )}

          {/* Approved (+) attachment menu popover — preserved unchanged */}
          {attachMenuOpen && (
            <div className="mb-2.5 rounded-2xl border border-pico-border bg-pico-surface p-2 shadow-sm">
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                <button
                  type="button"
                  onClick={() => cameraInputRef.current?.click()}
                  className="flex min-h-[44px] items-center gap-2.5 rounded-xl px-3 text-left text-sm font-medium text-pico-ink hover:bg-pico-subtle"
                >
                  <Camera className="h-4 w-4 text-pico-accent shrink-0" />
                  Take a picture
                </button>
                <button
                  type="button"
                  onClick={() => imageInputRef.current?.click()}
                  className="flex min-h-[44px] items-center gap-2.5 rounded-xl px-3 text-left text-sm font-medium text-pico-ink hover:bg-pico-subtle"
                >
                  <ImageIcon className="h-4 w-4 text-pico-accent shrink-0" />
                  Choose image
                </button>
                <button
                  type="button"
                  onClick={() => videoInputRef.current?.click()}
                  className="flex min-h-[44px] items-center gap-2.5 rounded-xl px-3 text-left text-sm font-medium text-pico-ink hover:bg-pico-subtle"
                >
                  <Film className="h-4 w-4 text-pico-accent shrink-0" />
                  Choose video
                </button>
                <button
                  type="button"
                  onClick={() => audioInputRef.current?.click()}
                  className="flex min-h-[44px] items-center gap-2.5 rounded-xl px-3 text-left text-sm font-medium text-pico-ink hover:bg-pico-subtle"
                >
                  <Music className="h-4 w-4 text-pico-accent shrink-0" />
                  Choose audio
                </button>
                <button
                  type="button"
                  onClick={() => docInputRef.current?.click()}
                  className="flex min-h-[44px] items-center gap-2.5 rounded-xl px-3 text-left text-sm font-medium text-pico-ink hover:bg-pico-subtle"
                >
                  <FileText className="h-4 w-4 text-pico-accent shrink-0" />
                  Choose document
                </button>
                <button
                  type="button"
                  onClick={() => anyFileInputRef.current?.click()}
                  className="flex min-h-[44px] items-center gap-2.5 rounded-xl px-3 text-left text-sm font-medium text-pico-ink hover:bg-pico-subtle"
                >
                  <FolderOpen className="h-4 w-4 text-pico-accent shrink-0" />
                  Browse files
                </button>
              </div>
            </div>
          )}

          {/* ONE Unified Professional Composer Bubble */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (canSend) onSend();
            }}
            className="rounded-[26px] border border-pico-border bg-pico-surface shadow-xs focus-within:border-pico-accent transition-colors"
          >
            {/* Tappable pending attachments inside the top of the unified bubble */}
            {pendingAttachments.length > 0 && (
              <div className="flex flex-wrap gap-2 px-3.5 pt-3 pb-1">
                {pendingAttachments.map((att, attIdx) => (
                  <div
                    key={att.assetId}
                    className="flex items-center gap-1.5 rounded-xl border border-pico-border bg-pico-canvas pl-2 pr-1 py-1 text-xs text-pico-ink"
                  >
                    <button
                      type="button"
                      onClick={() => onPreviewAttachments(pendingAttachments, attIdx)}
                      aria-label={`Preview ${att.name}`}
                      className="flex min-w-0 items-center gap-2 text-left hover:opacity-80"
                    >
                      {att.previewDataUrl && att.category === 'image' ? (
                        <img
                          src={att.previewDataUrl}
                          alt={att.name}
                          className="h-8 w-8 rounded-md object-cover shrink-0"
                        />
                      ) : att.category === 'video' ? (
                        <Film className="h-4 w-4 text-pico-accent shrink-0" />
                      ) : att.category === 'audio' ? (
                        <Music className="h-4 w-4 text-pico-accent shrink-0" />
                      ) : (
                        <FileText className="h-4 w-4 text-pico-accent shrink-0" />
                      )}
                      <div className="max-w-[140px] min-w-0">
                        <p className="truncate font-medium">{att.name}</p>
                        <p className="text-[11px] text-pico-muted truncate">
                          {formatBytes(att.sizeBytes)}
                        </p>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveAttachment(att.assetId)}
                      aria-label={`Remove ${att.name}`}
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-pico-muted hover:bg-pico-subtle hover:text-pico-ink"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {isLiveVoiceActive ? (
              (() => {
                const canonical = normalizeVoiceState(liveVoiceState);
                const isActiveDot =
                  canonical === 'starting' ||
                  canonical === 'listening' ||
                  canonical === 'user_speaking' ||
                  canonical === 'user_paused' ||
                  canonical === 'interrupting_assistant' ||
                  canonical === 'recovering_user_utterance' ||
                  canonical === 'finalising_transcript' ||
                  canonical === 'submitting_user_message' ||
                  canonical === 'processing' ||
                  canonical === 'assistant_speaking';
                const stateLabel =
                  canonical === 'starting'
                    ? 'Starting…'
                    : canonical === 'user_speaking'
                      ? 'Hearing you…'
                      : canonical === 'user_paused'
                        ? 'Listening…'
                        : canonical === 'interrupting_assistant'
                          ? 'Stopping reply…'
                          : canonical === 'recovering_user_utterance'
                            ? 'Continuing your message…'
                            : canonical === 'finalising_transcript'
                              ? 'Finalising…'
                              : canonical === 'submitting_user_message'
                                ? 'Sending…'
                                : canonical === 'listening'
                                  ? 'Listening…'
                                  : canonical === 'processing'
                                    ? 'Thinking…'
                                    : canonical === 'assistant_speaking'
                                      ? 'Speaking'
                                      : canonical === 'muted'
                                        ? 'Muted'
                                        : canonical === 'permission_required'
                                          ? 'Mic permission needed'
                                          : canonical === 'error'
                                            ? 'Voice issue'
                                            : canonical === 'ending'
                                              ? 'Ending…'
                                              : 'Voice chat';
                return (
                  <>
                    {/* Subtle integrated Voice-Chat status header (no red button, no pause button) */}
                    <div className="flex items-center justify-between gap-2 border-b border-pico-border/70 px-3.5 py-2">
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <span
                          aria-hidden="true"
                          className={`h-2 w-2 shrink-0 rounded-full transition-colors duration-300 ${
                            isActiveDot ? 'bg-pico-accent animate-pulse' : 'bg-pico-muted/70'
                          }`}
                        />
                        <span className="shrink-0 text-xs font-semibold text-pico-accent">
                          {stateLabel}
                        </span>
                        {liveErrorMessage ? (
                          <span className="truncate text-xs text-pico-muted">
                            {liveErrorMessage}
                          </span>
                        ) : !provisionalVoiceMessage && liveUserTranscript ? (
                          <span className="truncate text-xs text-pico-muted">
                            {liveUserTranscript}
                          </span>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {canonical === 'permission_required' && (
                          <button
                            type="button"
                            onClick={onStartLiveVoiceChat}
                            className="inline-flex min-h-[30px] items-center rounded-full bg-pico-accent px-2.5 py-1 text-xs font-medium text-white hover:bg-pico-accent-hover transition-colors whitespace-nowrap"
                          >
                            Allow mic
                          </button>
                        )}
                        {onToggleLiveVoiceMute && (
                          <button
                            type="button"
                            onClick={onToggleLiveVoiceMute}
                            aria-label={liveVoiceMuted ? 'Unmute microphone' : 'Mute microphone'}
                            title={liveVoiceMuted ? 'Unmute microphone' : 'Mute microphone'}
                            className={`inline-flex min-h-[30px] min-w-[30px] items-center justify-center rounded-full border px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                              liveVoiceMuted
                                ? 'border-pico-accent bg-pico-accent-soft text-pico-accent'
                                : 'border-pico-border bg-pico-subtle text-pico-ink hover:border-pico-accent/40 hover:bg-pico-accent-soft hover:text-pico-accent'
                            }`}
                          >
                            {liveVoiceMuted ? (
                              <MicOff className="h-3.5 w-3.5" />
                            ) : (
                              <Mic className="h-3.5 w-3.5" />
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={onEndLiveVoiceChat}
                          aria-label="End voice chat"
                          className="inline-flex min-h-[30px] items-center gap-1 rounded-full border border-pico-border bg-pico-subtle px-2.5 py-1 text-xs font-medium text-pico-ink hover:border-pico-accent/40 hover:bg-pico-accent-soft hover:text-pico-accent transition-colors whitespace-nowrap"
                        >
                          <X className="h-3.5 w-3.5" />
                          End voice chat
                        </button>
                      </div>
                    </div>

                    {/* Generously sized expandable text input ABOVE the waveform control row */}
                    <div className="px-3.5 pt-1.5 pb-0.5">
                      <textarea
                        ref={textareaRef}
                        value={input}
                        onChange={(e) => onInputChange(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            if (canSend) onSend();
                          }
                        }}
                        rows={2}
                        placeholder="Type a message while talking…"
                        aria-label="Message PICO during voice chat"
                        className="min-h-[52px] max-h-[144px] w-full resize-none bg-transparent py-1.5 text-[16px] leading-[1.4] text-pico-ink placeholder:text-pico-muted focus:outline-none overflow-y-hidden"
                      />
                    </div>

                    {/* Active voice-chat row: [ + ] [ smooth curved waveform ] [ original ArrowUp Send ] */}
                    <div className="flex items-center gap-2 px-2 pb-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => setAttachMenuOpen((prev) => !prev)}
                        aria-label="Attach photos, videos, audio, or documents"
                        aria-expanded={attachMenuOpen}
                        className={`flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-full transition-colors ${
                          attachMenuOpen
                            ? 'bg-pico-accent-soft text-pico-accent'
                            : 'text-pico-ink hover:bg-pico-subtle'
                        }`}
                      >
                        <Plus className="h-5 w-5" />
                      </button>

                      <CurvedVoiceWaveform
                        state={canonical}
                        audioLevel={liveAudioLevel}
                        onClick={canonical === 'assistant_speaking' ? onInterruptLiveVoice : undefined}
                        className="flex-1 min-w-0"
                      />

                      <button
                        type="submit"
                        disabled={!canSend}
                        aria-label="Send message"
                        title="Send message"
                        className={`flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-full transition-colors ${
                          canSend
                            ? 'bg-pico-accent text-white hover:bg-pico-accent-hover'
                            : 'bg-pico-subtle text-pico-muted cursor-not-allowed'
                        }`}
                      >
                        <ArrowUp className="h-5 w-5" />
                      </button>
                    </div>
                  </>
                );
              })()
            ) : (
              /* Normal chat TWO-ROW cohesive composer:
                 Top row: full-width expandable text input
                 Bottom row: [ + | Record | Voice Chat ]  ...  [ original ArrowUp Send ] */
              <div className="flex flex-col">
                <div className="px-4 pt-3 pb-1">
                  <textarea
                    ref={textareaRef}
                    value={input}
                    onChange={(e) => onInputChange(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        if (canSend) onSend();
                      }
                    }}
                    rows={1}
                    placeholder={isDictating ? 'Listening for dictation…' : 'Ask PICO…'}
                    aria-label="Message PICO"
                    className="min-h-[44px] max-h-[144px] w-full resize-none bg-transparent py-1 text-[16px] leading-[1.45] text-pico-ink placeholder:text-pico-muted focus:outline-none overflow-y-hidden break-words"
                  />
                </div>

                <div className="flex items-center justify-between gap-2 px-2 pb-2 pt-0.5">
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setAttachMenuOpen((prev) => !prev)}
                      aria-label="Attach photos, videos, audio, or documents"
                      aria-expanded={attachMenuOpen}
                      className={`flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-full transition-colors ${
                        attachMenuOpen
                          ? 'bg-pico-accent-soft text-pico-accent'
                          : 'text-pico-ink hover:bg-pico-subtle'
                      }`}
                    >
                      <Plus className="h-5 w-5" />
                    </button>

                    {/* Distinct Recording / Dictation button (dictation only) */}
                    <button
                      type="button"
                      onClick={isDictating ? onStopDictation : onStartDictation}
                      aria-label={isDictating ? 'Stop dictation' : 'Record dictation'}
                      title={isDictating ? 'Stop dictation' : 'Dictate text'}
                      className={`flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-full transition-colors ${
                        isDictating
                          ? 'bg-pico-accent text-white'
                          : 'text-pico-muted hover:bg-pico-subtle hover:text-pico-ink'
                      }`}
                    >
                      {isDictating ? (
                        <Square className="h-4 w-4 fill-current" />
                      ) : (
                        <Mic className="h-5 w-5" />
                      )}
                    </button>

                    {/* Distinct Live Voice-Chat activation button */}
                    <button
                      type="button"
                      onClick={onStartLiveVoiceChat}
                      aria-label="Start live voice chat"
                      title="Live voice chat"
                      className="flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-full text-pico-accent hover:bg-pico-accent-soft transition-colors"
                    >
                      <AudioLines className="h-5 w-5" />
                    </button>
                  </div>

                  {/* Original PICO Send button (ArrowUp in teal circle — never paper-plane) */}
                  <button
                    type="submit"
                    disabled={!canSend}
                    aria-label="Send message"
                    title="Send message"
                    className={`flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-full transition-colors ${
                      canSend
                        ? 'bg-pico-accent text-white hover:bg-pico-accent-hover'
                        : 'bg-pico-subtle text-pico-muted cursor-not-allowed'
                    }`}
                  >
                    <ArrowUp className="h-5 w-5" />
                  </button>
                </div>
              </div>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
