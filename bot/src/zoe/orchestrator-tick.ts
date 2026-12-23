/**
 * orchestrator-tick.ts - VPS cron tick for the durable orchestrator.
 *
 * Stage 1 (shipped): detects Zaal's tapped answers + posts next questions.
 * Stage 2 (this file): ACTS on answers - enqueues research, marks tasks done, or asks next question.
 *
 * When ZOE_ORCHESTRATOR_ENABLED === 'true', this runs every 5 min via cron
 * to drive a one-question-at-a-time loop autonomously. Zaal taps answers to
 * button questions in ZAAL BOTZ Claude Code topic; the tick detects those
 * answers and classifies them into ACTIONS (research, board_done, ask_next).
 *
 * Design:
 *  - Read recent/<group_id>.json for Zaal's tapped answers ([answer:qid] format)
 *  - Detect NEW answers since the last stored pointer (lastSeenTs)
 *  - Classify each answer via classifyAnswer() -> AnswerAction
 *  - Execute the action:
 *    * research: call enqueueWork(topic) to queue research for the work loop
 *    * board_done: PATCH the team tracker task to status 'done'
 *    * ask_next: post the next question with buttons (Stage 1 behavior)
 *  - Update state pointer
 *
 * Safe by design:
 *  - DISABLED by default (ZOE_ORCHESTRATOR_ENABLED env flag)
 *  - Zaal-only (silently skips non-Zaal answers)
 *  - Empty queue = no messages
 *  - File-locked (one-instance only, mirrors work-loop.ts pattern)
 *  - Daily cap (ZOE_ORCHESTRATOR_DAILY, default 20)
 *  - Best-effort: one action failure doesn't kill the tick
 *  - Never: LLM calls, posts to Farcaster/X, DMs outside General, casts, spends, on-chain, merges PRs, builds/writes code
 */

import { promises as fs } from 'node:fs';
import { acquireTickLock, releaseTickLock } from './tick-lock';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { parseQuestionCallback, encodeQuestion, type ParsedQuestion } from './questions';
import { routeQuestionToTopic, resolveQuestionTopic, openQuestionCapReport } from './telegram-routing';
import { wasSendBlocked } from './send-budget';
import { pushRecent, ZOE_PATHS } from './memory';
import { readAnswers } from './answers';
import { enqueueWork } from './work-loop';
import { pushInboundRelays, sendRelayReply, laneFromReplyQid } from './relay-bridge';
import { recordMessageContext } from './message-context';
import { armPendingAnswer } from './pending-answers';
import { startNudge, stopNudge, markPinged, dueTracks, nudgeLadderEnabled, openTracks } from './nudge-ladder';
import { refillOpenThings, clearOpenThing, topicFromQid, type TopicOpenThingState } from './always-open-topics';
import { topicNameForThread } from './topic-router';
import { featureRan } from './feature-ran';

const ORCHESTRATOR_STATE_PATH = (): string =>
  join(process.env.ZOE_HOME ?? join(homedir(), '.zao', 'zoe'), 'orchestrator-state.json');
const ORCHESTRATOR_LOCK = (): string =>
  join(process.env.ZOE_HOME ?? join(homedir(), '.zao', 'zoe'), 'orchestrator.lock');
const ORCHESTRATOR_COUNTER = (): string =>
  join(process.env.ZOE_HOME ?? join(homedir(), '.zao', 'zoe'), 'orchestrator-count.json');

const LOCK_STALE_MS = 30 * 60 * 1000; // 30 min staleness threshold
const DAILY_CAP = Math.max(1, Number(process.env.ZOE_ORCHESTRATOR_DAILY ?? 20));

/**
 * Question-answer rule table (v1). Maps (qid, tappedValue) -> next qid.
 * If no rule matches, decideNextQuestion returns null (silent, no next question).
 *
 * Example flow:
 *  - q1: "What are you shipping?" -> user taps "Music feature"
 *  - Rule matches (q1, "Music feature") -> next is q2
 *  - q2: "When?" -> user taps "This week"
 *  - Rule matches (q2, "This week") -> next is q3 (or null = done)
 *
 * SIMPLE rules only. v1 does NOT call an LLM for follow-ups.
 */
