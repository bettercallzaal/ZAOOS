import { appendFileSync, chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// message-context.ts and memory.ts read ZOE_HOME once, at import, so it is set before the imports run.
const home = vi.hoisted(() => {
  const dir = `${process.env.TMPDIR ?? '/tmp'}/openq-reply-${process.pid}-${Date.now()}`;
  process.env.ZOE_HOME = dir;
  return dir;
});

import { readAnswers } from '../answers';
import { handleOpenQuestionReply, handleOpenQuestionTap } from '../open-question-tap';
import { answerReceipt, queuePath, readOpenState, statePath } from '../open-questions';
import { chatCircuitBreaker, readOnlyTransformer } from '../../bot-update-guards';
import { forgetCalls } from '../open-questions-calls';
import { runOpenQuestionsPass } from '../open-questions-run';
import { installSendBudget, resetSendBudgetForTest, runWithSendClass } from '../send-budget';

const CHAT = -1001234567890;
const KEYS = ['ZOE_OPEN_QUESTIONS', 'ZOE_QUIET', 'ZAAL_BOTZ_GROUP_ID', 'BOT_READ_ONLY', 'ZOE_DAILY_SEND_CAP'] as const;
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));

type Sent = { id: number; text: string; opts: Record<string, unknown> };
/** A bot with the real chat breaker and kill switch, and sends that also go through the real send budget and night hold. */
const makeBot = () => {
  const sent: Sent[] = [];
  const edits: [number, string, unknown][] = [];
  const breaker = chatCircuitBreaker();
  const killSwitch = readOnlyTransformer();
  const guarded = async (method: string, wire: () => unknown): Promise<unknown> => {
    const res = (await breaker(
      ((m: never, p: never) => killSwitch((async () => ({ ok: true, result: wire() })) as never, m, p)) as never,
      method as never,
      { chat_id: CHAT } as never,
    )) as
      | { ok: true; result: unknown }
      | { ok: false; description: string };
    if (!res.ok) throw new Error(res.description);
    return res.result;
  };
  const api = {
    sendMessage: vi.fn((_chat: number, text: string, opts: Record<string, unknown> = {}) =>
      guarded('sendMessage', () => {
        sent.push({ id: 501 + sent.length, text, opts });
        return { message_id: 500 + sent.length };
      }),
    ),
    editMessageText: vi.fn((_chat: number, id: number, text: string, opts: unknown) => guarded('editMessageText', () => edits.push([id, text, opts]))),
    pinChatMessage: vi.fn(async () => true),
    unpinChatMessage: vi.fn(async () => true),
  };
  const raw = api.sendMessage;
  const bot = { api };
  installSendBudget(bot as never);
  /** What ctx.reply does: grammY builds it a fresh api, with the breaker and without the send budget. */
  const reply = vi.fn((text: string, opts?: Record<string, unknown>) => raw(CHAT, text, opts));
  return { bot: bot as never as Parameters<typeof runOpenQuestionsPass>[0], sent, edits, api, reply };
};
const NO_BUTTONS = { reply_markup: { inline_keyboard: [] } };
const makeCtx = (messageId: number, reply: unknown = vi.fn(async () => ({ message_id: 900 }))) => ({
  chat: { id: CHAT },
  callbackQuery: { message: { message_id: messageId, chat: { id: CHAT, type: 'supergroup' } } },
  message: { reply_to_message: { message_id: messageId } },
  api: { unpinChatMessage: vi.fn(async () => true) },
  answerCallbackQuery: vi.fn(async (_p: { text: string }) => true),
  editMessageText: vi.fn(async () => true),
  reply: reply as ReturnType<typeof vi.fn>,
});
const none = async (): Promise<void> => undefined;
const at = (hhmm: string) => vi.setSystemTime(new Date(`2026-12-23T${hhmm}:00-05:00`));
const tap = (qid: string, isType = false) => ({ qid, value: isType ? '' : 'yes', isType });
/** Make every write under ZOE_HOME fail, or work again. */
const readOnly = (on: boolean): void => chmodSync(home, on ? 0o500 : 0o700);

beforeEach(() => {
  rmSync(home, { recursive: true, force: true });
  mkdirSync(home, { recursive: true });
  process.env.ZOE_OPEN_QUESTIONS = '1';
  process.env.ZAAL_BOTZ_GROUP_ID = String(CHAT);
  delete process.env.ZOE_QUIET;
  delete process.env.BOT_READ_ONLY;
  delete process.env.ZOE_DAILY_SEND_CAP;
  resetSendBudgetForTest();
  forgetCalls();
  writeFileSync(queuePath(), `${['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(row).join('\n')}\n`);
  vi.useFakeTimers({ toFake: ['Date'] });
  at('12:00');
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});
afterAll(() => rmSync(home, { recursive: true, force: true }));

