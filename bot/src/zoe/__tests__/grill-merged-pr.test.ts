import { describe, expect, it } from 'vitest';
import { dropFinishedPrs } from '../grill';
import type { ReviewPR } from '../../cockpit/types';

const pr = (n: number): ReviewPR => ({
  repo: 'bettercallzaal/sparkz',
  number: n,
  title: `PR ${n}`,
  url: `https://github.com/bettercallzaal/sparkz/pull/${n}`,
  draft: false,
  createdAt: null,
  labels: [],
});

describe('dropFinishedPrs', () => {
  it('drops MERGED and CLOSED, keeps OPEN, marks unreadable as state unknown', async () => {
    const states: Record<number, string> = { 1: 'OPEN', 2: 'MERGED', 3: 'CLOSED', 4: 'UNKNOWN' };
    const out = await dropFinishedPrs([pr(1), pr(2), pr(3), pr(4), pr(5)], async (_r, n) => {
      if (n === 5) throw new Error('gh failed');
      return states[n] as never;
    });
    expect(out.map((p) => p.number)).toEqual([1, 4, 5]);
    expect(out[0].title).toBe('PR 1');
    expect(out[1].title).toBe('PR 4 (state unknown)');
    expect(out[2].title).toBe('PR 5 (state unknown)');
  });
});
