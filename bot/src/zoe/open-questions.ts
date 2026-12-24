/**
 * open-questions.ts - keep a small set of questions open in ZAAL BOTZ, refill
 * it after each tap, and send one reminder for the whole set (ORD-2552).
 *
 * With ZOE_OPEN_QUESTIONS=1 a scheduler tick runs every minute:
 *   1. A question with an answer in answers.jsonl leaves the set. The answered
 *      ids are kept in the state file too, so a row lost from answers.jsonl
 *      after this has read it does not bring a question back.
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
 * While the quiet window (quiet-window.ts) holds sends, this sends nothing,
 * with one exception: he answered a question in the last 15 minutes. Then the
 * refill goes out, silent, as a reply to him. A reminder never does.
 *
 * NUMBERS. A question keeps the number it was sent with and a refill takes the
 * free number. Renumbering would mean editing open messages, and an edit that
 * crosses a tap would put live buttons back on an answered question.
 *
 * THE GROUP IS READ BY OTHERS. A queue line must carry `groupSafe: true`, set
 * by whoever wrote the question. As a backstop, a line is not sent when it
 * names a currency, holds a number with a currency sign, token or k/m/bn, or
 * holds a word from ZOE_OPEN_QUESTIONS_BLOCK (comma list). It is a word check:
 * "five hundred" passes. The writer still has to read the text.
 *
 * TYPED ANSWERS. Every question sent is recorded in message-context.ts, so a
 * reply to it is saved as its answer; a pass records it again if that was lost.
 * "Type my own" leaves the text and the buttons (open-question-tap.ts), and the
 * next pass closes a question that was answered in words.
 *
 * THE CHAT BREAKER (bot-update-guards.ts) refuses a chat for 5 minutes above 8
 * sends and edits in 60 seconds. Every answer costs one more (the edit after a
 * tap, or the thank-you after a reply), so a send goes out only when the calls
 * just made, the answers just given and one per open question still fit. A full
 * set goes out as 4, then 1. Other ZOE messages in the same group are not counted.
 *
 * A tap only records an answer (open-question-tap.ts). Nothing here acts
 * on one, and an id that other code acts on is refused (RESERVED_PREFIXES).
 *
 * Files, all under ZOE_HOME: open-questions-queue.jsonl (append only, written
 * by scripts/zao-ops/zao-question-add; the last line for a qid wins),
 * open-questions.json (state), open-questions-log.jsonl (one row per send).
 */
import { promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { breakerOptionsFromEnv, DEFAULT_BREAKER_MAX, DEFAULT_BREAKER_WINDOW_MS } from '../bot-update-guards';
import { topicFromQid } from './always-open-topics';
import { readAnswers } from './answers';
import { getMessageContext, recordMessageContext } from './message-context';
import { encodeQuestion, TYPE_SENTINEL } from './questions';
import { easternMinute, inQuietWindow, quietEnabled } from './quiet-window';

export const FIRST_REMINDER_MS = 15 * 60_000;
export const NEXT_REMINDER_MS = 30 * 60_000;
/** He is at it: he answered a question this recently. Not longer than
 *  FIRST_REMINDER_MS, or a reminder could go out in the night hold. */
export const TAPPING_MS = 15 * 60_000;
/** After a send that did not arrive. A retry each minute would queue a copy each minute. */
export const RETRY_MS = 15 * 60_000;
/** A question that failed twice waits longer than the rest, so one that can
 *  never be sent does not hold up the others. */
export const FAILED_QUESTION_MS = 60 * 60_000;
/** Added to the breaker's window, because a call lands a little after it is counted. */
export const BREAKER_MARGIN_MS = 30_000;
/** Tries to take the buttons off a question answered in words. */
const CLOSE_TRIES = 3;
export const MAX_TEXT = 1000;
export const MAX_OPTION = 40;
/** An answer to an id with one of these makes other code act: task- closes a
 *  board task, research- starts research, rl- writes to a lane
 *  (orchestrator-tick.ts), q- posts a follow-up question. Topic ids
 *  (topicFromQid) are reserved too. zao-question-add holds the same list. */
export const RESERVED_PREFIXES = ['task-', 'research-', 'rl-', 'q-'] as const;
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
  /** Answered in words: the buttons still have to come off. */
  closing: (OpenQuestion & { tries: number })[];
  /** When each recent send and edit was made, in ms. */
  calls: number[];
  /** Last question sent or tap seen, in ms. The first reminder counts from here. */
  baseMs: number;
  /** Last reminder since baseMs, or null. */
  remindedMs: number | null;
  retryAfterMs: number;
  /** His last answer to a question of the set, in ms. */
  tapMs: number;
  /** Every qid seen answered. Not empty while answers.jsonl reads empty = a fault. */
  answered: string[];
  /** qid -> when it may be tried again, for questions that did not arrive. */
  failed: Record<string, number>;
  /** Queue lines refused last time, so each is logged once and not each minute. */
  refused: string[];
}

