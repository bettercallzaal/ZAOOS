/**
 * Group reply guards (ORD-1564): what ZOE may send in a group.
 *
 * 1. groupReplyVerdict: "stay silent" means send nothing. On 4 Dec 2026 ZOE
 *    posted a real message reading "(Staying silent...)" eleven times, and each
 *    one was a reply the other bot answered. An empty reply, or a reply that is
 *    ONLY a bracketed stage direction about not replying, is dropped.
 * 2. createGroupReplyLimiter: at most 3 replies per rolling minute per chat;
 *    the 4th trips a 10 minute mute for that chat. In-memory: a restart clears
 *    every mute and every count.
 *
 * Pure functions, no imports with side effects, so both are unit tested.
 */

import type { Transformer } from 'grammy';

export interface GroupReplyVerdict {
  send: boolean;
  reason: 'ok' | 'empty' | 'silent-stage-direction';
}

// The whole reply is one bracketed or italic span: (..), [..], {..}, *..*, _.._
const WRAPPED = /^[([{*_]{1,3}\s*([^()[\]{}]{1,120}?)\s*[)\]}*_]{1,3}$/;

// What such a span says. Anchored at the START of the span so a real answer
// that merely mentions the word ("(Silent Night is a song)") is not caught.
const AP = String.raw`['’]`;
const NO_REPLY_INTENT = new RegExp(
  `^(?:please\\s+)?(?:${[
    // stay / staying silent or quiet
    String.raw`(?:i(?:${AP}ll|${AP}m| will| am)?\s+)?(?:staying|stay|remaining|remain|keeping|keep)\s+(?:silent|quiet|out of (?:this|it))`,
    // i won't / will not / am not going to / do not + respond / reply / answer / say / add
    String.raw`(?:i\s+)?(?:won${AP}?t|will\s+not|wouldn${AP}?t|am\s+not\s+going\s+to|i${AP}m\s+not\s+going\s+to|not\s+going\s+to|do\s+not|don${AP}?t|not|cannot|can\s+not|can${AP}?t|am\s+unable\s+to|unable\s+to|i${AP}m\s+unable\s+to)\s+(?:be\s+)?(?:replying|reply|responding|respond|answering|answer|commenting|comment|saying|say|adding|add)`,
    // no reply / no response / no answer, optionally "needed / required / necessary"
    String.raw`(?:no|not any)\s+(?:reply|response|answer)(?:\s+(?:is\s+)?(?:needed|required|necessary))?`,
    String.raw`(?:no need to|nothing to)\s+(?:reply|respond|answer|say|add)`,
    String.raw`silent(?:ly)?\s*(?:[-:,.…]|$)`,
    String.raw`silence\s*(?:[-:,.…]|$)`,
  ].join('|')})`,
  'i',
);

// The same intent as a bare short line with no brackets: "Staying silent." / "No reply."
const BARE_NO_REPLY =
  /^(?:i(?:'ll|'m| will| am)?\s+)?(?:staying|stay|remaining|keeping)\s+(?:silent|quiet)[\s.!…]*$|^no\s+(?:reply|response)(?:\s+needed)?[\s.!…]*$/i;

/**
 * Fail open: the span must be NOTHING BUT a no-reply note. After the intent
 * phrase only punctuation may follow, or a short dash/colon aside with no digit
 * and no "but/however/and" (so "(Staying silent - this is from another bot.)"
 * is held back, while "(I will stay silent about the lineup ... but doors are
 * at 6.)" carries content and is sent). Anything doubtful is sent: the bot
 * sender drop and the reply limiter are the loop backstops.
 */
const MAX_STAGE_DIRECTION_CHARS = 80;
function isOnlyStageDirection(span: string): boolean {
  if (span.length > MAX_STAGE_DIRECTION_CHARS) return false;
  const m = NO_REPLY_INTENT.exec(span);
  if (!m) return false;
  const rest = span
    .slice(m[0].length)
    .replace(/^\s+(?:here|now|for now|this time)\b/i, '')
    .trim();
  if (/^[\s.!…]*$/.test(rest)) return true;
  const aside = /^(?:[-:;,]|to\b)\s*(.+)$/.exec(rest);
  if (!aside) return false;
  return !/\d/.test(aside[1]) && !/\b(?:but|however|and)\b/i.test(aside[1]);
}

