import { ZipArchive, type ArchiverError } from 'archiver';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

export interface ExcludedBreakdown {
  buildArtifacts: number;
  secretsOrConfig: number;
  databasesAndBackups: number;
  archives: number;
  symlinks: number;
  unlistedRootEntries: number;
  oversizedOrUnreadable: number;
}

export interface SourceExportManifest {
  generatedAt: string;
  archiveFilename: string;
  includedFileCount: number;
  archiveEntryCount: number;
  includesManifestInTotals: false;
  manifestRule: string;
  includedTotalBytes: number;
  includedDirectories: string[];
  requiredFilesPresent: boolean;
  missingRequiredFiles: string[];
  secretScanPassed: boolean;
  secretScanFindings: Array<{ path: string; rule: string }>;
  excluded: ExcludedBreakdown;
  excludedCategories: string[];
  sampleEntries: string[];
  omissionsNote: string;
}

export interface BuiltSourceArchive {
  tempPath: string;
  filename: string;
  sizeBytes: number;
  sourceTotalBytes: number;
  entryCount: number;
  manifest: SourceExportManifest;
}

const ALLOWED_ROOT_DIRS = new Set(['src', 'android-pico', 'server', '.github']);

const ALLOWED_ROOT_FILES = new Set([
  '.env.example',
  '.gitignore',
  'README.md',
  'bun.lock',
  'index.html',
  'metadata.json',
  'package-lock.json',
  'package.json',
  'server.ts',
  'tsconfig.json',
  'vite.config.ts',
]);

const REQUIRED_FILES = [
  'package.json',
  'tsconfig.json',
  'vite.config.ts',
  'server.ts',
  'index.html',
  'src/App.tsx',
  'src/main.tsx',
  'android-pico/settings.gradle.kts',
  'android-pico/app/build.gradle.kts',
  'android-pico/app/src/main/AndroidManifest.xml',
];

const EXCLUDED_DIRS = new Set([
  'node_modules',
  'dist',
  'dist-server',
  '.git',
  '.cache',
  'tmp',
  '.gradle',
  'build',
  '.idea',
  '.kotlin',
  'coverage',
]);

const BINARY_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.ico',
  '.bmp',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.mp3',
  '.wav',
  '.ogg',
  '.mp4',
  '.webm',
  '.pdf',
]);

const ARCHIVE_EXTS = new Set(['.zip', '.tar', '.gz', '.tgz', '.7z', '.rar', '.apk', '.aab']);
const DB_EXTS = new Set(['.db', '.db-wal', '.db-shm', '.sqlite', '.sqlite3']);
const SECRET_EXTS = new Set(['.keystore', '.jks', '.pem', '.p12', '.pfx', '.key', '.cert', '.crt', '.der']);

const SECRET_FILENAMES = new Set([
  'local.properties',
  'google-services.json',
  'keystore.properties',
  'signing.properties',
  'credentials.json',
]);

