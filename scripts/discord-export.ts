/**
 * scripts/discord-export.ts
 *
 * Read-only export of Discord channels (and optionally their public threads) to
 * Markdown or JSON, so agents can summarise, update the CRM or write recaps from
 * a file instead of a live bot. ORD-1059.
 *
 * Read-only by construction: the only REST verb this file calls is `get`. No send,
 * react, edit or delete. Uses @discordjs/rest, whose built-in queue handles rate limits.
 *
 * The output holds member messages, so it may only be written under ~/zao-vault or
 * ~/.zao/private. Any other --out (this repo included; ZAOOS is public) is refused.
 *
 * Run:
 *   DISCORD_BOT_TOKEN=... npx tsx scripts/discord-export.ts \
 *     --channel <id> [--channel <id> ...] [--after YYYY-MM-DD] [--before YYYY-MM-DD] \
 *     [--format md|json] [--threads] --out ~/zao-vault/notes/discord/
 *
 * --after is inclusive (from 00:00 UTC that day), --before is exclusive (up to 00:00 UTC
 * that day). Without --after the walk goes backwards to the start of the channel.
 *
 * Exit: 0 exported, 1 a Discord call failed, 2 cannot run (bad args, no token, refused --out).
 */

import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { REST } from '@discordjs/rest';
import { Routes } from 'discord-api-types/v10';

/** Discord's epoch: the first second of 2015, in ms. */
export const DISCORD_EPOCH = 1420070400000;
const PAGE_SIZE = 100;
/** Hard cap per channel or thread: 2000 pages = 200,000 messages. Hitting it is reported. */
export const MAX_PAGES = 2000;

export type Format = 'md' | 'json';

export interface Args {
  channels: string[];
  after?: string;
  before?: string;
  format: Format;
  out: string;
  threads: boolean;
}

export interface ExportedMessage {
  id: string;
  timestamp: string;
  author: string;
  content: string;
  attachments: string[];
  replyTo: string | null;
}

/** The one capability the exporter needs: a GET. Tests pass a fake; main passes REST.get. */
export type Getter = (route: `/${string}`, query?: URLSearchParams) => Promise<unknown>;

export interface Logger {
  log: (line: string) => void;
  error: (line: string) => void;
}

/** A date (YYYY-MM-DD, read as 00:00 UTC) to the smallest snowflake at that instant. */
export function dateToSnowflake(date: string): bigint {
  const ms = Date.parse(`${date}T00:00:00.000Z`);
  if (Number.isNaN(ms)) throw new Error(`not a date: ${date}`);
  if (ms < DISCORD_EPOCH) return 0n;
  return BigInt(ms - DISCORD_EPOCH) << 22n;
}

/**
 * The cursor for an inclusive --after date. Discord's `after` query is exclusive, so the
 * cursor sits one below the date's first snowflake (clamped at 0) and a message whose id
 * is exactly that snowflake is still returned.
 */
export function afterCursorFor(date: string): bigint {
  const edge = dateToSnowflake(date);
  return edge > 0n ? edge - 1n : 0n;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ID_RE = /^\d{5,25}$/;

export function parseArgs(argv: string[]): Args | string {
  const channels: string[] = [];
  let after: string | undefined;
  let before: string | undefined;
  let format: Format = 'md';
  let out: string | undefined;
  let threads = false;
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (flag === '--threads') {
      threads = true;
      continue;
    }
    if (value === undefined) return `missing value for ${flag}`;
    if (flag === '--channel') {
      if (!ID_RE.test(value)) return `--channel must be a numeric id, got ${value}`;
      channels.push(value);
    } else if (flag === '--after' || flag === '--before') {
      if (!DATE_RE.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
        return `${flag} must be YYYY-MM-DD, got ${value}`;
      }
      if (flag === '--after') after = value;
      else before = value;
    } else if (flag === '--format') {
      if (value !== 'md' && value !== 'json') return `--format must be md or json, got ${value}`;
      format = value;
    } else if (flag === '--out') {
      out = value;
    } else {
      return `unknown argument: ${flag}`;
    }
    i += 1;
  }
  if (channels.length === 0) return 'at least one --channel <id> is required';
  if (!out) return '--out <dir> is required (under ~/zao-vault or ~/.zao/private)';
  if (after && before && after >= before)
    return `--after ${after} must be before --before ${before}`;
  return { channels, after, before, format, out, threads };
}

/** realpath of the deepest existing ancestor, plus the not-yet-created tail. */
function realish(p: string): string {
  let head = p;
  const tail: string[] = [];
  for (;;) {
    try {
      return join(realpathSync(head), ...tail);
    } catch {
      const parent = dirname(head);
      if (parent === head) return p;
      tail.unshift(head.slice(parent.length).replace(/^[/\\]/, ''));
      head = parent;
    }
  }
}

