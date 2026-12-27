'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useState } from 'react';
import { MORE, PADS } from '@/components/navigation/menu';
import { NotificationBell } from '@/components/navigation/NotificationBell';
import { timeAgoCompact } from '@/lib/format/timeAgo';
import { getApp } from '@/lib/os/app-manifest';
import type { AppManifest, ShellId } from '@/lib/os/types';
import { AppDrawer } from './AppDrawer';
import { PadWall } from './PadWall';
import { ShellPicker } from './ShellPicker';
import { usePadData } from './usePadData';
import AgentStatusWidget from './widgets/AgentStatusWidget';
import NowPlayingWidget from './widgets/NowPlayingWidget';

interface PhoneShellProps {
  pinnedApps: string[];
  onPin: (appId: string) => void;
  onUnpin: (appId: string) => void;
  onSetShell?: (shell: ShellId) => void;
  currentShell?: ShellId;
  userName?: string;
}

const PILL =
  'inline-flex min-h-[44px] items-center rounded-2xl bg-white/[0.07] px-4 text-base text-white transition-colors hover:bg-[#f5a623] hover:text-[#0a1628]';
const TEXT_BUTTON =
  'inline-flex min-h-[44px] items-center text-base font-medium text-[#f5a623] hover:text-[#ffd700]';
const HEADING = 'text-[22px] font-bold tracking-tight text-white';

/** The Start page: nine live pads, then what is new and the rest of the app. Fits any screen. */
export function PhoneShell({
  pinnedApps,
  onPin,
  onUnpin,
  onSetShell,
  currentShell = 'phone',
  userName,
}: PhoneShellProps) {
  const router = useRouter();
  const data = usePadData();
  const [showDrawer, setShowDrawer] = useState(false);
  const [showShellPicker, setShowShellPicker] = useState(false);

  // An app that already has a pad above is not listed a second time.
  const apps = pinnedApps
    .map((id) => getApp(id))
    .filter((app): app is AppManifest => !!app && !PADS.some((pad) => pad.href === app.route));
  const more = MORE.filter((item) => !apps.some((app) => app.route === item.href));

  const handleOpen = useCallback(
    (app: AppManifest) => {
      if (app.externalUrl) {
        window.open(app.externalUrl, '_blank', 'noopener');
      } else if (app.route) {
        router.push(app.route);
      }
    },
    [router],
  );

  return (
    <div className="min-h-[100dvh] bg-[#0a1628] text-white">
      <div className="mx-auto max-w-[1720px] px-2 pb-10 min-[380px]:px-3 sm:px-6 lg:grid lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:gap-x-10 lg:pb-0">
        <header className="flex h-14 items-center justify-between lg:col-span-2">
          <h1 className="text-xl font-bold tracking-tight text-[#f5a623]">ZAO OS</h1>
          <div className="flex min-w-0 items-center gap-3">
            {userName && <span className="truncate text-base text-gray-300">{userName}</span>}
            <NotificationBell />
          </div>
        </header>

        {/* The pads fill the first screen, with the next heading just showing on a phone. */}
        <div className="h-[clamp(400px,calc(100dvh-124px),900px)] lg:sticky lg:top-3 lg:h-[clamp(480px,calc(100dvh-72px),1000px)] lg:self-start">
          <PadWall data={data} />
        </div>

        <div className="mt-6 flex flex-col gap-8 lg:mt-0 lg:pb-10">
          <NowPlayingWidget size="medium" onExpand={() => router.push('/music')} />

          {data.posts.length > 1 && (
            <section>
              <h2 className={HEADING}>New in Chat</h2>
              <ul className="mt-3 flex flex-col gap-5">
                {data.posts.slice(1).map((post) => (
                  <li key={post.hash}>
                    <Link href="/chat" className="group flex gap-3">
                      {post.author.pfp_url ? (
                        <Image
                          src={post.author.pfp_url}
                          alt=""
                          width={44}
                          height={44}
                          unoptimized
                          className="h-11 w-11 flex-none rounded-full object-cover"
                        />
                      ) : (
                        <span className="h-11 w-11 flex-none rounded-full bg-white/10" />
                      )}
                      <span className="min-w-0">
                        <span className="block truncate text-base font-semibold">
                          {post.author.display_name || post.author.username}
                          <span className="ml-2 text-sm font-normal text-gray-400">
                            {timeAgoCompact(post.timestamp)}
                          </span>
                        </span>
                        <span className="line-clamp-3 break-words text-base leading-relaxed text-gray-300 group-hover:text-white">
                          {post.text}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section>
            <div className="flex items-center justify-between">
              <h2 className={HEADING}>Your apps</h2>
              <button type="button" onClick={() => setShowDrawer(true)} className={TEXT_BUTTON}>
                All apps
              </button>
            </div>
            <ul className="mt-2 flex flex-wrap gap-2">
              {apps.map((app) => (
                <li key={app.id}>
                  <button type="button" onClick={() => handleOpen(app)} className={PILL}>
                    {app.name}
                  </button>
                </li>
              ))}
            </ul>
          </section>

          <section>
            <h2 className={HEADING}>More</h2>
            <ul className="mt-2 grid grid-cols-2 gap-x-4 sm:grid-cols-4 lg:grid-cols-3">
              {more.map((item) => (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className="flex min-h-[44px] items-center text-base text-gray-300 hover:text-[#f5a623]"
                  >
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
          </section>

          <AgentStatusWidget size="small" onExpand={() => router.push('/os/agents')} />

          {onSetShell && (
            <button
              type="button"
              onClick={() => setShowShellPicker(true)}
              className={`${TEXT_BUTTON} self-start`}
            >
              Change the layout
            </button>
          )}
        </div>
      </div>

      {showDrawer && (
        <AppDrawer
          pinnedApps={pinnedApps}
          onOpen={(app) => {
            handleOpen(app);
            setShowDrawer(false);
          }}
          onPin={onPin}
          onUnpin={onUnpin}
          onClose={() => setShowDrawer(false)}
        />
      )}

      {showShellPicker && onSetShell && (
        <ShellPicker
          currentShell={currentShell}
          onSelect={onSetShell}
          onClose={() => setShowShellPicker(false)}
        />
      )}
    </div>
  );
}
