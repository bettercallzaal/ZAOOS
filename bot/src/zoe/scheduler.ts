/**
 * Scheduler — proactive nudges on cron.
 *
 * No quiet hours per Zaal feedback 2026-05-04 ("rather get pinged than ignored").
 *
 * Triggers:
 *   02:30 EST (06:30 UTC daily)  — stale capture + overdue task nudge (General topic)
 *   05:00 EST (09:00 UTC daily)  — morning brief
 *   05:00 EST (09:00 UTC daily)  — backlog grill, ONE batch (was a 2-min drip)
 *   21:00 EST (01:00 UTC daily)  — evening reflection
 *   21:00 EST (02:00 UTC daily)  — nightly recap (silent if nothing shipped)
 *   hourly                        — forward nudge: the real next move from the task queue
 *
 * Posting target: Zaal's DM via @zaoclaw_bot (chat_id from ZAAL_TELEGRAM_ID env).
 *
 * Idempotency: each trigger writes a sentinel file at ~/.zao/zoe/sentinels/<trigger>-<date>.flag
 * to prevent double-fires if the scheduler restarts mid-cycle.
 */
import cron from 'node-cron';
type ScheduledTask = { stop: () => void };
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { denyList, runSelfScout, scoutLogLine, scoutStatusLine, searchRepos, selfScoutEnabled } from './self-scout';
import { repoMentionTest } from './self-upgrade';
import { findDocsMatching } from './research-dedupe';
import { enqueueWork as enqueueScoutWork, queuedInputs as queuedWorkInputs } from './work-loop';
import type { Bot } from 'grammy';
import { generateMorningBrief } from './brief';
import { runCockpit } from '../cockpit/cockpit';
import { generateEveningReflection } from './reflect';
import { generateNightlyRecap } from './recap';
import { persistDailyDigest } from './afferent-digest';
import { rolloverNotes } from './daily-note';
import { runNeedsZaalDigest } from './needs-zaal-digest';
import { ZOE_PATHS } from './memory';
import { nextNudge, nextNudgeDetailed, nudgeKeyboard, nudgesEnabled, nudgeCooldownElapsed, markNudgeSent } from './nudges';
import { attentionEnabled, computeAttention, needsZaalSendClass, prepareMorningBatch } from './attention';
import { startPostsScheduler } from './posts';
import { setPending, pendingKindLabel } from './approvals';
import { runLearnCycle, renderLearnProposals } from './learn';
import { runWatcherTick, renderWatcherAlerts } from './watcher';
import { healFleet } from './fleet-health';
import { enqueueWork, runWorkTick } from './work-loop';
import {
  buildGapGoal,
  formatGapDigest,
  gapLogEnabled,
  gapUpgradeEnabled,
  gapWeekKey,
  pickUpgrade,
  readGaps,
  summarizeGaps,
} from './capability-gaps';
import { runErrorRemediationTick, defaultRemediationDeps, flushOutbox, describeOutbox } from './error-remediation';
import { runRepoImproverTick } from './repo-improver-io';
import { asAlarmSend } from './repo-improver';
import { sendChunkedDetailed, sendChunkedToTelegram } from './tg-chunk';
import { heartCanaryEnabled, runHeartFleetCanary } from './heart-canary';
import {
  HeartFleet,
  SupabaseLeaseStore,
  executeWithLease,
  type ExecuteOutcome,
  type SupabaseLikeClient,
} from '../../../packages/heart-fleet/src/index';
import { ensureLeaseRun, resetRunReady, type RunTableClient } from './heart-run';
import { db } from '../supabase';
import { runPreflight } from './preflight';
import { shouldFireAlert, shouldPauseAutonomousWork, formatSpendStatus } from './cost-governance';
import { surfaceNewHandoffs } from './handoffs-surface';
import { surfaceZaostockApprovals } from './zaostock-approvals-surface';
import { runOrchestratorTick, runNudgePing } from './orchestrator-tick';
import { surfaceNudges } from './nudge';
import { resolveForumThread } from './topics';
import { ZAAL_BOTZ_HANDOFFS_THREAD, ZAAL_BOTZ_QUESTIONS_THREAD, ZAAL_BOTZ_CODING_THREAD, ZAAL_BOTZ_ZAOSTOCK_THREAD, groupIds } from './env';
import { surfaceGrill } from './grill';
import { quietEnabled, releaseQuietQueue } from './quiet-window';
import { answerLoopEnabled, runAnswerLoopTick } from './answer-loop';
import { sendTerminalsDigest } from './terminals-digest';
import { WAITING_PUSH_ZONE, sendNextTerminalCard, waitingPushCronAllowed, waitingPushEnabled } from './terminal-grill';
import { inboxNudgeEnabled, runInboxNudgeTick } from './inbox-nudge';
import { openQuestionsEnabled, runOpenQuestionsTick } from './open-questions';
import { sendThezaoDaily } from './thezao-daily';
import { runSleepCheckinTick } from './sleep-checkin';
import { runBacklogGrillBatch, runReconcileOnly } from './backlog-grill-runner';
import { runPinnedBriefTick } from './pinned-brief-runner';
import { checkClaudeAuth } from '../hermes/claude-cli';
import { withTickLock } from './tick-lock';
import { featureRan } from './feature-ran';
import { claimFireIn, releaseFireIn } from './fire-claim';
import { previousUtcDay, readGroupMemoryConfig, rollGroupDay, utcDay, writeGroupSummary } from './group-memory';
import { readArchive } from './memory';
import { containsPii } from './pii';
import { containsSecret, remember } from './recall';
import {
  assertSendDelivered,
  runWithSendClass,
  drainDeferred,
  requeueDeferred,
  wasSendBlocked,
} from './send-budget';
import { runReasoningTick, recordPush, type Candidate } from './proactive';
import { gatherEventCandidates, gatherGraphCandidates, gatherInactivityCandidates, gatherCalendarCandidates, gatherCompanionCandidates, markCandidateSurfaced } from './events';
import { markNudged } from './threads';
import { flushEmitQueue } from './thread-memory';
import { flushQueue } from './bonfire-retry';
import { checkAndResend, readLastUserReplyAt } from './escalation';
import { reconcileUntaggedTasks, getTaskStatusByIds, autoCloseFinishedTasks } from './team-tracker';
import { ingestAllIdentities } from './fleet';
import { runTaskCommentReplies } from './task-comment-replies';
import { runMentionNotify } from './task-mention-notify';
import { runTaskTeammateAck, readPendingReplies, removePendingReply } from './task-teammate-ack';
import { runCuratorTick } from './curator';
import { runPingLifecycleTick } from './ping-lifecycle';
import { sendToZaal as sendToZaalRouted, constructRoutingDeps, type SendToZaalOptions } from './telegram-routing';
import { getOpenTeamTasks, runTeamDigest } from './team-tracker';
import { buildVetoKeyboard, type VetoTask } from './brief-veto';
import { postBriefToDiscord } from './discord-webhook';
import { agentOrdersEnabled, liveAgentOrdersDeps, runAgentOrdersTick } from './agent-orders';

/** await-reflection waits overnight for Zaal's reply, so a 14h TTL not 30m. */
const AWAIT_REFLECTION_TTL_MS = 14 * 60 * 60 * 1000;

const SENTINEL_DIR = join(ZOE_PATHS.home, 'sentinels');

/** The morning brief and the backlog batch run on Zaal's clock, not UTC. */
export const MORNING_TZ = 'America/New_York';

// claimFire / releaseFire: fire-claim.ts, so they are tested by behaviour.
function claimFire(trigger: string): Promise<boolean> {
  return claimFireIn(SENTINEL_DIR, trigger);
}

function releaseFire(trigger: string): Promise<void> {
  return releaseFireIn(SENTINEL_DIR, trigger);
}

/** Flag to enable repo-improver scout through the Heart lease layer. Default OFF. */
function repoImproverLeaseEnabled(): boolean {
  return process.env.ZOE_REPO_IMPROVER_LEASES === 'true';
}

/**
 * Cross-machine leasing for the remaining autonomous loops (work-loop and the
 * orchestrator tick).
 *
 * Why a second flag rather than reusing ZOE_REPO_IMPROVER_LEASES: these loops
 * carry a different blast radius. The repo-improver scout proposes; the work-loop
 * spends on research and opens PRs. Rolling them independently means the proven
 * one stays on if the new one has to come off.
 *
 * WHAT THIS ADDS THAT THE FILE LOCK CANNOT. tick-lock.ts made the single-machine
 * case correct (atomic create - exactly one winner). But a filesystem lock cannot
 * span machines, and ZOE's loops can run from a Mac, the VPS, a Pi and a Windows
 * desktop. The Heart fences on a shared Supabase row, so it is the only layer
 * that can stop two HOSTS running the same tick. Both are wanted: the file lock
 * is free and instant, the lease is authoritative.
 */
function loopLeasesEnabled(): boolean {
  return process.env.ZOE_LOOP_LEASES === 'true';
}

/**
 * Run a named tick under a Heart lease when its flag is on. The ONE wrapper all
 * three leased loops go through - work-loop, orchestrator-tick and the
 * repo-improver scout - because two hand-written copies of the lease dance is how
 * the same resource-id bug got into both of them.
 *
 * `enabled` off means the tick runs exactly as it does today, byte for byte.
 */
async function runTickLeased(
  name: string,
  enabled: boolean,
  ttlSeconds: number,
  run: () => Promise<void>,
): Promise<ExecuteOutcome<void>> {
  if (!enabled) {
    await run();
    console.log(`[zoe/scheduler] ${name} ran (lease disabled)`);
    return { ran: true, result: undefined };
  }

  // The lease fences on an agent_runs ROW, so the row has to exist and we have
  // to pass its primary key. deterministicResourceId is the idempotency_key, not
  // the id - passing it straight through meant acquire never found a row and the
  // tick never ran. See heart-run.ts.
  const runId = await ensureLeaseRun(
    db() as unknown as RunTableClient,
    `zoe.${name}`,
    'singleton',
    `ZOE ${name}: cross-machine single-instance lease for the scheduler's ${name} tick`,
  );
  if (!runId) {
    // Fail OPEN, loudly. Running unleased is exactly what the flag-off path does
    // today, so this is no worse than the current production behaviour and the
    // per-machine tick-lock still holds; skipping instead would mean a Supabase
    // blip silently stops ZOE's autonomous loops, which is the failure mode we
    // are here to remove.
    console.error(
      `[zoe/scheduler] ${name} could not establish a lease row - running UNLEASED (per-machine tick-lock still applies)`,
    );
    await run();
    return { ran: true, result: undefined };
  }

  const owner = `zoe:scheduler:${process.env.HOSTNAME ?? 'host'}:${process.pid}`;
  const outcome = await executeWithLease(
    heart(),
    { runId, owner, ttlSeconds },
    async () => {
      await run();
      return undefined;
    },
  );

  // executeWithLease releases to a terminal status, but canAcquire only takes
  // 'ready' or an expired lease - so without this the resource works once and
  // then refuses every later tick forever.
  await resetRunReady(db() as unknown as RunTableClient, runId);

  // Log BOTH outcomes. A skip is the feature working - another host already has
  // it - and a silent skip is indistinguishable from a loop that stopped running,
  // which is exactly how a broken loop hides (silent-failure-guard). 'lease-held'
  // and 'lease-error' are reported apart: only the first one means the feature
  // worked, and calling an error "held elsewhere" is the lie that hid this bug.
  if (outcome.ran) {
    console.log(`[zoe/scheduler] ${name} ran (lease acquired)`);
  } else if (outcome.reason === 'lease-held') {
    console.log(`[zoe/scheduler] ${name} skipped (lease held elsewhere)`);
  } else {
    console.error(`[zoe/scheduler] ${name} DID NOT RUN - lease error (${outcome.reason})`);
  }
  return outcome;
}

/** Singleton Heart instance for scheduler-wide use. */
let _heart: HeartFleet | null = null;
function heart(): HeartFleet {
  if (_heart) return _heart;
  _heart = new HeartFleet({
    store: new SupabaseLeaseStore(db() as unknown as SupabaseLikeClient),
    onReceipt: (r) => {
      console.log(`[zoe/scheduler] heart receipt ${r.event} run=${r.runId.slice(0, 8)} owner=${r.owner}`);
    },
  });
  return _heart;
}

/**
 * Wraps runRepoImproverTick through the Heart lease layer when the flag is on.
 * When the flag is off, runs the scout exactly as today (zero behavior change).
 *
 * This now goes through the SAME wrapper as the other loops rather than carrying
 * its own copy of the lease dance. Two hand-written copies is how the resource-id
 * bug reached both of them (code-restraint rung 2: reuse beats rewrite).
 */
async function runRepoImproverScout(
  log: (m: string) => Promise<void>,
  alarm: (m: string) => Promise<void>,
): Promise<ExecuteOutcome<void>> {
  return runTickLeased('repo-improver-scout', repoImproverLeaseEnabled(), 120, () =>
    runRepoImproverTick(log, alarm),
  );
}

