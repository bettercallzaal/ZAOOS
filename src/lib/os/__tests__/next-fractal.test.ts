// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { nextFractal, timeLeft } from '../next-fractal';

const at = (iso: string) => {
  const f = nextFractal(new Date(iso));
  return [f.start.toISOString(), f.live, f.number];
};

describe('nextFractal', () => {
  it('finds Monday 6pm Eastern in winter', () => {
    expect(at('2026-12-27T19:00:00Z')).toEqual(['2026-12-28T23:00:00.000Z', false, 130]);
  });
  it('is on now for 90 minutes, then moves a week on', () => {
    expect(at('2026-12-28T23:00:00Z')).toEqual(['2026-12-28T23:00:00.000Z', true, 130]);
    expect(at('2026-12-29T00:29:00Z')).toEqual(['2026-12-28T23:00:00.000Z', true, 130]);
    expect(at('2026-12-29T00:30:00Z')).toEqual(['2027-01-04T23:00:00.000Z', false, 131]);
  });
  it('follows daylight saving: clocks change on Sunday 14 March 2027', () => {
    expect(at('2027-03-13T12:00:00Z')).toEqual(['2027-03-15T22:00:00.000Z', false, 141]);
  });
});

describe('timeLeft', () => {
  const now = new Date('2026-12-27T00:00:00Z');
  it.each([
    [30 * 60 + 5, '1d 6h'],
    [6 * 60 + 12, '6h 12m'],
    [12, '12m'],
    [0, '1m'],
  ])('%i minutes reads %s', (mins, text) => {
    expect(timeLeft(now, new Date(now.getTime() + mins * 60_000))).toBe(text);
  });
});
