/**
 * Loop-guard gaps left after #4355 (ORD-1598). Pure grammY middleware and API
 * transformers, no side effects at import, so every bot installs them with one
 * call and they are unit tested without booting a poller.
 *
 *  - dropSenderChatViaBot: any message carrying sender_chat or via_bot is
 *    dropped, with no allowlist (stricter than botLoopGuard, which lets an
 *    allowlisted via_bot through and keeps anonymous group admins).
 *  - dedupe: a short-lived (chat_id, message_id) cache. A redelivered or
 *    echoed update reaches no handler twice.
 *  - per-user cooldown: in a group, one user may address the bot (command,
 *    @mention or reply to it) once per cooldown. Unaddressed messages are not
 *    counted, so silent ingest is untouched.
 *  - reply depth counter: counts how many replies deep a chain is across
 *    turns, using our own outbound message ids. Telegram only nests one parent
 *    in the payload, so botChainDepth in bot-loop-guard.ts cannot see this.
 *  - BOT_READ_ONLY=1 kill switch: when set, every send and edit resolves a
 *    stub success and nothing reaches Telegram. Compared to '1' exactly.
 *
 * In-memory: a restart clears every cache and counter.
 */
import type { Bot, Context, NextFunction, Transformer } from 'grammy';
import { botLoopGuard } from './bot-loop-guard';
import {
  createGroupSendCap,
  isDeadMessageId,
  MESSAGE_CREATING,
  MESSAGE_ID_METHODS,
  suppressedResult,
} from './zoe/group-reply-guard';

export const DEDUPE_TTL_MS = 5 * 60_000;
export const DEDUPE_MAX = 2000;
export const DEFAULT_USER_COOLDOWN_MS = 15_000;
/** Reply chain depth (bot and human replies together) past which the update is dropped. */
export const MAX_REPLY_DEPTH = 6;
const DEPTH_MAX_ENTRIES = 5000;

/** Exact match: BOT_READ_ONLY=true, "yes" and " 1" do not count. */
export function isReadOnly(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.BOT_READ_ONLY === '1';
}

// ---- 2. sender_chat / via_bot ---------------------------------------------

export function dropSenderChatViaBot() {
  return async (ctx: Context, next: NextFunction): Promise<void> => {
    const msg = ctx.message ?? ctx.editedMessage;
    if (msg && (msg.sender_chat || msg.via_bot)) {
      console.log(
        `[bot-update-guards] dropped update ${ctx.update.update_id} in chat ${ctx.chat?.id ?? '?'}: ${msg.via_bot ? 'via_bot' : 'sender_chat'}`,
      );
      return;
    }
    await next();
  };
}

// ---- 3. dedupe --------------------------------------------------------------

export interface TtlSetOptions {
  ttlMs?: number;
  max?: number;
  now?: () => number;
}

/** Returns true the first time a key is seen inside the TTL, false after. */
export function createSeenCache(opts: TtlSetOptions = {}) {
  const ttl = opts.ttlMs ?? DEDUPE_TTL_MS;
  const max = opts.max ?? DEDUPE_MAX;
  const now = opts.now ?? Date.now;
  const seen = new Map<string, number>();
  return {
    firstSight(key: string): boolean {
      const t = now();
      const at = seen.get(key);
      if (at !== undefined && t - at < ttl) return false;
      seen.delete(key);
      seen.set(key, t);
      // Map keeps insertion order: the oldest key is first.
      while (seen.size > max) {
        const oldest = seen.keys().next().value;
        if (oldest === undefined) break;
        seen.delete(oldest);
      }
      return true;
    },
  };
}

export function dedupeMessages(opts: TtlSetOptions = {}) {
  const cache = createSeenCache(opts);
  return async (ctx: Context, next: NextFunction): Promise<void> => {
    // An edit shares its message_id with the original on purpose, so only
    // fresh messages are keyed.
    const msg = ctx.message;
    if (msg && !cache.firstSight(`${msg.chat.id}:${msg.message_id}`)) {
      console.log(`[bot-update-guards] duplicate message ${msg.chat.id}:${msg.message_id} dropped`);
      return;
    }
    await next();
  };
}