const DECISION_TABLE: Array<{
  fromQid: string;
  onValue: string;
  toQid: string;
  options: string[];
}> = [
  // Starter question: "What's the priority for next?"
  {
    fromQid: 'q-priority-what',
    onValue: 'Research',
    toQid: 'q-priority-research-depth',
    options: ['Quick overview', 'Deep dive', 'Full audit'],
  },
  {
    fromQid: 'q-priority-what',
    onValue: 'Code',
    toQid: 'q-priority-code-type',
    options: ['Bug fix', 'Feature', 'Refactor'],
  },
  {
    fromQid: 'q-priority-what',
    onValue: 'Meetings',
    toQid: 'q-priority-meetings-focus',
    options: ['Partnerships', 'Team', 'Investors'],
  },

  // Research depth follow-ups
  {
    fromQid: 'q-priority-research-depth',
    onValue: 'Quick overview',
    toQid: 'q-research-scope',
    options: ['Market', 'Technical', 'Competitive'],
  },
  {
    fromQid: 'q-priority-research-depth',
    onValue: 'Deep dive',
    toQid: 'q-research-scope',
    options: ['Market', 'Technical', 'Competitive'],
  },
  {
    fromQid: 'q-priority-research-depth',
    onValue: 'Full audit',
    toQid: 'q-research-scope',
    options: ['Market', 'Technical', 'Competitive'],
  },

  // Code type follow-ups
  {
    fromQid: 'q-priority-code-type',
    onValue: 'Bug fix',
    toQid: 'q-code-urgency',
    options: ['Critical', 'High', 'Normal'],
  },
  {
    fromQid: 'q-priority-code-type',
    onValue: 'Feature',
    toQid: 'q-code-urgency',
    options: ['Critical', 'High', 'Normal'],
  },
  {
    fromQid: 'q-priority-code-type',
    onValue: 'Refactor',
    toQid: 'q-code-urgency',
    options: ['Critical', 'High', 'Normal'],
  },

  // Meeting focus follow-ups
  {
    fromQid: 'q-priority-meetings-focus',
    onValue: 'Partnerships',
    toQid: 'q-meeting-depth',
    options: ['Intro call', 'Deep discussion', 'Deal stage'],
  },
  {
    fromQid: 'q-priority-meetings-focus',
    onValue: 'Team',
    toQid: 'q-meeting-depth',
    options: ['Intro call', 'Deep discussion', 'Deal stage'],
  },
  {
    fromQid: 'q-priority-meetings-focus',
    onValue: 'Investors',
    toQid: 'q-meeting-depth',
    options: ['Intro call', 'Deep discussion', 'Deal stage'],
  },
];

/**
 * Stage 2: ACTION classification. Maps (qid, value) -> action (research, board_done, ask_next, skip).
 * Each action carries what's needed to execute it.
 */
export interface AnswerAction {
  kind: 'research' | 'board_done' | 'ask_next' | 'skip';
  topic?: string; // for research: the topic to enqueue
  taskId?: string; // for board_done: the task uuid
  nextQuestion?: { qid: string; options: string[] }; // for ask_next
}

/**
 * Check if a string looks like a valid UUID (8-4-4-4-12 hex).
 */
function isValidUuid(s: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
}

/**
 * Parse a qid that encodes a task id (format: 'task-<uuid>').
 * Returns the uuid or null if not a task qid.
 */
function parseTaskQid(qid: string): string | null {
  if (!qid.startsWith('task-')) return null;
  const uuid = qid.slice(5);
  return isValidUuid(uuid) ? uuid : null;
}

/**
 * Classify an answer into an ACTION: research, board_done, ask_next, or skip.
 * Pure function (no I/O), unit-testable.
 *
 * Rules:
 *  - If qid = 'task-<uuid>' and value in {done, complete, ship}, return board_done
 *  - If qid starts with 'research-' or value looks like a research topic, return research
 *  - Else if decideNextQuestion returns a match, return ask_next
 *  - Else return skip
 */
