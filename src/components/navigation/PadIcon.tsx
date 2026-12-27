import Image from 'next/image';
import type { Pad } from './menu';

export function PadIcon({ pad, className }: { pad: Pad; className: string }) {
  if (pad.id === 'home') {
    return (
      <Image
        src="/logo.png"
        alt=""
        width={56}
        height={56}
        className={`${className} object-contain`}
      />
    );
  }
  return (
    <svg
      aria-hidden="true"
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={pad.icon} />
    </svg>
  );
}
