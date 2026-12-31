/**
 * send-budget.ts - one gate every outbound ZOE Telegram send passes through.
 *
 * THE MEASURED PROBLEM (August 2026)
 * ----------------------------------
 * ZOE sent 4,709 Telegram messages in August against 12 replies from Zaal -
 * 392 sends per reply. His reply rate fell 93% from April while ZOE's volume
 * rose 28x. ZOE did not lose him on quality; it lost him on VOLUME. A person
 * who gets 150 messages a day from a bot stops reading the bot, and then the
 * one message that actually needed him is buried in the same stream as the
 * 149 that did not.
 *
 * WHY A GATE AND NOT 50 CALL-SITE EDITS
 * ------------------------------------
 * Fourteen modules send to Telegram and there are ~50 raw `bot.api.sendMessage`
 * call sites across scheduler.ts, index.ts, orchestrator-tick.ts,
 * always-open-topics.ts, posts/buttons.ts and caster/. telegram-routing.ts
 * claims in its own header to centralize "ALL message sends", but only 15 of
 * those sites actually route through it - so a per-call-site cap would be
 * wrong the day someone adds the 51st send.
 *
 * This wraps `bot.api.sendMessage` ITSELF, once, at boot. Every send - present
 * and future, routed or raw - passes through by construction. There is no
 * bypass to forget.
 *
 * WHAT THE FULL CORPUS SAYS (9,627 messages, 151 days)
 * ----------------------------------------------------
 * The analysis lane measured reply rate by intent, and the answer is not
 * "send less of everything" - it is "send less of one specific thing":
 *
 *   ANSWER     18.8% of traffic, 17.6% reply rate
 *   ASK        51.6% of traffic,  0.58% reply rate
 *   BROADCAST  29.6% of traffic,  1.97% reply rate
 *
 * Answering earns a reply about 30x more often than asking, and asking is half
 * of everything ZOE sends. Eight scheduled message types - 1,116 messages over
 * 151 days - drew ZERO replies: watchdog restarts, recurring status reports,
 * build-candidate approvals, cost reports, bot activity logs, agent-bus
 * relays, event promos, and affirmation prose. Those are the cut, and they are
 * cut FIRST rather than at the cap.
 *
 * The one thing that must NOT be cut: failure and breakage notices are the
 * class Zaal reliably answers. Alarms pass the gate and they never queue.
 *
 * WHERE THIS GATE CAN AND CANNOT REACH (measured 2026-08-27)
 * ---------------------------------------------------------
 * The analysis lane's send-site labels (zorca/docs/zoe-send-site-labels.md)
 * carry a first-line matcher per zero-reply type. Every one of them was run
 * against this source tree. Fifteen matchers, two hits:
 *
 *   `Fleet health `   -> brief.ts, i.e. already inside the morning brief
 *   `Team tracker - ` -> team-tracker.ts, reachable only via the /team
 *                        command, so its single message in 151 days is an
 *                        ANSWER to something Zaal typed
 *
 * The other thirteen - `=== ZAO FLEET`, `FLEET OUTPUT - `, `Ecosystem watch - `,
 * `BUILD CANDIDATE #`, `ZOL followed `, the two affirmation texts,
 * `Cost-of-pass `, `BUS from `, `BUS coordinator `, `watchdog`,
 * `froze -> restarted`, `FLEET BRAIN DOWN` - appear NOWHERE in this tree.
 * Nine of the twelve zero-reply types have no emitter here at all.
 *
 * So this gate is the chokepoint FOR THIS PROCESS, and only for it. It wraps
 * the grammy Api instance the ZOE bot owns, which is the actual Telegram send
 * call for every send this process makes. It is not the estate's chokepoint:
 * a VPS cron that posts to the Bot API on its own never enters this process
 * and therefore never touches this budget. Catching those needs a shared
 * chokepoint keyed on the RECIPIENT (Zaal's chat id) rather than the sender -
 * see DONE.md.
 *
 * `noise` HAS NO CALL SITE IN THIS REPO, ON PURPOSE
 * ------------------------------------------------
 * The class, its reserve and its tests are here and correct, and nothing in
 * this tree is tagged with it. That is not an omission to tidy up: every
 * candidate was checked against a matcher and none of them emit the measured
 * text. An earlier pass DID tag three of them - agent-bus relays, cost alerts,
 * fleet self-heals - by reading a module name and deciding it looked right.
 * All three were wrong, and each would have silenced a working sender while
 * the measured traffic carried on arriving.
 *
 * Do not tag anything `noise` from a name, a module path, or a resemblance.
 * The bar is a first-line matcher from the labels file that this tree actually
 * emits. A wrong `noise` tag is strictly worse than no tag: it silences
 * something nobody has checked, and that silence looks exactly like the budget
 * working. An untagged type is merely capped, and stays visible.
 *
 * Named exception, from the labels file: `BUILD CANDIDATE #` approvals must be
 * budgeted at the escalation PRODUCER, never at build-candidate.ts. Capping
 * the button module would suppress the approval UI while the sends kept coming.
 *
 * THE EIGHT CLASSES
 * -----------------
 *   reply   a direct answer to something Zaal said. ALWAYS passes, and does
 *           NOT count. Solicited traffic is not the problem: 12 replies a
 *           month is not what buried him.
 *   alarm   a failure or breakage notice. ALWAYS passes, NEVER queues, and
 *           counts. This is the highest-reply-rate traffic ZOE sends; a budget
 *           that delays an alarm has optimised away its own best signal.
 *   gated   a needs-you / approval / decision card. ALWAYS passes, and DOES
 *           count - it is the traffic the budget is protecting, so it has to
 *           be visible in the number.
 *   reminder  the one reminder for the set of open questions
 *           (open-questions.ts). ALWAYS passes, and does NOT count: up to 48 a
 *           day would spend the whole budget and drop her other messages. The
 *           questions themselves are `gated` and count. The night hold keeps it.
 *   status  ordinary notification. Capped. DROPPED past the cap.
 *   digest  brief / reflection / recap / team digest. Capped. DEFERRED past
 *           the cap into the next morning batch.
 *   noise   a type measured at zero replies over 151 days. Capped at a small
 *           RESERVE of the day's budget (ZOE_NOISE_SHARE, default 25%), so it
 *           is the first thing cut when the day gets busy rather than
 *           competing on equal terms with traffic he answers. Dropped past
 *           that reserve - never queued, because re-sending tomorrow what he
 *           ignored 1,116 times is not a saving.
 *   morning the ONE morning batch: the brief plus everything held since the
 *           last batch. ALWAYS passes, and does NOT count (changed 2026-09-19,
 *           Zaal: "Yes, stop counting it"). It used to count, and the drain goes
 *           out in chunks: 15 counted sends on 09-18 and 19 on 09-19, all before
 *           05:01 ET, against a cap of 3. Clearing YESTERDAY's queue spent
 *           TODAY's whole budget, so every digest that day was deferred into
 *           tomorrow's batch, which made tomorrow's batch bigger. 45 deferrals in
 *           three days, measured in send-budget-log.jsonl on the VPS. A drain is
 *           not new traffic; it is yesterday's, already paid for by being held.
 *           Added 2026-09-11, measured:
 *           with the cap at 3 and alarms + gated counting, the cap is spent
 *           before 09:00 UTC, so the brief and the drain of held items ran as
 *           `digest` and were DEFERRED - the flush queued itself, chunk by
 *           chunk, into tomorrow's flush. The queue held 41 fragments of
 *           "Held back yesterday (44 items)" nested in "(2/41) - [09:00
 *           digest] (2/38) ...". The flush was capped by the budget it drains,
 *           so nothing held ever reached Zaal. Brandon (DreamNet, 2026-09-11):
 *           "Never let a general message quota suppress real alerts."
 *
 * NOTHING IS SILENT. Every drop and every deferral is logged twice - a
 * console line for journald and a JSONL row for counting later. Every
 * delivered send gets a JSONL row too (outcome `sent`), so the file counts
 * what arrived as well as what did not. A budget that
 * quietly eats messages is a worse failure than the volume it fixes
 * (silent-failure-guard.md rule 6: a soft-fail must be LOUD).
 *
 * FAIL OPEN. If the state file cannot be read or written, the send goes
 * through and the error is logged. A broken budget file must never be able to
 * mute ZOE completely - the cost of a missed cap is one noisy day; the cost of
 * a mute is Zaal not hearing about a gated decision at all.
 *
 * DAY BOUNDARY is America/New_York, not UTC. Zaal wakes at 4:30am EST and the
 * morning brief fires 09:00 UTC (05:00 EDT). A UTC day boundary would reset
 * the budget at 8pm his time, mid-evening, which is not a day.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { holdSend, isHeldRelease, shouldHold, stripHeldRelease, stripOutageHint } from './quiet-window';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type SendClass = 'reply' | 'alarm' | 'gated' | 'reminder' | 'status' | 'digest' | 'noise' | 'morning';

export type SendOutcome = 'sent' | 'dropped' | 'deferred';

export interface SendDecision {
  outcome: SendOutcome;
  /** True when the send should actually reach Telegram. */
  allow: boolean;
  cls: SendClass;
  /** Counted sends BEFORE this one. */
  countBefore: number;
  /** Whether this send increments the daily counter. */
  counts: boolean;
  cap: number;
  /** Human-readable why, for the log. Never empty. */
  reason: string;
}

