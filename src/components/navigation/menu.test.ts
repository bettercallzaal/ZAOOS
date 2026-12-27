import { describe, expect, it } from 'vitest';
import { activePlace, MORE, PADS } from './menu';

// Every address the menu held before the nine pads (27 Dec 2026).
const BEFORE = [
  '/home', '/chat', '/music', '/fractals', '/social', '/spaces', '/ecosystem', '/calls',
  '/wavewarz', '/tools', '/contribute', '/members', '/assistant', '/notifications', '/library',
  '/overview', '/settings',
];

describe('menu', () => {
  it('still reaches every page the old menu did, once each', () => {
    const now = [...PADS.map((p) => p.href), ...MORE.map((m) => m.href)];
    expect([...now].sort()).toEqual([...BEFORE].sort());
  });
  it('has nine pads', () => {
    expect(PADS).toHaveLength(9);
  });
  it('lights the right place', () => {
    expect(activePlace('/governance')).toBe('fractals');
    expect(activePlace('/spaces/friday-night')).toBe('spaces');
    expect(activePlace('/library')).toBe('more');
    expect(activePlace('/membership')).toBeNull();
  });
});
