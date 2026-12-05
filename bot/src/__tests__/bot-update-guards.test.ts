// @vitest-environment node

import { Bot, Composer, Context } from 'grammy';
import type { Api, RawApi } from 'grammy';
import type { UserFromGetMe } from 'grammy/types';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createReplyDepthTracker,
  createSeenCache,
  dedupeMessages,
  dropSenderChatViaBot,
  installLoopGuards,
  isReadOnly,
  readOnlyTransformer,
  userCooldown,
} from '../bot-update-guards';

const logs = vi.hoisted(() => ({ log: vi.fn() }));
beforeEach(() => {
  logs.log.mockClear();
  vi.spyOn(console, 'log').mockImplementation(logs.log);
});

const ME = { id: 1, is_bot: true, username: 'zaoclaw_bot', first_name: 'ZOE' } as UserFromGetMe;
const GROUP = { id: -1001, type: 'supergroup', title: 'Third party' };
const HUMAN = { id: 42, is_bot: false, first_name: 'Ana' };

function ctxFor(message: Record<string, unknown>, updateId = 1): Context {
  const update = {
    update_id: updateId,
    message: { message_id: 10, date: 0, chat: GROUP, from: HUMAN, text: 'hi', ...message },
  };
  return new Context(update as never, {} as Api<RawApi>, ME);
}

/** Runs one middleware in front of a handler and says whether the handler ran. */
async function reaches(mw: (c: Context, n: () => Promise<void>) => Promise<void>, ctx: Context) {
  const handler = vi.fn();
  await mw(ctx, async () => {
    handler();
  });
  return handler.mock.calls.length === 1;
}

describe('dropSenderChatViaBot', () => {
  it('blocks a message carrying sender_chat, even the group itself (anonymous admin)', async () => {
    const mw = dropSenderChatViaBot();
    expect(await reaches(mw, ctxFor({ sender_chat: { id: -999 } }))).toBe(false);
    expect(await reaches(mw, ctxFor({ sender_chat: { id: GROUP.id } }))).toBe(false);
  });
  it('blocks a message carrying via_bot', async () => {
    expect(await reaches(dropSenderChatViaBot(), ctxFor({ via_bot: { id: 5, is_bot: true } }))).toBe(false);
  });
  it('allows an ordinary human message', async () => {
    expect(await reaches(dropSenderChatViaBot(), ctxFor({}))).toBe(true);
  });
});

describe('dedupe', () => {
  it('blocks the same (chat_id, message_id) twice, allows another message id', async () => {
    const mw = dedupeMessages();
    expect(await reaches(mw, ctxFor({ message_id: 7 }, 1))).toBe(true);
    expect(await reaches(mw, ctxFor({ message_id: 7 }, 2))).toBe(false);
    expect(await reaches(mw, ctxFor({ message_id: 8 }, 3))).toBe(true);
  });
  it('lets the same key through again once the TTL has passed', () => {
    let t = 0;
    const c = createSeenCache({ ttlMs: 1000, now: () => t });
    expect(c.firstSight('a')).toBe(true);
    t = 500;
    expect(c.firstSight('a')).toBe(false);
    t = 1600;
    expect(c.firstSight('a')).toBe(true);
  });
  it('evicts the oldest key past the size cap', () => {
    const c = createSeenCache({ max: 2 });
    c.firstSight('a');
    c.firstSight('b');
    c.firstSight('c');
    expect(c.firstSight('a')).toBe(true);
  });
});