const row = (qid: string) => JSON.stringify({ qid, what: `What ${qid}?`, onYes: 'x', pick: 'Yes.', priority: 'other', groupSafe: true });
const openFive = async (more: string[] = []) => {
  appendFileSync(queuePath(), more.map((q) => `${row(q)}\n`).join(''));
  const b = makeBot();
  await runOpenQuestionsPass(b.bot);
  at('12:02');
  await runOpenQuestionsPass(b.bot);
  expect(b.sent).toHaveLength(5);
  at('12:09');
  return b;
};

describe('a tap on a question of the open set', () => {
  it('saves, says how many are left, the next one joins at once, and then the buttons come off', async () => {
    const b = await openFive();
    const ctx = makeCtx(501);
    const passes: Promise<void>[] = [];
    expect(await handleOpenQuestionTap(ctx as never, tap('a'), async () => void passes.push(runOpenQuestionsPass(b.bot)))).toBe(true);
    await Promise.all(passes);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: 'Saved. 6 left.' });
    expect(ctx.api.unpinChatMessage).toHaveBeenCalledWith(CHAT, 501);
    expect(ctx.reply).not.toHaveBeenCalled();
    expect(b.sent.at(-1)?.text).toContain('Grill: 5 open, 1 more after these');
    expect((await readOpenState()).open.map((o) => o.qid)).toEqual(['b', 'c', 'd', 'e', 'f']);
    expect(b.edits).toEqual([[501, 'Answered (a): yes. Saved.', NO_BUTTONS]]);
  });

  it.each([['taps', 6], ['typed replies', 6], ['taps', 1]])('five fast %s, %i seconds apart: all saved, and her next three messages still go out', async (how, gap) => {
    const b = await openFive(['h', 'i', 'j', 'k', 'l']);
    const start = Date.now();
    for (let i = 0; i < 5; i++) {
      vi.setSystemTime(start + i * gap * 1000);
      const ctx = makeCtx(501 + i, b.reply);
      const refill = () => runOpenQuestionsPass(b.bot);
      if (how === 'taps') {
        const passes: Promise<void>[] = [];
        await handleOpenQuestionTap(ctx as never, tap('abcde'[i]), async () => void passes.push(refill()));
        await Promise.all(passes);
        expect(ctx.answerCallbackQuery.mock.calls[0][0].text).toMatch(/^Saved\. /);
      } else await handleOpenQuestionReply(ctx as never, 'yes', 'typed', refill);
    }
    expect((await readAnswers()).map((a) => a.qid)).toEqual(['a', 'b', 'c', 'd', 'e']);
    for (const text of ['one', 'two', 'three']) await b.reply(text);
    expect(b.sent.slice(-3).map((x) => x.text)).toEqual(['one', 'two', 'three']);
    // The breaker in this test is real: a few more and it refuses.
    await expect((async () => { for (let i = 0; i < 8; i++) await b.reply('more'); })()).rejects.toThrow(/circuit breaker open/);
  });

  it('a tap on an answered question whose buttons are still up is his too, and is saved', async () => {
    const b = await openFive();
    for (const i of [0, 1, 2]) {
      await handleOpenQuestionTap(makeCtx(501 + i) as never, tap('abc'[i]), none);
      await runOpenQuestionsPass(b.bot);
    }
    expect((await readOpenState()).closing.map((o) => o.qid)).toEqual(['b', 'c']);
    const ctx = makeCtx(503);
    expect(await handleOpenQuestionTap(ctx as never, { ...tap('c'), value: 'no' }, none)).toBe(true);
    expect((await readAnswers({ qid: 'c' })).at(-1)?.value).toBe('no');
    at('12:11');
    await runOpenQuestionsPass(b.bot);
    expect(b.edits.map((e) => e[1])).toEqual(['Answered (a): yes. Saved.', 'Answered (b): yes. Saved.', 'Answered (c): no. Saved.']);
    expect((await readOpenState()).closing).toEqual([]);
  });

  it.each(['restart', 'failed edit'])('%s right after the save: a later pass takes the buttons and the pin off', async (what) => {
    vi.spyOn(console, 'error').mockImplementation(none);
    const b = await openFive();
    await handleOpenQuestionTap(makeCtx(501) as never, tap('a'), none);
    if (what === 'restart') forgetCalls();
    else {
      b.api.editMessageText.mockRejectedValueOnce(new Error('network'));
      await runOpenQuestionsPass(b.bot);
      expect(b.edits).toEqual([]);
    }
    at('12:11');
    await runOpenQuestionsPass(b.bot);
    expect(b.edits).toEqual([[501, 'Answered (a): yes. Saved.', NO_BUTTONS]]);
    expect(b.api.unpinChatMessage).toHaveBeenCalledWith(CHAT, 501);
    expect((await readOpenState()).closing).toEqual([]);
  });

  it('a second answer that did not save is not called saved because of the first', async () => {
    await openFive();
    await handleOpenQuestionReply(makeCtx(501) as never, 'yes', 'typed', none);
    expect((await answerReceipt('a', 'yes')).saved).toBe(true);
    expect(await answerReceipt('a', 'no, wait')).toEqual({ saved: false, text: 'Not saved. Please try again.' });
  });

  it('a failed save keeps the buttons and the pin, and says so', async () => {
    vi.spyOn(console, 'error').mockImplementation(none);
    await openFive();
    const ctx = makeCtx(501);
    const refill = vi.fn(none);
    readOnly(true);
    try {
      expect(await handleOpenQuestionTap(ctx as never, tap('a'), refill)).toBe(true);
    } finally {
      readOnly(false);
    }
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: 'Not saved. Please try again.', show_alert: true });
    expect(ctx.editMessageText).not.toHaveBeenCalled();
    expect(ctx.api.unpinChatMessage).not.toHaveBeenCalled();
    expect(refill).not.toHaveBeenCalled();
  });

  it('"Type my own" keeps the text, the buttons and the pin, and sends nothing', async () => {
    await openFive();
    const ctx = makeCtx(501);
    expect(await handleOpenQuestionTap(ctx as never, tap('a', true), none)).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
    expect(ctx.editMessageText).not.toHaveBeenCalled();
    expect(ctx.reply).not.toHaveBeenCalled();
    expect(ctx.api.unpinChatMessage).not.toHaveBeenCalled();
    expect((await readOpenState()).open).toHaveLength(5);
  });

  it('any other question, and every question while the switch is off, falls through untouched', async () => {
    await openFive();
    const ctx = makeCtx(77);
    expect(await handleOpenQuestionTap(ctx as never, tap('other'), none)).toBe(false);
    expect(await handleOpenQuestionTap(ctx as never, tap('a'), none)).toBe(false);
    delete process.env.ZOE_OPEN_QUESTIONS;
    expect(await handleOpenQuestionTap(makeCtx(501) as never, tap('a'), none)).toBe(false);
    writeFileSync(statePath(), '{');
    expect(await handleOpenQuestionReply(makeCtx(501) as never, 'yes', 'typed', none)).toBe(false);
    expect(ctx.answerCallbackQuery).not.toHaveBeenCalled();
    expect(await readAnswers()).toEqual([]);
  });
});

