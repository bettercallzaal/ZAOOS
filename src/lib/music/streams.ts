import type { TrackMetadata } from '@/types/music';

const PLAY_URL = 'https://www.songchainn.com/feed/play';
const HEARD_MS = 30_000;
const ID = /^songchainn-(.+)$/;

/** Tells SONGCHAINN a song was played. Tried again when the connection or their server fails. */
export async function reportStream(song: string, wait = 5_000, tries = 5): Promise<boolean> {
  const at = Date.now();
  for (let i = 1; i <= tries; i++) {
    try {
      const res = await fetch(PLAY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ song, at, player: 'zaoos' }),
        keepalive: true, // Still goes out if the page is closed right after
      });
      if (res.status < 500) return res.ok;
    } catch {
      // No connection: try again
    }
    if (i < tries) await new Promise((done) => setTimeout(done, wait * i));
  }
  return false;
}

/**
 * Every play of a SONGCHAINN song counts as a stream for its artist, once, after 30 seconds heard.
 * Only time that really played counts, so skipping ahead in a song adds nothing.
 */
export class StreamMeter {
  private track: TrackMetadata | null = null;
  private position = 0;
  private clock = 0;
  private heard = 0;
  private done = false;

  constructor(private report: (song: string) => unknown = reportStream) {}

  /** A song was started, from the beginning or again. */
  start(track: TrackMetadata | null) {
    this.track = track;
    this.position = 0;
    this.clock = 0;
    this.heard = 0;
    this.done = false;
  }

  /** Where the song is now, in ms. Called as it plays. */
  at(track: TrackMetadata | null, position: number, now = performance.now()) {
    if (track !== this.track) this.start(track);
    const song = track && ID.exec(track.id)?.[1];
    if (!song || this.done) return;
    const moved = position - this.position;
    const passed = this.clock ? now - this.clock : 0;
    this.position = position;
    this.clock = now;
    // A jump moves further than the time that passed. A pause passes time without moving.
    if (moved <= 0 || moved > passed + 1_000) return;
    this.heard += moved;
    if (this.heard >= HEARD_MS) {
      this.done = true;
      this.report(song);
    }
  }
}
