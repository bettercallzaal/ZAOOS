// @vitest-environment node
// ORD-1634: Telegram 429 retry, and how it sits under the group send cap and mute.

import { Bot, GrammyError } from 'grammy';
import type { UserFromGetMe } from 'grammy/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installLoopGuards } from '../bot-update-guards';
import { installTelegramAutoRetry, MAX_RETRY_ATTEMPTS } from '../telegram-auto-retry';

const ME = { id: 1, is_bot: true, username: 'zaoclaw_bot', first_name: 'ZOE' } as UserFromGetMe;
const GROUP = -1001;

function ok(body: unknown): Response {
  return new Response(JSON.stringify({ ok: true, result: body }), { status: 200 });
}
function tooMany(retryAfter: number): Response {
  return new Response(
    JSON.stringify({
      ok: false,
      error_code: 429,
      description: `Too Many Requests: retry after ${retryAfter}`,
      parameters: { retry_after: retryAfter },
    }),
    { status: 429 },
  );
}

/** A bot whose network is `responses`, one per HTTP call; the last repeats. */
function makeBot(responses: Array<() => Response>) {
  const fetchFn = vi.fn(async () => {
    const i = Math.min(fetchFn.mock.calls.length - 1, responses.length - 1);
    return responses[i]();
  });
  const bot = new Bot('123:test-token-not-real', {
    botInfo: ME,
    client: { fetch: fetchFn as never },
  });
  return { bot, fetchFn };
}
const sent = (m: ReturnType<typeof makeBot>['fetchFn']) => m.mock.calls.length;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('installTelegramAutoRetry', () => {
  it('waits retry_after on a 429, retries, and then succeeds', async () => {
    const { bot, fetchFn } = makeBot([() => tooMany(2), () => ok({ message_id: 7 })]);
    installTelegramAutoRetry(bot);
    const p = bot.api.sendMessage(42, 'hi');
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent(fetchFn)).toBe(1); // still waiting out retry_after: 2
    await vi.advanceTimersByTimeAsync(1500);
    await expect(p).resolves.toMatchObject({ message_id: 7 });
    expect(sent(fetchFn)).toBe(2);
  });

  it('stops at the attempt cap and throws the 429', async () => {
    const { bot, fetchFn } = makeBot([() => tooMany(1)]);
    installTelegramAutoRetry(bot);
    const p = bot.api.sendMessage(42, 'hi').catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(60_000);
    const err = await p;
    expect(err).toBeInstanceOf(GrammyError);
    expect((err as GrammyError).error_code).toBe(429);
    expect(sent(fetchFn)).toBe(1 + MAX_RETRY_ATTEMPTS);
  });

  it('does not wait out a retry_after above the delay cap', async () => {
    const { bot, fetchFn } = makeBot([() => tooMany(600), () => ok({ message_id: 1 })]);
    installTelegramAutoRetry(bot);
    const p = bot.api.sendMessage(42, 'hi').catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await p).toBeInstanceOf(GrammyError);
    expect(sent(fetchFn)).toBe(1);
  });

  describe('under the loop guards (retry must sit below the cap and the mute)', () => {
    function guarded(responses: Array<() => Response>) {
      const made = makeBot(responses);
      installTelegramAutoRetry(made.bot); // first, as every bot does
      const onTrip = vi.fn();
      installLoopGuards(made.bot, { opsChatId: () => 0, onTrip, cooldownMs: 0, env: {} });
      return { ...made, onTrip };
    }

    it('a retried send counts once against the 3-a-minute cap', async () => {
      // Send 1 gets a 429 then succeeds (2 HTTP calls); sends 2 and 3 succeed.
      const { bot, fetchFn, onTrip } = guarded([() => tooMany(1), () => ok({ message_id: 1 })]);
      const p1 = bot.api.sendMessage(GROUP, 'one');
      await vi.advanceTimersByTimeAsync(2000);
      await p1;
      await bot.api.sendMessage(GROUP, 'two');
      await bot.api.sendMessage(GROUP, 'three');
      expect(onTrip).not.toHaveBeenCalled(); // 3 logical sends, 4 HTTP calls: the cap is not tripped
      expect(sent(fetchFn)).toBe(4);
      // The 4th logical send is the one the cap stops, with no HTTP call at all.
      const before = sent(fetchFn);
      const r = await bot.api.sendMessage(GROUP, 'four');
      expect(r.message_id).toBe(0);
      expect(sent(fetchFn)).toBe(before);
      expect(onTrip).toHaveBeenCalledTimes(1);
    });

    it('a muted chat is never retried into: the cap answers before the network', async () => {
      const { bot, fetchFn } = guarded([() => ok({ message_id: 1 })]);
      for (const t of ['a', 'b', 'c', 'd']) await bot.api.sendMessage(GROUP, t); // 4th trips the mute
      const before = sent(fetchFn);
      await bot.api.sendMessage(GROUP, 'while muted');
      expect(sent(fetchFn)).toBe(before);
    });

    it('a send that keeps getting 429 makes at most 1 + cap calls and one cap slot', async () => {
      const { bot, fetchFn, onTrip } = guarded([() => tooMany(1)]);
      const p = bot.api.sendMessage(GROUP, 'x').catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await p).toBeInstanceOf(GrammyError);
      expect(sent(fetchFn)).toBe(1 + MAX_RETRY_ATTEMPTS);
      expect(onTrip).not.toHaveBeenCalled();
    });
  });
});
