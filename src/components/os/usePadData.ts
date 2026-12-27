'use client';

import { useCallback, useEffect, useState } from 'react';
import { useVisibleInterval } from '@/hooks/useVisibleInterval';
import { getSupabaseBrowser } from '@/lib/db/supabase';
import type { Cast } from '@/types';

export interface PadData {
  posts: Cast[];
  covers: string[];
  faces: string[];
  battle: { artist_a: string; artist_b: string; winner: string | null } | null;
  /** Rooms open right now. null until we know. */
  live: { count: number; title: string } | null;
}

const EMPTY: PadData = { posts: [], covers: [], faces: [], battle: null, live: null };

async function read<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url);
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null; // The pad keeps its resting face.
  }
}

/** Every open room, from the same three places the Spaces page lists. */
async function readLive(): Promise<PadData['live']> {
  const supabase = getSupabaseBrowser();
  const [stream, juke, video] = await Promise.all([
    supabase
      .from('rooms')
      .select('title')
      .in('room_type', ['stage', 'voice_channel'])
      .eq('state', 'live')
      .order('created_at', { ascending: false }),
    supabase.from('juke_spaces').select('title').eq('status', 'active'),
    read<{ rooms: { title: string | null }[] | null }>('/api/100ms/rooms'),
  ]);
  const rooms = [...(stream.data ?? []), ...(juke.data ?? []), ...(video?.rooms ?? [])] as {
    title: string | null;
  }[];
  return { count: rooms.length, title: rooms[0]?.title || 'A room is open' };
}

/** What is new in each place. Every part loads alone, so one failing never empties the rest. */
export function usePadData(): PadData {
  const [data, setData] = useState<PadData>(EMPTY);

  const loadLive = useCallback(() => {
    readLive()
      .then((live) => setData((d) => ({ ...d, live })))
      .catch(() => {});
  }, []);

  useEffect(() => {
    let gone = false;
    const put = (part: Partial<PadData>) => {
      if (!gone) setData((d) => ({ ...d, ...part }));
    };
    read<{ casts: Cast[] }>('/api/chat/messages?limit=20').then((r) =>
      put({ posts: (r?.casts ?? []).filter((c) => c.text.trim() && !c.parent_hash).slice(0, 4) }),
    );
    read<{ tracks: { song: { artworkUrl: string | null } }[] }>(
      '/api/music/trending-weighted',
    ).then((r) => put({ covers: pictures(r?.tracks.map((t) => t.song.artworkUrl)) }));
    read<{ members: { pfpUrl: string | null }[] }>(
      '/api/members/directory?limit=25&sort=active',
    ).then((r) => put({ faces: pictures(r?.members.map((m) => m.pfpUrl)) }));
    read<{ battles: PadData['battle'][] }>('/api/wavewarz/battles?limit=1').then((r) =>
      put({ battle: r?.battles[0] ?? null }),
    );
    loadLive();
    return () => {
      gone = true;
    };
  }, [loadLive]);

  useVisibleInterval(loadLive, 60_000);
  return data;
}

const pictures = (urls: (string | null)[] = []) =>
  [...new Set(urls.filter((u): u is string => !!u))].slice(0, 6);
