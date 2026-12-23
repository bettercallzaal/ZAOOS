/**
 * open-questions.ts - keep a small set of questions open in ZAAL BOTZ, refill
 * it after each tap, and send one reminder for the whole set (ORD-2552).
 *
 * With ZOE_OPEN_QUESTIONS=1 a scheduler tick runs every minute:
 *   1. A question with an answer in answers.jsonl leaves the set. A qid that
 *      was ever answered is never asked again.
 *   2. The set is filled from the queue file to ZOE_OPEN_QUESTIONS_MAX
 *      (default 5), most important first. Fewer real questions, fewer sent.
 *   3. A waiting question that is strictly more important than the least
 *      important open one takes its place. The old message loses its buttons
 *      BEFORE the new one goes out, so the set never holds one too many; the
 *      old question goes back in the queue.
 *   4. A reminder with a link to the top open question goes out 15 minutes
 *      after the last question or tap, then every 30 minutes. One for the set.
 *
 * SOUND. Between 18:45 and 21:30 and between 22:00 and 04:00 Eastern every send
 * has disable_notification (ZOE_OPEN_QUESTIONS_SILENT, "HH:MM-HH:MM,...").
 * The quiet window (quiet-window.ts) still wins: while ZOE_QUIET holds sends,
 * this sends nothing at all, silent or not. Holding a reminder would only
 * deliver a pile of stale ones at 04:45.
 *
 * NUMBERS. A question keeps the number it was sent with and a refill takes the
 * free number. Renumbering would mean editing open messages, and an edit that
 * crosses a tap would put live buttons back on an answered question.
 *
 * THE GROUP IS READ BY OTHERS. A queue line must carry `groupSafe: true`, set
 * by whoever wrote the question. As a backstop, a line that holds a money
 * amount or a word from ZOE_OPEN_QUESTIONS_BLOCK (comma list) is not sent.
 *
 * A tap only records an answer (index.ts, the q: callback). Nothing here acts
 * on one.
 *
 * Files, all under ZOE_HOME: open-questions-queue.jsonl (append only, written
 * by scripts/zao-ops/zao-question-add; the last line for a qid wins),
 * open-questions.json (state), open-questions-log.jsonl (one row per send).
 */
import { promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { readAnswers } from './answers';
import { encodeQuestion, TYPE_SENTINEL } from './questions';
import { easternMinute, inQuietWindow, quietEnabled } from './quiet-window';

export const FIRST_REMINDER_MS = 15 * 60_000;
export const NEXT_REMINDER_MS = 30 * 60_000;
/** After a send that did not arrive. A retry each minute would queue a copy each minute. */
export const RETRY_MS = 15 * 60_000;
export const DEFAULT_SILENT = '18:45-21:30,22:00-04:00';

/** Most important first. */
export const PRIORITIES = ['safety', 'deadline', 'blocking', 'other'] as const;
export type Priority = (typeof PRIORITIES)[number];

export interface QueuedQuestion {
  qid: string;
  /** What it is, in one or two short sentences. */
  what: string;
  /** What changes if he says yes. */
  onYes: string;
  pick: string;
  priority: Priority;
  options: string[];
}

export interface OpenQuestion {
  qid: string;
  slot: number;
  messageId: number;
}

export interface OpenState {
  open: OpenQuestion[];
  /** Last question sent or tap seen, in ms. The first reminder counts from here. */
  baseMs: number;
  /** Last reminder since baseMs, or null. */
  remindedMs: number | null;
  retryAfterMs: number;
  /** answers.jsonl has had rows before, so an empty read is a fault, not "no answers". */
  answersSeen: boolean;
  /** Queue lines refused last time, so each is logged once and not each minute. */
  refused: string[];
}

export const emptyOpenState = (): OpenState => ({
  open: [],
  baseMs: 0,
  remindedMs: null,
  retryAfterMs: 0,
  answersSeen: false,
  refused: [],
});

export function openQuestionsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ZOE_OPEN_QUESTIONS === '1';
}

