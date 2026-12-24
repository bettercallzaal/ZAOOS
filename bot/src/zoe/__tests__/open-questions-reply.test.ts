import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
import { forgetAll } from '../open-questions-calls';
import { runOpenQuestionsPass } from '../open-questions-run';
import { installSendBudget } from '../send-budget';

const CHAT = -1001234567890;
const KEYS = ['ZOE_OPEN_QUESTIONS', 'ZOE_QUIET', 'ZAAL_BOTZ_GROUP_ID'] as const;
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));

/** A bot whose sends go through the real send budget and night hold. */
const makeBot = () => {
  const sent: { id: number; text: string; opts: Record<string, unknown> }[] = [];
  const api = {
    sendMessage: vi.fn(async (_chat: number, text: string, opts: Record<string, unknown> = {}) => {
      sent.push({ id: 501 + sent.length, text, opts });
      return { message_id: 500 + sent.length };
    }),
    editMessageText: vi.fn(async () => true),
    pinChatMessage: vi.fn(async () => true),
    unpinChatMessage: vi.fn(async () => true),
  };
  const bot = { api };
  installSendBudget(bot as never);
  return { bot: bot as never as Parameters<typeof runOpenQuestionsPass>[0], sent, api };
};
const makeCtx = (messageId: number) => ({
  chat: { id: CHAT },
  callbackQuery: { message: { message_id: messageId, chat: { id: CHAT, type: 'supergroup' } } },
  message: { reply_to_message: { message_id: messageId } },
  api: { unpinChatMessage: vi.fn(async () => true) },
  answerCallbackQuery: vi.fn(async () => true),
  editMessageText: vi.fn(async () => true),
  reply: vi.fn(async () => ({ message_id: 900 })),
});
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
  forgetAll();
  const row = (qid: string) => JSON.stringify({ qid, what: `What ${qid}?`, onYes: 'x', pick: 'Yes.', priority: 'other', groupSafe: true });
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

const openFive = async () => {
  const b = makeBot();
  await runOpenQuestionsPass(b.bot);
  expect(b.sent).toHaveLength(5);
  return b;
};

