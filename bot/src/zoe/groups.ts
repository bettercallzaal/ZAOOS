/**
 * Per-Telegram-chat config for ZOE in group/channel contexts.
 *
 * Default behavior = silent. A group only becomes interactive after Zaal
 * runs /zoe-group-enable in that chat (or upserts via SSH for bootstrap).
 *
 * Stored at ~/.zao/zoe/groups.json (file-backed, no DB).
 */
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { ZOE_PATHS } from './memory';

export type GroupMode = 'silent' | 'mention' | 'all';

export interface GroupConfig {
  chat_id: number;
  chat_title: string;
  mode: GroupMode;
  member_allowlist: number[];
  persona_override?: string;
  created_at: string;
  updated_at: string;
}

interface MessageEntity {
  type: string;
  offset: number;
  length: number;
  user?: { id: number };
  /** Set on text_link entities only. */
  url?: string;
}

export interface GateContext {
  fromId: number;
  botUsername: string | null;
  botId: number | null;
  messageText: string;
  replyToFromId?: number;
  entities: ReadonlyArray<MessageEntity>;
  /** Epoch ms until which this chat's engaged window lets this sender reach
   *  ZOE without re-mentioning her (see markEngaged / engagedUntilFor).
   *  Absent or past = no window. */
  engagedUntil?: number;
  /** Clock for the engaged check; tests pass it, callers leave it to Date.now(). */
  nowMs?: number;
  /** A slash command addressed to ZOE (/ask): an explicit ask, counted like a mention. */
  isCommand?: boolean;
}

export interface GateResult {
  allow: boolean;
  reason: string;
}

const GROUPS_PATH = join(ZOE_PATHS.home, 'groups.json');

