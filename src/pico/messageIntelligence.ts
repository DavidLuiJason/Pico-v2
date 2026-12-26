/**
 * Pure, local-only Message Intelligence, Transaction Verification, and
 * Background Message Awareness decision engine for PICO.
 *
 * Strictly zero-cost and privacy-first:
 *  - Never uploads message contents to external AI providers.
 *  - Never fabricates SMS history in a web browser where Android SMS providers do not exist.
 *  - Mirrors the native Android Kotlin implementation 1:1 for deterministic isolated testing.
 */

export type MessageDirection = 'incoming' | 'outgoing' | 'unknown';
export type MessageSource = 'sms_provider' | 'notification_listener' | 'local_saved' | 'unknown';

export interface PhoneMessageRecord {
  id: string;
  source: MessageSource;
  direction: MessageDirection;
  senderName: string;
  senderAddress: string;
  appPackage?: string;
  appLabel?: string;
  body: string;
  timestampMs: number;
  isRead: boolean | null;
}

export interface MessageSearchQuery {
  senderQuery?: string;
  phoneNumberQuery?: string;
  keyword?: string;
  amountQuery?: string;
  providerQuery?: string;
  startTimeMs?: number;
  endTimeMs?: number;
  direction?: MessageDirection;
  unreadOnly: boolean;
  mostRecentOnly: boolean;
  limit: number;
}

export type TransactionEvidenceStage =
  | 'initiated_only'
  | 'transaction_completed'
  | 'recipient_received_confirmed'
  | 'inconclusive_or_missing';

export interface TransactionVerificationReport {
  topic: string;
  stage: TransactionEvidenceStage;
  summary: string;
  whatWasFound: string[];
  whatRemainsUnverified: string;
  references: string[];
  amounts: string[];
  evidenceMessages: PhoneMessageRecord[];
}

export type MessageAwarenessMode =
  | 'off'
  | 'announce_incoming'
  | 'read_all_incoming'
  | 'read_selected_contacts'
  | 'read_selected_apps';

export type ReadAloudDetail = 'sender_only' | 'full_content';

export interface MessageAwarenessConfig {
  mode: MessageAwarenessMode;
  detail: ReadAloudDetail;
  selectedContacts: string[];
  selectedAppPackages: string[];
  excludedContacts: string[];
  excludedAppPackages: string[];
  allowOnLockScreen: boolean;
  suppressWhenRingerSilent: boolean;
  suppressWhenInCall: boolean;
  redactBeforeExternalShare: boolean;
}

export const DEFAULT_MESSAGE_AWARENESS_CONFIG: MessageAwarenessConfig = {
  mode: 'off',
  detail: 'sender_only',
  selectedContacts: [],
  selectedAppPackages: [],
  excludedContacts: [],
  excludedAppPackages: [],
  allowOnLockScreen: false,
  suppressWhenRingerSilent: true,
  suppressWhenInCall: true,
  redactBeforeExternalShare: true,
};

export interface ReadAloudDecision {
  eligible: boolean;
  reason: string;
  spokenText: string;
  senderLabel: string;
}

const NETWORK_HINTS = [
  'mtn', 'airtel', 'vodacom', 'vodafone', 'safaricom', 'mpesa', 'm-pesa',
  'glo', '9mobile', 'digicel', 'flow', 'lime', 't-mobile', 'verizon',
  'at&t', 'orange', 'telecel', 'telkom', 'econet', 'netone', 'cellc',
  'carrier', 'network', 'recharge', 'airtime', 'topup', 'top-up',
];