export const emptyOpenState = (): OpenState => ({
  open: [],
  closing: [],
  calls: [],
  baseMs: 0,
  remindedMs: null,
  retryAfterMs: 0,
  tapMs: 0,
  answered: [],
  failed: {},
  refused: [],
});

export function openQuestionsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ZOE_OPEN_QUESTIONS === '1';
}

export function maxOpen(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.ZOE_OPEN_QUESTIONS_MAX);
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : 5;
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

/** A currency named at all, a sign next to a number, a number next to a token, or 5k / 1.5m / 2bn. */
const MONEY = [
  /\b(?:usd[ct]?|dai|eur|gbp|btc|bitcoins?|w?eth|ethereum|dollars?|bucks?|euros?|cents?)\b/i,
  /\d\s?(?:usd[ct]?|dai|eur|gbp|btc|w?eth)\b/i,
  /\p{Sc}\s?[\d.]|\d\s?\p{Sc}/u,
  /\d\s?(?:sol|pol|matic|pounds?|quid|grand)\b|\b(?:sol|pol|matic)\s?\d/i,
  /\d(?:k|m|mm|bn)\b/i,
];

/** Why this queue line may not go to the group, or null when it may. */
function refusal(r: Record<string, unknown>, env: NodeJS.ProcessEnv): string | null {
  for (const k of ['qid', 'what', 'onYes', 'pick']) {
    if (typeof r[k] !== 'string' || !(r[k] as string).trim()) return `no ${k}`;
  }
  const qid = r.qid as string;
  if (!/^[A-Za-z0-9_-]+$/.test(qid)) return 'id may hold only letters, digits, _ and -';
  const id = qid.toLowerCase();
  if (RESERVED_PREFIXES.some((p) => id.startsWith(p)) || topicFromQid(id) !== null) return 'reserved id prefix';
  if (!(PRIORITIES as readonly unknown[]).includes(r.priority)) return 'unknown priority';
  if (r.groupSafe !== true) return 'not marked groupSafe';
  const options = r.options;
  if (options !== undefined && !(Array.isArray(options) && options.length > 0 && options.every((o) => typeof o === 'string' && o.trim()))) {
    return 'bad options';
  }
  const labels = (options as string[] | undefined) ?? [];
  if (labels.length > 8 || labels.some((o) => o.length > MAX_OPTION)) return 'options too long';
  if (new Set(labels.map(slug)).size !== labels.length) return 'two options would store the same answer';
  const all = [r.what, r.onYes, r.pick, ...labels].join('\n');
  if (all.length > MAX_TEXT) return `over ${MAX_TEXT} characters`;
  if (MONEY.some((re) => re.test(all))) return 'holds a money amount';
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

/** `more`: how many wait behind the open ones. */
export function questionText(q: QueuedQuestion, slot: number, of: number, more: number): string {
  return [`Grill: ${of} open, ${more || 'no'} more after these`, `Question ${slot} of ${of}`, q.what, '', `If yes: ${q.onYes}`, `My pick: ${q.pick}`].join('\n');
}

export function reminderText(count: number, chatId: number, messageId: number): string {
  const link = `https://t.me/c/${String(chatId).replace(/^-100/, '')}/${messageId}`;
  if (count === 1) return `Reminder: 1 question is open: ${link}`;
  return `Reminder: ${count} questions are open. Start with this one: ${link}\nTo type an answer, reply to the question itself, not to this message.`;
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
  if (!Array.isArray(s?.open) || !Array.isArray(s.answered)) throw new Error('open-questions.json has no open or answered list');
  return { ...emptyOpenState(), ...s };
}

/** Is this question open (and is this its message, when one is given)? A state that cannot be read counts
 *  as yes: a question left standing is better than one with no text or buttons. */
export async function isOpenQuestion(qid: string, messageId?: number): Promise<boolean> {
  if (!openQuestionsEnabled()) return false;
  try {
    return (await readOpenState()).open.some((o) => o.qid === qid && (messageId === undefined || o.messageId === messageId));
  } catch (e) {
    console.error('[zoe/open-questions] state unreadable:', (e as Error)?.message);
    return true;
  }
}

/** What to tell him about his answer, read back from the files. "left" counts the open ones and the waiting ones. */
export async function answerReceipt(qid: string): Promise<{ saved: boolean; text: string }> {
  const notSaved = { saved: false, text: 'Not saved. Please try again.' };
  try {
    const { questions } = parseQueue((await readOrNull(queuePath())) ?? '');
    const answers = await readAnswers();
    if (!answers.some((a) => a.qid === qid)) return notSaved;
    const answered = new Set([...(await readOpenState()).answered, ...answers.map((a) => a.qid)]);
    return { saved: true, text: `Saved. ${questions.filter((q) => !answered.has(q.qid)).length} left.` };
  } catch (e) {
    console.error('[zoe/open-questions] receipt failed:', (e as Error)?.message);
    return (await readAnswers({ qid })).length ? { saved: true, text: 'Saved.' } : notSaved;
  }
}

async function writeOpenState(s: OpenState): Promise<void> {
  await fs.mkdir(dirname(statePath()), { recursive: true });
  const tmp = `${statePath()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(s, null, 2));
  await fs.rename(tmp, statePath());
}

export interface OpenQuestionsDeps {
  chatId: number;
  /** Resolves to the message id; throws when the message did not reach Telegram.
   *  `asked`: he is answering right now, so this is a reply to him. */
  send: (text: string, opts: Record<string, unknown>, asked: boolean) => Promise<number>;
  /** Take the buttons off a message and replace its text; throws when it could not. */
  close: (messageId: number, text: string) => Promise<void>;
  /** Remember that a reply to this message answers this question. Default: message-context.ts. */
  link?: (messageId: number, qid: string) => Promise<void>;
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
  const s = await readOpenState();
  const answers = await readAnswers();
  if (!answers.length && s.answered.length) return { ...r, action: 'answers-unread' };
  const answered = new Set([...s.answered, ...answers.map((a) => a.qid)]);
  s.answered = [...answered];
  const tapped = s.open.filter((o) => answered.has(o.qid));
  const taps = answers.filter((a) => tapped.some((o) => o.qid === a.qid)).map((a) => Date.parse(a.ts));
  s.tapMs = Math.max(s.tapMs, ...taps.filter(Number.isFinite));
  const tapping = now.getTime() - s.tapMs < TAPPING_MS;
  const held = quietEnabled() && inQuietWindow(now);
  if (held && !tapping) return { ...r, action: 'quiet' };

  const { questions, refused } = parseQueue((await readOrNull(queuePath())) ?? '');
  const fresh = refused.filter((x) => !s.refused.includes(x));
  if (fresh.length) console.error(`[zoe/open-questions] not asked: ${fresh.join('; ')}`);
  s.refused = refused;

  if (tapped.length) {
    r.answered = tapped.map((o) => o.qid);
    // A tap already took the buttons off (open-question-tap.ts). A typed or spoken answer did not.
    const byButton = new Set(answers.filter((a) => a.sender === 'zaalbotz-btn').map((a) => a.qid));
    s.closing.push(...tapped.filter((o) => !byButton.has(o.qid)).map((o) => ({ ...o, tries: 0 })));
    s.open = s.open.filter((o) => !answered.has(o.qid));
    s.baseMs = now.getTime();
    s.remindedMs = null;
  }
  await writeOpenState(s);

  const byQid = new Map(questions.map((q) => [q.qid, q]));
  const silent = held || isSilentTime(now) ? { disable_notification: true } : {};
  const log = (kind: string, qid: string, messageId: number): Promise<void> =>
    fs
      .appendFile(logPath(), `${JSON.stringify({ at: clock().toISOString(), kind, qid, messageId, silent: 'disable_notification' in silent })}\n`)
      .catch((e) => console.error('[zoe/open-questions] log write failed:', (e as Error)?.message));

  const store =
    deps.link ??
    (async (messageId: number, qid: string): Promise<void> => {
      if ((await getMessageContext(messageId, deps.chatId))?.qid !== qid) await recordMessageContext(messageId, { chatId: deps.chatId, qid });
    });
  const link = (messageId: number, qid: string): Promise<void> =>
    store(messageId, qid).catch((e) => console.error(`[zoe/open-questions] reply link for ${qid} failed:`, (e as Error)?.message));
  for (const o of s.open) await link(o.messageId, o.qid);

  const breaker = breakerOptionsFromEnv(process.env);
  const since = (breaker.windowMs ?? DEFAULT_BREAKER_WINDOW_MS) + BREAKER_MARGIN_MS;
  const recent = (ms: number): boolean => clock().getTime() - ms < since;
  s.calls = s.calls.filter(recent);
  const justAnswered = answers.filter((a) => recent(Date.parse(a.ts))).length;
  /** Do `calls` more fit, with one left for each question open afterwards? */
  const fits = (calls: number, openAfter: number): boolean =>
    s.calls.length + justAnswered + calls + openAfter <= (breaker.max ?? DEFAULT_BREAKER_MAX);
  const count = (): number => s.calls.push(clock().getTime());

  const takeBack = async (o: OpenQuestion, text: string): Promise<void> => {
    count();
    await deps.close(o.messageId, text);
    s.open = s.open.filter((x) => x !== o);
    await writeOpenState(s);
    await deps.unpin(o.messageId);
    await log('closed', o.qid, o.messageId);
  };

  if (now.getTime() < s.retryAfterMs) return r;
  for (const o of [...s.closing]) {
    if (!fits(1, s.open.length)) return r;
    count();
    try {
      await deps.close(o.messageId, `Answered (${o.qid}).`);
      s.closing = s.closing.filter((x) => x !== o);
      await deps.unpin(o.messageId);
    } catch (e) {
      // It is answered, so a message that cannot be edited must not hold up the others.
      console.error(`[zoe/open-questions] could not close ${o.qid}:`, (e as Error)?.message);
      if (++o.tries >= CLOSE_TRIES) s.closing = s.closing.filter((x) => x !== o);
    }
    await writeOpenState(s);
  }
  try {
    // Withdrawn, or no longer allowed in the group: it must not stay up.
    for (const o of s.open.filter((x) => !byQid.has(x.qid))) {
      if (!fits(1, s.open.length - 1)) return r;
      await takeBack(o, 'This question is no longer needed.');
    }

    const max = maxOpen();
    const waiting = questions.filter((q) => !answered.has(q.qid) && now.getTime() >= (s.failed[q.qid] ?? 0) && !s.open.some((o) => o.qid === q.qid));
    const all = questions.filter((q) => !answered.has(q.qid)).length;
    const total = Math.min(max, all);
    for (const q of waiting) {
      if (s.open.length >= max) {
        const ranked = s.open.map((o) => ({ o, rank: rank(byQid.get(o.qid) as QueuedQuestion) }));
        const least = ranked.reduce((a, b) => (b.rank >= a.rank ? b : a));
        if (rank(q) >= least.rank) break; // sorted: nothing after this is more important
        if (!fits(2, s.open.length)) return r;
        await takeBack(least.o, 'A more important question came up. This one will be asked again later.');
        r.displaced.push(least.o.qid);
      }
      if (!fits(1, s.open.length + 1)) return r;
      let slot = 1;
      while (s.open.some((o) => o.slot === slot)) slot++;
      s.failed[q.qid] = now.getTime() + (q.qid in s.failed ? FAILED_QUESTION_MS : RETRY_MS);
      count();
      const messageId = await deps.send(
        questionText(q, slot, Math.max(total, slot), all - total),
        { ...silent, reply_markup: { inline_keyboard: questionButtons(q) } },
        tapping,
      );
      delete s.failed[q.qid];
      s.open.push({ qid: q.qid, slot, messageId });
      s.baseMs = now.getTime();
      s.remindedMs = null;
      await writeOpenState(s);
      await link(messageId, q.qid);
      r.sent.push(q.qid);
      await deps.pin(messageId);
      await log('question', q.qid, messageId);
    }

    if (s.open.length && fits(1, s.open.length) && now.getTime() >= reminderDueMs(s)) {
      const top = s.open.reduce((a, b) =>
        questions.indexOf(byQid.get(b.qid) as QueuedQuestion) < questions.indexOf(byQid.get(a.qid) as QueuedQuestion) ? b : a,
      );
      count();
      const messageId = await deps.send(reminderText(s.open.length, deps.chatId, top.messageId), silent, false);
      s.remindedMs = now.getTime();
      await writeOpenState(s);
      // With one question open a reply to the reminder can only mean that one.
      if (s.open.length === 1) await link(messageId, top.qid);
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