export function maxOpen(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.ZOE_OPEN_QUESTIONS_MAX);
  return Number.isInteger(n) && n >= 1 && n <= 10 ? n : 5;
}

type Range = [number, number];

function parseRanges(raw: string): Range[] | null {
  const out: Range[] = [];
  for (const part of raw.split(',')) {
    const m = /^\s*([01]?\d|2[0-3]):([0-5]\d)-([01]?\d|2[0-3]):([0-5]\d)\s*$/.exec(part);
    if (!m) return null;
    out.push([Number(m[1]) * 60 + Number(m[2]), Number(m[3]) * 60 + Number(m[4])]);
  }
  return out;
}

/** Must this send be silent? A bad setting falls back to the default hours, never to loud. */
export function isSilentTime(now: Date, env: NodeJS.ProcessEnv = process.env): boolean {
  const ranges = parseRanges(env.ZOE_OPEN_QUESTIONS_SILENT ?? DEFAULT_SILENT) ?? (parseRanges(DEFAULT_SILENT) as Range[]);
  const m = easternMinute(now);
  return ranges.some(([from, until]) => (from <= until ? m >= from && m < until : m >= from || m < until));
}

/** The answer that is stored for an option, the same slug zao-ask writes. */
const slug = (o: string): string => o.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 16) || 'opt';

export function questionButtons(q: QueuedQuestion): { text: string; callback_data: string }[][] {
  return [
    q.options.map((o) => ({ text: o, callback_data: encodeQuestion(q.qid, slug(o)) })),
    [{ text: 'Type my own', callback_data: encodeQuestion(q.qid, TYPE_SENTINEL) }],
  ];
}

const MONEY = /[$\u20ac\u00a3]\s?\d|\b\d[\d,.]*\s?(?:usd|usdc|eth|dollars?|euros?)\b/i;

/** Why this queue line may not go to the group, or null when it may. */
function refusal(r: Record<string, unknown>, env: NodeJS.ProcessEnv): string | null {
  for (const k of ['qid', 'what', 'onYes', 'pick']) {
    if (typeof r[k] !== 'string' || !(r[k] as string).trim()) return `no ${k}`;
  }
  if (!(PRIORITIES as readonly unknown[]).includes(r.priority)) return 'unknown priority';
  if (r.groupSafe !== true) return 'not marked groupSafe';
  const options = r.options;
  if (options !== undefined && !(Array.isArray(options) && options.length > 0 && options.every((o) => typeof o === 'string' && o.trim()))) {
    return 'bad options';
  }
  const all = [r.what, r.onYes, r.pick, ...((options as string[] | undefined) ?? [])].join('\n');
  if (MONEY.test(all)) return 'holds a money amount';
  const blocked = (env.ZOE_OPEN_QUESTIONS_BLOCK ?? '').split(',').map((w) => w.trim().toLowerCase()).filter(Boolean);
  if (blocked.some((w) => all.toLowerCase().includes(w))) return 'holds a blocked word';
  return null;
}

/** Pure. The queue in the order to ask, and the lines that may not be asked. */
export function parseQueue(raw: string, env: NodeJS.ProcessEnv = process.env): { questions: QueuedQuestion[]; refused: string[] } {
  // A Map keeps the first position of a qid, so rewording a question does not move it back.
  const last = new Map<string, Record<string, unknown>>();
  const refused: string[] = [];
  raw.split('\n').forEach((line, i) => {
    if (!line.trim()) return;
    try {
      const r = JSON.parse(line) as Record<string, unknown>;
      if (typeof r?.qid !== 'string' || !r.qid) throw new Error('no qid');
      last.set(r.qid, r);
    } catch {
      refused.push(`line ${i + 1}: unreadable`);
    }
  });
  const questions: QueuedQuestion[] = [];
  for (const [qid, r] of last) {
    if (r.withdrawn === true) continue;
    const why = refusal(r, env);
    if (why) {
      refused.push(`${qid}: ${why}`);
      continue;
    }
    const q: QueuedQuestion = {
      qid,
      what: r.what as string,
      onYes: r.onYes as string,
      pick: r.pick as string,
      priority: r.priority as Priority,
      options: (r.options as string[] | undefined) ?? ['Yes', 'No'],
    };
    try {
      questionButtons(q);
      questions.push(q);
    } catch {
      refused.push(`${qid}: too long for a button`);
    }
  }
  // Array.sort is stable: the same priority keeps the queue order.
  questions.sort((a, b) => rank(a) - rank(b));
  return { questions, refused };
}

