'use client';

import { Face } from '@/components/members/Face';

export interface Place {
  id: string;
  name: string;
  label: string;
  picture: string | null;
  place: string;
  value: string;
  unit: string;
}

/** The first three, as big pictures: second, first, third. */
export function Podium({ top, onOpen }: { top: Place[]; onOpen: (name: string) => void }) {
  const order = top.length === 3 ? [top[1], top[0], top[2]] : top;

  return (
    <ol className="-mx-2 grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1fr)] items-start gap-1.5 sm:mx-0 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)_minmax(0,1fr)] sm:gap-4">
      {order.map((p) => {
        const first = p === top[0];
        return (
          <li key={p.id}>
            <button
              type="button"
              onClick={() => onOpen(p.name)}
              className="group block w-full text-center"
            >
              <span
                className={`relative mx-auto block aspect-square w-full motion-safe:animate-[drift_5s_ease-in-out_infinite] ${
                  first ? '' : 'mt-[18%] max-w-[88%]'
                }`}
                style={{ animationDelay: `${-1.3 * top.indexOf(p)}s` }}
              >
                <span
                  className={`face-in absolute inset-0 overflow-hidden rounded-full bg-[#0a1628] ring-4 ${
                    first ? 'ring-[#f5a623]' : 'ring-white/15'
                  }`}
                >
                  <Face
                    src={p.picture}
                    className="transition-transform duration-500 group-hover:scale-110"
                  />
                </span>
                <span
                  className={`absolute -bottom-2 left-1/2 -translate-x-1/2 rounded-full px-3 py-0.5 text-sm font-bold ${
                    first ? 'bg-[#f5a623] text-[#0a1628]' : 'bg-white text-[#0a1628]'
                  }`}
                >
                  {p.place}
                </span>
              </span>
              <span
                className={`mt-4 line-clamp-2 break-words font-semibold leading-tight group-hover:text-[#f5a623] ${
                  first ? 'text-base sm:text-xl' : 'text-[13px] tracking-tight min-[380px]:text-sm sm:text-base'
                }`}
              >
                {p.label}
              </span>
              <span className="mt-1 block text-lg font-bold leading-tight tabular-nums text-[#f5a623]">
                {p.value}
              </span>
              <span className="block text-sm text-gray-300">{p.unit}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