describe('a reply to a question of the open set', () => {
  it.each([['typed', 'reply-thread'], ['voice', 'zaalbotz-voice']] as const)('%s: saved, counted, and the next pass takes the buttons off', async (how, sender) => {
    const b = await openFive();
    const ctx = makeCtx(501);
    const refill = vi.fn(none);
    expect(await handleOpenQuestionReply(ctx as never, 'yes, after Friday', how, refill)).toBe(true);
    expect((await readAnswers())[0]).toMatchObject({ qid: 'a', value: 'yes, after Friday', sender });
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringMatching(/Saved\. 6 left\.$/), {});
    expect(refill).toHaveBeenCalledTimes(1);
    await runOpenQuestionsPass(b.bot);
    expect(b.edits).toEqual([]); // the next question first, old buttons last
    at('12:11');
    await runOpenQuestionsPass(b.bot);
    expect(b.edits).toEqual([[501, 'Answered (a). Saved.', NO_BUTTONS]]);
    expect(b.sent).toHaveLength(6);
  });

  it('a failed save is not called saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(none);
    await openFive();
    const ctx = makeCtx(501);
    const refill = vi.fn(none);
    readOnly(true);
    try {
      expect(await handleOpenQuestionReply(ctx as never, 'yes', 'typed', refill)).toBe(true);
    } finally {
      readOnly(false);
    }
    expect(ctx.reply).toHaveBeenCalledWith('Not saved. Please try again.', {});
    expect(refill).not.toHaveBeenCalled();
  });

  it('a reply to anything else falls through', async () => {
    await openFive();
    expect(await handleOpenQuestionReply(makeCtx(77) as never, 'hello', 'typed', none)).toBe(false);
  });
});

