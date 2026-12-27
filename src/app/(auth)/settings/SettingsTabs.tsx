'use client';

import { type KeyboardEvent, type ReactNode, useCallback, useState } from 'react';

const TABS = [
  ['you', 'You'],
  ['accounts', 'Accounts'],
  ['music', 'Music'],
  ['alerts', 'Alerts'],
] as const;

export type SettingsTab = (typeof TABS)[number][0];

/**
 * The tab to open first. An address like /settings#music opens that tab. Coming back from
 * connecting an account (?connected=... or ?error=...) opens Accounts, or Music for Last.fm.
 */
export function firstTab(search: string, hash: string): SettingsTab {
  const named = TABS.find(([id]) => `#${id}` === hash)?.[0];
  if (named) return named;
  const back = new URLSearchParams(search);
  if (back.has('lastfm')) return 'music';
  const from = back.get('connected') ?? back.get('error');
  if (from === null) return 'you';
  return /^(lastfm|listenbrainz)/.test(from) ? 'music' : 'accounts';
}

export function useSettingsTab(): [SettingsTab, (tab: SettingsTab) => void] {
  // SettingsClient is loaded with ssr: false, so the address can be read straight away.
  const [tab, setTab] = useState<SettingsTab>(() =>
    typeof window === 'undefined' ? 'you' : firstTab(window.location.search, window.location.hash),
  );
  const pick = useCallback((next: SettingsTab) => {
    setTab(next);
    const { pathname, search } = window.location;
    window.history.replaceState(window.history.state, '', `${pathname}${search}#${next}`);
  }, []);
  return [tab, pick];
}

export function SettingsTabs({
  tab,
  onPick,
}: {
  tab: SettingsTab;
  onPick: (tab: SettingsTab) => void;
}) {
  function onKey(e: KeyboardEvent) {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const at = TABS.findIndex(([id]) => id === tab);
    const next = TABS[(at + step + TABS.length) % TABS.length][0];
    onPick(next);
    document.getElementById(`settings-tab-${next}`)?.focus();
  }

  return (
    <div
      role="tablist"
      aria-label="Your settings"
      className="flex gap-1.5 rounded-2xl bg-[#0d1b2a] p-1.5"
    >
      {TABS.map(([id, name]) => (
        <button
          key={id}
          id={`settings-tab-${id}`}
          type="button"
          role="tab"
          aria-selected={tab === id}
          aria-controls={`settings-pane-${id}`}
          tabIndex={tab === id ? 0 : -1}
          onClick={() => onPick(id)}
          onKeyDown={onKey}
          className={`min-h-[48px] flex-1 rounded-xl px-2 text-base font-semibold transition-colors ${
            tab === id ? 'bg-[#f5a623] text-[#0a1628]' : 'text-gray-400 hover:text-white'
          }`}
        >
          {name}
        </button>
      ))}
    </div>
  );
}

// Every pane stays mounted, so half-typed text and running checks survive a change of tab.
export function SettingsPane({
  id,
  tab,
  children,
}: {
  id: SettingsTab;
  tab: SettingsTab;
  children: ReactNode;
}) {
  return (
    <div
      id={`settings-pane-${id}`}
      role="tabpanel"
      aria-labelledby={`settings-tab-${id}`}
      hidden={tab !== id}
      className="space-y-8"
    >
      {children}
    </div>
  );
}