export function classifyAnswer(qid: string, value: string): AnswerAction {
  // Check for board_done first: task-<uuid> with disposition value
  const taskId = parseTaskQid(qid);
  if (taskId) {
    const disposition = value.toLowerCase().trim();
    if (['done', 'complete', 'ship'].includes(disposition)) {
      return { kind: 'board_done', taskId };
    }
  }

  // Check for research: qid starts with 'research-' or value is non-empty
  if (qid.startsWith('research-')) {
    return { kind: 'research', topic: value || 'General research' };
  }

  // Try to match a next-question rule (Stage 1 behavior)
  const nextQuestion = decideNextQuestion(qid, value);
  if (nextQuestion) {
    return { kind: 'ask_next', nextQuestion };
  }

  // No rule matched; skip silently
  return { kind: 'skip' };
}

export interface OrchestratorState {
  lastSeenTs: string;
  pending?: Array<{ qid: string; askedAt: string }>;
}

export interface OrchestratorTickDeps {
  bot: {
    api: {
      sendMessage: (chatId: number, text: string, options?: any) => Promise<any>;
    };
  };
  groupId: number;
  zaalTgId: number;
  now: Date;
}

async function readState(): Promise<OrchestratorState> {
  try {
    const raw = await fs.readFile(ORCHESTRATOR_STATE_PATH(), 'utf8');
    return JSON.parse(raw);
  } catch {
    return { lastSeenTs: new Date().toISOString() };
  }
}

async function writeState(state: OrchestratorState): Promise<void> {
  await fs.mkdir(join(ORCHESTRATOR_STATE_PATH(), '..'), { recursive: true });
  await fs.writeFile(ORCHESTRATOR_STATE_PATH(), JSON.stringify(state, null, 2), 'utf8');
}

async function countToday(date: string): Promise<number> {
  try {
    const c = JSON.parse(await fs.readFile(ORCHESTRATOR_COUNTER(), 'utf8')) as {
      date: string;
      n: number;
    };
    return c.date === date ? c.n : 0;
  } catch {
    return 0;
  }
}

async function bumpToday(date: string): Promise<void> {
  const n = (await countToday(date)) + 1;
  await fs.mkdir(join(ORCHESTRATOR_COUNTER(), '..'), { recursive: true });
  await fs.writeFile(ORCHESTRATOR_COUNTER(), JSON.stringify({ date, n }), 'utf8');
}

async function acquireLock(): Promise<boolean> {
  // See tick-lock.ts: the stat-then-write version this replaces was check-then-act
  // and could let two overlapping ticks both acquire.
  const r = await acquireTickLock(ORCHESTRATOR_LOCK(), { staleMs: LOCK_STALE_MS });
  if (!r.acquired && r.reason === 'held') {
    const held = r.heldForMs !== undefined ? ` (held ${Math.round(r.heldForMs / 1000)}s)` : '';
    console.log(`[zoe/orchestrator] another tick holds the lock${held} - skipping`);
  }
  return r.acquired;
}

async function releaseLock(): Promise<void> {
  await releaseTickLock(ORCHESTRATOR_LOCK());
}

/**
 * Return Zaal's answers with ts > lastSeenTs for this group.
 *
 * Reads answers.jsonl first (answers.ts): one line per answer, never truncated.
 * Then the group's recent/<gid>.json ring buffer, which is what every answer
 * used to be written to and the only place a pre-upgrade answer can still be.
 * Measured 2026-10-08: recent/ holds RECENT_MAX = 8 turns, so 33 answers in
 * ten minutes left eight for a tick that runs every five; the rest were gone
 * before anything read them. Deduped on qid + ts so an answer present in both
 * stores is reported once.
 */
