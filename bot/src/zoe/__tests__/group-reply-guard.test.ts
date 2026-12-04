// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createGroupReplyLimiter,
  groupReplyVerdict,
  progressMessagesAllowed,
} from '../group-reply-guard';

describe('groupReplyVerdict', () => {
  it.each([
    '(Staying silent...)',
    '(staying silent)',
    '[No reply]',
    '*staying silent*',
    "(I'll stay quiet - this is a bot loop)",
    '(Not responding to the other bot.)',
    '(Staying silent - this message is from another bot.)',
    '[No reply: bot loop]',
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
    '(I will stay silent about the lineup until Zaal confirms it, but doors are at 6.)',
    '(Silent mode is off, the show starts at 7.)',
    '(Staying silent on the lineup, but doors are at 6.)',
    '(No reply needed from you; the sign-up closes on 12 December.)',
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

describe('the group cap bounds what is actually sent', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('progress notes are private-chat only', () => {
    expect(progressMessagesAllowed('private')).toBe(true);
    expect(progressMessagesAllowed('supergroup')).toBe(false);
    expect(progressMessagesAllowed('group')).toBe(false);
    expect(progressMessagesAllowed(undefined)).toBe(false);
  });

  it('a slow turn plus two more cannot put more than 3 messages in a group a minute; the 4th is not sent and trips once', () => {
    const l = createGroupReplyLimiter();
    const sent: string[] = [];
    let trips = 0;
    // One accepted turn sends its progress notes only where allowed, then its answer.
    const turn = (chat: string, slow: boolean): void => {
      const v = l.attempt(-9);
      if (v === 'tripped') trips++;
      if (v !== 'allow') return;
      if (slow && progressMessagesAllowed(chat)) sent.push('ack', 'still on it');
      sent.push('answer');
    };
    turn('supergroup', true);
    vi.advanceTimersByTime(30_000);
    turn('supergroup', false);
    turn('supergroup', false);
    turn('supergroup', true); // 4th: muted, nothing sent, not even a progress note
    turn('supergroup', true); // still muted
    expect(sent).toEqual(['answer', 'answer', 'answer']);
    expect(trips).toBe(1);
  });
});
