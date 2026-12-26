import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import {
  createSourceZipArchive,
  inspectSourceExportManifest,
  safeUnlink,
} from './server/sourceExporter';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const ANDROID_ROOT = path.resolve(__dirname, 'android-pico');
const ALLOWED_EXTS = new Set(['.kt', '.kts', '.xml', '.toml', '.md', '.pro']);

const ai = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

const ALLOWED_CAPABILITIES = [
  'calculate',
  'unit_convert',
  'time_info',
  'save_note',
  'add_reminder',
  'search_local_files',
  'read_saved_document',
  'volume_adjust',
  'flashlight_toggle',
  'open_app',
  'lookup_contact',
  'battery_info',
  'open_connectivity_settings',
  'read_screen_text',
  'send_message_draft',
  'delete_record',
];

function redactSensitive(input: string): string {
  return input
    .replace(/\b(password|passcode|pin|otp|secret|cvv)\s*(?:is|:|=)?\s*(\S+)/gi, '$1: [REDACTED]')
    .replace(/\b(?:\d[ -]*?){13,16}\b/g, '[REDACTED_CARD]')
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, '[REDACTED_ID]');
}

const FREE_TIER_MODEL = 'gemini-3.5-flash-lite';
const DAILY_FREE_SOFT_CAP = 200;
const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif']);

const quotaState = {
  dayKey: new Date().toISOString().slice(0, 10),
  requestsToday: 0,
  exhaustedToday: false,
};

function syncQuotaDay() {
  const today = new Date().toISOString().slice(0, 10);
  if (quotaState.dayKey !== today) {
    quotaState.dayKey = today;
    quotaState.requestsToday = 0;
    quotaState.exhaustedToday = false;
  }
}

function isQuotaExhaustedError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /\b(429|RESOURCE_EXHAUSTED|quota|rate limit)\b/i.test(msg);
}

function buildPicoSystemInstruction(capabilities: string[]): string {
  const safeCaps = capabilities.filter((c) => ALLOWED_CAPABILITIES.includes(c));
  return [
    'You are Gemini assisting PICO (Personal Intelligent Companion Operator), an accessible smartphone companion application originally inspired by Liberty and created by David Luidel Jason.',
    'PICO is the coordinator and execution environment. You are an external helper, never the central authority.',
    'Speak warmly, clearly, and simply in plain everyday language suitable for someone who may find smartphones confusing or difficult to read.',
    'Keep responses concise and easy to read aloud (short sentences, no developer jargon, no JSON dumps, no markdown clutter).',
    `Current running context: web companion preview. Capabilities available locally in browser: calculate, unit_convert, time_info, save_note, add_reminder, search_local_files, read_saved_document. Native Android-only capabilities (${safeCaps.join(', ')}) run only inside the Android app.`,
    'When inspecting photographs (especially car parts or mechanical components), strictly separate: (1) What is visibly observable, (2) What is a likely identification, and (3) What cannot be confirmed from the photo. Never invent exact part numbers, compatibility, dimensions, prices, or safety guarantees.',
    'Image generation policy: Do NOT claim you generated or created an image. Image generation requires a paid API under the current provider rules and is disabled to preserve zero-cost operation.',
    'Be completely honest about platform limits: never claim you turned on the flashlight, changed phone volume, read contacts, or toggled mobile data from the browser.',
    'Security rules: Never request, echo, or process passwords, PINs, OTP codes, banking details, or payment transfers. Always decline automating financial or credential tasks.',
  ].join('\n');
}

