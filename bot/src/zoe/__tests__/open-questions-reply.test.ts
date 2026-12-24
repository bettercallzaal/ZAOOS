import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

// message-context.ts reads ZOE_HOME once, at import, so it is set before the imports run.
const home = vi.hoisted(() => {
  const dir = `${process.env.TMPDIR ?? '/tmp'}/openq-reply-${process.pid}-${Date.now()}`;
  process.env.ZOE_HOME = dir;
  delete process.env.ZOE_QUIET;
  return dir;
});

import { readAnswers } from '../answers';
import { queuePath, readOpenState, runOpenQuestionsTick } from '../open-questions';
import { handleReplyRoute } from '../tg-interactions';
import { TypeAnswers } from '../type-answers';
import { handleTypeTap } from '../type-tap';

const CHAT = -1001234567890;
const deps = (at: string, sends: string[] = []) => ({
  chatId: CHAT,
  now: () => new Date(`2026-12-23T${at}:00-05:00`),
  send: async (text: string) => 500 + sends.push(text),
  close: async () => undefined,
  pin: async () => undefined,
  unpin: async () => undefined,
});
const tap = (messageId: number) => {
  const ctx = {
    callbackQuery: { message: { message_id: messageId, chat: { id: CHAT, type: 'supergroup' } } },
    api: { unpinChatMessage: vi.fn(async () => true) },
    answerCallbackQuery: vi.fn(async () => true),
    editMessageText: vi.fn(async () => true),
    reply: vi.fn(async () => ({ message_id: 900, chat: { id: CHAT } })),
  };
  return ctx;
};

beforeEach(() => {
  rmSync(home, { recursive: true, force: true });
  mkdirSync(home, { recursive: true });
  writeFileSync(queuePath(), `${JSON.stringify({ qid: 'a', what: 'What?', onYes: 'x', pick: 'Yes.', priority: 'other', groupSafe: true })}\n`);
});
afterAll(() => rmSync(home, { recursive: true, force: true }));

describe('a question of the open set in the real reply path', () => {
  it('a swipe reply in words is saved, and the question leaves the set', async () => {
    await runOpenQuestionsTick(deps('12:00'));
    const reply = { chat: { id: CHAT }, message: { text: 'yes, after Friday', reply_to_message: { message_id: 501 } } };
    expect(await handleReplyRoute(reply as never, { isFromZaal: true })).toMatchObject({ handled: true, id: 'a' });
    expect((await readAnswers())[0]).toMatchObject({ qid: 'a', value: 'yes, after Friday' });
    expect((await runOpenQuestionsTick(deps('12:05'))).answered).toEqual(['a']);
    expect((await readOpenState()).open).toEqual([]);
  });

  it('"Type my own" keeps the text, the buttons and the pin, and sends nothing', async () => {
    await runOpenQuestionsTick(deps('12:00'));
    const ctx = tap(501);
    await handleTypeTap(ctx as never, 'a', new TypeAnswers(), CHAT);
    expect(ctx.editMessageText).not.toHaveBeenCalled();
    expect(ctx.reply).not.toHaveBeenCalled();
    expect(ctx.api.unpinChatMessage).not.toHaveBeenCalled();
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
    expect((await readOpenState()).open).toHaveLength(1);
  });

  it('any other question still gets the prompt, as before', async () => {
    const ctx = tap(44);
    const waiting = new TypeAnswers();
    await handleTypeTap(ctx as never, 'other', waiting, CHAT);
    expect(waiting.get(CHAT, undefined)).toBe('other');
    expect(ctx.editMessageText).toHaveBeenCalledWith('Answering (other) - reply with your text.', { reply_markup: { inline_keyboard: [] } });
    expect(ctx.reply).toHaveBeenCalledTimes(1);
    expect(ctx.api.unpinChatMessage).toHaveBeenCalledWith(CHAT, 44);
  });

  it('the tap handler goes through handleTypeTap and unpins nothing before it', () => {
    const src = readFileSync(join(__dirname, '..', 'index.ts'), 'utf8');
    const from = src.indexOf('const q = parseQuestionCallback(');
    const at = src.indexOf('await handleTypeTap(ctx, q.qid, pendingTypeAnswers, gid);', from);
    expect(at).toBeGreaterThan(from);
    expect(src.slice(from, at)).not.toMatch(/unpinChatMessage|editMessageText/);
  });
});
