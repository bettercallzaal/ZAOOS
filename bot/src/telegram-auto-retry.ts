/**
 * telegram-auto-retry.ts - one place that gives every grammY bot in this tree
 * the same Telegram 429 handling (ORD-1634).
 *
 * @grammyjs/auto-retry catches a Telegram "Too Many Requests" (429) reply, waits
 * the retry_after Telegram names, and sends the same call again. Both limits are
 * capped: a call is retried at most MAX_RETRY_ATTEMPTS times, and a retry_after
 * longer than MAX_DELAY_SECONDS is not waited out - the 429 is thrown to the
 * caller as before.
 *
 * ORDER MATTERS. grammY runs the transformer installed LAST first, so this must
 * be installed FIRST, right after the Bot is constructed, before installLoopGuards,
 * installUpdateGuards, installSendBudget or any other bot.api.config.use. Then it
 * sits innermost, next to the network, and every guard above it sees one logical
 * send:
 *   - the 3-a-minute group send cap counts the call once, before it reaches this
 *     layer; a retry is a repeat of an already admitted send, not a new one;
 *   - a muted chat never gets here (the cap returns a stub for it), so a retry
 *     cannot bypass the 10-minute mute;
 *   - BOT_READ_ONLY=1 resolves a stub above this layer and never reaches Telegram.
 * Installed after the guards, the retry would sit outside them and each retry
 * would pass through the cap again, spending the cap on one logical send.
 *
 * KNOWN RESIDUAL: a send the cap already admitted that then gets a 429 will retry
 * even if concurrent sends mute the chat during its wait. That is bounded to
 * already-admitted sends, 3 retries and 30 s each, and adds no new slot.
 */
import { autoRetry } from '@grammyjs/auto-retry';
import type { Bot, Context } from 'grammy';

export const MAX_RETRY_ATTEMPTS = 3;
export const MAX_DELAY_SECONDS = 30;

export function installTelegramAutoRetry<C extends Context>(bot: Bot<C>): void {
  bot.api.config.use(
    autoRetry({
      maxRetryAttempts: MAX_RETRY_ATTEMPTS,
      maxDelaySeconds: MAX_DELAY_SECONDS,
      // Only a 429 is retried. Network errors and 5xx retry on their own backoff,
      // which ignores both limits above, so they are thrown to the caller as before.
      rethrowHttpErrors: true,
      rethrowInternalServerErrors: true,
    }),
  );
}
