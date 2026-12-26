import type { VerificationStatus } from './types';

export interface AuditFeatureRow {
  subsystem: string;
  location: string;
  permissions: string;
  status: VerificationStatus;
  notes: string;
}

export const PHASE_ZERO_AUDIT = {
  receivedFiles: [
    '/.env.example',
    '/.gitignore',
    '/bun.lock',
    '/index.html',
    '/metadata.json',
    '/package.json',
    '/src/App.tsx',
    '/src/index.css',
    '/src/main.tsx',
    '/tsconfig.json',
    '/vite.config.ts',
  ],
  projectType: 'Web prototype template (React 19 + Vite 8 + Express 4 + TypeScript). Not originally a native Android Gradle/Kotlin project.',
  androidToolchainPresent: 'Java, Gradle, kotlinc, adb, and ANDROID_HOME are not installed in this Linux web container.',
  workingBeforeAudit: 'Empty React/Vite scaffold only (App.tsx rendered an empty div).',
  missingBeforeAudit: 'Every PICO subsystem: native Android foundation, Room DB, AccessibilityService, offline intelligence, learning engine, security guard, media library, and Gemini proxy.',
  redesignDecision: 'Created a real native Android Kotlin/Jetpack Compose project inside /android-pico/ AND built an honest, clean, offline-first web companion on port 3000 with server-side Gemini streaming.',
  androidRestrictions: [
    'Ordinary Android apps cannot toggle mobile data directly on modern Android (uses Settings.Panel.ACTION_INTERNET_CONNECTIVITY instead).',
    'Background microphone wake-word requires a user-visible ForegroundService (foregroundServiceType="microphone") and explicit user toggle.',
    'AccessibilityService cannot and must not bypass protected banking, wallet, or password screens.',
    'MediaProjection screen capture requires per-session Android user consent.',
    'Never embed private Gemini API keys in a distributable APK; route through a secured backend proxy.',
  ],
};

