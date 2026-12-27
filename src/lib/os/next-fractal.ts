// The next ZAO Fractal: every Monday at 6pm Eastern (America/New_York, so daylight saving is
// handled). A session runs about 90 minutes, and until then it counts as on now.
// Same sums as thezao.com lib/nextFractal.ts and fractal.thezao.com site/src/lib/week.ts.

const ZONE = 'America/New_York';
const MINUTE = 60_000;
const SESSION_MS = 90 * MINUTE;
const WEEK_MS = 7 * 24 * 60 * MINUTE;
// Meeting 122 started Monday 2 Nov 2026, 6pm Eastern.
const ANCHOR_NUMBER = 122;
const ANCHOR_MS = Date.UTC(2026, 10, 2, 23, 0);

function zoneParts(at: Date): Record<string, number> {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: ZONE,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  }).formatToParts(at);
  return Object.fromEntries(parts.map((p) => [p.type, Number(p.value)]));
}

/** 6pm in New York on a New York date, as a real instant. */
function sixPm(year: number, month: number, day: number): number {
  const wanted = Date.UTC(year, month - 1, day, 18);
  const p = zoneParts(new Date(wanted));
  return wanted + (wanted - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute));
}

export interface NextFractal {
  start: Date;
  live: boolean;
  number: number;
}

export function nextFractal(now: Date = new Date()): NextFractal {
  const { year, month, day } = zoneParts(now);
  const toMonday = (8 - new Date(Date.UTC(year, month - 1, day)).getUTCDay()) % 7;
  let start = sixPm(year, month, day + toMonday);
  if (now.getTime() >= start + SESSION_MS) start = sixPm(year, month, day + toMonday + 7);
  return {
    start: new Date(start),
    live: now.getTime() >= start,
    // Rounding absorbs the daylight saving hour.
    number: ANCHOR_NUMBER + Math.round((start - ANCHOR_MS) / WEEK_MS),
  };
}

/** "1d 6h", "6h 12m" or "12m". */
export function timeLeft(from: Date, to: Date): string {
  const mins = Math.max(1, Math.ceil((to.getTime() - from.getTime()) / MINUTE));
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  if (d) return `${d}d ${h}h`;
  return h ? `${h}h ${mins % 60}m` : `${mins}m`;
}