describe('a tap on a question of the open set', () => {
  it('saves, says how many are left, takes the buttons off, and the next one joins at once', async () => {
    const b = await openFive();
    at('12:10');
    const ctx = makeCtx(501);
    const passes: Promise<void>[] = [];
    let savedBeforeEdit = 0;
    ctx.editMessageText.mockImplementation(async () => {
      savedBeforeEdit = (await readAnswers({ qid: 'a' })).length;
      return true;
    });
    expect(await handleOpenQuestionTap(ctx as never, tap('a'), () => void passes.push(runOpenQuestionsPass(b.bot)))).toBe(true);
    await Promise.all(passes);
    expect(savedBeforeEdit).toBe(1);
    expect(ctx.editMessageText).toHaveBeenCalledWith('Answered (a): yes\nSaved. 6 left.', { reply_markup: { inline_keyboard: [] } });
    expect(ctx.api.unpinChatMessage).toHaveBeenCalledWith(CHAT, 501);
    expect(ctx.reply).not.toHaveBeenCalled();
    expect(b.sent.at(-1)?.text).toContain('Grill: 5 open, 1 more after these');
    expect((await readOpenState()).open.map((o) => o.qid)).toEqual(['b', 'c', 'd', 'e', 'f']);
  });

  it('ten fast taps: all ten answers are saved and called saved, and the chat limit is never passed', async () => {
    const row = (i: number) => JSON.stringify({ qid: `k${i}`, what: `What ${i}?`, onYes: 'x', pick: 'Yes.', priority: 'other', groupSafe: true });
    writeFileSync(queuePath(), `${Array.from({ length: 14 }, (_, i) => row(i)).join('\n')}\n`);
    const b = await openFive();
    const start = Date.parse('2026-12-23T12:10:00-05:00');
    const edits = vi.fn(async () => true);
    const popups: string[] = [];
    const done = new Set<string>();
    let calls: number[] = [];
    b.api.editMessageText.mockImplementation(edits);
    for (let sec = 0; done.size < 10 && sec < 600; sec++) {
      vi.setSystemTime(start + sec * 1000);
      const before = b.sent.length + edits.mock.calls.length;
      if (sec % 60 === 0) await runOpenQuestionsPass(b.bot);
      const o = (await readOpenState()).open.find((x) => !done.has(x.qid));
      if (o) {
        const ctx = makeCtx(o.messageId);
        ctx.editMessageText.mockImplementation(edits);
        ctx.answerCallbackQuery.mockImplementation((async (p: { text: string }) => popups.push(p.text)) as never);
        const passes: Promise<void>[] = [];
        expect(await handleOpenQuestionTap(ctx as never, tap(o.qid), () => void passes.push(runOpenQuestionsPass(b.bot)))).toBe(true);
        await Promise.all(passes);
        done.add(o.qid);
      }
      calls = calls.concat(Array(b.sent.length + edits.mock.calls.length - before).fill(sec));
      expect(calls.filter((x) => x > sec - 60).length).toBeLessThanOrEqual(8);
    }
    expect((await readAnswers()).map((a) => a.qid).sort()).toEqual([...done].sort());
    expect(done.size).toBe(10);
    expect(popups).toEqual(Array.from({ length: 10 }, (_, i) => `Saved. ${13 - i} left.`));
  });

  it('with no call left the tap is saved and only the popup says so; a pass takes the buttons off later', async () => {
    const b = await openFive();
    for (let i = 0; i < 3; i++) await handleOpenQuestionTap(makeCtx(501 + i) as never, tap('abc'[i]), () => undefined);
    const ctx = makeCtx(504);
    await handleOpenQuestionTap(ctx as never, tap('d'), () => undefined);
    expect(ctx.editMessageText).not.toHaveBeenCalled();
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: 'Saved. 3 left.' });
    await runOpenQuestionsPass(b.bot);
    // Still up, so a second tap on it is his too, and must not reach the edit in index.ts.
    const again = makeCtx(504);
    expect(await handleOpenQuestionTap(again as never, tap('d'), () => undefined)).toBe(true);
    expect(again.editMessageText).not.toHaveBeenCalled();
    at('12:02');
    await runOpenQuestionsPass(b.bot);
    expect(b.api.editMessageText.mock.calls).toEqual([[CHAT, 504, 'Answered (d). Saved.', { reply_markup: { inline_keyboard: [] } }]]);
  });

  it.each(['restart', 'failed edit'])('%s right after the save: a pass takes the buttons and the pin off', async (what) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const b = await openFive();
    const ctx = makeCtx(501);
    if (what === 'failed edit') ctx.editMessageText.mockRejectedValue(new Error('network'));
    await handleOpenQuestionTap(ctx as never, tap('a'), () => undefined);
    if (what === 'restart') forgetAll();
    at('12:02');
    await runOpenQuestionsPass(b.bot);
    expect(b.api.editMessageText).toHaveBeenCalledWith(CHAT, 501, 'Answered (a). Saved.', { reply_markup: { inline_keyboard: [] } });
    expect(b.api.unpinChatMessage).toHaveBeenCalledWith(CHAT, 501);
    expect((await readOpenState()).closing).toEqual([]);
  });

  it('a second answer that did not save is not called saved because of the first', async () => {
    await openFive();
    await handleOpenQuestionReply(makeCtx(501) as never, 'yes', 'typed', vi.fn());
    expect((await answerReceipt('a', 'yes')).saved).toBe(true);
    expect(await answerReceipt('a', 'no, wait')).toEqual({ saved: false, text: 'Not saved. Please try again.' });
  });

  it('a failed save keeps the buttons and the pin, and says so', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await openFive();
    const ctx = makeCtx(501);
    const refill = vi.fn();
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
    expect(await handleOpenQuestionTap(ctx as never, tap('a', true), vi.fn())).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
    expect(ctx.editMessageText).not.toHaveBeenCalled();
    expect(ctx.reply).not.toHaveBeenCalled();
    expect(ctx.api.unpinChatMessage).not.toHaveBeenCalled();
    expect((await readOpenState()).open).toHaveLength(5);
  });

  it('any other question, and every question while the switch is off, falls through untouched', async () => {
    await openFive();
    const ctx = makeCtx(77);
    expect(await handleOpenQuestionTap(ctx as never, tap('other'), vi.fn())).toBe(false);
    expect(await handleOpenQuestionTap(ctx as never, tap('a'), vi.fn())).toBe(false);
    delete process.env.ZOE_OPEN_QUESTIONS;
    expect(await handleOpenQuestionTap(makeCtx(501) as never, tap('a'), vi.fn())).toBe(false);
    writeFileSync(statePath(), '{');
    expect(await handleOpenQuestionReply(makeCtx(501) as never, 'yes', 'typed', vi.fn())).toBe(false);
    expect(ctx.answerCallbackQuery).not.toHaveBeenCalled();
    expect(await readAnswers()).toEqual([]);
  });
});

