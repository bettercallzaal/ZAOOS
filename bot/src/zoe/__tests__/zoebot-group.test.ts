// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { recordAnswer } from '../answers';
import { createGroupSendCap } from '../group-reply-guard';
import { handleReplyRoute } from '../tg-interactions';
import {
  ZOEBOT_MAX_PER_MINUTE,
  ZOEBOT_NOT_PRIVATE,
  isZoebotChat,
  openQuestionFor,
  saveZoebotAnswer,
  telegramMessageId,
  zoebotIsPrivate,
  zoebotSendGate,
} from '../zoebot-group';

vi.mock('../answers', async (orig) => ({ ...(await orig<typeof import('../answers')>()), recordAnswer: vi.fn() }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('isZoebotChat', () => {
  it('matches only the configured group', () => {
    vi.stubEnv('ZOEBOT_GROUP_ID', '-100456');
    expect(isZoebotChat(-100456)).toBe(true);
    expect(isZoebotChat(-100123)).toBe(false);
  });
  it('matches nothing when no group is set, not even chat 0', () => {
    for (const v of ['', 'not-a-number']) {
      vi.stubEnv('ZOEBOT_GROUP_ID', v);
      expect(isZoebotChat(0)).toBe(false);
      expect(isZoebotChat(-100456)).toBe(false);
    }
  });
});

describe('same id as ZAAL BOTZ', () => {
  it('counts as off, so ZAAL BOTZ keeps its own rules', () => {
    vi.stubEnv('ZAAL_BOTZ_GROUP_ID', '-100456');
    vi.stubEnv('ZOEBOT_GROUP_ID', '-100456');
    expect(isZoebotChat(-100456)).toBe(false);
  });
});

describe('openQuestionFor', () => {
  it('takes a plain line, not a reply to some other message', () => {
    expect(openQuestionFor('a', undefined)).toBe('a');
    expect(openQuestionFor('a', {})).toBeUndefined();
    expect(openQuestionFor('a', { forum_topic_created: {} })).toBe('a');
  });
});

describe('zoebotSendGate', () => {
  const GROUP = -100456;
  const DM = 77;
  function gate(members: () => number) {
    vi.stubEnv('ZOEBOT_GROUP_ID', String(GROUP));
    const sent: { method: string; payload: Record<string, unknown> }[] = [];
    let next = 500;
    const prev = async (method: string, payload: Record<string, unknown>) => {
      sent.push({ method, payload });
      return { ok: true, result: { message_id: (next += 1) } };
    };
    const t = zoebotSendGate({ dmChatId: () => DM, memberCount: async () => members() });
    const call = (method: string, payload: Record<string, unknown>) => t(prev as never, method as never, payload as never);
    return { sent, call, nextId: (id: number) => { next = id - 1; } };
  }
  it('sends in the group while only the two of them are there', async () => {
    const g = gate(() => 2);
    await g.call('sendMessage', { chat_id: GROUP, text: 'private' });
    expect(g.sent[0].payload.chat_id).toBe(GROUP);
  });
  it('moves to the DM when someone joins part way through a turn', async () => {
    let n = 2;
    const g = gate(() => n);
    await g.call('sendMessage', { chat_id: GROUP, text: 'one' });
    n = 3;
    await g.call('sendMessage', { chat_id: String(GROUP), text: 'two', message_thread_id: 4, reply_parameters: { message_id: 1 } });
    expect(g.sent[1].payload).toEqual({ chat_id: DM, text: 'two' });
  });
  it('marks a question answered without showing the answer to a third person', async () => {
    let n = 3;
    const g = gate(() => n);
    const edit = { chat_id: GROUP, message_id: 9, text: 'Answered (salary-q): decline the offer', parse_mode: 'HTML' };
    await g.call('editMessageText', { ...edit, reply_markup: { inline_keyboard: [] } });
    expect(g.sent[0].payload).toEqual({
      chat_id: GROUP, message_id: 9, text: 'Answered (salary-q).', reply_markup: { inline_keyboard: [] },
    });
    n = 2;
    await g.call('editMessageText', edit);
    expect(g.sent[1].payload).toEqual(edit);
  });
  it('sends an edit it may not show to the DM, and later edits follow it there', async () => {
    let n = 2;
    const g = gate(() => n);
    const first = (await g.call('sendMessage', { chat_id: GROUP, text: 'Building' })) as unknown as { result: { message_id: number } };
    const id = first.result.message_id;
    n = 3;
    await g.call('editMessageText', { chat_id: GROUP, message_id: id, text: 'step 1', parse_mode: 'HTML' });
    await g.call('editMessageText', { chat_id: GROUP, message_id: id, text: 'Built it: PR #9' });
    expect(g.sent.slice(1)).toEqual([
      { method: 'sendMessage', payload: { chat_id: DM, text: 'step 1', parse_mode: 'HTML' } },
      { method: 'editMessageText', payload: { chat_id: DM, message_id: 502, text: 'Built it: PR #9' } },
    ]);
  });
  it('edits and deletes a moved message where it went, even after the group is private again', async () => {
    let n = 3;
    const g = gate(() => n);
    const r = (await g.call('sendMessage', { chat_id: GROUP, text: 'Building your cockpit...' })) as unknown as { result: { message_id: number } };
    const id = r.result.message_id;
    n = 2;
    await g.call('editMessageText', { chat_id: GROUP, message_id: id, text: 'the brief' });
    await g.call('deleteMessage', { chat_id: GROUP, message_id: id });
    expect(g.sent.map((s) => s.payload.chat_id)).toEqual([DM, DM, DM]);
    await g.call('deleteMessage', { chat_id: GROUP, message_id: 3 });
    expect(g.sent[3].payload).toEqual({ chat_id: GROUP, message_id: 3 });
  });
  const idOf = (r: unknown) => (r as { result: { message_id: number } }).result.message_id;
  it('never takes a group message for a moved one, or the other way round, when both have the same id', async () => {
    let n = 3;
    const g = gate(() => n);
    const inDm = idOf(await g.call('sendMessage', { chat_id: GROUP, text: 'to the DM' }));
    n = 2;
    g.nextId(501);
    const inGroup = idOf(await g.call('sendMessage', { chat_id: GROUP, text: 'in the group' }));
    expect([telegramMessageId(inDm), inGroup]).toEqual([501, 501]);
    await g.call('editMessageText', { chat_id: GROUP, message_id: inDm, text: 'old job done' });
    await g.call('deleteMessage', { chat_id: GROUP, message_id: inGroup });
    await g.call('deleteMessage', { chat_id: DM, message_id: inDm });
    expect(g.sent.slice(2)).toEqual([
      { method: 'editMessageText', payload: { chat_id: DM, message_id: 501, text: 'old job done' } },
      { method: 'deleteMessage', payload: { chat_id: GROUP, message_id: 501 } },
      { method: 'deleteMessage', payload: { chat_id: DM, message_id: 501 } },
    ]);
  });
  it('follows a group message whose edit moved to the DM, through the id either call gave', async () => {
    let n = 3;
    const g = gate(() => n);
    const fresh = idOf(await g.call('editMessageText', { chat_id: GROUP, message_id: 9, text: 'step 1' }));
    for (let i = 0; i < 1000; i++) await g.call('editMessageText', { chat_id: GROUP, message_id: 1000 + i, text: 'other' });
    n = 2;
    await g.call('editMessageText', { chat_id: GROUP, message_id: 9, text: 'step 2' });
    await g.call('editMessageText', { chat_id: GROUP, message_id: fresh, text: 'step 3' });
    expect(g.sent.slice(-2).map((s) => s.payload)).toEqual([
      { chat_id: DM, message_id: 501, text: 'step 2' },
      { chat_id: DM, message_id: 501, text: 'step 3' },
    ]);
  });
  it('marks every message of an album that went to the DM', async () => {
    vi.stubEnv('ZOEBOT_GROUP_ID', String(GROUP));
    const prev = async () => ({ ok: true, result: [{ message_id: 5 }, { message_id: 6 }] });
    const t = zoebotSendGate({ dmChatId: () => DM, memberCount: async () => 3 });
    const r = (await t(prev as never, 'sendMediaGroup' as never, { chat_id: GROUP, media: [] } as never)) as unknown as {
      result: { message_id: number }[];
    };
    expect(r.result.every((m) => m.message_id > 2 ** 31)).toBe(true);
    expect(r.result.map((m) => telegramMessageId(m.message_id))).toEqual([5, 6]);
  });
  it('leaves an edit of a muted send, id 0, to the loop guard', async () => {
    const g = gate(() => 3);
    const edit = { chat_id: GROUP, message_id: 0, text: 'late words' };
    await g.call('editMessageText', edit);
    expect(g.sent).toEqual([{ method: 'editMessageText', payload: edit }]);
  });
  it('covers Telegram methods it has never heard of, and says when an edit was not shown', async () => {
    const g = gate(() => 3);
    await g.call('sendRichMessage', { chat_id: GROUP, text: 'x' });
    await g.call('sendChatAction', { chat_id: GROUP, action: 'typing' });
    expect(g.sent.map((s) => s.payload.chat_id)).toEqual([DM, GROUP]);
    expect(await g.call('editMessageMedia', { chat_id: GROUP, message_id: 9, media: {} })).toMatchObject({ ok: false });
    expect(g.sent).toHaveLength(2);
  });
  it('still shows the fixed lines, and leaves other chats alone', async () => {
    const g = gate(() => 3);
    await g.call('sendMessage', { chat_id: GROUP, text: ZOEBOT_NOT_PRIVATE });
    await g.call('sendMessage', { chat_id: -1, text: 'x' });
    expect(g.sent.map((s) => s.payload.chat_id)).toEqual([GROUP, -1]);
  });
  it('sends to the DM when Telegram cannot say who is there', async () => {
    const g = gate(() => { throw new Error('down'); });
    await g.call('sendPhoto', { chat_id: GROUP, photo: 'f' });
    expect(g.sent[0].payload.chat_id).toBe(DM);
  });
  it('gives an edit in the DM back with the same marked id', async () => {
    const g = gate(() => 3);
    const id = (r: unknown) => (r as { result: { message_id: number } }).result.message_id;
    const sent = id(await g.call('sendMessage', { chat_id: GROUP, text: 'x' }));
    g.nextId(501);
    expect(id(await g.call('editMessageText', { chat_id: GROUP, message_id: sent, text: 'y' }))).toBe(sent);
    g.nextId(700);
    const moved = id(await g.call('editMessageText', { chat_id: GROUP, message_id: 9, text: 'y' }));
    g.nextId(700);
    expect(id(await g.call('editMessageText', { chat_id: GROUP, message_id: 9, text: 'z' }))).toBe(moved);
  });
});

describe('send cap', () => {
  it('leaves room for a real chat in ZOEBOT and keeps 3 everywhere else', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    let trips = 0;
    const cap = createGroupSendCap({
      opsChatId: () => 0,
      onTrip: () => { trips += 1; },
      maxFor: (c) => (c === '-5' ? ZOEBOT_MAX_PER_MINUTE : undefined),
    });
    const prev = (async () => ({ ok: true, result: {} })) as never;
    for (let i = 0; i < ZOEBOT_MAX_PER_MINUTE; i++) await cap.transformer(prev, 'sendMessage', { chat_id: -5, text: 'x' });
    expect(trips).toBe(0);
    for (let i = 0; i < 4; i++) await cap.transformer(prev, 'sendMessage', { chat_id: -6, text: 'x' });
    expect(trips).toBe(1);
  });
});

describe('zoebotIsPrivate', () => {
  it.each([[2, true], [1, false], [3, false], [0, false], [Number.NaN, false]])('%s members -> %s', async (n, want) => {
    expect(await zoebotIsPrivate(async () => n)).toBe(want);
  });
  it('is false when Telegram cannot say', async () => {
    expect(await zoebotIsPrivate(async () => { throw new Error('down'); })).toBe(false);
  });
});

describe('saveZoebotAnswer', () => {
  it('says true only when the save worked', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await saveZoebotAnswer(async () => {})).toBe(true);
    expect(await saveZoebotAnswer(async () => { throw new Error('disk'); })).toBe(false);
  });
});

