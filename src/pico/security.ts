import type { RiskLevel } from './types';

export interface ActionRule {
  id: string;
  capabilityName: string;
  description: string;
  recognizedExpressions: string[];
  requiredParameters: string[];
  requiredPermissions: string[];
  riskLevel: RiskLevel;
  nativeAndroidApi: string;
  runsInBrowser: boolean;
  executionProcedure: string;
  expectedResult: string;
  verificationProcedure: string;
  failureHandling: string;
}

export const ACTION_REGISTRY: Record<string, ActionRule> = {
  calculate: {
    id: 'calculate',
    capabilityName: 'Offline Calculator',
    description: 'Evaluate an arithmetic expression locally without network access.',
    recognizedExpressions: ['what is 12 + 5', 'calculate 145 * 8', 'compute 100 / 4'],
    requiredParameters: ['expression'],
    requiredPermissions: [],
    riskLevel: 'low',
    nativeAndroidApi: 'Offline SafeMathParser',
    runsInBrowser: true,
    executionProcedure: 'Parse with recursive-descent arithmetic evaluator and format output.',
    expectedResult: 'Exact numeric result returned immediately.',
    verificationProcedure: 'Verify finite numeric result and full-expression consumption.',
    failureHandling: 'Explain invalid syntax or division by zero in plain language.',
  },
  unit_convert: {
    id: 'unit_convert',
    capabilityName: 'Offline Unit Converter',
    description: 'Convert length, weight, and temperature units locally.',
    recognizedExpressions: ['5 miles to km', 'convert 72 F to C', '10 kg in pounds'],
    requiredParameters: ['value', 'from', 'to'],
    requiredPermissions: [],
    riskLevel: 'low',
    nativeAndroidApi: 'Offline UnitConverter',
    runsInBrowser: true,
    executionProcedure: 'Convert source unit through base SI unit to target unit.',
    expectedResult: 'Converted value with target unit label.',
    verificationProcedure: 'Verify finite conversion output within supported unit tables.',
    failureHandling: 'Pass unrecognized unit types to online help or report unsupported unit.',
  },
  time_info: {
    id: 'time_info',
    capabilityName: 'Local Date & Time',
    description: 'Tell the current local date, weekday, and time.',
    recognizedExpressions: ['what time is it', 'what day is today', 'current date'],
    requiredParameters: [],
    requiredPermissions: [],
    riskLevel: 'low',
    nativeAndroidApi: 'java.time.LocalDateTime',
    runsInBrowser: true,
    executionProcedure: 'Read system clock and format in the user locale.',
    expectedResult: 'Current time and calendar date.',
    verificationProcedure: 'Confirm non-empty formatted clock string.',
    failureHandling: 'Report clock read error if unavailable.',
  },
  save_note: {
    id: 'save_note',
    capabilityName: 'Local Notes',
    description: 'Save a personal note to local device storage.',
    recognizedExpressions: ['take a note', 'remember that', 'save a note'],
    requiredParameters: ['text'],
    requiredPermissions: [],
    riskLevel: 'low',
    nativeAndroidApi: 'Room Database',
    runsInBrowser: true,
    executionProcedure: 'Persist note record with timestamp locally.',
    expectedResult: 'Note saved and searchable offline.',
    verificationProcedure: 'Confirm record appended to notes state and queued for storage.',
    failureHandling: 'Warn user if local storage quota is full.',
  },
  add_reminder: {
    id: 'add_reminder',
    capabilityName: 'Local Reminders',
    description: 'Add a reminder locally (with WorkManager alerts on Android).',
    recognizedExpressions: ['remind me to', 'add reminder'],
    requiredParameters: ['text'],
    requiredPermissions: ['POST_NOTIFICATIONS (Android 13+)'],
    riskLevel: 'low',
    nativeAndroidApi: 'Room + WorkManager',
    runsInBrowser: true,
    executionProcedure: 'Create reminder item with optional time hint.',
    expectedResult: 'Reminder saved in local reminders list.',
    verificationProcedure: 'Confirm item inserted into reminders collection.',
    failureHandling: 'Ask user to clarify empty reminder text.',
  },
  search_local_files: {
    id: 'search_local_files',
    capabilityName: 'Local Files & Media Search',
    description: 'Search saved documents, photos, downloads, notes, and reminders.',
    recognizedExpressions: ['find my pictures from Christmas', 'search downloaded documents', 'read my notes'],
    requiredParameters: [],
    requiredPermissions: ['Storage Access Framework / READ_MEDIA_* on Android'],
    riskLevel: 'normal',
    nativeAndroidApi: 'MediaStore / Storage Access Framework',
    runsInBrowser: true,
    executionProcedure: 'Match category, location constraint, and extracted search keywords against local metadata.',
    expectedResult: 'Matching local items listed and library view opened.',
    verificationProcedure: 'Compare matched item count and present honest empty message when zero match.',
    failureHandling: 'Guide user to add files or broaden search words.',
  },
  read_saved_document: {
    id: 'read_saved_document',
    capabilityName: 'Offline Document Reader',
    description: 'Read a saved text document aloud offline with section controls.',
    recognizedExpressions: ['read my saved document', 'read this aloud'],
    requiredParameters: [],
    requiredPermissions: [],
    riskLevel: 'low',
    nativeAndroidApi: 'TextToSpeech + Document Reader',
    runsInBrowser: true,
    executionProcedure: 'Split saved text into readable sections and queue speech synthesis.',
    expectedResult: 'Document opened and narrated section by section.',
    verificationProcedure: 'Confirm non-empty section list and active TTS support.',
    failureHandling: 'Report cleanly when browser speech synthesis is unavailable.',
  },
  volume_adjust: {
    id: 'volume_adjust',
    capabilityName: 'Volume Control',
    description: 'Adjust media or ring volume.',
    recognizedExpressions: ['turn up the volume', 'make it louder', 'I can barely hear anything', 'turn the sound up', 'mute'],
    requiredParameters: ['direction'],
    requiredPermissions: [],
    riskLevel: 'low',
    nativeAndroidApi: 'AudioManager.adjustStreamVolume',
    runsInBrowser: false,
    executionProcedure: 'Read current stream level, apply adjustment, re-read new stream level.',
    expectedResult: 'Verified updated media volume.',
    verificationProcedure: 'Compare stream volume before and after call.',
    failureHandling: 'Report honestly in browser preview that hardware volume requires Android APK.',
  },
  brightness_adjust: {
    id: 'brightness_adjust',
    capabilityName: 'Brightness Control',
    description: 'Adjust screen brightness or open display brightness settings.',
    recognizedExpressions: ['screen is too dim', 'turn brightness up', 'make the screen brighter'],
    requiredParameters: ['direction'],
    requiredPermissions: ['WRITE_SETTINGS (user-granted)'],
    riskLevel: 'normal',
    nativeAndroidApi: 'Settings.System.SCREEN_BRIGHTNESS / ACTION_DISPLAY_SETTINGS',
    runsInBrowser: false,
    executionProcedure: 'Update brightness if WRITE_SETTINGS granted, else open Display Settings.',
    expectedResult: 'Updated brightness or Display Settings panel opened.',
    verificationProcedure: 'Read back brightness setting value when permitted.',
    failureHandling: 'Guide user to grant permission or use system slider.',
  },
  flashlight_toggle: {
    id: 'flashlight_toggle',
    capabilityName: 'Flashlight Control',
    description: 'Turn the device flashlight on or off.',
    recognizedExpressions: ['turn on my flashlight', 'switch off the torch'],
    requiredParameters: ['enabled'],
    requiredPermissions: ['CAMERA'],
    riskLevel: 'low',
    nativeAndroidApi: 'CameraManager.setTorchMode',
    runsInBrowser: false,
    executionProcedure: 'Locate camera with flash capability and call setTorchMode.',
    expectedResult: 'Device torch switched to requested state.',
    verificationProcedure: 'Listen for CameraManager.TorchCallback confirmation.',
    failureHandling: 'Report missing hardware flash or missing Camera permission.',
  },
  set_alarm: {
    id: 'set_alarm',
    capabilityName: 'Alarm & Timer',
    description: 'Create an alarm or timer using Android Clock intent.',
    recognizedExpressions: ['set an alarm for tomorrow morning', 'wake me up at 7', 'set a timer for 10 minutes'],
    requiredParameters: [],
    requiredPermissions: ['com.android.alarm.permission.SET_ALARM'],
    riskLevel: 'low',
    nativeAndroidApi: 'AlarmClock.ACTION_SET_ALARM / ACTION_SET_TIMER',
    runsInBrowser: false,
    executionProcedure: 'Extract hour/minute or duration and launch AlarmClock intent.',
    expectedResult: 'Clock app opens with alarm/timer prepared.',
    verificationProcedure: 'Verify intent resolved before launching.',
    failureHandling: 'Report if no Clock handler is available or clarify requested time.',
  },
  open_app: {
    id: 'open_app',
    capabilityName: 'Open Installed App',
    description: 'Launch an installed Android application.',
    recognizedExpressions: ['open WhatsApp', 'launch camera', 'start settings'],
    requiredParameters: ['appName'],
    requiredPermissions: ['<queries> launcher declaration (API 30+)'],
    riskLevel: 'low',
    nativeAndroidApi: 'PackageManager.getLaunchIntentForPackage',
    runsInBrowser: false,
    executionProcedure: 'Query launchable apps matching appName and start launch activity.',
    expectedResult: 'Target app opened on screen.',
    verificationProcedure: 'Confirm non-null launch Intent and successful startActivity.',
    failureHandling: 'Inform user if no matching installed app is found.',
  },
  lookup_contact: {
    id: 'lookup_contact',
    capabilityName: 'Contact Lookup & Dialer',
    description: 'Search contacts and open the phone dialer.',
    recognizedExpressions: ['call my brother', 'dial Mum', 'I want to speak to Mum'],
    requiredParameters: ['query'],
    requiredPermissions: ['READ_CONTACTS'],
    riskLevel: 'elevated',
    nativeAndroidApi: 'ContactsContract + Intent.ACTION_DIAL',
    runsInBrowser: false,
    executionProcedure: 'Query matching contact, show confirmation, and launch ACTION_DIAL.',
    expectedResult: 'Phone dialer opened pre-filled for user review.',
    verificationProcedure: 'Confirm user approved before launching dialer.',
    failureHandling: 'Ask for Contacts permission or clarify contact name.',
  },
  battery_info: {
    id: 'battery_info',
    capabilityName: 'Battery Information',
    description: 'Read device battery percentage and charging status.',
    recognizedExpressions: ['battery level', 'is my phone charging'],
    requiredParameters: [],
    requiredPermissions: [],
    riskLevel: 'low',
    nativeAndroidApi: 'BatteryManager / ACTION_BATTERY_CHANGED',
    runsInBrowser: false,
    executionProcedure: 'Inspect sticky ACTION_BATTERY_CHANGED broadcast.',
    expectedResult: 'Exact battery percentage and charging state.',
    verificationProcedure: 'Check level >= 0 and scale > 0.',
    failureHandling: 'Explain honestly when browser privacy blocks battery readout.',
  },
  device_info: {
    id: 'device_info',
    capabilityName: 'Device Information',
    description: 'Read basic non-sensitive device and runtime details.',
    recognizedExpressions: ['what device is this', 'phone information', 'check storage'],
    requiredParameters: [],
    requiredPermissions: [],
    riskLevel: 'low',
    nativeAndroidApi: 'android.os.Build / ActivityManager',
    runsInBrowser: true,
    executionProcedure: 'Read safe platform metadata and online connectivity state.',
    expectedResult: 'Clear plain-language summary of current runtime.',
    verificationProcedure: 'Confirm safe non-identifying fields only.',
    failureHandling: 'Report unavailable fields cleanly.',
  },
  open_connectivity_settings: {
    id: 'open_connectivity_settings',
    capabilityName: 'Connectivity Settings',
    description: 'Open Wi-Fi, Bluetooth, or Internet settings panel.',
    recognizedExpressions: ['turn on wifi', 'open bluetooth settings', 'mobile data'],
    requiredParameters: ['panel'],
    requiredPermissions: [],
    riskLevel: 'normal',
    nativeAndroidApi: 'Settings.Panel.ACTION_INTERNET_CONNECTIVITY',
    runsInBrowser: false,
    executionProcedure: 'Launch system settings panel so user can toggle directly.',
    expectedResult: 'Relevant Android settings panel opened.',
    verificationProcedure: 'Explain modern Android restriction on direct mobile-data toggling.',
    failureHandling: 'Fallback to wireless settings screen.',
  },
  read_screen_text: {
    id: 'read_screen_text',
    capabilityName: 'Screen Help & Text Reading',
    description: 'Read visible non-sensitive text from the active screen and help explain it.',
    recognizedExpressions: ['read this page', 'explain what is on my screen', 'I do not understand what I am looking at'],
    requiredParameters: [],
    requiredPermissions: ['BIND_ACCESSIBILITY_SERVICE (user-enabled)'],
    riskLevel: 'normal',
    nativeAndroidApi: 'PicoAccessibilityService',
    runsInBrowser: false,
    executionProcedure: 'Inspect active non-protected window nodes, strip password fields, and read aloud.',
    expectedResult: 'Visible non-sensitive screen text summarized or narrated.',
    verificationProcedure: 'Verify non-protected package before node traversal.',
    failureHandling: 'Pause immediately on banking/wallet/password screens.',
  },
  send_message_draft: {
    id: 'send_message_draft',
    capabilityName: 'Message Draft',
    description: 'Prepare a message draft requiring explicit user confirmation.',
    recognizedExpressions: ['help me send a message', 'text my sister'],
    requiredParameters: ['recipient'],
    requiredPermissions: [],
    riskLevel: 'elevated',
    nativeAndroidApi: 'Intent.ACTION_SENDTO',
    runsInBrowser: false,
    executionProcedure: 'Show recipient and content and require explicit approval before opening messaging app.',
    expectedResult: 'User-confirmed message draft prepared.',
    verificationProcedure: 'Verify confirmation state is approved before action.',
    failureHandling: 'Keep draft unsent if user cancels.',
  },
  delete_record: {
    id: 'delete_record',
    capabilityName: 'Delete Saved Record',
    description: 'Delete a saved conversation, note, or media item.',
    recognizedExpressions: ['delete conversation', 'remove file'],
    requiredParameters: ['targetType', 'targetId'],
    requiredPermissions: [],
    riskLevel: 'high',
    nativeAndroidApi: 'Room Database (explicit confirmation)',
    runsInBrowser: true,
    executionProcedure: 'Require explicit user confirmation before removing local record.',
    expectedResult: 'Record permanently deleted from local store.',
    verificationProcedure: 'Verify item absent after deletion.',
    failureHandling: 'Leave data intact if user declines.',
  },
};

