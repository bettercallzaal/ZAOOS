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
/** A question's own state line. The answer after it may be private, so only this part is shown. */
const QUESTION_STATE = /^(Answered|Answering) \([\w.-]+\)/;

/** Anything that puts new words in a chat. By name, so a new Telegram method is covered too. */
const creates = (method: string) => /^(send|copy|forward)/.test(method) && method !== 'sendChatAction';
/** Anything that changes the words of an old message. Changing only its buttons is not that. */
const rewrites = (method: string) => /^editMessage/.test(method) && method !== 'editMessageReplyMarkup';
const FOLLOWS = new Set(['editMessageReplyMarkup', 'deleteMessage', 'pinChatMessage', 'unpinChatMessage']);
const MAX_MOVED = 200;

/** An edited text or caption as a new message, or undefined when it is neither. */
function asNewMessage(method: string, p: Record<string, unknown>): Record<string, unknown> | undefined {
  const { text, caption, parse_mode, entities, caption_entities, link_preview_options, reply_markup } = p;
  const words = method === 'editMessageText' ? text : method === 'editMessageCaption' ? caption : undefined;
  if (typeof words !== 'string' || !words) return undefined;
  const all = { text: words, parse_mode, entities: entities ?? caption_entities, link_preview_options, reply_markup };
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined));
}

/**
 * Checks who is in ZOEBOT at the moment of every send, not when the turn began. A
 * turn can wait in the queue or run for minutes, and commands and finished work
 * post here too. When someone else may be there, new words go to his DM instead.
 * An edit goes there as a message of its own, and later edits of the same message
 * follow it, so a build's last line is never lost.
 */
export function zoebotSendGate(opts: {
  dmChatId: () => number;
  memberCount: (chatId: number) => Promise<number>;
}): Transformer {
  /** Message id the caller holds -> the id of that message in his DM. */
  const moved = new Map<number, number>();
  const remember = (held: number, inDm: number) => {
    moved.delete(held);
    moved.set(held, inDm);
    if (moved.size > MAX_MOVED) moved.delete(moved.keys().next().value as number);
  };
  const idsOf = (res: unknown): number[] => {
    const r = (res as { result?: unknown }).result;
    return (Array.isArray(r) ? r : [r]).map((m) => Number((m as { message_id?: unknown })?.message_id)).filter((n) => n > 0);
  };
  return async (prev, method, payload, signal) => {
    const p = payload as Record<string, unknown>;
    const chatId = Number(p.chat_id);
    if (!isZoebotChat(chatId)) return prev(method, payload, signal);
    const isPrivate = () => zoebotIsPrivate(() => opts.memberCount(chatId));

    if (creates(method)) {
      const text = typeof p.text === 'string' ? p.text : '';
      const stays = FIXED_LINES.has(text) || TYPE_MY_OWN_PROMPT.test(text) || (await isPrivate());
      const { message_thread_id: _t, reply_parameters: _r, reply_to_message_id: _m, ...rest } = p;
      const res = await prev(method, (stays ? payload : { ...rest, chat_id: opts.dmChatId() }) as never, signal);
      // Ids are counted per chat, so the newest message to use one is the one meant.
      for (const id of idsOf(res)) {
        if (stays) moved.delete(id);
        else remember(id, id);
      }
      return res;
    }

    if (!rewrites(method) && !FOLLOWS.has(method)) return prev(method, payload, signal);

    const state = QUESTION_STATE.exec(typeof p.text === 'string' ? p.text : '');
    if (rewrites(method) && state) {
      if (await isPrivate()) return prev(method, payload, signal);
      const { entities: _e, parse_mode: _p, ...rest } = p;
      return prev(method, { ...rest, text: `${state[0]}.` } as never, signal);
    }

    const held = Number(p.message_id);
    // Id 0 is a send the loop guard muted (group-reply-guard.ts); it handles the edit too.
    if (!(held > 0)) return prev(method, payload, signal);
    const inDm = moved.get(held);
    if (inDm !== undefined) {
      return prev(method, { ...p, chat_id: opts.dmChatId(), message_id: inDm } as never, signal);
    }
    if (!rewrites(method) || (await isPrivate())) return prev(method, payload, signal);

    const fresh = asNewMessage(method, p);
    // Not something that can be sent on its own: fail, so the caller knows it was not shown.
    if (!fresh) return { ok: false, error_code: 403, description: 'ZOEBOT is not private, edit not shown' } as never;
    const res = await prev('sendMessage' as never, { ...fresh, chat_id: opts.dmChatId() } as never, signal);
    for (const id of idsOf(res)) remember(held, id);
    return res;
  };
}