export async function readGroups(): Promise<GroupConfig[]> {
  try {
    const raw = await fs.readFile(GROUPS_PATH, 'utf8');
    const parsed = JSON.parse(raw) as GroupConfig[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function writeGroups(groups: GroupConfig[]): Promise<void> {
  await fs.mkdir(ZOE_PATHS.home, { recursive: true });
  await fs.writeFile(GROUPS_PATH, JSON.stringify(groups, null, 2), 'utf8');
}

export async function getGroupConfig(chatId: number): Promise<GroupConfig | null> {
  const groups = await readGroups();
  return groups.find((g) => g.chat_id === chatId) ?? null;
}

export async function upsertGroup(
  input: Partial<GroupConfig> & { chat_id: number },
): Promise<GroupConfig> {
  const groups = await readGroups();
  const now = new Date().toISOString();
  const existing = groups.find((g) => g.chat_id === input.chat_id);
  if (existing) {
    if (input.chat_title !== undefined) existing.chat_title = input.chat_title;
    if (input.mode !== undefined) existing.mode = input.mode;
    if (input.member_allowlist !== undefined) existing.member_allowlist = input.member_allowlist;
    if (input.persona_override !== undefined) existing.persona_override = input.persona_override;
    existing.updated_at = now;
    await writeGroups(groups);
    return existing;
  }
  const created: GroupConfig = {
    chat_id: input.chat_id,
    chat_title: input.chat_title ?? '(untitled)',
    mode: input.mode ?? 'silent',
    member_allowlist: input.member_allowlist ?? [],
    persona_override: input.persona_override,
    created_at: now,
    updated_at: now,
  };
  groups.push(created);
  await writeGroups(groups);
  return created;
}

export async function addAllowlistMember(chatId: number, userId: number): Promise<GroupConfig> {
  const groups = await readGroups();
  const g = groups.find((x) => x.chat_id === chatId);
  if (!g) throw new Error(`group ${chatId} not configured — upsert it first`);
  if (!g.member_allowlist.includes(userId)) {
    g.member_allowlist.push(userId);
    g.updated_at = new Date().toISOString();
    await writeGroups(groups);
  }
  return g;
}

export async function removeAllowlistMember(chatId: number, userId: number): Promise<GroupConfig> {
  const groups = await readGroups();
  const g = groups.find((x) => x.chat_id === chatId);
  if (!g) throw new Error(`group ${chatId} not configured`);
  const before = g.member_allowlist.length;
  g.member_allowlist = g.member_allowlist.filter((id) => id !== userId);
  if (g.member_allowlist.length !== before) {
    g.updated_at = new Date().toISOString();
    await writeGroups(groups);
  }
  return g;
}

export async function setGroupMode(chatId: number, mode: GroupMode): Promise<GroupConfig> {
  const groups = await readGroups();
  const g = groups.find((x) => x.chat_id === chatId);
  if (!g) throw new Error(`group ${chatId} not configured`);
  g.mode = mode;
  g.updated_at = new Date().toISOString();
  await writeGroups(groups);
  return g;
}

/**
 * Automatically register a group when ZOE is added or activated.
 * Defaults to mode="silent" (ORD-1598): adding the bot to an unfamiliar group
 * must not make it answer anyone until Zaal enables the group with
 * `/zg mode mention`. The wildcard -1 allowlist stays, so enabling needs no
 * second step; Zaal and the adder are kept recognized. Only Zaal's own message
 * in a new group passes mode="mention" (the caller decides).
 */
export async function autoRegisterGroup(
  chatId: number,
  chatTitle: string,
  addedByUserId?: number,
  mode: GroupMode = 'silent',
): Promise<GroupConfig> {
  const allowlist: number[] = [-1];
  const zaalId = Number(process.env.ZAAL_TELEGRAM_ID ?? process.env.ZAAL_DM_ID ?? 1447437687);
  if (zaalId) allowlist.push(zaalId);
  if (addedByUserId && !allowlist.includes(addedByUserId)) {
    allowlist.push(addedByUserId);
  }
  return upsertGroup({
    chat_id: chatId,
    chat_title: chatTitle,
    mode,
    member_allowlist: allowlist,
  });
}

/**
 * Untagged group replies (mode=all, the engaged window) are OFF unless
 * ZOE_GROUP_UNTAGGED=1. Zaal, 2026-11-07, ruling 300: "i dont like if it
 * responds when not tagged cause sometimes im responding to someone else and it
 * interrupts". That ruling is newer than item 135 (2026-11-02, the chat-wide
 * engaged window) and wins; the flag is the cheap way back.
 */
export function groupUntaggedAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ZOE_GROUP_UNTAGGED === '1';
}

export function shouldRespond(
  config: GroupConfig | null,
  gctx: GateContext,
  untagged: boolean = groupUntaggedAllowed(),
): GateResult {
  if (!config) return { allow: false, reason: 'group not configured (default silent)' };
  if (config.mode === 'silent') return { allow: false, reason: 'group mode=silent' };
  const isRestricted =
    config.member_allowlist.length > 0 && !config.member_allowlist.includes(-1);
  if (isRestricted && !config.member_allowlist.includes(gctx.fromId)) {
    return { allow: false, reason: `sender ${gctx.fromId} not in member_allowlist` };
  }
  // Mention or reply first, in every mode: the only triggers when untagged is off.
  const mentioned = isBotMentioned(gctx);
  const isReplyToBot = gctx.botId !== null && gctx.replyToFromId === gctx.botId;
  if (mentioned) return { allow: true, reason: `mode=${config.mode} + @-mention` };
  if (isReplyToBot) return { allow: true, reason: `mode=${config.mode} + reply-to-bot` };
  if (gctx.isCommand) return { allow: true, reason: `mode=${config.mode} + command` };
  if (!untagged) return { allow: false, reason: `mode=${config.mode} + no mention/reply (untagged replies off)` };
  if (config.mode === 'all') {
    return { allow: true, reason: 'mode=all' };
  }
  // A member who just got an answer from ZOE is still talking to her. Zaal,
  // 1 Nov 2026: give ZOE "more ability to talk to community members,
  // especially groups they're talking back with it in". Measured on the VPS
  // journal, 29 Oct to 1 Nov 2026: 148 group messages skipped as
  // "mode=mention + no mention/reply", most of them a member's next line
  // right after ZOE had replied to that member.
  const now = gctx.nowMs ?? Date.now();
  if (typeof gctx.engagedUntil === 'number' && now < gctx.engagedUntil) {
    return { allow: true, reason: 'mode=mention + engaged window' };
  }
  return { allow: false, reason: 'mode=mention + no mention/reply' };
}

/**
 * The engaged window, CHAT-WIDE (item 135, Zaal 2026-11-02: "after any
 * @mention, she answers everyone in that Telegram chat for 10 minutes. Not per
 * member."). After ZOE SENDS a reply in a group, every sender's next messages
 * in that chat reach her for ENGAGED_WINDOW_MS without an @-mention or a reply.
 * Each new reply in the chat pushes the window out again.
 *
 * The turn cap stays PER SENDER inside the chat window: one member gets at most
 * ENGAGED_MAX_TURNS replies in a row without a fresh mention, so no single
 * member can hold ZOE in an endless exchange, while the rest of the room still
 * reaches her. A spent member's fresh @-mention or reply still passes the gate
 * on its own merits; their count resets only when the whole chat window lapses
 * (ten quiet minutes in that chat). mode=silent and the allowlist win because
 * shouldRespond checks them first. State is in-process only: a restart ends
 * every window, the safe direction.
 */
export const ENGAGED_WINDOW_MS = 10 * 60_000;
export const ENGAGED_MAX_TURNS = 6;
interface ChatWindow { until: number; turns: Map<number, number> }
const engaged = new Map<string, ChatWindow>();

/** Call ONLY after a reply in this chat was actually sent; fromId is who it answered. */
export function markEngaged(chatId: number | string, fromId: number, nowMs: number = Date.now()): void {
  for (const [k, w] of engaged) if (w.until <= nowMs) engaged.delete(k);
  const key = String(chatId);
  const w = engaged.get(key);
  if (!w) {
    engaged.set(key, { until: nowMs + ENGAGED_WINDOW_MS, turns: new Map([[fromId, 1]]) });
    return;
  }
  w.until = nowMs + ENGAGED_WINDOW_MS;
  w.turns.set(fromId, (w.turns.get(fromId) ?? 0) + 1);
}

/** The chat window's end for this sender, or undefined when none is open in the chat or this sender's cap is spent. */
export function engagedUntilFor(chatId: number | string, fromId: number): number | undefined {
  const w = engaged.get(String(chatId));
  if (!w || (w.turns.get(fromId) ?? 0) >= ENGAGED_MAX_TURNS) return undefined;
  return w.until;
}

/** Tests only: forget every engaged window. */
export function resetEngagedForTests(): void {
  engaged.clear();
}

/** True when a link is the bot's own Telegram address, e.g. https://t.me/zaoclaw_bot. */
function linksToBot(url: string | undefined, botUsername: string | null): boolean {
  if (!url || !botUsername) return false;
  const m = /^(?:https?:\/\/)?(?:www\.)?(?:t|telegram)\.me\/(\w+)\/?$/i.exec(url.trim());
  return m?.[1].toLowerCase() === botUsername.toLowerCase();
}

export function isBotMentioned(gctx: GateContext): boolean {
  if (!gctx.botUsername) return false;
  const handle = `@${gctx.botUsername.toLowerCase()}`;
  return gctx.entities.some((e) => {
    // The name can also arrive as a link to t.me/<bot> instead of a plain @mention
    // (DevTopIA, 25 Dec 2026: two messages to ZOE were dropped this way).
    if (e.type === 'text_link') return linksToBot(e.url, gctx.botUsername);
    if (e.type !== 'mention') return false;
    const slice = gctx.messageText.slice(e.offset, e.offset + e.length).toLowerCase();
    return slice === handle;
  });
}

/**
 * Detect requests in groups aimed at escalating to Zaal (e.g. "tell Zaal...", "ask Zaal...", "note for Zaal...").
 * The `s` flag keeps every line of a multi-line note: without it `.` stops at
 * the first newline and Zaal received only line one (doc 2570).
 */
export function detectGroupEscalation(text: string): { isEscalation: boolean; note?: string } {
  const cleaned = text.replace(/@\w+\b/g, '').trim();
  const match =
    /(?:please\s+)?(?:tell|ask|let|pass|notify|inform)\s+zaal(?:\s+know)?(?:\s+that|\s+to|\s*[:,])?\s*(.+)/is.exec(cleaned) ||
    /(?:message|note)\s+for\s+zaal(?:\s*[:,])?\s*(.+)/is.exec(cleaned);
  if (match && match[1]?.trim()) {
    return { isEscalation: true, note: match[1].trim() };
  }
  return { isEscalation: false };
}
