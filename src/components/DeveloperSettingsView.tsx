import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Archive,
  ArrowLeft,
  Brain,
  Check,
  CheckCircle2,
  Cpu,
  Download,
  FileArchive,
  Info,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Share2,
  ShieldCheck,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { formatBytes } from '../pico/backup';
import { CAPABILITY_REGISTER } from '../pico/capabilityRegister';
import { detectChromeBuiltInAi, type ChromeAiCapabilities } from '../pico/chromeAiProvider';
import {
  LEARNING_CATEGORY_LABELS,
  LEARNING_SCHEMA_VERSION,
  LEARNING_STATUS_LABELS,
  buildLearningExportBundle,
  createStructuredLearningRecord,
  findPromotedMatch,
  getRecordCategory,
  getRecordStatus,
  validateLearningExportBundle,
} from '../pico/learningEngine';
import { STORAGE_SCHEMA_VERSION } from '../pico/storage';
import type {
  LearningApprovalStatus,
  LearningCategory,
  LearningConcept,
  RiskLevel,
  UserPreferences,
} from '../pico/types';

type DevTab = 'source' | 'learning' | 'diagnostics' | 'capabilities' | 'system';

interface ExportManifestResponse {
  generatedAt: string;
  archiveFilename: string;
  includedFileCount: number;
  archiveEntryCount?: number;
  includesManifestInTotals?: boolean;
  manifestRule?: string;
  includedTotalBytes: number;
  includedDirectories: string[];
  requiredFilesPresent: boolean;
  missingRequiredFiles: string[];
  secretScanPassed: boolean;
  secretScanFindings: Array<{ path: string; rule: string }>;
  excluded: Record<string, number>;
  excludedCategories: string[];
  sampleEntries: string[];
  omissionsNote: string;
  serverRuntime?: {
    nodeVersion: string;
    platform: string;
    arch: string;
    onlineAiConfigured: boolean;
  };
}

interface FreeTierStatusResponse {
  model: string;
  billingRequired: boolean;
  requestsToday: number;
  dailySoftCap: number;
  quotaExhausted: boolean;
  imageGeneration?: {
    availableZeroCost: boolean;
    status: string;
    detail: string;
  };
  chromeBuiltInAiWebViewNote?: string;
}

interface LastExportResult {
  filename: string;
  sizeBytes: number; // actual measured compressed .zip Blob.size
  sourceBytes?: number; // uncompressed source content bytes for that export
  sourceFileCount?: number; // source files excluding EXPORT_MANIFEST.json
  entryCount: number; // total entries inside .zip including EXPORT_MANIFEST.json
  excludedCount: number;
  secretScan: string;
  headerVerified?: boolean;
  exportedAt: string;
  blob?: Blob;
}

interface DeveloperSettingsViewProps {
  prefs: UserPreferences;
  onUpdatePrefs: (next: UserPreferences) => void;
  concepts: LearningConcept[];
  onAddLearningRecord: (record: LearningConcept) => void;
  onImportLearningRecords: (records: LearningConcept[]) => void;
  onSetLearningStatus: (id: string, status: LearningApprovalStatus) => void;
  onDeleteLearningRecord: (id: string) => void;
  onClearLearningCategories: (categories: LearningCategory[]) => void;
  onClearAllLearning: () => void;
  onBack: () => void;
}

const ALL_CATEGORIES: LearningCategory[] = [
  'alias',
  'correction',
  'preference',
  'observation',
  'procedure',
];

const LAST_EXPORT_META_KEY = 'pico.dev.lastSourceExport.v1';

