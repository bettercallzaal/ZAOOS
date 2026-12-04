/**
 * Bot-to-bot loop guard (ORD-1564, incident 4 Dec 2026).
 *
 * From 10:05 to 10:06 in a third-party group, @zaoclaw_bot (ZOE) and another
 * team's bot answered each other about 11 times. Nothing in the tree dropped an
 * update because its sender was a bot, and in a group ZOE answers a reply to
 * one of her own messages, so the other bot's "not authorized" reply was a valid
 * trigger every time.
 *
 * This is a plain grammY middleware with no side effects at import, so every
 * bot in the tree can install it with one line and it can be unit tested
 * without booting a poller.
 *
 * Default: drop every update whose sender is a bot. The only way past is
 * ZOE_ALLOWED_BOT_SENDERS, a comma-separated list of OUR OWN bots (usernames or
 * numeric ids), default empty.
 *
 * What counts as a bot sender:
 *  - from.is_bot
 *  - via_bot (a message sent through an inline bot)
 *  - sender_chat that is not the chat itself (a channel posting into a linked
 *    group). sender_chat equal to the chat is an anonymous group admin (a human
 *    posting as the group), which is NOT dropped.
 *
 * Reply-chain depth: Telegram nests only ONE parent in reply_to_message, so
 * the visible chain is at most the message plus its parent. A bot message that
 * replies to a bot message is depth 2 and is dropped even for an allowlisted
 * sender. Chains longer than that cannot be seen from the payload; the per-chat
 * reply limiter (zoe/group-reply-guard.ts) is the backstop for those.
 */
import type { Context, NextFunction } from 'grammy';

interface SenderLike {
  id?: number;
  is_bot?: boolean;
  username?: string;
}

interface MessageLike {
  from?: SenderLike;
  via_bot?: SenderLike;
  sender_chat?: { id: number };
  chat?: { id: number };
  reply_to_message?: MessageLike;
}

export interface BotAllowlist {
  ids: ReadonlySet<number>;
  names: ReadonlySet<string>;
}

export interface BotVerdict {
  drop: boolean;
  reason: string;
}

/** Max bot-authored messages in a visible reply chain before we stop. */
export const MAX_BOT_CHAIN_DEPTH = 2;

export function parseBotAllowlist(raw: string | undefined): BotAllowlist {
  const ids = new Set<number>();
  const names = new Set<string>();
  for (const part of (raw ?? '').split(',')) {
    const t = part.trim().replace(/^@/, '').toLowerCase();
    if (!t) continue;
    if (/^\d+$/.test(t)) ids.add(Number(t));
    else names.add(t);
  }
  return { ids, names };
}

function isAllowed(s: SenderLike | undefined, allow: BotAllowlist): boolean {
  if (!s) return false;
  if (s.id !== undefined && allow.ids.has(s.id)) return true;
  return s.username !== undefined && allow.names.has(s.username.toLowerCase());
}

/** True when this one message was authored by a bot, allowlisted or not. */
function authoredByBot(msg: MessageLike | undefined): boolean {
  if (!msg) return false;
  if (msg.from?.is_bot) {
    // An anonymous group admin shows up as GroupAnonymousBot (is_bot) with
    // sender_chat equal to the chat: a human, not a bot.
    return !(msg.sender_chat && msg.chat && msg.sender_chat.id === msg.chat.id);
  }
  return (
    Boolean(msg.via_bot) ||
    Boolean(msg.sender_chat && msg.chat && msg.sender_chat.id !== msg.chat.id)
  );
}

/** Bot-authored messages in the chain Telegram gave us: the message, then its parent. */
export function botChainDepth(msg: MessageLike): number {
  let depth = 0;
  for (
    let m: MessageLike | undefined = msg, hops = 0;
    m && hops < 4;
    m = m.reply_to_message, hops++
  ) {
    if (authoredByBot(m)) depth++;
  }
  return depth;
}

export function botVerdict(msg: MessageLike, allow: BotAllowlist): BotVerdict {
  if (authoredByBot(msg)) {
    const own = isAllowed(msg.from, allow) || isAllowed(msg.via_bot, allow);
    if (!own) return { drop: true, reason: 'bot sender' };
    if (botChainDepth(msg) >= MAX_BOT_CHAIN_DEPTH)
      return { drop: true, reason: 'bot reply chain at depth cap' };
  }
  return { drop: false, reason: 'ok' };
}

/** grammY middleware: install it first on every bot. Reads the allowlist per update so a restart is the only deploy step. */
export function botLoopGuard(env: NodeJS.ProcessEnv = process.env) {
  return async (ctx: Context, next: NextFunction): Promise<void> => {
    const allow = parseBotAllowlist(env.ZOE_ALLOWED_BOT_SENDERS);
    const msg = (ctx.message ?? ctx.editedMessage) as MessageLike | undefined;
    // Non-message updates (callback taps, reactions, member changes): only the
    // sender flag applies.
    const subject: MessageLike = msg ?? { from: ctx.from };
    const v = botVerdict(subject, allow);
    if (v.drop) {
      console.log(
        `[bot-loop-guard] dropped update ${ctx.update.update_id} in chat ${ctx.chat?.id ?? '?'} from ${ctx.from?.id ?? '?'}: ${v.reason}`,
      );
      return;
    }
    await next();
  };
}