const REF_REGEX = /\b(?:ref(?:erence)?|txn|tx|trans(?:action)?\s*(?:id|no|num(?:ber)?)|receipt|confirmation\s*(?:code|no|id))\s*[:#-]?\s*([A-Z0-9-]{5,24})\b/gi;
const AMOUNT_REGEX = /(?:\b(?:USD|EUR|GBP|KES|NGN|GHS|ZAR|UGX|TZS|RWF|BWP|XOF|XAF|MWK|ZMW|INR|PHP|CAD|AUD|JMD|TTD|BBD|GYD|SRD|R)\s*\d+(?:[.,]\d{1,2})?\b|[\$\u00A3\u20AC\u20A6\u20B5\u20B9]\s*\d+(?:[.,]\d{1,2})?\b|\b\d+(?:[.,]\d{1,2})?\s*(?:dollars?|pounds?|euros?|shillings?|naira|cedis?|rands?|airtime|credit)\b)/gi;

const RECEIVED_PATTERNS = [
  /\b(?:you have received|you received|credited to your|added to your|topped up|recharge successful.*your (?:account|number|balance)|new (?:airtime|main) balance|bundle activated|has been credited|delivered to you|arrived on your)\b/i,
  /\b(?:airtime|credit|top[- ]?up|data)\b.*\b(?:received|credited|loaded|active|available)\b/i,
];

const COMPLETED_PATTERNS = [
  /\b(?:transaction (?:completed|successful|confirmed)|payment (?:successful|confirmed|complete)|purchase (?:successful|confirmed|complete)|successfully (?:sent|purchased|bought|recharged)|confirmed\.)\b/i,
  /\b(?:receipt|confirmation)\b.*\b(?:paid|sent|bought|completed)\b/i,
];

const INITIATED_PATTERNS = [
  /\b(?:i sent|just sent|sending you|initiated|pending|processing|queued|submitted|trying to send|on the way|will send|have sent)\b/i,
];

function dayRange(nowMs: number, dayOffset: number): [number, number] {
  const d = new Date(nowMs);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + dayOffset);
  const start = d.getTime();
  return [start, start + 86_400_000 - 1];
}

export function parseMessageQuery(rawInput: string, nowMs = Date.now()): MessageSearchQuery {
  const text = rawInput.trim();
  const lower = text.toLowerCase();

  const mostRecentOnly = /\b(most recent|latest|last)\b/.test(lower);
  const unreadOnly = /\bunread\b/.test(lower);
  const direction: MessageDirection | undefined =
    /\b(i sent|sent by me|outgoing|sent to)\b/.test(lower)
      ? 'outgoing'
      : /\b(received|from|incoming|sent me)\b/.test(lower)
        ? 'incoming'
        : undefined;

  let startTimeMs: number | undefined;
  let endTimeMs: number | undefined;
  if (lower.includes('today')) {
    [startTimeMs, endTimeMs] = dayRange(nowMs, 0);
  } else if (lower.includes('yesterday')) {
    [startTimeMs, endTimeMs] = dayRange(nowMs, -1);
  } else if (lower.includes('this week')) {
    startTimeMs = nowMs - 7 * 86_400_000;
    endTimeMs = nowMs;
  }

  const amountMatch = text.match(/(?:[\$\u00A3\u20AC\u20A6\u20B5]|\b(?:usd|eur|gbp|kes|ngn|ghs|zar|jmd|ttd)\s*)\d+(?:[.,]\d{1,2})?/i);
  const senderMatch = text.match(/\b(?:from|by)\s+([a-zA-Z][a-zA-Z0-9 ._-]{1,30}?)(?:\s+(?:about|saying|containing|today|yesterday|on|in|for|with)|[?.!,]|$)/i);
  const rawSender = senderMatch?.[1]?.trim();
  const senderQuery =
    rawSender && !['my', 'the', 'a', 'an', 'anyone', 'someone', 'today', 'yesterday'].includes(rawSender.toLowerCase())
      ? rawSender
      : undefined;

  const phoneMatch = text.match(/\+?\d[\d\s-]{6,15}/);
  const aboutMatch = text.match(/\b(?:about|containing|saying|mentioning|with word|with phrase)\s+["']?([^"'?.!]+?)["']?$/i);
  const inferredKeyword =
    aboutMatch?.[1]?.trim() ||
    (['airtime', 'recharge', 'transaction', 'confirm', 'appointment', 'delivery', 'payment'].find((k) =>
      lower.includes(k)
    ));

  const providerQuery = [
    'mtn', 'airtel', 'vodacom', 'vodafone', 'safaricom', 'digicel', 'flow',
    'lime', 'glo', 'orange', 't-mobile', 'verizon', 'at&t', 'telkom', 'econet',
  ].find((p) => lower.includes(p));

  return {
    senderQuery,
    phoneNumberQuery: phoneMatch?.[0]?.trim(),
    keyword: inferredKeyword,
    amountQuery: amountMatch?.[0]?.trim(),
    providerQuery,
    startTimeMs,
    endTimeMs,
    direction,
    unreadOnly,
    mostRecentOnly,
    limit: mostRecentOnly ? 1 : 10,
  };
}

