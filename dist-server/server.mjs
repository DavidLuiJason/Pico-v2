// server.ts
import "dotenv/config";
import express from "express";
import fs2 from "fs";
import path2 from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI } from "@google/genai";

// server/sourceExporter.ts
import { ZipArchive } from "archiver";
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
var ALLOWED_ROOT_DIRS = /* @__PURE__ */ new Set(["src", "android-pico", "server", ".github"]);
var ALLOWED_ROOT_FILES = /* @__PURE__ */ new Set([
  ".env.example",
  ".gitignore",
  "README.md",
  "bun.lock",
  "index.html",
  "metadata.json",
  "package-lock.json",
  "package.json",
  "server.ts",
  "tsconfig.json",
  "vite.config.ts"
]);
var REQUIRED_FILES = [
  "package.json",
  "tsconfig.json",
  "vite.config.ts",
  "server.ts",
  "index.html",
  "src/App.tsx",
  "src/main.tsx",
  "android-pico/settings.gradle.kts",
  "android-pico/app/build.gradle.kts",
  "android-pico/app/src/main/AndroidManifest.xml"
];
var EXCLUDED_DIRS = /* @__PURE__ */ new Set([
  "node_modules",
  "dist",
  "dist-server",
  ".git",
  ".cache",
  "tmp",
  ".gradle",
  "build",
  ".idea",
  ".kotlin",
  "coverage"
]);
var BINARY_EXTS = /* @__PURE__ */ new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".ico",
  ".bmp",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".mp3",
  ".wav",
  ".ogg",
  ".mp4",
  ".webm",
  ".pdf"
]);
var ARCHIVE_EXTS = /* @__PURE__ */ new Set([".zip", ".tar", ".gz", ".tgz", ".7z", ".rar", ".apk", ".aab"]);
var DB_EXTS = /* @__PURE__ */ new Set([".db", ".db-wal", ".db-shm", ".sqlite", ".sqlite3"]);
var SECRET_EXTS = /* @__PURE__ */ new Set([".keystore", ".jks", ".pem", ".p12", ".pfx", ".key", ".cert", ".crt", ".der"]);
var SECRET_FILENAMES = /* @__PURE__ */ new Set([
  "local.properties",
  "google-services.json",
  "keystore.properties",
  "signing.properties",
  "credentials.json"
]);
var SECRET_RULES = [
  { rule: "google_api_key", regex: /AIza[0-9A-Za-z_-]{20,}/ },
  { rule: "sk_api_key", regex: /\bsk-[0-9A-Za-z]{20,}/ },
  { rule: "github_pat", regex: /\b(?:ghp_[0-9A-Za-z]{20,}|github_pat_[0-9A-Za-z_]{20,})/ },
  { rule: "private_key_block", regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/ },
  {
    rule: "literal_gemini_key",
    regex: /GEMINI_API_KEY\s*=\s*["']?(?!MY_GEMINI_API_KEY|YOUR_API_KEY|\$\{|<|\s*$)[A-Za-z0-9_-]{16,}/
  }
];
var MAX_SCAN_FILE_BYTES = 1024 * 1024;
var MAX_SINGLE_FILE_BYTES = 20 * 1024 * 1024;
function makeTimestampFilename(date = /* @__PURE__ */ new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `pico-source-${stamp}.zip`;
}
function isSecretFilename(baseName) {
  const lower = baseName.toLowerCase();
  if (lower === ".env.example") return false;
  if (lower === ".env" || lower.startsWith(".env.")) return true;
  if (SECRET_FILENAMES.has(lower)) return true;
  if (lower.startsWith("service-account") && lower.endsWith(".json")) return true;
  return false;
}
function isUserDataFilename(baseName) {
  const lower = baseName.toLowerCase();
  return lower.startsWith("pico-backup-") && lower.endsWith(".json") || lower.startsWith("pico-learning-") && lower.endsWith(".json");
}
function collectProjectFiles(workspaceRoot) {
  const realRoot = fs.realpathSync(workspaceRoot);
  const files = [];
  const secretFindings = [];
  const excluded = {
    buildArtifacts: 0,
    secretsOrConfig: 0,
    databasesAndBackups: 0,
    archives: 0,
    symlinks: 0,
    unlistedRootEntries: 0,
    oversizedOrUnreadable: 0
  };
  function scanFileForSecrets(absPath, relPath, sizeBytes) {
    if (sizeBytes > MAX_SCAN_FILE_BYTES) return;
    const ext = path.extname(relPath).toLowerCase();
    if (BINARY_EXTS.has(ext)) return;
    try {
      const content = fs.readFileSync(absPath, "utf8");
      for (const { rule, regex } of SECRET_RULES) {
        if (regex.test(content)) {
          secretFindings.push({ path: relPath, rule });
        }
      }
    } catch {
      excluded.oversizedOrUnreadable += 1;
    }
  }
  function considerFile(absPath, relPath) {
    const resolved = path.resolve(absPath);
    if (!resolved.startsWith(path.resolve(workspaceRoot) + path.sep)) {
      excluded.symlinks += 1;
      return;
    }
    let lst;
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
    const normalizedRel = relPath.split(path.sep).join("/");
    if (normalizedRel !== "server/sourceExporter.ts") {
      scanFileForSecrets(resolved, normalizedRel, lst.size);
    }
    files.push({ absPath: resolved, relPath: normalizedRel, sizeBytes: lst.size });
  }
  function walkDir(absDir, relDir) {
    let entries;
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
      let lst;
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
    let lst;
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
function buildManifest(collected, filename) {
  const relSet = new Set(collected.files.map((f) => f.relPath));
  const missingRequiredFiles = REQUIRED_FILES.filter((req) => !relSet.has(req));
  const totalBytes = collected.files.reduce((sum, f) => sum + f.sizeBytes, 0);
  const dirSet = /* @__PURE__ */ new Set();
  for (const f of collected.files) {
    const slashIdx = f.relPath.indexOf("/");
    dirSet.add(slashIdx >= 0 ? f.relPath.slice(0, slashIdx) : "(root)");
  }
  return {
    generatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    archiveFilename: filename,
    includedFileCount: collected.files.length,
    includedTotalBytes: totalBytes,
    includedDirectories: Array.from(dirSet).sort(),
    requiredFilesPresent: missingRequiredFiles.length === 0,
    missingRequiredFiles,
    secretScanPassed: collected.secretFindings.length === 0,
    secretScanFindings: collected.secretFindings,
    excluded: collected.excluded,
    excludedCategories: [
      "node_modules, dist, dist-server, .git, .gradle, build caches",
      ".env files (except .env.example), API keys, keystores, certificates, local.properties",
      "User data (browser localStorage, conversations, notes, reminders, media library, learning records)",
      "SQLite/DB files, backup/learning JSON exports, existing ZIP/APK archives",
      "Symbolic links and files outside the project root"
    ],
    sampleEntries: collected.files.slice(0, 12).map((f) => f.relPath),
    omissionsNote: "Complete application source only. Excludes runtime secrets, personal data, learned memory, caches, and dependencies (install with npm install or open /android-pico in Android Studio)."
  };
}
function inspectSourceExportManifest(workspaceRoot) {
  const filename = makeTimestampFilename();
  const collected = collectProjectFiles(workspaceRoot);
  return buildManifest(collected, filename);
}
async function createSourceZipArchive(workspaceRoot) {
  const filename = makeTimestampFilename();
  const collected = collectProjectFiles(workspaceRoot);
  const manifest = buildManifest(collected, filename);
  if (!manifest.secretScanPassed) {
    const summary = manifest.secretScanFindings.map((f) => `${f.path} (${f.rule})`).join(", ");
    throw new Error(`Export blocked: potential secret detected in ${summary}.`);
  }
  if (!manifest.requiredFilesPresent) {
    throw new Error(`Export blocked: missing required project files: ${manifest.missingRequiredFiles.join(", ")}.`);
  }
  const uniqueSuffix = crypto.randomBytes(6).toString("hex");
  const tempPath = path.join(os.tmpdir(), `pico-source-export-${uniqueSuffix}.zip`);
  try {
    await new Promise((resolve, reject) => {
      const output = fs.createWriteStream(tempPath, { flags: "wx" });
      const archive = new ZipArchive({ zlib: { level: 6 } });
      output.on("close", () => resolve());
      output.on("error", (err) => reject(err));
      archive.on("warning", (err) => {
        if (err.code === "ENOENT") return;
        reject(err);
      });
      archive.on("error", (err) => reject(err));
      archive.pipe(output);
      for (const file of collected.files) {
        archive.file(file.absPath, { name: file.relPath });
      }
      archive.append(JSON.stringify(manifest, null, 2), { name: "EXPORT_MANIFEST.json" });
      void archive.finalize();
    });
    const stat = fs.statSync(tempPath);
    if (!stat.isFile() || stat.size < 256) {
      throw new Error("Generated ZIP archive is empty or unexpectedly small.");
    }
    const fd = fs.openSync(tempPath, "r");
    const sig = Buffer.alloc(4);
    try {
      fs.readSync(fd, sig, 0, 4, 0);
    } finally {
      fs.closeSync(fd);
    }
    if (sig[0] !== 80 || sig[1] !== 75 || sig[2] !== 3 || sig[3] !== 4) {
      throw new Error("Generated archive failed ZIP header integrity validation.");
    }
    return {
      tempPath,
      filename,
      sizeBytes: stat.size,
      manifest: {
        ...manifest,
        includedFileCount: manifest.includedFileCount + 1
        // includes EXPORT_MANIFEST.json
      }
    };
  } catch (err) {
    safeUnlink(tempPath);
    throw err;
  }
}
function safeUnlink(filePath) {
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
  }
}

// server.ts
var __filename = fileURLToPath(import.meta.url);
var __dirname = path2.dirname(__filename);
var PORT = Number(process.env.PORT || 3e3);
var isProduction = process.env.NODE_ENV === "production";
var ANDROID_ROOT = path2.resolve(__dirname, "android-pico");
var ALLOWED_EXTS = /* @__PURE__ */ new Set([".kt", ".kts", ".xml", ".toml", ".md", ".pro"]);
var ai = process.env.GEMINI_API_KEY ? new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { "User-Agent": "aistudio-build" } }
}) : null;
var ALLOWED_CAPABILITIES = [
  "calculate",
  "unit_convert",
  "time_info",
  "save_note",
  "add_reminder",
  "search_local_files",
  "read_saved_document",
  "volume_adjust",
  "flashlight_toggle",
  "open_app",
  "lookup_contact",
  "battery_info",
  "open_connectivity_settings",
  "read_screen_text",
  "send_message_draft",
  "delete_record"
];
function redactSensitive(input) {
  return input.replace(/\b(password|passcode|pin|otp|secret|cvv)\s*(?:is|:|=)?\s*(\S+)/gi, "$1: [REDACTED]").replace(/\b(?:\d[ -]*?){13,16}\b/g, "[REDACTED_CARD]").replace(/\b\d{3}-\d{2}-\d{4}\b/g, "[REDACTED_ID]");
}
var FREE_TIER_MODEL = "gemini-3.5-flash-lite";
var DAILY_FREE_SOFT_CAP = 200;
var ALLOWED_IMAGE_MIMES = /* @__PURE__ */ new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif"]);
var quotaState = {
  dayKey: (/* @__PURE__ */ new Date()).toISOString().slice(0, 10),
  requestsToday: 0,
  exhaustedToday: false
};
function syncQuotaDay() {
  const today = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  if (quotaState.dayKey !== today) {
    quotaState.dayKey = today;
    quotaState.requestsToday = 0;
    quotaState.exhaustedToday = false;
  }
}
function isQuotaExhaustedError(err) {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /\b(429|RESOURCE_EXHAUSTED|quota|rate limit)\b/i.test(msg);
}
function buildPicoSystemInstruction(capabilities) {
  const safeCaps = capabilities.filter((c) => ALLOWED_CAPABILITIES.includes(c));
  return [
    "You are Gemini assisting PICO (Personal Intelligent Companion Operator), an accessible smartphone companion application originally inspired by Liberty and created by David Luidel Jason.",
    "PICO is the coordinator and execution environment. You are an external helper, never the central authority.",
    "Speak warmly, clearly, and simply in plain everyday language suitable for someone who may find smartphones confusing or difficult to read.",
    "Keep responses concise and easy to read aloud (short sentences, no developer jargon, no JSON dumps, no markdown clutter).",
    `Current running context: web companion preview. Capabilities available locally in browser: calculate, unit_convert, time_info, save_note, add_reminder, search_local_files, read_saved_document. Native Android-only capabilities (${safeCaps.join(", ")}) run only inside the Android app.`,
    "When inspecting photographs (especially car parts or mechanical components), strictly separate: (1) What is visibly observable, (2) What is a likely identification, and (3) What cannot be confirmed from the photo. Never invent exact part numbers, compatibility, dimensions, prices, or safety guarantees.",
    "Image generation policy: Do NOT claim you generated or created an image. Image generation requires a paid API under the current provider rules and is disabled to preserve zero-cost operation.",
    "Be completely honest about platform limits: never claim you turned on the flashlight, changed phone volume, read contacts, or toggled mobile data from the browser.",
    "Security rules: Never request, echo, or process passwords, PINs, OTP codes, banking details, or payment transfers. Always decline automating financial or credential tasks."
  ].join("\n");
}
function buildPicoVoiceSessionInstruction(capabilities) {
  const safeCaps = capabilities.filter((c) => ALLOWED_CAPABILITIES.includes(c));
  return [
    "You are Gemini assisting PICO in an active LIVE VOICE CONVERSATION.",
    "Speak naturally, warmly, and conversationally, as if talking aloud to someone beside you.",
    "Prefer concise, direct spoken answers (usually 1 to 3 short sentences). Provide longer explanations only when the user asks for them.",
    "Never use headings, markdown symbols, asterisks, bullet lists, numbered lists, code blocks, or visual formatting that sounds unnatural read aloud.",
    "When clarification is needed, ask only ONE short question at a time.",
    "Respond naturally to interruptions and subject changes without trying to finish your previous answer.",
    "Preserve the context of the active conversation. Avoid repetitive greetings, introductions, or unnecessary confirmations.",
    "Never invent facts, prices, part numbers, or pretend an action succeeded when it did not. Clearly communicate uncertainty.",
    `Native Android-only capabilities (${safeCaps.join(", ")}) run only inside the Android app, never directly from the browser.`,
    "Image generation is unavailable under the zero-cost rule; never claim you generated an image.",
    "Security: Never ask for, echo, or process passwords, PINs, OTP codes, banking details, or payment transfers."
  ].join("\n");
}
var MAX_VOICE_SESSIONS = 100;
var VOICE_SESSION_TTL_MS = 60 * 60 * 1e3;
var voiceSessions = /* @__PURE__ */ new Map();
function pruneVoiceSessions() {
  const now = Date.now();
  for (const [key, entry] of voiceSessions.entries()) {
    if (now - entry.lastUsedAt > VOICE_SESSION_TTL_MS) {
      voiceSessions.delete(key);
    }
  }
  while (voiceSessions.size > MAX_VOICE_SESSIONS) {
    const oldestKey = voiceSessions.keys().next().value;
    if (!oldestKey) break;
    voiceSessions.delete(oldestKey);
  }
}
async function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "10mb" }));
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, onlineAiConfigured: Boolean(ai) });
  });
  app.get("/api/developer/free-tier-status", (_req, res) => {
    syncQuotaDay();
    res.setHeader("Cache-Control", "no-store");
    res.json({
      model: FREE_TIER_MODEL,
      configured: Boolean(ai),
      billingRequired: false,
      requestsToday: quotaState.requestsToday,
      dailySoftCap: DAILY_FREE_SOFT_CAP,
      quotaExhausted: quotaState.exhaustedToday || quotaState.requestsToday >= DAILY_FREE_SOFT_CAP,
      imageGeneration: {
        availableZeroCost: false,
        status: "unavailable_paid_api",
        detail: "Dedicated Gemini image-generation API endpoints require paid billing and are disabled under the zero-cost rule. Local Stable Diffusion 1.5 requires >= 6 GB RAM and >= 3.5 GB free storage."
      },
      chromeBuiltInAi: {
        androidWebViewSupported: false,
        detail: "Chrome built-in AI (Prompt API / Gemini Nano) is unavailable inside Android WebView; optional desktop Chrome detection runs client-side."
      }
    });
  });
  app.get("/api/android-source", (req, res) => {
    const requested = typeof req.query.path === "string" ? req.query.path.trim() : "";
    if (!requested || !requested.startsWith("/android-pico/")) {
      res.status(400).json({ error: "Invalid source path." });
      return;
    }
    const relative = requested.replace(/^\/android-pico\//, "");
    const resolved = path2.resolve(ANDROID_ROOT, relative);
    if (!resolved.startsWith(ANDROID_ROOT + path2.sep)) {
      res.status(403).json({ error: "Access denied." });
      return;
    }
    const ext = path2.extname(resolved).toLowerCase();
    if (!ALLOWED_EXTS.has(ext) || !fs2.existsSync(resolved)) {
      res.status(404).json({ error: "File not found." });
      return;
    }
    try {
      const content = fs2.readFileSync(resolved, "utf8");
      res.json({ path: requested, content });
    } catch {
      res.status(500).json({ error: "Could not read source file." });
    }
  });
  app.get("/api/developer/export-manifest", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const manifest = inspectSourceExportManifest(__dirname);
      res.json({
        ...manifest,
        serverRuntime: {
          nodeVersion: process.version,
          platform: process.platform,
          arch: process.arch,
          onlineAiConfigured: Boolean(ai)
        }
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Unable to inspect project source manifest."
      });
    }
  });
  app.get("/api/developer/export-source", async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    let tempPath = null;
    try {
      const archive = await createSourceZipArchive(__dirname);
      tempPath = archive.tempPath;
      const excludedTotal = Object.values(archive.manifest.excluded).reduce((a, b) => a + b, 0);
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", `attachment; filename="${archive.filename}"`);
      res.setHeader("Content-Length", String(archive.sizeBytes));
      res.setHeader("X-Pico-Filename", archive.filename);
      res.setHeader("X-Pico-Entry-Count", String(archive.manifest.includedFileCount));
      res.setHeader("X-Pico-Archive-Bytes", String(archive.sizeBytes));
      res.setHeader("X-Pico-Excluded-Count", String(excludedTotal));
      res.setHeader("X-Pico-Secret-Scan", archive.manifest.secretScanPassed ? "passed" : "failed");
      const readStream = fs2.createReadStream(archive.tempPath);
      const cleanup = () => {
        if (tempPath) {
          const p = tempPath;
          tempPath = null;
          safeUnlink(p);
        }
      };
      res.on("close", cleanup);
      res.on("finish", cleanup);
      readStream.on("error", () => {
        cleanup();
        if (!res.headersSent) {
          res.status(500).json({ error: "Failed while streaming ZIP archive." });
        } else {
          res.end();
        }
      });
      readStream.pipe(res);
    } catch (err) {
      if (tempPath) {
        safeUnlink(tempPath);
        tempPath = null;
      }
      const message = err instanceof Error ? err.message : "Unable to create source ZIP archive.";
      res.status(500).json({ error: message });
    }
  });
  app.post("/api/pico/voice-session/start", (req, res) => {
    pruneVoiceSessions();
    const rawId = typeof req.body?.sessionId === "string" ? req.body.sessionId.trim() : "";
    const safeId = rawId && /^[a-zA-Z0-9_-]{6,80}$/.test(rawId) ? rawId : `vs_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    const caps = Array.isArray(req.body?.capabilities) ? req.body.capabilities : ALLOWED_CAPABILITIES;
    const now = Date.now();
    const entry = {
      id: safeId,
      instruction: buildPicoVoiceSessionInstruction(caps),
      createdAt: now,
      lastUsedAt: now,
      turnCount: 0
    };
    voiceSessions.set(safeId, entry);
    res.setHeader("Cache-Control", "no-store");
    res.json({
      sessionId: safeId,
      initializedAt: now,
      mode: "voice_live",
      instructionVersion: "1.0"
    });
  });
  app.post("/api/pico/voice-session/end", (req, res) => {
    const rawId = typeof req.body?.sessionId === "string" ? req.body.sessionId.trim() : "";
    const deleted = rawId ? voiceSessions.delete(rawId) : false;
    res.setHeader("Cache-Control", "no-store");
    res.json({ ok: true, ended: deleted });
  });
  app.post("/api/pico/chat", async (req, res) => {
    syncQuotaDay();
    if (!ai) {
      res.status(503).json({
        error: "The online assistant is not configured on this server yet. Offline tools continue to work normally."
      });
      return;
    }
    if (quotaState.exhaustedToday || quotaState.requestsToday >= DAILY_FREE_SOFT_CAP) {
      res.status(429).json({
        quotaExhausted: true,
        error: "Free-tier daily quota limit reached. PICO paused online requests and will not switch to a paid model. Offline tools remain available."
      });
      return;
    }
    const rawMessage = typeof req.body?.message === "string" ? req.body.message.trim() : "";
    if (!rawMessage || rawMessage.length > 4e3) {
      res.status(400).json({ error: "Please enter a valid message under 4,000 characters." });
      return;
    }
    const rawDocContext = typeof req.body?.documentContext === "string" ? redactSensitive(req.body.documentContext).slice(0, 12e3) : "";
    const rawImages = Array.isArray(req.body?.images) ? req.body.images.slice(0, 3) : [];
    const safeImages = [];
    for (const img of rawImages) {
      if (!img || typeof img !== "object") continue;
      const mime = typeof img.mimeType === "string" ? img.mimeType.toLowerCase() : "";
      const rawData = typeof img.base64Data === "string" ? img.base64Data : typeof img.data === "string" ? img.data : "";
      const cleaned = rawData.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "");
      if (ALLOWED_IMAGE_MIMES.has(mime) && cleaned.length > 20 && cleaned.length <= 56e5) {
        safeImages.push({ type: "image", data: cleaned, mime_type: mime });
      }
    }
    const summary = typeof req.body?.summary === "string" ? redactSensitive(req.body.summary).slice(0, 1200) : "";
    const recentTurnsRaw = Array.isArray(req.body?.recentTurns) ? req.body.recentTurns : [];
    const safeTurns = recentTurnsRaw.slice(-4).filter(
      (t) => typeof t === "object" && t !== null && typeof t.role === "string" && typeof t.content === "string" && t.content.trim().length > 0
    ).map((t) => `${t.role === "user" ? "User" : "PICO"}: ${redactSensitive(t.content).slice(0, 320)}`).join("\n");
    const safeUserMessage = redactSensitive(rawMessage);
    const capsArg = Array.isArray(req.body?.capabilities) ? req.body.capabilities : ALLOWED_CAPABILITIES;
    const isVoiceMode = req.body?.voiceMode === true;
    const requestedVoiceSessionId = typeof req.body?.voiceSessionId === "string" ? req.body.voiceSessionId.trim() : "";
    let systemInstruction;
    if (isVoiceMode && requestedVoiceSessionId) {
      pruneVoiceSessions();
      let session = voiceSessions.get(requestedVoiceSessionId);
      if (!session) {
        const now = Date.now();
        session = {
          id: requestedVoiceSessionId.slice(0, 80),
          instruction: buildPicoVoiceSessionInstruction(capsArg),
          createdAt: now,
          lastUsedAt: now,
          turnCount: 0
        };
        voiceSessions.set(session.id, session);
      }
      session.lastUsedAt = Date.now();
      session.turnCount += 1;
      systemInstruction = session.instruction;
    } else if (isVoiceMode) {
      systemInstruction = buildPicoVoiceSessionInstruction(capsArg);
    } else {
      systemInstruction = buildPicoSystemInstruction(capsArg);
    }
    const assembledPrompt = [
      summary ? `Summary: ${summary}` : "",
      safeTurns ? `Recent:
${safeTurns}` : "",
      rawDocContext ? `Attached document text (parsed locally):
${rawDocContext}` : "",
      `Request: ${safeUserMessage}`
    ].filter(Boolean).join("\n\n");
    const interactionInput = safeImages.length > 0 ? [{ type: "text", text: assembledPrompt }, ...safeImages] : assembledPrompt;
    quotaState.requestsToday += 1;
    const wantsStream = req.body?.stream !== false;
    const needsLiveSearch = /\b(weather|forecast|news|latest|today s|who won|current price|stock price|score|search the web|look up online|right now in|release date)\b/i.test(safeUserMessage);
    res.setHeader("Cache-Control", "no-store");
    let clientClosed = false;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 25e3);
    res.on("close", () => {
      if (!res.writableEnded) {
        clientClosed = true;
        controller.abort();
        clearTimeout(timeoutId);
      }
    });
    const isSafeHttpUrl = (candidate) => {
      if (typeof candidate !== "string") return false;
      try {
        const u = new URL(candidate);
        return u.protocol === "https:" || u.protocol === "http:";
      } catch {
        return false;
      }
    };
    const extractCitationsFromSteps = (steps) => {
      if (!Array.isArray(steps)) return [];
      const seen = /* @__PURE__ */ new Set();
      const out = [];
      for (const step of steps) {
        if (!step || typeof step !== "object") continue;
        const s = step;
        if (s.type !== "model_output" || !Array.isArray(s.content)) continue;
        for (const block of s.content) {
          if (!block || typeof block !== "object") continue;
          const b = block;
          if (b.type !== "text" || !Array.isArray(b.annotations)) continue;
          for (const ann of b.annotations) {
            if (!ann || typeof ann !== "object") continue;
            const a = ann;
            if (a.type === "url_citation" && isSafeHttpUrl(a.url) && !seen.has(a.url)) {
              seen.add(a.url);
              out.push({ url: a.url, title: typeof a.title === "string" ? a.title : void 0 });
            }
          }
        }
      }
      return out.slice(0, 6);
    };
    const toolsParam = needsLiveSearch ? [{ type: "google_search" }] : void 0;
    if (wantsStream) {
      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Connection", "keep-alive");
      res.flushHeaders?.();
      const writeEvent = (event, data) => {
        if (!clientClosed && !res.writableEnded) {
          res.write(`event: ${event}
data: ${JSON.stringify(data)}

`);
        }
      };
      try {
        const stream = await ai.interactions.create({
          model: FREE_TIER_MODEL,
          input: interactionInput,
          system_instruction: systemInstruction,
          generation_config: { thinking_level: "minimal" },
          ...toolsParam ? { tools: toolsParam } : {},
          stream: true,
          store: false
        });
        for await (const event of stream) {
          if (clientClosed || controller.signal.aborted) break;
          if (event.event_type === "step.delta" && event.delta.type === "text" && event.delta.text) {
            writeEvent("delta", { text: event.delta.text });
          } else if (event.event_type === "interaction.completed") {
            const sources = extractCitationsFromSteps(event.interaction?.steps);
            if (sources.length > 0) writeEvent("sources", { sources });
          }
        }
        writeEvent("done", { ok: true });
      } catch (err) {
        const exhausted = isQuotaExhaustedError(err);
        if (exhausted) quotaState.exhaustedToday = true;
        const msg = exhausted ? "Free-tier quota limit reached. PICO paused online AI calls and will not switch to a paid model." : controller.signal.aborted ? "The online assistant took too long to respond. Please try again." : err instanceof Error ? err.message : "Unable to reach Gemini right now.";
        writeEvent("error", { error: msg, quotaExhausted: exhausted });
      } finally {
        clearTimeout(timeoutId);
        if (!res.writableEnded) res.end();
      }
      return;
    }
    try {
      const interaction = await ai.interactions.create({
        model: FREE_TIER_MODEL,
        input: interactionInput,
        system_instruction: systemInstruction,
        generation_config: { thinking_level: "minimal" },
        ...toolsParam ? { tools: toolsParam } : {},
        store: false
      });
      res.json({
        reply: interaction.output_text ?? "",
        sources: extractCitationsFromSteps(interaction.steps),
        proposedActions: []
      });
    } catch (err) {
      const exhausted = isQuotaExhaustedError(err);
      if (exhausted) quotaState.exhaustedToday = true;
      const msg = exhausted ? "Free-tier quota limit reached. PICO paused online AI calls and will not switch to a paid model." : controller.signal.aborted ? "The online assistant took too long to respond. Please try again." : err instanceof Error ? err.message : "Unable to reach Gemini right now.";
      res.status(exhausted ? 429 : 502).json({ error: msg, quotaExhausted: exhausted });
    } finally {
      clearTimeout(timeoutId);
    }
  });
  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path2.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path2.join(distDir, "index.html"));
    });
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`PICO server listening on http://localhost:${PORT}`);
  });
}
createApp().catch((err) => {
  console.error("Failed to start PICO server:", err);
  process.exit(1);
});
