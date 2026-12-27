'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { usePlayer } from '@/providers/audio';
import { activePlace, MORE, PADS, PHONE_BAR, type Pad } from './menu';
import { NotificationBell } from './NotificationBell';

function PadIcon({ pad, className }: { pad: Pad; className: string }) {
  if (pad.id === 'home') {
    return (
      <Image src="/logo.png" alt="" width={56} height={56} className={`${className} object-contain`} />
    );
  }
  return (
    <svg
      aria-hidden="true"
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={pad.icon} />
    </svg>
  );
}

export function BottomNav() {
  const pathname = usePathname();
  const player = usePlayer();
  const isPlaying = player.isPlaying || player.isLoading;
  const [open, setOpen] = useState(false);
  const active = activePlace(pathname);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const more = (
    <ul className="grid grid-cols-2 gap-x-4">
      {MORE.map((item) => (
        <li key={item.href}>
          <Link
            href={item.href}
            onClick={() => setOpen(false)}
            aria-current={pathname.startsWith(item.href) ? 'page' : undefined}
            className="flex min-h-[46px] items-center text-base text-gray-300 transition-colors hover:text-[#f5a623] aria-[current=page]:text-[#f5a623]"
          >
            {item.label}
          </Link>
        </li>
      ))}
    </ul>
  );

  return (
    <>
      {/* Desktop: the nine places in one bar, the rest under More */}
      <nav
        aria-label="Main navigation"
        className="hidden md:block fixed top-0 left-0 right-0 z-40 bg-[#0d1b2a] border-b border-white/[0.08]"
      >
        <div className="flex items-center h-10 px-4 max-w-6xl mx-auto">
          <div className="flex h-full flex-1 items-center gap-1">
            {[...PADS].sort((a, b) => Number(b.id === 'home') - Number(a.id === 'home')).map((pad) => (
              <Link
                key={pad.id}
                href={pad.href}
                aria-current={active === pad.id ? 'page' : undefined}
                className="flex h-full items-center gap-1.5 border-b-2 border-transparent px-2 text-sm font-medium text-gray-400 transition-colors hover:text-white aria-[current=page]:border-[#f5a623] aria-[current=page]:text-[#f5a623] lg:px-2.5"
              >
                <PadIcon pad={pad} className="hidden h-4 w-4 lg:block" />
                {pad.label}
              </Link>
            ))}
            <div className="relative">
              <button
                type="button"
                onClick={() => setOpen(!open)}
                aria-expanded={open}
                className={`px-2 py-1.5 text-sm font-medium transition-colors hover:text-white lg:px-2.5 ${
                  active === 'more' || open ? 'text-[#f5a623]' : 'text-gray-400'
                }`}
              >
                More
              </button>
              {open && (
                <>
                  <div aria-hidden="true" className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
                  <div className="absolute right-0 top-full z-40 mt-1 w-72 rounded-2xl bg-[#0d1b2a] px-5 py-3 shadow-2xl ring-1 ring-white/10">
                    {more}
                  </div>
                </>
              )}
            </div>
          </div>
          {/* Now playing indicator */}
          {isPlaying && player.metadata && (
            <div className="flex items-center gap-2 mr-2 px-2 py-1 rounded-md bg-white/5">
              <div className="flex items-end gap-px h-3">
                {[1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className="w-[2px] bg-[#f5a623] rounded-full animate-bounce"
                    style={{
                      height: `${4 + i * 2}px`,
                      animationDelay: `${i * 0.15}s`,
                      animationDuration: '0.6s',
                    }}
                  />
                ))}
              </div>
              <span className="hidden max-w-[120px] truncate text-[13px] text-gray-400 xl:block">
                {player.metadata.trackName}
              </span>
            </div>
          )}
          <NotificationBell />
        </div>
      </nav>

      {/* Phone: four places and the nine-dot button. The bar stays 56px high: the player sits on it. */}
      <nav
        aria-label="Main navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#0d1b2a] border-t border-white/[0.08]"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        {open && (
          <>
            <div
              aria-hidden="true"
              className="fixed inset-0 z-40 bg-black/70"
              onClick={() => setOpen(false)}
            />
            <div className="absolute bottom-full left-0 right-0 z-50 max-h-[calc(100dvh-90px)] overflow-y-auto rounded-t-[28px] bg-[#0a1628] px-4 pb-4 pt-5 shadow-2xl motion-safe:animate-slide-up">
              <ul className="grid grid-cols-3 gap-2.5">
                {PADS.map((pad) => (
                  <li key={pad.id}>
                    <Link
                      href={pad.href}
                      onClick={() => setOpen(false)}
                      aria-current={active === pad.id ? 'page' : undefined}
                      className="flex aspect-square flex-col items-start justify-between rounded-3xl bg-[#13243a] p-2.5 text-sm min-[380px]:p-3.5 min-[380px]:text-base font-semibold text-white transition-colors active:bg-[#f5a623] active:text-[#0a1628] aria-[current=page]:bg-[#f5a623] aria-[current=page]:text-[#0a1628]"
                    >
                      <PadIcon pad={pad} className="h-8 w-8 min-[380px]:h-9 min-[380px]:w-9" />
                      {pad.label}
                    </Link>
                  </li>
                ))}
              </ul>
              <h2 className="mb-1 mt-5 text-xl font-semibold tracking-tight text-white">More</h2>
              {more}
            </div>
          </>
        )}

        <div className="relative z-50 flex h-14 items-center justify-around bg-[#0d1b2a] px-2">
          {PHONE_BAR.map((id) => {
            const pad = PADS.find((p) => p.id === id);
            if (!pad) {
              return (
                <button
                  key="all"
                  type="button"
                  onClick={() => setOpen(!open)}
                  aria-label={open ? 'Close the menu' : 'Open the menu'}
                  aria-expanded={open}
                  className="mx-1 grid h-11 w-14 flex-shrink-0 place-items-center rounded-2xl bg-[#f5a623] text-[#0a1628]"
                >
                  <svg aria-hidden="true" className="h-6 w-6" viewBox="0 0 24 24" fill="currentColor">
                    {open ? (
                      <path d="M6 4.6L12 10.6 18 4.6 19.4 6 13.4 12 19.4 18 18 19.4 12 13.4 6 19.4 4.6 18 10.6 12 4.6 6z" />
                    ) : (
                      [5, 12, 19].map((y) =>
                        [5, 12, 19].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="2.2" />),
                      )
                    )}
                  </svg>
                </button>
              );
            }
            return (
              <Link
                key={pad.id}
                href={pad.href}
                aria-current={active === pad.id ? 'page' : undefined}
                className="flex flex-1 flex-col items-center justify-center gap-0.5 py-1 text-gray-400 transition-colors aria-[current=page]:text-[#f5a623]"
              >
                <PadIcon pad={pad} className="h-6 w-6" />
                <span className="text-[13px] font-medium leading-none">{pad.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </>
  );
}
