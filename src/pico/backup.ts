import { redactSensitiveText } from './security';
import type {
  Conversation,
  LearningConcept,
  MediaAsset,
  NoteRecord,
  ReminderRecord,
  UserPreferences,
} from './types';

export interface PicoBackupBundle {
  schemaVersion: 1;
  exportedAt: string;
  conversations: Conversation[];
  notes: NoteRecord[];
  reminders: ReminderRecord[];
  media: MediaAsset[];
  learning: LearningConcept[];
  preferences: UserPreferences;
}

export function estimateLocalStorageBytes(): { totalBytes: number; bySection: Record<string, number> } {
  const keys: Record<string, string> = {
    conversations: 'pico.conversations.v1',
    notes: 'pico.notes.v1',
    reminders: 'pico.reminders.v1',
    media: 'pico.media.v1',
    learning: 'pico.learning.v1',
    audit: 'pico.audit.v1',
    preferences: 'pico.prefs.v1',
  };
  const bySection: Record<string, number> = {};
  let totalBytes = 0;

  for (const [label, key] of Object.entries(keys)) {
    try {
      const val = localStorage.getItem(key) ?? '';
      const bytes = new Blob([val]).size;
      bySection[label] = bytes;
      totalBytes += bytes;
    } catch {
      bySection[label] = 0;
    }
  }
  return { totalBytes, bySection };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function buildRedactedBackup(data: Omit<PicoBackupBundle, 'schemaVersion' | 'exportedAt'>): PicoBackupBundle {
  const safeConversations = data.conversations.map((conv) => ({
    ...conv,
    summary: redactSensitiveText(conv.summary).sanitized,
    messages: conv.messages.map((m) => ({
      ...m,
      content: redactSensitiveText(m.content).sanitized,
    })),
  }));

  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    conversations: safeConversations,
    notes: data.notes.map((n) => ({ ...n, text: redactSensitiveText(n.text).sanitized })),
    reminders: data.reminders.map((r) => ({ ...r, text: redactSensitiveText(r.text).sanitized })),
    media: data.media,
    learning: data.learning,
    preferences: data.preferences,
  };
}

export function validateBackupJson(rawText: string): PicoBackupBundle {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('The selected file is not valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Backup format is invalid.');
  }
  const obj = parsed as Partial<PicoBackupBundle>;
  if (obj.schemaVersion !== 1 || !Array.isArray(obj.conversations)) {
    throw new Error('Unsupported backup version or missing conversations.');
  }
  return {
    schemaVersion: 1,
    exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : new Date().toISOString(),
    conversations: obj.conversations,
    notes: Array.isArray(obj.notes) ? obj.notes : [],
    reminders: Array.isArray(obj.reminders) ? obj.reminders : [],
    media: Array.isArray(obj.media) ? obj.media : [],
    learning: Array.isArray(obj.learning) ? obj.learning : [],
    preferences:
      obj.preferences && typeof obj.preferences === 'object'
        ? obj.preferences
        : {
            voiceEnabled: true,
            speechRate: 0.95,
            fontSize: 'large',
            backgroundListeningInfoSeen: false,
            saveLearning: true,
          },
  };
}