describe('a reply to a question of the open set', () => {
  it.each([['typed', 'reply-thread'], ['voice', 'zaalbotz-voice']] as const)('%s: saved, counted, and the next pass takes the buttons off', async (how, sender) => {
    const b = await openFive();
    at('12:10');
    const ctx = makeCtx(501);
    const refill = vi.fn();
    expect(await handleOpenQuestionReply(ctx as never, 'yes, after Friday', how, refill)).toBe(true);
    expect((await readAnswers())[0]).toMatchObject({ qid: 'a', value: 'yes, after Friday', sender });
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringMatching(/Saved\. 6 left\.$/), {});
    expect(refill).toHaveBeenCalledTimes(1);
    await runOpenQuestionsPass(b.bot);
    expect(b.api.editMessageText).toHaveBeenCalledWith(CHAT, 501, 'Answered (a). Saved.', { reply_markup: { inline_keyboard: [] } });
    expect(b.sent).toHaveLength(6);
  });

  it('a failed save is not called saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await openFive();
    const ctx = makeCtx(501);
    const refill = vi.fn();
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
    expect(await handleOpenQuestionReply(makeCtx(77) as never, 'hello', 'typed', vi.fn())).toBe(false);
  });
});

describe('the pass with the real send budget', () => {
  it('in the night hold a refill after a tap really goes out, silent, and nothing does without a tap', async () => {
    process.env.ZOE_QUIET = '1';
    const b = await openFive();
    at('21:45');
    await runOpenQuestionsPass(b.bot);
    expect(b.sent).toHaveLength(5);
    await handleOpenQuestionTap(makeCtx(501) as never, tap('a'), () => undefined);
    await runOpenQuestionsPass(b.bot);
    expect(b.sent).toHaveLength(6);
    expect(b.sent[5].opts.disable_notification).toBe(true);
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
    const pass = '() => void runOpenQuestionsPass(bot)';
    expect(s).toContain(`  if (q) {\n    if (await handleOpenQuestionTap(ctx, q, ${pass})) return;\n`);
    expect(s).toContain(`if (isFromZaal(ctx) && (await handleOpenQuestionReply(ctx, text, 'typed', ${pass}))) return;`);
    expect(s).toContain(`if (isFromZaal(ctx) && (await handleOpenQuestionReply(ctx, transcript, 'voice', ${pass}))) return;`);
  });
  it('the scheduler runs a pass every minute', () => {
    expect(src('scheduler.ts')).toMatch(/'\* \* \* \* \*',\n\s+\(\) => runOpenQuestionsPass\(opts\.bot\)/);
  });
});