const SECRET_RULES: Array<{ rule: string; regex: RegExp }> = [
  { rule: 'google_api_key', regex: /AIza[0-9A-Za-z_-]{20,}/ },
  { rule: 'sk_api_key', regex: /\bsk-[0-9A-Za-z]{20,}/ },
  { rule: 'github_pat', regex: /\b(?:ghp_[0-9A-Za-z]{20,}|github_pat_[0-9A-Za-z_]{20,})/ },
  { rule: 'private_key_block', regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/ },
  {
    rule: 'literal_gemini_key',
    regex: /GEMINI_API_KEY\s*=\s*["']?(?!MY_GEMINI_API_KEY|YOUR_API_KEY|\$\{|<|\s*$)[A-Za-z0-9_-]{16,}/,
  },
];

const MAX_SCAN_FILE_BYTES = 1024 * 1024;
const MAX_SINGLE_FILE_BYTES = 20 * 1024 * 1024;

function makeTimestampFilename(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `pico-source-${stamp}.zip`;
}

function isSecretFilename(baseName: string): boolean {
  const lower = baseName.toLowerCase();
  if (lower === '.env.example') return false;
  if (lower === '.env' || lower.startsWith('.env.')) return true;
  if (SECRET_FILENAMES.has(lower)) return true;
  if (lower.startsWith('service-account') && lower.endsWith('.json')) return true;
  return false;
}

function isUserDataFilename(baseName: string): boolean {
  const lower = baseName.toLowerCase();
  return (
    lower.startsWith('pico-backup-') && lower.endsWith('.json')
  ) || (
    lower.startsWith('pico-learning-') && lower.endsWith('.json')
  );
}

interface CollectResult {
  files: Array<{ absPath: string; relPath: string; sizeBytes: number }>;
  excluded: ExcludedBreakdown;
  secretFindings: Array<{ path: string; rule: string }>;
}

function collectProjectFiles(workspaceRoot: string): CollectResult {
  const realRoot = fs.realpathSync(workspaceRoot);
  const files: Array<{ absPath: string; relPath: string; sizeBytes: number }> = [];
  const secretFindings: Array<{ path: string; rule: string }> = [];
  const excluded: ExcludedBreakdown = {
    buildArtifacts: 0,
    secretsOrConfig: 0,
    databasesAndBackups: 0,
    archives: 0,
    symlinks: 0,
    unlistedRootEntries: 0,
    oversizedOrUnreadable: 0,
  };

  function scanFileForSecrets(absPath: string, relPath: string, sizeBytes: number) {
    if (sizeBytes > MAX_SCAN_FILE_BYTES) return;
    const ext = path.extname(relPath).toLowerCase();
    if (BINARY_EXTS.has(ext)) return;
    try {
      const content = fs.readFileSync(absPath, 'utf8');
      for (const { rule, regex } of SECRET_RULES) {
        if (regex.test(content)) {
          secretFindings.push({ path: relPath, rule });
        }
      }
    } catch {
      excluded.oversizedOrUnreadable += 1;
    }
  }

  function considerFile(absPath: string, relPath: string) {
    const resolved = path.resolve(absPath);
    if (!resolved.startsWith(path.resolve(workspaceRoot) + path.sep)) {
      excluded.symlinks += 1;
      return;
    }

    let lst: fs.Stats;
    try {
      lst = fs.lstatSync(resolved);
    } catch {
      excluded.oversizedOrUnreadable += 1;
      return;
    }

    if (lst.isSymbolicLink()) {
      excluded.symlinks += 1;
      return;
    }
    if (!lst.isFile()) return;

    try {
      const realFile = fs.realpathSync(resolved);
      if (!realFile.startsWith(realRoot + path.sep)) {
        excluded.symlinks += 1;
        return;
      }
    } catch {
      excluded.oversizedOrUnreadable += 1;
      return;
    }

    const base = path.basename(resolved);
    const ext = path.extname(base).toLowerCase();

    if (isSecretFilename(base) || SECRET_EXTS.has(ext)) {
      excluded.secretsOrConfig += 1;
      return;
    }
    if (DB_EXTS.has(ext) || isUserDataFilename(base)) {
      excluded.databasesAndBackups += 1;
      return;
    }
    if (ARCHIVE_EXTS.has(ext)) {
      excluded.archives += 1;
      return;
    }
    if (lst.size > MAX_SINGLE_FILE_BYTES) {
      excluded.oversizedOrUnreadable += 1;
      return;
    }

    const normalizedRel = relPath.split(path.sep).join('/');
    // Never scan the exporter's own literal regex definitions as leaked secrets
    if (normalizedRel !== 'server/sourceExporter.ts') {
      scanFileForSecrets(resolved, normalizedRel, lst.size);
    }
    files.push({ absPath: resolved, relPath: normalizedRel, sizeBytes: lst.size });
  }

  function walkDir(absDir: string, relDir: string) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      excluded.oversizedOrUnreadable += 1;
      return;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      const childAbs = path.join(absDir, entry.name);
      const childRel = relDir ? path.join(relDir, entry.name) : entry.name;

      let lst: fs.Stats;
      try {
        lst = fs.lstatSync(childAbs);
      } catch {
        excluded.oversizedOrUnreadable += 1;
        continue;
      }

      if (lst.isSymbolicLink()) {
        excluded.symlinks += 1;
        continue;
      }

      if (lst.isDirectory()) {
        if (EXCLUDED_DIRS.has(entry.name)) {
          excluded.buildArtifacts += 1;
          continue;
        }
        walkDir(childAbs, childRel);
      } else if (lst.isFile()) {
        considerFile(childAbs, childRel);
      }
    }
  }

  const rootEntries = fs.readdirSync(workspaceRoot, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of rootEntries) {
    const abs = path.join(workspaceRoot, entry.name);
    let lst: fs.Stats;
    try {
      lst = fs.lstatSync(abs);
    } catch {
      excluded.oversizedOrUnreadable += 1;
      continue;
    }

    if (lst.isSymbolicLink()) {
      excluded.symlinks += 1;
      continue;
    }

    if (lst.isDirectory()) {
      if (EXCLUDED_DIRS.has(entry.name)) {
        excluded.buildArtifacts += 1;
      } else if (ALLOWED_ROOT_DIRS.has(entry.name)) {
        walkDir(abs, entry.name);
      } else {
        excluded.unlistedRootEntries += 1;
      }
    } else if (lst.isFile()) {
      if (isSecretFilename(entry.name) || SECRET_EXTS.has(path.extname(entry.name).toLowerCase())) {
        excluded.secretsOrConfig += 1;
      } else if (ARCHIVE_EXTS.has(path.extname(entry.name).toLowerCase())) {
        excluded.archives += 1;
      } else if (DB_EXTS.has(path.extname(entry.name).toLowerCase()) || isUserDataFilename(entry.name)) {
        excluded.databasesAndBackups += 1;
      } else if (ALLOWED_ROOT_FILES.has(entry.name)) {
        considerFile(abs, entry.name);
      } else {
        excluded.unlistedRootEntries += 1;
      }
    }
  }

  return { files, excluded, secretFindings };
}

