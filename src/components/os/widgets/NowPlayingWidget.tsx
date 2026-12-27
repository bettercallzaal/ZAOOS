'use client';

import Image from 'next/image';
import type { WidgetProps } from '@/lib/os/types';
import { usePlayerContext } from '@/providers/audio/PlayerProvider';

/** The song in the player. With no song there is nothing to show: the Music pad is above. */
export default function NowPlayingWidget({ onExpand }: WidgetProps) {
  const { status, metadata } = usePlayerContext().state;
  if (!metadata?.trackName) return null;
  return (
    <button
      type="button"
      onClick={onExpand}
      aria-label={`Open the player: ${metadata.trackName}`}
      className="flex w-full items-center gap-4 rounded-3xl bg-[#13243a] p-3 text-left transition-colors hover:bg-[#1a2f4a]"
    >
      {metadata.artworkUrl && (
        <Image
          src={metadata.artworkUrl}
          alt=""
          width={72}
          height={72}
          unoptimized
          className="h-[72px] w-[72px] flex-none rounded-2xl object-contain"
        />
      )}
      <span className="min-w-0 flex-1">
        <span className="block text-sm text-[#f5a623]">
          {status === 'playing' ? 'Playing now' : 'Paused'}
        </span>
        <span className="block truncate text-lg font-semibold text-white">
          {metadata.trackName}
        </span>
        {metadata.artistName && (
          <span className="block truncate text-base text-gray-300">{metadata.artistName}</span>
        )}
      </span>
    </button>
  );
}
