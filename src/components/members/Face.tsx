'use client';

import Image from 'next/image';
import { useState } from 'react';

/**
 * A member's own picture, filling its parent (which must be `relative` and clip).
 * Someone with no picture, or a broken one, gets the ZAO logo. Never a letter, never another face.
 */
export function Face({ src, className = '' }: { src?: string | null; className?: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  const shown = src && src !== broken ? src : '/logo.png';

  return (
    <Image
      src={shown}
      alt=""
      fill
      // Members choose where their picture lives, so it cannot go through the image proxy.
      unoptimized
      onError={() => shown !== '/logo.png' && setBroken(shown)}
      className={`object-cover ${className}`}
    />
  );
}
