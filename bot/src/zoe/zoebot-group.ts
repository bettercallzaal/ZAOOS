/**
 * ZOEBOT: Zaal's own group with ZOE, only the two of them in it (ORD-2535).
 *
 * In that group a typed line or a voice note from Zaal gets the same turn as in
 * his DM. That turn can use his private memory, so it runs only while the group
 * really holds two members. If someone is added, or Telegram cannot say how many
 * are there, ZOE does not answer from private memory. Button taps still save.
 */
import type { Transformer } from 'grammy';
import { groupIds } from './env';
import { MESSAGE_CREATING } from './group-reply-guard';

export const ZOEBOT_NOT_PRIVATE =
  'Someone else may be in this group, so I am not answering here. Buttons still work. Ask me in our DM.';

/** True only for the configured ZOEBOT group. False when none is configured, or when it is ZAAL BOTZ. */
export function isZoebotChat(chatId: number): boolean {
  const { zoebotGroup: id, zaalBotzGroup } = groupIds();
  return id !== 0 && id !== zaalBotzGroup && chatId === id;
}

/** True only when Telegram says the group holds at most Zaal and ZOE. */
export async function zoebotIsPrivate(memberCount: () => Promise<number>): Promise<boolean> {
  try {
    const n = await memberCount();
    return Number.isInteger(n) && n >= 1 && n <= 2;
  } catch {
    return false;
  }
}

export const ZOEBOT_NOT_SAVED = 'I could not save that answer. Please send it again.';

/** Runs the save and says whether it worked, so ZOE never says "got it" for a lost answer. */
export async function saveZoebotAnswer(save: () => Promise<unknown>): Promise<boolean> {
  try {
    await save();
    return true;
  } catch (e) {
    console.error('[zoe/zoebot] answer not saved:', (e as Error)?.message);
    return false;
  }
}

export const ZOEBOT_SAVED = 'Got your answer.';

/** Messages a real chat of Zaal's may get in a minute before the loop guard mutes it. */
export const ZOEBOT_MAX_PER_MINUTE = 20;

/**
 * The question an open "type my own" wait may take this message for. A reply to
 * some other message is not the answer to it. A topic's first message shows up as
 * a reply on every line in that topic, so it does not count as one.
 */
export function openQuestionFor(
  open: string | undefined,
  repliedTo: { forum_topic_created?: unknown } | undefined,
): string | undefined {
  return repliedTo && !repliedTo.forum_topic_created ? undefined : open;
}

/** Fixed lines that hold nothing private, so they may be shown to anyone in the group. */
const FIXED_LINES = new Set([ZOEBOT_NOT_PRIVATE, ZOEBOT_NOT_SAVED, ZOEBOT_SAVED]);
const TYPE_MY_OWN_PROMPT = /^Reply to this thread with your answer for "[\w.-]+"\.$/;
const QUESTION_DONE = /^(Answered|Answering) \([\w.-]+\)/;
const TEXT_EDITS = new Set(['editMessageText', 'editMessageCaption', 'editMessageMedia', 'editMessageChecklist']);

/**
 * Checks who is in ZOEBOT at the moment of every send, not when the turn began. A
 * turn can wait in the queue or run for minutes, and commands and finished work
 * post here too. When someone else may be there, a new message goes to his DM and
 * an edit of an old one is dropped.
 */
export function zoebotSendGate(opts: {
  dmChatId: () => number;
  memberCount: (chatId: number) => Promise<number>;
}): Transformer {
  return async (prev, method, payload, signal) => {
    const p = payload as Record<string, unknown>;
    const chatId = Number(p.chat_id);
    const creates = MESSAGE_CREATING.has(method) && method !== 'createForumTopic';
    if ((!creates && !TEXT_EDITS.has(method)) || !isZoebotChat(chatId)) return prev(method, payload, signal);
    const text = typeof p.text === 'string' ? p.text : '';
    if (creates ? FIXED_LINES.has(text) || TYPE_MY_OWN_PROMPT.test(text) : QUESTION_DONE.test(text)) {
      return prev(method, payload, signal);
    }
    if (await zoebotIsPrivate(() => opts.memberCount(chatId))) return prev(method, payload, signal);
    if (!creates) return { ok: true, result: true } as never;
    const { message_thread_id: _t, reply_parameters: _r, reply_to_message_id: _m, ...rest } = p;
    return prev(method, { ...rest, chat_id: opts.dmChatId() } as never, signal);
  };
}
