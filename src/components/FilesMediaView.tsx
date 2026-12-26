import { useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  Image as ImageIcon,
  Pause,
  Play,
  RotateCcw,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import type { MediaAsset, NoteRecord, ReminderRecord } from '../pico/types';

interface FilesMediaViewProps {
  media: MediaAsset[];
  notes: NoteRecord[];
  reminders: ReminderRecord[];
  onAddFile: (file: File) => void;
  onAddPastedDocument: (title: string, text: string) => void;
  onPreviewMedia?: (item: MediaAsset) => void;
  onDeleteMedia: (assetId: string) => void;
  onAddNote: (text: string) => void;
  onDeleteNote: (id: string) => void;
  onToggleReminder: (id: string) => void;
  onDeleteReminder: (id: string) => void;
  onSpeakSection: (text: string) => void;
  onPauseSpeaking: () => void;
  onResumeSpeaking: () => void;
  onStopSpeaking: () => void;
  isSpeaking: boolean;
  isPaused: boolean;
}

export function FilesMediaView({
  media,
  notes,
  reminders,
  onAddFile,
  onAddPastedDocument,
  onPreviewMedia,
  onDeleteMedia,
  onAddNote,
  onDeleteNote,
  onToggleReminder,
  onDeleteReminder,
  onSpeakSection,
  onPauseSpeaking,
  onResumeSpeaking,
  onStopSpeaking,
  isSpeaking,
  isPaused,
}: FilesMediaViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [sectionTab, setSectionTab] = useState<'media' | 'reader' | 'notes'>('media');
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteBody, setPasteBody] = useState('');
  const [noteInput, setNoteInput] = useState('');

  // Offline reader state
  const [activeDocId, setActiveDocId] = useState<string | null>(null);
  const [sectionIndex, setSectionIndex] = useState(0);

  const readableDocs = media.filter((m) => m.textContent && m.textContent.trim().length > 0);
  const selectedDoc = readableDocs.find((d) => d.assetId === activeDocId) ?? readableDocs[0] ?? null;
  const sections = selectedDoc?.textContent
    ? selectedDoc.textContent
        .split(/\n{2,}|(?<=[.!?])\s+(?=[A-Z])/)
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
  const safeIndex = sections.length > 0 ? Math.min(sectionIndex, sections.length - 1) : 0;
  const currentText = sections[safeIndex] ?? '';

  return (
    <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
      <div className="mx-auto w-full max-w-4xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-pico-ink">
              My files and media
            </h1>
            <p className="mt-1 text-sm text-pico-muted">
              Stored locally with unique asset IDs. Read saved text aloud offline anytime.
            </p>
          </div>
          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,.txt,.md,text/plain"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onAddFile(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-pico-accent px-4 py-2 text-sm font-medium text-white hover:bg-pico-accent-hover transition-colors whitespace-nowrap"
            >
              <Upload className="h-4 w-4" />
              Add file
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-xl bg-pico-subtle p-1 w-fit">
          {(
            [
              { id: 'media', label: 'Files & photos' },
              { id: 'reader', label: 'Offline reader' },
              { id: 'notes', label: 'Notes & reminders' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSectionTab(tab.id)}
              className={`min-h-[40px] rounded-lg px-4 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                sectionTab === tab.id
                  ? 'bg-pico-surface text-pico-ink shadow-xs'
                  : 'text-pico-muted hover:text-pico-ink'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {sectionTab === 'media' && (
          <div className="space-y-4">
            {media.length === 0 ? (
              <div className="rounded-2xl border border-pico-border bg-pico-surface px-6 py-12 text-center">
                <p className="text-[15px] text-pico-muted">
                  Your library is empty. Add a photo or plain-text document above to give it a permanent PICO reference ID.
                </p>
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                {media.map((item) => (
                  <div
                    key={item.assetId}
                    className="flex flex-col rounded-2xl border border-pico-border bg-pico-surface overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => onPreviewMedia?.(item)}
                      aria-label={`Open ${item.name}`}
                      className="block w-full text-left hover:opacity-95 transition-opacity"
                    >
                      {item.previewDataUrl ? (
                        <img
                          src={item.previewDataUrl}
                          alt={item.description || item.name}
                          referrerPolicy="no-referrer"
                          className="h-44 w-full object-cover bg-pico-subtle"
                        />
                      ) : (
                        <div className="flex h-32 items-center justify-center bg-pico-subtle text-pico-muted">
                          {item.mediaType === 'image' ? (
                            <ImageIcon className="h-8 w-8" />
                          ) : (
                            <FileText className="h-8 w-8" />
                          )}
                        </div>
                      )}
                    </button>
                    <div className="flex flex-1 flex-col p-4">
                      <p className="font-mono text-xs text-pico-muted">{item.assetId}</p>
                      <h3 className="mt-1 truncate text-[16px] font-medium text-pico-ink">
                        {item.name}
                      </h3>
                      <p className="mt-1 text-xs text-pico-muted tabular-nums">
                        <span>{item.mediaType}</span>
                        <span aria-hidden="true"> · </span>
                        <span>{Math.max(1, Math.round(item.sizeBytes / 1024))} KB</span>
                        <span aria-hidden="true"> · </span>
                        <span>{new Date(item.createdAt).toLocaleDateString()}</span>
                      </p>
                      <div className="mt-4 flex items-center justify-between gap-2 pt-2 border-t border-pico-border">
                        {item.textContent ? (
                          <button
                            type="button"
                            onClick={() => {
                              setActiveDocId(item.assetId);
                              setSectionIndex(0);
                              setSectionTab('reader');
                            }}
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium text-pico-accent hover:bg-pico-accent-soft transition-colors whitespace-nowrap"
                          >
                            Read aloud
                          </button>
                        ) : (
                          <span className="text-xs text-pico-muted">Stored locally</span>
                        )}
                        <button
                          type="button"
                          aria-label={`Delete ${item.name}`}
                          onClick={() => onDeleteMedia(item.assetId)}
                          className="flex h-10 w-10 items-center justify-center rounded-lg text-pico-muted hover:bg-red-50 hover:text-pico-danger transition-colors"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {sectionTab === 'reader' && (
          <div className="space-y-6">
            <div className="rounded-2xl border border-pico-border bg-pico-surface p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-lg font-semibold text-pico-ink">Offline text reader</h2>
                {readableDocs.length > 0 && (
                  <select
                    value={selectedDoc?.assetId ?? ''}
                    onChange={(e) => {
                      setActiveDocId(e.target.value);
                      setSectionIndex(0);
                      onStopSpeaking();
                    }}
                    className="min-h-[42px] rounded-xl border border-pico-border bg-pico-canvas px-3 text-sm text-pico-ink"
                  >
                    {readableDocs.map((d) => (
                      <option key={d.assetId} value={d.assetId}>
                        {d.name} ({d.assetId})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {selectedDoc && sections.length > 0 ? (
                <>
                  <div className="rounded-xl bg-pico-canvas p-5 text-[18px] leading-relaxed text-pico-ink">
                    {currentText}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-sm text-pico-muted tabular-nums">
                      Section {safeIndex + 1} of {sections.length}
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={safeIndex === 0}
                        onClick={() => {
                          const next = Math.max(0, safeIndex - 1);
                          setSectionIndex(next);
                          onSpeakSection(sections[next]);
                        }}
                        aria-label="Previous section"
                        className="flex h-11 w-11 items-center justify-center rounded-xl border border-pico-border text-pico-ink hover:bg-pico-subtle disabled:opacity-40"
                      >
                        <ChevronLeft className="h-5 w-5" />
                      </button>

                      {!isSpeaking ? (
                        <button
                          type="button"
                          onClick={() => onSpeakSection(currentText)}
                          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-pico-accent px-4 py-2 text-sm font-medium text-white hover:bg-pico-accent-hover whitespace-nowrap"
                        >
                          <Play className="h-4 w-4" />
                          Read section
                        </button>
                      ) : isPaused ? (
                        <button
                          type="button"
                          onClick={onResumeSpeaking}
                          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-pico-accent px-4 py-2 text-sm font-medium text-white hover:bg-pico-accent-hover whitespace-nowrap"
                        >
                          <Play className="h-4 w-4" />
                          Resume
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={onPauseSpeaking}
                          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-pico-accent px-4 py-2 text-sm font-medium text-white hover:bg-pico-accent-hover whitespace-nowrap"
                        >
                          <Pause className="h-4 w-4" />
                          Pause
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onSpeakSection(currentText)}
                        aria-label="Repeat section"
                        className="flex h-11 w-11 items-center justify-center rounded-xl border border-pico-border text-pico-ink hover:bg-pico-subtle"
                      >
                        <RotateCcw className="h-4 w-4" />
                      </button>

                      <button
                        type="button"
                        onClick={onStopSpeaking}
                        aria-label="Stop reading"
                        className="flex h-11 w-11 items-center justify-center rounded-xl border border-pico-border text-pico-ink hover:bg-pico-subtle"
                      >
                        <Square className="h-4 w-4" />
                      </button>

                      <button
                        type="button"
                        disabled={safeIndex >= sections.length - 1}
                        onClick={() => {
                          const next = Math.min(sections.length - 1, safeIndex + 1);
                          setSectionIndex(next);
                          onSpeakSection(sections[next]);
                        }}
                        aria-label="Next section"
                        className="flex h-11 w-11 items-center justify-center rounded-xl border border-pico-border text-pico-ink hover:bg-pico-subtle disabled:opacity-40"
                      >
                        <ChevronRight className="h-5 w-5" />
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <p className="text-sm text-pico-muted">
                  Upload a `.txt` or `.md` file above, or paste text below to read it aloud without internet access.
                </p>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!pasteBody.trim()) return;
                onAddPastedDocument(pasteTitle.trim() || 'Saved reading', pasteBody.trim());
                setPasteTitle('');
                setPasteBody('');
              }}
              className="rounded-2xl border border-pico-border bg-pico-surface p-5 space-y-3"
            >
              <h3 className="text-base font-semibold text-pico-ink">Paste text to save for offline reading</h3>
              <input
                type="text"
                value={pasteTitle}
                onChange={(e) => setPasteTitle(e.target.value)}
                placeholder="Title (optional)"
                className="min-h-[44px] w-full rounded-xl border border-pico-border bg-pico-canvas px-4 text-[15px] text-pico-ink"
              />
              <textarea
                rows={4}
                value={pasteBody}
                onChange={(e) => setPasteBody(e.target.value)}
                placeholder="Paste a letter, article, or instructions here…"
                className="w-full rounded-xl border border-pico-border bg-pico-canvas p-4 text-[15px] text-pico-ink"
              />
              <button
                type="submit"
                className="min-h-[44px] rounded-xl bg-pico-accent px-5 py-2 text-sm font-medium text-white hover:bg-pico-accent-hover transition-colors whitespace-nowrap"
              >
                Save to reader
              </button>
            </form>
          </div>
        )}

        {sectionTab === 'notes' && (
          <div className="grid gap-6 md:grid-cols-2">
            <div className="rounded-2xl border border-pico-border bg-pico-surface p-5 space-y-4">
              <h2 className="text-lg font-semibold text-pico-ink">Notes</h2>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!noteInput.trim()) return;
                  onAddNote(noteInput.trim());
                  setNoteInput('');
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  placeholder="Write a quick note…"
                  className="min-h-[44px] flex-1 rounded-xl border border-pico-border bg-pico-canvas px-3.5 text-[15px]"
                />
                <button
                  type="submit"
                  className="min-h-[44px] rounded-xl bg-pico-accent px-4 text-sm font-medium text-white hover:bg-pico-accent-hover whitespace-nowrap"
                >
                  Save
                </button>
              </form>
              {notes.length === 0 ? (
                <p className="text-sm text-pico-muted">No notes saved yet.</p>
              ) : (
                <ul className="divide-y divide-pico-border">
                  {notes.map((n) => (
                    <li key={n.id} className="flex items-start justify-between gap-3 py-3">
                      <div>
                        <p className="text-[15px] text-pico-ink">{n.text}</p>
                        <p className="mt-1 text-xs text-pico-muted">
                          {new Date(n.createdAt).toLocaleDateString()}
                        </p>
                      </div>
                      <button
                        type="button"
                        aria-label="Delete note"
                        onClick={() => onDeleteNote(n.id)}
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-pico-muted hover:bg-red-50 hover:text-pico-danger"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-2xl border border-pico-border bg-pico-surface p-5 space-y-4">
              <h2 className="text-lg font-semibold text-pico-ink">Reminders</h2>
              {reminders.length === 0 ? (
                <p className="text-sm text-pico-muted">
                  Ask PICO “Remind me to call my brother” to add one here.
                </p>
              ) : (
                <ul className="divide-y divide-pico-border">
                  {reminders.map((r) => (
                    <li key={r.id} className="flex items-start justify-between gap-3 py-3">
                      <label className="flex flex-1 cursor-pointer items-start gap-3">
                        <input
                          type="checkbox"
                          checked={r.done}
                          onChange={() => onToggleReminder(r.id)}
                          className="mt-1 h-5 w-5 accent-[#0F6270]"
                        />
                        <span>
                          <span
                            className={`block text-[15px] ${
                              r.done ? 'line-through text-pico-muted' : 'text-pico-ink'
                            }`}
                          >
                            {r.text}
                          </span>
                          <span className="mt-0.5 block text-xs text-pico-muted">
                            {r.whenLabel}
                          </span>
                        </span>
                      </label>
                      <button
                        type="button"
                        aria-label="Delete reminder"
                        onClick={() => onDeleteReminder(r.id)}
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-pico-muted hover:bg-red-50 hover:text-pico-danger"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
