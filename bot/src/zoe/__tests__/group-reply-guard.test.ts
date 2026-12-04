// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createGroupReplyLimiter,
  createGroupSendCap,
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
    "(I won't respond.)",
    '(No response required.)',
    '*Please stay quiet*',
    '_I will not reply_',
    '[No answer needed]',
    "(I'm not going to respond to this.)",
    '(Nothing to add here.)',
    '(No reply is necessary.)',
    '(Staying quiet - bot message.)',
    '(I cannot answer.)',
    "(I can't respond to this.)",
    '[Unable to reply]',
    '*I am unable to comment*',
    '_I cannot reply here_',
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
    "(I won't respond to that, but the doors are at 6.)",
    '(No response required for RSVPs; tickets are on sale at 9.)',
    '*Please stay quiet in the library, it closes at 5.*',
    '(I will not reply to DMs, however you can email the team.)',
    '(Not answering the lineup question until Zaal confirms.)',
    '(Nothing to add to the schedule: it still starts at 7.)',
    '(Stay quiet about the surprise guest and bring a friend.)',
    'I will respond tomorrow with the numbers.',
    '(I cannot answer that yet, but doors are at 6.)',
    "(I can't respond to DMs, but you can email the team instead.)",
    '(Unable to reply right now, however the lineup is posted.)',
    '(I cannot comment on the lineup until Zaal confirms it: doors are at 6.)',
    'I cannot answer that without the schedule, which starts at 7.',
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