/** Per-class policy. The whole behaviour of the gate is this table. */
interface ClassPolicy {
  /** Passes even when the cap is spent. */
  alwaysPasses: boolean;
  /** Increments the daily counter. */
  counts: boolean;
  /** What happens when the cap is spent and it does not always pass. */
  overflow: 'dropped' | 'deferred';
}

const POLICY: Record<SendClass, ClassPolicy> = {
  reply: { alwaysPasses: true, counts: false, overflow: 'dropped' },
  // An alarm always passes AND never queues - both halves matter. Deferring a
  // breakage notice to the morning batch is the same as losing it.
  alarm: { alwaysPasses: true, counts: true, overflow: 'dropped' },
  gated: { alwaysPasses: true, counts: true, overflow: 'dropped' },
  reminder: { alwaysPasses: true, counts: false, overflow: 'dropped' },
  // `overflow` here is the default; ZOE_STATUS_HOLD=1 turns it into 'deferred' (policyFor).
  status: { alwaysPasses: false, counts: true, overflow: 'dropped' },
  digest: { alwaysPasses: false, counts: true, overflow: 'deferred' },
  noise: { alwaysPasses: false, counts: true, overflow: 'dropped' },
  // The drain of the deferred queue can never be deferred INTO that queue.
  morning: { alwaysPasses: true, counts: false, overflow: 'dropped' },
};