const CRITICAL_PATTERNS = [
  /\b(bank|banking|wire transfer|transfer money|send money|bank account|make a payment|pay my bill)\b/i,
  /\b(password|passcode|pin code|otp|one[- ]time code|2fa|two[- ]factor|verification code)\b/i,
  /\b(credit card|debit card|cvv|routing number|social security)\b/i,
];

const CARD_REGEX = /\b(?:\d[ -]*?){13,16}\b/g;
const SSN_REGEX = /\b\d{3}-\d{2}-\d{4}\b/g;
const SECRET_REGEX = /\b(password|passcode|pin|otp|secret|cvv)\s*(?:is|:|=)?\s*(\S+)/gi;

export function isCriticalRequest(text: string): boolean {
  const isReadOnlyMessageCheck =
    /\b(find|search|show|check|verify|did i receive|have i received|confirmation)\b/i.test(text) &&
    /\b(message|messages|sms|text|texts|airtime|transaction|payment|receipt|delivery)\b/i.test(text) &&
    !/\b(password|passcode|pin code|otp|one[- ]time code|2fa|two[- ]factor|credit card|debit card|cvv|routing number|social security|transfer money|wire transfer|send money|bank account)\b/i.test(
      text
    );
  if (isReadOnlyMessageCheck) return false;
  return CRITICAL_PATTERNS.some((pattern) => pattern.test(text));
}

export function redactSensitiveText(text: string): { sanitized: string; redactedCount: number } {
  let count = 0;
  let sanitized = text.replace(SECRET_REGEX, (_match, key: string) => {
    count += 1;
    return `${key}: [REDACTED]`;
  });
  sanitized = sanitized.replace(CARD_REGEX, () => {
    count += 1;
    return '[REDACTED_CARD]';
  });
  sanitized = sanitized.replace(SSN_REGEX, () => {
    count += 1;
    return '[REDACTED_ID]';
  });
  return { sanitized, redactedCount: count };
}

export function requiresConfirmation(actionId: string): boolean {
  const rule = ACTION_REGISTRY[actionId];
  if (!rule) return true;
  return (
    rule.riskLevel === 'elevated' ||
    rule.riskLevel === 'high' ||
    rule.riskLevel === 'critical'
  );
}
