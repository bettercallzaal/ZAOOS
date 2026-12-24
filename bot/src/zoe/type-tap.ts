/**
 * type-tap.ts - what a tap on a question's "Type my own" button does.
 *
 * A question of the open set (open-questions.ts) keeps its text, its buttons and
 * its pin until an answer is saved: in General the next plain line is not taken
 * as the answer, so a message without them would be a dead end. The hint is a
 * popup, which costs no message. Every other question is replaced by a prompt.
 */
import type { Context } from 'grammy';
import { recordMessageContext } from './message-context';
import { isOpenQuestion } from './open-questions';
import { logSwallowed } from './log-swallowed';
import { topicOf, type TypeAnswers } from './type-answers';

export async function handleTypeTap(ctx: Context, qid: string, waiting: TypeAnswers, pinnedIn: number): Promise<void> {
  const msg = ctx.callbackQuery?.message;
  if (msg) waiting.open(msg.chat.id, topicOf(msg), qid);
  if (msg && (await isOpenQuestion(qid, msg.message_id))) {
    await ctx.answerCallbackQuery({ text: 'Reply to this question with your answer. It stays here until I have it.', show_alert: true });
    return;
  }
  if (msg) await ctx.api.unpinChatMessage(pinnedIn, msg.message_id).catch(logSwallowed('unpinChatMessage'));
  await ctx.answerCallbackQuery({ text: 'Reply with your answer.' });
  // Clear the buttons (like Post/Skip) so the question can't be re-tapped,
  // and show it's awaiting a typed reply.
  await ctx
    .editMessageText(`Answering (${qid}) - reply with your text.`, { reply_markup: { inline_keyboard: [] } })
    .catch(logSwallowed('editMessageText'));
  const replyMsg = await ctx
    .reply(`Reply to this thread with your answer for "${qid}".`, msg?.message_thread_id ? { message_thread_id: msg.message_thread_id } : {})
    .catch(() => undefined);
  // Also record the reply message ID so if Zaal replies to this message, we know the context
  if (replyMsg?.message_id) {
    await recordMessageContext(replyMsg.message_id, { chatId: replyMsg.chat.id, qid }).catch((err) => {
      console.error('[zoe/type-tap] failed to record reply message context:', err);
    });
  }
}
