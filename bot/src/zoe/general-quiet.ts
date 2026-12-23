/**
 * general-quiet.ts - when ZOE may speak in the ZAAL BOTZ General topic, and
 * which chats may see what she is waiting on (ORD-2528).
 *
 * General is a chat for people. Zaal's chat to a teammate there was taken as
 * the answer to an old question and as his evening reflection, and the memory
 * patches from it were posted back into the group.
 *
 * Pure functions, so the rules are tested without booting the bot.
 */

interface Person {
  id?: number;
  username?: string;
  first_name?: string;
}

export interface GroupMessage {
  /** Typed text, or the transcript of a voice note. */
  text: string;
  entities?: ReadonlyArray<{ type: string; offset: number; length: number; user?: Person }>;
  /** forum_topic_created marks the first message of a forum topic. */
  reply_to_message?: { from?: Person; forum_topic_created?: object };
  /** True inside a forum topic. General messages do not carry it. */
  is_topic_message?: boolean;
}

export interface BotIdentity {
  botId: number | null;
  botUsername: string | null;
}

// IMan is matched by name: no Telegram id or handle for IMan is in this repo.
const IMAN_NAME = /^@?iman/i;

function isIman(p: Person | undefined): boolean {
  return !!p && (IMAN_NAME.test(p.username ?? '') || IMAN_NAME.test(p.first_name ?? ''));
}

function isReplyToZoe(m: GroupMessage, bot: BotIdentity): boolean {
  return bot.botId !== null && m.reply_to_message?.from?.id === bot.botId;
}

/** The message replies to IMan or tags IMan. */
function repliesToOrTagsIman(m: GroupMessage): boolean {
  if (isIman(m.reply_to_message?.from)) return true;
  return (m.entities ?? []).some(
    (e) =>
      (e.type === 'mention' && IMAN_NAME.test(m.text.slice(e.offset, e.offset + e.length))) ||
      (e.type === 'text_mention' && isIman(e.user)),
  );
}

/** The message replies to ZOE, tags ZOE, or starts with her name. */
function isForZoe(m: GroupMessage, bot: BotIdentity): boolean {
  if (isReplyToZoe(m, bot)) return true;
  if (/^\s*@?zoe(?![\w-])/i.test(m.text)) return true;
  const handle = bot.botUsername ? `@${bot.botUsername.toLowerCase()}` : null;
  return (m.entities ?? []).some(
    (e) =>
      (e.type === 'mention' && m.text.slice(e.offset, e.offset + e.length).toLowerCase() === handle) ||
      (e.type === 'text_mention' && bot.botId !== null && e.user?.id === bot.botId),
  );
}

/**
 * The message is meant for IMan: it replies to IMan, tags IMan or opens with
 * IMan's name. A reply to ZOE is checked first and is never for IMan: "@iman
 * can take it" sent as a reply answers her question.
 */
export function isForIman(m: GroupMessage, bot: BotIdentity): boolean {
  // In a forum topic a message that replies to nothing still carries the topic's
  // first message as its reply, so whoever opened the topic is not replied to.
  const own = m.reply_to_message?.forum_topic_created ? { ...m, reply_to_message: undefined } : m;
  if (isReplyToZoe(own, bot)) return false;
  return repliesToOrTagsIman(own) || /^\s*@?iman(?![a-z])/i.test(own.text);
}

export type GeneralVerdict = 'not-general' | 'for-iman' | 'for-zoe' | 'for-the-room';

/** A message for IMan gets no answer. */
export function generalVerdict(m: GroupMessage, bot: BotIdentity): GeneralVerdict {
  if (m.is_topic_message) return 'not-general';
  if (isForIman(m, bot)) return 'for-iman';
  return isForZoe(m, bot) ? 'for-zoe' : 'for-the-room';
}

/**
 * The pending item a message in this chat may see. Reflections, memory patches
 * and approvals belong to Zaal's DM, so only a private chat may use one up.
 */
export function pendingForChat<T>(chatType: string | undefined, pending: T | undefined): T | undefined {
  return chatType === 'private' ? pending : undefined;
}
