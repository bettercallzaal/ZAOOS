/**
 * open-question-tap.ts - a tap on, or a reply to, a question of the open set
 * (open-questions.ts). index.ts asks this first; every other question falls
 * through to its own code.
 *
 * "Type my own" leaves the text, the buttons and the pin in place: in General
 * the next plain line is not taken as the answer, so a message without them
 * would be a dead end. The hint is a popup, which costs no message.
 *
 * An answer is saved first, and only then called saved. When it was not saved he
 * is told, and the question stays open. A tap makes no send or edit of its own:
 * the popup answers him, and the pass right after it sends the next question
 * first and then takes the buttons off this one (open-questions-calls.ts).
 */
import type { Context } from 'grammy';
import { recordAnswer, tapScope } from './answers';
import { logSwallowed } from './log-swallowed';
import { getMessageContext } from './message-context';
import { answerReceipt, isOpenQuestion } from './open-questions';
import { takeCalls } from './open-questions-calls';

/** True when this handled the tap. `refill` runs one pass and never throws. */
export async function handleOpenQuestionTap(
  ctx: Context,
  q: { qid: string; value: string; isType: boolean },
  refill: () => Promise<void>,
): Promise<boolean> {
  const msg = ctx.callbackQuery?.message;
  if (!msg || !(await isOpenQuestion(q.qid, msg.message_id))) return false;
  if (q.isType) {
    await ctx.answerCallbackQuery({ text: 'Reply to this question with your answer. It stays here until I have it.', show_alert: true });
    return true;
  }
  await recordAnswer(q.qid, q.value, 'zaalbotz-btn', tapScope(msg.chat), { messageId: msg.message_id }).catch((e) =>
    console.error('[zoe/open-question-tap] answer not saved:', (e as Error)?.message),
  );
  // Read back from the file, so "Saved" is never only a hope.
  const receipt = await answerReceipt(q.qid, q.value);
  if (!receipt.saved) {
    await ctx.answerCallbackQuery({ text: receipt.text, show_alert: true });
    return true;
  }
  await ctx.answerCallbackQuery({ text: receipt.text }).catch(logSwallowed('answerCallbackQuery'));
  await ctx.api.unpinChatMessage(msg.chat.id, msg.message_id).catch(logSwallowed('unpinChatMessage'));
  void refill();
  return true;
}

/** The same for a reply in words or by voice. The caller has checked that it is
 *  Zaal's. The next pass takes the buttons off the question. */
export async function handleOpenQuestionReply(
  ctx: Context,
  text: string,
  how: 'typed' | 'voice',
  refill: () => Promise<void>,
): Promise<boolean> {
  const repliedTo = ctx.message?.reply_to_message?.message_id;
  const chatId = ctx.chat?.id;
  if (!repliedTo || !chatId || !text.trim()) return false;
  const qid = (await getMessageContext(repliedTo, chatId))?.qid;
  if (!qid || !(await isOpenQuestion(qid))) return false;
  await recordAnswer(qid, text, how === 'voice' ? 'zaalbotz-voice' : 'reply-thread', String(chatId)).catch((e) =>
    console.error('[zoe/open-question-tap] answer not saved:', (e as Error)?.message),
  );
  const receipt = await answerReceipt(qid, text);
  const heard = how === 'voice' ? `Heard: "${text.slice(0, 200)}"\n` : '';
  const thread = ctx.message?.message_thread_id;
  // The next question first. With no call left there is no thank-you, and the
  // question itself says so once a pass has closed it.
  if (receipt.saved) await refill();
  if (takeCalls(1, 'thanks', Date.now())) {
    await ctx.reply(`${heard}${receipt.text}`, thread ? { message_thread_id: thread } : {}).catch(logSwallowed('reply'));
  }
  return true;
}