export function searchMessages(
  records: PhoneMessageRecord[],
  query: MessageSearchQuery
): PhoneMessageRecord[] {
  return records
    .filter((msg) => {
      if (query.direction && msg.direction !== query.direction) return false;
      if (query.unreadOnly && msg.isRead !== false) return false;
      if (query.startTimeMs !== undefined && msg.timestampMs < query.startTimeMs) return false;
      if (query.endTimeMs !== undefined && msg.timestampMs > query.endTimeMs) return false;

      if (query.senderQuery) {
        const s = query.senderQuery.toLowerCase();
        if (
          !msg.senderName.toLowerCase().includes(s) &&
          !msg.senderAddress.toLowerCase().includes(s)
        ) {
          return false;
        }
      }

      if (query.phoneNumberQuery) {
        const target = query.phoneNumberQuery.replace(/\D/g, '');
        const addr = msg.senderAddress.replace(/\D/g, '');
        if (target && !addr.includes(target)) return false;
      }

      if (query.providerQuery) {
        const p = query.providerQuery.toLowerCase();
        const hay = `${msg.senderName} ${msg.senderAddress} ${msg.body}`.toLowerCase();
        if (!hay.includes(p)) return false;
      }

      if (query.keyword) {
        const k = query.keyword.toLowerCase();
        const hay = `${msg.senderName} ${msg.body}`.toLowerCase();
        if (!hay.includes(k)) return false;
      }

      if (query.amountQuery) {
        const digits = query.amountQuery.replace(/[^0-9.]/g, '');
        if (digits && !msg.body.includes(digits)) return false;
      }

      return true;
    })
    .sort((a, b) => b.timestampMs - a.timestampMs)
    .slice(0, query.limit);
}

function isLikelyProvider(msg: PhoneMessageRecord): boolean {
  const hay = `${msg.senderName} ${msg.senderAddress} ${msg.appLabel ?? ''}`.toLowerCase();
  if (NETWORK_HINTS.some((h) => hay.includes(h))) return true;
  return /^\d{3,6}$/.test(msg.senderAddress.trim());
}

