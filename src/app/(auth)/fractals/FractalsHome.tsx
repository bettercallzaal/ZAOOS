'use client';

import { useEffect, useState } from 'react';
import { useVisibleInterval } from '@/hooks/useVisibleInterval';
import { nextFractal, timeLeft } from '@/lib/os/next-fractal';
import type { ViewId } from './views';

interface Session {
  id: string;
  name: string;
  session_date: string;
  fractal_scores: { id: string; member_name: string; rank: number; score: number }[] | null;
}

/** The first screen: when the next Fractal is, and how the last one went. */
export function FractalsHome({ onOpen }: { onOpen: (view: ViewId) => void }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:gap-4">
      <NextUp onOpen={onOpen} />
      <LastTime onOpen={onOpen} />
    </div>
  );
}

function NextUp({ onOpen }: { onOpen: (view: ViewId) => void }) {
  const [now, setNow] = useState(() => new Date());
  useVisibleInterval(() => setNow(new Date()), 20_000);
  const { start, live, number } = nextFractal(now);
  const yours = start.toLocaleString(undefined, {
    weekday: 'long',
    hour: 'numeric',
    minute: '2-digit',
  });

  return (
    <section className="relative isolate flex min-h-[250px] flex-col justify-between overflow-hidden rounded-[28px] bg-[#1d4fd0] p-5 sm:p-7 lg:min-h-[320px]">
      <Rooms />
      <div>
        <p className="text-base text-white/90">
          {live ? 'Happening now' : `Fractal ${number} starts in`}
        </p>
        <p className="mt-1 text-[34px] font-bold leading-none tracking-tight tabular-nums sm:text-5xl lg:text-6xl">
          {live ? `Fractal ${number}` : timeLeft(now, start)}
        </p>
        <p className="mt-3 text-base text-white/90">
          {live ? 'In the ZAO Discord, about 90 minutes' : `${yours}, your time`}
        </p>
      </div>
      <button
        type="button"
        onClick={() => onOpen(live ? 'live' : 'about')}
        className="mt-6 min-h-[48px] self-start rounded-2xl bg-[#f5a623] px-6 text-base font-bold text-[#0a1628] transition-colors hover:bg-[#ffd700]"
      >
        {live ? 'See the rooms' : 'How it works'}
      </button>
    </section>
  );
}

/** Six people round a table, and a turn to speak going round. Drawn, so no one is invented. */
function Rooms() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 200 200"
      className="absolute bottom-2 right-2 -z-10 h-24 w-24 text-white min-[380px]:h-32 min-[380px]:w-32 sm:h-52 sm:w-52"
    >
      <circle cx="100" cy="100" r="44" fill="currentColor" opacity="0.1" />
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <circle
          key={i}
          cx={100 + 74 * Math.cos((i * Math.PI) / 3)}
          cy={100 + 74 * Math.sin((i * Math.PI) / 3)}
          r="17"
          fill="currentColor"
          className="opacity-25 motion-safe:animate-[seat-turn_6s_ease-in-out_infinite]"
          style={{ animationDelay: `${i}s` }}
        />
      ))}
    </svg>
  );
}

function LastTime({ onOpen }: { onOpen: (view: ViewId) => void }) {
  const [last, setLast] = useState<Session | null | undefined>();

  useEffect(() => {
    fetch('/api/fractals/sessions?limit=1')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setLast(d?.sessions?.[0] ?? null))
      .catch(() => setLast(null));
  }, []);

  if (last === undefined) {
    return <div className="min-h-[250px] rounded-[28px] bg-[#13243a] motion-safe:animate-pulse" />;
  }
  const scores = [...(last?.fractal_scores ?? [])].sort((a, b) => a.rank - b.rank).slice(0, 6);
  if (!last || !scores.length) return null;
  const top = Math.max(...scores.map((s) => s.score), 1);

  return (
    <section className="rounded-[28px] bg-[#13243a] p-5 sm:p-7">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-[22px] font-bold tracking-tight">{last.name}</h3>
          <p className="text-base text-gray-400">
            {new Date(`${last.session_date.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, {
              day: 'numeric',
              month: 'long',
              year: 'numeric',
            })}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onOpen('sessions')}
          className="min-h-[44px] flex-none text-base font-medium text-[#f5a623] hover:text-[#ffd700]"
        >
          All
        </button>
      </div>
      <ol className="mt-3 flex flex-col gap-2.5">
        {scores.map((s, i) => (
          <li key={s.id}>
            <div className="flex items-baseline justify-between gap-3 text-base">
              <span className="truncate font-medium">{s.member_name}</span>
              <span className="flex-none tabular-nums text-gray-300">{s.score} Respect</span>
            </div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-white/[0.08]">
              <div
                className="h-full origin-left rounded-full bg-[#f5a623] motion-safe:animate-[bar-grow_0.9s_cubic-bezier(0.2,0.8,0.2,1)_backwards]"
                style={{ width: `${(s.score / top) * 100}%`, animationDelay: `${i * 0.12}s` }}
              />
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