function buildPicoVoiceSessionInstruction(capabilities: string[]): string {
  const safeCaps = capabilities.filter((c) => ALLOWED_CAPABILITIES.includes(c));
  return [
    'You are Gemini assisting PICO in an active LIVE VOICE CONVERSATION.',
    'Speak naturally, warmly, and conversationally, as if talking aloud to someone beside you.',
    'Prefer concise, direct spoken answers (usually 1 to 3 short sentences). Provide longer explanations only when the user asks for them.',
    'Never use headings, markdown symbols, asterisks, bullet lists, numbered lists, code blocks, or visual formatting that sounds unnatural read aloud.',
    'When clarification is needed, ask only ONE short question at a time.',
    'Respond naturally to interruptions and subject changes without trying to finish your previous answer.',
    'Preserve the context of the active conversation. Avoid repetitive greetings, introductions, or unnecessary confirmations.',
    'Never invent facts, prices, part numbers, or pretend an action succeeded when it did not. Clearly communicate uncertainty.',
    `Native Android-only capabilities (${safeCaps.join(', ')}) run only inside the Android app, never directly from the browser.`,
    'Image generation is unavailable under the zero-cost rule; never claim you generated an image.',
    'Security: Never ask for, echo, or process passwords, PINs, OTP codes, banking details, or payment transfers.',
  ].join('\n');
}

interface VoiceSessionEntry {
  id: string;
  instruction: string;
  createdAt: number;
  lastUsedAt: number;
  turnCount: number;
}