// ---- 4. per-user cooldown -----------------------------------------------------

export interface CooldownOptions {
  cooldownMs?: number;
  /** User ids never throttled (Zaal, admins). Read per update. */
  exemptIds?: () => ReadonlyArray<number>;
  now?: () => number;
}

function isAddressedToBot(ctx: Context): boolean {
  const msg = ctx.message;
  if (!msg) return false;
  const text = msg.text ?? msg.caption ?? '';
  let me: { id: number; username?: string } | undefined;
  try {
    me = ctx.me;
  } catch {
    me = undefined; // bot not initialised yet
  }
  if (text.startsWith('/')) return true;
  if (me?.username && text.toLowerCase().includes(`@${me.username.toLowerCase()}`)) return true;
  return me !== undefined && msg.reply_to_message?.from?.id === me.id;
}

export function userCooldown(opts: CooldownOptions = {}) {
  const cooldown = opts.cooldownMs ?? DEFAULT_USER_COOLDOWN_MS;
  const now = opts.now ?? Date.now;
  const last = new Map<string, number>();
  return async (ctx: Context, next: NextFunction): Promise<void> => {
    const userId = ctx.from?.id;
    const chatType = ctx.chat?.type;
    const inGroup = chatType === 'group' || chatType === 'supergroup';
    if (
      cooldown <= 0 ||
      userId === undefined ||
      !inGroup ||
      !isAddressedToBot(ctx) ||
      (opts.exemptIds?.() ?? []).includes(userId)
    ) {
      await next();
      return;
    }
    const key = `${ctx.chat?.id}:${userId}`;
    const t = now();
    const prev = last.get(key);
    if (prev !== undefined && t - prev < cooldown) {
      console.log(`[bot-update-guards] cooldown: user ${userId} in chat ${ctx.chat?.id} dropped`);
      return;
    }
    last.delete(key);
    last.set(key, t);
    while (last.size > DEPTH_MAX_ENTRIES) {
      const oldest = last.keys().next().value;
      if (oldest === undefined) break;
      last.delete(oldest);
    }
    await next();
  };
}

// ---- 5. reply depth counter ---------------------------------------------------

export interface ReplyDepthTracker {
  /** Middleware: depth of this inbound message = depth of its parent + 1; drops past the cap. */
  middleware: (ctx: Context, next: NextFunction) => Promise<void>;
  /** API transformer: records the depth of every message we send as a reply. */
  transformer: Transformer;
  depthOf(chatId: number | string, messageId: number): number;
}

export function createReplyDepthTracker(maxDepth = MAX_REPLY_DEPTH): ReplyDepthTracker {
  const depths = new Map<string, number>();
  const key = (chatId: number | string, messageId: number) => `${chatId}:${messageId}`;
  const set = (k: string, d: number) => {
    depths.delete(k);
    depths.set(k, d);
    while (depths.size > DEPTH_MAX_ENTRIES) {
      const oldest = depths.keys().next().value;
      if (oldest === undefined) break;
      depths.delete(oldest);
    }
  };
  const depthOf = (chatId: number | string, messageId: number) =>
    depths.get(key(chatId, messageId)) ?? 0;

  const middleware = async (ctx: Context, next: NextFunction): Promise<void> => {
    const msg = ctx.message;
    const parent = msg?.reply_to_message;
    if (!msg || !parent) {
      await next();
      return;
    }
    const d = depthOf(msg.chat.id, parent.message_id) + 1;
    set(key(msg.chat.id, msg.message_id), d);
    if (d > maxDepth) {
      console.log(
        `[bot-update-guards] reply depth ${d} in chat ${msg.chat.id} over cap ${maxDepth}, dropped`,
      );
      return;
    }
    await next();
  };

  const transformer: Transformer = async (prev, method, payload, signal) => {
    const res = await prev(method, payload, signal);
    if (res.ok && MESSAGE_CREATING.has(method)) {
      const p = payload as {
        chat_id?: number | string;
        reply_to_message_id?: number;
        reply_parameters?: { message_id?: number };
      };
      const parentId = p.reply_parameters?.message_id ?? p.reply_to_message_id;
      const sent = res.result as { message_id?: number } | undefined;
      if (p.chat_id !== undefined && parentId !== undefined && typeof sent?.message_id === 'number') {
        set(key(p.chat_id, sent.message_id), depthOf(p.chat_id, parentId) + 1);
      }
    }
    return res;
  };
  return { middleware, transformer, depthOf };
}

