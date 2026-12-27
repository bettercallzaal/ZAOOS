import type { RadioTrack } from '@/app/api/music/radio/route';

const SITE = 'https://songchainn.com';

interface Feed {
  songs?: {
    id: string;
    title: string;
    artist: string;
    artist_slug: string;
    audio_url: string | null;
    artwork: string | null;
    page_url: string;
  }[];
}

interface Artists {
  artists?: { slug: string; verified: boolean }[];
}

/**
 * Songs by artists SONGCHAINN has verified. The feed credits a collab to its lead artist.
 * Each track links to its page there, so the artist keeps the credit.
 */
export function verifiedTracks(feed: Feed, list: Artists): RadioTrack[] {
  const verified = new Set((list.artists ?? []).filter((a) => a.verified).map((a) => a.slug));
  const heard = new Set<string>();
  const tracks: RadioTrack[] = [];
  for (const song of feed.songs ?? []) {
    const audio = song.audio_url;
    if (!verified.has(song.artist_slug) || !audio?.startsWith('https://') || heard.has(audio)) {
      continue;
    }
    heard.add(audio);
    tracks.push({
      id: `songchainn-${song.id}`,
      title: song.title,
      artist: song.artist,
      artworkUrl: song.artwork ?? '',
      streamUrl: audio,
      url: song.page_url,
      duration: 0, // Not in the feed. The player reads the length from the file.
    });
  }
  return tracks;
}

export async function getVerifiedTracks(): Promise<RadioTrack[]> {
  const [feed, artists] = await Promise.all(
    ['/feed.json', '/feed/artists.json'].map(async (path) => {
      const res = await fetch(`${SITE}${path}`, { signal: AbortSignal.timeout(10000) });
      if (!res.ok) throw new Error(`SONGCHAINN ${path}: ${res.status}`);
      return res.json();
    }),
  );
  return verifiedTracks(feed as Feed, artists as Artists);
}