export async function detectNewAnswers(
  lastSeenTs: string,
  groupId: number,
): Promise<Array<{ qid: string; value: string; ts: string }>> {
  const seen = new Set<string>();
  const out: Array<{ qid: string; value: string; ts: string }> = [];
  for (const rec of await readAnswers({ since: lastSeenTs })) {
    if (rec.scope !== String(groupId)) continue;
    const key = `${rec.qid}|${rec.ts}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ qid: rec.qid, value: rec.value, ts: rec.ts });
  }
  for (const a of await detectNewAnswersFromRecent(lastSeenTs, groupId)) {
    const key = `${a.qid}|${a.ts}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(a);
  }
  out.sort((a, b) => new Date(a.ts).getTime() - new Date(b.ts).getTime());
  return out;
}

/**
 * The pre-2026-10-08 reader, kept for answers that only exist in the ring
 * buffer: the group's recent/<gid>.json, Zaal's [answer:qid] lines with
 * ts > lastSeenTs, excluding system senders.
 */
async function detectNewAnswersFromRecent(
  lastSeenTs: string,
  groupId: number,
): Promise<Array<{ qid: string; value: string; ts: string }>> {
  // Derive recent dir from ZOE_HOME (set at runtime)
  const zoeHome = process.env.ZOE_HOME ?? join(homedir(), '.zao', 'zoe');
  const recentPath = join(zoeHome, 'recent', `${groupId}.json`);
  try {
    const raw = await fs.readFile(recentPath, 'utf8');
    const turns = JSON.parse(raw) as Array<{
      from: string;
      text: string;
      ts: string;
      sender?: string;
    }>;

    const answers: Array<{ qid: string; value: string; ts: string }> = [];
    for (const turn of turns) {
      // Only Zaal, skip system senders (zsk*, zvl*)
      if (turn.from !== 'zaal' || (turn.sender && (turn.sender.startsWith('zsk') || turn.sender.startsWith('zvl')))) {
        continue;
      }
      // Only [answer:*] lines
      const match = /^\[answer:([^\]]+)\]\s*(.*)$/.exec(turn.text);
      if (!match) continue;
      const [, qid, value] = match;
      // Only if ts > lastSeenTs
      if (new Date(turn.ts) <= new Date(lastSeenTs)) continue;

      answers.push({ qid, value: value.trim(), ts: turn.ts });
    }
    return answers;
  } catch {
    return [];
  }
}

/**
 * Look up the next question based on (fromQid, tappedValue).
 * Returns { qid, options } or null if no rule matches.
 */
export function decideNextQuestion(
  fromQid: string,
  value: string,
): { qid: string; options: string[] } | null {
  for (const rule of DECISION_TABLE) {
    if (rule.fromQid === fromQid && rule.onValue === value) {
      return { qid: rule.toQid, options: rule.options };
    }
  }
  return null;
}

/**
 * Stage 2: Enqueue research via the work-loop's existing pipeline.
 * Best-effort; logs on failure but doesn't throw.
 */
async function actionEnqueueResearch(topic: string): Promise<boolean> {
  try {
    const item = await enqueueWork(topic);
    console.log(`[zoe/orchestrator] enqueued research: "${topic}" (${item.id})`);
    return true;
  } catch (err) {
    console.error('[zoe/orchestrator] failed to enqueue research:', (err as Error)?.message);
    return false;
  }
}

/**
 * Stage 2: Mark a team tracker task as done via PATCH.
 * Requires COWORK_TRACKER_URL and COWORK_TRACKER_KEY env vars.
 * Best-effort; returns false on any error.
 */
async function actionMarkTaskDone(taskId: string): Promise<boolean> {
  const base = process.env.COWORK_TRACKER_URL;
  const key = process.env.COWORK_TRACKER_KEY;
  if (!base || !key) {
    console.log(`[zoe/orchestrator] tracker not configured, skip board update for ${taskId}`);
    return false;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const url = `${base.replace(/\/$/, '')}/rest/v1/tasks?id=eq.${taskId}`;
    const res = await fetch(url, {
      method: 'PATCH',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({ status: 'done' }),
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));

    if (res.ok) {
      console.log(`[zoe/orchestrator] marked task ${taskId} as done`);
      return true;
    }

    console.error(`[zoe/orchestrator] tracker PATCH ${taskId} returned ${res.status}`);
    return false;
  } catch (err) {
    console.error(
      '[zoe/orchestrator] failed to mark task done:',
      (err as Error)?.message,
    );
    return false;
  }
}