export const VERIFICATION_MATRIX: AuditFeatureRow[] = [
  {
    subsystem: 'Native Android Gradle & Compose Project',
    location: '/android-pico/app/build.gradle.kts, MainActivity.kt, ui/PicoMainScreen.kt',
    permissions: 'INTERNET, ACCESS_NETWORK_STATE, RECORD_AUDIO, CAMERA, READ_CONTACTS, SET_ALARM, WRITE_SETTINGS',
    status: 'IMPLEMENTED — NOT TESTED',
    notes: 'Android SDK/Gradle unavailable in web container; ready to open and build in Android Studio.',
  },
  {
    subsystem: 'Native Room Persistence & Media IDs',
    location: '/android-pico/app/src/main/java/com/pico/companion/memory/PicoDatabase.kt',
    permissions: 'App-private storage',
    status: 'IMPLEMENTED — NOT TESTED',
    notes: 'Entities for conversations, messages, PICO_MEDIA assets, learning concepts, and audit log.',
  },
  {
    subsystem: 'Android AccessibilityService',
    location: '/android-pico/app/src/main/java/com/pico/companion/accessibility/PicoAccessibilityService.kt',
    permissions: 'BIND_ACCESSIBILITY_SERVICE (user-enabled)',
    status: 'IMPLEMENTED — NOT TESTED',
    notes: 'Filters password fields and banking/wallet packages; supports normalized gestures.',
  },
  {
    subsystem: 'Android Execution Engine (Torch, Volume, Battery, Apps, Dialer)',
    location: '/android-pico/app/src/main/java/com/pico/companion/execution/ExecutionEngine.kt',
    permissions: 'CAMERA, READ_CONTACTS, SET_ALARM',
    status: 'IMPLEMENTED — NOT TESTED',
    notes: 'Reports missing permissions and OS restrictions honestly.',
  },
  {
    subsystem: 'Android ConnectivityObserver',
    location: '/android-pico/app/src/main/java/com/pico/companion/network/ConnectivityObserver.kt',
    permissions: 'ACCESS_NETWORK_STATE',
    status: 'IMPLEMENTED — NOT TESTED',
    notes: 'Distinguishes offline, unvalidated network, and validated internet.',
  },
  {
    subsystem: 'Web Companion Offline Calculator & Unit Converter',
    location: '/src/pico/mathParser.ts',
    permissions: 'None (100% local)',
    status: 'ISOLATED TEST PASSED',
    notes: 'Safe recursive-descent parser and unit conversions passed isolated assertion tests (including division-by-zero rejection).',
  },
  {
    subsystem: 'Web Companion Risk-Gated Learning & Security Guard',
    location: '/src/pico/learningEngine.ts, /src/pico/security.ts',
    permissions: 'None (localStorage)',
    status: 'ISOLATED TEST PASSED',
    notes: 'Critical banking/password blocking, credential redaction, and low-risk pattern promotion passed isolated assertion tests.',
  },
  {
    subsystem: 'Web Companion Offline Document Reader & Media Library',
    location: '/src/components/FilesMediaView.tsx',
    permissions: 'User-selected files only',
    status: 'IMPLEMENTED — NOT TESTED',
    notes: 'Assigns PICO_MEDIA_000001 IDs, reads plain text aloud offline with pause/resume/section controls.',
  },
  {
    subsystem: 'Server-Side Gemini Streaming Proxy',
    location: '/server.ts (/api/pico/chat)',
    permissions: 'Server-side GEMINI_API_KEY',
    status: 'ISOLATED TEST PASSED',
    notes: 'Uses @google/genai Interactions API (gemini-3.5-flash-lite, minimal thinking) with SSE streaming, disconnect AbortController, and 25s timeout. Measured TTFT improved from 16.9s–55.3s (gemini-helium) to ~0.65s.',
  },
  {
    subsystem: 'Offline Wake-Word Engine ("Hey PICO")',
    location: 'Planned for Phase 3/5 on Android',
    permissions: 'RECORD_AUDIO, FOREGROUND_SERVICE_MICROPHONE',
    status: 'NOT IMPLEMENTED',
    notes: 'Requires evaluating Porcupine/Vosk/Sherpa-ONNX model size, RAM, and battery on real devices.',
  },
  {
    subsystem: 'On-Device Offline STT Model & PDF Extraction',
    location: 'Planned for Phase 3/5 on Android',
    permissions: 'RECORD_AUDIO, Storage Access Framework',
    status: 'NOT IMPLEMENTED',
    notes: 'Web preview uses browser Web Speech API where supported and plain-text/Markdown reader.',
  },
];

