import { redactSensitiveText } from './security';
import type {
  LearningApprovalStatus,
  LearningCategory,
  LearningConcept,
  LearningProvenance,
  RiskLevel,
} from './types';

export const LEARNING_SCHEMA_VERSION = 2;

export const LEARNING_CATEGORY_LABELS: Record<LearningCategory, string> = {
  alias: 'Command alias',
  correction: 'User correction',
  preference: 'Learned preference',
  observation: 'Repeated observation',
  procedure: 'Reusable procedure',
};

export const LEARNING_STATUS_LABELS: Record<LearningApprovalStatus, string> = {
  observed: 'Observed',
  proposed: 'Proposed (needs review)',
  approved: 'Approved',
  rejected: 'Rejected',
};

export interface LearningExportBundle {
  bundleType: 'pico-learning-export';
  schemaVersion: number;
  exportedAt: string;
  selectedCategories: LearningCategory[];
  recordCount: number;
  records: LearningConcept[];
  safetyNote: string;
}

export function normalizePhrase(input: string): string {
  return input
    .toLowerCase()
    .replace(/^(hey\s+pico[,\s]*|pico[,\s]*)/, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'my', 'me', 'to', 'for', 'of', 'on', 'in', 'is', 'it', 'please',
  'can', 'you', 'could', 'would', 'i', 'am', 'do', 'from', 'that', 'this', 'with',
]);