// ---- 6. BOT_READ_ONLY kill switch ----------------------------------------------

/** Outbound: with BOT_READ_ONLY=1 a send or edit resolves a stub and never reaches Telegram. Read per call, so unsetting it and restarting is the only step. */
export function readOnlyTransformer(env: NodeJS.ProcessEnv = process.env): Transformer {
  return async (prev, method, payload, signal) => {
    if (!isReadOnly(env)) return prev(method, payload, signal);
    if (MESSAGE_CREATING.has(method) && !isDeadMessageId(method, payload)) {
      const chatId = (payload as { chat_id?: unknown }).chat_id;
      console.log(`[bot-update-guards] BOT_READ_ONLY=1: ${method} to chat ${String(chatId)} not sent`);
      return { ok: true, result: suppressedResult(method, String(chatId)) } as never;
    }
    if (MESSAGE_ID_METHODS.has(method) || method === 'deleteMessages') {
      console.log(`[bot-update-guards] BOT_READ_ONLY=1: ${method} not sent`);
      return { ok: true, result: true } as never;
    }
    return prev(method, payload, signal);
  };
}

// ---- install ------------------------------------------------------------------

export interface UpdateGuardOptions {
  env?: NodeJS.ProcessEnv;
  /** Per-user cooldown in ms; 0 turns it off. Default BOT_USER_COOLDOWN_MS or 15 s. */
  cooldownMs?: number;
  exemptIds?: () => ReadonlyArray<number>;
}

function cooldownFromEnv(env: NodeJS.ProcessEnv): number {
  const n = Number(env.BOT_USER_COOLDOWN_MS);
  return env.BOT_USER_COOLDOWN_MS !== undefined && Number.isFinite(n) && n >= 0
    ? n
    : DEFAULT_USER_COOLDOWN_MS;
}

/** Items 2 to 6. Call right after botLoopGuard(). */
export function installUpdateGuards<C extends Context>(bot: Bot<C>, opts: UpdateGuardOptions = {}): void {
  const env = opts.env ?? process.env;
  const depth = createReplyDepthTracker();
  bot.use(dropSenderChatViaBot());
  bot.use(dedupeMessages());
  bot.use(
    userCooldown({ cooldownMs: opts.cooldownMs ?? cooldownFromEnv(env), exemptIds: opts.exemptIds }),
  );
  bot.use(depth.middleware);
  bot.api.config.use(depth.transformer);
  bot.api.config.use(readOnlyTransformer(env));
}

export interface LoopGuardOptions extends UpdateGuardOptions {
  /** A group exempt from the 3-a-minute send cap (an ops or narration chat), or 0. */
  opsChatId: () => number;
  /** Called once per mute. */
  onTrip: (chatId: number | string) => void;
}

/** botLoopGuard + createGroupSendCap + items 2 to 6, wired the way ZOE wires the first two. */
export function installLoopGuards<C extends Context>(bot: Bot<C>, opts: LoopGuardOptions): void {
  bot.use(botLoopGuard(opts.env));
  const cap = createGroupSendCap({ opsChatId: opts.opsChatId, onTrip: opts.onTrip });
  bot.use(async (ctx, next) => {
    // A muted chat is dropped before any handler or model call.
    if (ctx.chat && cap.isMuted(ctx.chat.id)) return;
    await next();
  });
  bot.api.config.use(cap.transformer);
  installUpdateGuards(bot, opts);
}
