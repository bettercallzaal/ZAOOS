'use client';

import Image from 'next/image';
import Link from 'next/link';
import { type ReactNode, useEffect, useState } from 'react';
import { PADS, type Pad } from '@/components/navigation/menu';
import { PadIcon } from '@/components/navigation/PadIcon';
import { useVisibleInterval } from '@/hooks/useVisibleInterval';
import { nextFractal, timeLeft } from '@/lib/os/next-fractal';
import type { PadData } from './usePadData';

const TONE: Record<string, string> = {
  spaces: 'bg-[#5b3fd1] text-white',
  fractals: 'bg-[#1d4fd0] text-white',
  assistant: 'bg-[#f5a623] text-[#0a1628]',
  home: 'bg-black text-white',
};

/** The nine places. Each pad is a window into its place, and shows only what is really there. */
export function PadWall({ data }: { data: PadData }) {
  return (
    <nav aria-label="Places" className="h-full">
      <ul className="grid h-full grid-cols-3 grid-rows-3 gap-1.5 min-[380px]:gap-2 sm:gap-3">
        {PADS.map((pad, i) => (
          <li key={pad.id} className="min-h-0 min-w-0">
            <Link
              href={pad.href}
              className={`relative flex h-full flex-col overflow-hidden rounded-3xl transition-transform hover:scale-[1.02] active:scale-95 ${
                TONE[pad.id] ?? 'bg-[#13243a] text-white'
              }`}
            >
              <span className="relative block min-h-0 flex-1 overflow-hidden">
                <PadFace pad={pad} data={data} />
              </span>
              <span className="relative flex items-center gap-2 px-2 pb-2.5 pt-2 text-sm font-semibold leading-none min-[380px]:px-3.5 min-[380px]:pb-3.5 min-[380px]:text-base">
                {pad.id !== 'home' && (
                  <PadIcon pad={pad} className="hidden h-[18px] w-[18px] flex-none sm:block" />
                )}
                {pad.label}
              </span>
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-3xl opacity-0 ring-2 ring-inset ring-white/70 motion-safe:animate-[pad-beat_9s_ease-out_infinite]"
                style={{ animationDelay: `${i + 1}s` }}
              />
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function PadFace({ pad, data }: { pad: Pad; data: PadData }) {
  switch (pad.id) {
    case 'chat':
      return data.posts[0] ? <PostFace post={data.posts[0]} /> : <Resting pad={pad} />;
    case 'music':
      return <Pictures urls={data.covers} offset={0} resting={<Resting pad={pad} />} />;
    case 'members':
      return <Pictures urls={data.faces} offset={1700} resting={<Resting pad={pad} />} />;
    case 'spaces':
      return <SpacesFace live={data.live} />;
    case 'fractals':
      return <FractalFace />;
    case 'wavewarz':
      return <BattleFace battle={data.battle} />;
    case 'home':
      return (
        <Image
          src="/logo.png"
          alt=""
          fill
          sizes="(min-width: 1024px) 20vw, 33vw"
          className="object-contain p-2"
        />
      );
    case 'assistant':
      return (
        <Words>
          <Big>
            Ask me
            <span
              aria-hidden="true"
              className="ml-0.5 inline-block h-[0.9em] w-[3px] translate-y-[0.1em] bg-current motion-safe:animate-pulse"
            />
          </Big>
        </Words>
      );
    default:
      return <SettingsFace />;
  }
}

const Words = ({ children }: { children: ReactNode }) => (
  <span className="flex h-full flex-col px-2 pt-2.5 min-[380px]:px-3.5 min-[380px]:pt-3.5">
    {children}
  </span>
);
const Big = ({ children }: { children: ReactNode }) => (
  <span className="block whitespace-nowrap text-xl font-bold leading-tight tracking-tight min-[380px]:text-2xl lg:text-3xl">
    {children}
  </span>
);
const Small = ({ children }: { children: ReactNode }) => (
  <span className="mt-1 line-clamp-2 text-[13px] leading-snug opacity-90 sm:text-sm">
    {children}
  </span>
);

/** Nothing to show yet, or it could not be read. */
const Resting = ({ pad }: { pad: Pad }) => (
  <span className="grid h-full place-items-center">
    <PadIcon pad={pad} className="h-12 w-12 text-white/25 lg:h-16 lg:w-16" />
  </span>
);

function PostFace({ post }: { post: PadData['posts'][number] }) {
  return (
    <Words>
      {post.author.pfp_url && (
        <Image
          src={post.author.pfp_url}
          alt={post.author.display_name || post.author.username}
          width={40}
          height={40}
          unoptimized
          className="mb-2 h-8 w-8 flex-none rounded-full object-cover lg:h-10 lg:w-10"
        />
      )}
      <span className="line-clamp-2 break-words text-[13px] leading-snug sm:line-clamp-3 sm:text-base [@media(min-height:640px)]:line-clamp-4">
        {post.text}
      </span>
    </Words>
  );
}

/** Whole pictures, never cropped, one after another over a blurred copy of themselves. */
function Pictures({
  urls,
  offset,
  resting,
}: {
  urls: string[];
  offset: number;
  resting: ReactNode;
}) {
  const [turn, setTurn] = useState(0);
  const [broken, setBroken] = useState<string[]>([]);
  const good = urls.filter((u) => !broken.includes(u));
  const many = good.length > 1;

  useEffect(() => {
    if (!many || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let every: ReturnType<typeof setInterval> | undefined;
    // The two picture pads never change at the same moment.
    const start = setTimeout(() => {
      every = setInterval(() => !document.hidden && setTurn((t) => t + 1), 4000);
    }, offset);
    return () => {
      clearTimeout(start);
      clearInterval(every);
    };
  }, [many, offset]);

  if (!good.length) return resting;
  const now = turn % good.length;
  // Only this picture and its two neighbours are in the page: one fades out, one waits loaded.
  const shown = [now, now + 1, now + good.length - 1]
    .map((n) => good[n % good.length])
    .filter((url, i, all) => all.indexOf(url) === i);
  return shown.map((url, i) => (
    <span
      key={url}
      aria-hidden="true"
      className={`absolute inset-0 transition-opacity duration-700 ${i ? 'opacity-0' : ''}`}
    >
      <Image
        src={url}
        alt=""
        fill
        unoptimized
        className="scale-125 object-cover opacity-50 blur-xl"
      />
      <Image
        src={url}
        alt=""
        fill
        unoptimized
        onError={() => setBroken((b) => [...b, url])}
        className="object-contain"
      />
    </span>
  ));
}

function SpacesFace({ live }: { live: PadData['live'] }) {
  if (live?.count) {
    return (
      <Words>
        <span className="flex items-center gap-1.5 text-[13px] font-semibold sm:text-sm">
          <span className="h-2 w-2 rounded-full bg-red-400 motion-safe:animate-pulse" />
          {live.count === 1 ? 'Live now' : `${live.count} live now`}
        </span>
        <span className="mt-1 line-clamp-3 break-words text-base font-bold leading-tight lg:text-2xl">
          {live.title}
        </span>
      </Words>
    );
  }
  return (
    <span aria-hidden="true" className="grid h-full place-items-center">
      <span className="grid grid-cols-3 gap-2 lg:gap-3">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <span
            key={i}
            className="h-5 w-5 rounded-full border-2 border-white/60 bg-white/20 motion-safe:animate-pulse lg:h-7 lg:w-7"
            style={{ animationDelay: `${i * 0.35}s`, animationDuration: '2.1s' }}
          />
        ))}
      </span>
    </span>
  );
}

function FractalFace() {
  const [now, setNow] = useState(() => new Date());
  useVisibleInterval(() => setNow(new Date()), 20_000);
  const { start, live, number } = nextFractal(now);
  return (
    <Words>
      <Big>{live ? 'On now' : timeLeft(now, start)}</Big>
      <Small>{live ? `Fractal ${number}` : `to Fractal ${number}`}</Small>
    </Words>
  );
}

const WAVE = [0.5, 0.8, 0.35, 1, 0.6, 0.9, 0.45, 0.75, 0.3];

function BattleFace({ battle }: { battle: PadData['battle'] }) {
  return (
    <>
      <span
        aria-hidden="true"
        className="absolute inset-x-2.5 bottom-0 flex h-[30%] items-end gap-1 opacity-30 min-[380px]:inset-x-3.5"
      >
        {WAVE.map((h, i) => (
          <span
            key={h}
            className="flex-1 origin-bottom rounded-t bg-[#f5a623] motion-safe:animate-[pad-wave_1.6s_ease-in-out_infinite]"
            style={{ height: `${h * 100}%`, animationDelay: `${i * -0.23}s` }}
          />
        ))}
      </span>
      {battle && (
        <Words>
          <span className="relative text-[13px] font-bold leading-snug tracking-tighter min-[380px]:tracking-normal sm:text-base lg:text-lg">
            <span className="line-clamp-2 break-words">{battle.artist_a}</span>
            <span className="text-[#f5a623]">vs</span>
            <span className="line-clamp-2 break-words">{battle.artist_b}</span>
          </span>
        </Words>
      )}
    </>
  );
}

function SettingsFace() {
  return (
    <span
      aria-hidden="true"
      className="flex h-full flex-col justify-center gap-5 px-3.5 lg:gap-7 lg:px-6"
    >
      {['left-[18%]', 'left-[68%]', 'left-[40%]'].map((at) => (
        <span key={at} className="relative h-[3px] rounded-full bg-white/25">
          <span className={`absolute -top-[7px] h-[17px] w-[17px] rounded-full bg-white ${at}`} />
        </span>
      ))}
    </span>
  );
}