describe('group send cap (grammY transformer)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const OPS = -500;
  function setup() {
    const trips: Array<number | string> = [];
    const cap = createGroupSendCap({ opsChatId: () => OPS, onTrip: (c) => trips.push(c) });
    const delivered: Array<{ method: string; chat: unknown }> = [];
    const prev = vi.fn(async (method: string, payload: { chat_id?: unknown }) => {
      delivered.push({ method, chat: payload.chat_id });
      return { ok: true, result: { message_id: delivered.length } };
    });
    const call = (method: string, chat: unknown) =>
      (
        cap.transformer as never as (
          p: unknown,
          m: string,
          pl: unknown,
        ) => Promise<{ ok: boolean; result: unknown }>
      )(prev, method, { chat_id: chat });
    const send = (method: string, payload: unknown) =>
      (
        cap.transformer as never as (
          p: unknown,
          m: string,
          pl: unknown,
        ) => Promise<{ ok: boolean; result: unknown }>
      )(prev, method, payload);
    return { cap, trips, delivered, call, send };
  }

  it('3 sends pass and the 4th inside 60 s is suppressed with a well-formed result', async () => {
    const { delivered, call } = setup();
    for (let i = 0; i < 3; i++) expect((await call('sendMessage', -1)).ok).toBe(true);
    const r = await call('sendMessage', -1);
    expect(r).toEqual({
      ok: true,
      result: { message_id: 0, date: 0, chat: { id: -1, type: 'supergroup' } },
    });
    expect(delivered).toHaveLength(3);
  });

  it('a warning plus an answer plus two more answers delivers exactly 3', async () => {
    const { delivered, call } = setup();
    for (const m of ['sendMessage', 'sendMessage', 'sendMessage', 'sendMessage']) await call(m, -1);
    expect(delivered).toHaveLength(3);
  });

  it('a 5-chunk answer delivers 3 chunks and trips once (chunks count as messages)', async () => {
    const { delivered, trips, call } = setup();
    for (let i = 0; i < 5; i++) await call('sendMessage', -1);
    expect(delivered).toHaveLength(3);
    expect(trips).toEqual(['-1']);
  });

  it('trips exactly once, suppresses while muted, and lifts after 10 minutes', async () => {
    const { cap, delivered, trips, call } = setup();
    for (let i = 0; i < 8; i++) await call('sendMessage', -1);
    expect(trips).toHaveLength(1);
    expect(cap.isMuted(-1)).toBe(true);
    vi.advanceTimersByTime(9 * 60_000);
    await call('sendPhoto', -1);
    expect(delivered).toHaveLength(3);
    expect(cap.isMuted(-1)).toBe(true);
    vi.advanceTimersByTime(61_000);
    expect(cap.isMuted(-1)).toBe(false);
    await call('sendMessage', -1);
    expect(delivered).toHaveLength(4);
  });

  it('never limits a DM, the ops chat, or non-send methods', async () => {
    const { delivered, trips, call } = setup();
    for (let i = 0; i < 10; i++) await call('sendMessage', 42);
    for (let i = 0; i < 10; i++) await call('sendMessage', OPS);
    for (let i = 0; i < 10; i++) await call('sendChatAction', -1);
    for (let i = 0; i < 10; i++) await call('editMessageText', -1);
    for (let i = 0; i < 10; i++) await call('deleteMessage', -1);
    for (let i = 0; i < 10; i++) await call('answerCallbackQuery', -1);
    expect(delivered).toHaveLength(60);
    expect(trips).toHaveLength(0);
  });

  it('is per chat, and a failing onTrip cannot break the send path', async () => {
    const cap = createGroupSendCap({
      opsChatId: () => 0,
      onTrip: () => {
        throw new Error('ops down');
      },
    });
    const prev = vi.fn(async () => ({ ok: true, result: { message_id: 1 } }));
    const call = (chat: number) =>
      (cap.transformer as never as (p: unknown, m: string, pl: unknown) => Promise<unknown>)(
        prev,
        'sendMessage',
        { chat_id: chat },
      );
    for (let i = 0; i < 4; i++) await expect(call(-1)).resolves.toBeDefined();
    await call(-2);
    expect(prev).toHaveBeenCalledTimes(4);
  });

  it('a suppressed send resolves, so a handler catch block has nothing to react to (no error-reply loop)', async () => {
    const { delivered, call } = setup();
    let errorReplies = 0;
    const handler = async () => {
      try {
        for (let i = 0; i < 6; i++) await call('sendMessage', -1);
      } catch {
        errorReplies++;
        await call('sendMessage', -1);
      }
    };
    await expect(handler()).resolves.toBeUndefined();
    expect(errorReplies).toBe(0);
    expect(delivered).toHaveLength(3);
  });

  it.each([
    ['numeric string', '-1001'],
    ['@username', '@SomeChannel'],
  ])('caps a %s chat_id like a numeric one', async (_n, id) => {
    const { delivered, trips, call } = setup();
    for (let i = 0; i < 5; i++) await call('sendMessage', id);
    expect(delivered).toHaveLength(3);
    expect(trips).toHaveLength(1);
  });

  it('treats "-1001" and -1001 as the same chat, and "@A" and "@a" as one', async () => {
    const { delivered, call } = setup();
    await call('sendMessage', -1001);
    await call('sendMessage', '-1001');
    await call('sendMessage', '@Chan');
    await call('sendMessage', '@chan');
    await call('sendMessage', -1001);
    await call('sendMessage', '@CHAN');
    // each chat is at its 3: a 4th in either spelling is suppressed
    await call('sendMessage', '-1001');
    await call('sendMessage', '@Chan');
    expect(delivered).toHaveLength(6);
  });

  it.each([
    ['negative chat_id', -1001],
    ['@channel string', '@SomeChannel'],
  ])('sendGift to a %s counts toward the cap; the 4th is suppressed and resolves true', async (_n, id) => {
    const { delivered, trips, call } = setup();
    for (let i = 0; i < 3; i++) await call('sendGift', id);
    const r = await call('sendGift', id);
    expect(r).toEqual({ ok: true, result: true });
    expect(delivered).toHaveLength(3);
    expect(trips).toHaveLength(1);
  });

  it('sendGift with only user_id (a gift to a user) is never counted', async () => {
    const { delivered, trips, send } = setup();
    for (let i = 0; i < 10; i++) await send('sendGift', { user_id: 42, gift_id: 'g' });
    expect(delivered).toHaveLength(10);
    expect(trips).toHaveLength(0);
  });

  it('createForumTopic counts toward the 3; the 4th rejects, is not delivered, trips once', async () => {
    const { delivered, trips, send } = setup();
    for (let i = 0; i < 3; i++) await send('createForumTopic', { chat_id: -1, name: `t${i}` });
    await expect(send('createForumTopic', { chat_id: -1, name: 't3' })).rejects.toThrow(
      'group send cap: createForumTopic suppressed',
    );
    await expect(send('createForumTopic', { chat_id: -1, name: 't4' })).rejects.toThrow(
      'createForumTopic suppressed',
    );
    expect(delivered).toHaveLength(3);
    expect(trips).toHaveLength(1);
  });

  it('createForumTopic to the ops chat is exempt', async () => {
    const { delivered, trips, send } = setup();
    for (let i = 0; i < 6; i++) await send('createForumTopic', { chat_id: OPS, name: 't' });
    expect(delivered).toHaveLength(6);
    expect(trips).toHaveLength(0);
  });

  it('a rejected createForumTopic cannot produce a delivered message: the error reply is suppressed too', async () => {
    const { delivered, call, send } = setup();
    for (let i = 0; i < 3; i++) await send('createForumTopic', { chat_id: -1, name: `t${i}` });
    // handler shaped like /inittopics: try create, catch, reply with the error
    try {
      await send('createForumTopic', { chat_id: -1, name: 'x' });
    } catch {
      await call('sendMessage', -1);
    }
    expect(delivered).toHaveLength(3);
  });

  it('positive number and positive numeric string stay exempt; the ops chat is exempt in both forms', async () => {
    const { delivered, trips, call } = setup();
    for (let i = 0; i < 6; i++) await call('sendMessage', 42);
    for (let i = 0; i < 6; i++) await call('sendMessage', '42');
    for (let i = 0; i < 6; i++) await call('sendMessage', OPS);
    for (let i = 0; i < 6; i++) await call('sendMessage', String(OPS));
    expect(delivered).toHaveLength(24);
    expect(trips).toHaveLength(0);
  });

  it('an edit or delete of a suppressed send (message_id 0) is never sent and resolves', async () => {
    const { delivered, trips, send, call } = setup();
    for (let i = 0; i < 3; i++) await call('sendMessage', -1);
    const sent = await call('sendMessage', -1);
    const id = (sent.result as { message_id: number }).message_id;
    expect(id).toBe(0);
    const before = delivered.length;
    for (const m of [
      'editMessageText',
      'editMessageCaption',
      'editMessageReplyMarkup',
      'deleteMessage',
      'pinChatMessage',
      'setMessageReaction',
    ]) {
      await expect(send(m, { chat_id: -1, message_id: id })).resolves.toEqual({
        ok: true,
        result: true,
      });
    }
    await expect(send('deleteMessages', { chat_id: -1, message_ids: [0, 0] })).resolves.toEqual({
      ok: true,
      result: true,
    });
    expect(delivered).toHaveLength(before);
    expect(trips).toHaveLength(1);
    // a real message id still goes through
    await send('deleteMessage', { chat_id: -1, message_id: 7 });
    expect(delivered).toHaveLength(before + 1);
  });

  it('progress notes are private-chat only', () => {
    expect(progressMessagesAllowed('private')).toBe(true);
    expect(progressMessagesAllowed('supergroup')).toBe(false);
    expect(progressMessagesAllowed(undefined)).toBe(false);
  });
});
