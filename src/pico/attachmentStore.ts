/**
 * Persistent zero-cost IndexedDB blob store for PICO attachments.
 *
 * Root cause fixed:
 * Previously, web attachments only saved small metadata in localStorage (and dropped
 * video/audio/PDF/large image binaries), making attachments un-openable after switching
 * conversations or reloading the app, AND bloating localStorage on every streaming chunk.
 *
 * Blobs live in IndexedDB keyed by `assetId` (`PICO_MEDIA_xxxxxx`) so every attachment
 * remains previewable before sending, after sending, after navigating away, and after reload.
 */

const DB_NAME = 'pico_attachments_db';
const DB_VERSION = 1;
const STORE_NAME = 'blobs';

interface StoredBlobRecord {
  assetId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  blob: Blob;
  savedAt: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is unavailable in this environment.'));
  }
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'assetId' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      dbPromise = null;
      reject(request.error ?? new Error('Could not open attachment store.'));
    };
  });
  return dbPromise;
}

export async function saveAttachmentBlob(params: {
  assetId: string;
  name: string;
  mimeType: string;
  blob: Blob;
}): Promise<boolean> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const record: StoredBlobRecord = {
        assetId: params.assetId,
        name: params.name,
        mimeType: params.mimeType || params.blob.type || 'application/octet-stream',
        sizeBytes: params.blob.size,
        blob: params.blob,
        savedAt: Date.now(),
      };
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to persist attachment blob.'));
    });
    return true;
  } catch {
    return false;
  }
}

export async function getAttachmentBlob(assetId: string): Promise<StoredBlobRecord | null> {
  try {
    const db = await openDb();
    return await new Promise<StoredBlobRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(assetId);
      req.onsuccess = () => resolve((req.result as StoredBlobRecord | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error('Failed to read attachment blob.'));
    });
  } catch {
    return null;
  }
}

export async function deleteAttachmentBlobIfUnreferenced(
  assetId: string,
  referencedAssetIds: Set<string>
): Promise<boolean> {
  if (referencedAssetIds.has(assetId)) {
    return false;
  }
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(assetId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to delete attachment blob.'));
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Generates a compact thumbnail data URL for fast list rendering without bloating localStorage.
 * Returns undefined for non-images or if canvas decode fails.
 */
export async function createThumbnailDataUrl(file: Blob, maxDimension = 320): Promise<string | undefined> {
  if (typeof document === 'undefined' || !file.type.startsWith('image/')) return undefined;
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = objectUrl;
    });
    const scale = Math.min(maxDimension / img.naturalWidth, maxDimension / img.naturalHeight, 1);
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', 0.72);
  } catch {
    return undefined;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Reads a File/Blob as a compressed inline JPEG payload (max 1024px) for Gemini image analysis,
 * avoiding sending huge uncompressed raw images over the proxy.
 */
export async function encodeBlobForImageAnalysis(
  blob: Blob,
  fallbackMime: string,
  maxDimension = 1024
): Promise<{ mimeType: string; base64Data: string } | null> {
  if (typeof document === 'undefined') return null;
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Decode failed'));
      el.src = objectUrl;
    });
    const scale = Math.min(maxDimension / img.naturalWidth, maxDimension / img.naturalHeight, 1);
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
    return { mimeType: 'image/jpeg', base64Data: dataUrl };
  } catch {
    // Fallback to raw FileReader only if reasonable size
    if (blob.size > 4 * 1024 * 1024) return null;
    return await new Promise<{ mimeType: string; base64Data: string } | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () =>
        resolve(
          typeof reader.result === 'string'
            ? { mimeType: fallbackMime || blob.type || 'image/jpeg', base64Data: reader.result }
            : null
        );
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Simple CSV row parser respecting quoted fields for structured document preview.
 */
export function parseCsvPreviewRows(text: string, maxRows = 120): string[][] {
  const rows: string[][] = [];
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    if (!line.trim()) continue;
    if (rows.length >= maxRows) break;
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        cells.push(current);
        current = '';
      } else {
        current += ch;
      }
    }
    cells.push(current);
    rows.push(cells);
  }
  return rows;
}