function formatTime(ts?: number): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function DeveloperSettingsView({
  prefs,
  onUpdatePrefs,
  concepts,
  onAddLearningRecord,
  onImportLearningRecords,
  onSetLearningStatus,
  onDeleteLearningRecord,
  onClearLearningCategories,
  onClearAllLearning,
  onBack,
}: DeveloperSettingsViewProps) {
  const [tab, setTab] = useState<DevTab>('source');

  // Section A: Source export state
  const [manifest, setManifest] = useState<ExportManifestResponse | null>(null);
  const [manifestLoading, setManifestLoading] = useState(false);
  const [manifestError, setManifestError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<number | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [lastExport, setLastExport] = useState<LastExportResult | null>(() => {
    try {
      const raw = localStorage.getItem(LAST_EXPORT_META_KEY);
      return raw ? (JSON.parse(raw) as LastExportResult) : null;
    } catch {
      return null;
    }
  });
  const exportAbortRef = useRef<AbortController | null>(null);

  // Section B: Learning inspection & management state
  const [searchQuery, setSearchQuery] = useState('');
  const [catFilter, setCatFilter] = useState<LearningCategory | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<LearningApprovalStatus | 'all'>('all');
  const [selectedExportCats, setSelectedExportCats] = useState<LearningCategory[]>([...ALL_CATEGORIES]);
  const [confirmClearMode, setConfirmClearMode] = useState<'none' | 'category' | 'all'>('none');
  const [learningNotice, setLearningNotice] = useState<string | null>(null);
  const [newCategory, setNewCategory] = useState<Exclude<LearningCategory, 'observation'>>('alias');
  const [newPhrase, setNewPhrase] = useState('');
  const [newIntent, setNewIntent] = useState('lookup_contact');
  const [newTarget, setNewTarget] = useState('');
  const [newRisk, setNewRisk] = useState<RiskLevel>('low');
  const [newReason, setNewReason] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const learningFileInputRef = useRef<HTMLInputElement | null>(null);

  // Section C: Diagnostics state
  const [storageCheck, setStorageCheck] = useState<'untested' | 'passed' | 'failed'>('untested');
  const [offlineMatchCheck, setOfflineMatchCheck] = useState<string | null>(null);

  // Section D: Capabilities filter
  const [capModeFilter, setCapModeFilter] = useState<'all' | 'offline' | 'online'>('all');

  // Section E: Free-tier & Chrome AI diagnostics
  const [freeTierStatus, setFreeTierStatus] = useState<FreeTierStatusResponse | null>(null);
  const [chromeAiStatus, setChromeAiStatus] = useState<ChromeAiCapabilities | null>(null);

  async function loadManifest() {
    setManifestLoading(true);
    setManifestError(null);
    try {
      const res = await fetch('/api/developer/export-manifest', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      setManifest(data as ExportManifestResponse);
    } catch (err) {
      setManifestError(err instanceof Error ? err.message : 'Unable to inspect project source.');
    } finally {
      setManifestLoading(false);
    }
  }

  async function loadFreeTierAndChromeAi() {
    try {
      const res = await fetch('/api/developer/free-tier-status', { cache: 'no-store' });
      if (res.ok) {
        setFreeTierStatus((await res.json()) as FreeTierStatusResponse);
      }
    } catch {
      setFreeTierStatus(null);
    }
    try {
      setChromeAiStatus(await detectChromeBuiltInAi());
    } catch {
      setChromeAiStatus(null);
    }
  }

  useEffect(() => {
    void loadManifest();
    void loadFreeTierAndChromeAi();
    return () => exportAbortRef.current?.abort();
  }, []);

  async function handleExportSourceZip() {
    exportAbortRef.current?.abort();
    const controller = new AbortController();
    exportAbortRef.current = controller;

    setExporting(true);
    setExportError(null);
    setExportProgress(0);

    try {
      const res = await fetch('/api/developer/export-source', {
        cache: 'no-store',
        signal: controller.signal,
      });

      if (!res.ok) {
        let msg = `Export failed (HTTP ${res.status}).`;
        try {
          const errJson = await res.json();
          if (errJson?.error) msg = errJson.error;
        } catch {
          // keep fallback
        }
        throw new Error(msg);
      }

      const contentLengthHeader = Number(res.headers.get('Content-Length') || 0);
      const archiveBytesHeader = Number(res.headers.get('X-Pico-Archive-Bytes') || 0);
      const sourceBytesHeader = Number(res.headers.get('X-Pico-Source-Bytes') || 0);
      const sourceFileCountHeader = Number(res.headers.get('X-Pico-Source-File-Count') || 0);
      const expectedHeaderBytes = archiveBytesHeader > 0 ? archiveBytesHeader : contentLengthHeader;
      const filename = res.headers.get('X-Pico-Filename') || `pico-source-${Date.now()}.zip`;
      const entryCount = Number(res.headers.get('X-Pico-Entry-Count') || 0);
      const excludedCount = Number(res.headers.get('X-Pico-Excluded-Count') || 0);
      const secretScan = res.headers.get('X-Pico-Secret-Scan') || 'unknown';

      const reader = res.body?.getReader();
      let blob: Blob;
      if (reader) {
        const chunks: BlobPart[] = [];
        let received = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            received += value.byteLength;
            if (expectedHeaderBytes > 0) {
              setExportProgress(Math.min(100, Math.round((received / expectedHeaderBytes) * 100)));
            }
          }
        }
        blob = new Blob(chunks, { type: 'application/zip' });
      } else {
        blob = await res.blob();
      }

      if (blob.size < 256) {
        throw new Error(`Received ZIP archive is unexpectedly small (${blob.size} bytes).`);
      }
      if (archiveBytesHeader > 0 && blob.size !== archiveBytesHeader) {
        throw new Error(
          `Downloaded ZIP size mismatch: received ${blob.size.toLocaleString()} bytes, expected ${archiveBytesHeader.toLocaleString()} bytes (X-Pico-Archive-Bytes).`
        );
      }
      if (contentLengthHeader > 0 && blob.size !== contentLengthHeader) {
        throw new Error(
          `Downloaded ZIP size mismatch: received ${blob.size.toLocaleString()} bytes, expected ${contentLengthHeader.toLocaleString()} bytes (Content-Length).`
        );
      }

      const headerVerified =
        (archiveBytesHeader > 0 && blob.size === archiveBytesHeader) ||
        (contentLengthHeader > 0 && blob.size === contentLengthHeader);

      setExportProgress(100);

      // Trigger browser save only after actual byte length is received and validated
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);

      const meta: LastExportResult = {
        filename,
        sizeBytes: blob.size,
        sourceBytes: sourceBytesHeader > 0 ? sourceBytesHeader : undefined,
        sourceFileCount: sourceFileCountHeader > 0 ? sourceFileCountHeader : undefined,
        entryCount,
        excludedCount,
        secretScan,
        headerVerified,
        exportedAt: new Date().toISOString(),
        blob,
      };
      setLastExport(meta);
      try {
        const { blob: _ignored, ...persistable } = meta;
        localStorage.setItem(LAST_EXPORT_META_KEY, JSON.stringify(persistable));
      } catch {
        // Ignore quota errors
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setExportError('Source export cancelled.');
      } else {
        setExportError(err instanceof Error ? err.message : 'Unable to export source archive.');
      }
    } finally {
      exportAbortRef.current = null;
      setExporting(false);
    }
  }

  async function handleShareLastExport() {
    if (!lastExport?.blob) return;
    const file = new File([lastExport.blob], lastExport.filename, { type: 'application/zip' });
    const nav = navigator as Navigator & {
      canShare?: (data: { files: File[] }) => boolean;
      share?: (data: { files: File[]; title?: string }) => Promise<void>;
    };
    if (nav.canShare && nav.share && nav.canShare({ files: [file] })) {
      try {
        await nav.share({ files: [file], title: lastExport.filename });
        return;
      } catch {
        // Fall through to standard download
      }
    }
    const url = URL.createObjectURL(lastExport.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = lastExport.filename;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const filteredConcepts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return concepts.filter((c) => {
      if (catFilter !== 'all' && getRecordCategory(c) !== catFilter) return false;
      if (statusFilter !== 'all' && getRecordStatus(c) !== statusFilter) return false;
      if (!q) return true;
      const hay = `${c.normalizedPhrase} ${c.canonicalIntent} ${c.targetValue ?? ''} ${c.reason ?? ''} ${c.provenance ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [concepts, searchQuery, catFilter, statusFilter]);

  const learningCounts = useMemo(() => {
    const byCat: Record<LearningCategory, number> = {
      alias: 0,
      correction: 0,
      preference: 0,
      observation: 0,
      procedure: 0,
    };
    let proposed = 0;
    let approved = 0;
    let observed = 0;
    let rejected = 0;
    for (const c of concepts) {
      byCat[getRecordCategory(c)] += 1;
      const st = getRecordStatus(c);
      if (st === 'proposed') proposed += 1;
      else if (st === 'approved') approved += 1;
      else if (st === 'rejected') rejected += 1;
      else observed += 1;
    }
    return { byCat, proposed, approved, observed, rejected };
  }, [concepts]);

  function handleAddRecord() {
    setLearningNotice(null);
    try {
      const record = createStructuredLearningRecord({
        category: newCategory,
        phrase: newPhrase,
        canonicalIntent: newIntent,
        targetValue: newTarget || undefined,
        reason: newReason || undefined,
        riskLevel: newRisk,
        approveImmediately: false, // Always enters review queue first
      });
      onAddLearningRecord(record);
      setNewPhrase('');
      setNewTarget('');
      setNewReason('');
      setShowAddForm(false);
      setLearningNotice('Saved as "Proposed (needs review)". Approve it below to enable offline matching.');
    } catch (err) {
      setLearningNotice(err instanceof Error ? err.message : 'Could not add learning entry.');
    }
  }

  function handleExportLearning() {
    if (selectedExportCats.length === 0) {
      setLearningNotice('Select at least one learning category to export.');
      return;
    }
    const bundle = buildLearningExportBundle(concepts, selectedExportCats);
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pico-learning-export-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setLearningNotice(
      `Exported ${bundle.recordCount} learning record(s) separately from the application source ZIP.`
    );
  }

  function handleImportLearningFile(file: File) {
    setLearningNotice(null);
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = typeof reader.result === 'string' ? reader.result : '';
        const imported = validateLearningExportBundle(text);
        onImportLearningRecords(imported);
        setLearningNotice(
          `Imported ${imported.length} record(s) as "Proposed (needs review)". Nothing auto-executes.`
        );
      } catch (err) {
        setLearningNotice(err instanceof Error ? err.message : 'Import failed.');
      }
    };
    reader.readAsText(file);
  }

  function runStoragePersistenceCheck() {
    const key = 'pico.dev.persistenceProbe';
    const token = `probe_${Date.now()}`;
    try {
      localStorage.setItem(key, token);
      const readBack = localStorage.getItem(key);
      localStorage.removeItem(key);
      setStorageCheck(readBack === token ? 'passed' : 'failed');
    } catch {
      setStorageCheck('failed');
    }
  }

  function runOfflineLookupCheck() {
    const firstApproved = concepts.find((c) => getRecordStatus(c) === 'approved');
    if (!firstApproved) {
      setOfflineMatchCheck('No approved records exist yet. Approve a learning record in Section B to test local offline matching.');
      return;
    }
    const matched = findPromotedMatch(concepts, firstApproved.normalizedPhrase);
    if (matched && matched.id === firstApproved.id) {
      setOfflineMatchCheck(`Passed: "${firstApproved.normalizedPhrase}" matched locally offline (${matched.canonicalIntent}).`);
    } else {
      setOfflineMatchCheck('Failed: approved entry was not returned by local matcher.');
    }
  }

  const tabs: Array<{ id: DevTab; label: string; icon: typeof Archive }> = [
    { id: 'source', label: 'A. App Source', icon: FileArchive },
    { id: 'learning', label: 'B. Learning', icon: Brain },
    { id: 'diagnostics', label: 'C. Diagnostics', icon: Activity },
    { id: 'capabilities', label: 'D. Capabilities', icon: Cpu },
    { id: 'system', label: 'E. System Info', icon: Info },
  ];

  const filteredCapabilities = CAPABILITY_REGISTER.filter((cap) => {
    if (capModeFilter === 'offline') return !cap.requiresInternet;
    if (capModeFilter === 'online') return cap.requiresInternet;
    return true;
  });

  const navWithShare = navigator as Navigator & { canShare?: (data: { files: File[] }) => boolean };
  const canShareZip = Boolean(
    lastExport?.blob &&
      typeof navWithShare.canShare === 'function' &&
      navWithShare.canShare({ files: [new File([lastExport.blob], lastExport.filename, { type: 'application/zip' })] })
  );

  return (
    <div className="flex flex-1 flex-col overflow-y-auto bg-pico-canvas">
      <div className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-pico-border pb-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              className="flex min-h-[44px] items-center gap-2 rounded-xl border border-pico-border bg-pico-surface px-3.5 text-sm font-medium text-pico-ink hover:bg-pico-subtle transition-colors"
            >
              <ArrowLeft className="h-4 w-4" />
              Back
            </button>
            <div>
              <h1 className="font-display text-xl font-semibold text-pico-ink">
                Developer Settings
              </h1>
              <p className="text-xs text-pico-muted">
                Hidden diagnostics, complete source export, and learning inspection
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-lg bg-pico-accent-soft px-2.5 py-1 text-xs font-medium text-pico-accent">
            <ShieldCheck className="h-3.5 w-3.5" />
            Not listed in main menu
          </span>
        </div>

        <div className="flex gap-2 overflow-x-auto pb-1">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl border px-3.5 text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'border-pico-accent bg-pico-accent text-white'
                    : 'border-pico-border bg-pico-surface text-pico-ink hover:bg-pico-subtle'
                }`}
              >
                <Icon className="h-4 w-4" />
                {t.label}
              </button>
            );
          })}
        </div>

        {/* SECTION A: APPLICATION SOURCE EXPORT */}
        {tab === 'source' && (
          <section className="space-y-4">
            <div className="rounded-2xl border border-pico-border bg-pico-surface p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-semibold text-pico-ink">
                    Complete Application Source ZIP
                  </h2>
                  <p className="mt-1 text-sm text-pico-muted max-w-2xl">
                    Exports the full PICO project source tree (web companion, server, and native Kotlin Android project) into a timestamped ZIP file. Strictly excludes secrets, personal conversations, notes, media, learned data, caches, and dependencies.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void loadManifest()}
                  disabled={manifestLoading}
                  className="flex min-h-[40px] items-center gap-2 rounded-xl border border-pico-border px-3 text-xs font-medium text-pico-ink hover:bg-pico-subtle disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${manifestLoading ? 'animate-spin' : ''}`} />
                  Refresh manifest
                </button>
              </div>

              {manifestError && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
                  {manifestError}
                </div>
              )}

              {manifest && (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-xl border border-pico-border bg-pico-canvas p-3">
                    <p className="text-xs text-pico-muted">Included files</p>
                    <p className="mt-1 font-mono text-base font-semibold text-pico-ink">
                      {manifest.includedFileCount}
                    </p>
                    <p className="mt-0.5 text-[11px] text-pico-muted">
                      + EXPORT_MANIFEST.json ({manifest.archiveEntryCount ?? manifest.includedFileCount + 1} in ZIP)
                    </p>
                  </div>
                  <div className="rounded-xl border border-pico-border bg-pico-canvas p-3">
                    <p className="text-xs text-pico-muted">Source content (uncompressed)</p>
                    <p className="mt-1 font-mono text-base font-semibold text-pico-ink">
                      {formatBytes(manifest.includedTotalBytes)}
                    </p>
                    <p className="mt-0.5 text-[11px] text-pico-muted">
                      {manifest.includedTotalBytes.toLocaleString()} bytes before compression
                    </p>
                  </div>
                  <div className="rounded-xl border border-pico-border bg-pico-canvas p-3">
                    <p className="text-xs text-pico-muted">Required files</p>
                    <p className={`mt-1 text-sm font-semibold ${manifest.requiredFilesPresent ? 'text-emerald-700' : 'text-red-700'}`}>
                      {manifest.requiredFilesPresent ? 'All present' : `${manifest.missingRequiredFiles.length} missing`}
                    </p>
                  </div>
                  <div className="rounded-xl border border-pico-border bg-pico-canvas p-3">
                    <p className="text-xs text-pico-muted">Secret scan</p>
                    <p className={`mt-1 text-sm font-semibold ${manifest.secretScanPassed ? 'text-emerald-700' : 'text-red-700'}`}>
                      {manifest.secretScanPassed ? 'Passed (0 findings)' : `${manifest.secretScanFindings.length} finding(s)`}
                    </p>
                  </div>
                </div>
              )}
              {manifest && (
                <p className="text-xs text-pico-muted">
                  Download ZIP (compressed) size is measured directly from the generated archive bytes after you export — it is smaller than the uncompressed source content above.
                </p>
              )}

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => void handleExportSourceZip()}
                  disabled={exporting}
                  className="flex min-h-[48px] items-center gap-2 rounded-xl bg-pico-accent px-5 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60 transition-opacity"
                >
                  {exporting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Exporting{exportProgress !== null ? ` (${exportProgress}%)` : '…'}
                    </>
                  ) : (
                    <>
                      <Download className="h-4 w-4" />
                      Export complete source ZIP
                    </>
                  )}
                </button>
                {exporting && (
                  <button
                    type="button"
                    onClick={() => exportAbortRef.current?.abort()}
                    className="flex min-h-[48px] items-center gap-2 rounded-xl border border-pico-border px-4 text-sm font-medium text-pico-ink hover:bg-pico-subtle"
                  >
                    <X className="h-4 w-4" />
                    Cancel
                  </button>
                )}
                {lastExport?.blob && !exporting && (
                  <button
                    type="button"
                    onClick={() => void handleShareLastExport()}
                    className="flex min-h-[48px] items-center gap-2 rounded-xl border border-pico-border bg-pico-surface px-4 text-sm font-medium text-pico-ink hover:bg-pico-subtle"
                  >
                    <Share2 className="h-4 w-4" />
                    {canShareZip ? 'Share archive' : 'Download again'}
                  </button>
                )}
              </div>

              {exportError && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
                  {exportError}
                </div>
              )}

              {lastExport && (() => {
                const hasSourceBytes = typeof lastExport.sourceBytes === 'number' && lastExport.sourceBytes > 0;
                const savedBytes = hasSourceBytes ? lastExport.sourceBytes! - lastExport.sizeBytes : null;
                const savedPct =
                  hasSourceBytes && savedBytes !== null && savedBytes > 0
                    ? Math.round((savedBytes / lastExport.sourceBytes!) * 100)
                    : null;
                return (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-sm text-emerald-950 space-y-1.5">
                    <div className="flex items-center gap-2 font-semibold">
                      <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                      Last completed export
                    </div>
                    <p className="font-mono text-xs break-all">{lastExport.filename}</p>
                    <div className="grid gap-1.5 text-xs text-emerald-900 sm:grid-cols-2">
                      <p>
                        <strong>Download ZIP (compressed):</strong> {formatBytes(lastExport.sizeBytes)} ({lastExport.sizeBytes.toLocaleString()} bytes)
                      </p>
                      {hasSourceBytes && (
                        <p>
                          <strong>Source content (uncompressed):</strong> {formatBytes(lastExport.sourceBytes!)} ({lastExport.sourceBytes!.toLocaleString()} bytes)
                        </p>
                      )}
                      {savedBytes !== null && savedBytes > 0 && (
                        <p>
                          <strong>Compression saved:</strong> {formatBytes(savedBytes)} ({savedPct}%)
                        </p>
                      )}
                      <p>
                        <strong>Included files:</strong>{' '}
                        {lastExport.sourceFileCount
                          ? `${lastExport.sourceFileCount} source + manifest (${lastExport.entryCount} ZIP entries)`
                          : `${lastExport.entryCount} ZIP entries`}
                      </p>
                    </div>
                    <p className="text-[11px] text-emerald-900/90">
                      Excluded: {lastExport.excludedCount} · Secret scan: {lastExport.secretScan}
                      {lastExport.headerVerified ? ' · Byte count verified against server headers' : ''} · {new Date(lastExport.exportedAt).toLocaleString()}
                    </p>
                  </div>
                );
              })()}
            </div>

            {manifest && (
              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-2xl border border-pico-border bg-pico-surface p-5 space-y-2">
                  <h3 className="text-sm font-semibold text-pico-ink">Included directories</h3>
                  <p className="font-mono text-xs text-pico-muted">
                    {manifest.includedDirectories.join(', ')}
                  </p>
                  <h3 className="pt-2 text-sm font-semibold text-pico-ink">Sample entries</h3>
                  <ul className="space-y-1 font-mono text-xs text-pico-muted">
                    {manifest.sampleEntries.map((entry) => (
                      <li key={entry} className="truncate">{entry}</li>
                    ))}
                  </ul>
                </div>

                <div className="rounded-2xl border border-pico-border bg-pico-surface p-5 space-y-2">
                  <h3 className="text-sm font-semibold text-pico-ink">Explicitly excluded</h3>
                  <ul className="list-disc pl-4 space-y-1 text-xs text-pico-muted leading-relaxed">
                    {manifest.excludedCategories.map((cat) => (
                      <li key={cat}>{cat}</li>
                    ))}
                  </ul>
                  <p className="pt-2 text-xs text-pico-muted">
                    Note: Running inside a compiled Android APK without a bundled source tree cannot reconstruct build-time Kotlin files. See <span className="font-mono">SourceExportManager.kt</span> in <span className="font-mono">/android-pico</span>.
                  </p>
                </div>
              </div>
            )}
          </section>
        )}

        {/* SECTION B: PICO LEARNING INSPECTION & MANAGEMENT */}
        {tab === 'learning' && (
          <section className="space-y-4">
            <div className="rounded-2xl border border-pico-border bg-pico-surface p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-semibold text-pico-ink">
                    PICO Learning Store
                  </h2>
                  <p className="text-sm text-pico-muted">
                    Inspect, approve, reject, add, search, export, or delete local learning entries. Repeated observations never grant execution authority automatically.
                  </p>
                </div>
                <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-xl border border-pico-border px-3.5 text-sm font-medium text-pico-ink">
                  <input
                    type="checkbox"
                    checked={prefs.saveLearning}
                    onChange={(e) => onUpdatePrefs({ ...prefs, saveLearning: e.target.checked })}
                    className="h-4 w-4 accent-pico-accent"
                  />
                  Learning enabled
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="rounded-xl border border-pico-border bg-pico-canvas p-3">
                  <p className="text-xs text-pico-muted">Total records</p>
                  <p className="font-mono text-base font-semibold text-pico-ink">{concepts.length}</p>
                </div>
                <div className="rounded-xl border border-pico-border bg-pico-canvas p-3">
                  <p className="text-xs text-pico-muted">Proposed (review)</p>
                  <p className="font-mono text-base font-semibold text-amber-700">{learningCounts.proposed}</p>
                </div>
                <div className="rounded-xl border border-pico-border bg-pico-canvas p-3">
                  <p className="text-xs text-pico-muted">Approved</p>
                  <p className="font-mono text-base font-semibold text-emerald-700">{learningCounts.approved}</p>
                </div>
                <div className="rounded-xl border border-pico-border bg-pico-canvas p-3">
                  <p className="text-xs text-pico-muted">Observed only</p>
                  <p className="font-mono text-base font-semibold text-pico-ink">{learningCounts.observed}</p>
                </div>
              </div>

              {learningNotice && (
                <div className="rounded-xl border border-pico-accent/30 bg-pico-accent-soft px-4 py-2.5 text-sm text-pico-ink">
                  {learningNotice}
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-pico-muted" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search phrase, intent, provenance…"
                    className="min-h-[44px] w-full rounded-xl border border-pico-border bg-pico-canvas pl-9 pr-3 text-sm text-pico-ink focus:border-pico-accent focus:outline-none"
                  />
                </div>
                <select
                  value={catFilter}
                  onChange={(e) => setCatFilter(e.target.value as LearningCategory | 'all')}
                  aria-label="Filter by category"
                  className="min-h-[44px] rounded-xl border border-pico-border bg-pico-canvas px-3 text-sm text-pico-ink"
                >
                  <option value="all">All categories</option>
                  {ALL_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {LEARNING_CATEGORY_LABELS[c]} ({learningCounts.byCat[c]})
                    </option>
                  ))}
                </select>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as LearningApprovalStatus | 'all')}
                  aria-label="Filter by status"
                  className="min-h-[44px] rounded-xl border border-pico-border bg-pico-canvas px-3 text-sm text-pico-ink"
                >
                  <option value="all">All statuses</option>
                  <option value="observed">Observed</option>
                  <option value="proposed">Proposed</option>
                  <option value="approved">Approved</option>
                  <option value="rejected">Rejected</option>
                </select>
                <button
                  type="button"
                  onClick={() => setShowAddForm((prev) => !prev)}
                  className="flex min-h-[44px] items-center gap-1.5 rounded-xl bg-pico-accent px-3.5 text-sm font-medium text-white"
                >
                  <Plus className="h-4 w-4" />
                  Add entry
                </button>
              </div>

              {showAddForm && (
                <div className="rounded-xl border border-pico-border bg-pico-canvas p-4 space-y-3">
                  <p className="text-sm font-semibold text-pico-ink">
                    New structured learning record (starts as Proposed for review)
                  </p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <select
                      value={newCategory}
                      onChange={(e) => setNewCategory(e.target.value as Exclude<LearningCategory, 'observation'>)}
                      className="min-h-[42px] rounded-xl border border-pico-border bg-pico-surface px-3 text-sm"
                    >
                      <option value="alias">Command alias</option>
                      <option value="correction">User correction</option>
                      <option value="preference">Learned preference</option>
                      <option value="procedure">Reusable procedure</option>
                    </select>
                    <select
                      value={newRisk}
                      onChange={(e) => setNewRisk(e.target.value as RiskLevel)}
                      className="min-h-[42px] rounded-xl border border-pico-border bg-pico-surface px-3 text-sm"
                    >
                      <option value="low">Risk: low</option>
                      <option value="normal">Risk: normal</option>
                      <option value="elevated">Risk: elevated</option>
                      <option value="high">Risk: high</option>
                    </select>
                    <input
                      type="text"
                      value={newPhrase}
                      onChange={(e) => setNewPhrase(e.target.value)}
                      placeholder="Trigger phrase (e.g. ring my daughter)"
                      className="min-h-[42px] rounded-xl border border-pico-border bg-pico-surface px-3 text-sm"
                    />
                    <input
                      type="text"
                      value={newIntent}
                      onChange={(e) => setNewIntent(e.target.value)}
                      placeholder="Canonical intent (e.g. lookup_contact)"
                      className="min-h-[42px] rounded-xl border border-pico-border bg-pico-surface px-3 text-sm"
                    />
                    <input
                      type="text"
                      value={newTarget}
                      onChange={(e) => setNewTarget(e.target.value)}
                      placeholder="Mapped value / note (optional)"
                      className="min-h-[42px] rounded-xl border border-pico-border bg-pico-surface px-3 text-sm"
                    />
                    <input
                      type="text"
                      value={newReason}
                      onChange={(e) => setNewReason(e.target.value)}
                      placeholder="Provenance / reason (optional)"
                      className="min-h-[42px] rounded-xl border border-pico-border bg-pico-surface px-3 text-sm"
                    />
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={handleAddRecord}
                      className="min-h-[40px] rounded-xl bg-pico-accent px-4 text-sm font-medium text-white"
                    >
                      Save as proposed
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowAddForm(false)}
                      className="min-h-[40px] rounded-xl border border-pico-border px-4 text-sm font-medium text-pico-ink"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              <div className="space-y-2.5">
                {filteredConcepts.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-pico-border px-4 py-6 text-center text-sm text-pico-muted">
                    No learning records match the current filter.
                  </p>
                ) : (
                  filteredConcepts.map((item) => {
                    const cat = getRecordCategory(item);
                    const status = getRecordStatus(item);
                    return (
                      <div
                        key={item.id}
                        className="rounded-xl border border-pico-border bg-pico-canvas p-4 space-y-2"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-semibold text-pico-ink break-words">
                              “{item.normalizedPhrase}”
                            </p>
                            <p className="mt-0.5 text-xs text-pico-muted">
                              {LEARNING_CATEGORY_LABELS[cat]} · Intent: <span className="font-mono text-pico-ink">{item.canonicalIntent}</span>
                              {item.targetValue ? ` → ${item.targetValue}` : ''}
                            </p>
                          </div>
                          <span
                            className={`rounded-md px-2 py-0.5 text-xs font-medium ${
                              status === 'approved'
                                ? 'bg-emerald-100 text-emerald-800'
                                : status === 'proposed'
                                  ? 'bg-amber-100 text-amber-800'
                                  : status === 'rejected'
                                    ? 'bg-red-100 text-red-800'
                                    : 'bg-slate-200/80 text-slate-700'
                            }`}
                          >
                            {LEARNING_STATUS_LABELS[status]}
                          </span>
                        </div>
                        <p className="text-xs text-pico-muted leading-relaxed">
                          Provenance: {item.provenance ?? 'repeated_observation'} · Risk: {item.riskLevel} · Confidence: {Math.round(item.confidence * 100)}% · Observations: {item.observations} · Updated: {formatTime(item.updatedAt)}
                        </p>
                        {item.reason && (
                          <p className="text-xs text-pico-ink/80">Reason: {item.reason}</p>
                        )}
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {status !== 'approved' && item.riskLevel !== 'critical' && (
                            <button
                              type="button"
                              onClick={() => onSetLearningStatus(item.id, 'approved')}
                              className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 text-xs font-medium text-emerald-800 hover:bg-emerald-50"
                            >
                              <Check className="h-3.5 w-3.5" />
                              Approve
                            </button>
                          )}
                          {status !== 'rejected' && (
                            <button
                              type="button"
                              onClick={() => onSetLearningStatus(item.id, 'rejected')}
                              className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 text-xs font-medium text-amber-800 hover:bg-amber-50"
                            >
                              <XCircle className="h-3.5 w-3.5" />
                              Reject
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onDeleteLearningRecord(item.id)}
                            className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-pico-border bg-white px-3 text-xs font-medium text-red-700 hover:bg-red-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Delete
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Separate Learning Data Export / Import & Clear Controls */}
            <div className="rounded-2xl border border-pico-border bg-pico-surface p-5 space-y-4">
              <div>
                <h3 className="text-base font-semibold text-pico-ink">
                  Separate Learning Data Export & Import
                </h3>
                <p className="text-xs text-pico-muted mt-0.5">
                  Strictly separate from the Application Source ZIP. Exported learning is versioned (schema v{LEARNING_SCHEMA_VERSION}) and redacted. Imported records always enter as Proposed and never auto-execute.
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                {ALL_CATEGORIES.map((cat) => {
                  const checked = selectedExportCats.includes(cat);
                  return (
                    <label key={cat} className="flex items-center gap-2 text-xs text-pico-ink cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setSelectedExportCats((prev) =>
                            e.target.checked ? [...prev, cat] : prev.filter((c) => c !== cat)
                          )
                        }
                        className="h-4 w-4 accent-pico-accent"
                      />
                      {LEARNING_CATEGORY_LABELS[cat]}
                    </label>
                  );
                })}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleExportLearning}
                  className="flex min-h-[42px] items-center gap-2 rounded-xl border border-pico-border bg-pico-canvas px-4 text-sm font-medium text-pico-ink hover:bg-pico-subtle"
                >
                  <Download className="h-4 w-4" />
                  Export selected learning JSON
                </button>
                <button
                  type="button"
                  onClick={() => learningFileInputRef.current?.click()}
                  className="flex min-h-[42px] items-center gap-2 rounded-xl border border-pico-border bg-pico-canvas px-4 text-sm font-medium text-pico-ink hover:bg-pico-subtle"
                >
                  <Upload className="h-4 w-4" />
                  Import learning JSON
                </button>
                <input
                  ref={learningFileInputRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleImportLearningFile(f);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => setConfirmClearMode('category')}
                  disabled={selectedExportCats.length === 0}
                  className="flex min-h-[42px] items-center gap-2 rounded-xl border border-amber-300 bg-white px-4 text-sm font-medium text-amber-800 hover:bg-amber-50 disabled:opacity-50"
                >
                  Clear selected categories
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearMode('all')}
                  disabled={concepts.length === 0}
                  className="flex min-h-[42px] items-center gap-2 rounded-xl border border-red-300 bg-white px-4 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                >
                  Clear all learning
                </button>
              </div>

              {confirmClearMode !== 'none' && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900 space-y-2">
                  <p className="font-medium">
                    {confirmClearMode === 'all'
                      ? `Permanently delete all ${concepts.length} local learning record(s)?`
                      : `Delete records in: ${selectedExportCats.map((c) => LEARNING_CATEGORY_LABELS[c]).join(', ')}?`}
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (confirmClearMode === 'all') onClearAllLearning();
                        else onClearLearningCategories(selectedExportCats);
                        setConfirmClearMode('none');
                        setLearningNotice('Selected learning data cleared.');
                      }}
                      className="min-h-[38px] rounded-lg bg-red-700 px-3.5 text-xs font-semibold text-white"
                    >
                      Confirm delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearMode('none')}
                      className="min-h-[38px] rounded-lg border border-pico-border bg-white px-3.5 text-xs font-medium text-pico-ink"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          </section>
        )}

        {/* SECTION C: LEARNING DIAGNOSTICS */}
        {tab === 'diagnostics' && (
          <section className="space-y-4">
            <div className="rounded-2xl border border-pico-border bg-pico-surface p-5 space-y-4">
              <h2 className="font-display text-lg font-semibold text-pico-ink">
                Learning Diagnostics
              </h2>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-pico-border bg-pico-canvas p-4 space-y-1">
                  <p className="text-sm font-semibold text-pico-ink">Web learning store</p>
                  <p className="text-xs text-emerald-700 font-medium">Available (localStorage schema v{STORAGE_SCHEMA_VERSION})</p>
                  <p className="text-xs text-pico-muted">Connected to `offlineEngine.ts` and `App.tsx`.</p>
                </div>
                <div className="rounded-xl border border-pico-border bg-pico-canvas p-4 space-y-1">
                  <p className="text-sm font-semibold text-pico-ink">Native Android Room DB</p>
                  <p className="text-xs text-amber-700 font-medium">Not running in browser preview</p>
                  <p className="text-xs text-pico-muted">Implemented in Kotlin (`PicoDatabase.kt` & `LearningEngine.kt`); requires Android device test.</p>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={runStoragePersistenceCheck}
                  className="min-h-[42px] rounded-xl border border-pico-border bg-pico-canvas px-4 text-sm font-medium text-pico-ink hover:bg-pico-subtle"
                >
                  Run storage round-trip check
                </button>
                <button
                  type="button"
                  onClick={runOfflineLookupCheck}
                  className="min-h-[42px] rounded-xl border border-pico-border bg-pico-canvas px-4 text-sm font-medium text-pico-ink hover:bg-pico-subtle"
                >
                  Test offline approved lookup
                </button>
              </div>
              {storageCheck !== 'untested' && (
                <p className={`text-sm font-medium ${storageCheck === 'passed' ? 'text-emerald-700' : 'text-red-700'}`}>
                  Storage persistence probe: {storageCheck.toUpperCase()}
                </p>
              )}
              {offlineMatchCheck && (
                <p className="text-sm text-pico-ink">{offlineMatchCheck}</p>
              )}

              <div className="border-t border-pico-border pt-4 space-y-2 text-xs text-pico-muted leading-relaxed">
                <p className="font-semibold text-pico-ink text-sm">How PICO separates memory types</p>
                <p><strong className="text-pico-ink">Local learning:</strong> Saved aliases, corrections, preferences, observations, and procedures stored on-device and inspected in Section B.</p>
                <p><strong className="text-pico-ink">Gemini online responses:</strong> Ephemeral external answers via `/api/pico/chat` (`store: false`). Gemini does not write directly into your approved procedures.</p>
                <p><strong className="text-pico-ink">Conversation history:</strong> Transcripts saved separately in `pico.conversations.v1` and excluded from source ZIP exports.</p>
                <p><strong className="text-pico-ink">Observations vs approved procedures:</strong> Repeated commands become <em>Proposed</em> for human review; only explicitly <em>Approved</em> entries participate in local matching, and SecurityGuard always enforces risk limits independently.</p>
              </div>
            </div>
          </section>
        )}

        {/* SECTION D: CAPABILITY DIAGNOSTICS */}
        {tab === 'capabilities' && (
          <section className="space-y-4">
            <div className="rounded-2xl border border-pico-border bg-pico-surface p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-semibold text-pico-ink">
                    Capability Diagnostics ({filteredCapabilities.length})
                  </h2>
                  <p className="text-xs text-pico-muted">
                    Untested or Android-only capabilities are never marked as verified working here.
                  </p>
                </div>
                <select
                  value={capModeFilter}
                  onChange={(e) => setCapModeFilter(e.target.value as 'all' | 'offline' | 'online')}
                  className="min-h-[40px] rounded-xl border border-pico-border bg-pico-canvas px-3 text-xs text-pico-ink"
                >
                  <option value="all">All modes</option>
                  <option value="offline">Works offline</option>
                  <option value="online">Requires internet</option>
                </select>
              </div>

              <div className="space-y-2">
                {filteredCapabilities.map((cap) => (
                  <div
                    key={cap.id}
                    className="rounded-xl border border-pico-border bg-pico-canvas p-3.5 text-xs space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold text-pico-ink text-sm">
                        <span className="font-mono text-pico-muted mr-2">{cap.id}</span>
                        {cap.name}
                      </p>
                      <span className="rounded-md bg-pico-surface border border-pico-border px-2 py-0.5 font-medium text-pico-ink">
                        {cap.status}
                      </span>
                    </div>
                    <p className="text-pico-muted">
                      Mode: {cap.requiresInternet ? 'Online' : 'Offline'} · Platform: {cap.platform} · Permissions: {cap.permissions}
                    </p>
                    <p className="text-pico-muted">Evidence: {cap.evidence}</p>
                    {cap.remainingWork && (
                      <p className="text-pico-muted">Remaining: {cap.remainingWork}</p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* SECTION E: SYSTEM INFORMATION */}
        {tab === 'system' && (
          <section className="space-y-4">
            <div className="rounded-2xl border border-pico-border bg-pico-surface p-5 space-y-3">
              <h2 className="font-display text-lg font-semibold text-pico-ink">
                System Information
              </h2>
              <p className="text-xs text-pico-muted">
                No private conversations, notes, contacts, media, or secret keys are shown on this screen.
              </p>
              <dl className="grid gap-3 sm:grid-cols-2 text-sm">
                <div className="rounded-xl border border-pico-border bg-pico-canvas p-3">
                  <dt className="text-xs text-pico-muted">Application</dt>
                  <dd className="font-medium text-pico-ink mt-0.5">PICO — Personal Intelligent Companion Operator</dd>
                </div>
                <div className="rounded-xl border border-pico-border bg-pico-canvas p-3">
                  <dt className="text-xs text-pico-muted">Version / Build</dt>
                  <dd className="font-mono text-xs text-pico-ink mt-0.5">0.0.0 (web-companion · android targetSdk 35)</dd>
                </div>
                <div className="rounded-xl border border-pico-border bg-pico-canvas p-3">
                  <dt className="text-xs text-pico-muted">Client runtime</dt>
                  <dd className="font-mono text-xs text-pico-ink mt-0.5 break-all">
                    {typeof navigator !== 'undefined' ? `${navigator.platform} · ${navigator.language}` : 'unknown'}
                  </dd>
                </div>
                <div className="rounded-xl border border-pico-border bg-pico-canvas p-3">
                  <dt className="text-xs text-pico-muted">Server runtime</dt>
                  <dd className="font-mono text-xs text-pico-ink mt-0.5">
                    {manifest?.serverRuntime
                      ? `Node ${manifest.serverRuntime.nodeVersion} (${manifest.serverRuntime.platform}/${manifest.serverRuntime.arch})`
                      : 'Loading…'}
                  </dd>
                </div>
                <div className="rounded-xl border border-pico-border bg-pico-canvas p-3">
                  <dt className="text-xs text-pico-muted">Storage / learning schema</dt>
                  <dd className="font-mono text-xs text-pico-ink mt-0.5">
                    localStorage v{STORAGE_SCHEMA_VERSION} · learning v{LEARNING_SCHEMA_VERSION}
                  </dd>
                </div>
                <div className="rounded-xl border border-pico-border bg-pico-canvas p-3">
                  <dt className="text-xs text-pico-muted">Online AI proxy configured</dt>
                  <dd className="font-medium text-pico-ink mt-0.5">
                    {manifest?.serverRuntime
                      ? manifest.serverRuntime.onlineAiConfigured
                        ? 'Yes (server-side key present, value hidden)'
                        : 'No'
                      : 'Unknown'}
                  </dd>
                </div>
                <div className="rounded-xl border border-pico-border bg-pico-canvas p-3 sm:col-span-2">
                  <dt className="text-xs text-pico-muted">Zero-cost free-tier AI guard</dt>
                  <dd className="text-xs text-pico-ink mt-0.5 space-y-1">
                    {freeTierStatus ? (
                      <>
                        <p className="font-mono">
                          Model: {freeTierStatus.model} · Billing required: {String(freeTierStatus.billingRequired)} · Usage today: {freeTierStatus.requestsToday}/{freeTierStatus.dailySoftCap} · Quota exhausted: {String(freeTierStatus.quotaExhausted)}
                        </p>
                        {freeTierStatus.imageGeneration && (
                          <p className="text-pico-muted">
                            Image generation (zero-cost): {freeTierStatus.imageGeneration.availableZeroCost ? 'Available' : 'Unavailable'} — {freeTierStatus.imageGeneration.detail}
                          </p>
                        )}
                      </>
                    ) : (
                      <span className="text-pico-muted">Unavailable</span>
                    )}
                  </dd>
                </div>
                <div className="rounded-xl border border-pico-border bg-pico-canvas p-3 sm:col-span-2">
                  <dt className="text-xs text-pico-muted">Chrome built-in AI (optional, feature-detected)</dt>
                  <dd className="text-xs text-pico-ink mt-0.5">
                    {chromeAiStatus ? chromeAiStatus.statusDetail : 'Checking browser capability…'}
                  </dd>
                </div>
                <div className="rounded-xl border border-pico-border bg-pico-canvas p-3 sm:col-span-2">
                  <dt className="text-xs text-pico-muted">Last source ZIP export</dt>
                  <dd className="font-mono text-xs text-pico-ink mt-0.5">
                    {lastExport
                      ? `${lastExport.filename} · Download ZIP: ${formatBytes(lastExport.sizeBytes)}${typeof lastExport.sourceBytes === 'number' ? ` · Source (uncompressed): ${formatBytes(lastExport.sourceBytes)}` : ''} · ${lastExport.entryCount} ZIP entries · ${new Date(lastExport.exportedAt).toLocaleString()}`
                      : 'No export completed in this browser yet'}
                  </dd>
                </div>
              </dl>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