const rank = (q: QueuedQuestion): number => PRIORITIES.indexOf(q.priority);

/** Pure. When the next reminder is due. */
export function reminderDueMs(s: OpenState): number {
  return s.remindedMs === null ? s.baseMs + FIRST_REMINDER_MS : s.remindedMs + NEXT_REMINDER_MS;
}

export function questionText(q: QueuedQuestion, slot: number, of: number): string {
  return [`Question ${slot} of ${of}`, q.what, '', `If yes: ${q.onYes}`, `My pick: ${q.pick}`].join('\n');
}

export function reminderText(count: number, chatId: number, messageId: number): string {
  const link = `https://t.me/c/${String(chatId).replace(/^-100/, '')}/${messageId}`;
  return `Reminder: ${count} question${count === 1 ? ' is' : 's are'} open. Start with this one: ${link}`;
}

const home = (): string => process.env.ZOE_HOME ?? join(homedir(), '.zao', 'zoe');
export const queuePath = (): string => join(home(), 'open-questions-queue.jsonl');
export const statePath = (): string => join(home(), 'open-questions.json');
export const logPath = (): string => join(home(), 'open-questions-log.jsonl');

/** Missing file = null. Any other read error throws: a state that cannot be read
 *  is not an empty one, and reading it as empty would ask everything again. */