export const ANDROID_KEY_FILES = [
  { label: 'AndroidManifest.xml', path: '/android-pico/app/src/main/AndroidManifest.xml' },
  { label: 'build.gradle.kts (app)', path: '/android-pico/app/build.gradle.kts' },
  { label: 'PicoCore.kt', path: '/android-pico/app/src/main/java/com/pico/companion/core/PicoCore.kt' },
  { label: 'ActionRegistry.kt', path: '/android-pico/app/src/main/java/com/pico/companion/core/ActionRegistry.kt' },
  { label: 'SecurityGuard.kt', path: '/android-pico/app/src/main/java/com/pico/companion/security/SecurityGuard.kt' },
  { label: 'ExecutionEngine.kt', path: '/android-pico/app/src/main/java/com/pico/companion/execution/ExecutionEngine.kt' },
  { label: 'OfflineIntelligenceEngine.kt', path: '/android-pico/app/src/main/java/com/pico/companion/intelligence/OfflineIntelligenceEngine.kt' },
  { label: 'ExternalAiProvider.kt', path: '/android-pico/app/src/main/java/com/pico/companion/intelligence/ExternalAiProvider.kt' },
  { label: 'PicoAccessibilityService.kt', path: '/android-pico/app/src/main/java/com/pico/companion/accessibility/PicoAccessibilityService.kt' },
  { label: 'LearningEngine.kt', path: '/android-pico/app/src/main/java/com/pico/companion/learning/LearningEngine.kt' },
  { label: 'PicoDatabase.kt', path: '/android-pico/app/src/main/java/com/pico/companion/memory/PicoDatabase.kt' },
  { label: 'ConnectivityObserver.kt', path: '/android-pico/app/src/main/java/com/pico/companion/network/ConnectivityObserver.kt' },
  { label: 'VoiceCoordinator.kt', path: '/android-pico/app/src/main/java/com/pico/companion/voice/VoiceCoordinator.kt' },
  { label: 'VoiceModelManager.kt', path: '/android-pico/app/src/main/java/com/pico/companion/voice/VoiceModelManager.kt' },
  { label: 'TaskManager.kt', path: '/android-pico/app/src/main/java/com/pico/companion/core/TaskManager.kt' },
  { label: 'DeviceResourceManager.kt', path: '/android-pico/app/src/main/java/com/pico/companion/resources/DeviceResourceManager.kt' },
  { label: 'BackupManager.kt', path: '/android-pico/app/src/main/java/com/pico/companion/backup/BackupManager.kt' },
  { label: 'PicoMainScreen.kt', path: '/android-pico/app/src/main/java/com/pico/companion/ui/PicoMainScreen.kt' },
  { label: 'SourceExportManager.kt', path: '/android-pico/app/src/main/java/com/pico/companion/developer/SourceExportManager.kt' },
  { label: 'DeveloperGestureDetector.kt', path: '/android-pico/app/src/main/java/com/pico/companion/developer/DeveloperGestureDetector.kt' },
  { label: 'DeveloperSettingsScreen.kt', path: '/android-pico/app/src/main/java/com/pico/companion/ui/DeveloperSettingsScreen.kt' },
  { label: 'VoiceTypes.kt', path: '/android-pico/app/src/main/java/com/pico/companion/voice/VoiceTypes.kt' },
  { label: 'OfflineSpeechRecognizer.kt', path: '/android-pico/app/src/main/java/com/pico/companion/voice/OfflineSpeechRecognizer.kt' },
  { label: 'SpeechOutputCoordinator.kt', path: '/android-pico/app/src/main/java/com/pico/companion/voice/SpeechOutputCoordinator.kt' },
  { label: 'VoiceConversationManager.kt', path: '/android-pico/app/src/main/java/com/pico/companion/voice/VoiceConversationManager.kt' },
  { label: 'WakeWordForegroundService.kt', path: '/android-pico/app/src/main/java/com/pico/companion/voice/WakeWordForegroundService.kt' },
  { label: 'VoiceManagementScreen.kt', path: '/android-pico/app/src/main/java/com/pico/companion/ui/VoiceManagementScreen.kt' },
  { label: 'AttachmentModels.kt', path: '/android-pico/app/src/main/java/com/pico/companion/attachments/AttachmentModels.kt' },
  { label: 'DocumentIntelligenceEngine.kt', path: '/android-pico/app/src/main/java/com/pico/companion/attachments/DocumentIntelligenceEngine.kt' },
  { label: 'MediaAnalysisEngine.kt', path: '/android-pico/app/src/main/java/com/pico/companion/attachments/MediaAnalysisEngine.kt' },
  { label: 'ImageGenerationCapability.kt', path: '/android-pico/app/src/main/java/com/pico/companion/attachments/ImageGenerationCapability.kt' },
  { label: 'FreeTierGuard.kt', path: '/android-pico/app/src/main/java/com/pico/companion/intelligence/FreeTierGuard.kt' },
  { label: 'ChromeAiStatus.kt', path: '/android-pico/app/src/main/java/com/pico/companion/intelligence/ChromeAiStatus.kt' },
];