export const DEFAULT_DAILY_SEND_CAP = 20;

/** Runaway guard on the deferred queue: a broken cron must not grow it forever. */
export const MAX_DEFERRED = 200;

// ---------------------------------------------------------------------------
// Hourly ceiling on `gated`
// ---------------------------------------------------------------------------
//
// `gated` always passes the daily cap, which is right for a handful of sends
// that need Zaal and wrong for a loop. Under ZOE_ATTENTION his lane relays run
// as `gated` (attention.ts needsZaalSendClass), and the relay path is ON on
// the VPS (ZOE_RELAY_TG_ENABLED=true, read 2026-10-09T21:56Z), so a relay loop
// would have no limiter at all. Past the ceiling a gated send is DEFERRED to
// the morning batch, never dropped: it is still something Zaal needs.
//
// Active when ZOE_ATTENTION=1 or ZOE_GATED_HOURLY_CAP is set, so turning this
// on does not change today's grill-card behaviour (grill cards are gated too)
// until one of those is chosen. The window is PERSISTED in send-budget.json
// beside the daily counter (gatedAt). An in-process window was the first
// version and was wrong: a crash-restart loop would get 20 fresh gated sends
// per boot, and the relay dedupe (tg_pushed) is written after the send, so the
// same relay could go out once per restart (orchestrator2 review of #3866).

export const DEFAULT_GATED_HOURLY_CAP = 20;
const HOUR_MS = 60 * 60 * 1000;

/** The ceiling, or null when it is not active. */
export function gatedHourlyCap(env: NodeJS.ProcessEnv = process.env): number | null {
  const raw = env.ZOE_GATED_HOURLY_CAP;
  if (raw !== undefined && raw !== '') {
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_GATED_HOURLY_CAP;
  }
  // Read directly rather than importing attention.ts, which imports this file.
  return env.ZOE_ATTENTION === '1' ? DEFAULT_GATED_HOURLY_CAP : null;
}

/** The gated send times still inside the last hour (pure). */
export function pruneGatedWindow(gatedAt: readonly number[], nowMs: number): number[] {
  return gatedAt.filter((t) => Number.isFinite(t) && t <= nowMs && nowMs - t < HOUR_MS);
}

/**
 * Pure: turn an allowed `gated` decision into a deferral once the hourly
 * ceiling is reached. Every other decision passes through untouched.
 */
export function applyGatedCeiling(decision: SendDecision, gatedLastHour: number, hourlyCap: number | null): SendDecision {
  if (hourlyCap === null || decision.cls !== 'gated' || !decision.allow || gatedLastHour < hourlyCap) return decision;
  return {
    ...decision,
    outcome: 'deferred',
    allow: false,
    counts: false,
    reason: `gated hourly ceiling (${gatedLastHour}/${hourlyCap}) - queued for the next morning batch`,
  };
}

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

/** Daily cap. `ZOE_DAILY_SEND_CAP`; falls back to 20 on unset/garbage/<=0. */
export function dailySendCap(): number {
  const raw = Number(process.env.ZOE_DAILY_SEND_CAP);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : DEFAULT_DAILY_SEND_CAP;
}

/** Default share of the day's cap that measured-zero-reply traffic may use. */
export const DEFAULT_NOISE_SHARE = 0.25;

/**
 * Share of the cap available to the `noise` class. `ZOE_NOISE_SHARE`, a
 * fraction in (0, 1]; falls back to 0.25 on unset/garbage/out-of-range.
 */
export function noiseShare(): number {
  const raw = Number(process.env.ZOE_NOISE_SHARE);
  return Number.isFinite(raw) && raw > 0 && raw <= 1 ? raw : DEFAULT_NOISE_SHARE;
}

/**
 * The cap that actually applies to one class. Only `noise` differs: it gets a
 * reserve rather than the whole budget, which is what "cut first" means in
 * code - it runs out early instead of racing traffic Zaal answers.
 */
export function effectiveCap(cls: SendClass, cap: number): number {
  return cls === 'noise' ? Math.floor(cap * noiseShare()) : cap;
}

/** The gate enforces by default. `ZOE_SEND_BUDGET=off` disables it entirely. */
export function sendBudgetEnabled(): boolean {
  return (process.env.ZOE_SEND_BUDGET ?? '').toLowerCase() !== 'off';
}

function zoeHome(): string {
  return process.env.ZOE_HOME ?? join(homedir(), '.zao', 'zoe');
}

const stateFile = () => join(zoeHome(), 'send-budget.json');
const deferredFile = () => join(zoeHome(), 'send-deferred.jsonl');
const logFile = () => join(zoeHome(), 'send-budget-log.jsonl');

/** YYYY-MM-DD in Zaal's timezone. See the header on why not UTC. */
export function easternDay(now: Date = new Date()): string {
  // en-CA formats as YYYY-MM-DD, which is what we want as a sort-safe key.
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(now);
}

// ---------------------------------------------------------------------------
// Pure decision core (no IO - this is the part the tests pin)
// ---------------------------------------------------------------------------

