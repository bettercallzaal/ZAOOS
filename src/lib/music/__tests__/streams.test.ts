import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrackMetadata } from '@/types/music';
import { reportStream, StreamMeter } from '../streams';

const track = (id: string): TrackMetadata => ({
  id,
  type: 'audius',
  trackName: 'Song',
  artistName: 'Artist',
  artworkUrl: '',
  url: 'https://songchainn.com/x',
  feedId: id,
});

/** Plays a track for some seconds, four updates a second, as a browser does. */
function player(report: (song: string) => void) {
  const meter = new StreamMeter(report);
  let now = 1_000;
  let position = 0;
  return {
    meter,
    start: (t: TrackMetadata) => {
      position = 0;
      meter.start(t);
    },
    listen: (t: TrackMetadata, seconds: number) => {
      for (let i = 0; i < seconds * 4; i++) {
        now += 250;
        position += 250;
        meter.at(t, position, now);
      }
    },
    jump: (t: TrackMetadata, to: number) => {
      now += 250;
      position = to;
      meter.at(t, position, now);
    },
    pause: (ms: number) => {
      now += ms;
    },
  };
}

describe('StreamMeter', () => {
  const song = track('songchainn-abc');

  it('counts once after 30 seconds, however long it plays', () => {
    const report = vi.fn();
    const p = player(report);
    p.start(song);
    p.listen(song, 28);
    expect(report).not.toHaveBeenCalled();
    p.listen(song, 200);
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith('abc');
  });

  it('does not count skipping ahead or waiting on pause', () => {
    const report = vi.fn();
    const p = player(report);
    p.start(song);
    p.listen(song, 10);
    p.jump(song, 120_000);
    p.pause(600_000);
    p.listen(song, 10);
    expect(report).not.toHaveBeenCalled();
    p.listen(song, 12);
    expect(report).toHaveBeenCalledTimes(1);
  });

  it('counts again when the song is started again, even the same track object', () => {
    const report = vi.fn();
    const p = player(report);
    p.start(song);
    p.listen(song, 40);
    p.start(song);
    p.listen(song, 40);
    expect(report).toHaveBeenCalledTimes(2);
  });

  it('starts from zero for the next song', () => {
    const report = vi.fn();
    const p = player(report);
    p.start(song);
    p.listen(song, 20);
    const next = track('songchainn-next');
    p.start(next);
    p.listen(next, 20);
    expect(report).not.toHaveBeenCalled();
  });

  it('leaves songs from other places alone', () => {
    const report = vi.fn();
    const p = player(report);
    const other = track('D7KyD');
    p.start(other);
    p.listen(other, 60);
    expect(report).not.toHaveBeenCalled();
  });

  it('counts when a background tab only updates once in a while', () => {
    const report = vi.fn();
    const meter = new StreamMeter(report);
    meter.start(song);
    for (let s = 0; s <= 40; s += 5) meter.at(song, s * 1_000, 1_000 + s * 1_000);
    expect(report).toHaveBeenCalledTimes(1);
  });
});

describe('reportStream', () => {
  const fetchMock = vi.fn();
  beforeEach(() => vi.stubGlobal('fetch', fetchMock));
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });

  it('sends the song to SONGCHAINN', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200 });
    expect(await reportStream('abc')).toBe(true);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://www.songchainn.com/feed/play');
    expect(JSON.parse(init.body)).toMatchObject({ song: 'abc', player: 'zaoos' });
  });

  it('tries again after a failure, with the same time, but not when refused', async () => {
    fetchMock
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce({ ok: true, status: 200 });
    expect(await reportStream('abc', 0)).toBe(true);
    const times = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body).at);
    expect(new Set(times).size).toBe(1);

    fetchMock.mockReset().mockResolvedValue({ ok: false, status: 400 });
    expect(await reportStream('abc', 0)).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
