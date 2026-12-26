import { useCallback, useEffect, useRef, useState } from 'react';
import { Menu, Volume2, VolumeX } from 'lucide-react';
import { NavigationDrawer } from './components/NavigationDrawer';
import { ConversationView } from './components/ConversationView';
import { HistoryView } from './components/HistoryView';
import { FilesMediaView } from './components/FilesMediaView';
import { SettingsView } from './components/SettingsView';
import { HelpView } from './components/HelpView';
import { DeveloperSettingsView } from './components/DeveloperSettingsView';
import { AttachmentPreviewModal } from './components/AttachmentPreviewModal';
import { PicoMark } from './components/PicoMark';
import { runOfflineIntelligence } from './pico/offlineEngine';
import {
  deleteLearningByCategories,
  recordObservation,
  setLearningApproval,
} from './pico/learningEngine';
import { redactSensitiveText } from './pico/security';
import { buildRedactedBackup, type PicoBackupBundle } from './pico/backup';
import {
  advanceQueue,
  createIdleQueue,
  pauseQueue,
  resumeQueue,
  startQueue,
  stopQueue,
  type SentenceQueueState,
  type VoiceUiState,
} from './pico/voicePlayback';
import {
  analyzeAudioFrame,
  computeTranscriptEndpointWaitMs,
  createVoiceSession,
  createVoiceTurnRecord,
  isLikelyAssistantEcho,
  LiveVoiceTurnCoordinator,
  mergeTranscriptFragments,
  transitionVoiceState,
  VoiceEndpointDetector,
  type LiveVoiceState,
  type ProvisionalVoiceMessage,
  type VoiceSessionInstruction,
  type VoiceTurnRecord,
  type VoiceTurnTiming,
} from './pico/voiceSession';
import {
  createThumbnailDataUrl,
  deleteAttachmentBlobIfUnreferenced,
  encodeBlobForImageAnalysis,
  getAttachmentBlob,
  saveAttachmentBlob,
} from './pico/attachmentStore';
import {
  classifyAttachment,
  describeBinaryDocumentGap,
  isPlainTextFile,
  MAX_TEXT_EXTRACT_CHARS,
  summarizeCsvContent,
} from './pico/documentParser';
import {
  createNewConversation,
  loadAudit,
  loadConversations,
  loadLearning,
  loadMedia,
  loadNotes,
  loadPreferences,
  loadReminders,
  nextMediaAssetId,
  saveAudit,
  saveConversations,
  saveLearning,
  saveMedia,
  saveNotes,
  savePreferences,
  saveReminders,
} from './pico/storage';
import type {
  ActiveView,
  AuditEntry,
  ChatAttachment,
  ChatMessage,
  Conversation,
  LearningConcept,
  MediaAsset,
  NoteRecord,
  ReminderRecord,
  RiskLevel,
  UserPreferences,
} from './pico/types';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal?: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex?: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error?: string;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous?: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort?: () => void;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onspeechend?: (() => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
}

