'use client';

import { useEffect, useState } from 'react';
import { Face } from '@/components/members/Face';
import { useVisibleInterval } from '@/hooks/useVisibleInterval';
import { nextFractal, timeLeft } from '@/lib/os/next-fractal';
import type { People } from './people';
import { Podium } from './Podium';
import { usePeople } from './usePeople';
import type { ViewId } from './views';

interface Score {
  id: string;
  member_name: string;
  wallet_address: string | null;
  rank: number;
  score: number;
}

interface Session {
  id: string;
  name: string;
  session_date: string;
  fractal_scores: Score[] | null;
}

interface Person {
  name: string;
  label: string;
  picture: string | null;
}

type Open = (view: ViewId, name?: string) => void;

const PLACES = ['1st', '2nd', '3rd', '4th', '5th', '6th'];

const ranked = (s: Session) => [...(s.fractal_scores ?? [])].sort((a, b) => a.rank - b.rank);

/** Everyone in these sessions once, newest first, people with a picture ahead of the rest. */
function whoCame(sessions: Session[], people: People): Person[] {
  const seen = new Map<string, Person>();
  for (const s of sessions.flatMap(ranked)) {
    if (seen.has(s.member_name)) continue;
    const who = { name: s.member_name, wallet: s.wallet_address };
    seen.set(s.member_name, {
      name: s.member_name,
      label: people.label(who),
      picture: people.picture(who),
    });
  }
  const all = [...seen.values()];
  return [...all.filter((p) => p.picture), ...all.filter((p) => !p.picture)];
}

/** The first screen: when the next Fractal is, who plays, and how the last one went. */
export function FractalsHome({ onOpen }: { onOpen: Open }) {
  const people = usePeople();
  const [sessions, setSessions] = useState<Session[] | undefined>();

  useEffect(() => {
    fetch('/api/fractals/sessions?limit=8')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setSessions(d?.sessions ?? []))
      .catch(() => setSessions([]));
  }, []);

  const last = sessions?.find((s) => s.fractal_scores?.length);
  const came = whoCame(sessions ?? [], people);

  return (
    <div className="flex flex-col gap-3 lg:gap-4">
      <NextUp onOpen={onOpen} table={came.slice(0, 6)} />
      {sessions === undefined && (
        <div className="min-h-[250px] rounded-[28px] bg-[#13243a] motion-safe:animate-pulse" />
      )}
      {last && <LastTime session={last} people={people} onOpen={onOpen} />}
      {came.length > 6 && <Lately people={came.slice(0, 24)} onOpen={onOpen} />}
    </div>
  );
}

function NextUp({ onOpen, table }: { onOpen: Open; table: Person[] }) {
  const [now, setNow] = useState(() => new Date());
  useVisibleInterval(() => setNow(new Date()), 20_000);
  const { start, live, number } = nextFractal(now);
  const yours = start.toLocaleString(undefined, {
    weekday: 'long',
    hour: 'numeric',
    minute: '2-digit',
  });

  return (
    <section className="grid items-center gap-x-6 gap-y-5 overflow-hidden rounded-[28px] bg-[#1d4fd0] p-5 sm:grid-cols-2 sm:p-7 lg:px-12">
      <div>
        <p className="text-base text-white/90">
          {live ? 'Happening now' : `Fractal ${number} starts in`}
        </p>
        <p className="mt-1 text-5xl font-bold leading-none tracking-tight tabular-nums lg:text-7xl">
          {live ? `Fractal ${number}` : timeLeft(now, start)}
        </p>
        <p className="mt-3 text-base text-white/90">
          {live ? 'In the ZAO Discord, about 90 minutes' : `${yours}, your time`}
        </p>
        <button
          type="button"
          onClick={() => onOpen(live ? 'live' : 'about')}
          className="mt-5 min-h-[48px] rounded-2xl bg-[#f5a623] px-6 text-base font-bold text-[#0a1628] transition-colors hover:bg-[#ffd700]"
        >
          {live ? 'See the rooms' : 'How it works'}
        </button>
      </div>
      <Table seats={table} onOpen={onOpen} />
    </section>
  );
}

