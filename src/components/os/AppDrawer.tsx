'use client';

import { useEffect, useMemo, useState } from 'react';
import { APP_REGISTRY } from '@/lib/os/app-manifest';
import type { AppCategory, AppManifest } from '@/lib/os/types';
import { AppRow } from './AppRow';

interface AppDrawerProps {
  pinnedApps: string[];
  onOpen: (app: AppManifest) => void;
  onPin: (appId: string) => void;
  onUnpin: (appId: string) => void;
  onClose: () => void;
}

const CATEGORIES: { id: AppCategory | 'all'; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'social', label: 'Social' },
  { id: 'music', label: 'Music' },
  { id: 'governance', label: 'Governance' },
  { id: 'tools', label: 'Tools' },
  { id: 'earn', label: 'Earn' },
];

export function AppDrawer({ pinnedApps, onOpen, onPin, onUnpin, onClose }: AppDrawerProps) {
  const [filter, setFilter] = useState<AppCategory | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const filteredApps = useMemo(() => {
    let apps = APP_REGISTRY;
    if (filter !== 'all') {
      apps = apps.filter((app) => app.category === filter);
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      apps = apps.filter(
        (app) => app.name.toLowerCase().includes(q) || app.description.toLowerCase().includes(q),
      );
    }
    return apps;
  }, [filter, searchQuery]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="All apps"
      className="fixed inset-0 z-50 overflow-y-auto bg-[#0a1628]"
    >
      <div className="mx-auto max-w-5xl px-4 pb-10 sm:px-6">
        <div className="sticky top-0 z-10 bg-[#0a1628] pb-3 pt-3">
          <div className="flex h-11 items-center justify-between">
            <h2 className="text-[22px] font-bold tracking-tight text-white">All apps</h2>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] text-base font-medium text-[#f5a623] hover:text-[#ffd700]"
            >
              Close
            </button>
          </div>
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label="Find an app"
            placeholder="Find an app"
            className="mt-2 h-12 w-full rounded-2xl bg-white/[0.08] px-4 text-base text-white placeholder-gray-400 outline-none focus-visible:ring-2 focus-visible:ring-[#f5a623]"
          />
          <div className="no-scrollbar mt-3 flex gap-2 overflow-x-auto">
            {CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                aria-pressed={filter === cat.id}
                onClick={() => setFilter(cat.id)}
                className={`min-h-[40px] flex-none rounded-2xl px-4 text-sm font-semibold transition-colors ${
                  filter === cat.id
                    ? 'bg-[#f5a623] text-[#0a1628]'
                    : 'bg-white/[0.08] text-gray-200 hover:bg-white/15'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>
        </div>

        <ul className="gap-x-10 md:grid md:grid-cols-2">
          {filteredApps.map((app) => (
            <AppRow
              key={app.id}
              app={app}
              isPinned={pinnedApps.includes(app.id)}
              onOpen={onOpen}
              onPin={onPin}
              onUnpin={onUnpin}
            />
          ))}
        </ul>
        {filteredApps.length === 0 && (
          <p className="pt-12 text-center text-base text-gray-400">
            No app with that name. Try another word.
          </p>
        )}
      </div>
    </div>
  );
}
