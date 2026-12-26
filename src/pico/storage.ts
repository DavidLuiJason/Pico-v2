import { DEFAULT_MESSAGE_AWARENESS_CONFIG } from './messageIntelligence';
import type {
  AuditEntry,
  Conversation,
  LearningConcept,
  MediaAsset,
  NoteRecord,
  ReminderRecord,
  UserPreferences,
} from './types';

const KEYS = {
  conversations: 'pico.conversations.v1',
  notes: 'pico.notes.v1',
  reminders: 'pico.reminders.v1',
  media: 'pico.media.v1',
  learning: 'pico.learning.v1',
  audit: 'pico.audit.v1',
  prefs: 'pico.prefs.v1',
  mediaCounter: 'pico.mediaCounter.v1',
};

export const DEFAULT_PREFS: UserPreferences = {
  voiceEnabled: true,
  speechRate: 0.95,
  fontSize: 'large',
  backgroundListeningInfoSeen: false,
  saveLearning: true,
  preferredVoiceName: '',
  messageAwareness: DEFAULT_MESSAGE_AWARENESS_CONFIG,
};

function safeRead<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWrite<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage quota exceeded or unavailable; fail gracefully without crashing UI.
  }
}

export function loadConversations(): Conversation[] {
  return safeRead<Conversation[]>(KEYS.conversations, []);
}

const MAX_STORAGE_DATA_URL_LEN = 80_000; // ~60 KB thumbnail cap; full binaries persist in IndexedDB

export function saveConversations(items: Conversation[]): void {
  const lean = items.map((c) => ({
    ...c,
    messages: c.messages.map((m) =>
      m.attachments && m.attachments.length > 0
        ? {
            ...m,
            attachments: m.attachments.map((a) =>
              a.previewDataUrl && a.previewDataUrl.length > MAX_STORAGE_DATA_URL_LEN
                ? { ...a, previewDataUrl: undefined }
                : a
            ),
          }
        : m
    ),
  }));
  safeWrite(KEYS.conversations, lean);
}

export function loadNotes(): NoteRecord[] {
  return safeRead<NoteRecord[]>(KEYS.notes, []);
}

export function saveNotes(items: NoteRecord[]): void {
  safeWrite(KEYS.notes, items);
}

export function loadReminders(): ReminderRecord[] {
  return safeRead<ReminderRecord[]>(KEYS.reminders, []);
}

export function saveReminders(items: ReminderRecord[]): void {
  safeWrite(KEYS.reminders, items);
}

export function loadMedia(): MediaAsset[] {
  return safeRead<MediaAsset[]>(KEYS.media, []);
}

export function saveMedia(items: MediaAsset[]): void {
  const lean = items.map((item) =>
    item.previewDataUrl && item.previewDataUrl.length > MAX_STORAGE_DATA_URL_LEN
      ? { ...item, previewDataUrl: undefined }
      : item
  );
  safeWrite(KEYS.media, lean);
}

export function nextMediaAssetId(): string {
  const current = safeRead<number>(KEYS.mediaCounter, 0) + 1;
  safeWrite(KEYS.mediaCounter, current);
  const rand = Math.random().toString(36).slice(2, 5).toUpperCase();
  return `PICO_MEDIA_${String(current).padStart(6, '0')}_${rand}`;
}

export const STORAGE_SCHEMA_VERSION = 2;

export function loadLearning(): LearningConcept[] {
  const raw = safeRead<LearningConcept[]>(KEYS.learning, []);
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => ({
    ...item,
    category: item.category ?? (item.promoted ? 'procedure' : 'observation'),
    approvalStatus: item.approvalStatus ?? (item.promoted ? 'proposed' : 'observed'),
    provenance: item.provenance ?? 'repeated_observation',
    promoted: (item.approvalStatus ?? (item.promoted ? 'proposed' : 'observed')) === 'approved',
    createdAt: typeof item.createdAt === 'number' ? item.createdAt : item.updatedAt,
    usageCount: typeof item.usageCount === 'number' ? item.usageCount : 0,
  }));
}

export function saveLearning(items: LearningConcept[]): void {
  safeWrite(KEYS.learning, items);
}

export function loadAudit(): AuditEntry[] {
  return safeRead<AuditEntry[]>(KEYS.audit, []);
}

export function saveAudit(items: AuditEntry[]): void {
  safeWrite(KEYS.audit, items.slice(0, 200));
}

export function loadPreferences(): UserPreferences {
  const saved = safeRead<Partial<UserPreferences>>(KEYS.prefs, {});
  return {
    ...DEFAULT_PREFS,
    ...saved,
    messageAwareness: {
      ...DEFAULT_MESSAGE_AWARENESS_CONFIG,
      ...(saved.messageAwareness ?? {}),
    },
  };
}

export function savePreferences(prefs: UserPreferences): void {
  safeWrite(KEYS.prefs, prefs);
}

export function createNewConversation(): Conversation {
  const now = Date.now();
  return {
    id: `conv_${now}_${Math.random().toString(36).slice(2, 7)}`,
    title: 'New conversation',
    summary: '',
    createdAt: now,
    updatedAt: now,
    messages: [
      {
        id: `msg_welcome_${now}`,
        role: 'assistant',
        source: 'local',
        createdAt: now,
        content:
          'Hello. I am PICO, your personal companion. You can ask me to calculate something, convert units, save a note, read a document aloud, or answer everyday questions.',
      },
    ],
  };
}