async function readOrNull(path: string): Promise<string | null> {
  try {
    return await fs.readFile(path, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
    throw e;
  }
}

export async function readOpenState(): Promise<OpenState> {
  const raw = await readOrNull(statePath());
  if (raw === null) return emptyOpenState();
  const s = JSON.parse(raw) as OpenState;
  if (!Array.isArray(s?.open)) throw new Error('open-questions.json has no open list');
  return { ...emptyOpenState(), ...s };
}

async function writeOpenState(s: OpenState): Promise<void> {
  await fs.mkdir(dirname(statePath()), { recursive: true });
  const tmp = `${statePath()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(s, null, 2));
  await fs.rename(tmp, statePath());
}

export interface OpenQuestionsDeps {
  chatId: number;
  /** Resolves to the message id; throws when the message did not reach Telegram. */
  send: (text: string, opts: Record<string, unknown>) => Promise<number>;
  /** Take the buttons off a message and replace its text; throws when it could not. */
  close: (messageId: number, text: string) => Promise<void>;
  /** Best effort. */
  pin: (messageId: number) => Promise<void>;
  unpin: (messageId: number) => Promise<void>;
  now?: () => Date;
}

export interface TickResult {
  action: 'quiet' | 'answers-unread' | 'ok';
  answered: string[];
  sent: string[];
  displaced: string[];
  reminded: boolean;
}

/** One pass. The caller holds the tick lock. State is written after every
 *  step that Telegram has seen, so a crash repeats at most one message. */
export async function runOpenQuestionsTick(deps: OpenQuestionsDeps): Promise<TickResult> {
  const clock = deps.now ?? (() => new Date());
  const now = clock();
  const r: TickResult = { action: 'ok', answered: [], sent: [], displaced: [], reminded: false };
  if (quietEnabled() && inQuietWindow(now)) return { ...r, action: 'quiet' };

  const s = await readOpenState();
  const answers = await readAnswers();
  if (!answers.length && s.answersSeen) return { ...r, action: 'answers-unread' };
  if (answers.length) s.answersSeen = true;
  const answered = new Set(answers.map((a) => a.qid));

  const { questions, refused } = parseQueue((await readOrNull(queuePath())) ?? '');
  const fresh = refused.filter((x) => !s.refused.includes(x));
  if (fresh.length) console.error(`[zoe/open-questions] not asked: ${fresh.join('; ')}`);
  s.refused = refused;

  const tapped = s.open.filter((o) => answered.has(o.qid));
  if (tapped.length) {
    r.answered = tapped.map((o) => o.qid);
    s.open = s.open.filter((o) => !answered.has(o.qid));
    s.baseMs = now.getTime();
    s.remindedMs = null;
  }
  await writeOpenState(s);

  const byQid = new Map(questions.map((q) => [q.qid, q]));
  const silent = isSilentTime(now) ? { disable_notification: true } : {};
  const log = (kind: string, qid: string, messageId: number): Promise<void> =>
    fs
      .appendFile(logPath(), `${JSON.stringify({ at: clock().toISOString(), kind, qid, messageId, silent: 'disable_notification' in silent })}\n`)
      .catch((e) => console.error('[zoe/open-questions] log write failed:', (e as Error)?.message));

  const takeBack = async (o: OpenQuestion, text: string): Promise<void> => {
    await deps.close(o.messageId, text);
    s.open = s.open.filter((x) => x !== o);
    await writeOpenState(s);
    await deps.unpin(o.messageId);
    await log('closed', o.qid, o.messageId);
  };

  if (now.getTime() < s.retryAfterMs) return r;
  try {
    // Withdrawn, or no longer allowed in the group: it must not stay up.
    for (const o of [...s.open]) if (!byQid.has(o.qid)) await takeBack(o, 'This question is no longer needed.');

    const max = maxOpen();
    const waiting = questions.filter((q) => !answered.has(q.qid) && !s.open.some((o) => o.qid === q.qid));
    const total = Math.min(max, waiting.length + s.open.length);
    for (const q of waiting) {
      if (s.open.length >= max) {
        const ranked = s.open.map((o) => ({ o, rank: rank(byQid.get(o.qid) as QueuedQuestion) }));
        const least = ranked.reduce((a, b) => (b.rank >= a.rank ? b : a));
        if (rank(q) >= least.rank) break; // sorted: nothing after this is more important
        await takeBack(least.o, 'A more important question came up. This one will be asked again later.');
        r.displaced.push(least.o.qid);
      }
      let slot = 1;
      while (s.open.some((o) => o.slot === slot)) slot++;
      const messageId = await deps.send(questionText(q, slot, Math.max(total, slot)), {
        ...silent,
        reply_markup: { inline_keyboard: questionButtons(q) },
      });
      s.open.push({ qid: q.qid, slot, messageId });
      s.baseMs = now.getTime();
      s.remindedMs = null;
      await writeOpenState(s);
      r.sent.push(q.qid);
      await deps.pin(messageId);
      await log('question', q.qid, messageId);
    }

    if (s.open.length && now.getTime() >= reminderDueMs(s)) {
      const top = s.open.reduce((a, b) =>
        questions.indexOf(byQid.get(b.qid) as QueuedQuestion) < questions.indexOf(byQid.get(a.qid) as QueuedQuestion) ? b : a,
      );
      const messageId = await deps.send(reminderText(s.open.length, deps.chatId, top.messageId), silent);
      s.remindedMs = now.getTime();
      await writeOpenState(s);
      r.reminded = true;
      await log('reminder', top.qid, messageId);
    }
  } catch (e) {
    s.retryAfterMs = now.getTime() + RETRY_MS;
    await writeOpenState(s);
    throw e;
  }
  return r;
}
