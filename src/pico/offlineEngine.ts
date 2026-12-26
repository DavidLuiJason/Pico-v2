import { evaluateSafeMath, formatMathResult, tryUnitConversion } from './mathParser';
import {
  extractMeaningfulTokens,
  extractSemanticSlots,
  findPromotedMatch,
  normalizePhrase,
} from './learningEngine';
import { ACTION_REGISTRY, isCriticalRequest } from './security';
import { DEFAULT_MESSAGE_AWARENESS_CONFIG, type MessageAwarenessConfig } from './messageIntelligence';
import { formatDeviceSettingExplanation, matchDeviceSetting } from './settingsIntelligence';
import type {
  ExecutionSource,
  LearningConcept,
  MediaAsset,
  NoteRecord,
  ProposedAction,
  ReminderRecord,
  UserPreferences,
} from './types';

export interface OfflineContext {
  notes: NoteRecord[];
  reminders: ReminderRecord[];
  media: MediaAsset[];
  concepts: LearningConcept[];
  prefs?: UserPreferences;
}

export interface OfflineResult {
  handled: boolean;
  reply?: string;
  source?: ExecutionSource;
  intentId?: string;
  newNote?: string;
  newReminder?: { text: string; whenLabel: string };
  pendingAction?: ProposedAction;
  openView?: 'files' | 'history' | 'settings' | 'help';
  telHref?: string;
  prefsPatch?: Partial<UserPreferences>;
  readAloudAction?: 'stop' | 'repeat';
}

const SEARCH_NOISE = new Set([
  'find', 'search', 'show', 'open', 'locate', 'where', 'are', 'pictures', 'photos',
  'images', 'documents', 'files', 'downloads', 'downloaded', 'videos', 'notes', 'all', 'saved',
]);

function extractAlarmTime(text: string): { hour?: number; minute?: number; label: string } {
  const timeMatch = text.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/);
  if (timeMatch) {
    let hour = Number(timeMatch[1]);
    const minute = timeMatch[2] ? Number(timeMatch[2]) : 0;
    const ampm = timeMatch[3];
    if (ampm === 'pm' && hour < 12) hour += 12;
    if (ampm === 'am' && hour === 12) hour = 0;
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      const dayPart = text.includes('tomorrow') ? 'tomorrow' : 'next occurrence';
      return { hour, minute, label: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')} (${dayPart})` };
    }
  }
  if (text.includes('tomorrow morning') || text.includes('morning')) {
    return { hour: 7, minute: 0, label: 'tomorrow morning (suggested 7:00 AM)' };
  }
  if (text.includes('evening') || text.includes('tonight')) {
    return { hour: 19, minute: 0, label: 'this evening (suggested 7:00 PM)' };
  }
  return { label: 'when you choose a time' };
}

/**
 * Local-first natural-language intelligence engine.
 * Combines deterministic parsing, semantic intent scoring, slot extraction,
 * and promoted learned procedures before ever contacting Gemini.
 */