/**
 * Resolve --out and refuse anything outside the two private roots. Symlinks are
 * resolved first, so a link inside the vault pointing at a repo is still refused.
 * Returns the resolved directory, or a refusal message.
 */
export function checkOutDir(
  out: string,
  home: string = homedir(),
): { dir: string } | { refused: string } {
  const expanded = out === '~' || out.startsWith('~/') ? join(home, out.slice(1)) : out;
  const dir = realish(resolve(expanded));
  const roots = [join(home, 'zao-vault'), join(home, '.zao', 'private')].map(realish);
  const inside = roots.some((root) => dir === root || dir.startsWith(root + sep));
  if (!inside) {
    return {
      refused: `REFUSED --out ${dir}: exports hold member messages and may only be written under ~/zao-vault or ~/.zao/private (never a repo; ZAOOS is public)`,
    };
  }
  return { dir };
}

interface RawMessage {
  id: string;
  timestamp: string;
  content?: string;
  author?: { username?: string; global_name?: string | null };
  attachments?: { url: string }[];
  message_reference?: { message_id?: string };
}

export function toExported(m: RawMessage): ExportedMessage {
  return {
    id: m.id,
    timestamp: new Date(m.timestamp).toISOString(),
    author: m.author?.global_name || m.author?.username || 'unknown',
    content: m.content ?? '',
    attachments: (m.attachments ?? []).map((a) => a.url),
    replyTo: m.message_reference?.message_id ?? null,
  };
}

const byId = (a: RawMessage, b: RawMessage): number => (BigInt(a.id) < BigInt(b.id) ? -1 : 1);

export interface FetchResult {
  messages: ExportedMessage[];
  /** Hit MAX_PAGES: the export is partial. */
  capped: boolean;
  /** A page did not move the cursor past the previous one, so paging stopped: partial. */
  stalled: boolean;
}

/**
 * Fetch every message after afterCursor (exclusive, as Discord reads it) and before
 * beforeCursor, oldest first. With an after cursor it walks forwards; without, it walks
 * backwards from beforeCursor (or the newest message) to the start of the channel.
 * A page that does not advance the cursor stops the walk instead of looping to the cap.
 */
export async function fetchRange(
  get: Getter,
  channelId: string,
  afterCursor: bigint | null,
  beforeCursor: bigint | null,
): Promise<FetchResult> {
  const collected: RawMessage[] = [];
  const route = Routes.channelMessages(channelId);
  const done = (capped: boolean, stalled = false): FetchResult => ({
    messages: collected.map(toExported),
    capped,
    stalled,
  });
  if (afterCursor !== null) {
    let cursor = afterCursor;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const query = new URLSearchParams({ limit: String(PAGE_SIZE), after: cursor.toString() });
      const batch = ((await get(route, query)) as RawMessage[]).slice().sort(byId);
      if (batch.length === 0) return done(false);
      const next = BigInt(batch[batch.length - 1].id);
      if (next <= cursor) return done(false, true);
      for (const m of batch) {
        if (BigInt(m.id) <= cursor) continue;
        if (beforeCursor !== null && BigInt(m.id) >= beforeCursor) return done(false);
        collected.push(m);
      }
      if (batch.length < PAGE_SIZE) return done(false);
      cursor = next;
    }
    return done(true);
  }
  let cursor = beforeCursor;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const query = new URLSearchParams({ limit: String(PAGE_SIZE) });
    if (cursor !== null) query.set('before', cursor.toString());
    const batch = ((await get(route, query)) as RawMessage[]).slice().sort(byId);
    if (batch.length === 0) break;
    const next = BigInt(batch[0].id);
    if (cursor !== null && next >= cursor) return done(false, true);
    const bound = cursor;
    collected.unshift(...batch.filter((m) => bound === null || BigInt(m.id) < bound));
    if (batch.length < PAGE_SIZE) break;
    cursor = next;
    if (page === MAX_PAGES - 1) return done(true);
  }
  return done(false);
}

export function renderMarkdown(
  title: string,
  from: string,
  to: string,
  messages: ExportedMessage[],
): string {
  const lines = [
    `# ${title}`,
    '',
    `Range: ${from} to ${to} (UTC). Messages: ${messages.length}.`,
    '',
  ];
  for (const m of messages) {
    const reply = m.replyTo ? `, reply to ${m.replyTo}` : '';
    lines.push(`**${m.author}** - ${m.timestamp} (id ${m.id}${reply})`, '');
    if (m.content) lines.push(m.content, '');
    for (const url of m.attachments) lines.push(`- attachment: ${url}`);
    if (m.attachments.length > 0) lines.push('');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

/** True when there are messages but none carries text: the Message Content intent is likely off. */
export function contentLooksBlocked(messages: ExportedMessage[]): boolean {
  return messages.length > 0 && messages.every((m) => m.content === '');
}

export const EMPTY_CONTENT_WARNING =
  'WARNING: message text empty: the Message Content intent is probably off in the Developer Portal (Bot > Privileged Gateway Intents)';

function slug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'channel'
  );
}