export function extractMeaningfulTokens(normalized: string): string[] {
  return normalized
    .split(' ')
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

export function extractSemanticSlots(normalized: string): Record<string, string> {
  const slots: Record<string, string> = {};
  if (/\b(search|find|show|look for|where are|locate)\b/.test(normalized)) slots.action = 'search';
  else if (/\b(call|dial|phone|ring|speak to|talk to)\b/.test(normalized)) slots.action = 'call';
  else if (/\b(open|launch|start|go to)\b/.test(normalized)) slots.action = 'open';
  else if (/\b(turn on|enable|switch on|brighter|louder|increase|raise)\b/.test(normalized)) slots.action = 'increase_or_enable';
  else if (/\b(turn off|disable|switch off|dimmer|quieter|decrease|lower)\b/.test(normalized)) slots.action = 'decrease_or_disable';
  else if (/\b(read|speak|say aloud|explain)\b/.test(normalized)) slots.action = 'read';
  else if (/\b(set|create|wake)\b/.test(normalized)) slots.action = 'schedule';

  if (/\bdownloaded|downloads\b/.test(normalized)) slots.location = 'downloads';
  if (/\b(pictures|photos|images|selfies|gallery)\b/.test(normalized)) slots.target = 'pictures';
  else if (/\b(documents|files|pdf|pdfs|papers)\b/.test(normalized)) slots.target = 'documents';
  else if (/\b(videos|movies|clips)\b/.test(normalized)) slots.target = 'videos';
  else if (/\b(flashlight|torch|lamp)\b/.test(normalized)) slots.target = 'flashlight';
  else if (/\b(volume|sound|audio|speaker|hear)\b/.test(normalized)) slots.target = 'volume';
  else if (/\b(brightness|dim|bright)\b/.test(normalized)) slots.target = 'brightness';
  else if (/\b(alarm|timer|wake)\b/.test(normalized)) slots.target = 'alarm';

  const dateHintMatch = normalized.match(/\b(christmas|easter|birthday|wedding|holiday|vacation|yesterday|today|tomorrow|morning|evening|tonight)\b/);
  if (dateHintMatch) slots.dateHint = dateHintMatch[1];

  return slots;
}

/**
 * Ensures older v1 records loaded from localStorage acquire full v2 metadata
 * without losing any saved history or falsely granting approval authority.
 */
export function migrateLearningRecord(record: LearningConcept): LearningConcept {
  const category: LearningCategory = record.category ?? (record.promoted ? 'procedure' : 'observation');
  const approvalStatus: LearningApprovalStatus =
    record.approvalStatus ?? (record.promoted ? 'proposed' : 'observed');
  const provenance: LearningProvenance = record.provenance ?? 'repeated_observation';
  const createdAt = typeof record.createdAt === 'number' ? record.createdAt : record.updatedAt;

  return {
    ...record,
    category,
    approvalStatus,
    provenance,
    promoted: approvalStatus === 'approved',
    reason:
      record.reason ??
      (provenance === 'repeated_observation'
        ? `Observed ${record.observations} time(s) during local handling`
        : 'Saved learning entry'),
    createdAt,
    usageCount: typeof record.usageCount === 'number' ? record.usageCount : 0,
  };
}

export function getRecordCategory(record: LearningConcept): LearningCategory {
  return record.category ?? (record.promoted ? 'procedure' : 'observation');
}

export function getRecordStatus(record: LearningConcept): LearningApprovalStatus {
  return record.approvalStatus ?? (record.promoted ? 'approved' : 'observed');
}

/**
 * Deduplicated, risk-gated learning store update.
 * Repeated observations move to "proposed" for transparent review — they NEVER
 * automatically become "approved" or grant execution authority.
 * SecurityGuard remains independent of learning.
 */
export function recordObservation(
  existing: LearningConcept[],
  rawInput: string,
  canonicalIntent: string,
  riskLevel: RiskLevel
): LearningConcept[] {
  if (riskLevel === 'critical') return existing;
  const { sanitized } = redactSensitiveText(rawInput);
  const normalized = normalizePhrase(sanitized);
  if (normalized.length < 3) return existing;

  const threshold =
    riskLevel === 'low'
      ? 2
      : riskLevel === 'normal'
        ? 3
        : riskLevel === 'elevated'
          ? 5
          : 8;

  const slots = extractSemanticSlots(normalized);
  const now = Date.now();
  const idx = existing.findIndex(
    (c) => c.normalizedPhrase === normalized && getRecordCategory(c) === 'observation'
  );

  if (idx >= 0) {
    const current = migrateLearningRecord(existing[idx]);
    const nextObs = current.observations + 1;
    const nextConf = Math.min(0.95, Number((current.confidence + 0.14).toFixed(2)));
    const nextStatus: LearningApprovalStatus =
      current.approvalStatus === 'approved' || current.approvalStatus === 'rejected'
        ? current.approvalStatus
        : nextObs >= threshold
          ? 'proposed'
          : 'observed';

    const updated: LearningConcept = {
      ...current,
      canonicalIntent,
      extractedSlots: { ...current.extractedSlots, ...slots },
      observations: nextObs,
      confidence: nextConf,
      approvalStatus: nextStatus,
      promoted: nextStatus === 'approved',
      reason:
        nextStatus === 'proposed'
          ? `Repeated ${nextObs} time(s); proposed for review before reuse`
          : `Repeated ${nextObs} time(s) during local handling`,
      updatedAt: now,
    };
    const copy = [...existing];
    copy[idx] = updated;
    return copy;
  }

  const created: LearningConcept = {
    id: `learn_${now}_${Math.random().toString(36).slice(2, 7)}`,
    normalizedPhrase: normalized,
    canonicalIntent,
    extractedSlots: slots,
    riskLevel,
    observations: 1,
    confidence: 0.45,
    promoted: false,
    category: 'observation',
    approvalStatus: 'observed',
    provenance: 'repeated_observation',
    reason: `First observed locally (${canonicalIntent})`,
    createdAt: now,
    updatedAt: now,
    usageCount: 0,
  };

  return [created, ...existing].slice(0, 200);
}

export function createStructuredLearningRecord(params: {
  category: Exclude<LearningCategory, 'observation'>;
  phrase: string;
  canonicalIntent: string;
  targetValue?: string;
  reason?: string;
  riskLevel?: RiskLevel;
  approveImmediately?: boolean;
}): LearningConcept {
  const { sanitized } = redactSensitiveText(params.phrase);
  const normalized = normalizePhrase(sanitized);
  if (normalized.length < 2) {
    throw new Error('Please enter a phrase of at least 2 characters.');
  }

  const riskLevel: RiskLevel = params.riskLevel === 'critical' ? 'high' : (params.riskLevel ?? 'low');
  const now = Date.now();
  const status: LearningApprovalStatus = params.approveImmediately ? 'approved' : 'proposed';
  const provenance: LearningProvenance =
    params.category === 'correction' ? 'user_correction' : 'user_explicit';

  return {
    id: `learn_${params.category}_${now}_${Math.random().toString(36).slice(2, 7)}`,
    normalizedPhrase: normalized,
    canonicalIntent: params.canonicalIntent.trim() || 'custom_note',
    extractedSlots: extractSemanticSlots(normalized),
    riskLevel,
    observations: 1,
    confidence: params.approveImmediately ? 0.9 : 0.7,
    promoted: status === 'approved',
    category: params.category,
    approvalStatus: status,
    provenance,
    targetValue: params.targetValue ? redactSensitiveText(params.targetValue).sanitized.slice(0, 160) : undefined,
    reason: params.reason?.trim() || `Added as ${LEARNING_CATEGORY_LABELS[params.category].toLowerCase()}`,
    createdAt: now,
    updatedAt: now,
    usageCount: 0,
  };
}

export function setLearningApproval(
  records: LearningConcept[],
  id: string,
  status: LearningApprovalStatus
): LearningConcept[] {
  const now = Date.now();
  return records.map((r) => {
    if (r.id !== id) return r;
    if (r.riskLevel === 'critical' && status === 'approved') return r;
    return {
      ...r,
      approvalStatus: status,
      promoted: status === 'approved',
      updatedAt: now,
      reason:
        status === 'approved'
          ? 'Approved for local offline lookup (still subject to SecurityGuard)'
          : status === 'rejected'
            ? 'Rejected and excluded from offline matching'
            : r.reason,
    };
  });
}

export function deleteLearningByCategories(
  records: LearningConcept[],
  categories: LearningCategory[]
): LearningConcept[] {
  const catSet = new Set(categories);
  return records.filter((r) => !catSet.has(getRecordCategory(r)));
}

/**
 * Matches ONLY explicitly approved records (alias, correction, preference, procedure, or approved observation).
 * Proposed, observed, and rejected entries are never applied automatically.
 */
export function findPromotedMatch(
  concepts: LearningConcept[],
  rawInput: string
): LearningConcept | null {
  const normalized = normalizePhrase(rawInput);
  if (!normalized) return null;

  const approved = concepts.filter(
    (c) => getRecordStatus(c) === 'approved' && c.riskLevel !== 'critical'
  );

  // Exact match takes priority (aliases & corrections first)
  const exactAliasOrCorrection = approved.find(
    (c) =>
      c.normalizedPhrase === normalized &&
      (getRecordCategory(c) === 'alias' || getRecordCategory(c) === 'correction')
  );
  if (exactAliasOrCorrection) return exactAliasOrCorrection;

  const exact = approved.find((c) => c.normalizedPhrase === normalized);
  if (exact) return exact;

  const slots = extractSemanticSlots(normalized);
  if (!slots.action || !slots.target) return null;

  return (
    approved.find(
      (c) =>
        c.extractedSlots.action === slots.action &&
        c.extractedSlots.target === slots.target &&
        (!slots.location || c.extractedSlots.location === slots.location)
    ) ?? null
  );
}

/**
 * Versioned, redacted Learning Data Export — strictly separate from Application Source ZIP export.
 */
export function buildLearningExportBundle(
  records: LearningConcept[],
  selectedCategories: LearningCategory[]
): LearningExportBundle {
  const catSet = new Set(selectedCategories);
  const filtered = records
    .map(migrateLearningRecord)
    .filter((r) => catSet.has(getRecordCategory(r)))
    .map((r) => ({
      ...r,
      normalizedPhrase: redactSensitiveText(r.normalizedPhrase).sanitized,
      targetValue: r.targetValue ? redactSensitiveText(r.targetValue).sanitized : undefined,
      reason: r.reason ? redactSensitiveText(r.reason).sanitized : undefined,
    }));

  return {
    bundleType: 'pico-learning-export',
    schemaVersion: LEARNING_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    selectedCategories,
    recordCount: filtered.length,
    records: filtered,
    safetyNote:
      'Learning export only (separate from app source ZIP). On import, every entry is set to "proposed" and requires explicit review before use. Imported records never bypass SecurityGuard.',
  };
}

const VALID_CATEGORIES = new Set<LearningCategory>([
  'alias',
  'correction',
  'preference',
  'observation',
  'procedure',
]);

const VALID_RISKS = new Set<RiskLevel>(['low', 'normal', 'elevated', 'high', 'critical']);

export function validateLearningExportBundle(rawText: string): LearningConcept[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('The selected learning file is not valid JSON.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid learning export file structure.');
  }

  const obj = parsed as Partial<LearningExportBundle>;
  if (obj.bundleType !== 'pico-learning-export' || !Array.isArray(obj.records)) {
    throw new Error('This file is not a recognized PICO learning export bundle.');
  }
  if (typeof obj.schemaVersion !== 'number' || obj.schemaVersion < 1 || obj.schemaVersion > LEARNING_SCHEMA_VERSION) {
    throw new Error(`Unsupported learning export schema version (${String(obj.schemaVersion)}).`);
  }

  const now = Date.now();
  const sanitizedRecords: LearningConcept[] = [];

  for (const item of obj.records.slice(0, 200)) {
    if (!item || typeof item !== 'object') continue;
    const rawPhrase = typeof item.normalizedPhrase === 'string' ? item.normalizedPhrase : '';
    const normalized = normalizePhrase(redactSensitiveText(rawPhrase).sanitized);
    if (normalized.length < 2) continue;

    const category: LearningCategory =
      typeof item.category === 'string' && VALID_CATEGORIES.has(item.category as LearningCategory)
        ? (item.category as LearningCategory)
        : 'observation';
    const rawRisk = typeof item.riskLevel === 'string' && VALID_RISKS.has(item.riskLevel as RiskLevel)
      ? (item.riskLevel as RiskLevel)
      : 'normal';
    // Never import critical-risk automated records
    if (rawRisk === 'critical') continue;

    sanitizedRecords.push({
      id: `learn_imp_${now}_${Math.random().toString(36).slice(2, 7)}`,
      normalizedPhrase: normalized,
      canonicalIntent:
        typeof item.canonicalIntent === 'string' && item.canonicalIntent.trim()
          ? item.canonicalIntent.trim().slice(0, 64)
          : 'custom_note',
      extractedSlots: extractSemanticSlots(normalized),
      riskLevel: rawRisk,
      observations: typeof item.observations === 'number' && item.observations >= 1 ? Math.floor(item.observations) : 1,
      confidence: typeof item.confidence === 'number' ? Math.max(0.1, Math.min(0.95, item.confidence)) : 0.5,
      // Imported learning MUST NEVER auto-execute or auto-approve!
      promoted: false,
      approvalStatus: 'proposed',
      category,
      provenance: 'imported_bundle',
      targetValue:
        typeof item.targetValue === 'string'
          ? redactSensitiveText(item.targetValue).sanitized.slice(0, 160)
          : undefined,
      reason: 'Imported from learning bundle — awaiting your review',
      createdAt: now,
      updatedAt: now,
      usageCount: 0,
    });
  }

  return sanitizedRecords;
}