export function runOfflineIntelligence(
  rawInput: string,
  ctx: OfflineContext
): OfflineResult {
  const trimmed = rawInput.trim();
  const text = normalizePhrase(trimmed);
  const slots = extractSemanticSlots(text);
  const tokens = extractMeaningfulTokens(text);

  // 1. Critical security boundary — always enforced locally.
  if (isCriticalRequest(trimmed)) {
    return {
      handled: true,
      source: 'security',
      intentId: 'critical_blocked',
      reply:
        'For your safety, I do not handle banking, payments, passwords, or security codes automatically. Please open that app yourself and complete it directly.',
    };
  }

  // 1b. Honest zero-cost image-generation boundary (never confuse text generation with image generation)
  if (
    /\b(generate|create|draw|paint|make|render|design|produce)\s+(?:me\s+)?(?:an?\s+|the\s+)?(?:new\s+)?(?:ai\s+)?(?:image|picture|photo|illustration|artwork|drawing|logo|wallpaper|poster)\b/i.test(
      text
    ) &&
    !/\b(describe|explain|analyze|analyse|inspect|read|check|what is in|about this|from this)\b/i.test(
      text
    )
  ) {
    return {
      handled: true,
      source: 'local',
      intentId: 'image_generation_unavailable',
      reply:
        'Image generation is not available under PICO\'s zero-cost requirement. All Gemini image-generation models require a paid API key, and PICO will not enable billing or pretend a text description is a generated image. You can still attach photos with the + button for image analysis.',
    };
  }

  // 2. Unit conversion
  const converted = tryUnitConversion(text);
  if (converted) {
    return { handled: true, source: 'local', intentId: 'unit_convert', reply: converted };
  }

  // 3. Safe local calculator
  const calcCandidate = trimmed
    .replace(/^(?:hey\s+pico[,\s]*|pico[,\s]*)/i, '')
    .replace(/^(?:calculate|compute|what is|how much is|math)\s+/i, '')
    .replace(/\bplus\b/gi, '+')
    .replace(/\bminus\b/gi, '-')
    .replace(/\b(?:times|multiplied by)\b/gi, '*')
    .replace(/\bdivided by\b/gi, '/')
    .replace(/\?+$/, '')
    .trim();

  if (/^[0-9.+\-*/()×÷\s]+$/.test(calcCandidate) && /[+\-*/×÷]/.test(calcCandidate)) {
    try {
      const value = evaluateSafeMath(calcCandidate);
      return {
        handled: true,
        source: 'local',
        intentId: 'calculate',
        reply: `${calcCandidate} = ${formatMathResult(value)}`,
      };
    } catch (err) {
      return {
        handled: true,
        source: 'local',
        intentId: 'calculate',
        reply: `I could not calculate that: ${err instanceof Error ? err.message : 'invalid expression'}.`,
      };
    }
  }

  // 4. Date & time
  if (/\b(what time|current time|time is it|what day|today s date|what date|tell me the time)\b/.test(text)) {
    const now = new Date();
    const formattedTime = now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const formattedDate = now.toLocaleDateString([], {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    });
    return {
      handled: true,
      source: 'local',
      intentId: 'time_info',
      reply: `It is ${formattedTime} on ${formattedDate}.`,
    };
  }

  // 5. Save a note locally
  const noteMatch = trimmed.match(
    /^(?:hey\s+pico[,\s]*|pico[,\s]*)?(?:take a note|save a note|write down|note that|remember that)\s*[:,-]?\s*(.+)$/i
  );
  if (noteMatch && noteMatch[1].trim()) {
    const noteText = noteMatch[1].trim();
    return {
      handled: true,
      source: 'local',
      intentId: 'save_note',
      newNote: noteText,
      reply: `I saved that note for you: "${noteText}".`,
    };
  }

  // 6. List / read saved notes or reminders
  if (/\b(notes|reminders)\b/.test(text) && /\b(read|show|list|find|what are|check|open)\b/.test(text)) {
    if (text.includes('reminder')) {
      if (ctx.reminders.length === 0) {
        return {
          handled: true,
          source: 'local',
          intentId: 'search_local_files',
          reply: 'You do not have any reminders saved yet. Say "Remind me to…" to add one.',
        };
      }
      const list = ctx.reminders.slice(0, 5).map((r) => `• ${r.text}${r.done ? ' (done)' : ''}`).join('\n');
      return {
        handled: true,
        source: 'local',
        intentId: 'search_local_files',
        openView: 'files',
        reply: `Here are your saved reminders:\n${list}`,
      };
    }

    if (ctx.notes.length === 0) {
      return {
        handled: true,
        source: 'local',
        intentId: 'search_local_files',
        reply: 'You do not have any saved notes yet. Say "Take a note…" to save one.',
      };
    }
    const list = ctx.notes.slice(0, 5).map((n) => `• ${n.text}`).join('\n');
    return {
      handled: true,
      source: 'local',
      intentId: 'search_local_files',
      openView: 'files',
      reply: `Here are your saved notes:\n${list}`,
    };
  }

  // 7. Add a reminder locally
  const remMatch = trimmed.match(/^(?:hey\s+pico[,\s]*|pico[,\s]*)?remind me(?: to)?\s+(.+)$/i);
  if (remMatch && remMatch[1].trim()) {
    const remText = remMatch[1].trim();
    return {
      handled: true,
      source: 'local',
      intentId: 'add_reminder',
      newReminder: { text: remText, whenLabel: 'Saved locally' },
      reply: `I added a reminder: "${remText}". It is saved in My files and media. On the Android app, background reminders also notify you via WorkManager.`,
    };
  }

  // 8. Alarm & Timer (handles "set an alarm for tomorrow morning", "wake me up at 7", "timer for 5 minutes")
  if (/\b(alarm|wake me up|timer)\b/.test(text)) {
    const timerMatch = text.match(/timer\s+(?:for\s+)?(\d+)\s*(second|seconds|minute|minutes|hour|hours)/);
    if (timerMatch) {
      return {
        handled: true,
        source: 'android-bridge-info',
        intentId: 'set_alarm',
        reply: `I understood you want a timer for ${timerMatch[1]} ${timerMatch[2]}. Web browsers cannot run system alarms reliably in the background. On the native Android PICO app, this opens your Clock app using AlarmClock.ACTION_SET_TIMER.`,
      };
    }
    const parsed = extractAlarmTime(text);
    return {
      handled: true,
      source: 'android-bridge-info',
      intentId: 'set_alarm',
      reply: `I understood you want to set an alarm for ${parsed.label}. Web browsers cannot register system alarms directly. On the native Android PICO app, this launches your Clock app via AlarmClock.ACTION_SET_ALARM.`,
    };
  }

  // 9. Search files, pictures, videos, documents (extracts keyword constraints like "Christmas"!)
  if (
    (slots.action === 'search' || /\b(find|search|show|open|where are|locate)\b/.test(text)) &&
    /\b(pictures|photos|images|videos|documents|files|downloads|downloaded|pdf)\b/.test(text)
  ) {
    const wantImages = /\b(pictures|photos|images)\b/.test(text);
    const wantVideos = /\b(videos|clips)\b/.test(text);
    const keywords = tokens.filter((t) => !SEARCH_NOISE.has(t));

    const categoryMatches = ctx.media.filter((m) => {
      if (wantImages) return m.mediaType === 'image';
      if (wantVideos) return m.mediaType === 'video';
      return m.mediaType === 'document' || m.mediaType === 'text' || m.mediaType === 'other';
    });

    const filtered =
      keywords.length > 0
        ? categoryMatches.filter((m) => {
            const hay = `${m.name} ${m.description} ${m.tags.join(' ')}`.toLowerCase();
            return keywords.every((kw) => hay.includes(kw));
          })
        : categoryMatches;

    const categoryLabel = wantImages ? 'pictures' : wantVideos ? 'videos' : 'documents';
    const querySuffix = keywords.length > 0 ? ` matching "${keywords.join(' ')}"` : '';

    if (filtered.length === 0) {
      return {
        handled: true,
        source: 'local',
        intentId: 'search_local_files',
        openView: 'files',
        reply: `I did not find any saved ${categoryLabel}${querySuffix} in your library yet. You can add files inside My files and media.`,
      };
    }

    const summary = filtered.slice(0, 5).map((m) => `• ${m.name} (${m.assetId})`).join('\n');
    return {
      handled: true,
      source: 'local',
      intentId: 'search_local_files',
      openView: 'files',
      reply: `I found ${filtered.length} ${categoryLabel}${querySuffix}:\n${summary}`,
    };
  }

  // 10. Volume paraphrases ("turn the sound up", "make it louder", "I can barely hear anything", "too loud")
  const wantsVolumeUp =
    /\b(louder|barely hear|can t hear|cannot hear|hard to hear|turn up|increase|raise|boost)\b/.test(text) &&
    (/\b(volume|sound|audio|speaker|hear|it)\b/.test(text) || /\b(barely hear|can t hear|cannot hear|louder)\b/.test(text));
  const wantsVolumeDown =
    /\b(quieter|softer|too loud|turn down|lower|decrease|reduce)\b/.test(text) &&
    (/\b(volume|sound|audio|speaker|it)\b/.test(text) || /\b(too loud|quieter)\b/.test(text));
  const wantsMute = /\b(mute|silence the phone|no sound)\b/.test(text);

  if (wantsMute || wantsVolumeUp || wantsVolumeDown || /\b(volume|sound)\b/.test(text)) {
    const dir = wantsMute ? 'mute' : wantsVolumeDown ? 'turn down' : 'turn up';
    return {
      handled: true,
      source: 'android-bridge-info',
      intentId: 'volume_adjust',
      reply: `I understood you want to ${dir} the volume. Browsers cannot adjust your phone's hardware volume, so this runs locally offline through AudioManager in the native Android PICO app.`,
    };
  }

  // 11. Brightness paraphrases ("screen is too dim", "make screen brighter")
  if (/\b(brightness|too dim|too dark|too bright|brighter|dimmer)\b/.test(text)) {
    const dir = /\b(dimmer|too bright|lower|down)\b/.test(text) ? 'lower' : 'increase';
    return {
      handled: true,
      source: 'android-bridge-info',
      intentId: 'brightness_adjust',
      reply: `I understood you want to ${dir} screen brightness. Web browsers cannot change phone brightness directly; on the native Android PICO app this uses Display Settings or Settings.System.SCREEN_BRIGHTNESS with your permission.`,
    };
  }

  // 12. Flashlight / torch
  if (/\b(flashlight|torch)\b/.test(text)) {
    const turnOff = /\b(off|stop|disable|shut|close)\b/.test(text);
    return {
      handled: true,
      source: 'android-bridge-info',
      intentId: 'flashlight_toggle',
      reply: `I understood you want to turn the flashlight ${turnOff ? 'off' : 'on'}. Because this preview runs in a web browser, it cannot control your camera flash directly. On the native Android PICO app, this uses CameraManager with your Camera permission.`,
    };
  }

  // 13. Battery & Device Info
  if (/\b(battery|charge level|charging)\b/.test(text)) {
    return {
      handled: true,
      source: 'android-bridge-info',
      intentId: 'battery_info',
      reply:
        'To protect privacy, web browsers do not reliably share battery details. On the native Android PICO app, this reads your real battery level and charging status offline via BatteryManager.',
    };
  }

  if (/\b(device info|phone info|what device|my connection|am i online)\b/.test(text)) {
    const onlineText = typeof navigator !== 'undefined' && navigator.onLine ? 'online' : 'offline';
    const lang = typeof navigator !== 'undefined' ? navigator.language : 'unknown';
    return {
      handled: true,
      source: 'local',
      intentId: 'device_info',
      reply: `You are currently using PICO in a web browser (${onlineText}, language ${lang}). Hardware details like RAM, storage, and battery are read directly on the native Android app.`,
    };
  }

  // 14. Screen help / reading ("I don't understand what I'm looking at", "read this page", "explain my screen")
  if (
    /\b(read this page|read screen|what is on my screen|explain my screen|describe screen|what am i looking at|do not understand what i am looking at|don t understand what i m looking at|help me understand this screen)\b/.test(
      text
    )
  ) {
    return {
      handled: true,
      source: 'android-bridge-info',
      intentId: 'read_screen_text',
      reply:
        'I understood you need help reading or understanding what is on your screen. On the native Android PICO app, PICO reads visible non-sensitive text through your authorized AccessibilityService (and blocks password or banking screens automatically). Here in the browser preview, you can paste or upload text inside My files and media to have me read it aloud offline.',
    };
  }

  // 15. Call / Dial paraphrases
  const callMatch = text.match(/^(?:call|dial|phone|ring|speak to|talk to|i want to speak to|i want to call)\s+(.+)$/);
  if (callMatch) {
    const target = callMatch[1].trim();
    const digitsOnly = target.replace(/[^0-9+]/g, '');
    const isPhoneNumber = digitsOnly.length >= 6;
    return {
      handled: true,
      source: 'android-bridge-info',
      intentId: 'lookup_contact',
      telHref: isPhoneNumber ? `tel:${digitsOnly}` : undefined,
      pendingAction: {
        actionId: 'lookup_contact',
        arguments: { query: target },
        userFacingSummary: `Open the phone dialer for ${target}`,
        riskLevel: 'elevated',
      },
      reply: isPhoneNumber
        ? `I prepared a call to ${digitsOnly}. Confirm below to open your phone dialer.`
        : `I understood you want to call ${target}. A browser cannot read your private phone contacts. On the native Android app, PICO searches Contacts with permission and opens the dialer for you to confirm.`,
    };
  }

  // 16. Open app or internal view
  const openMatch = text.match(/^(?:open|launch|start|go to)\s+(.+)$/);
  if (openMatch) {
    const appName = openMatch[1].trim();
    if (appName.includes('file') || appName.includes('media') || appName.includes('photo') || appName.includes('reader')) {
      return { handled: true, source: 'local', intentId: 'search_local_files', openView: 'files', reply: 'Opening your files and media library.' };
    }
    if (appName.includes('history')) {
      return { handled: true, source: 'local', intentId: 'open_app', openView: 'history', reply: 'Opening conversation history.' };
    }
    if (appName.includes('setting')) {
      return { handled: true, source: 'local', intentId: 'open_app', openView: 'settings', reply: 'Opening Settings.' };
    }
    if (appName.includes('help')) {
      return { handled: true, source: 'local', intentId: 'open_app', openView: 'help', reply: 'Opening Help.' };
    }
    return {
      handled: true,
      source: 'android-bridge-info',
      intentId: 'open_app',
      reply: `I understood you want to open "${appName}". Web browsers cannot launch other installed phone apps. In the native Android PICO app, this looks up "${appName}" locally through PackageManager and launches it.`,
    };
  }

  // 17. Connectivity settings
  if (/\b(mobile data|cellular|wifi|wi fi|bluetooth)\b/.test(text)) {
    const isMobileData = /mobile data|cellular/.test(text);
    return {
      handled: true,
      source: 'android-bridge-info',
      intentId: 'open_connectivity_settings',
      reply: isMobileData
        ? 'Modern versions of Android do not allow ordinary apps to toggle mobile data directly. On the native Android PICO app, PICO opens the system Internet panel so you can switch it with one tap.'
        : 'Web browsers cannot open Android Wi-Fi or Bluetooth panels directly. On the native Android PICO app, this opens the exact settings panel for you.',
    };
  }

  // 18. Message draft (elevated risk — requires confirmation)
  if (/\b(send a message|help me send a message|send text|message my|text my)\b/.test(text)) {
    return {
      handled: true,
      source: 'android-bridge-info',
      intentId: 'send_message_draft',
      pendingAction: {
        actionId: 'send_message_draft',
        arguments: { request: trimmed },
        userFacingSummary: 'Prepare a message draft for your review',
        riskLevel: 'elevated',
      },
      reply:
        'Sending messages affects other people, so I always ask before preparing or sending anything. Confirm below if you would like to proceed.',
    };
  }

  // 18b. Read-aloud playback controls
  if (/\b(stop reading|be quiet|silence reading)\b/.test(text)) {
    return { handled: true, source: 'local', intentId: 'message_read_aloud_stop', readAloudAction: 'stop', reply: 'Stopped reading aloud.' };
  }
  if (/\b(read that again|repeat message|say that again|repeat that)\b/.test(text)) {
    return { handled: true, source: 'local', intentId: 'message_read_aloud_repeat', readAloudAction: 'repeat', reply: 'Repeating the last response.' };
  }
  if (/\b(skip this message|skip message|who sent it|who sent that|read the next message|next message)\b/.test(text)) {
    return {
      handled: true,
      source: 'android-bridge-info',
      intentId: 'message_read_aloud_control',
      reply: 'Live incoming notification queues run inside the native Android PICO app with Notification Listener access. Browser tabs cannot access phone SMS or notification queues.',
    };
  }

  // 18c. Chat-driven settings & voice preferences
  const currentAwareness: MessageAwarenessConfig = {
    ...DEFAULT_MESSAGE_AWARENESS_CONFIG,
    ...(ctx.prefs?.messageAwareness ?? {}),
  };
  if (/\b(read all (?:my )?incoming messages(?: aloud)?|enable message read[- ]?aloud|turn on message read[- ]?aloud|enable read[- ]?aloud)\b/.test(text)) {
    const nextAwareness: MessageAwarenessConfig = { ...currentAwareness, mode: 'read_all_incoming', detail: 'full_content' };
    return {
      handled: true,
      source: 'local',
      intentId: 'configure_message_awareness',
      prefsPatch: { voiceEnabled: true, messageAwareness: nextAwareness },
      reply:
        'Saved your preference: Read all incoming messages aloud (full content). On Android, you will also need to enable Notification Access in Settings before PICO can hear incoming notifications. Messages stay strictly on-device and are never uploaded silently.',
    };
  }
  if (/\b(announce incoming messages|announce sender only|sender only)\b/.test(text)) {
    const nextAwareness: MessageAwarenessConfig = { ...currentAwareness, mode: 'announce_incoming', detail: 'sender_only' };
    return {
      handled: true,
      source: 'local',
      intentId: 'configure_message_awareness',
      prefsPatch: { messageAwareness: nextAwareness },
      reply: 'Saved and verified: Incoming messages will announce the sender only.',
    };
  }
  if (/\b(disable read[- ]?aloud|turn off read[- ]?aloud|stop reading incoming messages|message awareness off)\b/.test(text)) {
    const nextAwareness: MessageAwarenessConfig = { ...currentAwareness, mode: 'off' };
    return {
      handled: true,
      source: 'local',
      intentId: 'configure_message_awareness',
      readAloudAction: 'stop',
      prefsPatch: { voiceEnabled: false, messageAwareness: nextAwareness },
      reply: 'Disabled and verified: Read-aloud and background message awareness are now OFF.',
    };
  }
  if (/\b(disable background listening|stop background listening|turn off wake word)\b/.test(text)) {
    return {
      handled: true,
      source: 'local',
      intentId: 'configure_voice_settings',
      reply: 'Background wake-word listening is disabled (and always off in this browser preview).',
    };
  }
  const speedMatch = rawInput.match(/\b(?:speech speed|reading speed|speaking speed|voice speed)\s*(?:to)?\s*(\d+(?:\.\d+)?)\b/i);
  if (speedMatch) {
    const clamped = Math.min(1.25, Math.max(0.75, Number(speedMatch[1])));
    return {
      handled: true,
      source: 'local',
      intentId: 'configure_voice_settings',
      prefsPatch: { speechRate: clamped },
      reply: `Saved and verified speaking speed at ${clamped.toFixed(2)}×.`,
    };
  }
  if (/\b(show (?:my )?(?:current )?voice settings|what are my voice settings|my voice preferences)\b/.test(text)) {
    const p = ctx.prefs;
    return {
      handled: true,
      source: 'local',
      intentId: 'configure_voice_settings',
      reply:
        `Current saved voice settings:\n` +
        `• Read replies aloud: ${p?.voiceEnabled ? 'On' : 'Off'}\n` +
        `• Speaking speed: ${(p?.speechRate ?? 0.95).toFixed(2)}×\n` +
        `• Preferred voice: ${p?.preferredVoiceName || 'Default device voice'}\n` +
        `• Background message awareness: ${currentAwareness.mode} (${currentAwareness.detail})\n` +
        `• Lock-screen reading: ${currentAwareness.allowOnLockScreen ? 'Allowed' : 'Protected (sender only)'}`,
    };
  }

  // 18d. Transaction / airtime verification & message search honesty (browser cannot read SMS)
  if (/\b(did i receive|have i received|verify .* airtime|verify .* transaction|confirm .* airtime|check .* airtime|airtime confirmation)\b/.test(text)) {
    return {
      handled: true,
      source: 'android-bridge-info',
      intentId: 'verify_transaction',
      reply:
        'I cannot verify whether airtime or a transaction was received from a web browser because browsers cannot read Android SMS messages or carrier notifications. ' +
        'On the native Android PICO app (with optional READ_SMS permission), PICO checks local messages strictly on-device and separates: (1) initiated/sender claim, (2) completed transaction, (3) provider-confirmed receipt, and (4) inconclusive/missing evidence.',
    };
  }
  if (
    /\b(message|messages|sms|text|texts)\b/.test(text) &&
    /\b(find|search|show|most recent|latest|last|check|did .* send|received today|containing|about|from|unread)\b/.test(text)
  ) {
    return {
      handled: true,
      source: 'android-bridge-info',
      intentId: 'search_messages',
      reply:
        'Web browsers cannot access your phone SMS history or messaging notifications. On the native Android PICO app, PICO searches local SMS (with optional READ_SMS permission) and active session notifications (with optional Notification Access) without uploading your messages.',
    };
  }

  // 18e. Android settings explanation & discovery
  if (
    /\b(what does|explain|text size|font size|bigger text|larger text|display settings|sound settings|ringtone|notification settings|disable notifications|accessibility settings|permission settings|security settings)\b/.test(
      text
    )
  ) {
    const spec = matchDeviceSetting(text);
    if (spec) {
      return {
        handled: true,
        source: 'android-bridge-info',
        intentId: 'explain_device_setting',
        reply: formatDeviceSettingExplanation(spec),
      };
    }
  }

  // 19. Approved learned concept (exact alias/correction/preference or equivalent semantic slots)
  const learned = findPromotedMatch(ctx.concepts, rawInput);
  if (learned) {
    const rule = ACTION_REGISTRY[learned.canonicalIntent];
    if (rule) {
      return {
        handled: true,
        source: 'local',
        intentId: learned.canonicalIntent,
        reply: `I recognized this from your approved ${learned.category ?? 'procedure'} (${rule.capabilityName}).${learned.targetValue ? ` Mapped target: ${learned.targetValue}.` : ''} ${rule.runsInBrowser ? '' : `On the native Android app, this uses ${rule.nativeAndroidApi}.`}`.trim(),
      };
    }
    if (learned.targetValue) {
      return {
        handled: true,
        source: 'local',
        intentId: learned.canonicalIntent,
        reply: `I matched your approved ${learned.category ?? 'entry'}: "${learned.normalizedPhrase}" → "${learned.targetValue}".`,
      };
    }
  }

  return { handled: false };
}