export function groupReplyVerdict(reply: string | null | undefined): GroupReplyVerdict {
  const t = (reply ?? '').trim();
  if (!t) return { send: false, reason: 'empty' };
  if (BARE_NO_REPLY.test(t)) return { send: false, reason: 'silent-stage-direction' };
  const m = WRAPPED.exec(t);
  if (m && isOnlyStageDirection(m[1].trim())) {
    return { send: false, reason: 'silent-stage-direction' };
  }
  return { send: true, reason: 'ok' };
}

export type LimiterVerdict = 'allow' | 'muted' | 'tripped';

export interface GroupReplyLimiterOptions {
  /** A different cap for one chat, or undefined for the normal one. */
  maxFor?: (chatId: string) => number | undefined;
  max?: number;
  windowMs?: number;
  muteMs?: number;
  now?: () => number;
}

interface ChatState {
  stamps: number[];
  mutedUntil: number;
}

export interface GroupReplyLimiter {
  /** Call once per message about to be sent to a group chat. */
  attempt(chatId: number | string): LimiterVerdict;
  isMuted(chatId: number | string): boolean;
}

export function createGroupReplyLimiter(opts: GroupReplyLimiterOptions = {}): GroupReplyLimiter {
  const max = opts.max ?? 3;
  const windowMs = opts.windowMs ?? 60_000;
  const muteMs = opts.muteMs ?? 10 * 60_000;
  const now = opts.now ?? Date.now;
  const chats = new Map<string, ChatState>();
  return {
    attempt(chatId) {
      const t = now();
      const key = String(chatId);
      const s = chats.get(key) ?? { stamps: [], mutedUntil: 0 };
      chats.set(key, s);
      if (s.mutedUntil > t) return 'muted';
      if (s.mutedUntil !== 0) {
        s.mutedUntil = 0;
        s.stamps = [];
      }
      s.stamps = s.stamps.filter((x) => t - x < windowMs);
      if (s.stamps.length >= (opts.maxFor?.(key) ?? max)) {
        s.mutedUntil = t + muteMs;
        return 'tripped';
      }
      s.stamps.push(t);
      return 'allow';
    },
    isMuted(chatId) {
      return (chats.get(String(chatId))?.mutedUntil ?? 0) > now();
    },
  };
}

/**
 * Progress notes ("Got it. Working on this one") and the thinking placeholder
 * are sent only in a private chat. In a group each extra message counts against
 * the 3-a-minute cap, so the cap bounds what is really sent: one answer per
 * accepted turn. The typing indicator is not a message and stays.
 */
export function progressMessagesAllowed(chatType: string | undefined): boolean {
  return chatType === 'private';
}

// ---- Send cap at the single outbound choke point (grammY API transformer) ----

// Methods that CREATE a message. Edits, deletes, sendChatAction and
// answerCallbackQuery are not here and are never counted.
export const MESSAGE_CREATING = new Set([
  'sendMessage',
  'sendPhoto',
  'sendAudio',
  'sendDocument',
  'sendVideo',
  'sendAnimation',
  'sendVoice',
  'sendVideoNote',
  'sendPaidMedia',
  'sendMediaGroup',
  'sendLocation',
  'sendVenue',
  'sendContact',
  'sendPoll',
  'sendDice',
  'sendSticker',
  'sendInvoice',
  'sendGame',
  // grammY's sendGiftToChannel wraps this raw method. A gift to a user has no chat_id and stays exempt.
  'sendGift',
  // Posts a visible service message in the group. See the throw below for the suppressed case.
  'createForumTopic',
  'sendChecklist',
  'forwardMessage',
  'forwardMessages',
  'copyMessage',
  'copyMessages',
]);

export interface GroupSendCapOptions extends GroupReplyLimiterOptions {
  /** The ZAAL BOTZ ops chat id, or 0 when unset. Exempt from the cap. */
  opsChatId: () => number;
  /** Called once per mute, when the first suppressed send trips it. chatId is the normalised key. */
  onTrip: (chatId: number | string) => void;
}