export function verifyTransactionEvidence(
  topic: string,
  messages: PhoneMessageRecord[]
): TransactionVerificationReport {
  const normalizedTopic = topic.trim() || 'transaction';
  const topicTerms = normalizedTopic
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !['did', 'the', 'receive', 'received', 'got', 'get', 'my', 'check', 'for', 'was', 'has'].includes(t));

  const relevant = messages
    .filter((msg) => {
      const hay = `${msg.senderName} ${msg.senderAddress} ${msg.body}`.toLowerCase();
      if (topicTerms.length === 0) {
        return (
          NETWORK_HINTS.some((h) => hay.includes(h)) ||
          AMOUNT_REGEX.test(msg.body) ||
          hay.includes('airtime') ||
          hay.includes('transaction') ||
          hay.includes('confirm')
        );
      }
      if (topicTerms.some((t) => hay.includes(t))) return true;
      if (topicTerms.some((t) => t.includes('airtime') || t.includes('credit') || t.includes('top'))) {
        return (
          hay.includes('recharge') ||
          hay.includes('top-up') ||
          hay.includes('topup') ||
          hay.includes('bundle') ||
          hay.includes('balance') ||
          NETWORK_HINTS.some((h) => hay.includes(h))
        );
      }
      return false;
    })
    .sort((a, b) => b.timestampMs - a.timestampMs);

  if (relevant.length === 0) {
    return {
      topic: normalizedTopic,
      stage: 'inconclusive_or_missing',
      summary: `I could not find any messages mentioning ${normalizedTopic}, so I cannot confirm whether it was received.`,
      whatWasFound: [],
      whatRemainsUnverified:
        'No matching provider notification, purchase receipt, or recipient confirmation was found in permitted messages.',
      references: [],
      amounts: [],
      evidenceMessages: [],
    };
  }

  const refs = new Set<string>();
  const amounts = new Set<string>();
  const whatWasFound: string[] = [];
  let hasReceived = false;
  let hasCompleted = false;
  let hasInitiated = false;

  for (const msg of relevant.slice(0, 10)) {
    const provider = isLikelyProvider(msg);
    for (const m of msg.body.matchAll(new RegExp(REF_REGEX.source, 'gi'))) {
      if (m[1]) refs.add(m[1]);
    }
    for (const m of msg.body.matchAll(new RegExp(AMOUNT_REGEX.source, 'gi'))) {
      if (m[0]) amounts.add(m[0].trim());
    }

    const looksReceived = RECEIVED_PATTERNS.some((p) => p.test(msg.body));
    const looksCompleted = COMPLETED_PATTERNS.some((p) => p.test(msg.body));
    const looksInitiated = INITIATED_PATTERNS.some((p) => p.test(msg.body));

    let tag = 'Related message';
    if (looksReceived && provider) {
      hasReceived = true;
      tag = 'Recipient receipt confirmed by provider';
    } else if (looksCompleted) {
      hasCompleted = true;
      tag = 'Transaction completed notice';
    } else if (looksInitiated) {
      hasInitiated = true;
      tag = 'Initiated / sender claim only';
    } else if (looksReceived) {
      hasInitiated = true;
      tag = 'Unverified mention of receipt (not a provider confirmation)';
    }

    const who = msg.senderName || msg.senderAddress || 'Unknown sender';
    const snippet = msg.body.replace(/\s+/g, ' ').trim().slice(0, 120);
    whatWasFound.push(`${tag} — from ${who}: "${snippet}"`);
  }

  const stage: TransactionEvidenceStage = hasReceived
    ? 'recipient_received_confirmed'
    : hasCompleted
      ? 'transaction_completed'
      : hasInitiated
        ? 'initiated_only'
        : 'inconclusive_or_missing';

  let summary: string;
  let whatRemainsUnverified: string;
  switch (stage) {
    case 'recipient_received_confirmed':
      summary = `Yes — I found a provider confirmation indicating the ${normalizedTopic} was received or credited.`;
      whatRemainsUnverified = 'Check your live phone balance directly if the message timestamp looks old.';
      break;
    case 'transaction_completed':
      summary = `A transaction appears completed, but I did NOT find a separate confirmation proving the recipient balance received the ${normalizedTopic}.`;
      whatRemainsUnverified = 'Whether the recipient actually received the benefit remains unverified by provider credit confirmation.';
      break;
    case 'initiated_only':
      summary = `I only found a message stating the ${normalizedTopic} was sent or initiated. That does NOT prove it was received.`;
      whatRemainsUnverified = 'No completed transaction receipt or network-provider credit confirmation was found.';
      break;
    default:
      summary = `I found related messages, but they are inconclusive and do not prove whether the ${normalizedTopic} was received.`;
      whatRemainsUnverified = 'Need a network-provider confirmation, transaction reference, or balance update message.';
  }

  return {
    topic: normalizedTopic,
    stage,
    summary,
    whatWasFound,
    whatRemainsUnverified,
    references: Array.from(refs),
    amounts: Array.from(amounts),
    evidenceMessages: relevant.slice(0, 10),
  };
}

