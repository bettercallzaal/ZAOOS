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

export interface GroupReplyVerdict {
  send: boolean;
  reason: 'ok' | 'empty' | 'silent-stage-direction';
}

// The whole reply is one bracketed or italic span: (..), [..], {..}, *..*, _.._
const WRAPPED = /^[([{*_]{1,3}\s*([^()[\]{}]{1,120}?)\s*[)\]}*_]{1,3}$/;

// What such a span says. Anchored at the START of the span so a real answer
// that merely mentions the word ("(Silent Night is a song)") is not caught.
const NO_REPLY_INTENT = new RegExp(
  '^(?:' +
    [
      String.raw`(?:i(?:'ll|'m| will| am)?\s+)?(?:staying|stay|remaining|remain|keeping|keep)\s+(?:silent|quiet|out of (?:this|it))\b`,
      String.raw`(?:no|not)\s+(?:reply|response|replying|responding)\b`,
      String.raw`(?:not|won'?t|will not|no need to|nothing to)\s+(?:reply|respond|answer|say|add)\b`,
      String.raw`silent(?:ly)?\s*(?:[-:,.…]|$)`,
      String.raw`silence\s*(?:[-:,.…]|$)`,
    ].join('|') +
    ')',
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
  const rest = span.slice(m[0].length).trim();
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
  /** Call once per reply ZOE is about to produce in a group chat. */
  attempt(chatId: number | string): LimiterVerdict;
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
      if (s.stamps.length >= max) {
        s.mutedUntil = t + muteMs;
        return 'tripped';
      }
      s.stamps.push(t);
      return 'allow';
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
