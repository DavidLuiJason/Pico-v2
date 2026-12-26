/**
 * Authoritative Android Phone Settings discovery & explanation catalog for PICO.
 * Strictly honest about what browsers and ordinary Android apps can vs cannot modify directly.
 */

export type SettingModificationMode =
  | 'direct_if_permitted'
  | 'opens_system_panel'
  | 'opens_settings_screen';

export interface DeviceSettingSpec {
  id: string;
  title: string;
  keywords: string[];
  modificationMode: SettingModificationMode;
  plainExplanation: string;
  instructions: string;
  androidAction: string;
  requiresConfirmation?: boolean;
}

export const PHONE_SETTINGS_CATALOG: DeviceSettingSpec[] = [
  {
    id: 'bluetooth',
    title: 'Bluetooth',
    keywords: ['bluetooth', 'pair', 'headphones', 'earbuds'],
    modificationMode: 'opens_settings_screen',
    plainExplanation: 'Bluetooth connects your phone wirelessly to headphones, speakers, cars, and watches. Modern Android restricts ordinary apps from toggling Bluetooth silently.',
    instructions: 'Open Bluetooth settings and flip the switch at the top of the screen.',
    androidAction: 'Settings.ACTION_BLUETOOTH_SETTINGS',
  },
  {
    id: 'wifi',
    title: 'Wi-Fi',
    keywords: ['wifi', 'wi-fi', 'wi fi', 'wireless'],
    modificationMode: 'opens_system_panel',
    plainExplanation: 'Wi-Fi connects your phone to home or public internet networks so you save mobile data. Android 10+ uses the system Wi-Fi panel.',
    instructions: 'Toggle Wi-Fi in the panel or tap a network name to connect.',
    androidAction: 'Settings.Panel.ACTION_WIFI',
  },
  {
    id: 'mobile_data',
    title: 'Mobile Data / Internet',
    keywords: ['mobile data', 'cellular', 'internet panel', '4g', '5g'],
    modificationMode: 'opens_system_panel',
    plainExplanation: 'Mobile data connects you to the internet through your carrier when Wi-Fi is unavailable. Android prohibits apps from toggling mobile data directly.',
    instructions: 'Use the Mobile Data or Wi-Fi switch inside the Internet panel.',
    androidAction: 'Settings.Panel.ACTION_INTERNET_CONNECTIVITY',
  },
  {
    id: 'display',
    title: 'Display & Brightness',
    keywords: ['display', 'screen', 'brightness', 'dark mode', 'timeout', 'sleep'],
    modificationMode: 'direct_if_permitted',
    plainExplanation: 'Display settings control screen brightness, dark theme, screen timeout, and text size. Direct brightness updates require Android Modify System Settings permission.',
    instructions: 'Slide the Brightness bar to adjust comfort, or tap Font size to enlarge text.',
    androidAction: 'Settings.ACTION_DISPLAY_SETTINGS',
  },
  {
    id: 'text_size',
    title: 'Text / Font Size',
    keywords: ['text size', 'font size', 'bigger text', 'larger text', 'smaller text', 'increase text'],
    modificationMode: 'opens_settings_screen',
    plainExplanation: 'System font scaling lives inside Display settings. Ordinary apps cannot override global Android font size silently.',
    instructions: "Tap 'Display size and text' or 'Font size' and adjust the slider.",
    androidAction: 'Settings.ACTION_DISPLAY_SETTINGS',
  },
  {
    id: 'sound',
    title: 'Sound & Ringtone',
    keywords: ['sound settings', 'ringtone', 'vibration', 'notification sound', 'media volume'],
    modificationMode: 'opens_settings_screen',
    plainExplanation: 'Sound settings control ringtones, notification chimes, alarm tones, and vibration. PICO can adjust volume levels directly on Android.',
    instructions: "Tap 'Phone ringtone' or adjust the volume sliders on the Sound screen.",
    androidAction: 'Settings.ACTION_SOUND_SETTINGS',
  },
  {
    id: 'notifications',
    title: 'Notifications',
    keywords: ['notification settings', 'notifications', 'disable notifications', 'app notifications', 'alerts'],
    modificationMode: 'opens_settings_screen',
    plainExplanation: 'Notification settings control which apps can show banners, sounds, or badges.',
    instructions: "Pick the app from the list and switch off 'All notifications' or specific categories.",
    androidAction: 'Settings.ACTION_APP_NOTIFICATION_SETTINGS',
  },
  {
    id: 'notification_access',
    title: 'Notification Listener Access',
    keywords: ['notification access', 'notification listener', 'background message access'],
    modificationMode: 'opens_settings_screen',
    plainExplanation: 'Notification Access lets PICO (when you opt in) announce incoming message notifications aloud. It does NOT expose your full SMS history or past chats.',
    instructions: 'Find PICO in the list and toggle it on or off anytime.',
    androidAction: 'Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS',
    requiresConfirmation: true,
  },
  {
    id: 'accessibility',
    title: 'Accessibility',
    keywords: ['accessibility', 'talkback', 'screen reader', 'magnification', 'contrast'],
    modificationMode: 'opens_settings_screen',
    plainExplanation: 'Accessibility settings provide magnification, screen readers, captioning, and touch assistance.',
    instructions: 'Select the accessibility option you need and toggle it on or off.',
    androidAction: 'Settings.ACTION_ACCESSIBILITY_SETTINGS',
    requiresConfirmation: true,
  },
  {
    id: 'app_permissions',
    title: 'App Permissions',
    keywords: ['permissions', 'revoke permission', 'privacy settings', 'sms permission', 'mic permission'],
    modificationMode: 'opens_settings_screen',
    plainExplanation: 'App info lets you review or revoke any optional permission granted to PICO or another app.',
    instructions: "Tap Permissions, then select Allow or Don't allow for each permission.",
    androidAction: 'Settings.ACTION_APPLICATION_DETAILS_SETTINGS',
    requiresConfirmation: true,
  },
  {
    id: 'security',
    title: 'Security & Screen Lock',
    keywords: ['security', 'screen lock', 'fingerprint', 'biometric', 'pin settings'],
    modificationMode: 'opens_settings_screen',
    plainExplanation: 'Security settings protect your lock screen, biometrics, and encryption. PICO never modifies these automatically.',
    instructions: 'Make your security change directly on Android Security settings.',
    androidAction: 'Settings.ACTION_SECURITY_SETTINGS',
    requiresConfirmation: true,
  },
];

const ORDERED_IDS = [
  'notification_access',
  'text_size',
  'mobile_data',
  'bluetooth',
  'wifi',
  'sound',
  'notifications',
  'accessibility',
  'app_permissions',
  'security',
  'display',
];

export function matchDeviceSetting(input: string): DeviceSettingSpec | null {
  const lower = input.toLowerCase();
  for (const id of ORDERED_IDS) {
    const spec = PHONE_SETTINGS_CATALOG.find((s) => s.id === id);
    if (spec && spec.keywords.some((k) => lower.includes(k))) {
      return spec;
    }
  }
  return null;
}

export function formatDeviceSettingExplanation(spec: DeviceSettingSpec): string {
  const capabilityLine =
    spec.modificationMode === 'direct_if_permitted'
      ? 'On Android, PICO can adjust this directly only if you grant the required system permission.'
      : spec.modificationMode === 'opens_system_panel'
        ? 'On Android, PICO opens the system panel so you can flip it with one tap.'
        : 'Android restricts ordinary apps from changing this silently, so PICO opens the exact Settings screen for you.';
  return `${spec.title}: ${spec.plainExplanation}\n${capabilityLine}\nSteps: ${spec.instructions}\n(Browser preview cannot change phone hardware settings directly.)`;
}