function getSpeechRecognitionCtor(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export default function App() {
  const [conversations, setConversations] = useState<Conversation[]>(() => {
    const saved = loadConversations();
    return saved.length > 0 ? saved : [createNewConversation()];
  });
  const [activeConvId, setActiveConvId] = useState<string>(() => conversations[0].id);
  const [notes, setNotes] = useState<NoteRecord[]>(() => loadNotes());
  const [reminders, setReminders] = useState<ReminderRecord[]>(() => loadReminders());
  const [media, setMedia] = useState<MediaAsset[]>(() => loadMedia());
  const [concepts, setConcepts] = useState<LearningConcept[]>(() => loadLearning());
  const [auditLog, setAuditLog] = useState<AuditEntry[]>(() => loadAudit());
  const [prefs, setPrefs] = useState<UserPreferences>(() => loadPreferences());

  const [activeView, setActiveView] = useState<ActiveView>('chat');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [input, setInput] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [isOffline, setIsOffline] = useState<boolean>(() => !navigator.onLine);

  // Separate Dictation / Recording state
  const [isDictating, setIsDictating] = useState(false);
  const [dictationInterimText, setDictationInterimText] = useState('');

  // Shared speech playback state
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [voiceState, setVoiceState] = useState<VoiceUiState>('ready');
  const [sentencePosition, setSentencePosition] = useState<{ index: number; total: number }>({
    index: 0,
    total: 0,
  });
  const [speechNotice, setSpeechNotice] = useState<string | null>(null);
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);

  // Attachment Preview modal state
  const [previewState, setPreviewState] = useState<{
    attachments: ChatAttachment[];
    index: number;
  } | null>(null);

  // Dedicated Live Voice-Chat Session state
  const [liveVoiceOpen, setLiveVoiceOpen] = useState(false);
  const [liveVoiceState, setLiveVoiceState] = useState<LiveVoiceState>('idle');
  const [liveVoiceMuted, setLiveVoiceMuted] = useState(false);
  const [liveAudioLevel, setLiveAudioLevel] = useState(0);
  const [liveEngineStatus, setLiveEngineStatus] = useState('Initializing…');
  const [liveUserTranscript, setLiveUserTranscript] = useState('');
  const [liveAssistantCaption, setLiveAssistantCaption] = useState('');
  const [liveErrorMessage, setLiveErrorMessage] = useState<string | null>(null);
  const [provisionalVoiceMessage, setProvisionalVoiceMessage] =
    useState<ProvisionalVoiceMessage | null>(null);

  // Refs for clean async & teardown lifecycles
  const dictationRecRef = useRef<SpeechRecognitionLike | null>(null);
  const dictationCancelledRef = useRef(false);
  const dictationCommittedRef = useRef('');
  const dictationLatestRef = useRef('');

  const liveRecRef = useRef<SpeechRecognitionLike | null>(null);
  const liveStreamRef = useRef<MediaStream | null>(null);
  const liveAudioCtxRef = useRef<AudioContext | null>(null);
  const liveAnalyserRef = useRef<AnalyserNode | null>(null);
  const liveVadRafRef = useRef<number | null>(null);
  const liveSessionRef = useRef<VoiceSessionInstruction | null>(null);
  const liveVadRef = useRef<VoiceEndpointDetector>(new VoiceEndpointDetector());
  const liveActiveRef = useRef(false);
  const liveMutedRef = useRef(false);
  const liveProcessingRef = useRef(false);
  const liveSpeakingRef = useRef(false);
  const liveTranscriptRef = useRef('');
  const liveHasPendingInterimRef = useRef(false);
  const liveHasFinalResultRef = useRef(false);
  const liveSubmittingRef = useRef(false);
  const liveTurnBufferRef = useRef('');
  const liveStateRef = useRef<LiveVoiceState>('idle');
  const liveGenerationRef = useRef(0);
  const liveCurrentTurnRef = useRef<VoiceTurnRecord | null>(null);
  const liveLastAssistantSpokenRef = useRef('');
  const liveLastSubmittedTextRef = useRef('');
  const liveRecoveryTimerRef = useRef<number | null>(null);
  const liveTranscriptEndpointTimerRef = useRef<number | null>(null);
  const liveRestartTimerRef = useRef<number | null>(null);
  const liveProvisionalIdRef = useRef<string | null>(null);
  const liveCoordinatorRef = useRef<LiveVoiceTurnCoordinator | null>(null);
  const liveLatencyRef = useRef<VoiceTurnTiming | null>(null);
  const speechWatchdogRef = useRef<number | null>(null);
  const onSpeechFinishedCallbackRef = useRef<(() => void) | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const speechQueueRef = useRef<SentenceQueueState>(createIdleQueue(0));
  const speechSessionRef = useRef(0);
  const conversationsRef = useRef<Conversation[]>(conversations);
  conversationsRef.current = conversations;
  const activeConvIdRef = useRef<string>(activeConvId);
  activeConvIdRef.current = activeConvId;

  // Debounce conversation persistence so SSE streaming chunks never block the UI thread
  useEffect(() => {
    const id = window.setTimeout(() => saveConversations(conversations), 400);
    return () => window.clearTimeout(id);
  }, [conversations]);

  useEffect(() => {
    const flush = () => saveConversations(conversationsRef.current);
    window.addEventListener('beforeunload', flush);
    return () => window.removeEventListener('beforeunload', flush);
  }, []);

  useEffect(() => saveNotes(notes), [notes]);
  useEffect(() => saveReminders(reminders), [reminders]);
  useEffect(() => saveMedia(media), [media]);
  useEffect(() => saveLearning(concepts), [concepts]);
  useEffect(() => saveAudit(auditLog), [auditLog]);
  useEffect(() => savePreferences(prefs), [prefs]);

  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const activeConversation =
    conversations.find((c) => c.id === activeConvId) ?? conversations[0];

  function addAudit(category: string, riskLevel: RiskLevel, summary: string, outcome: string) {
    const { sanitized } = redactSensitiveText(summary);
    setAuditLog((prev) => [
      {
        id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        timestamp: Date.now(),
        category,
        riskLevel,
        summary: sanitized.slice(0, 180),
        outcome,
      },
      ...prev.slice(0, 199),
    ]);
  }

  function speakQueueCurrentSentence(sessionId: number) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setSpeechNotice('Voice playback is not supported in this browser.');
      setVoiceState('error');
      liveSpeakingRef.current = false;
      onSpeechFinishedCallbackRef.current?.();
      return;
    }
    const q = speechQueueRef.current;
    if (q.sessionId !== sessionId || q.status !== 'speaking') return;
    const sentence = q.sentences[q.currentIndex];
    if (!sentence) {
      speechQueueRef.current = createIdleQueue(sessionId);
      setIsSpeaking(false);
      setIsPaused(false);
      liveSpeakingRef.current = false;
      setSentencePosition({ index: 0, total: 0 });
      setVoiceState('ready');
      const cb = onSpeechFinishedCallbackRef.current;
      onSpeechFinishedCallbackRef.current = null;
      cb?.();
      return;
    }

    setSentencePosition({ index: q.currentIndex, total: q.sentences.length });
    const utterance = new SpeechSynthesisUtterance(sentence);
    utterance.rate = prefs.speechRate;
    utterance.onstart = () => {
      if (
        speechQueueRef.current.sessionId !== sessionId ||
        speechQueueRef.current.status === 'paused'
      ) {
        return;
      }
      setIsSpeaking(true);
      setIsPaused(false);
      liveSpeakingRef.current = true;
      setVoiceState('speaking');
    };
    const clearSpeechWatchdog = () => {
      if (speechWatchdogRef.current !== null) {
        window.clearTimeout(speechWatchdogRef.current);
        speechWatchdogRef.current = null;
      }
    };
    clearSpeechWatchdog();
    // Watchdog prevents silent browser speechSynthesis hangs from deadlocking live voice
    const watchdogMs = Math.max(8000, sentence.length * 140);
    const finishSentence = (hadError: boolean) => {
      clearSpeechWatchdog();
      const current = speechQueueRef.current;
      if (current.sessionId !== sessionId || current.status !== 'speaking') return;
      if (hadError) {
        setIsSpeaking(false);
        setIsPaused(false);
        liveSpeakingRef.current = false;
        setVoiceState('error');
        const cb = onSpeechFinishedCallbackRef.current;
        onSpeechFinishedCallbackRef.current = null;
        cb?.();
        return;
      }
      const next = advanceQueue(current, sessionId);
      speechQueueRef.current = next;
      if (next.status === 'speaking') {
        speakQueueCurrentSentence(sessionId);
      } else {
        setIsSpeaking(false);
        setIsPaused(false);
        liveSpeakingRef.current = false;
        setSentencePosition({ index: 0, total: 0 });
        setVoiceState('ready');
        const cb = onSpeechFinishedCallbackRef.current;
        onSpeechFinishedCallbackRef.current = null;
        cb?.();
      }
    };

    utterance.onend = () => finishSentence(false);
    utterance.onerror = () => finishSentence(true);
    speechWatchdogRef.current = window.setTimeout(() => {
      if (speechQueueRef.current.sessionId !== sessionId || speechQueueRef.current.status !== 'speaking') {
        return;
      }
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
      finishSentence(false);
    }, watchdogMs);
    window.speechSynthesis.speak(utterance);
  }

  function speakText(text: string, queue = false, onFinished?: () => void) {
    if (onFinished) {
      onSpeechFinishedCallbackRef.current = onFinished;
    }
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setSpeechNotice('Voice playback is not supported in this browser.');
      setVoiceState('error');
      onFinished?.();
      return;
    }
    if (queue && speechQueueRef.current.status === 'speaking') {
      const trimmed = text.trim();
      if (!trimmed) return;
      const current = speechQueueRef.current;
      const updated: SentenceQueueState = {
        ...current,
        sentences: [...current.sentences, trimmed],
      };
      speechQueueRef.current = updated;
      setSentencePosition({ index: updated.currentIndex, total: updated.sentences.length });
      return;
    }
    const nextSession = ++speechSessionRef.current;
    speechQueueRef.current = startQueue(nextSession, text);
    if (speechQueueRef.current.status !== 'speaking') {
      onFinished?.();
      return;
    }
    window.speechSynthesis.cancel();
    setIsSpeaking(true);
    setIsPaused(false);
    liveSpeakingRef.current = true;
    setVoiceState('speaking');
    speakQueueCurrentSentence(nextSession);
  }

  function stopSpeaking() {
    if (speechWatchdogRef.current !== null) {
      window.clearTimeout(speechWatchdogRef.current);
      speechWatchdogRef.current = null;
    }
    const nextSession = ++speechSessionRef.current;
    speechQueueRef.current = stopQueue(nextSession);
    onSpeechFinishedCallbackRef.current = null;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
    setIsPaused(false);
    liveSpeakingRef.current = false;
    setSentencePosition({ index: 0, total: 0 });
    setVoiceState((prev) => (prev === 'listening' ? 'listening' : 'ready'));
  }

  function cancelActiveRequest() {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsProcessing(false);
    liveProcessingRef.current = false;
    stopSpeaking();
  }

  function pauseSpeaking() {
    if (speechWatchdogRef.current !== null) {
      window.clearTimeout(speechWatchdogRef.current);
      speechWatchdogRef.current = null;
    }
    const current = speechQueueRef.current;
    if (current.status !== 'speaking') return;
    speechQueueRef.current = pauseQueue(current);
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
    liveSpeakingRef.current = false;
    setIsPaused(true);
    setVoiceState('paused');
    setSentencePosition({ index: current.currentIndex, total: current.sentences.length });
  }

  function resumeSpeaking() {
    const current = speechQueueRef.current;
    if (current.status !== 'paused') return;
    const resumed = resumeQueue(current);
    speechQueueRef.current = resumed;
    if (resumed.status === 'speaking') {
      setIsSpeaking(true);
      liveSpeakingRef.current = true;
      setIsPaused(false);
      setVoiceState('speaking');
      speakQueueCurrentSentence(resumed.sessionId);
    } else {
      setIsSpeaking(false);
      liveSpeakingRef.current = false;
      setIsPaused(false);
      setSentencePosition({ index: 0, total: 0 });
      setVoiceState('ready');
    }
  }

  // ---- PART 3: Dedicated Recording / Dictation (separate from Live Voice Chat) ----
  const finalizeDictationIntoComposer = useCallback((textToInsert: string) => {
    const cleaned = textToInsert.trim();
    if (!cleaned) return;
    // Always preserve existing typed text when inserting dictation
    setInput((prev) => (prev.trim() ? `${prev.trim()} ${cleaned}` : cleaned));
    setSpeechNotice('Dictation added. Review or edit below, then tap Send.');
  }, []);

  const stopDictation = useCallback(() => {
    dictationCancelledRef.current = false;
    const rec = dictationRecRef.current;
    dictationRecRef.current = null;
    try {
      rec?.stop();
    } catch {
      // already stopped
    }
    const pendingText = (dictationCommittedRef.current + ' ' + dictationLatestRef.current).trim();
    dictationCommittedRef.current = '';
    dictationLatestRef.current = '';
    setDictationInterimText('');
    setIsDictating(false);
    setVoiceState('ready');
    if (pendingText) {
      finalizeDictationIntoComposer(pendingText);
    }
  }, [finalizeDictationIntoComposer]);

  const cancelDictation = useCallback(() => {
    dictationCancelledRef.current = true;
    const rec = dictationRecRef.current;
    dictationRecRef.current = null;
    try {
      rec?.abort ? rec.abort() : rec?.stop();
    } catch {
      // ignore
    }
    dictationCommittedRef.current = '';
    dictationLatestRef.current = '';
    setDictationInterimText('');
    setIsDictating(false);
    setVoiceState('ready');
    setSpeechNotice('Dictation cancelled.');
  }, []);

  const startDictation = useCallback(() => {
    if (liveActiveRef.current) return; // Never mix dictation with live voice chat
    setSpeechNotice(null);
    if (isSpeaking || isPaused) stopSpeaking();

    const SpeechRec = getSpeechRecognitionCtor();
    if (!SpeechRec) {
      setSpeechNotice(
        'Browser speech recognition is unavailable here. For on-device offline STT, use the native Android app (API 31+).'
      );
      setVoiceState('error');
      return;
    }

    dictationCancelledRef.current = false;
    dictationCommittedRef.current = '';
    dictationLatestRef.current = '';
    setDictationInterimText('');

    try {
      const rec = new SpeechRec();
      rec.lang = navigator.language || 'en-US';
      rec.interimResults = true; // Real-time incremental transcription
      rec.continuous = true;
      rec.maxAlternatives = 1;

      rec.onresult = (ev) => {
        if (dictationCancelledRef.current) return;
        let interim = '';
        let newlyFinal = '';
        const start = ev.resultIndex ?? 0;
        for (let i = start; i < ev.results.length; i += 1) {
          const result = ev.results[i];
          const text = result?.[0]?.transcript ?? '';
          if (result?.isFinal) {
            newlyFinal += `${text} `;
          } else {
            interim += text;
          }
        }
        if (newlyFinal.trim()) {
          dictationCommittedRef.current = `${dictationCommittedRef.current} ${newlyFinal.trim()}`.trim();
        }
        dictationLatestRef.current = interim.trim();
        setDictationInterimText(
          `${dictationCommittedRef.current} ${dictationLatestRef.current}`.trim()
        );
      };

      rec.onerror = (ev) => {
        const errCode = ev?.error ?? '';
        dictationRecRef.current = null;
        setIsDictating(false);
        setDictationInterimText('');
        if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
          setSpeechNotice('Microphone permission was denied. Allow access in browser settings or keep typing.');
          setVoiceState('permission_required');
        } else if (errCode !== 'aborted') {
          setSpeechNotice('Could not complete dictation. Check microphone access and try again.');
          setVoiceState('error');
        } else {
          setVoiceState('ready');
        }
      };

      rec.onend = () => {
        if (dictationRecRef.current !== rec) return;
        dictationRecRef.current = null;
        setIsDictating(false);
        const text = `${dictationCommittedRef.current} ${dictationLatestRef.current}`.trim();
        dictationCommittedRef.current = '';
        dictationLatestRef.current = '';
        setDictationInterimText('');
        if (!dictationCancelledRef.current && text) {
          finalizeDictationIntoComposer(text);
        }
        setVoiceState('ready');
      };

      dictationRecRef.current = rec;
      setIsDictating(true);
      setVoiceState('listening');
      rec.start();
    } catch {
      dictationRecRef.current = null;
      setIsDictating(false);
      setSpeechNotice('Microphone could not be started in this browser.');
      setVoiceState('error');
    }
  }, [finalizeDictationIntoComposer, isPaused, isSpeaking]);

  // Safety: never leave dictation microphone active on unmount (live voice lifecycle handled below)
  useEffect(() => {
    return () => {
      if (dictationRecRef.current) cancelDictation();
      if (liveActiveRef.current) void endLiveVoiceChat();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function updateConversation(convId: string, updater: (c: Conversation) => Conversation) {
    setConversations((prev) => prev.map((c) => (c.id === convId ? updater(c) : c)));
  }

  function handleNewConversation() {
    const next = createNewConversation();
    setConversations((prev) => [next, ...prev]);
    setActiveConvId(next.id);
    setActiveView('chat');
  }

  // ---- PART 7: Persistent IndexedDB Attachments (images/video/audio/PDF/documents) ----
  async function handleAttachFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const added: ChatAttachment[] = [];
    for (const file of files.slice(0, 6)) {
      const assetId = nextMediaAssetId();
      const category = classifyAttachment(file);
      const mimeType = file.type || 'application/octet-stream';

      // Persist actual binary blob in IndexedDB so opening/preview works across reloads & navigation
      await saveAttachmentBlob({
        assetId,
        name: file.name,
        mimeType,
        blob: file,
      });

      let previewDataUrl: string | undefined;
      let extractedText: string | undefined;
      let summaryNote = '';

      if (category === 'image') {
        previewDataUrl = await createThumbnailDataUrl(file, 320);
        summaryNote = 'Image ready for preview and analysis';
      } else if (isPlainTextFile(file)) {
        const text = await file.text().catch(() => '');
        extractedText = text.slice(0, MAX_TEXT_EXTRACT_CHARS);
        summaryNote = /\.csv$/i.test(file.name)
          ? summarizeCsvContent(text)
          : `Parsed ${Math.max(1, text.split('\n').length)} line(s) locally`;
      } else if (category === 'document') {
        summaryNote = describeBinaryDocumentGap(file.name);
      } else if (category === 'video') {
        summaryNote = 'Video stored locally. Tap to play, pause, or seek.';
      } else if (category === 'audio') {
        summaryNote = 'Audio stored locally. Tap to play, pause, or seek.';
      } else if (category === 'archive') {
        summaryNote = 'Archive attached safely without auto-extracting.';
      } else {
        summaryNote = 'File attached locally.';
      }

      const attachment: ChatAttachment = {
        assetId,
        name: file.name,
        category,
        mimeType,
        sizeBytes: file.size,
        previewDataUrl,
        extractedText,
        summaryNote,
      };
      added.push(attachment);

      setMedia((prev) => [
        {
          assetId,
          name: file.name,
          mediaType:
            category === 'image'
              ? 'image'
              : category === 'video'
                ? 'video'
                : category === 'document'
                  ? 'text'
                  : 'other',
          mimeType,
          sizeBytes: file.size,
          description: summaryNote || file.name,
          tags: [category],
          textContent: extractedText,
          previewDataUrl: category === 'image' ? previewDataUrl : undefined,
          conversationId: activeConvIdRef.current,
          createdAt: Date.now(),
        },
        ...prev,
      ]);
    }

    setPendingAttachments((prev) => [...prev, ...added].slice(0, 6));
  }

  function handleRemoveAttachment(assetId: string) {
    setPendingAttachments((prev) => prev.filter((a) => a.assetId !== assetId));
  }

  const handlePreviewAttachments = useCallback((attachments: ChatAttachment[], index: number) => {
    setPreviewState({ attachments, index });
  }, []);

  async function handleSend(
    overrideText?: string,
    options?: {
      messageId?: string;
      inputSource?: 'typed' | 'live_voice' | 'dictation';
      voiceMode?: boolean;
      voiceSessionId?: string;
      generationId?: number;
      onAssistantDelta?: (text: string) => void;
      onVoiceDone?: (generationId?: number) => void;
    }
  ) {
    const isVoiceTurn = options?.voiceMode === true;
    const turnGenId = options?.generationId ?? liveGenerationRef.current;
    const isStaleTurn = () =>
      isVoiceTurn && (!liveActiveRef.current || liveGenerationRef.current !== turnGenId);
    const attachmentsToSend = overrideText ? [] : pendingAttachments;
    const raw = (overrideText ?? input).trim();
    if ((!raw && attachmentsToSend.length === 0) || (isProcessing && !isVoiceTurn)) {
      if (!isStaleTurn()) options?.onVoiceDone?.(turnGenId);
      return;
    }

    const effectiveRaw =
      raw || `Please inspect the attached ${attachmentsToSend.map((a) => a.category).join(', ')}.`;
    if (!overrideText) {
      setInput('');
      setPendingAttachments([]);
    }
    setSpeechNotice(null);
    if (!isVoiceTurn) setActiveView('chat');

    const { sanitized, redactedCount } = redactSensitiveText(effectiveRaw);
    if (redactedCount > 0) {
      addAudit('privacy', 'high', `Redacted ${redactedCount} sensitive item(s) from message`, 'redacted');
    }

    const committedId =
      options?.messageId ?? `msg_u_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    const userMsg: ChatMessage = {
      id: committedId,
      role: 'user',
      content: sanitized,
      source: 'local',
      inputSource: options?.inputSource ?? (isVoiceTurn ? 'live_voice' : 'typed'),
      voiceSessionId: options?.voiceSessionId,
      createdAt: Date.now(),
      attachments: attachmentsToSend.length > 0 ? attachmentsToSend : undefined,
    };

    const convId = activeConvIdRef.current;
    const currentConv =
      conversationsRef.current.find((c) => c.id === convId) ?? conversationsRef.current[0];

    // Commit canonical user message ONCE (deduplicated by ID) and clear provisional bubble together
    updateConversation(convId, (c) => ({
      ...c,
      title: c.title === 'New conversation' ? sanitized.slice(0, 44) : c.title,
      updatedAt: Date.now(),
      messages: c.messages.some((m) => m.id === committedId)
        ? c.messages
        : [...c.messages, userMsg],
    }));
    if (isVoiceTurn) {
      liveProvisionalIdRef.current = null;
      setProvisionalVoiceMessage(null);
      if (liveLatencyRef.current) {
        liveLatencyRef.current.utteranceSubmitMs = performance.now();
      }
    }

    setIsProcessing(true);
    liveProcessingRef.current = true;
    if (isVoiceTurn && !isStaleTurn()) {
      liveStateRef.current = transitionVoiceState(liveStateRef.current, 'processing');
      setLiveVoiceState(liveStateRef.current);
      setLiveAssistantCaption('');
    }

    let timedOut = false;
    let streamMsgId: string | null = null;
    try {
      // 1. Local-first offline intelligence engine (including honest zero-cost image-gen check)
      const localResult =
        attachmentsToSend.length === 0
          ? runOfflineIntelligence(effectiveRaw, {
              notes,
              reminders,
              media,
              concepts,
              prefs,
            })
          : { handled: false as const };

      if (localResult.handled && localResult.reply) {
        if (localResult.prefsPatch) {
          setPrefs((prev) => ({
            ...prev,
            ...localResult.prefsPatch,
            messageAwareness: localResult.prefsPatch?.messageAwareness
              ? { ...(prev.messageAwareness ?? {}), ...localResult.prefsPatch.messageAwareness }
              : prev.messageAwareness,
          }));
        }
        if (localResult.readAloudAction === 'stop') {
          stopSpeaking();
        }
        if (localResult.newNote) {
          setNotes((prev) => [
            { id: `note_${Date.now()}`, text: localResult.newNote!, createdAt: Date.now() },
            ...prev,
          ]);
        }
        if (localResult.newReminder) {
          setReminders((prev) => [
            {
              id: `rem_${Date.now()}`,
              text: localResult.newReminder!.text,
              whenLabel: localResult.newReminder!.whenLabel,
              done: false,
              createdAt: Date.now(),
            },
            ...prev,
          ]);
        }

        const assistantMsg: ChatMessage = {
          id: `msg_a_${Date.now()}`,
          role: 'assistant',
          content: localResult.reply,
          source: localResult.source ?? 'local',
          createdAt: Date.now(),
          pendingAction: localResult.pendingAction,
          actionState: localResult.pendingAction ? 'pending' : undefined,
          telHref: localResult.telHref,
        };

        updateConversation(convId, (c) => ({
          ...c,
          updatedAt: Date.now(),
          messages: [...c.messages, assistantMsg],
        }));

        if (localResult.intentId === 'critical_blocked') {
          addAudit('security', 'critical', 'Blocked banking/credential automation request', 'blocked');
        } else if (localResult.pendingAction) {
          addAudit(
            'action',
            localResult.pendingAction.riskLevel,
            localResult.pendingAction.userFacingSummary,
            'awaiting_confirmation'
          );
        } else if (localResult.intentId && prefs.saveLearning) {
          setConcepts((prev) => recordObservation(prev, raw, localResult.intentId!, 'low'));
          addAudit('local', 'low', `Handled locally (${localResult.intentId})`, 'success');
        }

        if (localResult.readAloudAction === 'repeat') {
          const lastAssistant = [...(currentConv?.messages ?? [])]
            .reverse()
            .find((m) => m.role === 'assistant');
          if (isVoiceTurn && !isStaleTurn()) {
            if (lastAssistant) {
              liveLastAssistantSpokenRef.current = lastAssistant.content;
              setLiveAssistantCaption(lastAssistant.content);
              liveStateRef.current = transitionVoiceState(liveStateRef.current, 'assistant_speaking');
              setLiveVoiceState(liveStateRef.current);
              speakText(lastAssistant.content, false, () => {
                if (!isStaleTurn()) options?.onVoiceDone?.(turnGenId);
              });
            } else {
              options?.onVoiceDone?.(turnGenId);
            }
          } else if (lastAssistant) {
            speakText(lastAssistant.content);
          }
        } else if (localResult.readAloudAction === 'stop') {
          if (isVoiceTurn && !isStaleTurn()) {
            options?.onVoiceDone?.(turnGenId);
          }
        } else {
          if (isVoiceTurn && !isStaleTurn()) {
            liveLastAssistantSpokenRef.current = localResult.reply;
            setLiveAssistantCaption(localResult.reply);
            liveStateRef.current = transitionVoiceState(liveStateRef.current, 'assistant_speaking');
            setLiveVoiceState(liveStateRef.current);
            speakText(localResult.reply, false, () => {
              if (!isStaleTurn()) options?.onVoiceDone?.(turnGenId);
            });
          } else if (prefs.voiceEnabled && !isVoiceTurn) {
            speakText(localResult.reply);
          }
        }
        if (localResult.openView && !isVoiceTurn) setActiveView(localResult.openView);
        return;
      }

      // 2. Offline check before attempting external AI
      if (isOffline) {
        const offlineMsg =
          'You are offline right now. I can still calculate, convert units, tell the time, save notes, add reminders, and read your saved text aloud.';
        updateConversation(convId, (c) => ({
          ...c,
          updatedAt: Date.now(),
          messages: [
            ...c.messages,
            {
              id: `msg_off_${Date.now()}`,
              role: 'assistant',
              content: offlineMsg,
              source: 'local',
              createdAt: Date.now(),
            },
          ],
        }));
        if (isVoiceTurn && !isStaleTurn()) {
          liveLastAssistantSpokenRef.current = offlineMsg;
          setLiveAssistantCaption(offlineMsg);
          liveStateRef.current = transitionVoiceState(liveStateRef.current, 'assistant_speaking');
          setLiveVoiceState(liveStateRef.current);
          speakText(offlineMsg, false, () => {
            if (!isStaleTurn()) options?.onVoiceDone?.(turnGenId);
          });
        } else if (prefs.voiceEnabled && !isVoiceTurn) {
          speakText(offlineMsg);
        }
        return;
      }

      // 3. Server-side Gemini free-tier SSE streaming call (preserves working image analysis + voice session instruction)
      const activeStreamId = `msg_g_${Date.now()}`;
      streamMsgId = activeStreamId;
      updateConversation(convId, (c) => ({
        ...c,
        updatedAt: Date.now(),
        messages: [
          ...c.messages,
          { id: activeStreamId, role: 'assistant', content: '', source: 'gemini', createdAt: Date.now() },
        ],
      }));

      const recentTurns = currentConv.messages.slice(-8).map((m) => ({
        role: m.role,
        content: m.content,
      }));

      // Compress full images straight from IndexedDB (never limited by stripped localStorage thumbnails)
      const imageAtts = attachmentsToSend.filter((a) => a.category === 'image').slice(0, 3);
      const inlineImages: Array<{ mimeType: string; base64Data: string }> = [];
      for (const imgAtt of imageAtts) {
        const stored = await getAttachmentBlob(imgAtt.assetId);
        if (stored?.blob) {
          const encoded = await encodeBlobForImageAnalysis(stored.blob, imgAtt.mimeType, 1024);
          if (encoded) inlineImages.push(encoded);
        } else if (imgAtt.previewDataUrl) {
          inlineImages.push({ mimeType: imgAtt.mimeType, base64Data: imgAtt.previewDataUrl });
        }
      }

      const docContext = attachmentsToSend
        .filter((a) => a.extractedText && a.extractedText.trim().length > 0)
        .map((a) => `[${a.name}]\n${a.extractedText}`)
        .join('\n\n')
        .slice(0, 12_000);

      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;
      timedOut = false;
      const clientTimeout = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, 26_000);

      let res: Response;
      try {
        res = await fetch('/api/pico/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            message: sanitized,
            summary: currentConv.summary,
            recentTurns,
            images: inlineImages.length > 0 ? inlineImages : undefined,
            documentContext: docContext || undefined,
            voiceMode: isVoiceTurn || undefined,
            voiceSessionId: options?.voiceSessionId || undefined,
            stream: true,
          }),
        });
      } finally {
        window.clearTimeout(clientTimeout);
      }

      if (!res.ok || !res.body) {
        let errorMsg = 'Unable to reach the online assistant right now.';
        try {
          const errJson = await res.json();
          if (errJson?.error) errorMsg = errJson.error;
        } catch {
          // keep default message
        }
        updateConversation(convId, (c) => ({
          ...c,
          messages: c.messages.map((m) => (m.id === streamMsgId ? { ...m, content: errorMsg } : m)),
        }));
        addAudit('online_ai', 'low', 'Online assistant request failed', `http_${res.status}`);
        if (isVoiceTurn && !isStaleTurn()) {
          setLiveAssistantCaption(errorMsg);
          setLiveErrorMessage(errorMsg);
          liveStateRef.current = transitionVoiceState(liveStateRef.current, 'error');
          setLiveVoiceState(liveStateRef.current);
          options?.onVoiceDone?.(turnGenId);
        }
        return;
      }

      if (prefs.voiceEnabled || isVoiceTurn) stopSpeaking();
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let accumulated = '';
      let spokenOffset = 0;
      let streamError: string | null = null;
      let rafId: number | null = null;
      let startedVoicePlayback = false;
      let streamFinished = false;
      let speechFinished = false;

      const maybeFinishVoiceTurn = () => {
        if (!isVoiceTurn || isStaleTurn()) return;
        if (!streamFinished) return;
        if (!startedVoicePlayback || speechFinished) {
          options?.onVoiceDone?.(turnGenId);
        }
      };

      const commitStreamText = () => {
        rafId = null;
        if (isStaleTurn()) return;
        updateConversation(convId, (c) => ({
          ...c,
          messages: c.messages.map((m) =>
            m.id === streamMsgId ? { ...m, content: accumulated } : m
          ),
        }));
        if (isVoiceTurn) {
          liveLastAssistantSpokenRef.current = accumulated;
          setLiveAssistantCaption(accumulated);
          options?.onAssistantDelta?.(accumulated);
        }
      };

      const scheduleStreamCommit = () => {
        if (rafId === null) {
          rafId = window.requestAnimationFrame(commitStreamText);
        }
      };

      const flushCompleteSentences = (flushAll = false) => {
        if (isStaleTurn()) return;
        if (!prefs.voiceEnabled && !isVoiceTurn) return;
        const remainder = accumulated.slice(spokenOffset);
        if (!remainder.trim()) return;
        const onComplete = () => {
          speechFinished = true;
          maybeFinishVoiceTurn();
        };
        if (flushAll) {
          if (isVoiceTurn) {
            if (!startedVoicePlayback || speechQueueRef.current.status !== 'speaking') {
              startedVoicePlayback = true;
              speechFinished = false;
              liveStateRef.current = transitionVoiceState(liveStateRef.current, 'assistant_speaking');
              setLiveVoiceState(liveStateRef.current);
              speakText(remainder.trim(), false, onComplete);
            } else {
              speakText(remainder.trim(), true, onComplete);
            }
          } else {
            speakText(remainder.trim(), true);
          }
          spokenOffset = accumulated.length;
          return;
        }
        const sentenceEnd = remainder.match(/^([\s\S]*?[.!?])(?:\s+|$)/);
        if (sentenceEnd && sentenceEnd[1].trim().length >= 8) {
          const phrase = sentenceEnd[1].trim();
          if (isVoiceTurn) {
            if (!startedVoicePlayback || speechQueueRef.current.status !== 'speaking') {
              startedVoicePlayback = true;
              speechFinished = false;
              liveStateRef.current = transitionVoiceState(liveStateRef.current, 'assistant_speaking');
              setLiveVoiceState(liveStateRef.current);
              speakText(phrase, false, onComplete);
            } else {
              speakText(phrase, true);
            }
          } else {
            speakText(phrase, true);
          }
          spokenOffset += sentenceEnd[0].length;
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done || isStaleTurn()) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop() ?? '';

        for (const chunk of parts) {
          if (isStaleTurn()) break;
          const eventMatch = chunk.match(/^event:\s*(.+)$/m);
          const dataMatch = chunk.match(/^data:\s*(.+)$/m);
          if (!eventMatch || !dataMatch) continue;
          const evType = eventMatch[1].trim();
          const payload = JSON.parse(dataMatch[1]);
          if (evType === 'delta' && typeof payload.text === 'string') {
            if (
              isVoiceTurn &&
              liveLatencyRef.current &&
              liveLatencyRef.current.firstResponseTextMs === undefined
            ) {
              liveLatencyRef.current.firstResponseTextMs = performance.now();
            }
            accumulated += payload.text;
            scheduleStreamCommit();
            flushCompleteSentences(false);
          } else if (evType === 'sources' && Array.isArray(payload.sources)) {
            updateConversation(convId, (c) => ({
              ...c,
              messages: c.messages.map((m) =>
                m.id === streamMsgId ? { ...m, sources: payload.sources } : m
              ),
            }));
          } else if (evType === 'error' && typeof payload.error === 'string') {
            streamError = payload.error;
          }
        }
      }

      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        if (!isStaleTurn()) commitStreamText();
      }

      if (isStaleTurn()) {
        return;
      }

      streamFinished = true;

      if (streamError) {
        updateConversation(convId, (c) => ({
          ...c,
          messages: c.messages.map((m) =>
            m.id === streamMsgId ? { ...m, content: accumulated || streamError! } : m
          ),
        }));
        addAudit('online_ai', 'low', 'Stream interrupted with error', 'error');
        if (isVoiceTurn) {
          setLiveErrorMessage(streamError);
          liveStateRef.current = transitionVoiceState(liveStateRef.current, 'error');
          setLiveVoiceState(liveStateRef.current);
          options?.onVoiceDone?.(turnGenId);
        }
      } else {
        flushCompleteSentences(true);
        maybeFinishVoiceTurn();
      }
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        addAudit('online_ai', 'low', 'Online request cancelled or timed out', 'cancelled');
        if (timedOut && isVoiceTurn && !isStaleTurn()) {
          const timeoutMsg = 'The online assistant took too long to reply. Please try again.';
          updateConversation(convId, (c) => ({
            ...c,
            messages: c.messages.map((m) =>
              m.id === streamMsgId && !m.content ? { ...m, content: timeoutMsg } : m
            ),
          }));
          setLiveErrorMessage(timeoutMsg);
          liveStateRef.current = transitionVoiceState(liveStateRef.current, 'error');
          setLiveVoiceState(liveStateRef.current);
          options?.onVoiceDone?.(turnGenId);
        }
        return;
      }
      if (isStaleTurn()) return;
      const msg =
        err instanceof Error ? err.message : 'Something went wrong while contacting PICO online.';
      updateConversation(convId, (c) => ({
        ...c,
        updatedAt: Date.now(),
        messages: [
          ...c.messages,
          {
            id: `msg_err_${Date.now()}`,
            role: 'assistant',
            content: msg,
            source: 'local',
            createdAt: Date.now(),
          },
        ],
      }));
      if (isVoiceTurn) {
        setLiveErrorMessage(msg);
        liveStateRef.current = transitionVoiceState(liveStateRef.current, 'error');
        setLiveVoiceState(liveStateRef.current);
        options?.onVoiceDone?.(turnGenId);
      }
    } finally {
      if (!isStaleTurn()) {
        setIsProcessing(false);
        liveProcessingRef.current = false;
      }
    }
  }

  // ---- PART 4 & PART 5: Dedicated Live Voice-Chat Session with Explicit State Machine, Multi-Signal VAD & Utterance Recovery ----
  const setVoiceStateSafe = (next: LiveVoiceState) => {
    const transitioned = transitionVoiceState(liveStateRef.current, next);
    liveStateRef.current = transitioned;
    setLiveVoiceState(transitioned);
  };

  const stopLiveRecognizerOnly = () => {
    const rec = liveRecRef.current;
    liveRecRef.current = null;
    try {
      rec?.abort ? rec.abort() : rec?.stop();
    } catch {
      // ignore
    }
  };

  const clearRecoveryTimer = () => {
    if (liveRecoveryTimerRef.current !== null) {
      window.clearTimeout(liveRecoveryTimerRef.current);
      liveRecoveryTimerRef.current = null;
    }
  };

  const clearTranscriptEndpointTimer = () => {
    if (liveTranscriptEndpointTimerRef.current !== null) {
      window.clearTimeout(liveTranscriptEndpointTimerRef.current);
      liveTranscriptEndpointTimerRef.current = null;
    }
  };

  const clearRestartTimer = () => {
    if (liveRestartTimerRef.current !== null) {
      window.clearTimeout(liveRestartTimerRef.current);
      liveRestartTimerRef.current = null;
    }
  };

  const ensureProvisionalMessage = (
    text: string,
    phase: ProvisionalVoiceMessage['phase']
  ): string => {
    const sessionId = liveSessionRef.current?.sessionId ?? 'voice_local';
    if (!liveProvisionalIdRef.current) {
      liveProvisionalIdRef.current = `msg_u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    }
    const id = liveProvisionalIdRef.current;
    setProvisionalVoiceMessage((prev) => ({
      id,
      content: text,
      createdAt: prev?.id === id ? prev.createdAt : Date.now(),
      voiceSessionId: sessionId,
      phase,
    }));
    return id;
  };

  const scheduleTranscriptEndpointFallback = (
    expectedGenId: number,
    currentText: string,
    options?: { isFinalReady?: boolean }
  ) => {
    clearTranscriptEndpointTimer();
    const trimmed = currentText.trim();
    if (!trimmed) return;
    const isFinalReady = options?.isFinalReady === true;
    const waitMs = computeTranscriptEndpointWaitMs({
      text: trimmed,
      isFinalReady,
      config: liveVadRef.current.getConfig(),
    });
    liveTranscriptEndpointTimerRef.current = window.setTimeout(() => {
      liveTranscriptEndpointTimerRef.current = null;
      if (
        !liveActiveRef.current ||
        liveMutedRef.current ||
        liveProcessingRef.current ||
        liveSpeakingRef.current ||
        liveSubmittingRef.current ||
        liveGenerationRef.current !== expectedGenId
      ) {
        return;
      }
      const latest = liveTranscriptRef.current.trim();
      if (latest) submitLiveUtterance(latest);
    }, waitMs);
  };

  const submitLiveUtterance = (rawText: string, explicitMessageId?: string) => {
    const cleaned = rawText.trim();
    if (!cleaned || !liveActiveRef.current || liveSubmittingRef.current) return;

    // Avoid echoing PICO's own spoken reply back into the conversation as user speech
    if (liveSpeakingRef.current && isLikelyAssistantEcho(cleaned, liveLastAssistantSpokenRef.current)) {
      return;
    }

    // Merge chronologically with any preserved pre-interruption fragment
    const activeTurn = liveCurrentTurnRef.current;
    const merged = activeTurn?.preInterruptionFragment
      ? mergeTranscriptFragments(activeTurn.preInterruptionFragment, cleaned)
      : cleaned;
    if (!merged) return;

    // Guard against duplicate submission of the exact same recovered turn
    if (activeTurn?.submitted) return;
    if (activeTurn) {
      activeTurn.mergedTranscript = merged;
      activeTurn.submitted = true;
    }

    liveSubmittingRef.current = true;
    liveLastSubmittedTextRef.current = merged;
    setLiveErrorMessage(null);
    clearRecoveryTimer();
    clearTranscriptEndpointTimer();
    clearRestartTimer();

    if (explicitMessageId) {
      liveProvisionalIdRef.current = explicitMessageId;
    }
    setVoiceStateSafe('finalising_transcript');
    const committedMessageId = ensureProvisionalMessage(merged, 'finalising');

    liveCoordinatorRef.current?.resetTurn();
    liveTurnBufferRef.current = '';
    liveTranscriptRef.current = '';
    liveHasPendingInterimRef.current = false;
    liveHasFinalResultRef.current = false;
    liveCurrentTurnRef.current = null;
    liveVadRef.current.resetTurn();
    stopLiveRecognizerOnly();
    setLiveUserTranscript(merged);

    const generationId = ++liveGenerationRef.current;
    const session = liveSessionRef.current;
    if (session) session.turnCount += 1;

    setVoiceStateSafe('submitting_user_message');
    ensureProvisionalMessage(merged, 'submitting');

    void handleSend(merged, {
      messageId: committedMessageId,
      inputSource: 'live_voice',
      voiceMode: true,
      voiceSessionId: session?.sessionId,
      generationId,
      onVoiceDone: (doneGenId) => {
        if (!liveActiveRef.current) return;
        if (doneGenId !== undefined && doneGenId !== liveGenerationRef.current) return;
        liveSubmittingRef.current = false;
        if (liveLatencyRef.current) {
          liveLatencyRef.current.nextListeningReadyMs = performance.now();
        }
        if (liveMutedRef.current) {
          setVoiceStateSafe('muted');
        } else {
          setVoiceStateSafe('listening');
          startLiveRecognizerLoop();
        }
      },
    });
  };

  const interruptLiveVoiceAndListen = () => {
    if (!liveActiveRef.current) return;
    const nowMs = Date.now();
    clearRecoveryTimer();
    clearTranscriptEndpointTimer();
    clearRestartTimer();

    // Increment generation ID so late chunks/callbacks from the cancelled turn cannot resume or overwrite
    const newGenId = ++liveGenerationRef.current;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    stopSpeaking();
    liveProcessingRef.current = false;
    liveSubmittingRef.current = false;
    setIsProcessing(false);

    // Preserve the user's partial/pre-interruption utterance instead of clearing it
    const existingPre = liveCurrentTurnRef.current?.preInterruptionFragment ?? '';
    const liveBuf = mergeTranscriptFragments(liveTurnBufferRef.current, liveTranscriptRef.current);
    const recoveredSeed = mergeTranscriptFragments(
      existingPre,
      liveBuf || (liveStateRef.current === 'processing' ? liveLastSubmittedTextRef.current : '')
    );

    const recoveryWindowMs = liveSessionRef.current?.recoveryWindowMs ?? 3000;
    const turn = createVoiceTurnRecord(newGenId, nowMs);
    turn.preInterruptionFragment = recoveredSeed;
    turn.mergedTranscript = recoveredSeed;
    turn.interruptedAtMs = nowMs;
    turn.recoveryDeadlineMs = nowMs + recoveryWindowMs;
    turn.wasRecovered = recoveredSeed.length > 0;
    liveCurrentTurnRef.current = turn;

    // Seed visible provisional bubble & shared coordinator with preserved fragment so user sees continuation live
    liveTurnBufferRef.current = '';
    liveTranscriptRef.current = recoveredSeed;
    liveHasPendingInterimRef.current = false;
    liveHasFinalResultRef.current = false;
    liveCoordinatorRef.current?.seedRecovery(recoveredSeed, nowMs);
    setLiveUserTranscript(recoveredSeed);
    if (recoveredSeed) {
      liveProvisionalIdRef.current = liveCoordinatorRef.current?.getUtteranceId() ?? liveProvisionalIdRef.current;
      ensureProvisionalMessage(recoveredSeed, 'recovering');
    } else {
      liveProvisionalIdRef.current = null;
      setProvisionalVoiceMessage(null);
    }
    setLiveErrorMessage(null);
    liveVadRef.current.resetTurn();

    setVoiceStateSafe('interrupting_assistant');
    window.setTimeout(() => {
      if (!liveActiveRef.current || liveGenerationRef.current !== newGenId) return;
      if (liveMutedRef.current) {
        setVoiceStateSafe('muted');
        return;
      }
      setVoiceStateSafe('recovering_user_utterance');
      startLiveRecognizerLoop();
      if (recoveredSeed) {
        scheduleTranscriptEndpointFallback(newGenId, recoveredSeed);
      }
    }, 90);
  };

  const startLiveRecognizerLoop = () => {
    if (!liveActiveRef.current || liveMutedRef.current) return;
    clearRestartTimer();
    stopLiveRecognizerOnly();
    const SpeechRec = getSpeechRecognitionCtor();
    if (!SpeechRec) {
      setLiveEngineStatus('Speech recognition unavailable in this browser');
      setLiveErrorMessage(
        'This browser does not support live speech recognition. Native on-device voice chat runs inside the Android app.'
      );
      setVoiceStateSafe('error');
      return;
    }

    const loopGenId = liveGenerationRef.current;

    try {
      const rec = new SpeechRec();
      rec.lang = navigator.language || 'en-US';
      rec.interimResults = true;
      rec.continuous = true;
      rec.maxAlternatives = 1;

      const ensureCoordinator = () => {
        if (!liveCoordinatorRef.current) {
          liveCoordinatorRef.current = new LiveVoiceTurnCoordinator(
            liveSessionRef.current?.sessionId ?? 'voice_local'
          );
        }
        return liveCoordinatorRef.current;
      };

      const makeCoordinatorCallbacks = () => ({
        onProvisionalUpdate: (msg: ProvisionalVoiceMessage) => {
          liveProvisionalIdRef.current = msg.id;
          setProvisionalVoiceMessage(msg);
        },
        onSubmitFinal: ({ messageId, text }: { messageId: string; text: string }) => {
          submitLiveUtterance(text, messageId);
        },
        onStateHint: (hint: 'listening' | 'user_speaking' | 'finalising_transcript') => {
          if (hint === 'user_speaking') {
            if (
              !liveSpeakingRef.current &&
              !liveProcessingRef.current &&
              liveStateRef.current !== 'recovering_user_utterance'
            ) {
              setVoiceStateSafe('user_speaking');
            }
          } else {
            setVoiceStateSafe(hint);
          }
        },
      });

      rec.onresult = (ev) => {
        if (!liveActiveRef.current || liveMutedRef.current) return;
        if (loopGenId !== liveGenerationRef.current) return;
        const coordinator = ensureCoordinator();
        const result = coordinator.handleRecognitionEvent(ev.results, ev.resultIndex ?? 0, {
          isAssistantSpeaking: liveSpeakingRef.current,
          assistantSpokenText: liveLastAssistantSpokenRef.current,
          isRecovering: liveStateRef.current === 'recovering_user_utterance',
          callbacks: makeCoordinatorCallbacks(),
        });
        if (!result.accepted) return;

        if (liveLatencyRef.current && liveLatencyRef.current.firstInterimTranscriptMs === undefined) {
          liveLatencyRef.current.firstInterimTranscriptMs = performance.now();
        }

        liveHasPendingInterimRef.current = result.hasInterim;
        liveHasFinalResultRef.current = result.isFinalReady || !result.hasInterim;
        liveTurnBufferRef.current = result.combinedText;
        liveTranscriptRef.current = result.combinedText;
        setLiveUserTranscript(result.combinedText);
        scheduleTranscriptEndpointFallback(loopGenId, result.combinedText, {
          isFinalReady: result.isFinalReady,
        });
      };

      rec.onspeechend = () => {
        if (!liveActiveRef.current || liveMutedRef.current || liveRecRef.current !== rec) return;
        if (loopGenId !== liveGenerationRef.current) return;
        if (liveProcessingRef.current || liveSpeakingRef.current || liveSubmittingRef.current) return;
        const coordinator = liveCoordinatorRef.current;
        const latest = (coordinator?.getLatestText() || liveTranscriptRef.current).trim();
        if (latest) {
          scheduleTranscriptEndpointFallback(loopGenId, latest, {
            isFinalReady: Boolean(coordinator?.isFinalReady()),
          });
        }
      };

      rec.onerror = (ev) => {
        if (loopGenId !== liveGenerationRef.current) return;
        const code = ev?.error ?? '';
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          setLiveErrorMessage('Microphone permission denied.');
          setVoiceStateSafe('permission_required');
        } else if (code === 'audio-capture') {
          setLiveErrorMessage('No microphone is available or another app is using it.');
          setVoiceStateSafe('error');
        } else if (code === 'network') {
          setLiveErrorMessage('Browser speech recognition lost its network connection.');
        } else if (
          liveStateRef.current === 'recovering_user_utterance' &&
          code !== 'aborted' &&
          code !== 'no-speech'
        ) {
          // Honest recovery failure: do not invent missing words
          setLiveErrorMessage('I missed part of what you said. Please repeat it.');
          liveCurrentTurnRef.current = null;
          liveCoordinatorRef.current?.resetTurn();
          liveProvisionalIdRef.current = null;
          setProvisionalVoiceMessage(null);
          setVoiceStateSafe('listening');
        }
      };

      rec.onend = () => {
        if (!liveActiveRef.current || liveRecRef.current !== rec) return;
        if (loopGenId !== liveGenerationRef.current) return;
        liveRecRef.current = null;

        const coordinator = liveCoordinatorRef.current;
        const isFinalReady = Boolean(coordinator?.isFinalReady());
        const pendingText = (
          coordinator?.getLatestText() ||
          liveTranscriptRef.current ||
          liveTurnBufferRef.current
        ).trim();

        // Only submit immediately on onend when a final result is genuinely ready.
        // If only interim text exists, preserve it in the same provisional bubble & restart seamlessly.
        if (
          pendingText &&
          isFinalReady &&
          !liveSubmittingRef.current &&
          !liveMutedRef.current &&
          !liveProcessingRef.current
        ) {
          if (coordinator) {
            coordinator.commitCurrentUtterance(makeCoordinatorCallbacks());
          } else {
            submitLiveUtterance(pendingText);
          }
          return;
        }

        if (pendingText && coordinator && !liveSubmittingRef.current && !liveMutedRef.current && !liveProcessingRef.current) {
          coordinator.seedRecovery(pendingText);
          liveTurnBufferRef.current = pendingText;
          liveTranscriptRef.current = pendingText;
          scheduleTranscriptEndpointFallback(loopGenId, pendingText, { isFinalReady: false });
        }

        if (
          !liveMutedRef.current &&
          !liveProcessingRef.current &&
          !liveSpeakingRef.current &&
          liveStateRef.current !== 'permission_required' &&
          liveStateRef.current !== 'error'
        ) {
          liveRestartTimerRef.current = window.setTimeout(() => {
            liveRestartTimerRef.current = null;
            if (
              liveActiveRef.current &&
              !liveMutedRef.current &&
              !liveProcessingRef.current &&
              !liveSpeakingRef.current &&
              loopGenId === liveGenerationRef.current
            ) {
              startLiveRecognizerLoop();
            }
          }, 300);
        }
      };

      liveRecRef.current = rec;
      rec.start();
    } catch {
      setLiveErrorMessage('Could not start live speech recognition.');
      setVoiceStateSafe('error');
    }
  };

  const runLiveVadLoop = () => {
    if (!liveActiveRef.current) return;
    const analyser = liveAnalyserRef.current;
    if (analyser && !liveMutedRef.current) {
      const samples = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(samples);
      const metrics = analyzeAudioFrame(samples);
      setLiveAudioLevel(metrics.isValid ? Math.min(1, metrics.rms * 6.5) : 0);

      const signal = liveVadRef.current.processFrame({
        rms: metrics.rms,
        nowMs: performance.now(),
        isAssistantSpeaking: liveSpeakingRef.current,
        currentTranscript: liveTranscriptRef.current,
        metrics,
        recognizerHasActiveSpeech: liveTranscriptRef.current.trim().length > 0,
      });

      const hasTranscriptText = liveTranscriptRef.current.trim().length > 0;
      if (signal.type === 'barge_in_detected') {
        interruptLiveVoiceAndListen();
      } else if (signal.type === 'speech_started' || signal.type === 'speaking') {
        // Truthful status: only show 'Hearing you…' once actual speech words have arrived
        if (
          hasTranscriptText &&
          !liveSpeakingRef.current &&
          !liveProcessingRef.current &&
          liveStateRef.current !== 'recovering_user_utterance'
        ) {
          setVoiceStateSafe('user_speaking');
        }
      } else if (signal.type === 'short_pause' || signal.type === 'thinking_pause') {
        if (hasTranscriptText && !liveSpeakingRef.current && !liveProcessingRef.current) {
          setVoiceStateSafe('user_paused');
        }
      } else if (
        signal.type === 'utterance_complete' &&
        !liveSpeakingRef.current &&
        !liveProcessingRef.current &&
        hasTranscriptText &&
        (!liveHasPendingInterimRef.current ||
          signal.silenceMs >= liveVadRef.current.getConfig().thinkingGraceMs)
      ) {
        submitLiveUtterance(liveTranscriptRef.current);
      }
    } else {
      setLiveAudioLevel(0);
    }

    liveVadRafRef.current = window.requestAnimationFrame(runLiveVadLoop);
  };

  const startLiveVoiceChat = async () => {
    if (isDictating) cancelDictation();
    stopSpeaking();
    clearRecoveryTimer();
    clearTranscriptEndpointTimer();
    clearRestartTimer();

    // Initialize dedicated voice-session instruction and shared turn coordinator ONCE per session
    const session = createVoiceSession(undefined, 3000);
    liveSessionRef.current = session;
    liveCoordinatorRef.current = new LiveVoiceTurnCoordinator(session.sessionId);
    liveLatencyRef.current = {
      sessionId: session.sessionId,
      turnId: `vt_init_${Date.now()}`,
      turnNumber: 0,
      micStartRequestMs: performance.now(),
    };
    liveGenerationRef.current += 1;
    liveActiveRef.current = true;
    liveMutedRef.current = false;
    liveSubmittingRef.current = false;
    liveTurnBufferRef.current = '';
    liveTranscriptRef.current = '';
    liveHasPendingInterimRef.current = false;
    liveHasFinalResultRef.current = false;
    liveProvisionalIdRef.current = null;
    liveCurrentTurnRef.current = null;
    liveLastAssistantSpokenRef.current = '';
    liveLastSubmittedTextRef.current = '';
    liveVadRef.current.resetTurn();

    setLiveVoiceOpen(true);
    setLiveVoiceMuted(false);
    setLiveUserTranscript('');
    setProvisionalVoiceMessage(null);
    setLiveAssistantCaption('');
    setLiveErrorMessage(null);
    liveStateRef.current = 'idle';
    setVoiceStateSafe('starting');
    setLiveEngineStatus(
      isOffline
        ? 'Offline — local voice commands ready'
        : 'Voice session · Multi-signal VAD & interruption recovery'
    );

    if (!isOffline) {
      void fetch('/api/pico/voice-session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: session.sessionId }),
      }).catch(() => {
        // server also safely initializes lazily if needed
      });
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setLiveErrorMessage('Microphone capture is unavailable in this browser.');
      setVoiceStateSafe('error');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (!liveActiveRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      liveStreamRef.current = stream;

      try {
        const audioCtx = new AudioContext();
        if (audioCtx.state === 'suspended') {
          await audioCtx.resume().catch(() => {});
        }
        const source = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);
        liveAudioCtxRef.current = audioCtx;
        liveAnalyserRef.current = analyser;
      } catch {
        // AudioContext unavailable; continue with speech recognition + transcript-inactivity fallback
        liveAudioCtxRef.current = null;
        liveAnalyserRef.current = null;
      }

      if (liveLatencyRef.current) {
        liveLatencyRef.current.listeningReadyMs = performance.now();
      }
      setVoiceStateSafe('listening');
      startLiveRecognizerLoop();
      if (liveAnalyserRef.current) {
        liveVadRafRef.current = window.requestAnimationFrame(runLiveVadLoop);
      }
    } catch {
      setLiveErrorMessage('Microphone permission is required for live voice chat.');
      setVoiceStateSafe('permission_required');
    }
  };

  const toggleLiveVoiceMute = () => {
    const nextMuted = !liveMutedRef.current;
    liveMutedRef.current = nextMuted;
    setLiveVoiceMuted(nextMuted);
    liveStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !nextMuted;
    });
    if (nextMuted) {
      clearTranscriptEndpointTimer();
      clearRestartTimer();
      stopLiveRecognizerOnly();
      liveCoordinatorRef.current?.resetTurn();
      liveHasPendingInterimRef.current = false;
      liveHasFinalResultRef.current = false;
      liveVadRef.current.resetTurn();
      setVoiceStateSafe('muted');
    } else if (!liveSpeakingRef.current && !liveProcessingRef.current) {
      setVoiceStateSafe('listening');
      startLiveRecognizerLoop();
    }
  };

  const endLiveVoiceChat = async (reason?: string) => {
    const endedSessionId = liveSessionRef.current?.sessionId;
    liveStateRef.current = transitionVoiceState(liveStateRef.current, 'ending');
    setLiveVoiceState(liveStateRef.current);

    liveGenerationRef.current += 1;
    liveActiveRef.current = false;
    liveMutedRef.current = false;
    liveSubmittingRef.current = false;
    liveProcessingRef.current = false;
    liveSessionRef.current = null;
    liveCoordinatorRef.current = null;
    liveCurrentTurnRef.current = null;
    liveProvisionalIdRef.current = null;
    liveTurnBufferRef.current = '';
    liveTranscriptRef.current = '';
    liveHasPendingInterimRef.current = false;
    liveHasFinalResultRef.current = false;
    liveLastAssistantSpokenRef.current = '';
    clearRecoveryTimer();
    clearTranscriptEndpointTimer();
    clearRestartTimer();

    if (liveVadRafRef.current !== null) {
      window.cancelAnimationFrame(liveVadRafRef.current);
      liveVadRafRef.current = null;
    }

    stopLiveRecognizerOnly();
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    stopSpeaking();

    liveStreamRef.current?.getTracks().forEach((t) => t.stop());
    liveStreamRef.current = null;
    liveAnalyserRef.current = null;

    if (liveAudioCtxRef.current) {
      await liveAudioCtxRef.current.close().catch(() => {});
      liveAudioCtxRef.current = null;
    }

    setLiveVoiceOpen(false);
    liveStateRef.current = 'idle';
    setLiveVoiceState('idle');
    setLiveAudioLevel(0);
    setLiveUserTranscript('');
    setProvisionalVoiceMessage(null);
    setLiveAssistantCaption('');
    setLiveErrorMessage(null);
    if (reason) setSpeechNotice(reason);

    if (endedSessionId && !isOffline) {
      void fetch('/api/pico/voice-session/end', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: endedSessionId }),
      }).catch(() => {});
    }
  };

  // Safe lifecycle handling: stop active microphone capture if tab/app is backgrounded or unloaded
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        if (dictationRecRef.current) cancelDictation();
        if (liveActiveRef.current) {
          void endLiveVoiceChat('Live voice chat paused because the app moved to the background.');
        }
      }
    };
    const handlePageHide = () => {
      if (dictationRecRef.current) cancelDictation();
      if (liveActiveRef.current) {
        void endLiveVoiceChat();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleConfirmAction(messageId: string, approved: boolean) {
    updateConversation(activeConversation.id, (c) => ({
      ...c,
      messages: c.messages.map((m) =>
        m.id === messageId ? { ...m, actionState: approved ? 'confirmed' : 'cancelled' } : m
      ),
    }));
    addAudit(
      'confirmation',
      'elevated',
      approved ? 'User confirmed proposed action' : 'User cancelled proposed action',
      approved ? 'confirmed' : 'cancelled'
    );
  }

  async function handleAddFile(file: File) {
    const assetId = nextMediaAssetId();
    const isImage = file.type.startsWith('image/');
    const isText = isPlainTextFile(file);

    await saveAttachmentBlob({
      assetId,
      name: file.name,
      mimeType: file.type || 'application/octet-stream',
      blob: file,
    });

    if (isText) {
      const content = await file.text().catch(() => '');
      const asset: MediaAsset = {
        assetId,
        name: file.name,
        mediaType: 'text',
        mimeType: file.type || 'text/plain',
        sizeBytes: file.size,
        description: file.name,
        tags: ['document'],
        textContent: content.slice(0, MAX_TEXT_EXTRACT_CHARS),
        conversationId: activeConversation.id,
        createdAt: Date.now(),
      };
      setMedia((prev) => [asset, ...prev]);
      return;
    }

    if (isImage) {
      const thumb = await createThumbnailDataUrl(file, 320);
      const asset: MediaAsset = {
        assetId,
        name: file.name,
        mediaType: 'image',
        mimeType: file.type,
        sizeBytes: file.size,
        description: file.name,
        tags: ['image'],
        previewDataUrl: thumb,
        conversationId: activeConversation.id,
        createdAt: Date.now(),
      };
      setMedia((prev) => [asset, ...prev]);
      return;
    }

    setMedia((prev) => [
      {
        assetId,
        name: file.name,
        mediaType: file.type.startsWith('video/') ? 'video' : 'other',
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: file.size,
        description: file.name,
        tags: [],
        conversationId: activeConversation.id,
        createdAt: Date.now(),
      },
      ...prev,
    ]);
  }

  function handleAddPastedDocument(title: string, text: string) {
    const assetId = nextMediaAssetId();
    setMedia((prev) => [
      {
        assetId,
        name: title,
        mediaType: 'text',
        mimeType: 'text/plain',
        sizeBytes: new Blob([text]).size,
        description: title,
        tags: ['reader'],
        textContent: text,
        conversationId: activeConversation.id,
        createdAt: Date.now(),
      },
      ...prev,
    ]);
  }

  function getReferencedAssetIds(): Set<string> {
    const set = new Set<string>();
    for (const c of conversationsRef.current) {
      for (const m of c.messages) {
        if (m.attachments) {
          for (const a of m.attachments) set.add(a.assetId);
        }
      }
    }
    for (const a of pendingAttachments) set.add(a.assetId);
    return set;
  }

  return (
    <div className="flex h-[100dvh] flex-col bg-pico-canvas text-pico-ink">
      {/* Minimal accessible top bar: menu, wordmark, voice toggle */}
      <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-4 border-b border-pico-border bg-pico-surface px-3 sm:px-5">
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          aria-label="Open navigation menu"
          className="flex h-11 w-11 items-center justify-center rounded-xl text-pico-ink hover:bg-pico-subtle transition-colors"
        >
          <Menu className="h-5 w-5" />
        </button>

        <button
          type="button"
          onClick={() => setActiveView('chat')}
          className="flex items-center gap-2.5 whitespace-nowrap shrink-0"
        >
          <PicoMark size={26} />
          <span className="font-display text-lg font-semibold tracking-tight text-pico-ink">
            PICO
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            if (prefs.voiceEnabled) stopSpeaking();
            setPrefs((prev) => ({ ...prev, voiceEnabled: !prev.voiceEnabled }));
          }}
          aria-label={prefs.voiceEnabled ? 'Mute spoken replies' : 'Enable spoken replies'}
          className="flex h-11 w-11 items-center justify-center rounded-xl text-pico-ink hover:bg-pico-subtle transition-colors"
        >
          {prefs.voiceEnabled ? (
            <Volume2 className="h-5 w-5" />
          ) : (
            <VolumeX className="h-5 w-5 text-pico-muted" />
          )}
        </button>
      </header>

      <NavigationDrawer
        open={drawerOpen}
        activeView={activeView}
        onClose={() => setDrawerOpen(false)}
        onNewConversation={handleNewConversation}
        onSelectView={setActiveView}
        onOpenDeveloperSettings={() => {
          setActiveView('developer');
          setDrawerOpen(false);
        }}
      />

      <main className="flex flex-1 flex-col overflow-hidden">
        {activeView === 'chat' && (
          <ConversationView
            messages={activeConversation.messages}
            input={input}
            onInputChange={setInput}
            onSend={(text) => void handleSend(text)}
            pendingAttachments={pendingAttachments}
            onAttachFiles={(files) => void handleAttachFiles(files)}
            onRemoveAttachment={handleRemoveAttachment}
            onPreviewAttachments={handlePreviewAttachments}
            isProcessing={isProcessing}
            isDictating={isDictating}
            dictationInterimText={dictationInterimText}
            isSpeaking={isSpeaking}
            isPaused={isPaused}
            voiceState={voiceState}
            sentencePosition={sentencePosition}
            onStartDictation={startDictation}
            onStopDictation={stopDictation}
            onCancelDictation={cancelDictation}
            onStartLiveVoiceChat={() => void startLiveVoiceChat()}
            onEndLiveVoiceChat={() => void endLiveVoiceChat()}
            onInterruptLiveVoice={interruptLiveVoiceAndListen}
            onToggleLiveVoiceMute={toggleLiveVoiceMute}
            isLiveVoiceActive={liveVoiceOpen}
            liveVoiceMuted={liveVoiceMuted}
            liveVoiceState={liveVoiceState}
            liveAudioLevel={liveAudioLevel}
            liveUserTranscript={liveUserTranscript}
            provisionalVoiceMessage={provisionalVoiceMessage}
            liveErrorMessage={liveErrorMessage}
            onSpeakMessage={speakText}
            onPauseSpeaking={pauseSpeaking}
            onResumeSpeaking={resumeSpeaking}
            onStopSpeaking={stopSpeaking}
            onCancelRequest={cancelActiveRequest}
            onConfirmAction={handleConfirmAction}
            speechNotice={speechNotice}
            isOffline={isOffline}
            fontSize={prefs.fontSize}
          />
        )}

        {activeView === 'history' && (
          <HistoryView
            conversations={conversations}
            activeId={activeConversation.id}
            onSelect={(id) => {
              setActiveConvId(id);
              setActiveView('chat');
            }}
            onRename={(id, title) =>
              updateConversation(id, (c) => ({ ...c, title, updatedAt: Date.now() }))
            }
            onDelete={(id) => {
              setConversations((prev) => {
                const remaining = prev.filter((c) => c.id !== id);
                if (remaining.length === 0) {
                  const fresh = createNewConversation();
                  setActiveConvId(fresh.id);
                  return [fresh];
                }
                if (activeConvId === id) setActiveConvId(remaining[0].id);
                return remaining;
              });
              addAudit('memory', 'high', 'Deleted a saved conversation', 'deleted');
            }}
            onNew={handleNewConversation}
          />
        )}

        {activeView === 'files' && (
          <FilesMediaView
            media={media}
            notes={notes}
            reminders={reminders}
            onAddFile={(file) => void handleAddFile(file)}
            onAddPastedDocument={handleAddPastedDocument}
            onPreviewMedia={(item) => {
              const category: ChatAttachment['category'] =
                item.mediaType === 'image'
                  ? 'image'
                  : item.mediaType === 'video'
                    ? 'video'
                    : item.mimeType.startsWith('audio/')
                      ? 'audio'
                      : item.mediaType === 'text' || item.mediaType === 'document'
                        ? 'document'
                        : 'other';
              handlePreviewAttachments(
                [
                  {
                    assetId: item.assetId,
                    name: item.name,
                    category,
                    mimeType: item.mimeType,
                    sizeBytes: item.sizeBytes,
                    previewDataUrl: item.previewDataUrl,
                    extractedText: item.textContent,
                    summaryNote: item.description,
                  },
                ],
                0
              );
            }}
            onDeleteMedia={(assetId) => {
              setMedia((prev) => prev.filter((m) => m.assetId !== assetId));
              // Never delete underlying blob if still referenced by a conversation message!
              void deleteAttachmentBlobIfUnreferenced(assetId, getReferencedAssetIds());
              addAudit('memory', 'high', `Deleted media asset ${assetId}`, 'deleted');
            }}
            onAddNote={(text) =>
              setNotes((prev) => [
                { id: `note_${Date.now()}`, text, createdAt: Date.now() },
                ...prev,
              ])
            }
            onDeleteNote={(id) => setNotes((prev) => prev.filter((n) => n.id !== id))}
            onToggleReminder={(id) =>
              setReminders((prev) => prev.map((r) => (r.id === id ? { ...r, done: !r.done } : r)))
            }
            onDeleteReminder={(id) => setReminders((prev) => prev.filter((r) => r.id !== id))}
            onSpeakSection={speakText}
            onPauseSpeaking={pauseSpeaking}
            onResumeSpeaking={resumeSpeaking}
            onStopSpeaking={stopSpeaking}
            isSpeaking={isSpeaking}
            isPaused={isPaused}
          />
        )}

        {activeView === 'settings' && (
          <SettingsView
            prefs={prefs}
            onUpdatePrefs={setPrefs}
            concepts={concepts}
            onDeleteConcept={(id) => setConcepts((prev) => prev.filter((c) => c.id !== id))}
            onClearLearning={() => setConcepts([])}
            auditLog={auditLog}
            onClearAudit={() => setAuditLog([])}
            onExportBackup={() => {
              const bundle = buildRedactedBackup({
                conversations,
                notes,
                reminders,
                media,
                learning: concepts,
                preferences: prefs,
              });
              const blob = new Blob([JSON.stringify(bundle, null, 2)], {
                type: 'application/json',
              });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `pico-backup-${new Date().toISOString().slice(0, 10)}.json`;
              a.click();
              URL.revokeObjectURL(url);
              addAudit('backup', 'normal', 'Exported redacted local backup', 'completed');
            }}
            onImportBackup={(bundle: PicoBackupBundle) => {
              if (bundle.conversations.length > 0) {
                setConversations(bundle.conversations);
                setActiveConvId(bundle.conversations[0].id);
              }
              setNotes(bundle.notes);
              setReminders(bundle.reminders);
              setMedia(bundle.media);
              setConcepts(bundle.learning);
              setPrefs(bundle.preferences);
              addAudit(
                'backup',
                'high',
                `Imported backup (${bundle.conversations.length} conversations)`,
                'completed'
              );
            }}
            onResetAllData={() => {
              const fresh = createNewConversation();
              setConversations([fresh]);
              setActiveConvId(fresh.id);
              setNotes([]);
              setReminders([]);
              setMedia([]);
              setConcepts([]);
              setAuditLog([]);
            }}
          />
        )}

        {activeView === 'help' && (
          <HelpView
            onTryPrompt={(prompt) => {
              setActiveView('chat');
              void handleSend(prompt);
            }}
          />
        )}

        {activeView === 'developer' && (
          <DeveloperSettingsView
            prefs={prefs}
            onUpdatePrefs={setPrefs}
            concepts={concepts}
            onAddLearningRecord={(record) => {
              setConcepts((prev) => [record, ...prev].slice(0, 200));
              addAudit(
                'learning',
                record.riskLevel,
                `Added proposed ${record.category ?? 'learning'} entry`,
                'proposed'
              );
            }}
            onImportLearningRecords={(imported) => {
              setConcepts((prev) => [...imported, ...prev].slice(0, 200));
              addAudit(
                'learning',
                'normal',
                `Imported ${imported.length} learning entry(ies) for review`,
                'proposed'
              );
            }}
            onSetLearningStatus={(id, status) => {
              setConcepts((prev) => setLearningApproval(prev, id, status));
              addAudit('learning', 'low', `Updated learning record status to ${status}`, status);
            }}
            onDeleteLearningRecord={(id) => {
              setConcepts((prev) => prev.filter((c) => c.id !== id));
              addAudit('learning', 'normal', 'Deleted a learning record', 'deleted');
            }}
            onClearLearningCategories={(categories) => {
              setConcepts((prev) => deleteLearningByCategories(prev, categories));
              addAudit(
                'learning',
                'high',
                `Cleared learning categories: ${categories.join(', ')}`,
                'deleted'
              );
            }}
            onClearAllLearning={() => {
              setConcepts([]);
              addAudit('learning', 'high', 'Cleared all local learning records', 'deleted');
            }}
            onBack={() => setActiveView('chat')}
          />
        )}
      </main>

      {/* Full-screen Attachment Preview Viewer */}
      {previewState && (
        <AttachmentPreviewModal
          attachments={previewState.attachments}
          initialIndex={previewState.index}
          onClose={() => setPreviewState(null)}
        />
      )}
    </div>
  );
}