describe('userCooldown', () => {
  const addressed = { text: '@zaoclaw_bot status' };
  it('blocks a second addressed message from the same user inside the cooldown', async () => {
    let t = 0;
    const mw = userCooldown({ cooldownMs: 15_000, now: () => t });
    expect(await reaches(mw, ctxFor(addressed))).toBe(true);
    t = 5000;
    expect(await reaches(mw, ctxFor(addressed))).toBe(false);
  });
  it('allows it again after the cooldown, and allows a different user', async () => {
    let t = 0;
    const mw = userCooldown({ cooldownMs: 15_000, now: () => t });
    await reaches(mw, ctxFor(addressed));
    expect(await reaches(mw, ctxFor({ ...addressed, from: { ...HUMAN, id: 43 } }))).toBe(true);
    t = 16_000;
    expect(await reaches(mw, ctxFor(addressed))).toBe(true);
  });
  it('does not count unaddressed group chatter, private chats, or exempt users', async () => {
    const t = 0;
    const mw = userCooldown({ cooldownMs: 15_000, now: () => t, exemptIds: () => [42] });
    expect(await reaches(mw, ctxFor({ text: 'just talking' }))).toBe(true);
    expect(await reaches(mw, ctxFor({ text: 'just talking' }))).toBe(true);
    expect(await reaches(mw, ctxFor(addressed))).toBe(true);
    expect(await reaches(mw, ctxFor(addressed))).toBe(true); // exempt
    const mw2 = userCooldown({ cooldownMs: 15_000, now: () => t });
    const dm = { chat: { id: 42, type: 'private' }, ...addressed };
    expect(await reaches(mw2, ctxFor(dm))).toBe(true);
    expect(await reaches(mw2, ctxFor(dm))).toBe(true);
  });
  it('counts a reply to the bot and a slash command as addressed', async () => {
    const mw = userCooldown({ cooldownMs: 15_000, now: () => 0 });
    const reply = { text: 'ok', reply_to_message: { message_id: 3, from: { id: 1, is_bot: true } } };
    expect(await reaches(mw, ctxFor(reply))).toBe(true);
    expect(await reaches(mw, ctxFor(reply))).toBe(false);
    expect(await reaches(mw, ctxFor({ text: '/ask hi', from: { ...HUMAN, id: 50 } }))).toBe(true);
    expect(await reaches(mw, ctxFor({ text: '/ask hi', from: { ...HUMAN, id: 50 } }))).toBe(false);
  });
  it('cooldownMs 0 turns it off', async () => {
    const mw = userCooldown({ cooldownMs: 0 });
    expect(await reaches(mw, ctxFor(addressed))).toBe(true);
    expect(await reaches(mw, ctxFor(addressed))).toBe(true);
  });
});

describe('reply depth counter', () => {
  it('counts depth across turns and blocks past the cap, allows below it', async () => {
    const d = createReplyDepthTracker(3);
    // Each message replies to the previous one, parent payload shows only one level.
    let allowed = 0;
    for (let id = 11; id <= 15; id++) {
      const ok = await reaches(d.middleware, ctxFor({ message_id: id, reply_to_message: { message_id: id - 1 } }));
      if (ok) allowed++;
    }
    expect(allowed).toBe(3);
    expect(d.depthOf(GROUP.id, 14)).toBe(4);
  });
  it('lets a message with no parent through, and a fresh chain starts over', async () => {
    const d = createReplyDepthTracker(1);
    expect(await reaches(d.middleware, ctxFor({ message_id: 20 }))).toBe(true);
    expect(await reaches(d.middleware, ctxFor({ message_id: 21, reply_to_message: { message_id: 20 } }))).toBe(true);
    expect(await reaches(d.middleware, ctxFor({ message_id: 22, reply_to_message: { message_id: 21 } }))).toBe(false);
  });
  it('records the depth of our own outbound replies, so the next inbound reply counts them', async () => {
    const d = createReplyDepthTracker(2);
    const prev = vi.fn(async () => ({ ok: true, result: { message_id: 501 } }));
    await d.transformer(prev as never, 'sendMessage', {
      chat_id: GROUP.id,
      text: 'x',
      reply_parameters: { message_id: 30 },
    } as never);
    expect(d.depthOf(GROUP.id, 501)).toBe(1);
    // A human replies to our reply (depth 2), then to that (depth 3: over the cap of 2).
    expect(await reaches(d.middleware, ctxFor({ message_id: 31, reply_to_message: { message_id: 501 } }))).toBe(true);
    expect(await reaches(d.middleware, ctxFor({ message_id: 32, reply_to_message: { message_id: 31 } }))).toBe(false);
  });
});