export interface SchedulerOptions {
  bot: Bot;
  zaalTgId: number;
  repoDir: string;
  routingDeps?: ReturnType<typeof constructRoutingDeps>; // for message routing
  /** The model call for the group-memory day roll (index.ts passes the cap-aware CLI route). */
  groupMemoryDraft?: (prompt: string) => Promise<string>;
}

export function startScheduler(opts: SchedulerOptions): { stop: () => void } {
  const tasks: ScheduledTask[] = [];

  // Config preflight FIRST: report any capability that is missing its env, to
  // the log and to Zaal. Silent degradation (a dead db() that every tick just
  // logs past) is the failure mode this exists to kill. Fire-and-forget - a
  // preflight problem must never stop the scheduler from starting.
  void runPreflight(async (report: string) => {
    const gid = groupIds().zaalBotzGroup;
    const target = gid || opts.zaalTgId;
    // Preflight only speaks when something is broken - that is an alarm, not a
    // status report, and it must not be capped or queued behind a busy day.
    if (target)
      await runWithSendClass('alarm', () =>
        sendChunkedToTelegram((cid, t, o) => opts.bot.api.sendMessage(cid, t, o as never), target, report),
      );
  });

  // Morning brief - 05:00 America/New_York, every day of the year.
  //
  // It used to be '0 9 * * *' in UTC: 05:00 in daylight time and 04:00 once the
  // clocks go back (1 November 2026). 04:00 is inside the quiet window, which
  // ends at 04:45 (quiet-window.ts, seat grill items 94 and 95), and this class
  // is not held by that window. Anchoring to his own clock keeps the brief at
  // 05:00 on both sides of the change. node-cron resolves the zone itself.
  // The once-a-day sentinel is keyed on the UTC date; 05:00 Eastern is 09:00 or
  // 10:00 UTC, the same UTC day as before, so the claim is unaffected.
  // Class `morning`, not `digest`: this job DRAINS the deferred queue, so it
  // must never be deferred into it (see send-budget.ts, the seven classes).
  tasks.push(
    cron.schedule(
      '0 5 * * *',
      () =>
        runWithSendClass('morning', async () => {
        if (!(await claimFire('morning-brief'))) return;
        try {
          // Cockpit is the primary morning brief (doc 997 harness). Falls back to
          // the legacy brief if the cockpit read fails. Note: cockpit is task-
          // focused; commits/PRs/inbox from the legacy brief are a follow-up adapter.
          let brief: string;
          try {
            brief = (await runCockpit('brief')).message;
          } catch (cockpitErr) {
            console.warn(
              '[zoe/scheduler] cockpit brief failed, using legacy brief:',
              (cockpitErr as Error).message,
            );
            brief = await generateMorningBrief({ repoDir: opts.repoDir });
          }

          // Build veto keyboard from top open tasks (best-effort, gracefully degrade)
          let vetoKeyboard: { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> } | undefined;
          try {
            const tasks = await getOpenTeamTasks();
            const vetoTasks: VetoTask[] = tasks.slice(0, 5).map((t) => ({ id: t.legacy_id || '', title: t.title }));
            vetoKeyboard = buildVetoKeyboard(vetoTasks, 5);
          } catch (err) {
            console.warn('[zoe/scheduler] veto keyboard build failed (nbd):', (err as Error).message);
            vetoKeyboard = undefined;
          }

          // Route the morning brief (with veto keyboard if available).
          // DELIBERATELY UNTAGGED. This whole job already runs inside
          // runWithSendClass('morning') (opened ~line 285), and POLICY.morning is
          // { alwaysPasses: true } - so the brief cannot be dropped or deferred by a
          // status cap already. Tagging it 'gated' here would not add any delivery
          // guarantee (POLICY.gated is byte-identical to POLICY.morning); it would only
          // OVERRIDE the enclosing class, because resolveSendClass puts an explicit
          // zoeSendClass hint ABOVE the runWithSendClass context. The cost of that
          // override is measurement: 'gated' is documented as "a needs-you / approval /
          // decision card ... the traffic the budget is protecting, so it has to be
          // visible in the number", and folding the daily brief into that number is
          // exactly the signal loss the 'morning' class was added on 2026-09-11 to stop.
          if (opts.routingDeps) {
            await sendToZaalRouted(opts.routingDeps, brief, { kind: 'status', replyMarkup: vetoKeyboard });
          } else {
            // Brief is LLM-generated and can exceed 4096 - chunk the fallback
            // send too (the routed path already chunks). Keyboard on chunk 1.
            await sendChunkedToTelegram(
              (cid, t, o) => opts.bot.api.sendMessage(cid, t, o as never),
              opts.zaalTgId,
              brief,
              vetoKeyboard ? { replyMarkup: vetoKeyboard } : undefined,
            );
          }
          console.log('[zoe/scheduler] morning brief sent (cockpit)' + (vetoKeyboard?.inline_keyboard.length ? ' + veto keyboard' : ''));

          // Everything the send budget held back since the last batch goes out
          // HERE, as one message. A deferred digest that never resurfaces is
          // just a silent drop with extra steps.
          try {
            const held = await drainDeferred();
            if (held.length > 0) {
              // sendChunkedDetailed, not sendChunkedToTelegram: the batch is
              // one line per held item and up to MAX_DEFERRED (200) of them, so
              // it is routinely several chunks. The plain helper returns the
              // last SUCCESSFUL send, which is truthy when chunk 1 arrived and
              // chunk 2 threw - the queue is already cleared, so everything in
              // the chunks that failed is gone, and the run logs "released N".
              // NOT re-wrapped in runWithSendClass here. The enclosing
              // runWithSendClass('morning') already covers this flush, and
              // POLICY.morning is { alwaysPasses: true, overflow: 'dropped' } - which is
              // precisely "the drain of the deferred queue can never be deferred INTO
              // that queue", the sentence that class was written for. A nested
              // runWithSendClass('gated') would replace 'morning' with a policy that is
              // identical in behaviour and wrong in name, and would book a 41-chunk
              // flush against the approval-card count.
              // ZOE_ATTENTION: one message, not a 16-part dump (doc 2432's one
              // digest; measured 2026-10-09 09:00 UTC as 29 sends in a minute).
              // The full list is kept for the Show all button. If keeping it
              // fails, fall back to the full batch so nothing becomes unreachable.
              const prepared = await prepareMorningBatch(held);
              if (prepared.digest) featureRan('attention-digest', `${held.length} held`);
              const batch = await sendChunkedDetailed(
                (cid, t, o) => opts.bot.api.sendMessage(cid, t, o as never),
                opts.zaalTgId,
                prepared.text,
                prepared.opts,
              );
              if (batch.sent === 0) {
                // Every chunk threw. sendChunkedDetailed swallows those
                // errors, so nothing reached Telegram and nothing threw here -
                // without this the queue we just cleared is gone for good.
                await requeueDeferred(held);
                console.warn(
                  `[zoe/scheduler] morning batch send failed - requeued ${held.length} deferred send(s)`,
                );
              } else if (batch.failed > 0) {
                // Partial delivery. There is no chunk -> entry map, so restore
                // the whole batch: the items in the delivered chunks arrive
                // twice tomorrow, which beats losing the rest for good.
                await requeueDeferred(held);
                console.warn(
                  `[zoe/scheduler] morning batch partially sent (${batch.sent}/${batch.total} chunks) - requeued all ${held.length} deferred send(s); delivered items may repeat`,
                );
              } else if (wasSendBlocked(batch.result)) {
                // The gate deferred the batch itself, which re-queues the text.
                // Restoring here too would duplicate it.
                console.warn('[zoe/scheduler] morning batch held by the send budget - stays queued');
              } else {
                console.log(`[zoe/scheduler] morning batch: released ${held.length} deferred send(s)`);
              }
            }
          } catch (batchErr) {
            console.warn('[zoe/scheduler] deferred morning batch failed (nbd):', (batchErr as Error).message);
          }
          // Mirror to Discord #zao-status if DISCORD_WEBHOOK_STATUS is set (doc 1135 Stage 1a).
          postBriefToDiscord(brief).catch((err) =>
            console.warn('[zoe/scheduler] discord webhook failed (non-fatal):', (err as Error).message),
          );

          // Week-grill: right after the digest, start walking Zaal through today
          // one item at a time (events + the top coding task + reviews), so the
          // morning brief flows straight into the do-it-with-me loop instead of
          // being a passive read. The hourly grill loop below carries it onward.
          try {
            await surfaceGrill({
              sendDM: (text, buttons) =>
                opts.bot.api.sendMessage(opts.zaalTgId, text, {
                  reply_markup: {
                    inline_keyboard: buttons.map((row) => row.map((b) => ({ text: b.text, callback_data: b.data }))),
                  },
                }),
            });
          } catch (grillErr) {
            console.warn('[zoe/scheduler] morning grill kick failed (nbd):', (grillErr as Error).message);
          }
        } catch (err) {
          await releaseFire('morning-brief');
          console.error('[zoe/scheduler] morning brief failed:', (err as Error).message);
        }
        }),
      { timezone: MORNING_TZ },
    ),
  );

  // BACKLOG GRILL. ONE BATCH A DAY, at the same instant as the morning brief.
  //
  // This is not the grill above. That one surfaces what NEEDS him - decisions,
  // PRs - and waits for each answer. This one works the backlog with the same
  // five answers every time (1 done, 2 keep, 3 work on it, 4 drop, 5 skip).
  //
  // IT USED TO DRIP, every 2 minutes from 06:00 to 22:00 his time, on the
  // theory that the pile IS the queue he sweeps - he had cleared 24 in one
  // sitting in a terminal doing exactly that. Measured over the four days to
  // 2026-08-26 the theory did not hold: 153, 281, 294 and 190 cards sent, and
  // ZERO answers recorded on the 25th or the 26th. 480 slots a day is not a
  // queue to sweep, it is a feed, and the measured response to a feed was
  // nothing at all.
  //
  // Zaal, 2026-08-26: one batch a day at his wake time, and every card into
  // the orchestrator grill lane rather than only Telegram. So this cron is now
  // the brief's own minute (then '0 9 * * *' UTC) - if he is reading anything, he is reading it
  // then - and runBacklogGrillBatch also appends the batch to GRILL-QUEUE.md,
  // where the grill lane can clear the reversible ones under his standing rule
  // without waiting for a thumb.
  //
  // The remaining guards still live in backlog-grill.ts: nothing once the cap
  // is reached, nothing when the queue is empty. The hour window and the
  // 2-minute spacing are gone with the drip - see BATCH_DEFAULT for why both
  // had to go, and why the cap did not.
  // RECONCILE EVERY 10 MINUTES, SEPARATELY FROM THE BATCH (2026-09-08).
  //
  // reconcileBacklogState was called from one place only - inside the daily
  // batch - so a card closed on the board at 09:05 stayed counted as unanswered
  // until the next morning. Up to 24 hours of a number wrong in the one
  // direction that matters, upward.
  //
  // Zaal now works the backlog by hand from the obsidian lane, closing cards as
  // he goes. The count is what tells him it is working, and it would not have
  // moved until the following day. Measured 2026-09-08: 347 unanswered, of which
  // ZERO were already closed - reconcile reclaims nothing retroactively, so
  // every future closure IS the mechanism.
  //
  // SENDS NOTHING. runReconcileOnly does the read-and-settle half deliberately:
  // no DM, no card selection, no cap, no hour window. That is what makes it safe
  // at this cadence, and why it is not runBacklogGrillTick.
  //
  // 10 minutes, not 1: it fetches board rows for every pending card, and the
  // thing being fixed is a 24-hour lag, not a 10-minute one.
  tasks.push(
    cron.schedule(
      '*/10 * * * *',
      // NOT wrapped in runWithSendClass. That wrapper exists to budget SENDS,
      // and this sends nothing - wrapping it would let a send budget throttle a
      // reconcile that costs no sends, which is the opposite of what is wanted.
      async () => {
        try {
          // NOT claimFire. claimFire's sentinel path embeds the UTC date and it
          // writes with flag 'wx', so it returns true exactly ONCE PER UTC DAY
          // per trigger - correct for the daily batch it was built for, and the
          // 24-hour lag this cron exists to remove. Guarding a */10 schedule
          // with it means the 00:0x tick claims the day and every tick after it
          // returns early, so the count would still be up to a day stale while
          // the cron log said it ran 144 times.
          //
          // withTickLock is per-RUN mutual exclusion with a staleness timeout
          // and a release in `finally`, which is the property actually wanted:
          // never two at once, always the next one.
          //
          // On the BATCH'S OWN LOCK, deliberately, not a reconcile-only one.
          // Both mutate the same backlog state, so a reconcile landing between
          // the batch's read and its write is a lost update - the batch would
          // write back a count computed before the reconcile settled. A private
          // lock would make reconcile safe against itself and leave that race
          // open.
          //
          // THAT CHOICE DEPENDS ON A NUMBER, so here it is. tick-lock.ts has
          // DEFAULT_STALE_MS = 30 minutes and NO HEARTBEAT: the lock is stamped
          // once at acquisition (tick-lock.ts:144) and never refreshed while the
          // callback runs, so "stale" means STARTED over 30 minutes ago, not
          // dead. If the batch could ever run that long, a reconcile tick would
          // break the lock and run beside a live batch - the exact lost update
          // the shared lock was chosen to prevent, and WORSE than a private lock,
          // because a private lock never claims to exclude the batch while a
          // shared-but-breakable one does. Raised by the vault lane reviewing
          // this PR; the failure would be silent and green, like the claimFire
          // guard above it.
          //
          // Measured from the VPS journal, 2026-09-06 to 2026-09-12, batch start
          // to "batch complete": 2s, 3s, 21s, 23s, 12s, 16s. WORST 23 SECONDS
          // against an 1800-second window, ~78x margin. The four longest are all
          // `sent 10`, which is the batch CAP - so the full-batch case is the
          // worst SHAPE, not a lucky sample, and the runtime cannot grow with the
          // backlog. Reconcile itself settled 27 board-closed + 15 verdict-synced
          // in under a second on 2026-09-12.
          //
          // So the shared lock is safe today by a wide margin. What would change
          // that is the CAP, not the queue: raise the batch cap far enough, or
          // give a send a long retry, and this comment needs re-measuring. It is
          // the cap that bounds it, which is why the number is written down here
          // rather than left as "batches are quick".
          await withTickLock(join(ZOE_PATHS.home, 'backlog-grill.tick.lock'), async () =>
            runReconcileOnly({}),
          );
        } catch (err) {
          // Never let reconcile take the scheduler down. A failed reconcile
          // means a stale count, which is exactly what we already had.
          console.error('[zoe/backlog-grill] reconcile failed:', err);
        }
      },
      { timezone: 'UTC' },
    ),
  );

  // 09:03, NOT 09:00: THE BATCH SHARED ITS MINUTE WITH THE AUTODEPLOY RESTART
  // AND WAS BEING KILLED BEFORE IT COULD QUEUE THE CARDS (2026-09-08).
  //
  // `zoe-autodeploy.sh` runs from cron every 10 minutes - :00, :10, :20 ... -
  // and when it has something to deploy it does `systemctl --user restart
  // zoe-bot` (line 86). The batch was on '0 9 * * *', the same minute.
  //
  // Measured 2026-09-08 from the service journal:
  //
  //   09:00:03  [zoe/ran] backlog-grill - Reach out to each judge and both...
  //   09:00:12  Stopping zoe-bot.service ...
  //   09:00:12  Main process exited, code=exited, status=143/n/a
  //
  // 143 is SIGTERM. The batch got nine seconds and died mid-flight.
  //
  // WHAT THAT COSTS, precisely. runBacklogGrillBatch calls appendGrillQueue on
  // its LAST line, after the send loop. The process was gone before it got
  // there, so the cards that had been sent went to Telegram and NOWHERE else:
  // the VPS spool was never written (verified absent that night, while every
  // prior morning that week wrote it), the grill lane never received them, and
  // the summary line below - the one this file calls the ONLY evidence the
  // batch happened - was never printed.
  //
  // That silence is why it went unexplained for weeks. A batch killed at second
  // nine and a morning with nothing to say write exactly the same thing.
  //
  // NOT the card COUNT. An earlier version of this comment blamed the restart
  // for a batch of four instead of ten. That was wrong: asked=601 against 582
  // open cards, so the candidate pool is exhausted and the batch legitimately
  // sends only what is new. The restart destroys the queue append, not the
  // count.
  //
  // Compare the mornings that completed - Sep 02 through Sep 07 each logged
  // `batch: sent 1, ... queue spool:1` at 09:00:04-06. Sep 08 logged no batch
  // line at all.
  //
  // WHY THREE MINUTES IS STRUCTURAL AND NOT A GUESS. zoe-autodeploy.sh is on
  // '*/10 * * * *', so restarts can only land on ten-minute boundaries - the
  // preceding fortnight of `Started zoe-bot` stamps are 03:20, 19:50, 17:00,
  // 22:40, 22:20, 21:50, 21:10, 20:10 and so on, every one at :x0. A batch on
  // any minute not divisible by ten cannot share a minute with a deploy.
  //
  // It does not remove the underlying race - a deploy at 09:10 could still
  // interrupt a batch that ran long, though these take three to six seconds.
  // The durable fixes are a lock that makes autodeploy wait for an in-flight
  // batch, or appending each card as it sends rather than all of them at the
  // end. This is the cheap half and it stands alone.
  //
  // Frequency, stated honestly: one collision in fourteen days, only on
  // mornings where a commit landed in the preceding ten minutes. That is worse
  // than a constant failure, not better - it is silent, occasional loss that
  // looks identical to a normal quiet day.
  tasks.push(
    cron.schedule(
      // Three minutes after the brief, in the brief's own zone, so the two stay
      // together when the clocks change (the reasoning above is about the
      // minute, :03 against autodeploy's :x0, and that is unchanged).
      '3 5 * * *',
      () =>
        runWithSendClass('gated', async () => {
        if (!(await claimFire('backlog-grill-batch'))) return;
        try {
          // Zaal is ET; the box is UTC. Still computed rather than assumed:
          // the batch no longer gates on the hour, but the value is logged and
          // a wrong one would misreport which morning this was.
          const localHour = Number(
            new Intl.DateTimeFormat('en-US', {
              timeZone: 'America/New_York',
              hour: 'numeric',
              hour12: false,
            }).format(new Date()),
          );
          // One batch at a time. A daily cron cannot overlap itself the way a
          // 2-minute one could, but a restart at 09:00 can fire it beside the
          // running one, and both would read the same state, pick the same
          // oldest task, and clobber each other's write. Kept for that, and
          // for the redeploy-at-the-wrong-minute case that actually happens.
          const locked = await withTickLock(
            join(ZOE_PATHS.home, 'backlog-grill.tick.lock'),
            async () =>
              runBacklogGrillBatch({
                localHour,
                sendDM: (text, buttons) =>
                  opts.bot.api.sendMessage(opts.zaalTgId, text, {
                    reply_markup: {
                      inline_keyboard: buttons.map((row) =>
                        row.map((b) => ({ text: b.text, callback_data: b.data })),
                      ),
                    },
                  }),
                pinMessage: (messageId) =>
                  opts.bot.api.pinChatMessage(opts.zaalTgId, messageId, {
                    disable_notification: true,
                  }),
                unpinMessage: (messageId) => opts.bot.api.unpinChatMessage(opts.zaalTgId, messageId),
              }),
          );
          // Announce whatever it decided, so a quiet morning is legible:
          // 'queue empty', 'cap reached' and a contended lock are very
          // different from a cron that never fired, and without this they look
          // identical (state-claims.md). Once a day this line is the ONLY
          // evidence the batch happened, so it also carries where the cards
          // landed - 'queue:10' and 'spool:10' mean the grill lane can see
          // them and that it cannot, and those must not read the same.
          const r = locked.ran
            ? locked.value
            : { sent: 0, reason: `lock ${locked.reason}`, queued: 'nothing:0', titles: [] };
          featureRan('backlog-grill', r.sent ? `batch ${r.sent}` : r.reason);
          console.log(
            `[zoe/backlog-grill] batch: sent ${r.sent}, ${r.reason}, queue ${r.queued}`,
          );
        } catch (err) {
          console.warn('[zoe/backlog-grill] batch failed (nbd):', (err as Error).message);
        }
        }),
      { timezone: MORNING_TZ },
    ),
  );

  // THE PINNED BRIEF. Zaal (2026-08-09): "can we stop making artifacts, they
  // just get lost... if it not a quick glance its hard to get to it."
  //
  // Measured: he answers what ARRIVES (11 of 14 grill cards) and ignores what he
  // must NAVIGATE to (hosted pages, the cockpit, docs - all near zero). So this
  // is not another page. It is ONE message, pinned in his DM, edited in place
  // forever - always the same spot, one tap, never scrolling away.
  //
  // Every 5 minutes: cheap (a file read plus one gh call), and it skips the API
  // entirely when nothing changed, so a quiet hour costs nothing and never
  // re-marks the message as changed on his phone.
  tasks.push(
    cron.schedule(
      '*/5 * * * *',
      async () => {
        try {
          const r = await withTickLock(
            join(ZOE_PATHS.home, 'pinned-brief.tick.lock'),
            async () =>
              runPinnedBriefTick({
                // assertSendDelivered: this tick is NOT inside runWithSendClass,
                // so its class resolves to the default `status`, whose overflow
                // policy is `dropped`. A dropped send RESOLVES with
                // { message_id: 0 }, and syncPinnedBrief writes whatever id it
                // gets straight to pinned-brief.json - so the state file would
                // record 0 as the live pinned message. Every later tick then
                // edits message 0 (a 400 it swallows), re-sends, and re-writes 0,
                // while featureRan reports `pinned 0` as a success. Throwing puts
                // it in syncPinnedBrief's own catch, which returns
                // { action: 'failed' } and writes NO state, so the next tick with
                // budget left pins for real.
                sendMessage: async (text) => {
                  const m = assertSendDelivered(await opts.bot.api.sendMessage(opts.zaalTgId, text));
                  return { message_id: m.message_id };
                },
                pinMessage: (messageId) =>
                  // disable_notification: the brief updating is not an event he
                  // needs alerting to - the whole point is that it is quietly
                  // always correct when he looks.
                  opts.bot.api.pinChatMessage(opts.zaalTgId, messageId, {
                    disable_notification: true,
                  }),
                editMessage: (messageId, text) =>
                  opts.bot.api.editMessageText(opts.zaalTgId, messageId, text),
              }),
          );
          featureRan('pinned-brief-tick', r.ran ? r.value.action : `lock ${r.reason}`);
        } catch (err) {
          console.warn('[zoe/pinned-brief] tick failed (nbd):', (err as Error).message);
        }
      },
      { timezone: 'UTC' },
    ),
  );

  // Prove Claude is reachable, hourly, with an actual call.
  //
  // This is the positive half of the 401 fix. Recording outcomes inside
  // callClaudeCli covers every real call, but a quiet ZOE makes no real calls -
  // and "no failures recorded" is not evidence of health
  // (`.claude/rules/state-claims.md`, silence is not evidence). So once an hour
  // we spend one haiku call to establish the fact either way, and the pinned
  // brief reads the result.
  //
  // checkClaudeAuth already existed in hermes/claude-cli.ts and its docstring
  // claimed "Used by: bot/src/zoe/index.ts onBotStart hook". It had zero callers.
  // This is that wiring, finally made real.
  tasks.push(
    cron.schedule(
      '7 * * * *',
      async () => {
        try {
          const r = await checkClaudeAuth();
          featureRan('claude-auth-probe', r.ok ? 'ok' : `${r.kind ?? 'fail'}`);
          if (!r.ok) console.warn(`[zoe/scheduler] claude auth probe failed: ${r.kind ?? 'unknown'} - ${r.hint ?? ''}`);
        } catch (err) {
          // The probe failing to RUN is different from Claude being down, and
          // callClaudeCli has already recorded whatever it saw.
          console.warn('[zoe/scheduler] claude auth probe threw:', (err as Error).message);
        }
      },
      { timezone: 'UTC' },
    ),
  );

  // The AGENT grill loop (bot->agent upgrade). Every 2 hours during waking hours
  // (10:00-01:00 UTC ~= 6am-9pm ET), DM Zaal the next thing that needs him - one
  // at a time, to his DM. This is what makes ZOE proactive instead of reactive:
  // it comes to him with decisions + builds-to-test, he answers, the next pops.
  // Defensive: surfaceGrill only sends if there is an unanswered item + honours
  // its own cooldown, so it never nags.
  tasks.push(
    cron.schedule(
      '0 10-23,0,1 * * *',
      () =>
        runWithSendClass('gated', async () => {
        try {
          const r = await surfaceGrill({
            sendDM: (text, buttons) =>
              opts.bot.api.sendMessage(opts.zaalTgId, text, {
                reply_markup: {
                  inline_keyboard: buttons.map((row) =>
                    row.map((b) => ({ text: b.text, callback_data: b.data })),
                  ),
                },
              }),
          });
          if (r.sent) console.log(`[zoe/scheduler] grilled Zaal: ${r.item?.kind} - ${r.item?.title?.slice(0, 50)}`);
        } catch (err) {
          console.warn('[zoe/scheduler] grill tick failed (nbd):', (err as Error).message);
        }
        }),
      { timezone: 'UTC' },
    ),
  );

  // test.thezao.com morning message (thezao-daily.ts), Zaal 2026-10-10, seat
  // grill item 84. Scheduled only when ZOE_THEZAO_DAILY=1 AND
  // ZOE_THEZAO_DAILY_CRON holds a valid cron expression (UTC). Goes to his DM,
  // or to ZOE_THEZAO_DAILY_CHAT when that names a group. Class `gated`: it asks
  // for his review, and in a group that is what makes ZOE_TAG_ZAAL mention him.
  const dailyCron = process.env.ZOE_THEZAO_DAILY_CRON?.trim();
  if (dailyCron && process.env.ZOE_THEZAO_DAILY === '1') {
    if (!cron.validate(dailyCron)) {
      console.warn(`[zoe/scheduler] ZOE_THEZAO_DAILY_CRON is not a valid cron expression, not scheduled: ${dailyCron}`);
    } else {
      const dailyChat = Number(process.env.ZOE_THEZAO_DAILY_CHAT) || opts.zaalTgId;
      tasks.push(
        cron.schedule(
          dailyCron,
          () =>
            runWithSendClass('gated', async () => {
              try {
                const r = await sendThezaoDaily({ send: (text) => opts.bot.api.sendMessage(dailyChat, text) });
                console.log(`[zoe/scheduler] thezao daily: ${r}`);
                if (r === 'sent' || r === 'partial') featureRan('thezao-daily', `scheduled, ${r}`);
              } catch (err) {
                console.warn('[zoe/scheduler] thezao daily failed (nbd):', (err as Error).message);
              }
            }),
          { timezone: 'UTC' },
        ),
      );
    }
  }

  // Sleep check-in (sleep-checkin.ts), Zaal 2026-10-10, seat grill items 88,
  // 91 and 93. Ticks every five minutes; the module decides whether today's
  // card is due from a per-weekday table in Eastern time, and sends it once.
  // No-op unless ZOE_SLEEP_CHECKIN=1. His DM, or ZOE_SLEEP_CHECKIN_CHAT when
  // that names a group. Class `gated`: it wants two taps from him.
  tasks.push(
    cron.schedule(
      '*/5 * * * *',
      () => {
        if (process.env.ZOE_SLEEP_CHECKIN !== '1') return;
        const sleepChat = Number(process.env.ZOE_SLEEP_CHECKIN_CHAT) || opts.zaalTgId;
        return runWithSendClass('gated', async () => {
          try {
            const r = await runSleepCheckinTick({
              send: (text, keyboard) => opts.bot.api.sendMessage(sleepChat, text, { reply_markup: keyboard }),
            });
            if (r !== 'not-due') console.log(`[zoe/scheduler] sleep check-in: ${r}`);
            if (r === 'sent') featureRan('sleep-checkin', 'scheduled');
          } catch (err) {
            console.warn('[zoe/scheduler] sleep check-in failed (nbd):', (err as Error).message);
          }
        });
      },
      { timezone: 'UTC' },
    ),
  );

  // Terminals digest (terminals-digest.ts), Zaal 2026-10-07: "share with me how
  // all terminals are doing". Scheduled only when ZOE_TERMINALS_DIGEST=1 AND
  // ZOE_TERMINALS_DIGEST_CRON holds a valid cron expression (UTC); held while
  // the grill is stopped. /terminals works without the schedule.
  const termCron = process.env.ZOE_TERMINALS_DIGEST_CRON?.trim();
  if (termCron && process.env.ZOE_TERMINALS_DIGEST === '1') {
    if (!cron.validate(termCron)) {
      console.warn(`[zoe/scheduler] ZOE_TERMINALS_DIGEST_CRON is not a valid cron expression, not scheduled: ${termCron}`);
    } else {
      tasks.push(
        cron.schedule(
          termCron,
          () =>
            runWithSendClass('gated', async () => {
              try {
                const r = await sendTerminalsDigest({
                  send: (text) => opts.bot.api.sendMessage(opts.zaalTgId, text),
                  scheduled: true,
                });
                console.log(`[zoe/scheduler] terminals digest: ${r}`);
                if (r === 'sent') featureRan('terminals-digest', 'scheduled');
              } catch (err) {
                console.warn('[zoe/scheduler] terminals digest failed (nbd):', (err as Error).message);
              }
            }),
          { timezone: 'UTC' },
        ),
      );
    }
  }

  // Morning Waiting-on-Zaal push (terminal-grill.ts, doc 2679 PR 1). Zaal,
  // 2026-10-14: the seat pushed his WAITING ON YOU list by hand at 5:15 with
  // buttons. This sends the first seat item as the card /grill sends, on his
  // clock. Scheduled only when ZOE_WAITING_PUSH=1 AND ZOE_WAITING_PUSH_CRON is
  // a valid cron expression with ONE minute and fixed hours, read in
  // America/New_York (the quiet window ends 04:45 there, so '15 5 * * *'
  // clears it). The sender itself needs ZOE_GRILL_TERMINALS=1 or it returns
  // 'off'. An empty page sends nothing. Class `gated`: it asks for his tap.
  // At most once an hour by the guard, so no claimFire: a minute list, range,
  // step or '*' is refused before it is scheduled (waitingPushCronAllowed).
  const waitingCron = process.env.ZOE_WAITING_PUSH_CRON?.trim();
  if (waitingCron && waitingPushEnabled()) {
    if (!cron.validate(waitingCron) || !waitingPushCronAllowed(waitingCron)) {
      console.warn(`[zoe/scheduler] ZOE_WAITING_PUSH_CRON must be a valid cron with fixed minute and hour, not scheduled: ${waitingCron}`);
    } else {
      tasks.push(
        cron.schedule(
          waitingCron,
          () =>
            runWithSendClass('gated', async () => {
              const r = await sendNextTerminalCard({
                send: (text, buttons) =>
                  opts.bot.api.sendMessage(opts.zaalTgId, text, {
                    reply_markup: {
                      inline_keyboard: buttons.map((row) => row.map((b) => ({ text: b.text, callback_data: b.data }))),
                    },
                  }),
              });
              console.log(`[zoe/scheduler] waiting push: ${r}`);
              if (r === 'sent') featureRan('terminal-grill', 'scheduled card');
            }),
          { timezone: WAITING_PUSH_ZONE },
        ),
      );
    }
  }

  // Inbox nudge (inbox-nudge.ts, doc 2679 PR 2). Zaal, 2026-10-14, item 228:
  // "it should daily give me my total grill and todo items and keep bugging me
  // til nothings in my inbox". Every 30 minutes the module decides: nothing in
  // the quiet window or before ZOE_INBOX_NUDGE_FROM, the first totals at the
  // first tick after it, repeats on the backoff only when the total changed,
  // one "clear" line the day it reaches zero. Off unless ZOE_INBOX_NUDGE=1;
  // the flag is read inside the module, and a sub-daily cron is never
  // claimFire-guarded (scheduler-cron-guards.test.ts). Class `gated`.
  tasks.push(
    cron.schedule(
      '*/30 * * * *',
      () => {
        if (!inboxNudgeEnabled()) return;
        return runWithSendClass('gated', async () => {
          try {
            const lock = await withTickLock(join(ZOE_PATHS.home, 'inbox-nudge.tick.lock'), () =>
              runInboxNudgeTick({
                send: (text, buttons) =>
                  opts.bot.api.sendMessage(opts.zaalTgId, text, {
                    reply_markup: {
                      inline_keyboard: buttons.map((row) => row.map((b) => ({ text: b.text, callback_data: b.data }))),
                    },
                  }),
              }),
            );
            if (!lock.ran) return; // another tick holds the lock; the next one runs
            const r = lock.value;
            if (r !== 'quiet' && r !== 'before-from' && r !== 'not-due') console.log(`[zoe/scheduler] inbox nudge: ${r}`);
            if (r === 'send' || r === 'clear') featureRan('inbox-nudge', r);
          } catch (err) {
            console.warn('[zoe/scheduler] inbox nudge failed (nbd):', (err as Error).message);
          }
        });
      },
      { timezone: 'UTC' },
    ),
  );

  // Open questions (open-questions.ts, ORD-2552). Every minute: keep up to 5
  // questions open in ZAAL BOTZ, refill after a tap, one reminder for the set.
  // Off unless ZOE_OPEN_QUESTIONS=1. Class `gated`: each one needs his answer.
  tasks.push(
    cron.schedule(
      '* * * * *',
      () => {
        if (!openQuestionsEnabled()) return;
        const gid = groupIds().zaalBotzGroup;
        if (!gid) return;
        return runWithSendClass('gated', async () => {
          try {
            const lock = await withTickLock(join(ZOE_PATHS.home, 'open-questions.tick.lock'), () =>
              runOpenQuestionsTick({
                chatId: gid,
                send: async (text, o) => assertSendDelivered(await opts.bot.api.sendMessage(gid, text, o as never)).message_id,
                close: async (mid, text) => {
                  await opts.bot.api.editMessageText(gid, mid, text, { reply_markup: { inline_keyboard: [] } }).catch((e: Error) => {
                    // Deleted, or closed by a tick that died before it saved: it has no buttons, so it is closed.
                    if (!/message to edit not found|message is not modified/i.test(e.message)) throw e;
                  });
                },
                pin: async (mid) => {
                  await opts.bot.api
                    .pinChatMessage(gid, mid, { disable_notification: true })
                    .catch((e) => console.warn('[zoe/scheduler] open question pin failed:', (e as Error).message));
                },
                unpin: async (mid) => {
                  await opts.bot.api
                    .unpinChatMessage(gid, mid)
                    .catch((e) => console.warn('[zoe/scheduler] open question unpin failed:', (e as Error).message));
                },
              }),
            );
            if (!lock.ran) return; // another tick holds the lock; the next one runs
            const r = lock.value;
            if (r.action === 'answers-unread') console.error('[zoe/scheduler] open questions: answers.jsonl reads empty, nothing sent');
            if (r.sent.length || r.reminded) {
              const what = `sent ${r.sent.length}, answered ${r.answered.length}, reminded ${r.reminded}`;
              console.log(`[zoe/scheduler] open questions: ${what}`);
              featureRan('open-questions', what);
            }
          } catch (err) {
            console.error('[zoe/scheduler] open questions failed, next try in 15 minutes:', (err as Error).message);
          }
        });
      },
      { timezone: 'UTC' },
    ),
  );

  // Doc 989 (backlog #2): escalation resend. Every 30 min, re-ping any
  // super-important message Zaal hasn't acknowledged past the window. Standalone
  // so it stays independent of the reasoning tick. Defensive - never spams.
  tasks.push(
    cron.schedule(
      '*/30 * * * *',
      async () => {
        try {
          const lastReply = await readLastUserReplyAt(opts.zaalTgId);
          const n = await checkAndResend(
            (chatId, text) => opts.bot.api.sendMessage(chatId, text).then(() => undefined),
            lastReply,
          );
          if (n > 0) console.log(`[zoe/scheduler] escalated ${n} unacked critical ping(s)`);
        } catch (err) {
          console.warn('[zoe/scheduler] escalation check failed (nbd):', (err as Error).message);
        }
      },
      { timezone: 'UTC' },
    ),
  );

  // Evening reflection — 01:00 UTC = 21:00 EDT, 20:00 EST.
  tasks.push(
    cron.schedule(
      '0 1 * * *',
      () =>
        runWithSendClass('digest', async () => {
        if (!(await claimFire('evening-reflect'))) return;
        if (attentionEnabled()) {
          // ZOE_ATTENTION: the reflection becomes a quiet consolidation step
          // (letta sleep-time pattern) instead of a question. Doc 2432: 854
          // scheduled messages over 151 days drew zero replies.
          try {
            const snap = await computeAttention();
            featureRan('attention-consolidate', `${Object.keys(snap.taps).length} tap families`);
          } catch (err) {
            await releaseFire('evening-reflect');
            console.error('[zoe/scheduler] attention consolidation failed:', (err as Error).message);
          }
          return;
        }
        try {
          const prompt = await generateEveningReflection({ repoDir: opts.repoDir });
          // Evening reflection is a question for Zaal - route as 'question'
          if (opts.routingDeps) {
            await sendToZaalRouted(opts.routingDeps, prompt, { kind: 'question' });
          } else {
            await opts.bot.api.sendMessage(opts.zaalTgId, prompt);
          }
          // Arm reflexion (Gap 4): Zaal's next free-form DM is captured as the
          // reflection answer and fed to the reflexion layer for memory patches.
          const armed = await setPending({
            kind: 'await-reflection',
            chatScope: 'private',
            createdAt: new Date().toISOString(),
            ttlMs: AWAIT_REFLECTION_TTL_MS,
          });
          if (armed.armed) {
            console.log('[zoe/scheduler] evening reflection sent + reflexion armed');
          } else {
            // doc 770 H2: don't clobber a live approval Zaal is mid-way through.
            console.log(
              `[zoe/scheduler] evening reflection sent, capture NOT armed — ${pendingKindLabel(
                armed.blockedBy!.kind,
              )} pending`,
            );
          }
        } catch (err) {
          await releaseFire('evening-reflect');
          console.error('[zoe/scheduler] evening reflection failed:', (err as Error).message);
        }
        }),
      { timezone: 'UTC' },
    ),
  );

  // Team digest — 13:00 UTC = 09:00 EDT / 08:00 EST, aligned to the 9:30 Iman
  // sync. Posts the shareable per-owner "what is each person on" digest (doc
  // 2201) and mirrors current priorities into Bonfire so the graph reflects live
  // state, not just doc stubs. Autonomous read+write across board AND bonfire.
  tasks.push(
    cron.schedule(
      '0 13 * * *',
      () =>
        runWithSendClass('digest', async () => {
        if (!(await claimFire('team-digest'))) return;
        try {
          const { digest, taskCount, mirrored } = await runTeamDigest({ mirrorToBonfire: true });
          if (taskCount > 0) {
            if (opts.routingDeps) {
              await sendToZaalRouted(opts.routingDeps, digest, { kind: 'status' });
            } else {
              await sendChunkedToTelegram(
                (cid, t, o) => opts.bot.api.sendMessage(cid, t, o as never),
                opts.zaalTgId,
                digest,
              );
            }
            console.log(`[zoe/scheduler] team digest sent (${taskCount} tasks, bonfire mirror=${mirrored})`);
          } else {
            console.log('[zoe/scheduler] team digest skipped - no open team tasks');
          }
        } catch (err) {
          await releaseFire('team-digest');
          console.error('[zoe/scheduler] team digest failed:', (err as Error).message);
        }
        }),
      { timezone: 'UTC' },
    ),
  );

  // Nightly recap — 02:00 UTC = 22:00 EDT, 21:00 EST (9pm EST, 8pm EDT).
  // Silent when nothing shipped (no send, no sentinel claim).
  tasks.push(
    cron.schedule(
      '0 2 * * *',
      () =>
        runWithSendClass('digest', async () => {
        if (!(await claimFire('nightly-recap'))) return;
        try {
          const recap = await generateNightlyRecap({ repoDir: opts.repoDir });
          if (!recap) {
            // Silent when nothing shipped — release the claim so logging is clean
            await releaseFire('nightly-recap');
            console.log('[zoe/scheduler] nightly recap: nothing shipped (silent)');
            return;
          }
          // Nightly recap is a status message
          if (opts.routingDeps) {
            await sendToZaalRouted(opts.routingDeps, recap, { kind: 'status' });
          } else {
            await sendChunkedToTelegram((cid, t, o) => opts.bot.api.sendMessage(cid, t, o as never), opts.zaalTgId, recap);
          }
          console.log('[zoe/scheduler] nightly recap sent');
        } catch (err) {
          await releaseFire('nightly-recap');
          console.error('[zoe/scheduler] nightly recap failed:', (err as Error).message);
        }
        }),
      { timezone: 'UTC' },
    ),
  );

  // Afferent digest — 02:30 UTC (30 min after nightly recap). Receipts -> memory bridge.
  // Turns the day's organism activity into ONE durable self-knowledge record.
  // Silent when nothing to digest (no send, no sentinel claim).
  tasks.push(
    cron.schedule(
      '30 2 * * *',
      async () => {
        if (!(await claimFire('afferent-digest'))) return;
        try {
          const result = await persistDailyDigest();
          if (result.status === 'silent') {
            // Silent when nothing to digest — release the claim so logging is clean
            await releaseFire('afferent-digest');
            console.log('[zoe/scheduler] afferent digest: nothing to digest (silent)');
            return;
          }
          if (result.status === 'error') {
            // Loud-fail: DB error or critical issue
            await releaseFire('afferent-digest');
            console.error('[zoe/scheduler] afferent digest failed:', result.message);
            return;
          }
          // Success: log the digest summary
          console.log(
            `[zoe/scheduler] afferent digest: ${result.receiptCount} receipts, bonfire=${result.bonfire ?? false}`,
          );
        } catch (err) {
          await releaseFire('afferent-digest');
          console.error('[zoe/scheduler] afferent digest error:', (err as Error).message);
        }
      },
      { timezone: 'UTC' },
    ),
  );

  // Group memory day roll (group-memory.ts, iman-desk #168 item 2). 00:10 UTC,
  // once a day by claimFire. For each chat on ZOE_GROUP_MEMORY_CHATS with turns
  // on the UTC day that just ended: one model call, the summary file, one
  // Bonfire episode behind containsSecret and containsPii. A chat with no turns
  // makes no call. OFF unless ZOE_GROUP_MEMORY=1 and a chat is listed. A chat
  // that fails is logged and skipped; the claim is kept so the chats that
  // already wrote a Bonfire episode are not written twice.
  const groupMemoryCfg = readGroupMemoryConfig();
  const groupMemoryDraft = opts.groupMemoryDraft;
  if (groupMemoryCfg && groupMemoryDraft) {
    tasks.push(
      cron.schedule(
        '10 0 * * *',
        async () => {
          if (!(await claimFire('group-memory-roll'))) return;
          const day = previousUtcDay(utcDay(new Date()));
          for (const chatId of groupMemoryCfg.chats) {
            try {
              const status = await rollGroupDay(groupMemoryCfg, chatId, day, {
                readArchive: (scope, month) => readArchive(scope, month),
                draft: groupMemoryDraft,
                writeSummary: (id, s) => writeGroupSummary(ZOE_PATHS.home, id, s),
                remember,
                containsSecret,
                containsPii,
                featureRan,
                log: (m) => console.warn(m),
              });
              console.log(`[zoe/scheduler] group memory ${chatId} ${day}: ${status}`);
            } catch (err) {
              console.error(`[zoe/scheduler] group memory ${chatId} ${day} failed:`, (err as Error).message);
            }
          }
        },
        { timezone: 'UTC' },
      ),
    );
  }

  // Daily note rollover — 00:00 America/New_York (EST/EDT midnight, not UTC).
  // Idempotent per (owner_id, note_date): creates today's note for each owner with
  // a yesterday note, copies unchecked items to the TOP, increments roll_count,
  // and runs automatic promotion (@mention + committed date -> real task rows).
  // Loud-fail on DB error (exits non-zero to page).
  tasks.push(
    cron.schedule(
      '0 0 * * *',
      async () => {
        if (!(await claimFire('daily-note-rollover'))) return;
        try {
          const result = await rolloverNotes();
          if (result.status === 'error') {
            // Loud-fail: rolloverNotes swallows its own exceptions and reports
            // the failure as a status, so this branch (not the catch) is what
            // actually fires on a DB outage. Release the claim so the day is not
            // recorded as rolled, and log at error level.
            await releaseFire('daily-note-rollover');
            console.error('[zoe/scheduler] daily note rollover failed:', result.summary);
            return;
          }
          if (result.status === 'silent') {
            await releaseFire('daily-note-rollover');
            console.log('[zoe/scheduler] daily note rollover: nothing to roll (silent)');
            return;
          }
          console.log(`[zoe/scheduler] daily note rollover: ${result.summary}`);
        } catch (err) {
          await releaseFire('daily-note-rollover');
          console.error('[zoe/scheduler] daily note rollover failed:', (err as Error).message);
        }
      },
      { timezone: 'America/New_York' },
    ),
  );

  // Needs Zaal Digest (Morning) — 08:00 ET (America/New_York)
  // Built from open tracker cards, lane ## for the grill sections, and cards due <48h.
  tasks.push(
    cron.schedule(
      '0 8 * * *',
      () =>
        // needsZaalSendClass (attention.ts): `gated` under ZOE_ATTENTION, so the
        // digest that lists what needs Zaal is never deferred past the cap.
        runWithSendClass(needsZaalSendClass(), async () => {
          if (!(await claimFire('needs-zaal-morning'))) return;
          try {
            const res = await runNeedsZaalDigest({
              botApi: opts.bot.api,
              zaalTgId: opts.zaalTgId,
              timeSlot: 'morning',
            });
            // "sent" only when it reached Telegram. The send budget defers past the
            // daily cap and the gated send resolves either way, so say which happened.
            console.log(
              `[zoe/scheduler] morning needs-zaal digest ${res.delivered ? 'sent' : 'DEFERRED by the send budget, NOT sent'} (due=${res.dueCount}, lane=${res.laneCount}, decisions=${res.decisionCount})`,
            );
          } catch (err) {
            await releaseFire('needs-zaal-morning');
            console.error('[zoe/scheduler] morning needs-zaal digest failed:', (err as Error).message);
          }
        }),
      { timezone: 'America/New_York' },
    ),
  );

  // Needs Zaal Digest (Evening) — 20:00 ET (America/New_York)
  // Second daily sweep so Zaal catches evening lane handoffs and night deadlines.
  tasks.push(
    cron.schedule(
      '0 20 * * *',
      () =>
        // needsZaalSendClass (attention.ts): `gated` under ZOE_ATTENTION, so the
        // digest that lists what needs Zaal is never deferred past the cap.
        runWithSendClass(needsZaalSendClass(), async () => {
          if (!(await claimFire('needs-zaal-evening'))) return;
          try {
            const res = await runNeedsZaalDigest({
              botApi: opts.bot.api,
              zaalTgId: opts.zaalTgId,
              timeSlot: 'evening',
            });
            // "sent" only when it reached Telegram. The send budget defers past the
            // daily cap and the gated send resolves either way, so say which happened.
            console.log(
              `[zoe/scheduler] evening needs-zaal digest ${res.delivered ? 'sent' : 'DEFERRED by the send budget, NOT sent'} (due=${res.dueCount}, lane=${res.laneCount}, decisions=${res.decisionCount})`,
            );
          } catch (err) {
            await releaseFire('needs-zaal-evening');
            console.error('[zoe/scheduler] evening needs-zaal digest failed:', (err as Error).message);
          }
        }),
      { timezone: 'America/New_York' },
    ),
  );

  // Clean-curator Telegram topic posting — 08:00 UTC daily (one hour before
  // morning brief). Posts curated digests to the ZAO group forum topics named
  // in curator.ts (TopicKey). Disabled by default (safe no-op) until every
  // required topic thread ID is configured (curatorEnabled).
  tasks.push(
    cron.schedule(
      '0 8 * * *',
      async () => {
        if (!(await claimFire('curator-tick'))) return;
        try {
          const zaoGroupId = groupIds().zaoGroup;
          if (!zaoGroupId) {
            console.log('[zoe/scheduler] curator: ZAO_GROUP_ID not configured, skipping');
            await releaseFire('curator-tick');
            return;
          }

          const result = await runCuratorTick(
            // Braces, not a bare expression: the callback is typed Promise<void>
            // and sendMessage resolves to a TextMessage. Returning it happened to
            // work but did not typecheck, and the returned message was discarded
            // anyway - so discard it explicitly.
            async (chatId, text, sendOpts) => {
              if (sendOpts?.message_thread_id) {
                await opts.bot.api.sendMessage(chatId, text, {
                  message_thread_id: sendOpts.message_thread_id,
                });
                return;
              }
              await opts.bot.api.sendMessage(chatId, text);
            },
            zaoGroupId,
          );

          if (result.posted > 0) {
            console.log(`[zoe/scheduler] curator: ${result.posted} posted, ${result.skipped} skipped`);
          } else if (!result.enabled) {
            await releaseFire('curator-tick');
            console.log('[zoe/scheduler] curator: disabled (thread_ids not fully set)');
            return;
          }

          if (result.errors.length > 0) {
            console.warn('[zoe/scheduler] curator: errors:', result.errors);
          }
        } catch (err) {
          await releaseFire('curator-tick');
          console.error('[zoe/scheduler] curator tick failed:', (err as Error).message);
        }
      },
      { timezone: 'UTC' },
    ),
  );

  // doc 796 Move 1 — reasoning-tick gate (the single proactive channel). Runs
  // hourly. Gathers candidate thoughts and speaks AT MOST the single best one,
  // only if it clears the interrupt threshold. Most ticks stay silent. NO daily
  // quota (Decision 1): the threshold + the unacked self-throttle inside
  // runReasoningTick are the sole control.
  //
  // The old hourly task-queue nudge is FOLDED IN here (Zaal 2026-06-04) as one
  // candidate among many, instead of its own unconditional cron — so it now
  // competes with commitment threads and must clear the bar. It carries its own
  // 4h cooldown (nudges.ts) so it stays occasional. Skips 09:00 / 01:00 UTC so
  // it never collides with the morning brief / evening reflection. Also flushes
  // any Bonfire emits queued while the graph was unreachable.
  tasks.push(
    cron.schedule(
      '0 * * * *',
      async () => {
        const hour = new Date().getUTCHours();
        if (hour === 9 || hour === 1) return; // dodge brief + reflect collisions

        try {
          await flushEmitQueue();
          // Same cadence, the other queue: every Bonfire writer that is not a
          // thread transition (priorities mirror, afferent digest). Reports what
          // it actually did, so a queue that never drains is visible rather than
          // quietly growing.
          const bf = await flushQueue();
          if (bf.sent || bf.kept || bf.dropped) {
            featureRan('bonfire-retry', `sent ${bf.sent}, kept ${bf.kept}, dropped ${bf.dropped}`);
          }
        } catch (err) {
          console.warn('[zoe/scheduler] emit-queue flush failed (nbd):', (err as Error).message);
        }

        // Fold any mail forwarded to the fleet's inboxes into standing context
        // (PII-scrubbed one-liners, deduped, per-brand namespaced). With no
        // ZOE_IDENTITIES_PATH configured this is exactly ZOE's own inbox as
        // before (loadIdentities returns just the default identity); with a fleet
        // registry it also ingests each brand's inbox into its own log (doc 2159).
        // Best-effort - a no-op when the keys are unset.
        try {
          const fleet = await ingestAllIdentities();
          const total = fleet.reduce((n, r) => n + (r.result?.ingested ?? 0), 0);
          if (total > 0) {
            const per = fleet
              .filter((r) => (r.result?.ingested ?? 0) > 0)
              .map((r) => `${r.brand}:${r.result?.ingested}`)
              .join(', ');
            console.log(`[zoe/scheduler] fleet-ingest: folded ${total} forwarded message(s) (${per})`);
          }
        } catch (err) {
          console.warn('[zoe/scheduler] fleet-ingest failed (nbd):', (err as Error).message);
        }

        // Reply to any @zoe comments left on board tasks (thezao.xyz/board).
        // Best-effort - a no-op when COWORK_TRACKER_URL/KEY are unset.
        try {
          const rep = await runTaskCommentReplies();
          if (rep.answered > 0) {
            console.log(`[zoe/scheduler] task-comment-replies: answered ${rep.answered}`);
          }
        } catch (err) {
          console.warn('[zoe/scheduler] task-comment-replies failed (nbd):', (err as Error).message);
        }

        // Ping people on Telegram when they're @mentioned in a board task
        // comment (thezao.xyz/board), so they see it without opening the board.
        // Best-effort - a no-op when the board or MENTION_NOTIFY_MAP is unset.
        try {
          // assertSendDelivered: a send blocked by the daily budget RESOLVES, so
          // without this the loop counts it as delivered and appends the
          // (comment, handle) pair to its append-only seen file - which is the
          // only dedup gate and is never re-evaluated, so the teammate's ping is
          // gone for good. Throwing puts it in the module's own failure branch,
          // which deliberately does not mark seen and retries next tick.
          const send = (chatId: number, text: string, o?: { threadId?: number }) =>
            opts.bot.api
              .sendMessage(chatId, text, o?.threadId ? { message_thread_id: o.threadId } : undefined)
              .then(assertSendDelivered)
              .then(() => undefined);
          const mn = await runMentionNotify(send, opts.zaalTgId);
          if (mn.notified > 0) {
            console.log(`[zoe/scheduler] mention-notify: pinged ${mn.notified}`);
          }
        } catch (err) {
          console.warn('[zoe/scheduler] mention-notify failed (nbd):', (err as Error).message);
        }

        // When a team member comments on a board task, ZOE posts "noted" + asks
        // Zaal on Telegram what to reply. The reply-bridge in index.ts posts his
        // answer back to the task. Best-effort - a no-op when board is unconfigured.
        try {
          const sendTg = async (chatId: number, text: string, o?: { replyToMessageId?: number }) => {
            // A blocked send resolves with message_id 0, and the caller's guard
            // is `messageId !== null` - so without assertSendDelivered it would
            // store a pending reply keyed on 0 (which no real reply can match)
            // and mark the comment seen, after having already posted a public
            // "noted" ack promising the teammate an answer.
            const res = assertSendDelivered(
              await opts.bot.api.sendMessage(chatId, text, o?.replyToMessageId ? { reply_parameters: { message_id: o.replyToMessageId } } : {}),
            );
            return res.message_id ?? null;
          };
          const ta = await runTaskTeammateAck(sendTg, opts.zaalTgId, fetch, opts.repoDir);
          if (ta.asked > 0) {
            console.log(`[zoe/scheduler] teammate-ack: asked ${ta.asked}`);
          }
        } catch (err) {
          console.warn('[zoe/scheduler] teammate-ack failed (nbd):', (err as Error).message);
        }

        // Doc 983 Rec #4: hourly backfill of any task created untagged by a
        // writer other than ZOE's write-path (board quick-add, meeting capture).
        // Best-effort - a no-op when the tracker is unconfigured.
        try {
          const r = await reconcileUntaggedTasks();
          if (r.ok && r.tagged > 0) {
            console.log(`[zoe/scheduler] auto-tag reconcile: tagged ${r.tagged}/${r.scanned}`);
          }
        } catch (err) {
          console.warn('[zoe/scheduler] auto-tag reconcile failed (nbd):', (err as Error).message);
        }

        // Auto-CLOSE the finished ones. The tagger above and this closer are the
        // two halves of the same hourly pass: eight writers could open a task and
        // nothing could finish one, so the board reached 474 open / 122 overdue
        // with every sampled doc-review pointing at an already-merged doc.
        //
        // Closes only on POSITIVE evidence (the doc is on main, the PR's merge
        // commit is on main) and caps the blast radius per run, so the worst a
        // bug can do is a reviewable handful rather than the whole board.
        try {
          const c = await autoCloseFinishedTasks(process.env.ZOE_REPO_DIR ?? '/home/zaal/zao-os');
          if (c.ok && c.closed > 0) {
            console.log(
              `[zoe/scheduler] auto-close: closed ${c.closed}/${c.scanned}` +
                (c.deferred > 0 ? ` (${c.deferred} deferred to next run)` : ''),
            );
            // Log each one. A close nobody can see is a close nobody can undo.
            for (const r of c.reasons) console.log(`[zoe/scheduler] auto-close: ${r}`);
          } else if (!c.ok && c.error) {
            console.warn(`[zoe/scheduler] auto-close skipped: ${c.error}`);
          }
          // Surfaced, never closed. These doc-review reminders were created when
          // their doc shipped, so "the doc is merged" was true from birth and
          // proves nothing - the queue needs one human decision, not a machine
          // deleting it under a proof that does not hold.
          if (c.ok && c.vacuousReminders > 0) {
            console.log(
              `[zoe/scheduler] auto-close: ${c.vacuousReminders} doc-review reminders left open ` +
                '(never actionable - needs one bulk decision from Zaal, not an auto-close)',
            );
          }
        } catch (err) {
          console.warn('[zoe/scheduler] auto-close failed (nbd):', (err as Error).message);
        }

        // Task #930: ping-lifecycle resolution. Hourly check for any teammate-ack
        // pings (pending replies) tied to board tasks and resolve (unpin + remove
        // the PendingReply) them when their task closes. Best-effort - a no-op
        // when the tracker is unconfigured.
        try {
          const result = await runPingLifecycleTick({
            readPending: readPendingReplies,
            removePending: removePendingReply,
            getTaskStatuses: getTaskStatusByIds,
            unpin: async (chatId, messageId) => {
              // Unpin via grammY API. Best-effort - swallowed by resolution routine.
              try {
                await opts.bot.api.unpinChatMessage(chatId, messageId);
              } catch {
                // silent best-effort
              }
            },
            chatId: opts.zaalTgId,
          });
          if (result.resolved > 0) {
            console.log(`[zoe/scheduler] ping-lifecycle: resolved ${result.resolved} ping(s)`);
          }
        } catch (err) {
          console.warn('[zoe/scheduler] ping-lifecycle tick failed (nbd):', (err as Error).message);
        }

        // Build the task-queue nudge as a gate candidate (folded in). Only when
        // nudges are enabled, the cooldown has elapsed, and the queue is non-empty.
        const extraCandidates = async (): Promise<Candidate[]> => {
          const cands: Candidate[] = [];
          // Event candidates (doc 859/860): ZOE leads - tagged pings when notable
          // things happen across Zaal's work ([STALE PR], ...). Threshold-gated.
          try {
            cands.push(...(await gatherEventCandidates()));
          } catch {
            // best-effort; events never block the tick
          }
          // Graph-staleness nudges (doc 859): cold watched fronts. Daily-gated.
          try {
            cands.push(...(await gatherGraphCandidates()));
          } catch {
            // best-effort
          }
          // Proactive companion pulse check-in.
          try {
            cands.push(...(await gatherCompanionCandidates()));
          } catch {
            // best-effort
          }
          // Inactivity check-in: went quiet 4h+ during waking hours. Daily-gated.
          try {
            cands.push(...(await gatherInactivityCandidates()));
          } catch {
            // best-effort
          }
          // Calendar nudges: events starting within 2h from ~/.zao/private/gcal-*.json.
          try {
            cands.push(...(await gatherCalendarCandidates()));
          } catch {
            // best-effort
          }
          // Task-queue nudge (only when enabled + cooldown elapsed + queue non-empty).
          try {
            if (!(await nudgesEnabled())) return cands;
            if (!(await nudgeCooldownElapsed())) return cands;
            if (attentionEnabled()) {
              // Only high-priority tasks interrupt, and the nudge carries
              // per-task Doing it / Later / Shelve buttons (nudges.ts).
              const n = await nextNudgeDetailed({ highOnly: true });
              if (!n) return cands;
              cands.push({
                kind: 'task-nudge',
                tier: 'standard',
                score: 0.6,
                message: n.text,
                replyMarkup: nudgeKeyboard(n.taskId),
              });
              return cands;
            }
            const nudge = await nextNudge();
            if (!nudge) return cands;
            // Score at the default threshold: it can fire when nothing outranks
            // it, but any due/overdue commitment thread (>=0.75) wins the tick.
            cands.push({ kind: 'task-nudge', tier: 'standard', score: 0.6, message: nudge });
          } catch {
            // ignore - return whatever events we gathered
          }
          return cands;
        };

        try {
          const decision = await runReasoningTick({ extraCandidates });
          if (!decision.speak || !decision.message) return;
          // Nudges and reasoning decisions are status messages
          const markup = decision.candidate?.replyMarkup;
          const sent = opts.routingDeps
            ? await sendToZaalRouted(opts.routingDeps, decision.message, {
                kind: 'status',
                ...(markup ? { replyMarkup: markup } : {}),
              })
            : markup
              ? await opts.bot.api.sendMessage(opts.zaalTgId, decision.message, { reply_markup: markup })
              : await opts.bot.api.sendMessage(opts.zaalTgId, decision.message);
          // This tick runs outside any runWithSendClass context, so its sends
          // take the default `status` class, whose overflow policy is DROP. A
          // dropped send RESOLVES (send-budget.ts returns
          // `{ message_id: 0, zoeSendBudget }` rather than throwing), so the
          // catch below never fires and the state writes underneath would run
          // for a message Zaal never received: recordPush files an unacked push
          // that throttles FUTURE pushes, markNudged bumps nudgeCount and
          // restarts the thread's cooldown, and markNudgeSent starts the
          // task-nudge cooldown. All three are the same permanent-loss shape
          // fixed in relay-bridge.ts - the retry is suppressed by state written
          // for a delivery that did not happen. Leave the state alone so the
          // next tick re-decides. (silent-failure-guard rules 1 + 6.)
          if (wasSendBlocked(sent)) {
            console.warn(
              `[zoe/scheduler] reasoning tick send blocked by the send budget (kind=${decision.candidate?.kind ?? 'n/a'}) - not recording the push`,
            );
            return;
          }
          if (decision.candidate) {
            await recordPush(decision.candidate);
            // Burn the event dedup key HERE, not at gather time. Only one of the
            // tick's candidates is ever spoken (pickBest), and this line is past
            // both the threshold gate and wasSendBlocked - so the key is spent
            // on a message that reached him, and every candidate that lost or
            // was blocked is offered again next tick. (events.ts header.)
            await markCandidateSurfaced(decision.candidate.dedupKey);
            if (decision.threadId) await markNudged(decision.threadId);
            if (decision.candidate.kind === 'task-nudge') await markNudgeSent();
          }
          console.log(
            `[zoe/scheduler] reasoning tick spoke (${decision.reason}, kind=${decision.candidate?.kind ?? 'n/a'}, threshold=${decision.threshold})`,
          );
        } catch (err) {
          console.error('[zoe/scheduler] reasoning tick failed:', (err as Error).message);
        }
      },
      { timezone: 'UTC' },
    ),
  );

  // Self-scout (self-scout.ts, doc 2662) - Sunday 19:00 UTC. NOT APPROVED TO RUN:
  // it returns at once unless ZOE_SELF_UPGRADE=1 and ZOE_SELF_SCOUT=1, and the
  // second flag waits on Zaal's answer to doc 2662. One GitHub search, at most
  // ONE `resource` item queued, one status line. No model call here.
  tasks.push(
    cron.schedule(
      '0 19 * * 0',
      async () => {
        if (!selfScoutEnabled()) return;
        if (!(await claimFire('self-scout'))) return;
        try {
          const researchDir = join(opts.repoDir, 'research');
          const out = await runSelfScout({
            now: new Date(),
            search: (url) => searchRepos(url),
            queuedInputs: () => queuedWorkInputs('resource'),
            findDocs: async (link) => {
              // An unreadable tree would make every repo look new. Prove the
              // library is there, then walk it fail-closed so an unreadable
              // category throws instead of being skipped.
              if ((await fs.readdir(researchDir)).length === 0) throw new Error('research library is empty');
              return findDocsMatching(researchDir, repoMentionTest(link), 3, undefined, undefined, true);
            },
            enqueue: (input) => enqueueScoutWork(input, undefined, 'resource'),
            deny: denyList(),
          });
          console.log(`[zoe/scheduler] self-scout: ${scoutLogLine(out)}`);
          if (out.kind !== 'queued') return;
          featureRan('self-scout', `${out.link.owner}/${out.link.repo}`);
          const line = scoutStatusLine(out.link);
          if (opts.routingDeps) {
            await sendToZaalRouted(opts.routingDeps, line, { kind: 'status' });
          } else {
            await opts.bot.api.sendMessage(opts.zaalTgId, line);
          }
        } catch (err) {
          // The sentinel is NOT released: a failed pass waits for next week
          // rather than retrying into the same failure, and an item that was
          // queued before a failed send must not be queued a second time.
          console.error('[zoe/scheduler] self-scout failed, nothing more this week:', (err as Error).message);
        }
      },
      { timezone: 'UTC' },
    ),
  );

  // Gap 5 weekly learning loop — Sunday 18:00 UTC. Clusters the week's
  // dispatch telemetry and proposes worker learnings for Zaal to approve.
  tasks.push(
    cron.schedule(
      '0 18 * * 0',
      async () => {
        if (!(await claimFire('learn-cycle'))) return;
        try {
          const result = await runLearnCycle({
            context: {
              zaal_tg_id: opts.zaalTgId,
              workspace_dir: opts.repoDir,
              current_date: new Date().toISOString().slice(0, 10),
            },
          });
          if (result.proposals.length === 0) {
            console.log(`[zoe/scheduler] learn cycle: ${result.runsAnalyzed} runs, no proposals`);
            return;
          }
          const armed = await setPending({
            kind: 'learn',
            chatScope: 'private',
            createdAt: new Date().toISOString(),
            proposals: result.proposals,
          });
          if (!armed.armed) {
            // doc 770 H2: a live approval is waiting — defer rather than clobber.
            console.log(
              `[zoe/scheduler] learn cycle: deferring ${result.proposals.length} proposals — ${pendingKindLabel(
                armed.blockedBy!.kind,
              )} pending`,
            );
            return;
          }
          // Learning proposals are approval questions
          const proposalsMsg = renderLearnProposals(result.proposals);
          if (opts.routingDeps) {
            await sendToZaalRouted(opts.routingDeps, proposalsMsg, { kind: 'question' });
          } else {
            await opts.bot.api.sendMessage(opts.zaalTgId, proposalsMsg);
          }
          console.log(`[zoe/scheduler] learn cycle: ${result.proposals.length} proposals sent`);
        } catch (err) {
          await releaseFire('learn-cycle');
          console.error('[zoe/scheduler] learn cycle failed:', (err as Error).message);
        }
      },
      { timezone: 'UTC' },
    ),
  );

  // Capability gaps (capability-gaps.ts) - Sunday 18:30 UTC, half an hour after
  // the learn cycle. Reads the week's `GAP:` lines, tells Zaal the top few as a
  // status message, and with ZOE_GAP_UPGRADE=1 queues ONE fit check for the
  // most-asked. Nothing recorded = nothing sent and nothing queued.
  tasks.push(
    cron.schedule(
      '30 18 * * 0',
      async () => {
        if (!gapLogEnabled()) return;
        if (!(await claimFire('capability-gaps'))) return;
        try {
          const { rows, skipped } = await readGaps();
          const groups = summarizeGaps(rows, new Date());
          console.log(
            `[zoe/scheduler] capability gaps: ${rows.length} rows on file, ${skipped} unreadable, ${groups.length} groups this week`,
          );
          if (groups.length === 0) return;
          // One upgrade check per week, under its own sentinel that is never
          // released: a failure later in this job must not let a re-run queue a
          // second item (Evaluator, #3918). Already queued this week = the digest
          // does not claim it again.
          const candidate = gapUpgradeEnabled() ? pickUpgrade(groups) : null;
          const upgrade =
            candidate && (await claimFire(`capability-gaps-upgrade-${gapWeekKey(new Date())}`)) ? candidate : null;
          if (upgrade) await enqueueWork(buildGapGoal(upgrade));
          const digest = formatGapDigest(groups, upgrade);
          if (opts.routingDeps) {
            await sendToZaalRouted(opts.routingDeps, digest, { kind: 'status' });
          } else {
            await opts.bot.api.sendMessage(opts.zaalTgId, digest);
          }
          featureRan('capability-gap-digest', `${groups.length} groups${upgrade ? ', 1 upgrade check queued' : ''}`);
        } catch (err) {
          await releaseFire('capability-gaps');
          console.error('[zoe/scheduler] capability gaps failed:', (err as Error).message);
        }
      },
      { timezone: 'UTC' },
    ),
  );

  // (Removed 2026-07-26: the Phase-4 Devz-tip cron was a stub that fired every
  // 15 min and only logged "implementation pending" - dead weight. Bring it back
  // as a real feature if hourly Devz tips are ever wanted, not as a no-op timer.)

  // Watcher (doc 927) - daily dispatch-health supervisor. Reads the run
  // telemetry dispatch.ts records and pings Zaal ONLY on a cost / failure /
  // quality anomaly. Most days it logs 'clean' and stays silent.
  tasks.push(
    cron.schedule(
      '30 8 * * *',
      async () => {
        if (!(await claimFire('watcher'))) return;
        try {
          // These two were one message, and they should not be. A watcher
          // anomaly is a failure notice - the highest-reply-rate thing ZOE
          // sends. A fleet self-heal is a watchdog restart, one of the eight
          // types measured at ZERO replies across 151 days. Sending them
          // together forced the budget to treat them the same, which meant
          // either capping the alarm or exempting the restart log.
          const anomalies = await runWatcherTick();
          const heals = await healFleet({ date: new Date().toISOString().slice(0, 10) });

          if (anomalies.length) {
            const msg = renderWatcherAlerts(anomalies);
            await runWithSendClass('alarm', async () => {
              if (opts.routingDeps) {
                await sendToZaalRouted(opts.routingDeps, msg, { kind: 'status' });
              } else {
                await opts.bot.api.sendMessage(opts.zaalTgId, msg);
              }
            });
            console.log('[zoe/scheduler] watcher: ' + anomalies.length + ' anomaly alert(s) sent');
          }

          if (heals.length) {
            // Left on the `status` default, NOT `noise`. The 266 measured
            // zero-reply "watchdog restart" messages match `watchdog` or
            // `froze -> restarted`; neither string is emitted anywhere in this
            // tree, so those restarts come from an unmapped sender. The split
            // from the anomaly alarm above still earns its keep - one is a
            // failure notice, one is a self-heal log - but this half gets no
            // special cut until its real emitter is found.
            const msg = renderWatcherAlerts(heals);
            if (opts.routingDeps) {
              await sendToZaalRouted(opts.routingDeps, msg, { kind: 'status' });
            } else {
              await opts.bot.api.sendMessage(opts.zaalTgId, msg);
            }
            console.log('[zoe/scheduler] watcher: ' + heals.length + ' self-heal note(s) sent');
          }

          if (!anomalies.length && !heals.length) {
            console.log('[zoe/scheduler] watcher: clean');
          }
        } catch (err) {
          await releaseFire('watcher');
          console.error('[zoe/scheduler] watcher failed:', (err as Error).message);
        }
      },
      { timezone: 'UTC' },
    ),
  );

  // Work-loop (doc 927) - autonomous research track. Every 2h, pull one
  // queued research topic and run it through decompose -> dispatch -> doc-PR.
  // Empty queue = silent. Research-only, daily-capped, file-locked.
  tasks.push(
    cron.schedule(
      '0 */2 * * *',
      async () => {
        try {
          if (shouldPauseAutonomousWork()) {
            console.log('[zoe/scheduler] work-loop tick skipped (cost hard-stop at 95%+)');
            return;
          }
          const rGid = groupIds().zaalBotzGroup;
          const rThread = groupIds().researchThread;
          await runTickLeased('work-loop', loopLeasesEnabled(), 600, () => runWorkTick({
            sendToZaal: (t: string) => {
              // Work-loop messages are status messages
              if (opts.routingDeps) {
                return sendToZaalRouted(opts.routingDeps, t, { kind: 'status' });
              }
              return opts.bot.api.sendMessage(opts.zaalTgId, t);
            },
            sendToChat: (chatId: number, threadId: number | undefined, t: string) =>
              opts.bot.api.sendMessage(chatId, t, threadId ? { message_thread_id: threadId } : {}),
            defaultResearchTarget: rGid && rThread ? { chatId: rGid, threadId: rThread } : undefined,
            zaalTgId: opts.zaalTgId,
            repoDir: opts.repoDir,
            currentDate: new Date().toISOString().slice(0, 10),
          }));
        } catch (err) {
          console.error('[zoe/scheduler] work-loop tick failed:', (err as Error).message);
        }
      },
      { timezone: 'UTC' },
    ),
  );

  // Error remediation - every 10 min, turn a captured production error digest
  // (app_errors, status='new') into a routed fix + PR and report the outcome to
  // ZAALBOTS. Routes, does not ask (feedback_zoe_route_dont_ask). One error per
  // tick; the fix pipeline enforces the fleet daily cap. Silent when there is
  // nothing new or the group is not configured.
  //
  // runWithSendClass('alarm'): every message this tick can send is a production
  // failure notice - "no auto-fix target", "fix pipeline errored, needs you",
  // "could not auto-fix, needs you", or a fix PR waiting on his merge. Without
  // the class it fell to the `status` default, which the send budget DROPS past
  // the daily cap. The row is already marked 'escalated'/'fixed' in app_errors
  // BEFORE the report goes out and nothing re-notifies, so a dropped report is
  // an error permanently marked as handled that Zaal was never told about.
  // Same reasoning as the watcher-anomaly alert above: a breakage notice is the
  // one class the budget must not cut.
  tasks.push(
    cron.schedule(
      '*/10 * * * *',
      () =>
        runWithSendClass('alarm', async () => {
        const gid = groupIds().zaalBotzGroup;
        if (!gid) return; // not configured
        const thread = await resolveForumThread(ZAAL_BOTZ_CODING_THREAD, "Coding");
        try {
          const deps = defaultRemediationDeps(
            // assertSendDelivered: a blocked send resolves, and the outbox only
            // keeps a report whose send THROWS. Without it a budget block would
            // read as delivered and be dropped from the outbox.
            (text: string) =>
              opts.bot.api.sendMessage(gid, text, thread ? { message_thread_id: thread } : undefined)
                .then(assertSendDelivered)
                .then(() => {}),
            opts.zaalTgId,
            gid,
          );
          // Deliver first, and BEFORE the cost hard-stop: these are outcomes
          // already decided and already marked. A paused ZOE must not sit on
          // breakage notices (vault, #3446 review).
          // flushOutbox raises the priority-8 mission-control stall itself, so
          // returning here does not swallow the signal - which it did while the
          // emit lived in the tick below (vault, #3483 review).
          const held = await flushOutbox(deps);
          if (held.length > 0) {
            console.error(`[zoe/scheduler] error-remediation reports ${describeOutbox(held)}`);
            return;
          }
          if (shouldPauseAutonomousWork()) return; // cost hard-stop
          const status = await runErrorRemediationTick(deps);
          if (status !== 'no new errors') {
            console.log(`[zoe/scheduler] error-remediation: ${status}`);
          }
        } catch (err) {
          console.error('[zoe/scheduler] error-remediation tick failed:', (err as Error).message);
        }
        }),
      { timezone: 'UTC' },
    ),
  );

  // Repo-improver scout - every 3h, audit the next ZAO repo with a CHEAP
  // OpenRouter model (off the Claude cap), then ZOE reviews each proposed
  // finding with its own judgment, logs the decision (learning trail), and
  // routes approved fixes through the Hermes pipeline. Human gate stays only at
  // PR merge. Gated on the OpenRouter key + the group + the cost hard-stop.
  // When ZOE_REPO_IMPROVER_LEASES=true, runs through Heart lease layer to
  // prevent concurrent scouts. Default OFF (zero behavior change until flag flips).
  tasks.push(
    cron.schedule(
      '30 */3 * * *',
      async () => {
        const gid = groupIds().zaalBotzGroup;
        if (!gid) return; // not configured
        if (!process.env.OPENROUTER_API_KEY?.trim()) return; // scout needs the cheap model
        if (shouldPauseAutonomousWork()) return; // cost hard-stop
        const thread = await resolveForumThread(ZAAL_BOTZ_CODING_THREAD, "Coding", "Research");
        const chunkOpts = thread ? { baseOpts: { message_thread_id: thread } } : undefined;
        // Chunk the send: audits routinely exceed Telegram's 4096-char limit and
        // were getting truncated mid-sentence (tg-chunk.ts). Never raw-send long text.
        try {
          await runRepoImproverScout(
            async (text: string) => {
              await sendChunkedToTelegram(
                (cid, t, o) => opts.bot.api.sendMessage(cid, t, o as never),
                gid,
                text,
                chunkOpts,
              );
            },
            // A broken fix pipeline is an alarm, not a status: status sends are
            // dropped once the day's cap is spent, which is how the missing
            // hermes_runs table went unheard (journald, 2026-09-16).
            asAlarmSend(async (text: string) => {
              await sendChunkedToTelegram(
                (cid, t, o) => opts.bot.api.sendMessage(cid, t, o as never),
                gid,
                text,
                chunkOpts,
              );
            }),
          );
        } catch (err) {
          console.error('[zoe/scheduler] repo-improver scout failed:', (err as Error).message);
        }
      },
      { timezone: 'UTC' },
    ),
  );

  // Heart fleet CANARY beat - every 10 min, a lease-guarded no-op through the
  // shared packages/heart-fleet layer against the live agent_runs table. The
  // module self-gates on ZOE_HEART_FLEET_CANARY (default OFF), so this is inert
  // until the env flips; when two instances ever race, the lease-held skip in
  // the logs is the success evidence. Doc 2139 rollout ladder step 2.
  tasks.push(
    cron.schedule(
      '*/10 * * * *',
      async () => {
        if (!heartCanaryEnabled()) return; // flag off = zero work, zero logs
        try {
          // Pass a send + target so the canary can exercise the transactional
          // outbox end-to-end when ZOE_OUTBOX_DEMO is also on (still no-op when
          // that flag is off). Target = the ZAAL BOTZ ops group (internal).
          const gid = groupIds().zaalBotzGroup;
          await runHeartFleetCanary(undefined, {
            groupId: gid || undefined,
            send: gid
              ? (chatId, text) => opts.bot.api.sendMessage(chatId, text) as Promise<{ message_id?: number }>
              : undefined,
          });
        } catch (err) {
          console.error('[zoe/scheduler] heart canary beat failed:', (err as Error)?.message);
        }
      },
      { timezone: 'UTC' },
    ),
  );

  // Handoffs topic surfacer - every 10 min, post any NEW handoff-inbox items
  // (/handoff tracker rows) into the ZAAL BOTZ Handoffs topic. De-duped by a
  // last-seen marker. Silent when nothing new + when the topic is not configured.
  tasks.push(
    cron.schedule(
      '*/10 * * * *',
      async () => {
        const gid = groupIds().zaalBotzGroup;
        const thread = await resolveForumThread(ZAAL_BOTZ_HANDOFFS_THREAD, "Handoffs");
        if (!gid || !thread) return; // not configured
        try {
          const n = await surfaceNewHandoffs((text: string) =>
            opts.bot.api.sendMessage(gid, text, { message_thread_id: thread }),
          );
          if (n > 0) console.log(`[zoe/scheduler] surfaced ${n} handoff(s) to the Handoffs topic`);
        } catch (err) {
          console.warn('[zoe/scheduler] handoff surface failed (nbd):', (err as Error).message);
        }
      },
      { timezone: 'UTC' },
    ),
  );

  // ZAOstock cloud-loop approvals surfacer - every 10 min, post any NEW entries
  // from research/_meta/zaostock-pending-approvals.md (bettercallzaal/ZAOOS)
  // into a Telegram group. That file is the ZAOstock autonomous research
  // routine's approval queue - it runs in an isolated cloud sandbox with no
  // Telegram credentials, so it can only commit drafts/decisions to the file,
  // not push them. This is the other half of that bridge. Prefers a dedicated
  // ZAOSTOCK_TEAM_GROUP_ID (e.g. the actual ZAOstock team's own Telegram group,
  // once ZOE is added there) so this content lands where the team already is,
  // rather than mixed into the general ZAAL BOTZ ops firehose; falls back to
  // ZAAL_BOTZ_GROUP_ID if that's not configured yet. Silent when nothing new;
  // the file itself won't exist until the loop's first run.
  tasks.push(
    cron.schedule(
      '*/10 * * * *',
      async () => {
        const isDedicated = groupIds().zaostockTeamGroup !== 0;
        const gid = (groupIds().zaostockTeamGroup || groupIds().zaalBotzGroup);
        if (!gid) return; // not configured
        const thread = isDedicated
          ? undefined
          : await resolveForumThread(ZAAL_BOTZ_ZAOSTOCK_THREAD, "The ZAO", "Claude Code");
        try {
          const n = await surfaceZaostockApprovals((text: string) =>
            opts.bot.api.sendMessage(gid, text, thread ? { message_thread_id: thread } : undefined),
          );
          if (n > 0) console.log(`[zoe/scheduler] surfaced ${n} ZAOstock approval-queue item(s)`);
        } catch (err) {
          console.warn('[zoe/scheduler] ZAOstock approvals surface failed (nbd):', (err as Error).message);
        }
      },
      { timezone: 'UTC' },
    ),
  );

  // Quiet window release (quiet-window.ts), Zaal 2026-10-10, seat grill items
  // 94 and 95. Every five minutes: once the window is over, send what was held
  // overnight, oldest first, each as itself with its buttons. A no-op inside
  // the window, with an empty queue, or unless ZOE_QUIET=1. Each message keeps
  // the class it was raised with, so the budget and the @ tag treat it as they
  // would have at the time.
  tasks.push(
    cron.schedule(
      '*/5 * * * *',
      async () => {
        if (!quietEnabled()) return;
        try {
          const r = await releaseQuietQueue({
            send: (chatId, text, o) => opts.bot.api.sendMessage(chatId, text, o as never),
            isBlocked: wasSendBlocked,
          });
          if (r.sent || r.kept) console.log(`[zoe/scheduler] quiet window: released ${r.sent}, kept ${r.kept}`);
          if (r.sent) featureRan('quiet-window', `released ${r.sent}`);
        } catch (err) {
          console.error('[zoe/scheduler] quiet release failed:', (err as Error).message);
        }
      },
      { timezone: 'UTC' },
    ),
  );

  // Answer loop (answer-loop.ts) - every 10 min, reply under each answered
  // question with what the answer changed, and once a day list answers nobody
  // reported back on. No-op unless ZOE_ANSWER_LOOP=1. Status class, so
  // ZOE_ATTENTION folds it into the digest like any other status line.
  tasks.push(
    cron.schedule(
      '*/10 * * * *',
      async () => {
        if (!answerLoopEnabled()) return;
        const gid = groupIds().zaalBotzGroup;
        if (!gid) return;
        try {
          await runWithSendClass('status', () =>
            runAnswerLoopTick({
              defaultChat: String(gid),
              now: new Date(),
              // A budget-dropped send RESOLVES (send-budget.ts gateSend), so the
              // result is read rather than trusted: dropped = not sent, retried
              // next tick; deferred = held for the digest, counted as handed off.
              send: async (chatId, text, replyTo) => {
                const r = await opts.bot.api.sendMessage(
                  chatId,
                  text,
                  replyTo
                    ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } }
                    : {},
                );
                return !wasSendBlocked(r) || (r as { zoeSendBudget?: string }).zoeSendBudget === 'deferred';
              },
            }),
          );
        } catch (err) {
          console.error('[zoe/scheduler] answer loop failed:', (err as Error).message);
        }
      },
      { timezone: 'UTC' },
    ),
  );

  // Orchestrator tick (doc TBD) - every 5 min, check for new button-question
  // answers in the ZAAL BOTZ Claude Code topic and post the next question
  // based on simple decision rules. DISABLED by default (ZOE_ORCHESTRATOR_ENABLED
  // env flag) so it never runs while a Claude Code terminal orchestrator is
  // active. Empty queue = silent. File-locked, daily-capped.
  // Agent orders board: every 10 min, claim Open rows where Agent = ZOE and report
  // finished ones (agent-orders.ts). No-op unless ZOE_AGENT_ORDERS=1 (default OFF).
  tasks.push(
    cron.schedule('*/10 * * * *', async () => {
      if (!agentOrdersEnabled()) return;
      const deps = liveAgentOrdersDeps();
      if (!deps) {
        console.error('[zoe/agent-orders] ZOE_AGENT_ORDERS=1 but NOTION_AGENT_ORDERS_TOKEN is unset; tick skipped');
        return;
      }
      try {
        await runAgentOrdersTick(deps);
      } catch (err) {
        console.error('[zoe/agent-orders] tick failed:', (err as Error).message);
      }
    }),
  );

  // Nudge-ladder fast ping: every 2 min, re-ping Zaal for DUE unanswered questions
  // so the phase-1 burst hits the full 5-in-10-min. No-op unless ZOE_NUDGE_LADDER=1.
  tasks.push(
    cron.schedule('*/2 * * * *', async () => {
      const gid = groupIds().zaalBotzGroup;
      if (!gid) return;
      try {
        await runNudgePing({ bot: opts.bot, groupId: gid, now: new Date() });
      } catch (err) {
        console.error('[zoe/scheduler] nudge ping failed:', (err as Error).message);
      }
    }),
  );

  tasks.push(
    cron.schedule(
      '*/5 * * * *',
      async () => {
        const gid = groupIds().zaalBotzGroup;
        if (!gid) return; // not configured
        try {
          if (shouldPauseAutonomousWork()) {
            console.log('[zoe/scheduler] orchestrator tick skipped (cost hard-stop at 95%+)');
            return;
          }
          await runTickLeased('orchestrator-tick', loopLeasesEnabled(), 600, () => runOrchestratorTick({
            bot: opts.bot,
            groupId: gid,
            zaalTgId: opts.zaalTgId,
            now: new Date(),
          }));
        } catch (err) {
          console.error('[zoe/scheduler] orchestrator tick failed:', (err as Error).message);
        }
      },
      { timezone: 'UTC' },
    ),
  );

  // Nudge surfacer - daily check for stale captures and overdue tasks. Posts
  // to ZAAL BOTZ General topic when items are nudge-worthy. De-duped via
  // last-seen date so Zaal gets nudged at most once per day. Silent when
  // nothing to nudge or when the group is not configured.
  tasks.push(
    cron.schedule(
      '30 6 * * *',
      async () => {
        const gid = groupIds().zaalBotzGroup;
        if (!gid) return; // not configured
        const thread = await resolveForumThread(ZAAL_BOTZ_QUESTIONS_THREAD, "Claude Code");
        try {
          await surfaceNudges((text: string) =>
            opts.bot.api.sendMessage(gid, text, thread ? { message_thread_id: thread } : undefined),
          );
        } catch (err) {
          console.warn('[zoe/scheduler] nudge surface failed (nbd):', (err as Error).message);
        }
      },
      { timezone: 'UTC' },
    ),
  );

  // Cost governance monitor - every 10 min, check spend thresholds (60/75/85/95%)
  // and fire alerts to Zaal when crossed. De-duped per day so each threshold fires
  // at most once per day. At 95%, autonomous work is already hard-stopped by the
  // wraps around runWorkTick + runOrchestratorTick.
  tasks.push(
    cron.schedule(
      '*/10 * * * *',
      async () => {
        try {
          for (const level of [60, 75, 85, 95]) {
            if (shouldFireAlert(level)) {
              const status = formatSpendStatus(false);
              const alert = `COST ALERT: Spend reached ${level}% of daily cap\n\n${status}`;
              // NOT tagged `noise`, though an earlier pass did tag it. The 24
              // measured zero-reply "cost report" messages match
              // `^Cost-of-pass YYYY-MM-DD:`, which does not appear anywhere in
              // the bot tree - so they come from an unmapped sender, not from
              // this COST ALERT. Left on the `status` default.
              if (opts.routingDeps) {
                await sendToZaalRouted(opts.routingDeps, alert, { kind: 'status' }).catch((err: unknown) => {
                  console.warn('[zoe/scheduler] cost alert send failed:', err);
                });
              } else {
                await opts.bot.api.sendMessage(opts.zaalTgId, alert).catch((err: unknown) => {
                  console.warn('[zoe/scheduler] cost alert send failed:', err);
                });
              }
            }
          }
        } catch (err) {
          console.warn('[zoe/scheduler] cost monitoring failed (nbd):', (err as Error).message);
        }
      },
      { timezone: 'UTC' },
    ),
  );

  // Post slate v1 - random 7 pings/day of social-post drafts (build / ecosystem /
  // event / personal). Owns its own state at ~/.zao/zoe/posts/. See posts/README.md.
  const postsScheduler = startPostsScheduler({
    bot: opts.bot,
    zaalTgId: opts.zaalTgId,
    repoDir: opts.repoDir,
  });

  console.log(`[zoe/scheduler] started ${tasks.length} cron tasks + posts scheduler (no quiet hours per Zaal feedback)`);

  return {
    stop: () => {
      for (const task of tasks) {
        task.stop();
      }
      postsScheduler.stop();
    },
  };
}