function buildManifest(collected: CollectResult, filename: string): SourceExportManifest {
  const relSet = new Set(collected.files.map((f) => f.relPath));
  const missingRequiredFiles = REQUIRED_FILES.filter((req) => !relSet.has(req));
  const totalBytes = collected.files.reduce((sum, f) => sum + f.sizeBytes, 0);

  const dirSet = new Set<string>();
  for (const f of collected.files) {
    const slashIdx = f.relPath.indexOf('/');
    dirSet.add(slashIdx >= 0 ? f.relPath.slice(0, slashIdx) : '(root)');
  }

  return {
    generatedAt: new Date().toISOString(),
    archiveFilename: filename,
    includedFileCount: collected.files.length,
    archiveEntryCount: collected.files.length + 1, // + EXPORT_MANIFEST.json added when building ZIP
    includesManifestInTotals: false,
    manifestRule:
      'includedFileCount and includedTotalBytes count project source files before adding EXPORT_MANIFEST.json; archiveEntryCount includes EXPORT_MANIFEST.json.',
    includedTotalBytes: totalBytes,
    includedDirectories: Array.from(dirSet).sort(),
    requiredFilesPresent: missingRequiredFiles.length === 0,
    missingRequiredFiles,
    secretScanPassed: collected.secretFindings.length === 0,
    secretScanFindings: collected.secretFindings,
    excluded: collected.excluded,
    excludedCategories: [
      'node_modules, dist, dist-server, .git, .gradle, build caches',
      '.env files (except .env.example), API keys, keystores, certificates, local.properties',
      'User data (browser localStorage, conversations, notes, reminders, media library, learning records)',
      'SQLite/DB files, backup/learning JSON exports, existing ZIP/APK archives',
      'Symbolic links and files outside the project root',
    ],
    sampleEntries: collected.files.slice(0, 12).map((f) => f.relPath),
    omissionsNote:
      'Complete application source only. Excludes runtime secrets, personal data, learned memory, caches, and dependencies (install with npm install or open /android-pico in Android Studio).',
  };
}

export function inspectSourceExportManifest(workspaceRoot: string): SourceExportManifest {
  const filename = makeTimestampFilename();
  const collected = collectProjectFiles(workspaceRoot);
  return buildManifest(collected, filename);
}

export async function createSourceZipArchive(workspaceRoot: string): Promise<BuiltSourceArchive> {
  const filename = makeTimestampFilename();
  const collected = collectProjectFiles(workspaceRoot);
  const manifest = buildManifest(collected, filename);

  if (!manifest.secretScanPassed) {
    const summary = manifest.secretScanFindings.map((f) => `${f.path} (${f.rule})`).join(', ');
    throw new Error(`Export blocked: potential secret detected in ${summary}.`);
  }

  if (!manifest.requiredFilesPresent) {
    throw new Error(`Export blocked: missing required project files: ${manifest.missingRequiredFiles.join(', ')}.`);
  }

  const uniqueSuffix = crypto.randomBytes(6).toString('hex');
  const tempPath = path.join(os.tmpdir(), `pico-source-export-${uniqueSuffix}.zip`);

  try {
    await new Promise<void>((resolve, reject) => {
      const output = fs.createWriteStream(tempPath, { flags: 'wx' });
      const archive = new ZipArchive({ zlib: { level: 6 } });

      output.on('close', () => resolve());
      output.on('error', (err) => reject(err));
      archive.on('warning', (err: ArchiverError) => {
        if (err.code === 'ENOENT') return;
        reject(err);
      });
      archive.on('error', (err: ArchiverError) => reject(err));

      archive.pipe(output);

      for (const file of collected.files) {
        archive.file(file.absPath, { name: file.relPath });
      }

      // Include a non-secret, machine-readable manifest inside the archive root
      archive.append(JSON.stringify(manifest, null, 2), { name: 'EXPORT_MANIFEST.json' });

      void archive.finalize();
    });

    const stat = fs.statSync(tempPath);
    if (!stat.isFile() || stat.size < 256) {
      throw new Error('Generated ZIP archive is empty or unexpectedly small.');
    }

    // Readability check: verify ZIP end-of-central-directory / local header signature (PK\x03\x04)
    const fd = fs.openSync(tempPath, 'r');
    const sig = Buffer.alloc(4);
    try {
      fs.readSync(fd, sig, 0, 4, 0);
    } finally {
      fs.closeSync(fd);
    }
    if (sig[0] !== 0x50 || sig[1] !== 0x4b || sig[2] !== 0x03 || sig[3] !== 0x04) {
      throw new Error('Generated archive failed ZIP header integrity validation.');
    }

    return {
      tempPath,
      filename,
      sizeBytes: stat.size,
      sourceTotalBytes: manifest.includedTotalBytes,
      entryCount: manifest.archiveEntryCount,
      manifest,
    };
  } catch (err) {
    safeUnlink(tempPath);
    throw err;
  }
}

export function safeUnlink(filePath: string): void {
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // Best-effort temp cleanup
  }
}