/**
 * Stage 2: Post a brief confirmation message to the group after executing an action.
 * Best-effort; doesn't throw.
 */
async function postActionConfirmation(
  deps: OrchestratorTickDeps,
  action: AnswerAction,
  answer: { qid: string; value: string },
): Promise<void> {
  let msg = '';
  switch (action.kind) {
    case 'research':
      msg = `Queued research: ${action.topic}`;
      break;
    case 'board_done':
      msg = `Marked task done.`;
      break;
    case 'ask_next':
      // No confirmation for ask_next; the question itself is the confirmation
      return;
    case 'skip':
      return;
  }

  try {
    await deps.bot.api.sendMessage(deps.groupId, msg);
  } catch (err) {
    console.error('[zoe/orchestrator] failed to post confirmation:', (err as Error)?.message);
  }
}

/**
 * Build the button question text for a given qid (simple labels, not LLM).
 */
function questionTextFor(qid: string): string | null {
  const texts: Record<string, string> = {
    'q-priority-what': "What's the priority for next?",
    'q-priority-research-depth': 'How deep should the research go?',
    'q-priority-code-type': 'What kind of code work?',
    'q-priority-meetings-focus': 'What type of meeting?',
    'q-research-scope': 'What research scope?',
    'q-code-urgency': 'How urgent is this code work?',
    'q-meeting-depth': 'How deep is this meeting?',
  };
  return texts[qid] ?? null;
}

/**
 * Main orchestrator tick: detect new answers, decide follow-ups, post questions.
 * Disabled by default; only runs when ZOE_ORCHESTRATOR_ENABLED === 'true'.
 */
/**
 * Fast nudge-ping pass (its own 2-min cron). Re-pings Zaal for any unanswered
 * button-question that is DUE on the escalating->decaying cadence, so the phase-1
 * burst hits the full 5-in-10-min instead of the 5-min orchestrator granularity.
 * Lightweight: it stops nudges for any answer seen since the pointer (so an
 * answered question never gets a stray re-ping) but does NOT advance the pointer -
 * the orchestrator tick owns that. No-op unless ZOE_NUDGE_LADDER=1.
 */
export async function runNudgePing(deps: {
  bot: OrchestratorTickDeps['bot'];
  groupId: number;
  now: Date;
}): Promise<void> {
  if (!nudgeLadderEnabled()) return;
  try {
    // Stop nudges for anything Zaal already answered (do NOT advance the pointer).
    const state = await readState();
    const answers = await detectNewAnswers(state.lastSeenTs, deps.groupId);
    for (const a of answers) await stopNudge(a.qid);
    // Re-ping the due, still-open questions.
    const nowMs = deps.now.getTime();
    for (const t of await dueTracks(nowMs)) {
      // Advance the schedule FIRST and only ping if the advance PERSISTED. If the
      // write fails and we ping anyway, the track stays due every tick -> pings
      // forever and MAX_PINGS never trips (the runaway #2879 fixed). Missing one
      // ping on a failed write is the safe trade.
      const advanced = await markPinged(t.qid, nowMs);
      if (!advanced) continue;
      try {
        // Re-ping into the question's topic (doc 2314 phase 1b): topic from the
        // qid prefix where one is encoded, Claude Code for neutral questions.
        // zaalId is the DM fallback slot only - groupId is always set here.
        const sent = await routeQuestionToTopic(
          { sendMessage: deps.bot.api.sendMessage, zaalId: deps.groupId, groupId: deps.groupId },
          resolveQuestionTopic(topicFromQid(t.qid) ?? undefined),
          { qid: t.qid, text: `Still need your answer: ${t.label}`, options: t.options },
        );
        const mid = (sent as { message_id?: number } | null)?.message_id;
        if (mid) await recordMessageContext(mid, { chatId: deps.groupId, qid: t.qid });
      } catch (err) {
        console.error('[zoe/nudge-ladder] re-ping failed:', (err as Error)?.message);
      }
    }
  } catch (err) {
    console.error('[zoe/nudge-ladder] ping pass failed:', (err as Error)?.message);
  }
}