/** A Fractal room: six people round a table, each taking a turn to speak in the middle. */
function Table({ seats, onOpen }: { seats: Person[]; onOpen: Open }) {
  const [turn, setTurn] = useState(0);
  const [still, setStill] = useState(true);
  useEffect(() => {
    setStill(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }, []);
  useVisibleInterval(() => setTurn((t) => t + 1), still || seats.length < 2 ? null : 3200);

  const speaking = seats.length ? seats[turn % seats.length] : null;

  return (
    <div className="group/table relative mx-auto aspect-square w-full max-w-[290px] sm:max-w-[360px]">
      <div className="absolute inset-[13%] rounded-full border-2 border-white/20" />
      <div className="absolute inset-0 group-hover/table:[animation-play-state:paused] motion-safe:animate-[spin_70s_linear_infinite]">
        {PLACES.map((place, i) => {
          const seat = seats[i];
          const angle = (i * Math.PI) / 3 - Math.PI / 2;
          const shape = `absolute inset-0 overflow-hidden rounded-full bg-white/20 ring-[3px] transition-[opacity,transform] duration-500 ${
            seat && seat === speaking ? 'scale-90 opacity-30 ring-[#f5a623]' : 'ring-white/70'
          }`;
          return (
            <div
              key={place}
              className="absolute h-[25%] w-[25%] -translate-x-1/2 -translate-y-1/2"
              style={{ left: `${50 + 37 * Math.cos(angle)}%`, top: `${50 + 37 * Math.sin(angle)}%` }}
            >
              {/* Turns the other way, so every face stays upright. */}
              <div className="absolute inset-0 group-hover/table:[animation-play-state:paused] motion-safe:animate-[spin_70s_linear_infinite_reverse]">
                {seat ? (
                  <button
                    type="button"
                    aria-label={`See ${seat.label}'s Respect`}
                    onClick={() => onOpen('mine', seat.name)}
                    className={shape}
                  >
                    <Face src={seat.picture} />
                  </button>
                ) : (
                  <span className={shape} />
                )}
              </div>
            </div>
          );
        })}
      </div>
      <div className="pointer-events-none absolute left-1/2 top-1/2 h-[40%] w-[40%] -translate-x-1/2 -translate-y-1/2">
        <div
          key={speaking?.name ?? 'zao'}
          className="face-in absolute inset-0 overflow-hidden rounded-full bg-[#0a1628] ring-4 ring-[#f5a623]"
        >
          <Face src={speaking?.picture} />
        </div>
        {speaking && (
          <span className="absolute -bottom-2 left-1/2 max-w-[130%] -translate-x-1/2 truncate rounded-full bg-[#f5a623] px-3 py-1 text-sm font-bold text-[#0a1628]">
            {speaking.label}
          </span>
        )}
      </div>
    </div>
  );
}

function LastTime({
  session,
  people,
  onOpen,
}: {
  session: Session;
  people: People;
  onOpen: Open;
}) {
  const scores = ranked(session).slice(0, 6);
  const top = Math.max(...scores.map((s) => s.score), 1);
  const who = (s: Score) => ({ name: s.member_name, wallet: s.wallet_address });

  return (
    <section className="rounded-[28px] bg-[#13243a] p-5 sm:p-7">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[22px] font-bold leading-tight tracking-tight">{session.name}</h2>
          <p className="text-base text-gray-400">
            {new Date(`${session.session_date.slice(0, 10)}T12:00:00`).toLocaleDateString(
              undefined,
              { day: 'numeric', month: 'long', year: 'numeric' },
            )}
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
      <div className="mt-5 grid items-center gap-x-10 gap-y-7 lg:grid-cols-2">
        <Podium
          top={scores.slice(0, 3).map((s) => ({
            id: s.id,
            name: s.member_name,
            label: people.label(who(s)),
            picture: people.picture(who(s)),
            place: PLACES[s.rank - 1] ?? `${s.rank}th`,
            value: s.score.toLocaleString(),
            unit: 'Respect',
          }))}
          onOpen={(name) => onOpen('mine', name)}
        />
        {scores.length > 3 && (
          <ol className="flex flex-col gap-3">
            {scores.slice(3).map((s, i) => (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => onOpen('mine', s.member_name)}
                  className="group flex w-full items-center gap-3 text-left"
                >
                  <span className="relative h-14 w-14 flex-none overflow-hidden rounded-full bg-[#0a1628] lg:h-16 lg:w-16">
                    <Face src={people.picture(who(s))} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-3 text-base">
                      <span className="truncate font-semibold group-hover:text-[#f5a623]">
                        {people.label(who(s))}
                      </span>
                      <span className="flex-none tabular-nums text-gray-300">
                        {s.score}
                        <span className="hidden min-[380px]:inline"> Respect</span>
                      </span>
                    </span>
                    <span className="mt-1.5 block h-2 overflow-hidden rounded-full bg-white/[0.08]">
                      <span
                        className="block h-full origin-left rounded-full bg-[#f5a623] motion-safe:animate-[bar-grow_0.9s_cubic-bezier(0.2,0.8,0.2,1)_backwards]"
                        style={{ width: `${(s.score / top) * 100}%`, animationDelay: `${i * 0.12}s` }}
                      />
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}

/** Everyone from the last few weeks, passing by. */
function Lately({ people, onOpen }: { people: Person[]; onOpen: Open }) {
  const row = (copy: boolean) => (
    <ul aria-hidden={copy || undefined} className={`flex gap-3 pr-3 ${copy ? 'motion-reduce:hidden' : ''}`}>
      {people.map((p) => (
        <li key={p.name} className="w-24 flex-none sm:w-28">
          <button
            type="button"
            tabIndex={copy ? -1 : undefined}
            onClick={() => onOpen('mine', p.name)}
            className="group block w-full text-center"
          >
            <span className="relative block aspect-square w-full overflow-hidden rounded-3xl bg-[#13243a]">
              <Face
                src={p.picture}
                className="transition-transform duration-500 group-hover:scale-110"
              />
            </span>
            <span className="mt-1.5 block truncate text-sm text-gray-300 group-hover:text-[#f5a623]">
              {p.label}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    <section className="mt-3">
      <h2 className="text-[22px] font-bold tracking-tight">Lately in the rooms</h2>
      <div className="no-scrollbar -mx-4 mt-3 overflow-x-auto sm:-mx-6">
        <div
          className="flex w-max pl-4 hover:[animation-play-state:paused] focus-within:[animation-play-state:paused] motion-safe:animate-[pass-by_linear_infinite] sm:pl-6"
          style={{ animationDuration: `${people.length * 4}s` }}
        >
          {row(false)}
          {row(true)}
        </div>
      </div>
    </section>
  );
}
