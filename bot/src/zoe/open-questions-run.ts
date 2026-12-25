/**
 * open-questions-run.ts - one pass of the open questions with the real bot.
 * The scheduler runs it every minute, and index.ts right after an answer, so
 * the next question joins without waiting for the minute. Two at once cannot
 * happen: the second one finds the lock taken and leaves the work to the next.
 */
import { join } from 'node:path';
import type { Bot } from 'grammy';
import { featureRan } from './feature-ran';
import { openQuestionsEnabled, runOpenQuestionsTick } from './open-questions';
import { assertSendDelivered, runWithSendClass } from './send-budget';
import { withTickLock } from './tick-lock';
import { groupIds } from './env';
import { ZOE_PATHS } from './memory';

/** Never throws: both callers have nothing to do about a failure. */
export async function runOpenQuestionsPass(bot: Pick<Bot, 'api'>): Promise<void> {
  if (!openQuestionsEnabled()) return;
  const gid = groupIds().zaalBotzGroup;
  if (!gid) return;
  try {
    const lock = await withTickLock(join(ZOE_PATHS.home, 'open-questions.tick.lock'), () =>
      runOpenQuestionsTick({
        chatId: gid,
        send: (text, o, cls) =>
          runWithSendClass(cls, async () => {
            const { message_id: id } = assertSendDelivered(await bot.api.sendMessage(gid, text, o as never));
            // BOT_READ_ONLY=1 and the group send cap resolve with id 0: nobody saw it, so it stays unsent.
            if (!id) throw new Error('the message was suppressed, it never reached Telegram');
            return id;
          }),
        close: async (mid, text) => {
          await bot.api.editMessageText(gid, mid, text, { reply_markup: { inline_keyboard: [] } }).catch((e: Error) => {
            // Deleted, or closed by a tick that died before it saved: it has no buttons, so it is closed.
            if (!/message to edit not found|message is not modified/i.test(e.message)) throw e;
          });
        },
        pin: async (mid) => {
          await bot.api
            .pinChatMessage(gid, mid, { disable_notification: true })
            .catch((e) => console.warn('[zoe/open-questions] pin failed:', (e as Error).message));
        },
        unpin: async (mid) => {
          await bot.api
            .unpinChatMessage(gid, mid)
            .catch((e) => console.warn('[zoe/open-questions] unpin failed:', (e as Error).message));
        },
      }),
    );
    if (!lock.ran) return;
    const r = lock.value;
    if (r.action === 'answers-unread') console.error('[zoe/open-questions] answers.jsonl reads empty, nothing sent');
    if (r.sent.length || r.reminded) {
      const what = `sent ${r.sent.length}, answered ${r.answered.length}, reminded ${r.reminded}`;
      console.log(`[zoe/open-questions] ${what}`);
      featureRan('open-questions', what);
    }
  } catch (err) {
    console.error('[zoe/open-questions] pass failed, next try in 15 minutes:', (err as Error).message);
  }
}