export interface GroupSendCap {
  /** Install with bot.api.config.use(cap.transformer). */
  transformer: Transformer;
  /** True while the chat is muted: the turn gate drops the update before any model call. */
  isMuted(chatId: number | string): boolean;
}

/**
 * Normalise a chat_id to the key the cap counts under, or null when exempt.
 * Negative number or numeric string: that id. "@name": the lower-cased name
 * (a channel or public group, never a DM). Positive ids and anything else: exempt.
 */
function capKey(raw: unknown): string | null {
  if (typeof raw === 'number') return raw < 0 ? String(raw) : null;
  if (typeof raw !== 'string') return null;
  const t = raw.trim();
  if (/^-?\d+$/.test(t)) return Number(t) < 0 ? String(Number(t)) : null;
  if (/^@\w+$/.test(t)) return t.toLowerCase();
  return null;
}

/**
 * Calls that act on an existing message. A suppressed send returns message_id 0,
 * so a later edit or delete of it must not reach Telegram (it would be rejected
 * and the caller's error handling could run). They resolve success instead.
 */
export const MESSAGE_ID_METHODS = new Set([
  'editMessageText',
  'editMessageCaption',
  'editMessageMedia',
  'editMessageReplyMarkup',
  'editMessageLiveLocation',
  'editMessageChecklist',
  'deleteMessage',
  'pinChatMessage',
  'unpinChatMessage',
  'setMessageReaction',
]);

export function isDeadMessageId(method: string, payload: unknown): boolean {
  const p = payload as { message_id?: unknown; message_ids?: unknown };
  if (method === 'deleteMessages') {
    return (
      Array.isArray(p.message_ids) &&
      p.message_ids.length > 0 &&
      p.message_ids.every((x) => x === 0)
    );
  }
  return MESSAGE_ID_METHODS.has(method) && p.message_id === 0;
}

/** What a suppressed send resolves to: a well-formed result, never an error, so no caller's catch can send a second message. */
export function suppressedResult(method: string, chatId: string): unknown {
  if (method === 'sendMediaGroup' || method === 'forwardMessages' || method === 'copyMessages')
    return [];
  if (method === 'copyMessage') return { message_id: 0 };
  if (method === 'sendGift') return true; // the real method returns true, not a Message
  const id = /^-?\d+$/.test(chatId) ? Number(chatId) : chatId;
  return { message_id: 0, date: 0, chat: { id, type: 'supergroup' } };
}

export function createGroupSendCap(opts: GroupSendCapOptions): GroupSendCap {
  const limiter = createGroupReplyLimiter(opts);
  const transformer: Transformer = async (prev, method, payload, signal) => {
    if (isDeadMessageId(method, payload)) {
      return { ok: true, result: true } as never;
    }
    const key = capKey((payload as { chat_id?: unknown }).chat_id);
    // Private chats, the ops chat (number or string form) and non-sends pass untouched.
    if (!MESSAGE_CREATING.has(method) || key === null || key === capKey(opts.opsChatId())) {
      return prev(method, payload, signal);
    }
    const v = limiter.attempt(key);
    if (v === 'allow') return prev(method, payload, signal);
    if (v === 'tripped') {
      try {
        opts.onTrip(key);
      } catch (e) {
        console.error('[group-send-cap] onTrip failed:', (e as Error)?.message);
      }
    }
    console.log(`[group-send-cap] suppressed ${method} to chat ${key} (${v})`);
    // Every other method resolves a stub so no caller's catch can react. createForumTopic
    // returns a ForumTopic whose message_thread_id callers store and post into later, so a
    // fake one would be worse than an error: it rejects instead. The chat is muted at this
    // point, so a caller's error reply is itself suppressed here and cannot become a send.
    if (method === 'createForumTopic')
      throw new Error('group send cap: createForumTopic suppressed');
    return { ok: true, result: suppressedResult(method, key) } as never;
  };
  return { transformer, isMuted: (id) => limiter.isMuted(capKey(id) ?? String(id)) };
}