describe('the pass with the real send budget', () => {
  it('in the night hold a refill after a tap really goes out, silent, and nothing does without a tap', async () => {
    process.env.ZOE_QUIET = '1';
    const b = await openFive();
    at('21:45');
    await runOpenQuestionsPass(b.bot);
    expect(b.sent).toHaveLength(5);
    await handleOpenQuestionTap(makeCtx(501) as never, tap('a'), none);
    await runOpenQuestionsPass(b.bot);
    expect(b.sent).toHaveLength(6);
    expect(b.sent[5].opts.disable_notification).toBe(true);
  });

  it('a day of reminders leaves the daily limit to her other messages; the questions still count', async () => {
    process.env.ZOE_DAILY_SEND_CAP = '6';
    const b = await openFive();
    for (let m = 12 * 60 + 17; m < 24 * 60; m += 30) {
      at(`${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`);
      await runOpenQuestionsPass(b.bot);
    }
    const reminders = b.sent.filter((x) => x.text.startsWith('Reminder')).length;
    expect(reminders).toBeGreaterThan(20);
    const status = (text: string) => runWithSendClass('status', () => b.bot.api.sendMessage(CHAT, text));
    await status('sixth of six');
    await status('one over');
    expect(b.sent.slice(5 + reminders).map((x) => x.text)).toEqual(['sixth of six']);
  });

  it('the night hold still keeps a reminder back', async () => {
    process.env.ZOE_QUIET = '1';
    const b = makeBot();
    at('23:00');
    await runWithSendClass('reminder', () => b.bot.api.sendMessage(CHAT, 'Reminder'));
    expect(b.sent).toEqual([]);
  });

  it('with BOT_READ_ONLY=1 a question stays unsent, and goes out once the switch is off', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    process.env.BOT_READ_ONLY = '1';
    const b = makeBot();
    await runOpenQuestionsPass(b.bot);
    expect(b.sent).toEqual([]);
    expect((await readOpenState()).open).toEqual([]);
    expect(quiet).toHaveBeenCalled();
    delete process.env.BOT_READ_ONLY;
    for (const t of ['12:15', '12:17']) {
      at(t);
      await runOpenQuestionsPass(b.bot);
    }
    expect((await readOpenState()).open.map((o) => o.qid)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(b.sent).toHaveLength(5);
  });

  it('with BOT_READ_ONLY=1 a reminder is not counted as sent either', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const b = await openFive();
    process.env.BOT_READ_ONLY = '1';
    at('12:20');
    await runOpenQuestionsPass(b.bot);
    expect((await readOpenState()).remindedMs).toBeNull();
    delete process.env.BOT_READ_ONLY;
    at('12:35');
    await runOpenQuestionsPass(b.bot);
    expect(b.sent.at(-1)?.text).toMatch(/^Reminder/);
  });

  it('does nothing while the switch is off', async () => {
    delete process.env.ZOE_OPEN_QUESTIONS;
    const b = makeBot();
    await runOpenQuestionsPass(b.bot);
    expect(b.sent).toEqual([]);
  });
});

describe('wiring', () => {
  const src = (f: string): string => readFileSync(join(__dirname, '..', f), 'utf8');
  it('index.ts asks the open set first on a tap, a reply and a voice reply, for Zaal only', () => {
    const s = src('index.ts');
    const pass = '() => runOpenQuestionsPass(bot)';
    expect(s).toContain(`  if (q) {\n    if (await handleOpenQuestionTap(ctx, q, ${pass})) return;\n`);
    expect(s).toContain(`if (isFromZaal(ctx) && (await handleOpenQuestionReply(ctx, text, 'typed', ${pass}))) return;`);
    expect(s).toContain(`if (isFromZaal(ctx) && (await handleOpenQuestionReply(ctx, transcript, 'voice', ${pass}))) return;`);
  });
  it('the scheduler runs a pass every minute', () => {
    expect(src('scheduler.ts')).toMatch(/'\* \* \* \* \*',\n\s+\(\) => runOpenQuestionsPass\(opts\.bot\)/);
  });
});
