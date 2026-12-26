import { useRef, useState } from 'react';
import { Copy, Check, Download, Trash2, Upload } from 'lucide-react';
import { ANDROID_KEY_FILES, PHASE_ZERO_AUDIT } from '../pico/auditData';
import {
  CAPABILITY_REGISTER,
  type CapabilityCategory,
} from '../pico/capabilityRegister';
import {
  estimateLocalStorageBytes,
  formatBytes,
  validateBackupJson,
  type PicoBackupBundle,
} from '../pico/backup';
import {
  DEFAULT_MESSAGE_AWARENESS_CONFIG,
  type MessageAwarenessConfig,
  type MessageAwarenessMode,
  type ReadAloudDetail,
} from '../pico/messageIntelligence';
import type {
  AuditEntry,
  LearningConcept,
  SettingsTab,
  UserPreferences,
} from '../pico/types';

interface SettingsViewProps {
  prefs: UserPreferences;
  onUpdatePrefs: (next: UserPreferences) => void;
  concepts: LearningConcept[];
  onDeleteConcept: (id: string) => void;
  onClearLearning: () => void;
  auditLog: AuditEntry[];
  onClearAudit: () => void;
  onExportBackup: () => void;
  onImportBackup: (bundle: PicoBackupBundle) => void;
  onResetAllData: () => void;
}

