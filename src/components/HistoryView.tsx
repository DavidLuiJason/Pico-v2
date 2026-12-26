import { useState } from 'react';
import { Pencil, Search, Trash2, Check, X, MessageSquarePlus } from 'lucide-react';
import type { Conversation } from '../pico/types';

interface HistoryViewProps {
  conversations: Conversation[];
  activeId: string;
  onSelect: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  onNew: () => void;
}

export function HistoryView({
  conversations,
  activeId,
  onSelect,
  onRename,
  onDelete,
  onNew,
}: HistoryViewProps) {
  const [query, setQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');

  const filtered = conversations.filter((conv) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      conv.title.toLowerCase().includes(q) ||
      conv.messages.some((m) => m.content.toLowerCase().includes(q))
    );
  });

  return (
    <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
      <div className="mx-auto w-full max-w-3xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-pico-ink">
              Conversation history
            </h1>
            <p className="mt-1 text-sm text-pico-muted">
              Saved privately on this device. Search, rename, or remove past conversations.
            </p>
          </div>
          <button
            type="button"
            onClick={onNew}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-pico-accent px-4 py-2 text-sm font-medium text-white hover:bg-pico-accent-hover transition-colors whitespace-nowrap"
          >
            <MessageSquarePlus className="h-4 w-4" />
            New conversation
          </button>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-pico-muted" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search conversations…"
            className="min-h-[48px] w-full rounded-xl border border-pico-border bg-pico-surface pl-11 pr-4 text-[15px] text-pico-ink placeholder:text-pico-muted focus:border-pico-accent"
          />
        </div>

        {filtered.length === 0 ? (
          <div className="rounded-2xl border border-pico-border bg-pico-surface px-6 py-10 text-center">
            <p className="text-[15px] text-pico-muted">
              {query ? 'No conversations match your search.' : 'No saved conversations yet.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-pico-border rounded-2xl border border-pico-border bg-pico-surface">
            {filtered.map((conv) => {
              const isEditing = editingId === conv.id;
              const isCurrent = conv.id === activeId;
              const dateLabel = new Date(conv.updatedAt).toLocaleDateString([], {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              });
              const msgCount = conv.messages.length;
              return (
                <div
                  key={conv.id}
                  className={`flex flex-wrap items-center justify-between gap-3 px-5 py-4 transition-colors ${
                    isCurrent ? 'bg-pico-accent-soft/50' : ''
                  }`}
                >
                  {isEditing ? (
                    <div className="flex flex-1 items-center gap-2">
                      <input
                        type="text"
                        value={draftTitle}
                        onChange={(e) => setDraftTitle(e.target.value)}
                        className="min-h-[42px] flex-1 rounded-lg border border-pico-accent bg-pico-surface px-3 text-[15px] text-pico-ink"
                        autoFocus
                      />
                      <button
                        type="button"
                        aria-label="Save title"
                        onClick={() => {
                          if (draftTitle.trim()) onRename(conv.id, draftTitle.trim());
                          setEditingId(null);
                        }}
                        className="flex h-10 w-10 items-center justify-center rounded-lg bg-pico-accent text-white"
                      >
                        <Check className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        aria-label="Cancel rename"
                        onClick={() => setEditingId(null)}
                        className="flex h-10 w-10 items-center justify-center rounded-lg border border-pico-border text-pico-ink"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => onSelect(conv.id)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <p className="truncate text-[16px] font-medium text-pico-ink">
                          {conv.title}
                        </p>
                        <p className="mt-1 flex items-center gap-2 text-xs text-pico-muted tabular-nums">
                          <span>{dateLabel}</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {msgCount} {msgCount === 1 ? 'message' : 'messages'}
                          </span>
                          {isCurrent && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-pico-accent">Open</span>
                            </>
                          )}
                        </p>
                      </button>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          aria-label={`Rename ${conv.title}`}
                          onClick={() => {
                            setEditingId(conv.id);
                            setDraftTitle(conv.title);
                          }}
                          className="flex h-11 w-11 items-center justify-center rounded-xl text-pico-muted hover:bg-pico-subtle hover:text-pico-ink transition-colors"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${conv.title}`}
                          onClick={() => onDelete(conv.id)}
                          className="flex h-11 w-11 items-center justify-center rounded-xl text-pico-muted hover:bg-red-50 hover:text-pico-danger transition-colors"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
