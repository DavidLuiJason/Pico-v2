import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  Film,
  Music,
  RotateCw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { formatBytes } from '../pico/backup';
import { getAttachmentBlob, parseCsvPreviewRows } from '../pico/attachmentStore';
import type { ChatAttachment } from '../pico/types';

interface AttachmentPreviewModalProps {
  attachments: ChatAttachment[];
  initialIndex: number;
  onClose: () => void;
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function AttachmentPreviewModal({
  attachments,
  initialIndex,
  onClose,
}: AttachmentPreviewModalProps) {
  const [index, setIndex] = useState(() =>
    Math.min(Math.max(initialIndex, 0), Math.max(0, attachments.length - 1))
  );
  const current = attachments[index];

  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'missing'>('loading');
  const [mediaMeta, setMediaMeta] = useState<string>('');
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragOriginRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  useEffect(() => {
    setZoom(1);
    setRotation(0);
    setPan({ x: 0, y: 0 });
    setMediaMeta('');
  }, [current?.assetId]);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;

    if (!current) {
      setLoadState('missing');
      return;
    }

    setLoadState('loading');
    setBlobUrl(null);

    void (async () => {
      const stored = await getAttachmentBlob(current.assetId);
      if (!active) return;

      if (stored?.blob) {
        createdUrl = URL.createObjectURL(stored.blob);
        setBlobUrl(createdUrl);
        setLoadState('ready');
        return;
      }

      if (current.previewDataUrl) {
        setBlobUrl(current.previewDataUrl);
        setLoadState('ready');
        return;
      }

      if (current.extractedText) {
        setLoadState('ready');
        return;
      }

      setLoadState('missing');
    })();

    return () => {
      active = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [current?.assetId, current?.previewDataUrl, current?.extractedText]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (attachments.length > 1) {
        if (e.key === 'ArrowRight') setIndex((i) => Math.min(attachments.length - 1, i + 1));
        if (e.key === 'ArrowLeft') setIndex((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [attachments.length, onClose]);

  const isPdf = useMemo(() => {
    if (!current) return false;
    return (
      current.mimeType.toLowerCase() === 'application/pdf' ||
      current.name.toLowerCase().endsWith('.pdf')
    );
  }, [current]);

  const isCsv = useMemo(() => {
    if (!current) return false;
    return /\.csv$/i.test(current.name) || current.mimeType.toLowerCase() === 'text/csv';
  }, [current]);

  const csvRows = useMemo(() => {
    if (!isCsv || !current?.extractedText) return [];
    return parseCsvPreviewRows(current.extractedText, 120);
  }, [isCsv, current?.extractedText]);

  if (!current) return null;

  const canDownload = Boolean(blobUrl);

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[#0C1116]/95 text-white"
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${current.name}`}
    >
      {/* Top toolbar */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{current.name}</p>
          <p className="truncate text-xs text-white/70">
            {current.category.toUpperCase()} · {formatBytes(current.sizeBytes)}
            {mediaMeta ? ` · ${mediaMeta}` : ''}
            {attachments.length > 1 ? ` · ${index + 1} of ${attachments.length}` : ''}
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {current.category === 'image' && loadState === 'ready' && (
            <>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))))}
                aria-label="Zoom out"
                className="flex h-10 w-10 items-center justify-center rounded-xl hover:bg-white/10"
              >
                <ZoomOut className="h-4 w-4" />
              </button>
              <span className="min-w-[44px] text-center text-xs tabular-nums text-white/80">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(4, Number((z + 0.5).toFixed(1))))}
                aria-label="Zoom in"
                className="flex h-10 w-10 items-center justify-center rounded-xl hover:bg-white/10"
              >
                <ZoomIn className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setRotation((r) => (r + 90) % 360)}
                aria-label="Rotate image"
                className="flex h-10 w-10 items-center justify-center rounded-xl hover:bg-white/10"
              >
                <RotateCw className="h-4 w-4" />
              </button>
            </>
          )}

          {canDownload && blobUrl && (
            <a
              href={blobUrl}
              download={current.name}
              aria-label={`Download ${current.name}`}
              className="flex h-10 w-10 items-center justify-center rounded-xl hover:bg-white/10"
            >
              <Download className="h-4 w-4" />
            </a>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="Close preview"
            className="flex h-10 w-10 items-center justify-center rounded-xl hover:bg-white/10"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Main preview area */}
      <div className="relative flex flex-1 items-center justify-center overflow-hidden p-4">
        {loadState === 'loading' && (
          <p className="text-sm text-white/75">Opening file preview…</p>
        )}

        {loadState === 'missing' && (
          <div className="max-w-md rounded-2xl border border-white/15 bg-white/5 p-6 text-center space-y-3">
            <AlertCircle className="mx-auto h-8 w-8 text-amber-300" />
            <h2 className="text-base font-semibold">File no longer available</h2>
            <p className="text-sm text-white/75">
              PICO still has the record for <span className="font-medium">{current.name}</span>,
              but the underlying file data could not be found in local storage. Re-attach the file
              if you need to inspect or open it again.
            </p>
          </div>
        )}

        {loadState === 'ready' && current.category === 'image' && blobUrl && (
          <div
            className="flex h-full w-full items-center justify-center overflow-hidden touch-none select-none"
            onWheel={(e) => {
              e.preventDefault();
              setZoom((z) => {
                const next = e.deltaY < 0 ? z + 0.25 : z - 0.25;
                const clamped = Math.min(4, Math.max(1, Number(next.toFixed(2))));
                if (clamped === 1) setPan({ x: 0, y: 0 });
                return clamped;
              });
            }}
            onDoubleClick={() => {
              if (zoom > 1) {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              } else {
                setZoom(2);
              }
            }}
            onPointerDown={(e) => {
              if (zoom <= 1) return;
              dragOriginRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (!dragOriginRef.current || zoom <= 1) return;
              setPan({
                x: dragOriginRef.current.panX + (e.clientX - dragOriginRef.current.x),
                y: dragOriginRef.current.panY + (e.clientY - dragOriginRef.current.y),
              });
            }}
            onPointerUp={() => {
              dragOriginRef.current = null;
            }}
          >
            <img
              src={blobUrl}
              alt={current.name}
              draggable={false}
              onLoad={(e) => {
                const img = e.currentTarget;
                setMediaMeta(`${img.naturalWidth} × ${img.naturalHeight} px`);
              }}
              style={{
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom}) rotate(${rotation}deg)`,
                transition: dragOriginRef.current ? 'none' : 'transform 140ms ease-out',
              }}
              className="max-h-full max-w-full rounded-lg object-contain"
            />
          </div>
        )}

        {loadState === 'ready' && current.category === 'video' && blobUrl && (
          <div className="flex w-full max-w-4xl flex-col items-center gap-3">
            <div className="flex items-center gap-2 text-xs text-white/70">
              <Film className="h-4 w-4" />
              <span>Video preview</span>
            </div>
            <video
              src={blobUrl}
              controls
              playsInline
              onLoadedMetadata={(e) => {
                const v = e.currentTarget;
                const parts = [
                  formatDuration(v.duration),
                  v.videoWidth && v.videoHeight ? `${v.videoWidth}×${v.videoHeight}` : '',
                ].filter(Boolean);
                setMediaMeta(parts.join(' · '));
              }}
              className="max-h-[75vh] w-full rounded-xl bg-black"
            />
          </div>
        )}

        {loadState === 'ready' && current.category === 'audio' && blobUrl && (
          <div className="w-full max-w-lg rounded-2xl border border-white/15 bg-white/5 p-6 space-y-4">
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-pico-accent text-white">
                <Music className="h-6 w-6" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">{current.name}</p>
                <p className="text-xs text-white/70">
                  {current.mimeType || 'Audio file'}
                  {mediaMeta ? ` · ${mediaMeta}` : ''}
                </p>
              </div>
            </div>
            <audio
              src={blobUrl}
              controls
              onLoadedMetadata={(e) => setMediaMeta(formatDuration(e.currentTarget.duration))}
              className="w-full"
            />
          </div>
        )}

        {loadState === 'ready' && isPdf && blobUrl && (
          <div className="flex h-full w-full max-w-5xl flex-col gap-2">
            <iframe
              src={blobUrl}
              title={`PDF preview of ${current.name}`}
              className="h-full w-full rounded-xl bg-white"
            />
            <div className="flex items-center justify-between gap-2 text-xs text-white/75">
              <span>If the embedded PDF preview is blank on this browser, download or open it directly.</span>
              <a
                href={blobUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 font-medium text-white hover:bg-white/20"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Open PDF
              </a>
            </div>
          </div>
        )}

        {loadState === 'ready' &&
          !isPdf &&
          current.category !== 'image' &&
          current.category !== 'video' &&
          current.category !== 'audio' && (
            <div className="flex h-full w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-white text-pico-ink">
              <div className="flex items-center justify-between gap-3 border-b border-pico-border bg-pico-canvas px-4 py-3">
                <div className="flex items-center gap-2 min-w-0">
                  <FileText className="h-4 w-4 text-pico-accent shrink-0" />
                  <span className="truncate text-sm font-medium">{current.name}</span>
                </div>
                {blobUrl && (
                  <a
                    href={blobUrl}
                    download={current.name}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-pico-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-pico-accent-hover whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download
                  </a>
                )}
              </div>

              {isCsv && csvRows.length > 0 ? (
                <div className="flex-1 overflow-auto p-4">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="bg-pico-subtle">
                        {csvRows[0].map((cell, ci) => (
                          <th
                            key={ci}
                            className="border border-pico-border px-2.5 py-2 font-semibold whitespace-nowrap"
                          >
                            {cell}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {csvRows.slice(1).map((row, ri) => (
                        <tr key={ri} className="even:bg-pico-canvas/60">
                          {row.map((cell, ci) => (
                            <td
                              key={ci}
                              className="border border-pico-border px-2.5 py-1.5 align-top"
                            >
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : current.extractedText ? (
                <pre className="flex-1 overflow-auto whitespace-pre-wrap break-words p-5 font-mono text-[13px] leading-relaxed text-pico-ink">
                  {current.extractedText}
                </pre>
              ) : (
                <div className="flex flex-1 flex-col items-center justify-center p-8 text-center space-y-3">
                  <AlertCircle className="h-8 w-8 text-pico-muted" />
                  <p className="text-sm font-medium text-pico-ink">
                    No inline preview parser for this file format
                  </p>
                  <p className="max-w-md text-sm text-pico-muted">
                    {current.summaryNote ||
                      'This file is safely stored locally. Download it to open it in a compatible app on your device.'}
                  </p>
                </div>
              )}
            </div>
          )}

        {/* Multi-attachment navigation arrows */}
        {attachments.length > 1 && (
          <>
            <button
              type="button"
              disabled={index === 0}
              onClick={() => setIndex((i) => Math.max(0, i - 1))}
              aria-label="Previous attachment"
              className="absolute left-3 top-1/2 -translate-y-1/2 flex h-11 w-11 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/75 disabled:opacity-30"
            >
              <ChevronLeft className="h-6 w-6" />
            </button>
            <button
              type="button"
              disabled={index >= attachments.length - 1}
              onClick={() => setIndex((i) => Math.min(attachments.length - 1, i + 1))}
              aria-label="Next attachment"
              className="absolute right-3 top-1/2 -translate-y-1/2 flex h-11 w-11 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/75 disabled:opacity-30"
            >
              <ChevronRight className="h-6 w-6" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