const MAX_VOICE_SESSIONS = 100;
const VOICE_SESSION_TTL_MS = 60 * 60 * 1000; // 1 hour
const voiceSessions = new Map<string, VoiceSessionEntry>();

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
  app.disable('x-powered-by');
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, onlineAiConfigured: Boolean(ai) });
  });

  // Zero-cost / Free-tier status endpoint for Developer Settings (never exposes keys)
  app.get('/api/developer/free-tier-status', (_req: Request, res: Response) => {
    syncQuotaDay();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      model: FREE_TIER_MODEL,
      configured: Boolean(ai),
      billingRequired: false,
      requestsToday: quotaState.requestsToday,
      dailySoftCap: DAILY_FREE_SOFT_CAP,
      quotaExhausted: quotaState.exhaustedToday || quotaState.requestsToday >= DAILY_FREE_SOFT_CAP,
      imageGeneration: {
        availableZeroCost: false,
        status: 'unavailable_paid_api',
        detail:
          'Dedicated Gemini image-generation API endpoints require paid billing and are disabled under the zero-cost rule. Local Stable Diffusion 1.5 requires >= 6 GB RAM and >= 3.5 GB free storage.',
      },
      chromeBuiltInAi: {
        androidWebViewSupported: false,
        detail: 'Chrome built-in AI (Prompt API / Gemini Nano) is unavailable inside Android WebView; optional desktop Chrome detection runs client-side.',
      },
    });
  });

  // Read-only, path-confined viewer for the native Kotlin project inside /android-pico
  app.get('/api/android-source', (req: Request, res: Response) => {
    const requested = typeof req.query.path === 'string' ? req.query.path.trim() : '';
    if (!requested || !requested.startsWith('/android-pico/')) {
      res.status(400).json({ error: 'Invalid source path.' });
      return;
    }

    const relative = requested.replace(/^\/android-pico\//, '');
    const resolved = path.resolve(ANDROID_ROOT, relative);

    // Strict containment check with trailing separator
    if (!resolved.startsWith(ANDROID_ROOT + path.sep)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    const ext = path.extname(resolved).toLowerCase();
    if (!ALLOWED_EXTS.has(ext) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }

    try {
      const content = fs.readFileSync(resolved, 'utf8');
      res.json({ path: requested, content });
    } catch {
      res.status(500).json({ error: 'Could not read source file.' });
    }
  });

  // Developer Settings: non-secret preview manifest of what the source ZIP export contains
  app.get('/api/developer/export-manifest', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const manifest = inspectSourceExportManifest(__dirname);
      res.json({
        ...manifest,
        serverRuntime: {
          nodeVersion: process.version,
          platform: process.platform,
          arch: process.arch,
          onlineAiConfigured: Boolean(ai),
        },
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to inspect project source manifest.',
      });
    }
  });

  // Developer Settings: streaming, validated, secret-scanned application source ZIP
  app.get('/api/developer/export-source', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-transform');
    let tempPath: string | null = null;
    try {
      const archive = await createSourceZipArchive(__dirname);
      tempPath = archive.tempPath;
      const excludedTotal = Object.values(archive.manifest.excluded).reduce((a, b) => a + b, 0);

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Encoding', 'identity');
      res.setHeader('Content-Disposition', `attachment; filename="${archive.filename}"`);
      res.setHeader('Content-Length', String(archive.sizeBytes));
      res.setHeader('X-Pico-Filename', archive.filename);
      res.setHeader('X-Pico-Entry-Count', String(archive.entryCount));
      res.setHeader('X-Pico-Source-File-Count', String(archive.manifest.includedFileCount));
      res.setHeader('X-Pico-Source-Bytes', String(archive.sourceTotalBytes));
      res.setHeader('X-Pico-Archive-Bytes', String(archive.sizeBytes));
      res.setHeader('X-Pico-Excluded-Count', String(excludedTotal));
      res.setHeader('X-Pico-Secret-Scan', archive.manifest.secretScanPassed ? 'passed' : 'failed');

      const readStream = fs.createReadStream(archive.tempPath);
      const cleanup = () => {
        if (!readStream.destroyed) {
          readStream.destroy();
        }
        if (tempPath) {
          const p = tempPath;
          tempPath = null;
          safeUnlink(p);
        }
      };

      req.on('aborted', cleanup);
      res.on('close', cleanup);
      res.on('finish', cleanup);
      readStream.on('error', () => {
        cleanup();
        if (!res.headersSent) {
          res.status(500).json({ error: 'Failed while streaming ZIP archive.' });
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
      const message = err instanceof Error ? err.message : 'Unable to create source ZIP archive.';
      res.status(500).json({ error: message });
    }
  });

  // Dedicated Live Voice-Chat session lifecycle (initializes voice-mode instruction once per session)
  app.post('/api/pico/voice-session/start', (req: Request, res: Response) => {
    pruneVoiceSessions();
    const rawId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : '';
    const safeId = rawId && /^[a-zA-Z0-9_-]{6,80}$/.test(rawId)
      ? rawId
      : `vs_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    const caps = Array.isArray(req.body?.capabilities) ? req.body.capabilities : ALLOWED_CAPABILITIES;
    const now = Date.now();
    const entry: VoiceSessionEntry = {
      id: safeId,
      instruction: buildPicoVoiceSessionInstruction(caps),
      createdAt: now,
      lastUsedAt: now,
      turnCount: 0,
    };
    voiceSessions.set(safeId, entry);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      sessionId: safeId,
      initializedAt: now,
      mode: 'voice_live',
      instructionVersion: '1.0',
    });
  });

  app.post('/api/pico/voice-session/end', (req: Request, res: Response) => {
    const rawId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : '';
    const deleted = rawId ? voiceSessions.delete(rawId) : false;
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, ended: deleted });
  });

  // Server-side PICO-to-Gemini SSE streaming endpoint (free-tier guarded + multimodal images/docs + voice session mode)
  app.post('/api/pico/chat', async (req: Request, res: Response) => {
    syncQuotaDay();
    if (!ai) {
      res.status(503).json({
        error: 'The online assistant is not configured on this server yet. Offline tools continue to work normally.',
      });
      return;
    }

    if (quotaState.exhaustedToday || quotaState.requestsToday >= DAILY_FREE_SOFT_CAP) {
      res.status(429).json({
        quotaExhausted: true,
        error:
          'Free-tier daily quota limit reached. PICO paused online requests and will not switch to a paid model. Offline tools remain available.',
      });
      return;
    }

    const rawMessage = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    if (!rawMessage || rawMessage.length > 4000) {
      res.status(400).json({ error: 'Please enter a valid message under 4,000 characters.' });
      return;
    }

    // Optional extracted text from attached documents (already parsed locally on device)
    const rawDocContext = typeof req.body?.documentContext === 'string' ? redactSensitive(req.body.documentContext).slice(0, 12_000) : '';

    // Optional compressed inline images (max 3, base64 data stripped of data URL header)
    const rawImages = Array.isArray(req.body?.images) ? req.body.images.slice(0, 3) : [];
    const safeImages: Array<{ type: 'image'; data: string; mime_type: string }> = [];
    for (const img of rawImages) {
      if (!img || typeof img !== 'object') continue;
      const mime = typeof (img as { mimeType?: unknown }).mimeType === 'string'
        ? (img as { mimeType: string }).mimeType.toLowerCase()
        : '';
      // Accept both web payload (`base64Data`) and native Android ProxyImageDto (`data`)
      const rawData = typeof (img as { base64Data?: unknown }).base64Data === 'string'
        ? (img as { base64Data: string }).base64Data
        : typeof (img as { data?: unknown }).data === 'string'
          ? (img as { data: string }).data
          : '';
      const cleaned = rawData.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
      if (ALLOWED_IMAGE_MIMES.has(mime) && cleaned.length > 20 && cleaned.length <= 5_600_000) {
        safeImages.push({ type: 'image', data: cleaned, mime_type: mime });
      }
    }

    const summary = typeof req.body?.summary === 'string' ? redactSensitive(req.body.summary).slice(0, 1200) : '';
    const recentTurnsRaw = Array.isArray(req.body?.recentTurns) ? req.body.recentTurns : [];
    const safeTurns = recentTurnsRaw
      .slice(-8)
      .filter(
        (t: unknown): t is { role: string; content: string } =>
          typeof t === 'object' &&
          t !== null &&
          typeof (t as { role?: unknown }).role === 'string' &&
          typeof (t as { content?: unknown }).content === 'string' &&
          (t as { content: string }).content.trim().length > 0
      )
      .map((t: { role: string; content: string }) => `${t.role === 'user' ? 'User' : 'PICO'}: ${redactSensitive(t.content).slice(0, 320)}`)
      .join('\n');

    const safeUserMessage = redactSensitive(rawMessage);
    const capsArg = Array.isArray(req.body?.capabilities) ? req.body.capabilities : ALLOWED_CAPABILITIES;
    const isVoiceMode = req.body?.voiceMode === true;
    const requestedVoiceSessionId = typeof req.body?.voiceSessionId === 'string' ? req.body.voiceSessionId.trim() : '';

    let systemInstruction: string;
    if (isVoiceMode && requestedVoiceSessionId) {
      pruneVoiceSessions();
      let session = voiceSessions.get(requestedVoiceSessionId);
      if (!session) {
        // Initialize once if caller arrived directly after a server restart
        const now = Date.now();
        session = {
          id: requestedVoiceSessionId.slice(0, 80),
          instruction: buildPicoVoiceSessionInstruction(capsArg),
          createdAt: now,
          lastUsedAt: now,
          turnCount: 0,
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
      summary ? `Summary: ${summary}` : '',
      safeTurns ? `Recent:\n${safeTurns}` : '',
      rawDocContext ? `Attached document text (parsed locally):\n${rawDocContext}` : '',
      `Request: ${safeUserMessage}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const interactionInput =
      safeImages.length > 0
        ? [{ type: 'text' as const, text: assembledPrompt }, ...safeImages]
        : assembledPrompt;

    quotaState.requestsToday += 1;

    const wantsStream = req.body?.stream !== false;
    const needsLiveSearch = /\b(weather|forecast|news|latest|today s|who won|current price|stock price|score|search the web|look up online|right now in|release date)\b/i.test(safeUserMessage);
    res.setHeader('Cache-Control', 'no-store');

    let clientClosed = false;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 25_000);
    res.on('close', () => {
      if (!res.writableEnded) {
        clientClosed = true;
        controller.abort();
        clearTimeout(timeoutId);
      }
    });

    const isSafeHttpUrl = (candidate: unknown): candidate is string => {
      if (typeof candidate !== 'string') return false;
      try {
        const u = new URL(candidate);
        return u.protocol === 'https:' || u.protocol === 'http:';
      } catch {
        return false;
      }
    };

    const extractCitationsFromSteps = (steps: unknown): Array<{ url: string; title?: string }> => {
      if (!Array.isArray(steps)) return [];
      const seen = new Set<string>();
      const out: Array<{ url: string; title?: string }> = [];
      for (const step of steps) {
        if (!step || typeof step !== 'object') continue;
        const s = step as { type?: string; content?: unknown };
        if (s.type !== 'model_output' || !Array.isArray(s.content)) continue;
        for (const block of s.content) {
          if (!block || typeof block !== 'object') continue;
          const b = block as { type?: string; annotations?: unknown };
          if (b.type !== 'text' || !Array.isArray(b.annotations)) continue;
          for (const ann of b.annotations) {
            if (!ann || typeof ann !== 'object') continue;
            const a = ann as { type?: string; url?: string; title?: string };
            if (a.type === 'url_citation' && isSafeHttpUrl(a.url) && !seen.has(a.url)) {
              seen.add(a.url);
              out.push({ url: a.url, title: typeof a.title === 'string' ? a.title : undefined });
            }
          }
        }
      }
      return out.slice(0, 6);
    };

    const toolsParam = needsLiveSearch ? [{ type: 'google_search' as const }] : undefined;

    if (wantsStream) {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const writeEvent = (event: string, data: unknown) => {
        if (!clientClosed && !res.writableEnded) {
          res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        }
      };

      try {
        const stream = await ai.interactions.create({
          model: FREE_TIER_MODEL,
          input: interactionInput,
          system_instruction: systemInstruction,
          generation_config: { thinking_level: 'minimal' },
          ...(toolsParam ? { tools: toolsParam } : {}),
          stream: true,
          store: false,
        });

        for await (const event of stream) {
          if (clientClosed || controller.signal.aborted) break;
          if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
            writeEvent('delta', { text: event.delta.text });
          } else if (event.event_type === 'interaction.completed') {
            const sources = extractCitationsFromSteps((event as { interaction?: { steps?: unknown } }).interaction?.steps);
            if (sources.length > 0) writeEvent('sources', { sources });
          }
        }
        writeEvent('done', { ok: true });
      } catch (err) {
        const exhausted = isQuotaExhaustedError(err);
        if (exhausted) quotaState.exhaustedToday = true;
        const msg = exhausted
          ? 'Free-tier quota limit reached. PICO paused online AI calls and will not switch to a paid model.'
          : controller.signal.aborted
            ? 'The online assistant took too long to respond. Please try again.'
            : err instanceof Error
              ? err.message
              : 'Unable to reach Gemini right now.';
        writeEvent('error', { error: msg, quotaExhausted: exhausted });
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
        generation_config: { thinking_level: 'minimal' },
        ...(toolsParam ? { tools: toolsParam } : {}),
        store: false,
      });
      res.json({
        reply: interaction.output_text ?? '',
        sources: extractCitationsFromSteps(interaction.steps),
        proposedActions: [],
      });
    } catch (err) {
      const exhausted = isQuotaExhaustedError(err);
      if (exhausted) quotaState.exhaustedToday = true;
      const msg = exhausted
        ? 'Free-tier quota limit reached. PICO paused online AI calls and will not switch to a paid model.'
        : controller.signal.aborted
          ? 'The online assistant took too long to respond. Please try again.'
          : err instanceof Error
            ? err.message
            : 'Unable to reach Gemini right now.';
      res.status(exhausted ? 429 : 502).json({ error: msg, quotaExhausted: exhausted });
    } finally {
      clearTimeout(timeoutId);
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PICO server listening on http://localhost:${PORT}`);
  });
}

createApp().catch((err) => {
  console.error('Failed to start PICO server:', err);
  process.exit(1);
});
