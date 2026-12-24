/**
 * open-question-tap.ts - a tap on, or a reply to, a question of the open set
 * (open-questions.ts). index.ts asks this first; every other question falls
 * through to its own code.
 *
 * "Type my own" leaves the text, the buttons and the pin in place: in General
 * the next plain line is not taken as the answer, so a message without them
 * would be a dead end. The hint is a popup, which costs no message.
 *
 * An answer is saved first. Only then does the message say so and lose its
 * buttons. When it was not saved he is told, and the buttons stay. When the chat
 * has no call left (open-questions-calls.ts) only the popup says so, and a pass
 * takes the buttons off a little later.
 */
import type { Context } from 'grammy';
import { recordAnswer, tapScope } from './answers';
import { logSwallowed } from './log-swallowed';
import { getMessageContext } from './message-context';
import { answerReceipt, isOpenQuestion } from './open-questions';
import { markCleared, takeCalls } from './open-questions-calls';

/** True when this handled the tap. `refill` runs one pass, not awaited. */
export async function handleOpenQuestionTap(
  ctx: Context,
  q: { qid: string; value: string; isType: boolean },
  refill: () => void,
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
  if (takeCalls(1, 0, Date.now())) {
    await ctx
      .editMessageText(`Answered (${q.qid}): ${q.value}\n${receipt.text}`, { reply_markup: { inline_keyboard: [] } })
      .then(() => markCleared(msg.message_id), logSwallowed('editMessageText'));
  }
  await ctx.api.unpinChatMessage(msg.chat.id, msg.message_id).catch(logSwallowed('unpinChatMessage'));
  refill();
  return true;
}

/** The same for a reply in words or by voice. The caller has checked that it is
 *  Zaal's. The next pass takes the buttons off the question. */
export async function handleOpenQuestionReply(
  ctx: Context,
  text: string,
  how: 'typed' | 'voice',
  refill: () => void,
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
  // With no call left the question itself says so, once a pass has closed it.
  if (takeCalls(1, 0, Date.now())) {
    await ctx.reply(`${heard}${receipt.text}`, thread ? { message_thread_id: thread } : {}).catch(logSwallowed('reply'));
  }
  if (receipt.saved) refill();
  return true;
}
