// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGroupReplyLimiter, groupReplyVerdict } from '../group-reply-guard';

describe('groupReplyVerdict', () => {
  it.each([
    '(Staying silent...)',
    '(staying silent)',
    '[No reply]',
    '*staying silent*',
    "(I'll stay quiet - this is a bot loop)",
    '(Not responding to the other bot.)',
    '(Silent.)',
    '',
    '   ',
    'Staying silent.',
  ])('sends nothing for %j', (text) => {
    expect(groupReplyVerdict(text).send).toBe(false);
  });

  it.each([
    'The silent disco starts at 8 pm, bring headphones.',
    '(Silent Night is the carol we are covering on Friday.)',
    'I will stay silent about the lineup until Zaal confirms it, but doors are at 6.',
    'Staying silent is not an option: the festival is on 3 October.',
    'Not authorized is what the other bot said; here is what ZOE can do for you.',
  ])('sends a real answer: %j', (text) => {
    expect(groupReplyVerdict(text).send).toBe(true);
  });
});

describe('createGroupReplyLimiter', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('allows 3 a minute, mutes on the 4th, and unmutes after 10 minutes', () => {
    const l = createGroupReplyLimiter();
    expect([l.attempt(-1), l.attempt(-1), l.attempt(-1)]).toEqual(['allow', 'allow', 'allow']);
    expect(l.attempt(-1)).toBe('tripped');
    vi.advanceTimersByTime(9 * 60_000);
    expect(l.attempt(-1)).toBe('muted');
    vi.advanceTimersByTime(61_000);
    expect(l.attempt(-1)).toBe('allow');
  });

  it('is per chat and rolling', () => {
    const l = createGroupReplyLimiter();
    l.attempt(-1);
    l.attempt(-1);
    l.attempt(-1);
    expect(l.attempt(-2)).toBe('allow');
    vi.advanceTimersByTime(61_000);
    expect(l.attempt(-1)).toBe('allow');
  });

  it('trips exactly once per mute (one ops line)', () => {
    const l = createGroupReplyLimiter();
    const seen = Array.from({ length: 8 }, () => l.attempt(-1));
    expect(seen.filter((v) => v === 'tripped')).toHaveLength(1);
  });
});
