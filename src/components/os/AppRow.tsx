'use client';

import type { AppManifest } from '@/lib/os/types';

interface AppRowProps {
  app: AppManifest;
  isPinned: boolean;
  onOpen: (app: AppManifest) => void;
  onPin: (appId: string) => void;
  onUnpin: (appId: string) => void;
}

/** One app in the list: press the name to open it, press the button to keep it on the Start page. */
export function AppRow({ app, isPinned, onOpen, onPin, onUnpin }: AppRowProps) {
  const opens = !!(app.externalUrl || app.route);
  const words = (
    <>
      <span className="block text-base font-semibold text-white">{app.name}</span>
      <span className="block text-sm text-gray-400">{app.description}</span>
    </>
  );
  return (
    <li className="flex items-center gap-3 border-b border-white/[0.08] py-2.5">
      {opens ? (
        <button
          type="button"
          onClick={() => onOpen(app)}
          aria-label={`Open ${app.name}`}
          className="min-h-[44px] min-w-0 flex-1 text-left"
        >
          {words}
        </button>
      ) : (
        <div className="min-w-0 flex-1">{words}</div>
      )}
      {opens && (
        <button
          type="button"
          aria-pressed={isPinned}
          aria-label={isPinned ? `Take ${app.name} off your apps` : `Add ${app.name} to your apps`}
          onClick={() => (isPinned ? onUnpin(app.id) : onPin(app.id))}
          className={`min-h-[44px] w-[88px] flex-none rounded-2xl text-sm font-semibold transition-colors ${
            isPinned ? 'bg-[#f5a623] text-[#0a1628]' : 'bg-white/10 text-white hover:bg-white/20'
          }`}
        >
          {isPinned ? 'Added' : 'Add'}
        </button>
      )}
    </li>
  );
}