interface RawChannel {
  id: string;
  name?: string;
  guild_id?: string;
  parent_id?: string | null;
  thread_metadata?: { archive_timestamp?: string };
}

/** Active (guild-wide list, filtered to this parent) plus archived public threads of a channel. */
export async function listThreads(get: Getter, channel: RawChannel): Promise<RawChannel[]> {
  const found = new Map<string, RawChannel>();
  if (channel.guild_id) {
    const active = (await get(Routes.guildActiveThreads(channel.guild_id))) as {
      threads?: RawChannel[];
    };
    for (const t of active.threads ?? []) if (t.parent_id === channel.id) found.set(t.id, t);
  }
  let before: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const query = new URLSearchParams({ limit: String(PAGE_SIZE) });
    if (before) query.set('before', before);
    const res = (await get(Routes.channelThreads(channel.id, 'public'), query)) as {
      threads?: RawChannel[];
      has_more?: boolean;
    };
    const threads = res.threads ?? [];
    for (const t of threads) found.set(t.id, t);
    const last = threads[threads.length - 1]?.thread_metadata?.archive_timestamp;
    if (!res.has_more || !last) break;
    before = last;
  }
  return [...found.values()];
}

export async function runExport(
  args: Args,
  dir: string,
  get: Getter,
  logger: Logger,
): Promise<number> {
  const afterCursor = args.after ? afterCursorFor(args.after) : null;
  const beforeCursor = args.before ? dateToSnowflake(args.before) : null;
  const from = args.after ?? 'start';
  const to = args.before ?? 'now';
  try {
    mkdirSync(dir, { recursive: true });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error(`CANNOT RUN: cannot create --out ${dir}: ${message}`);
    return 2;
  }
  let exitCode = 0;
  for (const channelId of args.channels) {
    try {
      const channel = (await get(Routes.channel(channelId))) as RawChannel;
      const targets: { title: string; file: string; id: string }[] = [
        {
          title: `#${channel.name ?? channelId}`,
          file: slug(channel.name ?? channelId),
          id: channelId,
        },
      ];
      if (args.threads) {
        for (const t of await listThreads(get, channel)) {
          targets.push({
            title: `#${channel.name ?? channelId} / ${t.name ?? t.id}`,
            file: `${slug(channel.name ?? channelId)}--thread-${slug(t.name ?? t.id)}`,
            id: t.id,
          });
        }
      }
      for (const target of targets) {
        const { messages, capped, stalled } = await fetchRange(
          get,
          target.id,
          afterCursor,
          beforeCursor,
        );
        const path = join(dir, `${target.file}-${from}-${to}.${args.format}`);
        const body =
          args.format === 'json'
            ? `${JSON.stringify({ channel: target.title, from, to, messages }, null, 2)}\n`
            : renderMarkdown(target.title, from, to, messages);
        writeFileSync(path, body);
        logger.log(`${target.title}: ${messages.length} messages -> ${path}`);
        if (capped)
          logger.error(
            `WARNING: ${target.title} hit the ${MAX_PAGES}-page cap; the export is partial`,
          );
        if (stalled)
          logger.error(
            `WARNING: ${target.title}: cursor did not advance (Discord returned a page already seen); paging stopped and the export is partial`,
          );
        if (contentLooksBlocked(messages)) logger.error(EMPTY_CONTENT_WARNING);
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      logger.error(`FAILED channel ${channelId}: ${message}`);
      exitCode = 1;
    }
  }
  return exitCode;
}

/** The whole CLI as a function: returns the exit code, never prints the token. */
export async function main(
  argv: string[],
  env: Record<string, string | undefined>,
  logger: Logger,
  home: string = homedir(),
): Promise<number> {
  const token = env.DISCORD_BOT_TOKEN;
  if (!token) {
    logger.error(
      'CANNOT RUN: DISCORD_BOT_TOKEN is not set in the environment (load it from the secret helper)',
    );
    return 2;
  }
  const args = parseArgs(argv);
  if (typeof args === 'string') {
    logger.error(`CANNOT RUN: ${args}`);
    return 2;
  }
  const checked = checkOutDir(args.out, home);
  if ('refused' in checked) {
    logger.error(checked.refused);
    return 2;
  }
  const rest = new REST({ version: '10' }).setToken(token);
  const get: Getter = (route, query) => rest.get(route, query ? { query } : undefined);
  return runExport(args, checked.dir, get, logger);
}

const isMain = process.argv[1]?.endsWith('discord-export.ts');
if (isMain) {
  main(process.argv.slice(2), process.env, { log: console.log, error: console.error })
    .then((code) => {
      process.exit(code);
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`CANNOT RUN: unexpected error: ${message}`);
      process.exit(2);
    });
}