/**
 * Decide what happens to a send, given how many counted sends have already
 * gone out today. Pure: same inputs, same answer, no clock, no disk.
 */
/**
 * ZOE_STATUS_HOLD=1 (default OFF): `status` overflows into the morning batch
 * instead of being dropped. Zaal, 2026-10-06: "make the status send class hold
 * instead of drop, before ZOE becomes the single route." Measured 2026-10-07:
 * the work-loop's own "claude CLI exited 1" report was the 16th status of the
 * day against a cap of 3 and was dropped - the one line saying the research
 * pipeline was broken never reached the phone. Read per call, not at module
 * load, so a running bot picks the flag up on restart and tests can toggle it.
 * Doc 2239 section 5, fix 2.
 */
export function statusHoldEnabled(): boolean {
  return process.env.ZOE_STATUS_HOLD === '1';
}

function policyFor(cls: SendClass): ClassPolicy {
  const base = POLICY[cls];
  if (cls === 'status' && statusHoldEnabled()) return { ...base, overflow: 'deferred' };
  return base;
}

export function decide(cls: SendClass, countedToday: number, cap: number): SendDecision {
  const policy = policyFor(cls);
  // `noise` runs out of budget early by design; every other class sees the
  // whole cap. Report the effective number so the log says what really bound.
  const limit = effectiveCap(cls, cap);
  const capSpent = countedToday >= limit;

  if (policy.alwaysPasses) {
    return {
      outcome: 'sent',
      allow: true,
      cls,
      countBefore: countedToday,
      counts: policy.counts,
      cap: limit,
      reason: capSpent
        ? `${cls} always passes (over cap ${countedToday}/${limit})`
        : `${cls} always passes (${countedToday}/${limit})`,
    };
  }

  if (!capSpent) {
    return {
      outcome: 'sent',
      allow: true,
      cls,
      countBefore: countedToday,
      counts: policy.counts,
      cap: limit,
      reason: `under cap (${countedToday}/${limit}${cls === 'noise' ? ' noise reserve' : ''})`,
    };
  }

  return {
    outcome: policy.overflow,
    allow: false,
    cls,
    countBefore: countedToday,
    counts: false, // a send that never left does not spend budget
    cap: limit,
    reason:
      policy.overflow === 'deferred'
        ? `cap spent (${countedToday}/${limit}) - queued for the next morning batch`
        : `${cls === 'noise' ? 'noise reserve' : 'cap'} spent (${countedToday}/${limit}) - dropped`,
  };
}

// ---------------------------------------------------------------------------
// Day state (counter), persisted so a restart cannot reset the cap
// ---------------------------------------------------------------------------

interface BudgetState {
  day: string;
  counted: number;
  /** Epoch ms of gated sends in the last hour (the hourly ceiling). Survives a restart. */
  gatedAt: number[];
}

let cached: BudgetState | null = null;

async function readState(now: Date): Promise<BudgetState> {
  const today = easternDay(now);
  if (cached && cached.day === today) return cached;
  // The gated window does NOT reset at midnight: an hour that straddles the day
  // boundary is still one hour. Only the daily counter follows the day.
  const carried = cached ? cached.gatedAt : null;
  try {
    const raw = await fs.readFile(stateFile(), 'utf8');
    const parsed = JSON.parse(raw) as Partial<BudgetState>;
    const gatedAt = pruneGatedWindow(
      carried ?? (Array.isArray(parsed.gatedAt) ? parsed.gatedAt.filter((t) => typeof t === 'number') : []),
      now.getTime(),
    );
    if (parsed.day === today && typeof parsed.counted === 'number' && parsed.counted >= 0) {
      cached = { day: today, counted: parsed.counted, gatedAt };
      return cached;
    }
    cached = { day: today, counted: 0, gatedAt };
    return cached;
  } catch {
    // Missing or corrupt file is the normal first-run case, not an incident.
  }
  cached = { day: today, counted: 0, gatedAt: carried ? pruneGatedWindow(carried, now.getTime()) : [] };
  return cached;
}

async function writeState(state: BudgetState): Promise<void> {
  try {
    await fs.mkdir(zoeHome(), { recursive: true });
    await fs.writeFile(stateFile(), JSON.stringify(state), 'utf8');
  } catch (err) {
    // Fail open, loudly. The in-memory counter still holds for this process.
    console.warn('[zoe/send-budget] could not persist counter:', (err as Error).message);
  }
}

/** How many counted sends have gone out today. For /budget-style status. */
export async function sendsToday(now: Date = new Date()): Promise<number> {
  return (await readState(now)).counted;
}

/** Test-only: forget the in-memory counter so a fresh ZOE_HOME is honoured. */
export function resetSendBudgetForTest(): void {
  cached = null;
}

// ---------------------------------------------------------------------------
// The log - a drop or a deferral is never silent
// ---------------------------------------------------------------------------

export interface SendLogRow {
  at: string;
  outcome: SendOutcome;
  cls: SendClass;
  chatId: number;
  countBefore: number;
  cap: number;
  reason: string;
  /** First 120 chars, so the log is greppable without becoming a transcript. */
  preview: string;
  /** On a `sent` row: whether it counted against the cap (replies do not). */
  counted?: boolean;
}

