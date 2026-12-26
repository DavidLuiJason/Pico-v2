import { useEffect, useRef } from 'react';
import {
  FolderOpen,
  HelpCircle,
  History,
  MessageSquarePlus,
  Settings,
  X,
} from 'lucide-react';
import type { ActiveView } from '../pico/types';
import {
  DEFAULT_DEV_TAP_CONFIG,
  registerTap,
  resetTapSequence,
} from '../pico/tapSequence';
import { PicoMark } from './PicoMark';

interface NavigationDrawerProps {
  open: boolean;
  activeView: ActiveView;
  onClose: () => void;
  onNewConversation: () => void;
  onSelectView: (view: ActiveView) => void;
  onOpenDeveloperSettings: () => void;
}

export function NavigationDrawer({
  open,
  activeView,
  onClose,
  onNewConversation,
  onSelectView,
  onOpenDeveloperSettings,
}: NavigationDrawerProps) {
  const tapTimestampsRef = useRef<number[]>([]);

  useEffect(() => {
    if (!open) {
      tapTimestampsRef.current = resetTapSequence();
    }
  }, [open]);

  if (!open) return null;

  // Ordinary navigation menu stays strictly focused on the 5 everyday items.
  // Developer Settings is intentionally NOT listed here.
  const items: Array<{ id: ActiveView | 'new'; label: string; icon: typeof History }> = [
    { id: 'new', label: 'New conversation', icon: MessageSquarePlus },
    { id: 'history', label: 'Conversation history', icon: History },
    { id: 'files', label: 'My files and media', icon: FolderOpen },
    { id: 'settings', label: 'Settings', icon: Settings },
    { id: 'help', label: 'Help', icon: HelpCircle },
  ];

  function clearTaps() {
    tapTimestampsRef.current = resetTapSequence();
  }

  function handleLogoTap() {
    const result = registerTap(tapTimestampsRef.current, Date.now(), DEFAULT_DEV_TAP_CONFIG);
    tapTimestampsRef.current = result.timestamps;

    if (result.triggered) {
      clearTaps();
      onOpenDeveloperSettings();
      onClose();
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex" role="dialog" aria-modal="true" aria-label="Main navigation">
      <button
        type="button"
        aria-label="Close menu"
        className="fixed inset-0 bg-slate-900/30 backdrop-blur-[1px] transition-opacity"
        onClick={() => {
          clearTaps();
          onClose();
        }}
      />
      <nav className="relative z-10 flex h-full w-80 max-w-[85vw] flex-col bg-pico-surface px-5 py-5 border-r border-pico-border">
        <div className="flex items-center justify-between pb-6">
          <button
            type="button"
            onClick={handleLogoTap}
            aria-label="PICO"
            className="flex min-h-[44px] items-center gap-3 rounded-xl px-1.5 -ml-1.5 text-left transition-colors hover:bg-pico-subtle focus:outline-none focus-visible:ring-2 focus-visible:ring-pico-accent select-none"
          >
            <PicoMark size={30} />
            <span className="font-display text-lg font-semibold tracking-tight text-pico-ink">
              PICO
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              clearTaps();
              onClose();
            }}
            aria-label="Close menu"
            className="flex h-11 w-11 items-center justify-center rounded-xl text-pico-muted hover:bg-pico-subtle hover:text-pico-ink transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <ul className="space-y-1">
          {items.map((item) => {
            const Icon = item.icon;
            const isActive = item.id !== 'new' && activeView === item.id;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => {
                    clearTaps();
                    if (item.id === 'new') {
                      onNewConversation();
                    } else {
                      onSelectView(item.id);
                    }
                    onClose();
                  }}
                  className={`flex min-h-[48px] w-full items-center gap-3.5 rounded-xl px-3.5 text-left text-[15px] font-medium transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-pico-accent-soft text-pico-accent'
                      : 'text-pico-ink hover:bg-pico-subtle'
                  }`}
                >
                  <Icon className="h-5 w-5 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              </li>
            );
          })}
        </ul>

        <div className="mt-auto border-t border-pico-border pt-5 text-xs leading-relaxed text-pico-muted">
          <p className="font-medium text-pico-ink">Dedicated to Liberty</p>
          <p className="mt-1">Created by David Luidel Jason</p>
          <p>AI development assistance: Gemini</p>
        </div>
      </nav>
    </div>
  );
}
