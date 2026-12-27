// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { GROUPS, inside, VIEWS, viewFrom } from '../views';

// Every tab the page had before it became three (27 Dec 2026).
const BEFORE = [
  'mine',
  'proposals',
  'awards',
  'live',
  'events',
  'sessions',
  'leaderboard',
  'analytics',
  'weeks',
  'about',
];

describe('the Fractals views', () => {
  it('still opens every old address', () => {
    for (const tab of BEFORE) expect(viewFrom(tab)).toBe(tab);
  });
  it('opens the first screen for no tab or one that does not exist', () => {
    expect(viewFrom(null)).toBe('fractals');
    expect(viewFrom('nope')).toBe('fractals');
    expect(viewFrom('toString')).toBe('fractals');
  });
  it('reaches every view once, from a tab or from the list under it', () => {
    const reached = GROUPS.flatMap((g) => [g.opens, ...inside(g.id)]);
    expect([...reached].sort()).toEqual(Object.keys(VIEWS).sort());
  });
});