export async function runOrchestratorTick(deps: OrchestratorTickDeps): Promise<void> {
  // SAFETY: disabled by default. This cron tick is shared by two independently
  // gated features - the orchestrator question loop and the relay-Telegram bridge.
  // Run if EITHER is on; each feature's own work is guarded by its own flag below,
  // so enabling the relay bridge does NOT switch on the orchestrator loop.
  const orchestratorOn = process.env.ZOE_ORCHESTRATOR_ENABLED === 'true';
  const relayOn = process.env.ZOE_RELAY_TG_ENABLED === 'true';
  if (!orchestratorOn && !relayOn) {
    return;
  }

  // Daily cap
  const dateStr = deps.now.toISOString().slice(0, 10);
  const done = await countToday(dateStr);
  if (done >= DAILY_CAP) {
    console.log(
      `[zoe/orchestrator] daily cap ${DAILY_CAP} reached, next tick after UTC midnight`,
    );
    return;
  }

  // File lock: one tick at a time
  if (!(await acquireLock())) {
    console.log('[zoe/orchestrator] another run in progress, skip');
    return;
  }

  try {
    const state = await readState();
    const answers = await detectNewAnswers(state.lastSeenTs, deps.groupId);

    // Stage 2: Process each new answer via action classification.
    // (Do NOT early-return on no answers - the relay push below must still run.)
    let actioned = 0;
    // Index of the first answer whose handling FAILED in a way that must be
    // retried (a send the budget blocked, a relay reply that did not go out).
    // The cursor below stops in front of it, and the loop stops with it - see
    // the write at the bottom for why both halves are needed.
    let heldAt: number | null = null;
    if (answers.length === 0) {
      console.log('[zoe/orchestrator] no new answers');
    }
    for (let i = 0; i < answers.length; i++) {
      const answer = answers[i];
      // Nudge ladder: Zaal answered this qid - kill any escalating ping for it.
      // Runs BEFORE the ping step below, so an answered question never gets a
      // stray re-ping in the same tick. No-op for untracked qids (relay replies).
      if (nudgeLadderEnabled()) await stopNudge(answer.qid);

      // Relay-bridge: a 'rl-<lane>' answer is Zaal replying to an inbound fleet
      // relay from Telegram. Route his answer back to that lane and consume it -
      // do NOT run the orchestrator classifier on it. Off unless ZOE_RELAY_TG_ENABLED.
      if (process.env.ZOE_RELAY_TG_ENABLED === 'true') {
        const replyLane = laneFromReplyQid(answer.qid);
        if (replyLane) {
          const body = answer.value === 'ack' ? '[acked by Zaal]' : answer.value;
          const ok = await sendRelayReply(replyLane, body, deps.now.toISOString());
          console.log(`[zoe/relay-bridge] reply -> ${replyLane}: ${ok ? 'sent' : 'FAILED'}`);
          if (!ok) {
            // The lane never got Zaal's answer. `recent/<gid>.json` is the only
            // record it was given, and the cursor is the only thing keeping it
            // in view, so stop here rather than let a later answer carry the
            // cursor over it.
            heldAt = i;
            break;
          }
          actioned++; // advance the answer pointer so it is not re-sent next tick
          continue;
        }
      }

      // Everything below is orchestrator-loop work - skip it in relay-only mode.
      if (!orchestratorOn) continue;

      // Check if this is a topic-based open-thing answer (e.g., "coding-pr-...", "research-...")
      // If so, clear that topic so refillOpenThings will post a new one.
      const topicForAnswer = topicFromQid(answer.qid);
      if (topicForAnswer) {
        await clearOpenThing(topicForAnswer);
        console.log(`[zoe/orchestrator] cleared open item for topic "${topicForAnswer}" after answer`);
      }

      const action = classifyAnswer(answer.qid, answer.value);

      switch (action.kind) {
        case 'research':
          // Enqueue research via work-loop pipeline
          if (await actionEnqueueResearch(action.topic!)) {
            actioned++;
            await postActionConfirmation(deps, action, answer);
          }
          break;

        case 'board_done':
          // Mark task as done on team tracker
          if (await actionMarkTaskDone(action.taskId!)) {
            actioned++;
            await postActionConfirmation(deps, action, answer);
          }
          break;

        case 'ask_next':
          // Stage 1: Post the next question with buttons
          if (!action.nextQuestion) {
            console.log(
              `[zoe/orchestrator] ask_next but no nextQuestion for (${answer.qid}, "${answer.value}")`,
            );
            break;
          }

          const qText = questionTextFor(action.nextQuestion.qid);
          if (!qText) {
            console.log(
              `[zoe/orchestrator] no text for qid ${action.nextQuestion.qid}, skip`,
            );
            break;
          }

          try {
            // Post into the question's topic (doc 2314 phase 1b): topic from the
            // qid prefix where one is encoded, Claude Code for neutral questions.
            const sent = await routeQuestionToTopic(
              {
                sendMessage: deps.bot.api.sendMessage,
                zaalId: deps.zaalTgId,
                groupId: deps.groupId,
              },
              resolveQuestionTopic(topicFromQid(action.nextQuestion.qid) ?? undefined),
              {
                qid: action.nextQuestion.qid,
                text: qText,
                options: action.nextQuestion.options,
              },
            );
            // Everything below this line is durable state recorded on the
            // strength of that send - the pending-answer arm, the nudge track,
            // and (via `actioned`) the answer cursor. The send budget blocks by
            // RESOLVING, not throwing, so the catch below never fires for a
            // capped send: without this check the loop arms Zaal's next typed
            // message against a question he never saw, starts a nudge ladder
            // whose re-pings are capped too, and advances lastSeenTs past the
            // answer that produced the follow-up - which is the only record
            // that the follow-up is owed. Leave it unactioned and the next
            // tick re-detects the same answer and retries the question.
            if (wasSendBlocked(sent)) {
              console.warn(
                `[zoe/orchestrator] next question ${action.nextQuestion.qid} was blocked by the send budget - not armed, not nudged, cursor left for the next tick`,
              );
              heldAt = i;
              break;
            }
            armPendingAnswer(deps.groupId, action.nextQuestion.qid);
            // A direct reply to this message answers the question.
            const mid = (sent as { message_id?: number } | null)?.message_id;
            if (mid) {
              await recordMessageContext(mid, { chatId: deps.groupId, qid: action.nextQuestion.qid }).catch((e) =>
                console.error('[zoe/orchestrator] question context not recorded:', (e as Error)?.message),
              );
            }
            // Nudge ladder: begin the escalating->decaying ping for this open question.
            if (nudgeLadderEnabled()) {
              await startNudge(
                action.nextQuestion.qid,
                qText.slice(0, 60),
                action.nextQuestion.options,
                deps.now.getTime(),
              );
              // Doc 2314 flow 2b caps: warn (never block) when a topic piles up.
              const open = await openTracks();
              const report = openQuestionCapReport(
                open.map((tr) => ({
                  qid: tr.qid,
                  topic: resolveQuestionTopic(topicFromQid(tr.qid) ?? undefined),
                })),
              );
              for (const w of report.warnings) console.warn(`[zoe/orchestrator] ${w}`);
              for (const a of report.alerts) console.error(`[zoe/orchestrator] ALERT: ${a}`);
            }
            actioned++;
            console.log(
              `[zoe/orchestrator] posted ${action.nextQuestion.qid} after answer (${answer.qid}, "${answer.value}")`,
            );
          } catch (err) {
            console.error(
              '[zoe/orchestrator] failed to post next question:',
              (err as Error)?.message,
            );
          }
          break;

        case 'skip':
          console.log(
            `[zoe/orchestrator] no rule for (${answer.qid}, "${answer.value}"), silent`,
          );
          break;
      }

      // `break` inside the switch above only leaves the switch. Stop the batch
      // too: everything after a held answer stays unprocessed so the cursor can
      // sit in front of it without re-running work that already succeeded.
      if (heldAt !== null) break;
    }

    // (Nudge re-pings run on their own faster 2-min cron via runNudgePing, so the
    // phase-1 burst hits the full 5-in-10-min instead of this 5-min granularity.)

    const posted = actioned;

    // THE CURSOR MOVES OVER HANDLED ANSWERS ONLY, NOT OVER THE WHOLE BATCH.
    //
    // `lastSeenTs` is a high-water mark and `detectNewAnswers` filters on
    // `ts > lastSeenTs`, so an answer the cursor passes is never seen again.
    // Moving it to the LAST answer in the batch whenever ANY answer actioned
    // was the bug: a batch of [blocked ask_next, research] left the question
    // unarmed and unretried (its own `wasSendBlocked` branch is correct) while
    // the research action carried the cursor past it anyway. The send budget
    // is a DAILY cap, so once it blocks it keeps blocking - the follow-up was
    // owed by nothing for the rest of the day, and then forever.
    //
    // `heldAt` is the first answer that must be retried, and the loop above
    // stops at it. Stopping matters as much as the cursor: holding the cursor
    // while continuing to process later answers would re-run those actions on
    // every 5-minute tick until midnight, and `enqueueWork` does not dedupe -
    // that trades silent loss for a duplicate-research runaway.
    const upto = heldAt ?? answers.length;
    if (posted > 0 && upto > 0) {
      const latestTs = answers[upto - 1].ts;
      await writeState({ lastSeenTs: latestTs });
      await bumpToday(dateStr);
      console.log(`[zoe/orchestrator] tick: ${answers.length} answer(s), ${posted} action(s) executed`);
    }
    if (heldAt !== null) {
      console.warn(
        `[zoe/orchestrator] held at answer ${heldAt + 1}/${answers.length} (${answers[heldAt].qid}) - it and everything after it stay in front of the cursor for the next tick`,
      );
    }

    // Relay-bridge: surface NEW inbound fleet relays (addressed to the `zoe` lane)
    // in this topic with a Reply button, so Zaal answers them from Telegram. Runs
    // every tick regardless of answers. Off unless ZOE_RELAY_TG_ENABLED. Best-effort.
    if (process.env.ZOE_RELAY_TG_ENABLED === 'true') {
      try {
        const pushed = await pushInboundRelays({
          chatId: deps.groupId,
          sendMessage: (id, text, opts) => deps.bot.api.sendMessage(id, text, opts as never),
          now: () => deps.now.toISOString(),
          // register message_id -> rl-<lane> so a plain Telegram reply routes back
          recordContext: (mid, qid) => recordMessageContext(mid, { chatId: deps.groupId, qid }),
          // records the last-pushed relay (pending-answers.ts)
          armPending: (chatId, qid) => armPendingAnswer(chatId, qid),
        });
        if (pushed > 0) console.log(`[zoe/relay-bridge] pushed ${pushed} inbound relay(s) to topic`);
      } catch (err) {
        console.error('[zoe/relay-bridge] push failed:', (err as Error)?.message);
      }
    }

    // Refill any topics that lost their open items (orchestrator-loop work only).
    if (orchestratorOn) {
      try {
        const refillResult = await refillOpenThings({
          bot: deps.bot,
          groupId: deps.groupId,
          now: deps.now,
        });
        if (refillResult.refilled > 0) {
          console.log(
            `[zoe/orchestrator] always-open refilled ${refillResult.refilled} topic(s), skipped ${refillResult.skipped}`,
          );
        }
      } catch (err) {
        console.error('[zoe/orchestrator] refillOpenThings failed:', (err as Error)?.message);
      }
    }
    // The tick reached the end of its work without throwing. Placed before the
    // finally so a lock release on the error path cannot masquerade as a run.
    featureRan('orchestrator-tick');
  } finally {
    await releaseLock();
  }
}