async function logDecision(row: SendLogRow): Promise<void> {
  // journald first: this is the line a human greps when ZOE goes quiet. Only
  // for a block - a delivered send is the normal case and gets the JSONL row
  // alone, so journald stays a list of what did NOT arrive.
  if (row.outcome !== 'sent') {
    console.warn(
      `[zoe/send-budget] ${row.outcome} ${row.cls} -> chat ${row.chatId}: ${row.reason} | ${row.preview}`,
    );
  }
  try {
    await fs.mkdir(zoeHome(), { recursive: true });
    await fs.appendFile(logFile(), `${JSON.stringify(row)}\n`, 'utf8');
  } catch (err) {
    console.warn('[zoe/send-budget] could not append send log:', (err as Error).message);
  }
}

/** Read the decision log (newest last). For selftests and a /sends command. */
export async function readSendLog(): Promise<SendLogRow[]> {
  try {
    const raw = await fs.readFile(logFile(), 'utf8');
    return raw
      .split('\n')
      .filter((l) => l.trim().length > 0)
      .map((l) => JSON.parse(l) as SendLogRow);
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// The deferred queue - briefs/digests/reflections wait for the morning
// ---------------------------------------------------------------------------

export interface DeferredSend {
  at: string;
  cls: SendClass;
  chatId: number;
  text: string;
}

/**
 * Every read-modify-write of the deferred file goes through this chain, so two
 * writers in this process never interleave. Without it, ten digests deferred in
 * the same tick each read the same file and each wrote it back with only their
 * own entry added: one survived, nine were lost with no warning (measured
 * 2026-10-10, send-budget-deferred-lock.test.ts). drainDeferred had the same
 * gap between its read and its clear. Same shape as attention.ts withTapsLock.
 */
let deferredQueue: Promise<unknown> = Promise.resolve();
function withDeferredLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = deferredQueue.then(fn, fn);
  deferredQueue = run.catch(() => undefined);
  return run;
}

export function deferSend(entry: DeferredSend): Promise<void> {
  return withDeferredLock(() => deferSendUnlocked(entry));
}

async function deferSendUnlocked(entry: DeferredSend): Promise<void> {
  try {
    await fs.mkdir(zoeHome(), { recursive: true });
    const existing = await readDeferred();
    const next = [...existing, entry];
    // Keep the newest MAX_DEFERRED. An overflowing queue is itself a finding,
    // so say how many were dropped rather than trimming quietly.
    if (next.length > MAX_DEFERRED) {
      const lost = next.length - MAX_DEFERRED;
      console.warn(
        `[zoe/send-budget] deferred queue over ${MAX_DEFERRED} - dropped ${lost} oldest entries`,
      );
    }
    const kept = next.slice(-MAX_DEFERRED);
    await fs.writeFile(deferredFile(), kept.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8');
  } catch (err) {
    console.warn('[zoe/send-budget] could not queue deferred send:', (err as Error).message);
  }
}

/** Everything currently waiting for the next morning batch. Non-destructive. */
export async function readDeferred(): Promise<DeferredSend[]> {
  try {
    const raw = await fs.readFile(deferredFile(), 'utf8');
    return raw
      .split('\n')
      .filter((l) => l.trim().length > 0)
      .map((l) => JSON.parse(l) as DeferredSend);
  } catch {
    return [];
  }
}

/**
 * Take everything waiting and clear the queue. The morning-brief job calls this
 * and sends the result as ONE message - the whole point is that yesterday's
 * deferred digests arrive as a single batch, not as the drip that caused this.
 */
export function drainDeferred(): Promise<DeferredSend[]> {
  return withDeferredLock(drainDeferredUnlocked);
}

async function drainDeferredUnlocked(): Promise<DeferredSend[]> {
  const entries = await readDeferred();
  if (entries.length === 0) return [];
  try {
    await fs.writeFile(deferredFile(), '', 'utf8');
  } catch (err) {
    console.warn('[zoe/send-budget] could not clear deferred queue:', (err as Error).message);
  }
  return entries;
}

/**
 * Put drained entries BACK on the queue after the batch send failed to leave
 * the process.
 *
 * `drainDeferred` clears the file before the send, so the held entries exist
 * only in the caller's local variable for the length of that one send. The
 * batch goes out through `sendChunkedToTelegram`, which swallows a per-chunk
 * error on purpose (one bad chunk must not drop the others) - so a Telegram
 * 429 or a network blip does not throw, the caller's `catch` never runs, and
 * the whole queue is gone with the run logged as a success. This is the undo.
 *
 * Restored entries go at the FRONT: they are older than anything queued since
 * the drain, and `MAX_DEFERRED` trimming keeps the newest, same as `deferSend`.
 */
export function requeueDeferred(entries: DeferredSend[]): Promise<void> {
  return withDeferredLock(() => requeueDeferredUnlocked(entries));
}

async function requeueDeferredUnlocked(entries: DeferredSend[]): Promise<void> {
  if (entries.length === 0) return;
  try {
    await fs.mkdir(zoeHome(), { recursive: true });
    const existing = await readDeferred();
    const next = [...entries, ...existing];
    if (next.length > MAX_DEFERRED) {
      const lost = next.length - MAX_DEFERRED;
      console.warn(
        `[zoe/send-budget] requeue over ${MAX_DEFERRED} - dropped ${lost} oldest entries`,
      );
    }
    const kept = next.slice(-MAX_DEFERRED);
    await fs.writeFile(deferredFile(), kept.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8');
  } catch (err) {
    console.warn('[zoe/send-budget] could not requeue deferred sends:', (err as Error).message);
  }
}

const BATCH_HEAD = 'Held back yesterday (';

/**
 * True for an entry that is a piece of an EARLIER batch rather than a held
 * message: the batch head, or a chunk of one ("(2/41) - [09:00 digest] ...").
 * Before the `morning` class existed the flush could be deferred, and each of
 * its chunks was queued as a new entry - so a batch built from the queue
 * nested the previous batch inside itself, and again the next day.
 */
export function isBatchFragment(text: string): boolean {
  const t = text.replace(/^\(\d+\/\d+\) /, '');
  return t.startsWith(BATCH_HEAD) || /^- \[\d{2}:\d{2} [a-z]+\] /.test(t);
}

const CHUNK_PREFIX = /^\((\d+)\/(\d+)\) /;

/**
 * Indexes of every entry that belongs to an earlier batch. isBatchFragment
 * alone is not enough: the chunker cuts at a blank line when it can, but at a
 * newline or a space when an item is long, so a chunk can START MID-ITEM
 * ("(20/41) Reply with your call and I log it..."). Measured on the live
 * queue 2026-09-11: 35 of 43 entries matched the text rule and 6 more were
 * such mid-item chunks. So a chunk "(k/N)" is also a fragment when a batch
 * head "(1/N) Held back yesterday (" with the same N was queued within two
 * minutes of it - the chunks of one send share its moment.
 */
export function batchFragmentIndexes(entries: DeferredSend[]): Set<number> {
  const out = new Set<number>();
  const heads: Array<{ n: string; ms: number }> = [];
  entries.forEach((e, i) => {
    if (!isBatchFragment(e.text)) return;
    out.add(i);
    const m = CHUNK_PREFIX.exec(e.text);
    if (m && m[1] === '1' && e.text.slice(m[0].length).startsWith(BATCH_HEAD)) {
      heads.push({ n: m[2], ms: Date.parse(e.at) });
    }
  });
  entries.forEach((e, i) => {
    const m = CHUNK_PREFIX.exec(e.text);
    if (!m || out.has(i)) return;
    const ms = Date.parse(e.at);
    if (heads.some((h) => h.n === m[2] && Math.abs(h.ms - ms) <= 120_000)) out.add(i);
  });
  return out;
}

/**
 * Render drained entries as one batched message body.
 *
 * Two things the old version did not do, both measured on 2026-09-11:
 *   - fragments of an earlier batch are LEFT OUT and counted, never nested;
 *   - an identical held message appears once, with how many times it was
 *     held ("Handoff: ... PARKED" was emitted every ten minutes).
 */
export function renderDeferredBatch(entries: DeferredSend[]): string {
  const frag = batchFragmentIndexes(entries);
  const fragments = frag.size;
  const groups = new Map<string, { first: DeferredSend; n: number }>();
  for (const [i, e] of entries.entries()) {
    if (frag.has(i)) continue;
    const key = `${e.cls}\u0000${e.text}`;
    const g = groups.get(key);
    if (g) g.n += 1;
    else groups.set(key, { first: e, n: 1 });
  }
  const items = [...groups.values()];
  const held = items.reduce((sum, g) => sum + g.n, 0);
  let head = `${BATCH_HEAD}${held} ${held === 1 ? 'item' : 'items'}, over the daily send cap):`;
  if (fragments > 0) {
    head += `\n(${fragments} ${fragments === 1 ? 'piece' : 'pieces'} of earlier held-back batches left out: copies of old digests the flush had re-queued.)`;
  }
  const body = items
    .map(({ first, n }) => {
      const time = first.at.slice(11, 16);
      return `- [${time} ${first.cls}]${n > 1 ? ` (x${n})` : ''} ${first.text}`;
    })
    .join('\n\n');
  return body ? `${head}\n\n${body}` : head;
}

// ---------------------------------------------------------------------------
// Class context - how a send says which class it is
// ---------------------------------------------------------------------------

const classStore = new AsyncLocalStorage<SendClass>();

/**
 * Run `fn` with every Telegram send inside it classed as `cls`.
 *
 * Used at three coarse points rather than at 50 call sites: the grammy
 * middleware (everything sent while handling an inbound update is a `reply`),
 * the digest-shaped cron jobs, and the gated/approval surfaces.
 */
export function runWithSendClass<T>(cls: SendClass, fn: () => T): T {
  return classStore.run(cls, fn);
}

/** The class in effect right now, or undefined outside any context. */
export function currentSendClass(): SendClass | undefined {
  return classStore.getStore();
}

const VALID: readonly SendClass[] = ['reply', 'alarm', 'gated', 'reminder', 'status', 'digest', 'noise', 'morning'];

/**
 * Resolve the class for one send. Precedence:
 *   1. an explicit `zoeSendClass` on the send options (a single call site
 *      that knows better than its surrounding job)
 *   2. the enclosing runWithSendClass context
 *   3. 'status' - the safe default, because an untagged autonomous send is
 *      exactly the kind of traffic the cap exists to bound.
 */
export function resolveSendClass(opts?: Record<string, unknown>): SendClass {
  const hint = opts?.zoeSendClass;
  if (typeof hint === 'string' && (VALID as readonly string[]).includes(hint)) {
    return hint as SendClass;
  }
  return currentSendClass() ?? 'status';
}

/** Options minus our private hint, so Telegram never sees it. */
export function stripSendClass(opts?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!opts || !('zoeSendClass' in opts)) return opts;
  const { zoeSendClass: _drop, ...rest } = opts;
  return rest;
}

// ---------------------------------------------------------------------------
// The gate
// ---------------------------------------------------------------------------

/** What a blocked send returns in place of a Telegram Message. */
export interface BlockedSendResult {
  message_id: 0;
  zoeSendBudget: SendOutcome;
}

function blockedResult(outcome: SendOutcome): BlockedSendResult {
  return { message_id: 0, zoeSendBudget: outcome };
}

/**
 * True when a send RESOLVED without reaching Telegram because this gate dropped
 * or deferred it.
 *
 * A blocked send deliberately does not throw, so `try/catch` cannot see it and
 * the resolved value is a non-null object - which means the ordinary
 * "did the send work" test, `result != null`, now answers YES for a message
 * that was never delivered. Any caller that writes durable state on the
 * strength of a send (a dedup marker, a cursor, a pinned message id) MUST check
 * this before recording delivery, or the gate turns a capped send into silent
 * data loss.
 */
export function wasSendBlocked(result: unknown): boolean {
  return (
    typeof result === 'object' &&
    result !== null &&
    typeof (result as { zoeSendBudget?: unknown }).zoeSendBudget === 'string'
  );
}

/** Thrown by `assertSendDelivered` when the gate blocked the send. */
export class SendBlockedError extends Error {
  readonly outcome: SendOutcome;
  constructor(outcome: SendOutcome) {
    super(`send budget ${outcome} - the message never reached Telegram`);
    this.name = 'SendBlockedError';
    this.outcome = outcome;
  }
}

/**
 * Pass a delivered send through; THROW when the gate blocked it.
 *
 * For the large class of callers whose failure branch is already correct - a
 * `catch` that logs and leaves the item unmarked so the next tick retries - the
 * only thing missing is that a blocked send never enters that branch, because
 * it resolves. Wrapping the send in this turns the gate's silent block into the
 * failure those callers already handle, instead of a success they record
 * durably for a message nobody received.
 *
 * Use it at the adapter that hands a send function to such a caller. Callers
 * that want to branch rather than throw should use `wasSendBlocked` directly.
 */
export function assertSendDelivered<T>(result: T): T {
  if (wasSendBlocked(result)) {
    throw new SendBlockedError((result as { zoeSendBudget: SendOutcome }).zoeSendBudget);
  }
  return result;
}

export type RawSend = (chatId: number, text: string, opts?: Record<string, unknown>) => Promise<unknown>;

/**
 * ZOE_TAG_ZAAL=1 (default off): put Zaal's @handle on a group message that is
 * important or needs his reply, so Telegram notifies him as a mention.
 *
 * Zaal, 2026-10-10 (seat grill item 76): "alwasy @ me if its imrpoant ro i
 * want a reply to it in telegram". "Important or wants a reply" is already a
 * fact the sender states: class `alarm` (something broke) and class `gated`
 * (needs Zaal). Status, digest and noise are not tagged, or the mention stops
 * meaning anything (noisy-signal-guard). A DM is never tagged: it already
 * notifies, and a mention of yourself in your own DM is noise.
 *
 * The handle is ZOE_ZAAL_TG_HANDLE, default `bettercallzaal`. Plain text, so it
 * is safe under both Markdown and HTML parse modes.
 */
export function tagZaalEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ZOE_TAG_ZAAL === '1';
}

export function zaalTgHandle(env: NodeJS.ProcessEnv = process.env): string {
  const h = (env.ZOE_ZAAL_TG_HANDLE ?? '').trim().replace(/^@/, '');
  return /^[A-Za-z0-9_]{4,32}$/.test(h) ? h : 'bettercallzaal';
}

const TG_MAX_MESSAGE = 4096;
const TAGGED_CLASSES: ReadonlySet<SendClass> = new Set<SendClass>(['alarm', 'gated', 'reminder']);

export function tagForZaal(
  text: string,
  cls: SendClass,
  chatId: number | string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (!tagZaalEnabled(env) || !TAGGED_CLASSES.has(cls)) return text;
  if (!(Number(chatId) < 0)) return text; // groups and supergroups have negative ids
  const handle = `@${zaalTgHandle(env)}`;
  if (text.toLowerCase().includes(handle.toLowerCase())) return text;
  // Telegram rejects a message over 4096 characters. A message that only fits
  // untagged goes out untagged: delivered beats mentioned.
  if (text.length + handle.length + 1 > TG_MAX_MESSAGE) return text;
  return `${handle} ${text}`;
}

/**
 * Wrap a raw send with the budget. The returned function has the same shape,
 * so it can be dropped in anywhere `bot.api.sendMessage` was used.
 *
 * A blocked send resolves (it never throws and never rejects) with
 * `{ message_id: 0, zoeSendBudget }` - callers that read `message_id` to arm
 * reply context get a falsy id rather than a crash.
 */
export function gateSend(raw: RawSend, now: () => Date = () => new Date()): RawSend {
  // Arity is preserved for plain sends: some grammy call sites (and the tests
  // that inject a fake send) treat a trailing undefined options arg as a
  // different call. Same guard tg-chunk.ts carries, for the same reason.
  const passThrough = (chatId: number, text: string, clean?: Record<string, unknown>) =>
    clean === undefined ? raw(chatId, text) : raw(chatId, text, clean);

  return async (chatId, rawText, opts) => {
    const heldRelease = isHeldRelease(opts);
    const clean = stripHeldRelease(stripOutageHint(stripSendClass(opts)));
    // Tag before anything else reads the text, so the budget log, a deferred
    // copy and the delivered message all carry the same words.
    const text = tagForZaal(rawText, resolveSendClass(opts), chatId);

    // THE QUIET WINDOW (quiet-window.ts), before the budget and independent of
    // it: at night a send is held with its buttons and sent in the morning. A
    // held send resolves exactly like a budget-deferred one, so every caller
    // that already checks wasSendBlocked does the right thing unchanged. If
    // the queue cannot be written, only an alarm goes out; anything else is
    // parked and reported as dropped, because it will not be released.
    const cls = resolveSendClass(opts);
    if (!heldRelease && shouldHold(cls, opts, now())) {
      const held = await holdSend({ at: now().toISOString(), cls, chatId, text, ...(clean ? { opts: clean } : {}) });
      if (held !== 'send') {
        const outcome: SendOutcome = held === 'held' ? 'deferred' : 'dropped';
        await logDecision({
          at: now().toISOString(),
          outcome,
          cls,
          chatId,
          countBefore: 0,
          cap: 0,
          reason: held === 'held' ? 'quiet window - held until morning' : 'quiet window - queue unwritable, parked, not sent',
          preview: text.slice(0, 120),
        }).catch(() => {});
        return blockedResult(outcome);
      }
    }
    if (!sendBudgetEnabled()) return passThrough(chatId, text, clean);

    // The morning release of a send held overnight (card 10414): already
    // decided, so it is delivered and logged, never charged or deferred again.
    if (heldRelease) {
      const releasedAt = now().toISOString();
      const result = await passThrough(chatId, text, clean);
      await logDecision({
        at: releasedAt,
        outcome: 'sent',
        cls,
        chatId,
        countBefore: 0,
        cap: 0,
        reason: 'quiet window release - held overnight, not new spend',
        preview: text.slice(0, 120),
        counted: false,
      }).catch(() => {});
      return result;
    }

    let decision: SendDecision;
    let state: BudgetState;
    try {
      const at = now();
      state = await readState(at);
      decision = applyGatedCeiling(
        decide(resolveSendClass(opts), state.counted, dailySendCap()),
        pruneGatedWindow(state.gatedAt, at.getTime()).length,
        gatedHourlyCap(),
      );
    } catch (err) {
      // Fail OPEN, loudly. Never let a broken budget mute ZOE.
      console.warn('[zoe/send-budget] gate failed open:', (err as Error).message);
      return passThrough(chatId, text, clean);
    }

    const at = now().toISOString();

    if (!decision.allow) {
      if (decision.outcome === 'deferred') {
        await deferSend({ at, cls: decision.cls, chatId, text });
      }
      await logDecision({
        at,
        outcome: decision.outcome,
        cls: decision.cls,
        chatId,
        countBefore: decision.countBefore,
        cap: decision.cap,
        reason: decision.reason,
        preview: text.slice(0, 120),
      });
      return blockedResult(decision.outcome);
    }

    const result = await passThrough(chatId, text, clean);
    const sentMs = Date.parse(at);
    const isGated = decision.cls === 'gated';
    if (decision.counts || isGated) {
      cached = {
        day: state.day,
        counted: decision.counts ? state.counted + 1 : state.counted,
        gatedAt: isGated ? [...pruneGatedWindow(state.gatedAt, sentMs), sentMs] : state.gatedAt,
      };
      await writeState(cached);
    }
    // A delivered send is logged too. Until 2026-09-17 only blocks were, so the
    // log could show everything the budget stopped and nothing it let through:
    // success was invisible and failure was loud, and a reader counting the
    // file concluded ZOE delivered nothing (doc 2432 follow-through). The
    // "under 5 a day" target cannot be checked without this row.
    await logDecision({
      at,
      outcome: 'sent',
      cls: decision.cls,
      chatId,
      countBefore: decision.countBefore,
      cap: decision.cap,
      reason: decision.reason,
      preview: text.slice(0, 120),
      counted: decision.counts,
    });
    return result;
  };
}

/**
 * Install the gate on a live grammy bot, in place. Call once, at boot, before
 * any handler or cron is registered.
 *
 * Wrapping `bot.api.sendMessage` rather than each caller is deliberate: it is
 * the one thing every path already goes through, so a send added tomorrow is
 * budgeted without anyone remembering to budget it.
 */
export function installSendBudget(bot: { api: { sendMessage: RawSend } }): void {
  const raw = bot.api.sendMessage.bind(bot.api) as RawSend;
  const gated = gateSend(raw);
  bot.api.sendMessage = ((chatId: number, text: string, opts?: Record<string, unknown>) =>
    gated(chatId, text, opts)) as typeof bot.api.sendMessage;
}