describe('handleReplyRoute', () => {
  it('says the answer was not saved when no store took it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(recordAnswer).mockRejectedValueOnce(new Error('disk'));
    const ctx = { chat: { id: 1 }, message: { message_id: 2, text: 'yes', reply_to_message: { message_id: 987654 } } };
    const r = await handleReplyRoute(ctx as unknown as Parameters<typeof handleReplyRoute>[0], {
      isFromZaal: true,
      messageIdToContext: new Map([[987654, { qid: 'q1' }]]),
    });
    expect(r).toMatchObject({ handled: true, id: 'q1', saved: false });
  });
});

/** index.ts boots the poller on import, so its wiring is checked in the source. */
describe('wiring in index.ts', () => {
  const src = readFileSync(join(__dirname, '..', 'index.ts'), 'utf8');
  const typed = src.slice(src.indexOf('  // ZOEBOT: Zaal'), src.indexOf('  // ZAAL BOTZ ops group: Zaal'));
  const vStart = src.indexOf('  // ZOEBOT voice:');
  const voice = src.slice(vStart, src.indexOf('  // ZAAL BOTZ group voice:', vStart));

  it('answers typed lines only from Zaal in ZOEBOT', () => {
    expect(typed).toContain('if (isZoebotChat(chatId) && isFromZaal(ctx)) {');
  });
  it('checks who is in the group before any private turn', () => {
    const check = typed.indexOf('zoebotIsPrivate(');
    expect(check).toBeGreaterThan(0);
    expect(typed.indexOf('handlePrivateMessage(')).toBeGreaterThan(check);
    expect(voice).toMatch(/if \(!\(await zoebotIsPrivate\([^\n]+\n[^\n]+\n\s+return;/);
  });
  it('puts the send gate outside the cap, so a moved message is not counted', () => {
    expect(src.indexOf('zoebotSendGate({')).toBeGreaterThan(src.indexOf('bot.api.config.use(groupSendCap.transformer)'));
  });
  it('matches a typed answer by the id Telegram knows, also when the ask went to the DM', () => {
    expect(src).toContain('setPendingType(telegramMessageId(ask.message_id)');
  });
  it('saves a tap before it says so', () => {
    for (const q of ['q', 'r']) {
      const save = src.indexOf(`recordAnswer(${q}.qid, ${q}.`);
      expect(save).toBeGreaterThan(0);
      expect(src.indexOf(`Answered (\${${q}.qid})`)).toBeGreaterThan(save);
    }
  });
  it('never says got it for a reply that was not saved', () => {
    expect(src.match(/handleReplyRoute\(ctx/g)?.length).toBe(3);
    expect(src.match(/(routed|result)\.saved [!=]== false/g)?.length).toBe(3);
  });
  it('closes a typed or spoken question in ZAAL BOTZ only once it is saved', () => {
    for (const kind of ['type', 'voice']) {
      const save = src.indexOf(`'zaalbotz-${kind}'`);
      expect(src.slice(save, save + 200)).toContain('if (saved) pendingTypeAnswers.close(chatId, awaitingQid);');
      expect(src.slice(save, save + 420)).toContain(': ZOEBOT_NOT_SAVED');
    }
  });
  it('uses the open question only through openQuestionFor', () => {
    expect(typed).toContain('openQuestionFor(');
    expect(voice).toContain('openQuestionFor(');
  });
  it('lets his voice notes through in ZOEBOT', () => {
    expect(src).toContain('voiceGate(ctx.chat.type, isFromZaal(ctx), isZaalBotzV || isZoebotV)');
  });
  it('unpins a question in the chat it was asked in', () => {
    expect(src.match(/unpinChatMessage\(ctx\.callbackQuery\.message\?\.chat\.id \?\? gid, pinnedMid\)/g)?.length).toBe(2);
    expect(src).not.toContain('unpinChatMessage(gid, pinnedMid)');
  });
});
