'use client';

import Image from 'next/image';
import Link from 'next/link';

// Nobody is live: an empty stage under lights, with your own face in the first seat and the
// others open. No person or number is shown that is not real.
export function EmptyStage({
  user,
  onHost,
}: {
  user: { pfpUrl?: string | null } | null;
  onHost: () => void;
}) {
  const button =
    'inline-flex min-h-[52px] items-center rounded-2xl bg-[#f5a623] px-7 text-base font-bold text-[#0a1628] transition-colors hover:bg-[#ffd700]';
  return (
    <section className="relative isolate overflow-hidden rounded-[28px] bg-[#0d1b2a] px-4 pb-8 pt-9 text-center sm:pt-10">
      <span
        aria-hidden="true"
        className="absolute inset-x-0 top-0 -z-10 h-full bg-[radial-gradient(60%_90%_at_50%_0%,rgba(245,166,35,0.38),transparent)] motion-safe:animate-pulse [animation-duration:5s]"
      />
      <div aria-hidden="true" className="flex items-end justify-center gap-2 sm:gap-3 lg:gap-5">
        <Seat />
        <Seat />
        <span className="grid h-24 w-24 flex-shrink-0 place-items-center overflow-hidden rounded-full bg-[#1a2a3a] ring-4 ring-[#f5a623] min-[380px]:h-28 min-[380px]:w-28 lg:h-32 lg:w-32">
          {user?.pfpUrl ? (
            <Image
              src={user.pfpUrl}
              alt=""
              width={144}
              height={144}
              className="h-full w-full object-cover"
              unoptimized
            />
          ) : (
            <Image src="/logo.png" alt="" width={96} height={96} className="h-2/3 w-2/3 object-contain" />
          )}
        </span>
        <Seat />
        <Seat />
      </div>
      <h3 className="mt-6 text-2xl font-bold tracking-tight text-white sm:text-3xl">
        The stage is empty
      </h3>
      <p className="mx-auto mb-6 mt-2 max-w-md text-balance text-base text-gray-300">
        Start a room and people can join, listen and ask to speak.
      </p>
      {user ? (
        <button type="button" onClick={onHost} className={button}>
          Start a room
        </button>
      ) : (
        <Link href="/" className={button}>
          Sign in to host
        </Link>
      )}
    </section>
  );
}

function Seat() {
  return (
    <span className="mb-2 h-8 w-8 flex-shrink-0 rounded-full border-2 border-dashed border-[#f5a623]/45 min-[380px]:h-11 min-[380px]:w-11 sm:h-14 sm:w-14 lg:h-20 lg:w-20" />
  );
}
