/**
 * Pure local client-side document & media classifier / text extractor for the web companion.
 * Zero network calls, zero paid cloud parsers.
 * Clearly distinguishes formats parsed locally in the browser vs formats handled natively on Android.
 */

export type WebAttachmentCategory = 'image' | 'video' | 'audio' | 'document' | 'archive' | 'other';

export interface ParsedWebAttachment {
  category: WebAttachmentCategory;
  extractedText?: string;
  previewDataUrl?: string;
  summaryNote: string;
  parsedLocally: boolean;
  needsAndroidOrOcr?: boolean;
}

const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'heif', 'bmp']);
const VIDEO_EXTS = new Set(['mp4', 'webm', '3gp', 'mkv', 'mov']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac', 'opus']);
const ARCHIVE_EXTS = new Set(['zip', 'tar', 'gz', 'tgz', '7z', 'rar']);
const TEXT_EXTS = new Set([
  'txt', 'md', 'csv', 'tsv', 'json', 'xml', 'html', 'htm',
  'js', 'ts', 'tsx', 'jsx', 'kt', 'kts', 'java', 'py', 'toml', 'yaml', 'yml', 'css', 'sql', 'sh', 'ini', 'log',
]);

export const MAX_INLINE_IMAGE_BYTES = 4 * 1024 * 1024;
export const MAX_TEXT_EXTRACT_CHARS = 20_000;

export function classifyAttachment(file: { name: string; type: string }): WebAttachmentCategory {
  const mime = (file.type || '').toLowerCase();
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';

  if (mime.startsWith('image/') || IMAGE_EXTS.has(ext)) return 'image';
  if (mime.startsWith('video/') || VIDEO_EXTS.has(ext)) return 'video';
  if (mime.startsWith('audio/') || AUDIO_EXTS.has(ext)) return 'audio';
  if (ARCHIVE_EXTS.has(ext) || mime === 'application/zip') return 'archive';
  if (
    mime.startsWith('text/') ||
    TEXT_EXTS.has(ext) ||
    ['pdf', 'doc', 'docx', 'rtf', 'odt', 'xls', 'xlsx', 'ods', 'ppt', 'pptx', 'odp'].includes(ext)
  ) {
    return 'document';
  }
  return 'other';
}

export function summarizeCsvContent(text: string): string {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return 'Empty CSV file.';
  const cols = lines[0].split(',').length;
  return `CSV table with ${lines.length} row(s) and ~${cols} column(s).`;
}

export function isPlainTextFile(file: { name: string; type: string }): boolean {
  const mime = (file.type || '').toLowerCase();
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  return mime.startsWith('text/') || TEXT_EXTS.has(ext) || mime === 'application/json' || mime === 'application/xml';
}

export function describeBinaryDocumentGap(fileName: string): string {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'pdf') {
    return 'PDF attached. Full local PDF text extraction (and scanned-PDF detection) runs on the native Android app via Apache-2.0 pdfbox-android. In this browser, paste the text inside My files and media to read or ask offline.';
  }
  if (['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp'].includes(ext)) {
    return `.${ext.toUpperCase()} attached. Local Office XML extraction runs natively inside the Android app (DocumentIntelligenceEngine.kt).`;
  }
  if (['doc', 'xls', 'ppt'].includes(ext)) {
    return `Legacy binary .${ext} format is not parsed locally. Save as .${ext}x, .pdf, or .txt for offline extraction.`;
  }
  return 'File attached. No browser-side local text parser is installed for this binary format.';
}