describe('BOT_READ_ONLY kill switch', () => {
  it('compares to the string 1 exactly', () => {
    expect(isReadOnly({ BOT_READ_ONLY: '1' })).toBe(true);
    for (const v of ['true', 'yes', '0', '', ' 1', '1 ']) expect(isReadOnly({ BOT_READ_ONLY: v })).toBe(false);
    expect(isReadOnly({})).toBe(false);
  });
  it('sends nothing when set: the real call is never made, a stub resolves', async () => {
    const prev = vi.fn(async () => ({ ok: true, result: { message_id: 9 } }));
    const t = readOnlyTransformer({ BOT_READ_ONLY: '1' });
    const res = await t(prev as never, 'sendMessage', { chat_id: 42, text: 'hi' } as never);
    expect(prev).not.toHaveBeenCalled();
    expect(res).toMatchObject({ ok: true, result: { message_id: 0 } });
    await t(prev as never, 'editMessageText', { chat_id: 42, message_id: 5, text: 'x' } as never);
    expect(prev).not.toHaveBeenCalled();
  });
  it('passes every send through when unset, and passes reads (getUpdates) even when set', async () => {
    const prev = vi.fn(async () => ({ ok: true, result: { message_id: 9 } }));
    await readOnlyTransformer({})(prev as never, 'sendMessage', { chat_id: 42, text: 'hi' } as never);
    expect(prev).toHaveBeenCalledTimes(1);
    await readOnlyTransformer({ BOT_READ_ONLY: '1' })(prev as never, 'getUpdates', {} as never);
    expect(prev).toHaveBeenCalledTimes(2);
  });
});

describe('installLoopGuards on a real Bot (no polling)', () => {
  function build(env: NodeJS.ProcessEnv = {}) {
    const bot = new Bot('123:test-token-not-real');
    const tripped = vi.fn();
    // The transport stand-in goes in first: the last transformer installed runs first.
    const sent = vi.fn(async (_payload: unknown) => ({ ok: true, result: { message_id: 1 } }));
    bot.api.config.use(async (_prev, method, payload) => {
      if (method === 'sendMessage') return (await sent(payload)) as never;
      return { ok: true, result: true } as never;
    });
    installLoopGuards(bot, { env, opsChatId: () => 0, onTrip: tripped });
    return { bot, tripped, sent };
  }
  it('caps group sends at 3 a minute and trips once; private chats are untouched', async () => {
    const { bot, tripped, sent } = build();
    for (let i = 0; i < 5; i++) await bot.api.sendMessage(-1001, `m${i}`);
    expect(sent).toHaveBeenCalledTimes(3);
    expect(tripped).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 5; i++) await bot.api.sendMessage(42, `dm${i}`);
    expect(sent).toHaveBeenCalledTimes(8);
  });
  it('sends nothing at all with BOT_READ_ONLY=1, not even to a private chat', async () => {
    const { bot, sent } = build({ BOT_READ_ONLY: '1' });
    await bot.api.sendMessage(42, 'hi');
    await bot.api.sendMessage(-1001, 'hi');
    expect(sent).not.toHaveBeenCalled();
  });
});

describe('wiring: every file that builds a grammy Bot installs the loop guards', () => {
  // Reads source, never imports: each of these is a poller entrypoint.
  const SRC = dirname(fileURLToPath(new URL('.', import.meta.url)));
  function tsFiles(dir: string): string[] {
    const out: string[] = [];
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === '__tests__') continue;
      const full = join(dir, e.name);
      if (e.isDirectory()) out.push(...tsFiles(full));
      else if (e.name.endsWith('.ts')) out.push(full);
    }
    return out;
  }
  const botFiles = tsFiles(SRC).filter((f) => /\bnew\s+Bot\s*(<[^>]*>)?\s*\(/.test(readFileSync(f, 'utf8')));

  it('finds the bot entrypoints at all, so an empty scan cannot pass', () => {
    expect(botFiles.length).toBeGreaterThanOrEqual(4);
  });
  it('has botLoopGuard and the update guards in each', () => {
    const missing = botFiles
      .filter((f) => {
        const s = readFileSync(f, 'utf8');
        const loop = s.includes('installLoopGuards(') || s.includes('botLoopGuard(');
        const upd = s.includes('installLoopGuards(') || s.includes('installUpdateGuards(');
        return !(loop && upd);
      })
      .map((f) => relative(SRC, f));
    expect(missing).toEqual([]);
  });
  it('a Composer with no guard would let the loop input through (control)', async () => {
    const root = new Composer<Context>();
    const handler = vi.fn();
    root.on('message:text', async () => handler());
    await root.middleware()(ctxFor({ sender_chat: { id: -999 } }), async () => {});
    expect(handler).toHaveBeenCalled();
  });
});
