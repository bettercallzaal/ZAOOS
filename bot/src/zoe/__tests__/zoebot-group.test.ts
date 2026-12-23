// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGroupSendCap } from '../group-reply-guard';
import {
  ZOEBOT_MAX_PER_MINUTE,
  ZOEBOT_NOT_PRIVATE,
  isZoebotChat,
  openQuestionFor,
  saveZoebotAnswer,
  zoebotIsPrivate,
  zoebotSendGate,
} from '../zoebot-group';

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
    const prev = async (method: string, payload: Record<string, unknown>) => {
      sent.push({ method, payload });
      return { ok: true, result: { message_id: 5 } };
    };
    const t = zoebotSendGate({ dmChatId: () => DM, memberCount: async () => members() });
    const call = (method: string, payload: Record<string, unknown>) => t(prev as never, method as never, payload as never);
    return { sent, call };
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
  it('drops a private edit, and lets a finished question be marked', async () => {
    const g = gate(() => 3);
    await g.call('editMessageText', { chat_id: GROUP, message_id: 9, text: 'build log' });
    expect(g.sent).toHaveLength(0);
    await g.call('editMessageText', { chat_id: GROUP, message_id: 9, text: 'Answered (q1): Yes' });
    expect(g.sent).toHaveLength(1);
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
  it.each([[2, true], [1, true], [3, false], [0, false], [Number.NaN, false]])('%s members -> %s', async (n, want) => {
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