export function SettingsView({
  prefs,
  onUpdatePrefs,
  concepts,
  onDeleteConcept,
  onClearLearning,
  auditLog,
  onClearAudit,
  onExportBackup,
  onImportBackup,
  onResetAllData,
}: SettingsViewProps) {
  const [tab, setTab] = useState<SettingsTab>('voice');
  const [selectedSourcePath, setSelectedSourcePath] = useState<string>(ANDROID_KEY_FILES[0].path);
  const [sourceContent, setSourceContent] = useState<string>('');
  const [sourceLoading, setSourceLoading] = useState(false);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | CapabilityCategory>('ALL');
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const importRef = useRef<HTMLInputElement | null>(null);

  const storageInfo = estimateLocalStorageBytes();
  const visibleCapabilities =
    categoryFilter === 'ALL'
      ? CAPABILITY_REGISTER
      : CAPABILITY_REGISTER.filter((c) => c.category === categoryFilter);
  const categories = Array.from(new Set(CAPABILITY_REGISTER.map((c) => c.category)));

  async function loadAndroidSource(filePath: string) {
    setSelectedSourcePath(filePath);
    setSourceLoading(true);
    setSourceError(null);
    try {
      const res = await fetch(`/api/android-source?path=${encodeURIComponent(filePath)}`);
      const data = await res.json();
      if (!res.ok) {
        setSourceError(data.error || 'Could not load source file.');
        setSourceContent('');
      } else {
        setSourceContent(data.content || '');
      }
    } catch {
      setSourceError('Could not connect to the local server to inspect the Kotlin source file.');
      setSourceContent('');
    } finally {
      setSourceLoading(false);
    }
  }

  function exportLearning() {
    const blob = new Blob([JSON.stringify(concepts, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'pico-learning-records.json';
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
      <div className="mx-auto w-full max-w-4xl space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-pico-ink">Settings</h1>
          <p className="mt-1 text-sm text-pico-muted">
            Adjust voice, reading comfort, privacy, offline learning, and inspect the native Android foundation.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-xl bg-pico-subtle p-1 w-fit">
          {(
            [
              { id: 'voice', label: 'Voice' },
              { id: 'messages', label: 'Messages' },
              { id: 'display', label: 'Accessibility' },
              { id: 'learning', label: 'Learning' },
              { id: 'security', label: 'Security log' },
              { id: 'android', label: 'Android & audit' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id);
                if (item.id === 'android' && !sourceContent && !sourceLoading) {
                  void loadAndroidSource(selectedSourcePath);
                }
              }}
              className={`min-h-[40px] rounded-lg px-4 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                tab === item.id
                  ? 'bg-pico-surface text-pico-ink shadow-xs'
                  : 'text-pico-muted hover:text-pico-ink'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {tab === 'voice' && (
          <div className="rounded-2xl border border-pico-border bg-pico-surface p-6 space-y-6">
            <label className="flex items-center justify-between gap-4 cursor-pointer">
              <div>
                <p className="text-[16px] font-medium text-pico-ink">Read replies aloud automatically</p>
                <p className="text-sm text-pico-muted">
                  Uses your device’s built-in speech engine when available.
                </p>
              </div>
              <input
                type="checkbox"
                checked={prefs.voiceEnabled}
                onChange={(e) => onUpdatePrefs({ ...prefs, voiceEnabled: e.target.checked })}
                className="h-5 w-5 accent-[#0F6270]"
              />
            </label>

            <div className="border-t border-pico-border pt-5">
              <div className="flex items-center justify-between">
                <label htmlFor="speech-rate" className="text-[16px] font-medium text-pico-ink">
                  Reading pace
                </label>
                <span className="text-sm text-pico-muted tabular-nums">
                  {prefs.speechRate.toFixed(2)}×
                </span>
              </div>
              <input
                id="speech-rate"
                type="range"
                min={0.75}
                max={1.25}
                step={0.05}
                value={prefs.speechRate}
                onChange={(e) => onUpdatePrefs({ ...prefs, speechRate: Number(e.target.value) })}
                className="mt-3 w-full accent-[#0F6270]"
              />
            </div>

            <div className="border-t border-pico-border pt-5 text-sm text-pico-muted">
              <p className="font-medium text-pico-ink">Background wake-word (“Hey PICO”)</p>
              <p className="mt-1">
                Background listening is disabled in this web preview. On Android, it will require an explicit user toggle and a visible microphone foreground notification so you always know when the microphone is active.
              </p>
            </div>
          </div>
        )}

        {tab === 'messages' && (() => {
          const awareness: MessageAwarenessConfig = {
            ...DEFAULT_MESSAGE_AWARENESS_CONFIG,
            ...(prefs.messageAwareness ?? {}),
          };
          const updateAwareness = (patch: Partial<MessageAwarenessConfig>) => {
            onUpdatePrefs({
              ...prefs,
              messageAwareness: { ...awareness, ...patch },
            });
          };
          const parseList = (raw: string) =>
            raw
              .split(',')
              .map((item) => item.trim())
              .filter(Boolean);

          return (
            <div className="rounded-2xl border border-pico-border bg-pico-surface p-6 space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-pico-ink">
                    Background Message Awareness (Opt-In)
                  </h2>
                  <p className="mt-1 text-sm text-pico-muted">
                    Configure how PICO announces incoming messages on Android. Preferences save locally and carry over to chat commands. Notification Access sees incoming notifications only — never full past SMS history.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => updateAwareness({ mode: 'off' })}
                  className="min-h-[40px] rounded-xl border border-pico-border px-4 text-sm font-medium text-pico-ink hover:bg-pico-subtle"
                >
                  Turn off now
                </button>
              </div>

              <div className="space-y-2 border-t border-pico-border pt-5">
                <p className="text-sm font-medium text-pico-ink">Announcement mode</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {(
                    [
                      { id: 'off', label: 'Off (default)' },
                      { id: 'announce_incoming', label: 'Announce incoming messages' },
                      { id: 'read_all_incoming', label: 'Read all incoming messages aloud' },
                      { id: 'read_selected_contacts', label: 'Selected contacts only' },
                      { id: 'read_selected_apps', label: 'Selected applications only' },
                    ] as Array<{ id: MessageAwarenessMode; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updateAwareness({ mode: opt.id })}
                      className={`min-h-[44px] rounded-xl border px-3.5 py-2 text-left text-sm font-medium transition-colors ${
                        awareness.mode === opt.id
                          ? 'border-pico-accent bg-pico-accent-soft text-pico-accent'
                          : 'border-pico-border bg-pico-surface text-pico-ink hover:bg-pico-subtle'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2 border-t border-pico-border pt-5">
                <p className="text-sm font-medium text-pico-ink">Read-aloud detail</p>
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      { id: 'sender_only', label: 'Sender only (private)' },
                      { id: 'full_content', label: 'Full message contents' },
                    ] as Array<{ id: ReadAloudDetail; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updateAwareness({ detail: opt.id })}
                      className={`min-h-[42px] rounded-xl border px-4 py-2 text-sm font-medium transition-colors ${
                        awareness.detail === opt.id
                          ? 'border-pico-accent bg-pico-accent-soft text-pico-accent'
                          : 'border-pico-border bg-pico-surface text-pico-ink hover:bg-pico-subtle'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-4 border-t border-pico-border pt-5">
                <label className="flex items-center justify-between gap-4 cursor-pointer">
                  <div>
                    <p className="text-[15px] font-medium text-pico-ink">Allow reading content on lock screen</p>
                    <p className="text-xs text-pico-muted">
                      Off by default: when locked, PICO announces the sender only.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={awareness.allowOnLockScreen}
                    onChange={(e) => updateAwareness({ allowOnLockScreen: e.target.checked })}
                    className="h-5 w-5 accent-[#0F6270]"
                  />
                </label>
                <label className="flex items-center justify-between gap-4 cursor-pointer">
                  <div>
                    <p className="text-[15px] font-medium text-pico-ink">Suppress when phone is silent or in a call</p>
                    <p className="text-xs text-pico-muted">
                      Avoids speaking private messages through speakers at inappropriate times.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={awareness.suppressWhenRingerSilent && awareness.suppressWhenInCall}
                    onChange={(e) =>
                      updateAwareness({
                        suppressWhenRingerSilent: e.target.checked,
                        suppressWhenInCall: e.target.checked,
                      })
                    }
                    className="h-5 w-5 accent-[#0F6270]"
                  />
                </label>
              </div>

              <div className="grid gap-4 border-t border-pico-border pt-5 sm:grid-cols-2">
                <div>
                  <label className="block text-sm font-medium text-pico-ink" htmlFor="excl-contacts">
                    Excluded contacts (comma-separated)
                  </label>
                  <input
                    id="excl-contacts"
                    type="text"
                    value={awareness.excludedContacts.join(', ')}
                    onChange={(e) => updateAwareness({ excludedContacts: parseList(e.target.value) })}
                    placeholder="e.g. Bank Alert, Work Group"
                    className="mt-1.5 w-full rounded-xl border border-pico-border bg-pico-bg px-3 py-2 text-sm text-pico-ink"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-pico-ink" htmlFor="excl-apps">
                    Excluded app packages (comma-separated)
                  </label>
                  <input
                    id="excl-apps"
                    type="text"
                    value={awareness.excludedAppPackages.join(', ')}
                    onChange={(e) => updateAwareness({ excludedAppPackages: parseList(e.target.value) })}
                    placeholder="e.g. com.bank.app"
                    className="mt-1.5 w-full rounded-xl border border-pico-border bg-pico-bg px-3 py-2 text-sm text-pico-ink"
                  />
                </div>
              </div>
              <p className="text-xs text-pico-muted">
                Privacy guarantee: PICO never silently uploads SMS or notification contents to external AI providers. Sensitive codes and numbers are redacted before any optional external processing.
              </p>
            </div>
          );
        })()}

        {tab === 'display' && (
          <div className="rounded-2xl border border-pico-border bg-pico-surface p-6 space-y-5">
            <div>
              <p className="text-[16px] font-medium text-pico-ink">Conversation text size</p>
              <p className="mt-1 text-sm text-pico-muted">
                Choose the reading size that feels most comfortable.
              </p>
              <div className="mt-4 flex flex-wrap gap-3">
                {(
                  [
                    { id: 'normal', label: 'Standard (15px)' },
                    { id: 'large', label: 'Large (17px)' },
                    { id: 'xlarge', label: 'Extra large (19px)' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onUpdatePrefs({ ...prefs, fontSize: opt.id })}
                    className={`min-h-[44px] rounded-xl border px-4 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                      prefs.fontSize === opt.id
                        ? 'border-pico-accent bg-pico-accent-soft text-pico-accent'
                        : 'border-pico-border bg-pico-surface text-pico-ink hover:bg-pico-subtle'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === 'learning' && (
          <div className="space-y-5">
            <div className="rounded-2xl border border-pico-border bg-pico-surface p-6 flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-[16px] font-medium text-pico-ink">
                  Learn my everyday phrasing locally
                </p>
                <p className="mt-1 text-sm text-pico-muted">
                  Stores compact, deduplicated command patterns only. Learning never grants permission to run sensitive actions.
                </p>
              </div>
              <input
                type="checkbox"
                checked={prefs.saveLearning}
                onChange={(e) => onUpdatePrefs({ ...prefs, saveLearning: e.target.checked })}
                className="h-5 w-5 accent-[#0F6270]"
              />
            </div>

            <div className="rounded-2xl border border-pico-border bg-pico-surface p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-lg font-semibold text-pico-ink tabular-nums">
                  Saved patterns ({concepts.length})
                </h2>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={concepts.length === 0}
                    onClick={exportLearning}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-pico-border px-3.5 text-sm font-medium text-pico-ink hover:bg-pico-subtle disabled:opacity-40 whitespace-nowrap"
                  >
                    <Download className="h-4 w-4" />
                    Export
                  </button>
                  <button
                    type="button"
                    disabled={concepts.length === 0}
                    onClick={onClearLearning}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-pico-border px-3.5 text-sm font-medium text-pico-danger hover:bg-red-50 disabled:opacity-40 whitespace-nowrap"
                  >
                    Clear all
                  </button>
                </div>
              </div>

              {concepts.length === 0 ? (
                <p className="text-sm text-pico-muted">
                  No learned patterns yet. As you give PICO local commands, compact patterns appear here for your review.
                </p>
              ) : (
                <ul className="divide-y divide-pico-border">
                  {concepts.map((c) => (
                    <li key={c.id} className="flex items-center justify-between gap-4 py-3">
                      <div className="min-w-0">
                        <p className="truncate text-[15px] font-medium text-pico-ink">
                          “{c.normalizedPhrase}”
                        </p>
                        <p className="mt-0.5 text-xs text-pico-muted tabular-nums">
                          <span>Intent: {c.canonicalIntent}</span>
                          <span aria-hidden="true"> · </span>
                          <span>Risk: {c.riskLevel}</span>
                          <span aria-hidden="true"> · </span>
                          <span>Seen {c.observations}×</span>
                          <span aria-hidden="true"> · </span>
                          <span>{c.promoted ? 'Promoted' : 'Candidate'}</span>
                        </p>
                      </div>
                      <button
                        type="button"
                        aria-label={`Remove ${c.normalizedPhrase}`}
                        onClick={() => onDeleteConcept(c.id)}
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-pico-muted hover:bg-red-50 hover:text-pico-danger"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-2xl border border-pico-border bg-pico-surface p-6 space-y-4">
              <div>
                <h2 className="text-lg font-semibold text-pico-ink">Backup & storage</h2>
                <p className="mt-1 text-sm text-pico-muted tabular-nums">
                  Local browser storage used: {formatBytes(storageInfo.totalBytes)}. Exported backups redact detected passwords, PINs, and card numbers.
                </p>
              </div>
              <div className="flex flex-wrap gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    onExportBackup();
                    setBackupNotice('Backup downloaded.');
                  }}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-pico-accent px-4 text-sm font-medium text-white hover:bg-pico-accent-hover whitespace-nowrap"
                >
                  <Download className="h-4 w-4" />
                  Export backup
                </button>
                <input
                  ref={importRef}
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    const reader = new FileReader();
                    reader.onload = () => {
                      try {
                        const validated = validateBackupJson(String(reader.result ?? ''));
                        onImportBackup(validated);
                        setBackupNotice(`Restored ${validated.conversations.length} conversation(s).`);
                      } catch (err) {
                        setBackupNotice(err instanceof Error ? err.message : 'Backup import failed.');
                      }
                    };
                    reader.readAsText(f);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => importRef.current?.click()}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-pico-border px-4 text-sm font-medium text-pico-ink hover:bg-pico-subtle whitespace-nowrap"
                >
                  <Upload className="h-4 w-4" />
                  Import backup
                </button>
                {!confirmReset ? (
                  <button
                    type="button"
                    onClick={() => setConfirmReset(true)}
                    className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-pico-border px-4 text-sm font-medium text-pico-danger hover:bg-red-50 whitespace-nowrap"
                  >
                    Reset local data
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onResetAllData();
                        setConfirmReset(false);
                        setBackupNotice('All local records cleared.');
                      }}
                      className="min-h-[42px] rounded-xl bg-pico-danger px-4 text-sm font-medium text-white whitespace-nowrap"
                    >
                      Confirm reset
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmReset(false)}
                      className="min-h-[42px] rounded-xl border border-pico-border px-3 text-sm text-pico-ink whitespace-nowrap"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
              {backupNotice && <p className="text-sm text-pico-muted">{backupNotice}</p>}
            </div>
          </div>
        )}

        {tab === 'security' && (
          <div className="rounded-2xl border border-pico-border bg-pico-surface p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-pico-ink">Security & audit log</h2>
                <p className="text-sm text-pico-muted">
                  Records risk checks, confirmations, and sensitive-data redactions. Passwords and card numbers are never stored.
                </p>
              </div>
              <button
                type="button"
                disabled={auditLog.length === 0}
                onClick={onClearAudit}
                className="min-h-[40px] rounded-xl border border-pico-border px-3.5 text-sm font-medium text-pico-ink hover:bg-pico-subtle disabled:opacity-40 whitespace-nowrap"
              >
                Clear log
              </button>
            </div>

            {auditLog.length === 0 ? (
              <p className="text-sm text-pico-muted">No security events logged yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-pico-border text-xs text-pico-muted">
                    <tr>
                      <th className="py-2.5 pr-4 font-medium">Time</th>
                      <th className="py-2.5 pr-4 font-medium">Risk</th>
                      <th className="py-2.5 pr-4 font-medium">Summary</th>
                      <th className="py-2.5 font-medium">Outcome</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-pico-border">
                    {auditLog.map((entry) => (
                      <tr key={entry.id}>
                        <td className="py-3 pr-4 text-xs text-pico-muted tabular-nums whitespace-nowrap">
                          {new Date(entry.timestamp).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </td>
                        <td className="py-3 pr-4 capitalize text-pico-ink whitespace-nowrap">
                          {entry.riskLevel}
                        </td>
                        <td className="py-3 pr-4 text-pico-ink">{entry.summary}</td>
                        <td className="py-3 text-xs text-pico-muted whitespace-nowrap">
                          {entry.outcome}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {tab === 'android' && (
          <div className="space-y-6">
            <div className="rounded-2xl border border-pico-border bg-pico-surface p-6 space-y-3">
              <h2 className="text-lg font-semibold text-pico-ink">Phase 0 audit summary</h2>
              <p className="text-sm text-pico-ink">{PHASE_ZERO_AUDIT.projectType}</p>
              <p className="text-sm text-pico-muted">{PHASE_ZERO_AUDIT.androidToolchainPresent}</p>
              <p className="text-sm text-pico-muted">{PHASE_ZERO_AUDIT.redesignDecision}</p>
              <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm text-pico-muted">
                {PHASE_ZERO_AUDIT.androidRestrictions.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </div>

            <div className="rounded-2xl border border-pico-border bg-pico-surface p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-lg font-semibold text-pico-ink tabular-nums">
                  Complete capability register ({visibleCapabilities.length} of {CAPABILITY_REGISTER.length})
                </h2>
                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value as 'ALL' | CapabilityCategory)}
                  className="min-h-[40px] rounded-xl border border-pico-border bg-pico-canvas px-3 text-sm text-pico-ink"
                >
                  <option value="ALL">All categories (A–I)</option>
                  {categories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-pico-border text-xs text-pico-muted">
                    <tr>
                      <th className="py-2.5 pr-4 font-medium">ID</th>
                      <th className="py-2.5 pr-4 font-medium">Capability</th>
                      <th className="py-2.5 pr-4 font-medium">Platform</th>
                      <th className="py-2.5 pr-4 font-medium">Status</th>
                      <th className="py-2.5 font-medium">Evidence / Remaining</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-pico-border">
                    {visibleCapabilities.map((item) => (
                      <tr key={item.id}>
                        <td className="py-3 pr-4 align-top font-mono text-xs text-pico-muted whitespace-nowrap">
                          {item.id}
                        </td>
                        <td className="py-3 pr-4 align-top">
                          <p className="font-medium text-pico-ink">{item.name}</p>
                          <p className="mt-0.5 text-xs text-pico-muted">{item.description}</p>
                        </td>
                        <td className="py-3 pr-4 align-top text-xs text-pico-muted whitespace-nowrap">
                          {item.platform}
                        </td>
                        <td className="py-3 pr-4 align-top font-mono text-[11px] text-pico-muted whitespace-nowrap">
                          {item.status}
                        </td>
                        <td className="py-3 align-top text-xs text-pico-muted">
                          <p>{item.evidence}</p>
                          <p className="mt-1 text-pico-ink">Next: {item.remainingWork}</p>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-2xl border border-pico-border bg-pico-surface p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-lg font-semibold text-pico-ink">
                  Native Android source (/android-pico)
                </h2>
                <button
                  type="button"
                  disabled={!sourceContent}
                  onClick={() => {
                    navigator.clipboard?.writeText(sourceContent);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1800);
                  }}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-pico-border px-3.5 text-sm font-medium text-pico-ink hover:bg-pico-subtle disabled:opacity-40 whitespace-nowrap"
                >
                  {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  {copied ? 'Copied' : 'Copy file'}
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                {ANDROID_KEY_FILES.map((file) => (
                  <button
                    key={file.path}
                    type="button"
                    onClick={() => void loadAndroidSource(file.path)}
                    className={`min-h-[38px] rounded-lg border px-3 text-xs font-mono transition-colors whitespace-nowrap ${
                      selectedSourcePath === file.path
                        ? 'border-pico-accent bg-pico-accent-soft text-pico-accent'
                        : 'border-pico-border bg-pico-canvas text-pico-ink hover:bg-pico-subtle'
                    }`}
                  >
                    {file.label}
                  </button>
                ))}
              </div>

              {sourceError ? (
                <p className="text-sm text-pico-danger">{sourceError}</p>
              ) : sourceLoading ? (
                <p className="text-sm text-pico-muted">Loading source file…</p>
              ) : (
                <pre className="max-h-96 overflow-auto rounded-xl bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-100">
                  {sourceContent}
                </pre>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