export function evaluateReadAloudEligibility(
  message: PhoneMessageRecord,
  config: MessageAwarenessConfig,
  env: { isDeviceLocked: boolean; isRingerSilent: boolean; isInCall: boolean }
): ReadAloudDecision {
  if (config.mode === 'off') {
    return { eligible: false, reason: 'Background message awareness is turned off.', spokenText: '', senderLabel: '' };
  }

  const sender = message.senderName || message.senderAddress || 'Someone';
  const senderLower = sender.toLowerCase();
  const addrLower = message.senderAddress.toLowerCase();
  const pkgLower = (message.appPackage || '').toLowerCase();

  if (
    config.excludedContacts.some((ex) => {
      const clean = ex.trim().toLowerCase();
      return clean.length > 0 && (senderLower.includes(clean) || addrLower.includes(clean));
    })
  ) {
    return { eligible: false, reason: 'Sender is excluded from read-aloud.', spokenText: '', senderLabel: sender };
  }

  if (
    pkgLower &&
    config.excludedAppPackages.some((ex) => ex.trim().toLowerCase() === pkgLower)
  ) {
    return { eligible: false, reason: 'Application is excluded from read-aloud.', spokenText: '', senderLabel: sender };
  }

  if (config.mode === 'read_selected_contacts') {
    const ok = config.selectedContacts.some((sel) => {
      const clean = sel.trim().toLowerCase();
      return clean.length > 0 && (senderLower.includes(clean) || addrLower.includes(clean));
    });
    if (!ok) {
      return { eligible: false, reason: 'Sender is not in selected contacts.', spokenText: '', senderLabel: sender };
    }
  }

  if (config.mode === 'read_selected_apps') {
    const ok =
      pkgLower.length > 0 &&
      config.selectedAppPackages.some((sel) => sel.trim().toLowerCase() === pkgLower);
    if (!ok) {
      return { eligible: false, reason: 'App is not in selected apps.', spokenText: '', senderLabel: sender };
    }
  }

  if (env.isInCall && config.suppressWhenInCall) {
    return { eligible: false, reason: 'Suppressed while on a phone call.', spokenText: '', senderLabel: sender };
  }
  if (env.isRingerSilent && config.suppressWhenRingerSilent) {
    return { eligible: false, reason: 'Suppressed because device is silent.', spokenText: '', senderLabel: sender };
  }

  const appSuffix = message.appLabel ? ` on ${message.appLabel}` : '';
  const forceSenderOnly = env.isDeviceLocked && !config.allowOnLockScreen;
  const effectiveDetail: ReadAloudDetail =
    config.mode === 'announce_incoming' || forceSenderOnly ? 'sender_only' : config.detail;

  const spokenText =
    effectiveDetail === 'sender_only'
      ? forceSenderOnly
        ? `New message from ${sender}${appSuffix}. Unlock your phone to hear the message.`
        : `New message from ${sender}${appSuffix}.`
      : `Message from ${sender}${appSuffix}: ${message.body.replace(/\s+/g, ' ').trim().slice(0, 320)}`;

  return {
    eligible: true,
    reason: forceSenderOnly ? 'Eligible (sender only due to lock-screen privacy)' : 'Eligible',
    spokenText,
    senderLabel: sender,
  };
}

export function checkAndRecordNotificationDuplicate(
  seen: Map<string, number>,
  message: PhoneMessageRecord,
  nowMs = Date.now()
): boolean {
  for (const [k, ts] of seen.entries()) {
    if (nowMs - ts > 600_000) seen.delete(k);
  }
  const key = `${message.appPackage || ''}|${message.senderAddress}|${message.body.trim().slice(0, 120)}`;
  if (seen.has(key)) return true;
  seen.set(key, nowMs);
  return false;
}
