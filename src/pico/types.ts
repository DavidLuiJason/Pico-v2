import type { MessageAwarenessConfig } from './messageIntelligence';

export type RiskLevel = 'low' | 'normal' | 'elevated' | 'high' | 'critical';

export type ExecutionLifecycleState =
  | 'requested'
  | 'approved'
  | 'started'
  | 'completed'
  | 'failed'
  | 'unverified';

export type VerificationStatus =
  | 'NOT IMPLEMENTED'
  | 'IMPLEMENTED — NOT TESTED'
  | 'PARTIALLY IMPLEMENTED'
  | 'ISOLATED TEST PASSED'
  | 'ANDROID DEVICE TEST PASSED'
  | 'VERIFIED AND ACCEPTED'
  | 'BLOCKED BY PLATFORM OR ENVIRONMENT';

export type ExecutionSource = 'local' | 'gemini' | 'android-bridge-info' | 'security';

export interface ProposedAction {
  actionId: string;
  arguments: Record<string, string>;
  userFacingSummary: string;
  riskLevel: RiskLevel;
}

export interface GroundedSource {
  url: string;
  title?: string;
}

export interface ChatAttachment {
  assetId: string;
  name: string;
  category: 'image' | 'video' | 'audio' | 'document' | 'archive' | 'other';
  mimeType: string;
  sizeBytes: number;
  previewDataUrl?: string;
  extractedText?: string;
  summaryNote?: string;
}

export type MessageInputSource = 'typed' | 'live_voice' | 'dictation';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  source: ExecutionSource;
  inputSource?: MessageInputSource;
  voiceSessionId?: string;
  createdAt: number;
  pendingAction?: ProposedAction;
  actionState?: 'pending' | 'confirmed' | 'cancelled';
  telHref?: string;
  sources?: GroundedSource[];
  attachments?: ChatAttachment[];
}

export interface Conversation {
  id: string;
  title: string;
  summary: string;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
}

export interface NoteRecord {
  id: string;
  text: string;
  createdAt: number;
}

export interface ReminderRecord {
  id: string;
  text: string;
  whenLabel: string;
  done: boolean;
  createdAt: number;
}

export interface MediaAsset {
  assetId: string; // PICO_MEDIA_000001
  name: string;
  mediaType: 'image' | 'text' | 'document' | 'video' | 'other';
  mimeType: string;
  sizeBytes: number;
  description: string;
  tags: string[];
  textContent?: string;
  previewDataUrl?: string;
  conversationId?: string;
  createdAt: number;
}

export type LearningCategory =
  | 'alias'
  | 'correction'
  | 'preference'
  | 'observation'
  | 'procedure';

export type LearningApprovalStatus = 'observed' | 'proposed' | 'approved' | 'rejected';

export type LearningProvenance =
  | 'user_explicit'
  | 'repeated_observation'
  | 'user_correction'
  | 'imported_bundle';

export interface LearningConcept {
  id: string;
  normalizedPhrase: string;
  canonicalIntent: string;
  extractedSlots: Record<string, string>;
  riskLevel: RiskLevel;
  observations: number;
  confidence: number;
  promoted: boolean;
  updatedAt: number;
  category?: LearningCategory;
  approvalStatus?: LearningApprovalStatus;
  provenance?: LearningProvenance;
  targetValue?: string;
  reason?: string;
  createdAt?: number;
  usageCount?: number;
}

export interface AuditEntry {
  id: string;
  timestamp: number;
  category: string;
  riskLevel: RiskLevel;
  summary: string;
  outcome: string;
}

export interface UserPreferences {
  voiceEnabled: boolean;
  speechRate: number;
  fontSize: 'normal' | 'large' | 'xlarge';
  backgroundListeningInfoSeen: boolean;
  saveLearning: boolean;
  preferredVoiceName?: string;
  messageAwareness?: MessageAwarenessConfig;
}

export type ActiveView = 'chat' | 'history' | 'files' | 'settings' | 'help' | 'developer';
export type SettingsTab = 'voice' | 'messages' | 'display' | 'learning' | 'security' | 'android';
