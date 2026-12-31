/**
 * ZOE — main entry. Telegram polling for @zaoclaw_bot.
 *
 * DM path: messages from Zaal (allowlisted by ZAAL_TELEGRAM_ID) route to
 * the concierge handler with the 'private' memory scope.
 *
 * Group path: configured groups (~/.zao/zoe/groups.json) route to the
 * concierge handler with a per-chat memory scope, gated by group mode +
 * sender allowlist. See groups.ts.
 *
 * Also boots the scheduler (morning brief, evening reflection, hourly nudge).
 *
 * Run via:
 *   pnpm tsx src/zoe/index.ts
 *   OR: systemd user unit zoe-bot.service
 */
import { groupIds } from './env';
import {
  OWNER_ONLY_LINE,
  conversationLearnAllowed,
  newOwnerOnlyState,
  privateScopeAllowed,
  shouldSendOwnerOnlyLine,
  voiceGate,
} from './owner-only';
import {
  ZOEBOT_NOT_PRIVATE,
  ZOEBOT_MAX_PER_MINUTE,
  ZOEBOT_NOT_SAVED,
  ZOEBOT_SAVED,
  isZoebotChat,
  saveZoebotAnswer,
  openQuestionFor,
  zoebotIsPrivate,
  telegramMessageId,
  zoebotSendGate,
} from './zoebot-group';
import { config as loadEnv } from 'dotenv';
import { sendChunkedToTelegram } from './tg-chunk';
import { conciergeErrorReply } from './concierge-error-reply';
import { installTelegramFormat } from './tg-format';
loadEnv();

import { Bot, Context, InlineKeyboard } from 'grammy';
import { BUTTON_BAR, GROUP_COMMANDS, privateCommandMenu, isBarLabel, buildCockpitKeyboard } from './button-bar';
import {
  surfaceGrill,
  applyGrillAction,
  applyGrillAnswer,
  resolveGrillByReply,
  addContextToRecentAnswer,
  getActiveGrill,
  matchTypedAnswer,
  toggleGrillMulti,
  commitGrillMulti,
  multiKeyboard,
} from './grill';
import { featureRan } from './feature-ran';
import { logSwallowed } from './log-swallowed';
import {
  isZaoMember,
  MEMBER_DM_EMPTY_LINE,
  MEMBER_DM_LIMIT_LINE,
  memberDmEnabled,
  memberDmPerHour,
  newMemberDmLimiter,
  runMemberDmTurn,
} from './member-dm';
import { markAsked, peopleLogEnabled, recordPersonTurn } from './people';
import { stripOpsOutsidePrivate, toolPolicyForScope } from './scope-lock';
import {
  BOARD_RUN_CALLBACK,
  BOARD_UNTRUSTED_SCOPE,
  isTrustedBoardCommand,
  newRunTaskApprovals,
  runTaskApprovalCard,
} from './board-trust';
import { callClaudeCliCapAware } from './models/cli-cap-aware';
import {
  claimXLink,
  loadCard,
  recordUsed,
  renderCard,
  runDesk,
  XD_CALLBACK,
  type DeskCard,
  type XLink,
} from './x-desk';
import { NO_SPINNER, startThinkingSpinner, thinkingSpinnerEnabled } from './thinking-spinner';
import { sendTerminalsDigest, terminalsDigestEnabled, readTerminalsPage, parseTerminalsPage, vaultDir as terminalsVaultDir } from './terminals-digest';
import { statusCommandHandler, statusRefreshHandler } from './recent-activity';
import { flagsCommandHandler } from './flags-command';
import { captureTerminalTypedReply, maybeSendTailCard, recordTerminalAnswer, sendNextTerminalCard, setPendingType, tailCardScopeAllowed, terminalGrillEnabled } from './terminal-grill';
import { formatPrList, inboxNudgeEnabled, mergeCommand, parsePrCallback, readTotals } from './inbox-nudge';
import { RESUME_ROW, STOP_ROW, grillStopEnabled, setGrillPaused } from './grill-pause';
import { resolveTaskDecision, appendTaskContext } from '../cockpit/adapters';
import type { Client } from 'discord.js';
import { bootDiscordClient } from './discord';
import { startHeartbeat, reportEvent, startCommandPoller, markDone, updateItem, type TaskStatus } from '../lib/cowork';
import { promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import { join, basename } from 'node:path';
import { processInboundMedia } from './inbound-media';
import { detectBuildIntent } from './build-intent';
import { applyBacklogAnswer } from './backlog-grill-runner';
import { parseBusReply } from './bus-bridge';
import { replySubject, sendBusReply } from './bus-send';
import { doneKeyboard, maybeKeyboard, runningKeyboard } from './dm-build-buttons';
import { LiveStatus, renderBuildStatus } from './live-status';
import { stashPending, takePending, worthOffering } from './dm-build-pending';
import {
  beginBuild,
  describeActive,
  endBuild,
  getActiveBuild,
  isCancelRequested,
  isStopRequest,
  queueFollowUp,
  requestCancel,
  setPhase,
  setRunId,
  takeFollowUp,
} from './dm-build-session';
import { runConciergeTurn } from './concierge';
import { sanitizeErrorForUser } from './user-errors';
import { isConversationalTurn, ZOE_QUICK_MODEL } from './types';
import { checkAndRecordZoeCall } from './call-budget';
import { runCockpit } from '../cockpit/cockpit';
import { applyTaskOps, seedInitialTasks } from './tasks';
import { readFleetStatus, formatLoopsStatus, formatLoopDetail } from './loops-status';
import { applyQuestOps, buildQuestsBlock, formatQuestList } from './sidequests';
import { runBotRelayOps, summarizeRelayResults } from './relay';
import { runCrmOps, summarizeCrmResults } from './crm';
import { getOpenTeamTasks, formatTeamTasks, teamTrackerConfigured, addTeamTask, mirrorCapturesToTracker, splitCapturesByQuality, runTeamDigest, getTeamMemberMap, formatOwnerDigest } from './team-tracker';
import { looksLikeQuestion } from './looks-like-question';
import { decomposeGoal, renderPlanForApproval, shouldDecompose, wrapGroupQuotedReply, wrapQuotedReply } from './decompose';
import {
  buildMemoryBlocks,
  ensureZoeHome,
  pushRecent,
  readHuman,
  readPersona,
  writeHuman,
  writePersona,
  ZOE_PATHS,
  appendDecision,
  appendBuildState,
  type ChatScope,
} from './memory';
import {
  runReflexion,
  applyPatch,
  type ReflectionAnswers,
  type ProposedPatch,
} from './reflexion';
import {
  applyLearnProposal,
  conversationLearnInputBlockReason,
  draftConversationLearn,
  type LearnProposal,
} from './learn';
import { startScheduler } from './scheduler';
import {
  applyNudgeAction,
  disableNudges,
  enableNudges,
  nudgesEnabled,
  markNudgeSent,
  NUDGE_CALLBACK,
} from './nudges';
import { attentionEnabled, recordTap, showAllAction, tapFamily, SHOW_ALL_CALLBACK } from './attention';
import { mirrorTurn, recall, recallAllowedForTurn, TURN_RECALL_TIMEOUT_MS } from './recall';
import { backgroundRecallMs, newRecallCarry, turnRecall } from './recall-carry';
import { fanOutKnowledgeExtractors, EXTRACT_MIN_LEN } from './extractors';
import { transcriptionConfigured, transcribeTelegramFile, downloadTelegramFile } from './transcribe';
import { captureResume, looksLikeResume } from './resume';
import {
  addAllowlistMember,
  autoRegisterGroup,
  detectGroupEscalation,
  engagedUntilFor,
  markEngaged,
  getGroupConfig,
  groupUntaggedAllowed,
  isBotMentioned,
  removeAllowlistMember,
  setGroupMode,
  upsertGroup,
  shouldRespond,
  readGroups,
  type GroupMode,
} from './groups';
import {
  appendVoiceMemo,
  handleVoiceMemo,
  handlePostCallback,
  loadDrafts as loadPostDrafts,
  clearDrafts,
  pickBestDraft,
  sendDraftWithKeyboard,
  loadPending as loadPostsPending,
} from './posts';
import { parseVetoCallback, applyVeto } from './brief-veto';
import { splitVoiceIdeas, voiceIdeasEnabled, voiceIdeasReply } from './voice-ideas';
import {
  parseBuildCandidateCallback,
  applyBuildCandidate,
} from './build-candidate';
import { dispatchPlan } from './dispatch';
import {
  handleVoiceAnswer,
  handleMessageReaction,
  handleAutoRoute,
  handleReplyRoute,
  formatPulse,
  formatAgenda,
  parseBatchAnswer,
  classifyIntent, isCommandPrefixed, isUrlLed } from './tg-interactions';
import { recordMessageContext, getMessageContext, clearMessageContext } from './message-context';
import {
  SLEEP_CALLBACK,
  parseSleepCallback,
  recordSleepTap,
  sleepCardText,
  sleepCheckinEnabled,
  sleepKeyboard,
} from './sleep-checkin';
import { FA_CALLBACK, FA_FINISHED_TEXT, faKeyboard, faStepText, faWalkthroughEnabled, nextStep, parseFaCallback } from './fa-walkthrough';
import { generalVerdict, isForIman, pendingForChat } from './general-quiet';
import { TypeAnswers, topicOf } from './type-answers';
import { tryInstantRelayReply } from './relay-bridge';
import { commitResearchDoc } from './research-doc';
import { asksToResearchLink, describeSavedNote, hasPrivateRepoLink, wantsLinkResearch } from './research-intent';
import { extractFirstUrl, findDocsMatching, isFollowUpNotResearch, wasResearched } from './research-dedupe';
import { enqueueTurn } from './turn-queue';
import {
  getPending,
  setPending,
  clearPending,
  loadPending,
  parseApprovalReply,
  wouldClobber,
  pendingKindLabel,
  type PendingApproval,
  type ApprovalReply,
} from './approvals';
import type { DecompositionPlan } from './decompose';
import {
  NOTE_PREFIX,
  PLAN_PREFIX,
  QUEUE_PREFIX,
  CHECKPOINT_PREFIX,
  classifyCommand,
  isZoeCommand,
} from './commands';
import { formatSpendStatus } from './cost-governance';
import { enqueueWork, queueDepth, queuedInputs, runWorkTick } from './work-loop';
import { appendGap, extractGap, gapLogEnabled } from './capability-gaps';
import {
  claimResourceLink,
  isRecheck,
  repoMentionTest,
  resourceDecision,
  resourceInput,
  selfUpgradeDailyCap,
} from './self-upgrade';
import {
  GENERAL_THREAD_SENTINEL,
  GENERAL_TOPIC,
  STANDARD_TOPICS,
  readTopics,
  writeTopics,
} from './topics';
import { routeTopic, topicNameForThread } from './topic-router';
import { brandBoxFor, fetchIcmBrain, brandSystemPreamble } from './brand-brain';
import { appendApproved } from './outbox';
import { enqueueZolCast } from './zol-queue';
import { dispatchHermesRun } from '../hermes/runner';
import { getRun as getHermesRun, listOpenRuns as listOpenHermesRuns } from '../hermes/db';
import { ghOpenIssue, readIdeaConfig, registerIdeaCommand } from './idea-cards';
import { readGroupGithubConfig, registerGroupGithubCommands } from './group-github';
import { readGroupMemoryConfig, readYesterdayLine } from './group-memory';
import {
  addPending,
  dueToSend,
  makeSuggestion,
  keepPending as keepGroupSuggestion,
  markPendingNotified,
  readGroupSuggestConfig,
  readPending,
  readUnnotifiedPending,
  renderCard as renderGroupSuggestion,
  shouldCapture,
  takePending as takeGroupSuggestion,
} from './group-suggest';
import { readTeamViewConfig, registerTeamView } from './team-view';
import { claudeOnHost, inDevzChat, maybeHandleMentionFix, readDevzFoldConfig, registerDevzFoldCommands, type DevzFoldDeps } from './devz-fold';
import { groupHelpText, PRIVATE_NON_OWNER_HELP } from './chat-help';
import { shadowSummary } from '../hermes/critic';
import { getClaudeHeartbeatStatus, readClaudeHealth } from '../hermes/claude-health';
import { installCrashGuard } from './crash-guard';
import { logTopicThreadId } from './curator';
import { putDraft, getDraft, removeDraft, draftKeyboard, parseDraftCallback } from './drafts';
import { parseQuestionCallback, parseReactionCallback } from './questions';
import { recordAnswer, tapScope } from './answers';
import { applyThreadOps, summarizeThreadOps } from './thread-ops';
import { loadThreads, deleteThread, renderOpenThreadsBlock } from './threads';
import { ackPush } from './proactive';
import { touchLastSeen } from './events';
import { sendToZaal as sendToZaalRouted, constructRoutingDeps, type SendToZaalOptions } from './telegram-routing';
import { installAgentMarkupGuard } from '../agent-markup';
import { botLoopGuard } from '../bot-loop-guard';
import { installUpdateGuards } from '../bot-update-guards';
import { createGroupSendCap, groupReplyVerdict, progressMessagesAllowed } from './group-reply-guard';
import { installSendBudget, runWithSendClass } from './send-budget';
import { readLaneSnapshot, renderLanes } from './lanes-board';
import { getCompanionPulse, renderCompanionOverview } from './companion';
import { detectDelegationIntent, dispatchDelegatedTask, delegationAllowed } from './agent-delegation';
import {
  fetchPending,
  removeFromQueue,
  promoteSubmission,
  renderSubmission,
  queueConfigured,
} from './bonfire-queue';
import type { PendingBonfireSubmission } from './approvals';
import { attachCaster } from './caster';
import { handleCastTrigger } from './caster/trigger';
import { registerFinalReview } from './final-review/wire';
import { subscribeToCasts } from './farcaster/event-stream';
import {
  getPendingReply,
  clearPendingReply,
  postZaalReplyToTask,
  getPendingDraft,
  clearPendingDraft,
  postDraftAnswerToTask,
} from './task-teammate-ack';
import {
  isFocusMode,
  startFocus,
  endFocus,
  decideQueueOrSend,
  buildFocusDigest,
  queuePing,
} from './focus-guard';
import { saveCheckpoint, getCheckpoint, offerCheckpoint } from './session-checkpoint';
import { runAudit, formatAuditForTelegram } from './trust-audit';

const CLAUDE_NOTES_FILE = join(ZOE_PATHS.home, 'claude-code-notes.md');
const VALID_GROUP_MODES: GroupMode[] = ['silent', 'mention', 'all'];

// Telegram rejects messages over 4096 chars. Leave headroom for the
// "(n/m) " chunk prefix and any markdown.
const TELEGRAM_MAX = 3900;

/**
 * Split a long string into Telegram-sized chunks, preferring paragraph then
 * line then word boundaries. Falls back to a hard cut only if no boundary is
 * found in the back half of the window.
 */
function chunkMessage(text: string, max = TELEGRAM_MAX): string[] {
  if (text.length <= max) return [text];
  const chunks: string[] = [];
  let remaining = text;
  while (remaining.length > max) {
    let cut = remaining.lastIndexOf('\n\n', max);
    if (cut < max * 0.5) cut = remaining.lastIndexOf('\n', max);
    if (cut < max * 0.5) cut = remaining.lastIndexOf(' ', max);
    if (cut < max * 0.5) cut = max;
    chunks.push(remaining.slice(0, cut).trimEnd());
    remaining = remaining.slice(cut).trimStart();
  }
  if (remaining.length > 0) chunks.push(remaining);
  return chunks;
}

/**
 * Send a possibly-long reply as one or more Telegram messages. The "reply to"
 * link (reply_parameters) is applied only to the first chunk. Without this,
 * any reply over 4096 chars throws "Bad Request: message is too long" and the
 * user gets nothing.
 */


// --- Auth error tracking (doc TBD) ---
// Track last auth alert time so we don't spam Zaal with repeated alerts.
// Fires at most once every 30 min.
let lastAuthAlertTime = 0;
const AUTH_ALERT_DEBOUNCE_MS = 30 * 60 * 1000; // 30 min

async function alertAuthFailure(bot: Bot, zaalId: number, message: string): Promise<void> {
  const now = Date.now();
  if (now - lastAuthAlertTime < AUTH_ALERT_DEBOUNCE_MS) {
    console.log('[zoe/index] auth alert debounced (recently sent)');
    return;
  }
  lastAuthAlertTime = now;
  const fullMessage = `ZOE Research Engine - Auth Failure

${message}

Action: ssh VPS then run 'claude' and /login.`;
  // A dead research engine is a breakage notice, which is the class Zaal
  // actually answers (17.6% vs 0.58% for asks). It passes the send budget
  // whatever the day looks like, and it never waits for the morning batch.
  await bot.api
    .sendMessage(zaalId, fullMessage, { zoeSendClass: 'alarm' } as never)
    .catch((err: unknown) => {
      console.error('[zoe/index] failed to send auth alert:', err);
    });
}

async function replyChunked(
  ctx: Context,
  text: string,
  opts: { replyToMessageId?: number; replyMarkup?: InlineKeyboard } = {},
): Promise<void> {
  const chunks = chunkMessage(text);
  for (let i = 0; i < chunks.length; i++) {
    const prefix = chunks.length > 1 ? `(${i + 1}/${chunks.length}) ` : '';
    const isLast = i === chunks.length - 1;
    await ctx.reply(prefix + chunks[i], {
      reply_parameters:
        i === 0 && opts.replyToMessageId
          ? { message_id: opts.replyToMessageId }
          : undefined,
      reply_markup: isLast && opts.replyMarkup ? opts.replyMarkup : undefined,
    });
  }
}

async function appendClaudeNote(body: string): Promise<number> {
  await fs.mkdir(ZOE_PATHS.home, { recursive: true });
  const ts = new Date().toISOString();
  const block = `\n## ${ts}\n\n${body.trim()}\n`;
  await fs.appendFile(CLAUDE_NOTES_FILE, block, 'utf8');
  let count = 0;
  try {
    const raw = await fs.readFile(CLAUDE_NOTES_FILE, 'utf8');
    count = (raw.match(/^## /gm) ?? []).length;
  } catch {
    count = 1;
  }
  return count;
}

const token = process.env.ZOE_BOT_TOKEN ?? process.env.TELEGRAM_BOT_TOKEN;
const zaalIdRaw = process.env.ZAAL_TELEGRAM_ID;
const repoDir = process.env.ZOE_REPO_DIR ?? '/home/zaal/zao-os';

if (!token) {
  console.error('Missing ZOE_BOT_TOKEN or TELEGRAM_BOT_TOKEN');
  process.exit(1);
}
if (!zaalIdRaw) {
  console.error('Missing ZAAL_TELEGRAM_ID');
  process.exit(1);
}

const zaalId = Number(zaalIdRaw);

// Fail-loud crash guard: catches uncaught exceptions & unhandled rejections,
// pings Zaal on Telegram before dying, and exits 0 on SIGTERM/SIGINT.
installCrashGuard({ botToken: token, zaalId });

const bot = new Bot(token);

// THE SEND BUDGET. Installed before anything registers a handler or a cron, so
// every outbound Telegram send - routed, raw, or added tomorrow - passes the
// same daily cap. See send-budget.ts for the measured reason (4,709 sends in
// August against 12 replies) and for the four classes.
installSendBudget(bot);

// AGENT-INTERNAL MARKUP NEVER REACHES A HUMAN. ZAOOS#3383 fixed this for the
// ZAOstock bot on 2026-09-01 and stopped there, so ZOE - the bot Zaal actually
// DMs - still shipped raw model scratchpad. `runConciergeTurn` returns
// `result.reply` straight from the model (splitReplyAndOps only removes the ops
// fence) and it goes to Telegram via replyChunked with nothing in between. When
// the Claude cap is spent, callCapFallback runs the turn on OpenRouter or
// Surplus Intelligence, and those are exactly the reasoning models that wrap
// their output in <think>. Same egress placement as the send budget above.
installAgentMarkupGuard(bot);
// Readable Telegram (tg-format.ts, item 193): markdown the model writes is
// turned into plain text at egress, so tables and ** never arrive raw.
installTelegramFormat(bot);

// BOT LOOP GUARD (ORD-1564). First middleware: an update whose sender is a bot
// never reaches a handler, unless it is on ZOE_ALLOWED_BOT_SENDERS (our own
// bots, default empty). See bot-loop-guard.ts for the exact rule.
bot.use(botLoopGuard());
// ORD-1598 gaps: sender_chat/via_bot drop, message dedupe, per-user cooldown on
// addressed messages, reply-depth counter, BOT_READ_ONLY=1 kill switch.
// Zaal is never throttled.
installUpdateGuards(bot, { exemptIds: () => [zaalId] });

// At most 3 messages per rolling minute per group chat, counted at the one outbound
// choke point (a grammY API transformer, group-reply-guard.ts). The 4th is not sent;
// it mutes the chat for 10 minutes and posts one line to ZAAL BOTZ (the ops chat is
// exempt from the cap). Private chats are untouched. In-memory: a restart clears it.
const groupSendCap = createGroupSendCap({
  // ZOEBOT is a chat with Zaal: a voice note alone takes two messages.
  maxFor: (chat) => (isZoebotChat(Number(chat)) ? ZOEBOT_MAX_PER_MINUTE : undefined),
  opsChatId: () => groupIds().zaalBotzGroup,
  onTrip: (chatId) => {
    const line = `ZOE loop guard: chat ${chatId} hit its limit for one minute, muted for 10 min. Likely a bot-to-bot loop; look at the chat.`;
    console.error(`[zoe/loop-guard] ${line}`);
    const opsChat = groupIds().zaalBotzGroup;
    if (opsChat) {
      bot.api
        .sendMessage(opsChat, line, { zoeSendClass: 'alarm' } as never)
        .catch((e) => console.error('[zoe/loop-guard] ops line failed:', (e as Error)?.message));
    }
  },
});
bot.api.config.use(groupSendCap.transformer);
// Runs before the cap: a private line for ZOEBOT goes to Zaal's DM when anyone else is in there.
bot.api.config.use(
  zoebotSendGate({ dmChatId: () => zaalId, memberCount: (id) => bot.api.getChatMemberCount(id) }),
);

const usernameHolder: { value: string | null } = { value: null };
const botIdHolder: { value: number | null } = { value: null };

// Telegram routing: construct deps for sendToZaal (DM vs group routing).
// This centralizes where messages go based on kind (question vs status).
const routingDeps = constructRoutingDeps((chatId: number, text: string, opts?: any) =>
  bot.api.sendMessage(chatId, text, opts),
);

// Cowork control-plane (Phase 1 Observe): live detail surfaced to the board.
const COWORK_BOOT_TS = Date.now();
let coworkTask = 'booting';
let coworkLastError: string | null = null;
let coworkPaused = false;
bot.catch((err) => {
  const msg = err instanceof Error ? err.message : String(err);
  coworkLastError = msg;
  console.error('[zoe/index] bot error:', msg);
  void reportEvent('error', msg, { unit: 'zoe-bot' });
});
// Phase 2 Control: a `pause` command drops incoming Telegram updates (control-
// plane ask/run_task still work - they call the brain directly, not via this
// middleware). `resume` clears it. Registered before handlers so it gates them.
bot.use(async (ctx, next) => {
  if (coworkPaused) return;
  // Anything sent while handling an inbound update is a REPLY to Zaal: it is
  // solicited, so it always passes the send budget and never spends it. One
  // middleware covers every handler, so no reply path can be capped by
  // accident.
  await runWithSendClass('reply', () => next());
});

function isFromZaal(ctx: Context): boolean {
  return ctx.from?.id === zaalId;
}

// Owner-only commands used to fall silent for anyone else. Now one plain line,
// once per user per hour (Zaal, 2026-09-18, by picker). Returns true when the
// caller is Zaal, so `if (!(await ownerOnly(ctx))) return;` reads as the old
// gate did. See owner-only.ts.
const ownerOnlyState = newOwnerOnlyState();
async function ownerOnly(ctx: Context): Promise<boolean> {
  if (isFromZaal(ctx)) return true;
  const uid = ctx.from?.id;
  if (uid !== undefined && shouldSendOwnerOnlyLine(ownerOnlyState, uid, Date.now())) {
    await ctx.reply(OWNER_ONLY_LINE).catch(() => undefined);
  }
  return false;
}

// ZOE anchors all reasoning to Eastern time (Zaal's tz). Shared by the
// concierge turn and the decompose path so the model never sees a UTC date.
function currentDateString(): string {
  return new Date().toLocaleString('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  });
}

function senderLabel(ctx: Context): string {
  if (isFromZaal(ctx)) return 'Zaal';
  const first = ctx.from?.first_name;
  const uname = ctx.from?.username;
  return first ?? (uname ? `@${uname}` : `user:${ctx.from?.id ?? 'unknown'}`);
}

function chatScopeFor(ctx: Context): ChatScope {
  if (ctx.chat?.type === 'private') return 'private';
  return String(ctx.chat?.id ?? 'unknown');
}

async function replyAdminOnly(ctx: Context): Promise<void> {
  await ctx.reply('Group admin commands are Zaal-only. DM me if you need access.');
}

/** The ZAAL BOTZ Research topic as a work-loop reply target (env config), or
 * undefined if not configured - then research falls back to Zaal's DM. */
function researchTopicTarget(): { chatId: number; threadId: number } | undefined {
  const g = groupIds().zaalBotzGroup;
  const t = groupIds().researchThread;
  return g && t ? { chatId: g, threadId: t } : undefined;
}

bot.command('start', async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  await ctx.reply(
    'ZOE online. Hermes runtime, Sonnet/Opus brain via Max plan. Memory blocks loaded (persona/human/working/tasks). Send anything.',
    { reply_markup: BUTTON_BAR },
  );
});

// /menu - (re)show the persistent tap-first cockpit bar at the bottom of the DM.
bot.command('menu', async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  await ctx.reply('Cockpit bar ready - tap below.', { reply_markup: BUTTON_BAR });
});

// /help - overview of assistant commands in DMs and groups
bot.command("help", async (ctx) => {
  const isPrivate = ctx.chat.type === "private";
  if (isPrivate && isFromZaal(ctx)) {
    const helpText = [
      "ZOE Operator Cockpit Commands:",
      "",
      "/cockpit - Daily operator brief and priorities",
      "/needsme - Items and decisions awaiting your ruling",
      "/grill - Answer pending decision cards",
      "/board - Show all open cards and active lanes",
      "/working - Tasks currently in progress",
      "/status - The last ten things ZOE did",
      "/pulse - Health, models, and spend snapshot",
      "/companion - Live companion pulse and countdown",
      "/focus - Toggle hyperfocus mode",
      "/learn - Reply to a message with /learn to propose one reusable learning",
      "/agenda - Scheduled priorities",
      "/menu - Show persistent cockpit button bar",
      "/zg - Manage group permissions and modes",
      "",
      "You can also speak or type naturally to delegate tasks, ask questions, or record notes.",
    ].join("\n");
    await ctx.reply(helpText);
    return;
  }

  if (isPrivate) {
    await ctx.reply(PRIVATE_NON_OWNER_HELP);
    featureRan('chat-help', 'private non-owner');
    return;
  }
  // Group help, rendered from THIS chat's config (chat-help.ts, #168 item 5).
  const cfg = await getGroupConfig(ctx.chat.id);
  await ctx.reply(
    groupHelpText({
      config: cfg,
      untagged: groupUntaggedAllowed(),
      devzFold: devzFold !== null && inDevzChat(devzFold, ctx.chat.id),
      botUsername: usernameHolder.value,
    }),
  );
  featureRan('chat-help', `group mode=${cfg?.mode ?? 'unconfigured'}`);
});

// /learn is deliberately DM-only and requires a reply, so Zaal explicitly
// selects the source text. It only queues a proposal; the existing approval
// resolver is the sole path that writes the learning to runtime memory.
bot.command('learn', async (ctx) => {
  if (!conversationLearnAllowed(ctx.chat.type, isFromZaal(ctx))) {
    if (ctx.chat.type === 'private') await ownerOnly(ctx);
    return;
  }

  const replied = ctx.message?.reply_to_message as { text?: string; caption?: string } | undefined;
  const source = replied?.text?.trim() || replied?.caption?.trim();
  if (!source) {
    await ctx.reply('Reply to the message you want ZOE to learn from, then send /learn. I will show one proposal for your approval.');
    return;
  }

  if (source.length > 6000) {
    await ctx.reply('That message is too long to review. Reply to a shorter excerpt and try /learn again.');
    return;
  }
  if (conversationLearnInputBlockReason(source)) {
    await ctx.reply('That excerpt appears to contain personal information or a secret. I did not send or save it. Remove those details and try again.');
    return;
  }

  const scope = 'private';
  const current = getPending(scope);
  if (current && current.kind !== 'await-reflection') {
    await ctx.reply(`You already have a pending ${pendingKindLabel(current.kind)}. Resolve it before starting /learn.`);
    return;
  }

  await ctx.api.sendChatAction(ctx.chat.id, 'typing').catch(logSwallowed('sendChatAction'));
  try {
    const proposal = await draftConversationLearn(source, repoDir);
    if (!proposal) {
      await ctx.reply('I could not find a reusable learning in that excerpt. Nothing was saved.');
      return;
    }
    const pending: PendingApproval = {
      kind: 'learn',
      chatScope: scope,
      createdAt: new Date().toISOString(),
      proposals: [proposal],
    };
    const armed = await setPending(pending);
    if (!armed.armed) {
      const blockedBy = armed.blockedBy;
      await ctx.reply(
        blockedBy
          ? `I couldn't queue the learning because a ${pendingKindLabel(blockedBy.kind)} is already waiting. Resolve it and try again.`
          : "I couldn't queue the learning. Resolve any pending approval and try again.",
      );
      return;
    }
    await replyChunked(
      ctx,
      `Learning proposal from the message you selected:\n\n${proposal.id} (${proposal.target}): ${proposal.summary}\n- learning: ${proposal.learning}\n- why: ${proposal.rationale}\n\nReply "y lp-1" to apply it or "n" to discard it. Nothing is saved until you approve.`,
    );
  } catch (err) {
    console.error('[zoe/index] /learn draft failed:', err instanceof Error ? err.message : String(err));
    await ctx.reply('I could not draft that learning just now. Nothing was saved; please try again later.');
  }
});

// /ask - ask ZOE a question directly in groups or DMs
bot.command("ask", async (ctx) => {
  const chatId = ctx.chat?.id;
  if (!chatId) return;
  const prompt = (ctx.match ?? "").toString().trim();
  if (!prompt) {
    await ctx.reply("Usage: `/ask <your question>` or simply tag @zaoclaw_bot with your question.");
    return;
  }
  const chatType = ctx.chat.type;
  if (chatType === "private") {
    // Same gate as a plain DM: only Zaal reaches the private scope.
    if (!(await ownerOnly(ctx))) return;
    await dispatchConcierge(ctx, prompt, "private", senderLabel(ctx));
    return;
  }
  const title = "title" in ctx.chat ? (ctx.chat.title ?? "(untitled)") : "(untitled)";
  const cfg = (await getGroupConfig(chatId)) ?? (await autoRegisterGroup(chatId, title, ctx.from?.id, ctx.from?.id === zaalId ? "mention" : "silent"));
  const gate = shouldRespond(cfg, {
    fromId: ctx.from?.id ?? 0,
    botUsername: usernameHolder.value,
    botId: botIdHolder.value,
    messageText: prompt,
    entities: [],
    isCommand: true,
  });
  if (!gate.allow) {
    console.log(`[zoe/groups] /ask in ${chatId} skipped: ${gate.reason}`);
    return;
  }
  enqueueTurn(chatId, () => handleGroupMessage(ctx, prompt, String(chatId))).catch((e) =>
    console.error("[zoe/index] /ask turn failed:", (e as Error)?.message),
  );
});

// ZAO Devz folded into ZOE (ruling 304, plan #4260): /fix and /fix_status in the
// ZAO Devz chat, plus "@zoe fix: ..." below. OFF unless ZOE_DEVZ_FOLD=1 and
// ZAO_DEVZ_CHAT_ID is set; when off nothing is registered. Registered here,
// above the generic text handler, which returns on "/" without calling next.
const devzFold = readDevzFoldConfig();
const devzFoldDeps: DevzFoldDeps = {
  dispatch: dispatchHermesRun,
  listOpenRuns: listOpenHermesRuns,
  getRun: getHermesRun,
  claudeAvailable: claudeOnHost,
  featureRan,
};
if (devzFold) {
  registerDevzFoldCommands(bot, devzFold, devzFoldDeps);
  console.log(`[zoe/index] devz fold ON for chat ${devzFold.chatId}`);
}


// The agent's proactive grill deps: DM Zaal the next thing that needs him, one at
// a time, to his DM (never a group). PIN the open question (and unpin the prior
// one) so ONLY the question awaiting his answer is ever pinned. Reused by /grill,
// the callbacks, and the scheduler cron.
function toGrammyRows(rows: { text: string; data: string }[][]) {
  return rows.map((row) => row.map((b) => ({ text: b.text, callback_data: b.data })));
}

function grillDeps(chatId: number) {
  // No pin/unpin: pinning each grill item spawned a "ZOE pinned ..." service
  // message per item, cluttering the DM. With the daily cap (~5/day) the cards
  // are few and self-resolving (see grillResolvedText), so a pin isn't needed -
  // and the clutter made the DM unusable AFK (Zaal, 2026-07-26).
  return {
    sendDM: (text: string, buttons: { text: string; data: string }[][]) =>
      bot.api.sendMessage(chatId, text, {
        reply_markup: {
          inline_keyboard: buttons.map((row) => row.map((b) => ({ text: b.text, callback_data: b.data }))),
        },
      }),
  };
}

// Rewrite a grill card to its resolved state so a tap is UNMISTAKABLE. The old
// callbacks only stripped the buttons + flashed a transient toast, so Skip/Later
// looked dead. This keeps the decision line, drops the reply/buttons prompt, and
// appends the outcome - the card visibly becomes "... -> Skipped".
function grillResolvedText(original: string | undefined, outcome: string): string {
  const lead = (original ?? 'Item').split('\n\n')[0]; // the "Decision needed:\n<title>" block
  return `${lead}\n\n-> ${outcome}`;
}

// /grill & /needsme - surface the next item that needs you, on demand (also runs on a cron).
// The seat's "Waiting on Zaal" items, one at a time, before the board cards
// (terminal-grill.ts, ZOE_GRILL_TERMINALS). Returns true when it sent a card.
async function sendNextTerminalItem(): Promise<boolean> {
  // The sender lives in terminal-grill.ts so the ZOE_WAITING_PUSH cron sends
  // the same card (doc 2679 PR 1). 'off', 'paused', 'empty' and 'failed' all
  // mean "nothing sent" here; the cron logs which.
  const r = await sendNextTerminalCard({
    send: (text, buttons) => bot.api.sendMessage(zaalId, text, { reply_markup: { inline_keyboard: toGrammyRows(buttons) } }),
  });
  if (r === 'sent') featureRan('terminal-grill', 'card');
  return r === 'sent';
}

// After a terminal answer: the next terminal item, else the board grill as before.
async function advanceAfterTerminalAnswer(): Promise<void> {
  if (await sendNextTerminalItem()) return;
  await surfaceGrill({ ...grillDeps(zaalId), bypassCap: true }).catch((e) =>
    console.error('[zoe/grill] advance failed:', (e as Error)?.message),
  );
}

// X desk (x-desk.ts, doc 2651): read an X post, draft three replies, send one
// card. The model call is the same cap-aware CLI route the post drafters use.
const xDeskDraft = async (system: string, prompt: string): Promise<string> =>
  (
    await callClaudeCliCapAware({
      model: 'sonnet',
      prompt,
      cwd: repoDir,
      appendSystemPrompt: system,
      permissionMode: 'default',
      bare: false,
      timeoutMs: 120_000,
    })
  ).text;

// /idea cards (idea-cards.ts, iman-desk #162 and #168 item 4). OFF unless
// ZOE_IDEA_CARDS=1 and ZOE_IDEA_CHAT_ID; the desk issue only with
// ZOE_IDEA_GITHUB_TOKEN. Registered above the generic text handler.
const ideaCfg = readIdeaConfig();
if (ideaCfg) {
  registerIdeaCommand(bot, ideaCfg, {
    getGroupConfig,
    draft: (prompt) => xDeskDraft('You write short, plain idea cards for The ZAO team.', prompt),
    board: mirrorCapturesToTracker,
    openIssue: ghOpenIssue,
    featureRan,
    botUsername: () => usernameHolder.value,
    botId: () => botIdHolder.value,
  });
  console.log(`[zoe/index] idea cards ON for chat ${ideaCfg.chatId}${ideaCfg.token ? ' (desk issues on)' : ''}`);
}

// Group memory (group-memory.ts, iman-desk #168 item 2). OFF unless
// ZOE_GROUP_MEMORY=1 and ZOE_GROUP_MEMORY_CHATS. Read-back in the group text
// handler; the day roll is a scheduler.ts cron that gets its model call below.
const groupMemoryCfg = readGroupMemoryConfig();
if (groupMemoryCfg) console.log(`[zoe/index] group memory ON for ${groupMemoryCfg.chats.size} chat(s)`);

const groupSuggestCfg = readGroupSuggestConfig();
if (groupSuggestCfg) console.log(`[zoe/index] group suggestions ON for ${groupSuggestCfg.chats.size} chat(s)`);
let groupSuggestLastSentMs: number | null = null;
let groupSuggestDelivery: Promise<void> = Promise.resolve();

function serializeGroupSuggestDelivery(task: () => Promise<void>): Promise<void> {
  const next = groupSuggestDelivery.then(task, task);
  // Deliberate: keeps the queue tail from rejecting so the next task still runs; the caller gets `next` and sees the error.
  groupSuggestDelivery = next.catch(() => {});
  return next;
}

bot.command('gs', async (ctx) => {
  if (ctx.chat.type !== 'private' || !isFromZaal(ctx)) return;
  try {
    await serializeGroupSuggestDelivery(async () => {
      const pending = await readPending(ZOE_PATHS.home);
      if (pending.length === 0) {
        await ctx.reply('No suggestions waiting.');
        return;
      }
      for (const s of pending) {
        await bot.api.sendMessage(zaalId, renderGroupSuggestion(s), {
          reply_markup: { inline_keyboard: [[
            { text: 'Keep', callback_data: 'gs:k:' + s.id },
            { text: 'Drop', callback_data: 'gs:d:' + s.id },
          ]] },
        });
        await markPendingNotified(ZOE_PATHS.home, s.id);
      }
      groupSuggestLastSentMs = Date.now();
    });
  } catch (err) {
    console.error('[zoe/group-suggest] /gs send failed:', (err as Error)?.message);
    await ctx.reply('/gs did not finish. Pending suggestions remain saved; some cards may already have been sent. Check the service log before retrying.');
  }
});

// /issue and /doc, read-only GitHub for allowlisted groups (group-github.ts,
// iman-desk #168 item 1). OFF unless ZOE_GROUP_GITHUB=1, its own token
// ZOE_GROUP_GITHUB_TOKEN (no fallback) and ZOE_GROUP_GITHUB_CHATS. Registered
// above the generic text handler.
const groupGithubCfg = readGroupGithubConfig();
if (groupGithubCfg) {
  registerGroupGithubCommands(bot, groupGithubCfg, {
    getGroupConfig,
    fetch: (url, init) => fetch(url, init),
    featureRan,
    botUsername: () => usernameHolder.value,
    botId: () => botIdHolder.value,
  });
  console.log(`[zoe/index] group GitHub reads ON for ${groupGithubCfg.chats.length} chat(s)`);
}

// /teamview, a member's own open board rows for allowlisted groups
// (team-view.ts, iman-desk #168 item 3). OFF unless ZOE_TEAM_VIEW=1 and
// ZOE_TEAM_VIEW_CHATS. Reads the cowork board only, never Zaal's tasks.json or
// daily file. Registered above the generic text handler.
const teamViewCfg = readTeamViewConfig();
if (teamViewCfg) {
  registerTeamView(bot, teamViewCfg, {
    getGroupConfig,
    trackerConfigured: teamTrackerConfigured,
    getTasks: getOpenTeamTasks,
    getMembers: getTeamMemberMap,
    featureRan,
    botUsername: () => usernameHolder.value,
    botId: () => botIdHolder.value,
  });
  console.log(`[zoe/index] team view ON for ${teamViewCfg.chats.length} chat(s)`);
}

async function sendXDeskCard(chatId: number, link: XLink): Promise<void> {
  const result = await runDesk(link, { draft: xDeskDraft });
  if (!result.ok) {
    await bot.api.sendMessage(chatId, result.message, { link_preview_options: { is_disabled: true } });
    return;
  }
  const card = renderCard(result.card);
  await bot.api.sendMessage(chatId, card.text, {
    reply_markup: { inline_keyboard: card.keyboard as never },
    link_preview_options: { is_disabled: true },
  });
  featureRan('x-desk', `post ${result.card.postId}, ${result.card.drafts.length} drafts`);
}

bot.callbackQuery(XD_CALLBACK, async (ctx) => {
  if (!isFromZaal(ctx)) {
    await ctx.answerCallbackQuery();
    return;
  }
  const [, action, n, postId] = ctx.match;
  const card: DeskCard | null = await loadCard(postId);
  if (!card) {
    await ctx.answerCallbackQuery({ text: 'That card expired - send the link again.' });
    return;
  }
  if (action === 'used') {
    const draft = card.drafts[Number(n) - 1];
    if (!draft) {
      await ctx.answerCallbackQuery({ text: 'No such draft.' });
      return;
    }
    try {
      await recordUsed(postId, draft);
      await ctx.answerCallbackQuery({ text: `Logged draft ${n}. Next drafts lean on it.` });
    } catch (e) {
      console.error('[zoe/x-desk] could not record a used draft:', (e as Error)?.message);
      await ctx.answerCallbackQuery({ text: 'Could not log that one.' });
    }
    return;
  }
  if (action === 'skip') {
    await ctx.answerCallbackQuery({ text: 'Skipped.' });
    return;
  }
  // redo
  await ctx.answerCallbackQuery({ text: 'Drafting three new ones...' });
  const chatId = ctx.chat?.id;
  if (chatId === undefined) return;
  await sendXDeskCard(chatId, { url: card.url, handle: card.author, id: card.postId, note: card.note }).catch((e) =>
    console.error('[zoe/x-desk] redo failed:', (e as Error)?.message),
  );
});

// Fractured Atlas walkthrough (fa-walkthrough.ts): /fa sends step 1, and the
// buttons ("fa:3:done" / "fa:3:back") swap the message for the next step. No
// other handler reads "fa:", and /fa is a command, so the generic text router
// below never sees it.
bot.command('fa', async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  if (!faWalkthroughEnabled()) {
    await ctx.reply('The Fractured Atlas walkthrough is off.').catch(logSwallowed('reply'));
    return;
  }
  featureRan('fa-walkthrough', 'start');
  await ctx.reply(faStepText(0), { reply_markup: faKeyboard(0) }).catch((e) =>
    console.error('[zoe/fa-walkthrough] send failed:', (e as Error)?.message),
  );
});

bot.callbackQuery(FA_CALLBACK, async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  if (!faWalkthroughEnabled()) {
    await ctx.answerCallbackQuery({ text: 'The Fractured Atlas walkthrough is off.' }).catch(logSwallowed('answerCallbackQuery'));
    return;
  }
  const tap = parseFaCallback(ctx.callbackQuery.data);
  if (!tap) {
    await ctx.answerCallbackQuery({ text: 'That step no longer exists. Type /fa to start again.' }).catch(logSwallowed('answerCallbackQuery'));
    return;
  }
  const next = nextStep(tap);
  await ctx.answerCallbackQuery().catch(logSwallowed('answerCallbackQuery'));
  if (next === 'finished') {
    featureRan('fa-walkthrough', 'finished');
    await ctx.editMessageText(FA_FINISHED_TEXT).catch(logSwallowed('editMessageText'));
    return;
  }
  await ctx.editMessageText(faStepText(next), { reply_markup: faKeyboard(next) }).catch((e) =>
    console.error('[zoe/fa-walkthrough] edit failed:', (e as Error)?.message),
  );
});

// Sleep check-in taps ("sl:h:7:2026-10-13" / "sl:e:3:2026-10-13", sleep-checkin.ts).
// Registered with the other exact-prefix handlers, above the generic
// callback_query:data router, and no other handler reads "sl:".
bot.callbackQuery(SLEEP_CALLBACK, async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  if (!sleepCheckinEnabled()) {
    await ctx.answerCallbackQuery({ text: 'Sleep check-in is off.' }).catch(logSwallowed('answerCallbackQuery'));
    return;
  }
  const tap = parseSleepCallback(ctx.callbackQuery.data);
  if (!tap) {
    await ctx.answerCallbackQuery({ text: 'That button is not a valid check-in value.' }).catch(logSwallowed('answerCallbackQuery'));
    return;
  }
  try {
    const day = await recordSleepTap(tap);
    featureRan('sleep-checkin', 'tap');
    await ctx.answerCallbackQuery({ text: `${tap.field === 'hours' ? 'Hours' : 'Energy'}: ${tap.value}` }).catch(logSwallowed('answerCallbackQuery'));
    await ctx
      .editMessageText(sleepCardText(tap.date, day), { reply_markup: sleepKeyboard(tap.date, day) })
      .catch(logSwallowed('editMessageText'));
  } catch (e) {
    console.error('[zoe/sleep-checkin] tap failed:', (e as Error)?.message);
    await ctx.answerCallbackQuery({ text: 'Could not save that - nothing was logged. Tap again.' }).catch(logSwallowed('answerCallbackQuery'));
  }
});

bot.callbackQuery(/^tw:([0-9a-z]+):([A-Za-z0-9_-]+):([A-D]|done|skip|type)$/, async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  if (!terminalGrillEnabled()) {
    await ctx.answerCallbackQuery({ text: 'Terminal grill is off.' }).catch(logSwallowed('answerCallbackQuery'));
    return;
  }
  const [, sk, id, choice] = ctx.match;
  try {
    const page = parseTerminalsPage((await readTerminalsPage(terminalsVaultDir())).text);
    if (choice === 'type') {
      const ask = await ctx.reply(`Type your answer to ${id} as a reply to this message. It goes to the seat word for word.`, {
        reply_markup: { force_reply: true, selective: true },
      });
      await setPendingType(telegramMessageId(ask.message_id), id, page.stamp);
      await ctx.answerCallbackQuery().catch(logSwallowed('answerCallbackQuery'));
      return;
    }
    const r = await recordTerminalAnswer({ page, id, choice, tapStampKey: sk });
    const note =
      r === 'recorded' ? `${id}: ${choice === 'skip' ? 'skipped' : choice === 'done' ? 'done' : choice} - sent to the seat`
      : r === 'already-answered' ? `${id} is already answered for this page.`
      : r === 'stale' ? 'That card is from an older seat page. /grill shows the current one.'
      : `${id} is not on the seat page any more.`;
    await ctx.answerCallbackQuery({ text: note }).catch(logSwallowed('answerCallbackQuery'));
    if (r !== 'recorded') return;
    featureRan('terminal-grill', 'answer');
    await ctx.editMessageText(`${ctx.callbackQuery.message?.text ?? id}\n\n-> ${note}`, { reply_markup: { inline_keyboard: [] } }).catch(logSwallowed('editMessageText'));
    await advanceAfterTerminalAnswer();
  } catch (e) {
    console.error('[zoe/terminal-grill] tap failed:', (e as Error)?.message);
    await ctx.answerCallbackQuery({ text: 'Could not record that - nothing was sent to the seat.' }).catch(logSwallowed('answerCallbackQuery'));
  }
});

// Inbox nudge buttons (inbox-nudge.ts, doc 2679 PR 2). "Next card" sends the
// first seat item, the same card /grill sends; "PR merge commands" lists the
// PRs on his hand with one button each; a PR tap answers with the one-line gh
// command as text. Nothing here merges or answers anything for him.
bot.callbackQuery(/^inb:(next|prs)$/, async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  if (!inboxNudgeEnabled()) {
    await ctx.answerCallbackQuery({ text: 'Inbox nudge is off.' }).catch(logSwallowed('answerCallbackQuery'));
    return;
  }
  await ctx.answerCallbackQuery().catch(logSwallowed('answerCallbackQuery'));
  try {
    if (ctx.match[1] === 'next') {
      if (!(await sendNextTerminalItem())) await ctx.reply('No seat card is waiting right now.');
      return;
    }
    const totals = await readTotals();
    const { text, buttons } = formatPrList(totals.prList, new Date());
    await ctx.reply(text, { reply_markup: { inline_keyboard: toGrammyRows(buttons) } });
    featureRan('inbox-nudge', 'pr list');
  } catch (e) {
    console.error('[zoe/inbox-nudge] button failed:', (e as Error)?.message);
    await ctx.reply('Could not read that right now; nothing was changed.').catch(logSwallowed('reply'));
  }
});

bot.callbackQuery(/^inb:cmd:/, async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  const pr = parsePrCallback(ctx.callbackQuery.data ?? '');
  if (!pr) {
    await ctx.answerCallbackQuery({ text: 'That button is not a PR.' }).catch(logSwallowed('answerCallbackQuery'));
    return;
  }
  await ctx.answerCallbackQuery().catch(logSwallowed('answerCallbackQuery'));
  // Plain text, no parse mode, so the line pastes as it reads (feedback: phone copyable text).
  await ctx.reply(`${pr.repo} #${pr.number}, your call, run it yourself:\n${mergeCommand({ repo: pr.repo, number: pr.number, title: '', url: '', draft: false, createdAt: null })}`).catch(logSwallowed('reply'));
  featureRan('inbox-nudge', 'merge command');
});

// ZOE final reviewer (ZOE_FINAL_REVIEW=1, default OFF): one merge-request card,
// a tap re-checks head + CI and replies the pinned zao-merge line. Never merges.
registerFinalReview(bot, { zaalId, ownerOnly, isFromZaal, scopeOf: chatScopeFor });

bot.command(['grill', 'needsme'], async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  if (await sendNextTerminalItem()) return;
  const r = await surfaceGrill({ ...grillDeps(zaalId), bypassCap: true });
  if (r.paused) {
    await ctx.reply('The grill is stopped. Tap Resume to turn it back on.', {
      reply_markup: { inline_keyboard: toGrammyRows([RESUME_ROW]) },
    });
    return;
  }
  if (!r.sent) await ctx.reply('Nothing needs you right now - the queue is clear.');
});

// /terminals - how every Orca terminal is doing, from the seat's vault page
// (terminals-digest.ts). Flag off: falls through to the next handler exactly as
// before, so the command word is not swallowed.
bot.command('terminals', async (ctx, next) => {
  if (!terminalsDigestEnabled()) return next();
  if (!(await ownerOnly(ctx))) return;
  const r = await sendTerminalsDigest({ send: (text) => ctx.reply(text), scheduled: false });
  if (r === 'sent') featureRan('terminals-digest', 'command');
});

// /status - the last ten things ZOE did: features that ran, sends, things she could
// not do (recent-activity.ts). Read-only, owner-only. ZOE_STATUS_COMMAND=0 turns it
// off and the command falls through, so the word is not swallowed.
bot.command('status', statusCommandHandler({ zaalId, ownerOnlyState }));
bot.callbackQuery('zst:refresh', statusRefreshHandler({ zaalId, ownerOnlyState }));

// /flags - which decision flags the RUNNING process has on (flags-command.ts).
// Read-only, owner-only, names and switch words only, never a value. Off unless
// ZOE_FLAGS_COMMAND=1; off, the command falls through.
bot.command('flags', flagsCommandHandler({ zaalId, ownerOnlyState }));

// /working - list tasks currently in_progress with how long they've been in that state
bot.command('working', async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  try {
    const base = process.env.COWORK_TRACKER_URL;
    const apiKey = process.env.COWORK_TRACKER_KEY;
    if (!base || !apiKey) {
      await ctx.reply('Tracker not configured.');
      return;
    }
    const root = base.replace(/\/$/, '');
    const headers = { apikey: apiKey, Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' };

    const res = await fetch(
      `${root}/rest/v1/tasks?status=eq.in_progress&select=id,title,updated_at&order=updated_at.asc&limit=50`,
      { headers, cache: 'no-store' },
    );
    if (!res.ok) {
      await ctx.reply(`Board query failed (${res.status}).`);
      return;
    }

    const tasks = (await res.json()) as Array<{ id: string; title: string; updated_at?: string }>;
    if (tasks.length === 0) {
      await ctx.reply('Nothing in progress.');
      return;
    }

    const now = Date.now();
    const lines = tasks.map((t) => {
      const age = t.updated_at ? Math.floor((now - Date.parse(t.updated_at)) / 60_000) : 0;
      const ageStr = age < 60 ? `${age}m` : age < 1440 ? `${Math.floor(age / 60)}h` : `${Math.floor(age / 1440)}d`;
      return `${t.title.slice(0, 50)} (${ageStr})`;
    });

    await ctx.reply(`In progress (${tasks.length}):\n${lines.join('\n')}`);
  } catch (e) {
    console.error('[zoe/working] error:', (e as Error)?.message);
    await ctx.reply('Something went wrong listing in-progress tasks.');
  }
});

// /chatid - report this chat's id + (in a forum topic) its topic thread id, so
// Zaal can wire a group + topics without a third-party id bot. Works in DMs,
// groups, and topics; commands reach the bot even in privacy mode.
bot.command('chatid', async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  const chatId = ctx.chat.id;
  const title = 'title' in ctx.chat ? ctx.chat.title : '(dm)';
  const threadId = ctx.message?.message_thread_id;
  const line = threadId
    ? `chat: ${chatId} ("${title}")\ntopic thread id: ${threadId}`
    : `chat: ${chatId} ("${title}")`;
  console.log(`[zoe/chatid] ${line.replace(/\n/g, ' | ')}`);
  await ctx.reply(line, threadId ? { message_thread_id: threadId } : {});
});

// /inittopics - ZOE creates the standard ZAAL BOTZ topics itself (it is a group
// admin) and stores each name -> thread id in topics.json. Run it inside the
// group. Skips topics already known (e.g. Research), so it is safe to re-run.
bot.command('inittopics', async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  const chatId = ctx.chat.id;
  const groupId = groupIds().zaalBotzGroup;
  if (!groupId || chatId !== groupId) {
    await ctx.reply('Run /inittopics inside the ZAAL BOTZ group.');
    return;
  }
  const topics = await readTopics();
  // Seed Research from env so ZOE does not create a duplicate of the manual one.
  const researchThread = groupIds().researchThread;
  if (researchThread && !topics.Research) topics.Research = researchThread;

  const results: string[] = [];
  for (const name of STANDARD_TOPICS) {
    // The native General topic cannot be created via createForumTopic; record
    // the sentinel so senders know to omit message_thread_id (doc 2314).
    if (name === GENERAL_TOPIC) {
      topics[name] = GENERAL_THREAD_SENTINEL;
      results.push(`${name}: group root (native, not created)`);
      continue;
    }
    if (topics[name]) {
      results.push(`${name}: ${topics[name]} (exists)`);
      continue;
    }
    try {
      const t = await ctx.api.createForumTopic(chatId, name);
      topics[name] = t.message_thread_id;
      results.push(`${name}: ${t.message_thread_id} (created)`);
    } catch (e) {
      results.push(
        `${name}: FAILED - ${e instanceof Error ? e.message : 'error'} (does ZOE have the Manage Topics admin right?)`,
      );
    }
  }
  await writeTopics(topics);
  console.log(`[zoe/inittopics] ${JSON.stringify(topics)}`);
  await ctx.reply('Topics:\n' + results.join('\n'));
});

// /draftdemo - send a sample draft with the [Post] [Skip] [Edit] buttons so
// Zaal can tap-test the approve flow. Real drafts (ZOL casts etc.) reuse the
// same putDraft + draftKeyboard + callback handler below.
bot.command('draftdemo', async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  const id = 'demo-' + Date.now().toString(36);
  const body = 'Demo draft. Tap Post to confirm, Skip to drop, Edit to revise.';
  putDraft('demo', body, id);
  await ctx.reply(`DRAFT (demo):\n${body}`, {
    reply_markup: draftKeyboard(id),
    ...(ctx.message?.message_thread_id ? { message_thread_id: ctx.message.message_thread_id } : {}),
  });
});

// /zoldraft <text> - stage a ZOL/Farcaster cast in the ZOL topic with the
// approve-buttons. This is the ZOE-side receiver: Zaal can use it directly, and
// the ZOL agent on the Pi can relay drafts to it later. NOTE: [Post] currently
// marks the draft posted - wiring it to actually cast (ZOL identity on the Pi,
// or ZOE's caster) is a follow-up that needs Zaal's call on the posting identity.
bot.command('zoldraft', async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  const text = (ctx.match ?? '').toString().trim();
  if (!text) {
    await ctx.reply('Usage: /zoldraft <cast text>');
    return;
  }
  const gid = groupIds().zaalBotzGroup;
  const zolThread = groupIds().zolThread;
  if (!gid || !zolThread) {
    await ctx.reply('ZOL topic not configured (need ZAAL_BOTZ_GROUP_ID + ZOL_THREAD).');
    return;
  }
  const id = 'zol-' + Date.now().toString(36);
  putDraft('zol-cast', text, id);
  await sendChunkedToTelegram(
    (cid, t, o) => bot.api.sendMessage(cid, t, o as never),
    gid,
    `ZOL draft:\n${text}`,
    { baseOpts: { message_thread_id: zolThread }, replyMarkup: draftKeyboard(id), markupOn: 'last' },
  );
  await ctx.reply('Staged in the ZOL topic with Post/Skip/Edit.');
});

// Approve-button taps. Callback data is "<action>:<id>" (see drafts.ts). Post
// marks the draft posted (real per-kind routing is a follow-up), Skip drops it,
// Edit prompts for a revision. Always answerCallbackQuery so the button spinner
// clears.
// When Zaal taps a question's "Type my own" button, we remember the qid for that
// chat and topic; his NEXT free-text message there is then logged as the answer
// ("[answer:<qid>]"), so a typed answer reaches the orchestrator the same way a
// tapped one does (Fable audit fix - without this, typed answers were untagged).
// The wait expires (type-answers.ts).
const pendingTypeAnswers = new TypeAnswers();

// Capture quality gate (card b8cba711): a DM capture with no why/who context is
// held here instead of boarding silently; ZOE asks ONE button question. Keyed by
// a short id riding in "capq:<w|b>:<key>" callbacks. pendingWhyReplies mirrors
// pendingTypeAnswers: after an "Add a why" tap, Zaal's next DM text IS the why.
const pendingBareCaptures = new Map<string, { title: string; description?: string; priority?: string }>();
const pendingWhyReplies = new Map<number, string>();

bot.on('callback_query:data', async (ctx, next) => {
  if (!isFromZaal(ctx)) {
    await ctx.answerCallbackQuery();
    return;
  }
  const data = ctx.callbackQuery.data ?? '';
  // ZOE_ATTENTION: every tap from Zaal is the signal for what he acts on
  // (attention.ts). Recorded before routing so no handler can skip it.
  if (attentionEnabled()) void recordTap(tapFamily(data));
  if (data.startsWith('cp:')) {
    const action = data.slice(3);
    if (action === 'refresh') {
      await ctx.answerCallbackQuery({ text: 'Refreshing cockpit...' });
      try {
        const run = await runCockpit('brief');
        const focus = await isFocusMode();
        const keyboard = buildCockpitKeyboard(focus);
        await ctx.editMessageText(run.message, { reply_markup: keyboard });
      } catch (err) {
        await ctx.reply(`Cockpit refresh failed: ${(err as Error)?.message}`);
      }
      return;
    }
    if (action === 'needsme') {
      await ctx.answerCallbackQuery();
      const r = await surfaceGrill({ ...grillDeps(zaalId), bypassCap: true });
      if (!r.sent) await ctx.reply('Nothing needs you right now - the queue is clear.');
      return;
    }
    if (action === 'agenda') {
      await ctx.answerCallbackQuery();
      await sendAgenda(ctx);
      return;
    }
    if (action === 'board') {
      await ctx.answerCallbackQuery();
      const boardUrl = process.env.COWORK_BOARD_URL || 'https://cowork.zaoos.com';
      await ctx.reply(`Active board: ${boardUrl}`);
      return;
    }
    if (action === 'pulse') {
      await ctx.answerCallbackQuery();
      await ctx.reply(formatSpendStatus(false));
      return;
    }
    if (action === 'focus') {
      const active = await isFocusMode();
      if (active) {
        const released = await endFocus();
        await ctx.answerCallbackQuery({ text: 'Focus mode OFF' });
        await ctx.reply(`Focus OFF. ${released.length} queued ping${released.length === 1 ? '' : 's'} released.`);
      } else {
        await startFocus();
        await ctx.answerCallbackQuery({ text: 'Focus mode ON' });
        await ctx.reply('Focus ON. Non-urgent pings queue until you tap Focus again.');
      }
      const newFocus = await isFocusMode();
      await ctx.editMessageReplyMarkup({ reply_markup: buildCockpitKeyboard(newFocus) }).catch(logSwallowed('editMessageReplyMarkup'));
      return;
    }
  }
  const groupSuggestTap = /^gs:([kd]):([0-9a-f]{8})$/.exec(data);
  if (groupSuggestTap) {
    const [, action, id] = groupSuggestTap;
    try {
      const item = action === 'k'
        ? await keepGroupSuggestion(ZOE_PATHS.home, id)
        : await takeGroupSuggestion(ZOE_PATHS.home, id);
      if (!item) {
        await ctx.answerCallbackQuery({ text: 'Already handled.' });
        return;
      }
      await ctx.answerCallbackQuery();
      await ctx.editMessageText(action === 'k' ? 'Kept.' : 'Dropped.');
    } catch (err) {
      console.error('[zoe/group-suggest] callback failed:', (err as Error)?.message);
      await ctx.answerCallbackQuery().catch(logSwallowed('answerCallbackQuery'));
    }
    return;
  }
  // Orchestrator question buttons ("q:<qid>:<b64>") - the one-question-at-a-time
  // loop. A tap (or the Type button) logs the answer to recent/ so the open
  // Claude Code session reads it via the bridge and posts the next question.
  const q = parseQuestionCallback(ctx.callbackQuery.data);
  if (q) {
    const gid = groupIds().zaalBotzGroup;
    // The chat the tap came from, not always the group: an answer is quoted only there.
    const tapped = tapScope(ctx.callbackQuery.message?.chat);
    // Unpin the question once Zaal engages with it (zao-ask pins each question so
    // open ones stay easy to find; answering clears it from the pin list).
    const pinnedMid = ctx.callbackQuery.message?.message_id;
    if (pinnedMid) {
      // Feature 1: Record message context for this question
      // So when Zaal replies to this message, we can route it with the correct qid context.
      await recordMessageContext(pinnedMid, { chatId: ctx.callbackQuery.message?.chat.id ?? gid, qid: q.qid }).catch((err) => {
        console.error('[zoe/index] failed to record question message context:', err);
      });
    }
    if (q.isType) {
      if (pinnedMid) {
        await ctx.api.unpinChatMessage(ctx.callbackQuery.message?.chat.id ?? gid, pinnedMid).catch(logSwallowed('unpinChatMessage'));
      }
      const cbChat = ctx.callbackQuery.message?.chat?.id;
      if (cbChat) pendingTypeAnswers.open(cbChat, topicOf(ctx.callbackQuery.message), q.qid);
      await ctx.answerCallbackQuery({ text: 'Reply with your answer.' });
      // Clear the buttons (like Post/Skip) so the question can't be re-tapped,
      // and show it's awaiting a typed reply.
      await ctx
        .editMessageText(`Answering (${q.qid}) - reply with your text.`, {
          reply_markup: { inline_keyboard: [] },
        })
        .catch(logSwallowed('editMessageText'));
      const replyMsg = await ctx
        .reply(`Reply to this thread with your answer for "${q.qid}".`, {
          ...(ctx.callbackQuery.message?.message_thread_id
            ? { message_thread_id: ctx.callbackQuery.message.message_thread_id }
            : {}),
        })
        .catch(() => undefined);
      // Also record the reply message ID so if Zaal replies to this message, we know the context
      if (replyMsg?.message_id) {
        await recordMessageContext(replyMsg.message_id, { chatId: replyMsg.chat.id, qid: q.qid }).catch((err) => {
          console.error('[zoe/index] failed to record reply message context:', err);
        });
      }
    } else {
      // answers.jsonl first (durable, findable by qid), then the recent/ bridge line.
      // 2026-10-08: 33 answers in ten minutes left eight readable in the ring buffer.
      // Saved before anything says "got it"; on a failure the buttons and the pin stay.
      const saved = await saveZoebotAnswer(() =>
        recordAnswer(q.qid, q.value, 'zaalbotz-btn', tapped, { messageId: pinnedMid }),
      );
      if (!saved) {
        await ctx.answerCallbackQuery({ text: 'I could not save that. Please tap again.', show_alert: true });
        return;
      }
      await ctx.answerCallbackQuery({ text: 'Got it.' });
      await ctx
        .editMessageText(`Answered (${q.qid}): ${q.value}`, { reply_markup: { inline_keyboard: [] } })
        .catch(logSwallowed('editMessageText'));
      if (pinnedMid) {
        await ctx.api.unpinChatMessage(ctx.callbackQuery.message?.chat.id ?? gid, pinnedMid).catch(logSwallowed('unpinChatMessage'));
      }
    }
    return;
  }

  // Reaction buttons ("r:<qid>:<b64>", doc 2314 phase 1b) - Approve/Done pair.
  // Same qid bridge as q: answers: log to recent/ so the session reads it; the
  // reaction value rides in the same [answer:<qid>] shape so downstream answer
  // detection needs no second path.
  const r = parseReactionCallback(ctx.callbackQuery.data);
  if (r) {
    const gid = groupIds().zaalBotzGroup;
    const tapped = tapScope(ctx.callbackQuery.message?.chat);
    const mid = ctx.callbackQuery.message?.message_id;
    const saved = await saveZoebotAnswer(() =>
      recordAnswer(r.qid, r.reaction, 'zaalbotz-btn', tapped, { messageId: mid }),
    );
    if (!saved) {
      await ctx.answerCallbackQuery({ text: 'I could not save that. Please tap again.', show_alert: true });
      return;
    }
    await ctx.answerCallbackQuery({ text: 'Got it.' });
    await ctx
      .editMessageText(`Answered (${r.qid}): ${r.reaction}`, {
        reply_markup: { inline_keyboard: [] },
      })
      .catch(logSwallowed('editMessageText'));
    if (mid) {
      await ctx.api.unpinChatMessage(ctx.callbackQuery.message?.chat.id ?? gid, mid).catch(logSwallowed('unpinChatMessage'));
    }
    return;
  }

  // Capture quality gate buttons ("capq:<w|b>:<key>", card b8cba711).
  // w = Add a why: his next DM text becomes the capture's why, then it boards.
  // b = Board it bare anyway: boards as-is - the gate prompts, never blocks.
  const capq = /^capq:([wb]):(.+)$/.exec(ctx.callbackQuery.data);
  if (capq) {
    const [, action, key] = capq;
    const held = pendingBareCaptures.get(key);
    if (!held) {
      await ctx.answerCallbackQuery({ text: 'That capture already resolved.' });
      return;
    }
    if (action === 'b') {
      pendingBareCaptures.delete(key);
      await ctx.answerCallbackQuery({ text: 'Boarding bare.' });
      const n = await mirrorCapturesToTracker([held]).catch(() => 0);
      await ctx
        .editMessageText(
          n
            ? `Boarded bare: "${held.title.slice(0, 80)}"`
            : `Board write failed for "${held.title.slice(0, 60)}" - it stays in ZOE's local tasks`,
          { reply_markup: { inline_keyboard: [] } },
        )
        .catch(logSwallowed('editMessageText'));
    } else {
      const cbChat = ctx.callbackQuery.message?.chat?.id;
      if (cbChat) pendingWhyReplies.set(cbChat, key);
      await ctx.answerCallbackQuery({ text: 'Reply with the why.' });
      await ctx
        .editMessageText(`Adding a why to "${held.title.slice(0, 80)}" - reply with one line.`, {
          reply_markup: { inline_keyboard: [] },
        })
        .catch(logSwallowed('editMessageText'));
    }
    return;
  }

  // Morning brief veto — "veto:<taskId>" callback. Minimal, reversible veto:
  // set metadata.morning_veto = now.
  const vetoTaskId = parseVetoCallback(ctx.callbackQuery.data);
  if (vetoTaskId) {
    const patchImpl = async (taskId: string, metadata: Record<string, unknown>) => {
      const base = process.env.COWORK_TRACKER_URL;
      const key = process.env.COWORK_TRACKER_KEY;
      if (!base || !key) throw new Error('Tracker not configured');

      const url = `${base.replace(/\/$/, '')}/rest/v1/tasks?legacy_id=eq.${taskId}`;
      const res = await fetch(url, {
        method: 'PATCH',
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ metadata }),
      });
      if (!res.ok) throw new Error(`Tracker PATCH failed (${res.status})`);
    };

    const ok = await applyVeto(vetoTaskId, patchImpl, new Date().toISOString());
    if (ok) {
      await ctx.answerCallbackQuery({ text: 'Vetoed — I\'ll deprioritize it.' });
      await ctx
        .editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } })
        .catch(logSwallowed('editMessageReplyMarkup'));
    } else {
      await ctx.answerCallbackQuery({ text: 'Veto failed — check logs.' });
    }
    return;
  }

  // Fleet BUILD candidate — "bc:approve:<id>" / "bc:skip:<id>". Records the
  // decision as a metadata flag (build_approved/build_skipped) so build-queue
  // picks it up; merges into existing metadata so `why`/`tier` survive.
  const bc = parseBuildCandidateCallback(ctx.callbackQuery.data);
  if (bc) {
    const base = process.env.COWORK_TRACKER_URL;
    const key = process.env.COWORK_TRACKER_KEY;
    if (!base || !key) {
      await ctx.answerCallbackQuery({ text: 'Tracker not configured.' });
      return;
    }
    const root = base.replace(/\/$/, '');
    const readMetadata = async (id: string): Promise<Record<string, unknown> | null> => {
      const res = await fetch(
        `${root}/rest/v1/tasks?legacy_id=eq.${id}&select=metadata`,
        { headers: { apikey: key, Authorization: `Bearer ${key}` } },
      );
      if (!res.ok) throw new Error(`Tracker GET failed (${res.status})`);
      const rows = (await res.json()) as Array<{ metadata: Record<string, unknown> | null }>;
      if (!rows.length) return null;
      return rows[0].metadata ?? {};
    };
    const patchMetadata = async (id: string, metadata: Record<string, unknown>): Promise<void> => {
      const res = await fetch(`${root}/rest/v1/tasks?legacy_id=eq.${id}`, {
        method: 'PATCH',
        headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ metadata }),
      });
      if (!res.ok) throw new Error(`Tracker PATCH failed (${res.status})`);
    };

    const result = await applyBuildCandidate(
      bc.action,
      bc.id,
      readMetadata,
      patchMetadata,
      new Date().toISOString(),
    );
    if (result.ok) {
      const verb = bc.action === 'approve' ? 'Approved' : 'Skipped';
      const note = result.already ? `Already ${verb.toLowerCase()}.` : `${verb}.`;
      const toast =
        bc.action === 'approve' && !result.already
          ? 'Approved - a build session will pick it up.'
          : note;
      await ctx.answerCallbackQuery({ text: toast });
      await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } }).catch(logSwallowed('editMessageReplyMarkup'));
    } else {
      await ctx.answerCallbackQuery({ text: `Failed - ${result.error ?? 'check logs'}.` });
    }
    return;
  }

  const parsed = parseDraftCallback(ctx.callbackQuery.data);
  if (!parsed) {
    // Not a question/veto/draft callback - pass it THROUGH to the specific
    // handlers registered below (post-*, nudge:*) instead of acking + returning.
    // The old silent return here swallowed those callbacks entirely (this
    // handler runs first), so post/nudge buttons never fired. A final fallback
    // handler acks anything that truly matches nothing.
    return next();
  }
  const draft = getDraft(parsed.id);
  if (!draft) {
    await ctx.answerCallbackQuery({ text: 'That draft expired.' });
    await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } }).catch(logSwallowed('editMessageReplyMarkup'));
    return;
  }
  if (parsed.action === 'skip') {
    removeDraft(parsed.id);
    await ctx.answerCallbackQuery({ text: 'Skipped.' });
    await ctx.editMessageText(`[SKIPPED] ${draft.text}`, { reply_markup: { inline_keyboard: [] } }).catch(logSwallowed('editMessageText'));
  } else if (parsed.action === 'post') {
    removeDraft(parsed.id);
    // Cast + newsletter drafts can't actually send from the VPS yet (ZOL signer
    // is Pi-only; the newsletter builder is a separate Supabase project). Rather
    // than fake "Posted", append to the durable outbox and say so honestly - a
    // future Pi/builder drainer sends from there. Other kinds keep the old path.
    const channel = await appendApproved(draft.kind, draft.text).catch((e) => {
      console.error('[zoe/index] outbox append failed:', (e as Error)?.message);
      return null;
    });
    if (channel === 'cast') {
      // Enqueue the cast for @zolbot to pick up from the cowork tracker.
      // Best-effort - if this fails, the cast is still in the outbox.jsonl.
      await enqueueZolCast(draft.text).catch((e) => {
        console.error('[zoe/index] zol queue enqueue failed:', (e as Error)?.message);
      });
      await ctx.answerCallbackQuery({ text: 'Approved - queued for @zolbot.' });
      await ctx
        .editMessageText(`[APPROVED to cast - queued for @zolbot] ${draft.text}`, {
          reply_markup: { inline_keyboard: [] },
        })
        .catch(logSwallowed('editMessageText'));
    } else if (channel === 'newsletter') {
      await ctx.answerCallbackQuery({ text: 'Approved for the newsletter.' });
      await ctx
        .editMessageText(`[APPROVED for newsletter - queued] ${draft.text}`, {
          reply_markup: { inline_keyboard: [] },
        })
        .catch(logSwallowed('editMessageText'));
    } else {
      await ctx.answerCallbackQuery({ text: 'Posted.' });
      await ctx
        .editMessageText(`[POSTED] ${draft.text}`, { reply_markup: { inline_keyboard: [] } })
        .catch(logSwallowed('editMessageText'));
    }
  } else {
    await ctx.answerCallbackQuery({ text: 'Reply with the revised text.' });
    await ctx.reply(`Send the revised text for: "${draft.text.slice(0, 80)}"`).catch(logSwallowed('reply'));
  }
});


// FEATURE 2: REACTIONS AS ACTIONS (message reactions)
// Emoji reactions on ZOE status messages: thumbs-up/+1 = approve/ack,
// checkmark = mark done, fire = mark urgent.
bot.on('message_reaction', async (ctx) => {
  if (!isFromZaal(ctx)) {
    return;
  }

  const result = await handleMessageReaction(ctx, {
    isFromZaal: true,
    zaalId: Number(process.env.ZAAL_TELEGRAM_ID ?? 0),
    reactions: {
      unpin: async (chatId, messageId) => {
        await ctx.api.unpinChatMessage(chatId, messageId).catch(logSwallowed('unpinChatMessage'));
      },
      markDone: async (taskId, _status) => {
        if (taskId) {
          // _status is the literal 'done'; the tracker's TaskStatus is 'DONE'.
          await updateItem(taskId, { status: 'DONE' }).catch((e) => {
            console.error('[zoe/tg-interactions] mark-done failed:', e);
          });
        }
      },
      getTaskForMessage: async (messageId) => {
        // Feature 3: Look up task ID from persistent message context store
        try {
          const context = await getMessageContext(messageId, ctx.chat?.id ?? 0);
          return context?.taskId ?? null;
        } catch (err) {
          console.error('[zoe/index] getTaskForMessage failed:', err);
          return null;
        }
        // TODO: if you track message ID -> task ID mappings, look it up here
        // For now, return null (reactions won't mark tasks done without this mapping)
        return null;
      },
      ping: async (queueName, reason) => {
        console.log(`[zoe/tg-interactions] reaction ping: ${queueName} - ${reason}`);
      },
    },
  });

  if (result.error) {
    console.error('[zoe/tg-interactions] reaction handler error:', result.error);
  }
});
bot.command('tasks', async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  const blocks = await buildMemoryBlocks('private');
  await replyChunked(ctx, `Open tasks:\n\n${blocks.tasks}`);
});

// Fleet loop status (Zaal P1, 2026-07-17). /loops = all loops; /loop <name> = one.
// Reads the keepalive supervisor's /tmp/fleet-status.json. Read-only, Zaal-only.
bot.command('loops', async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  const data = await readFleetStatus();
  await replyChunked(ctx, formatLoopsStatus(data, Date.now()));
});

// Critic-panel shadow eval (doc 2215): panel-vs-single-critic agreement on
// today's Hermes reviews. Read-only, Zaal-only. /shadow [YYYY-MM-DD].
bot.command('shadow', async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  const day = (ctx.match ?? '').toString().trim() || undefined;
  const s = day ? shadowSummary(day) : shadowSummary();
  if (s.total === 0) {
    await ctx.reply(
      `No critic-panel shadow data${day ? ` for ${day}` : ' today'} yet. Enable with ZOE_CRITIC_PANEL_SHADOW=1 + a few Hermes fix-PRs on complex diffs.`,
    );
    return;
  }
  const lines = [
    `Critic panel shadow eval${day ? ` (${day})` : ' (today)'}:`,
    `- reviews: ${s.total} (both ran: ${s.bothRan}, panel failed: ${s.panelFailedToRun})`,
    `- AGREE with single critic: ${s.agree}/${s.bothRan}`,
    `- disagree: ${s.disagree}`,
    `  - panel stricter (would BLOCK where single passed): ${s.panelStricterFails}  <- candidate extra catches`,
    `  - single stricter (panel too lenient): ${s.singleStricterFails}`,
    '',
    'Read: high panel-stricter with real bugs = the panel earns default-ON; high single-stricter or noise = keep it off. Raw log: ~/.zao/zoe/critic-shadow/.',
  ];
  await replyChunked(ctx, lines.join('\n'));
});

bot.command('loop', async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  const name = (ctx.match ?? '').toString().trim();
  const data = await readFleetStatus();
  await replyChunked(ctx, formatLoopDetail(data, name, Date.now()));
});

// On-demand operator cockpit: the same brief the 5am cron sends, triggerable
// any time (e.g. from the car). Read-only. /cockpit
bot.command('cockpit', async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  const statusMsg = await ctx.reply('Building your cockpit...');
  try {
    const run = await runCockpit('brief');
    const focus = await isFocusMode();
    const keyboard = buildCockpitKeyboard(focus);
    if (run.message.length <= 4000) {
      await ctx.api.editMessageText(ctx.chat.id, statusMsg.message_id, run.message, {
        reply_markup: keyboard,
      });
    } else {
      await ctx.api.deleteMessage(ctx.chat.id, statusMsg.message_id).catch(logSwallowed('deleteMessage'));
      await replyChunked(ctx, run.message, { replyMarkup: keyboard });
    }
  } catch (e) {
    await ctx.api.editMessageText(
      ctx.chat.id,
      statusMsg.message_id,
      `Cockpit failed: ${e instanceof Error ? e.message : 'unknown error'}`,
    );
  }
});

bot.command('team', async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  if (!teamTrackerConfigured()) {
    await ctx.reply(
      'Team tracker not wired up yet - set COWORK_TRACKER_URL + COWORK_TRACKER_KEY in bot/.env to read the team board.',
    );
    return;
  }
  const tasks = await getOpenTeamTasks();
  await replyChunked(ctx, formatTeamTasks(tasks));
});

// /board - the shareable per-OWNER team digest ("what is each person on right
// now"), built for Zaal to forward to the team for coordination (doc 2201).
// Read-only, Zaal-only. Does NOT mirror to Bonfire (that's the scheduled run).
bot.command('board', async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  if (!teamTrackerConfigured()) {
    await ctx.reply(
      'Team tracker not wired up yet - set COWORK_TRACKER_URL + COWORK_TRACKER_KEY in bot/.env to read the team board.',
    );
    return;
  }
  // "/board iman" -> that person's view; "/board" -> the full per-owner digest.
  const person = (ctx.match ?? '').toString().trim();
  if (person) {
    const [tasks, members] = await Promise.all([getOpenTeamTasks(), getTeamMemberMap()]);
    await replyChunked(ctx, formatOwnerDigest(tasks, members, person));
    return;
  }
  const { digest } = await runTeamDigest({ mirrorToBonfire: false });
  await replyChunked(ctx, digest);
});

// /lanes - the Mac's Claude Code lanes, from the snapshot zao-board-push
// writes (Zaal 2026-09-11: "a combo of telegram message tailscale and maybe
// an orca option"). Read-only, Zaal-only, on request only; says STALE rather
// than showing an old snapshot as now. /board stays the team digest.
// /companion - active companion overview: estate pulse, countdown, active lanes, blockers
bot.command('companion', async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  const pulse = await getCompanionPulse();
  await replyChunked(ctx, renderCompanionOverview(pulse));
});

bot.command('lanes', async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  const snap = await readLaneSnapshot();
  await replyChunked(ctx, renderLanes(snap, Math.floor(Date.now() / 1000)));
});

// Write path: add a task to the team board. Usage:
//   /teamadd <title>                 -> project defaults to zaodevz
//   /teamadd <project> | <title>     -> explicit project
bot.command('teamadd', async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  if (!teamTrackerConfigured()) {
    await ctx.reply('Team tracker not wired up - set COWORK_TRACKER_URL + COWORK_TRACKER_KEY.');
    return;
  }
  const arg = (ctx.match ?? '').toString().trim();
  if (!arg) {
    await ctx.reply('Usage: /teamadd <title>   or   /teamadd <project> | <title>');
    return;
  }
  const [a, b] = arg.includes('|') ? arg.split('|', 2).map((s) => s.trim()) : ['zaodevz', arg];
  const project = b ? a : 'zaodevz';
  const title = b ? b : a;
  const res = await addTeamTask({ title, project });
  await ctx.reply(res.ok ? `Added to ${project} board: ${title}` : `Could not add it - ${res.error}`);
});

bot.command('seed', async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  const result = await seedInitialTasks();
  await ctx.reply(
    result.seeded > 0
      ? `Seeded ${result.seeded} tasks from doc 601.`
      : 'Task queue already has entries - skipped seed.',
  );
});

bot.command('quest', async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  const block = await buildQuestsBlock();
  await replyChunked(ctx, block);
});

bot.command('quests', async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  const list = await formatQuestList();
  await replyChunked(ctx, list);
});

// Post slate v1 - voice memo capture. /voicememo <text> or /vm <text>.
// Appends to ~/.zao/zoe/voice-memos/YYYY-MM-DD.md for the personal-post drafter.
bot.command(['voicememo', 'vm'], async (ctx) => {
  await handleVoiceMemo(ctx, isFromZaal(ctx));
});

// /resume <thing> (or /cv) - capture a resume/bio credential -> resume.md + Bonfire.
// Voice notes that start with "add to my resume ..." route here too (see voice handler).
bot.command(['resume', 'cv'], async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  await ctx.reply(await captureResume(ctx.message?.text ?? ''));
});

// doc 796 Decision 2 - /drafts pull. Surfaces the next silently-queued post
// draft into the existing POST/REGEN/SKIP review flow. One at a time: if a
// review is already in flight, ask Zaal to disposition it first.
bot.command('drafts', async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  const inFlight = await loadPostsPending();
  if (inFlight && inFlight.state === 'pending') {
    await ctx.reply('A draft is already up for review - tap POST/REGEN/SKIP on it first, then /drafts for the next.');
    return;
  }
  // v4: surface the SINGLE best draft from the backlog, then clear the rest.
  // No more paging through a queue of 30 - ZOE judges the day's drafts and
  // sends Zaal the one strongest candidate to POST/REGEN/SKIP.
  const all = await loadPostDrafts();
  if (all.length === 0) {
    await ctx.reply('No drafts queued. I generate them silently through the day - check back, or I\'ll ping you once a day when one is ready.');
    return;
  }
  const pick = await pickBestDraft(all, { cwd: repoDir });
  if (!pick) {
    await ctx.reply('No drafts queued.');
    return;
  }
  await clearDrafts(pick.dropped);
  await sendDraftWithKeyboard({
    bot: ctx.api,
    zaalTgId: zaalId,
    category: pick.best.category,
    text: pick.best.text,
    isResend: false,
  });
  if (pick.considered > 1) {
    await ctx.reply(`Picked the best of ${pick.considered} fresh drafts. The rest are cleared.`);
  }
});

// Post slate v2 - callback handler for POST/REGEN/SKIP buttons under draft messages.
// --- DM build buttons (Zaal: "i want more buttons alwys") -------------------
// Every one answers the callback FIRST. An unanswered callback leaves Telegram
// spinning on the button, which reads as a hang and gets tapped again.

bot.callbackQuery('dmb:stop', async (ctx) => {
  const chatId = ctx.chat?.id;
  if (!chatId) return;
  const stopped = requestCancel(chatId);
  await ctx.answerCallbackQuery(stopped ? 'Stopping' : 'Nothing running').catch(logSwallowed('answerCallbackQuery'));
  await ctx
    .reply(
      stopped
        ? 'Stopping after the current attempt - killing it mid-attempt would leave a ' +
            'half-written worktree and nothing to show for the tokens. No PR will open.'
        : 'Nothing is building right now.',
    )
    .catch(logSwallowed('reply'));
});

bot.callbackQuery('dmb:status', async (ctx) => {
  const chatId = ctx.chat?.id;
  if (!chatId) return;
  const running = getActiveBuild(chatId);
  await ctx.answerCallbackQuery(running ? 'Checking' : 'Idle').catch(logSwallowed('answerCallbackQuery'));
  await ctx
    .reply(running ? describeActive(running) : 'Nothing building. Send a build and I will start one.')
    .catch(logSwallowed('reply'));
});

bot.callbackQuery('dmb:again', async (ctx) => {
  await ctx.answerCallbackQuery().catch(logSwallowed('answerCallbackQuery'));
  await ctx
    .reply('Send the next one - or prefix it with "build:" if you want to skip the guessing.')
    .catch(logSwallowed('reply'));
});

// The near-miss prompt. "Build it" turns a declined classification into one tap
// instead of a retyped message.
bot.callbackQuery(/^dmb:yes:(.+)$/, async (ctx) => {
  const chatId = ctx.chat?.id;
  const key = ctx.match?.[1];
  if (!chatId || !key) return;
  const task = takePending(String(key));
  if (!task) {
    // Expired, or already tapped. Say which rather than failing silently - a
    // double-tap must never start two builds.
    await ctx.answerCallbackQuery('That one expired').catch(() => {});
    await ctx.reply('That request aged out (or already started). Send it again.').catch(() => {});
    return;
  }
  if (getActiveBuild(chatId)) {
    await ctx.answerCallbackQuery('Already building').catch(() => {});
    await ctx.reply('A build is already running - send that again when it finishes.').catch(() => {});
    return;
  }
  await ctx.answerCallbackQuery('Building').catch(() => {});
  await startDmBuild(chatId, task, 'you tapped Build it');
});

// Held board run_task (board-trust.ts): runs with tools only on Zaal's tap.
const boardRunApprovals = newRunTaskApprovals();

bot.callbackQuery(BOARD_RUN_CALLBACK, async (ctx) => {
  if (!isFromZaal(ctx)) {
    await ctx.answerCallbackQuery().catch(() => {});
    return;
  }
  const [, action, key] = ctx.match ?? [];
  const task = boardRunApprovals.take(String(key), Date.now());
  if (!task) {
    await ctx.answerCallbackQuery('Already handled or expired').catch(() => {});
    return;
  }
  if (action === 'no') {
    await ctx.answerCallbackQuery('Declined').catch(() => {});
    await ctx.reply(`Declined the board task from ${task.createdBy ?? 'an unnamed board user'}. Nothing ran.`).catch(() => {});
    return;
  }
  await ctx.answerCallbackQuery('Running').catch(() => {});
  featureRan('board-run-approved', `command ${task.commandId}`);
  try {
    const out = await runBoardTask(task.instructions, task.todoId);
    const reply = typeof out.reply === 'string' ? out.reply : '(no reply)';
    await replyChunked(ctx, `Board task done:\n${reply}`);
  } catch (e) {
    await ctx.reply(`Board task failed: ${sanitizeErrorForUser(e)}`).catch(() => {});
  }
});

bot.callbackQuery(/^dmb:no:(.+)$/, async (ctx) => {
  const key = ctx.match?.[1];
  if (key) takePending(String(key)); // drop it so it cannot be tapped later
  await ctx.answerCallbackQuery('Left it').catch(() => {});
  await ctx.reply('Left it alone.').catch(() => {});
});

bot.callbackQuery(/^post-(approve|regen|skip):/, async (ctx) => {
  if (ctx.from?.id !== zaalId) {
    await ctx.answerCallbackQuery('not authorized');
    return;
  }
  await handlePostCallback({ ctx, repoDir, zaalTgId: zaalId });
});

// /bonfire — review the ZABAL Gamez community submission queue (doc 781 Phase 2).
// v1 steward gate = Zaal's DM (the only allowed DM); BONFIRE_STEWARD_FIDS is the
// forward-looking multi-steward list. Surfaces one pending item; reply y/n.
bot.command('bonfire', async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  if (ctx.chat.type !== 'private') {
    await ctx.reply('Send /bonfire in my DM to review submissions.');
    return;
  }
  if (!queueConfigured()) {
    await ctx.reply(
      'Bonfire queue not configured — set ZG_UPSTASH_REST_URL + ZG_UPSTASH_REST_TOKEN.',
    );
    return;
  }
  await showNextSubmission(ctx);
});

bot.command('notes', async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  try {
    const raw = await fs.readFile(CLAUDE_NOTES_FILE, 'utf8');
    const blocks = raw
      .split(/^## /m)
      .filter((b) => b.trim())
      .map((b) => '## ' + b.trim());
    if (blocks.length === 0) {
      await ctx.reply('No notes pending. Drop one with `note: <feedback>`.');
      return;
    }
    const recent = blocks.slice(-5).join('\n\n');
    await replyChunked(
      ctx,
      `${blocks.length} note${blocks.length === 1 ? '' : 's'} pending (showing last 5):\n\n${recent}`,
    );
  } catch {
    await ctx.reply('No notes pending. Drop one with `note: <feedback>`.');
  }
});

// /zg — zoe-group admin subcommand. Zaal-only.
//   /zg status                    show config for current chat
//   /zg enable [mode]             register chat (default mode=silent)
//   /zg mode <silent|mention|all> change mode
//   /zg add <user_id>             allowlist sender (or reply to user with /zg add)
//   /zg remove <user_id>
//   /zg list                      list all configured groups
bot.command('zg', async (ctx) => {
  if (!isFromZaal(ctx)) {
    await replyAdminOnly(ctx);
    return;
  }
  const chatId = ctx.chat?.id;
  if (!chatId) {
    await ctx.reply('No chat context.');
    return;
  }
  const argStr = (ctx.match ?? '').toString().trim();
  const [sub, ...rest] = argStr.split(/\s+/);
  const replyTargetId = ctx.message?.reply_to_message?.from?.id;

  try {
    switch (sub) {
      case '':
      case 'status': {
        const cfg = await getGroupConfig(chatId);
        if (!cfg) {
          await ctx.reply(
            `Chat ${chatId} not configured. Run \`/zg enable\` to register (default mode=silent, you only).`,
          );
          return;
        }
        await ctx.reply(
          [
            `Group "${cfg.chat_title}" (id ${cfg.chat_id})`,
            `Mode: ${cfg.mode}`,
            `Allowlist (${cfg.member_allowlist.length}): ${cfg.member_allowlist.join(', ') || '(empty)'}`,
            `Updated: ${cfg.updated_at}`,
          ].join('\n'),
        );
        return;
      }
      case 'enable': {
        const mode = (rest[0] as GroupMode) ?? 'silent';
        if (!VALID_GROUP_MODES.includes(mode)) {
          await ctx.reply(`Invalid mode "${mode}". Use one of: ${VALID_GROUP_MODES.join(', ')}.`);
          return;
        }
        const title = ctx.chat && 'title' in ctx.chat ? (ctx.chat.title ?? '(untitled)') : '(untitled)';
        const cfg = await upsertGroup({
          chat_id: chatId,
          chat_title: title,
          mode,
          member_allowlist: [zaalId],
        });
        await ctx.reply(
          `Group registered: "${cfg.chat_title}" mode=${cfg.mode}. Allowlist seeded with Zaal (${zaalId}). Add others via /zg add <user_id>.`,
        );
        return;
      }
      case 'mode': {
        const mode = rest[0] as GroupMode;
        if (!VALID_GROUP_MODES.includes(mode)) {
          await ctx.reply(`Invalid mode "${mode}". Use one of: ${VALID_GROUP_MODES.join(', ')}.`);
          return;
        }
        const cfg = await setGroupMode(chatId, mode);
        await ctx.reply(`Mode set to ${cfg.mode}.`);
        return;
      }
      case 'add': {
        const target = rest[0] ? Number(rest[0]) : replyTargetId;
        if (!target || !Number.isFinite(target)) {
          await ctx.reply('Usage: `/zg add <user_id>` OR reply to the user with `/zg add`.');
          return;
        }
        const cfg = await addAllowlistMember(chatId, target);
        await ctx.reply(
          `Allowlisted ${target}. Total members: ${cfg.member_allowlist.length}.`,
        );
        return;
      }
      case 'remove': {
        const target = rest[0] ? Number(rest[0]) : replyTargetId;
        if (!target || !Number.isFinite(target)) {
          await ctx.reply('Usage: `/zg remove <user_id>`.');
          return;
        }
        const cfg = await removeAllowlistMember(chatId, target);
        await ctx.reply(`Removed ${target}. Total members: ${cfg.member_allowlist.length}.`);
        return;
      }
      case 'list': {
        const groups = await readGroups();
        if (groups.length === 0) {
          await ctx.reply('No groups configured.');
          return;
        }
        const lines = groups.map(
          (g) =>
            `${g.chat_id} "${g.chat_title}" mode=${g.mode} members=${g.member_allowlist.length}${g.persona_override?.trim() ? ' persona=set' : ''}`,
        );
        await ctx.reply(lines.join('\n'));
        return;
      }
      case 'persona': {
        // `/zg persona <text>` sets this group's persona line; `/zg persona clear`
        // removes it. Appended after the boundaries in buildGroupContext, never
        // in place of them.
        const text = rest.join(' ').trim();
        if (!text) {
          const cur = (await getGroupConfig(chatId))?.persona_override?.trim();
          await ctx.reply(cur ? `Persona for this group:\n${cur}` : 'No persona set for this group. Usage: /zg persona <text> | /zg persona clear');
          return;
        }
        const value = text.toLowerCase() === 'clear' ? '' : text;
        await upsertGroup({ chat_id: chatId, persona_override: value });
        await ctx.reply(value ? 'Persona set for this group. It applies from the next reply.' : 'Persona cleared for this group.');
        return;
      }
      default:
        await ctx.reply(
          'Usage: /zg [status|enable [mode]|mode <m>|add <id>|remove <id>|list|persona <text>|persona clear]. Modes: silent, mention, all.',
        );
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[zoe/index] /zg failed:', msg);
    await ctx.reply(`(/zg error - ${msg.slice(0, 200)})`);
  }
});


// FEATURE 5: BOT COMMANDS (/pulse /agenda /list)
// Mirror board state via REST API (Supabase or cowork tracker).
bot.command('pulse', async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  try {
    const supaUrl = process.env.SUPABASE_URL;
    const supaKey = process.env.SUPABASE_ANON_KEY;

    if (!supaUrl || !supaKey) {
      await ctx.reply('Board integration not configured (missing SUPABASE_URL + SUPABASE_ANON_KEY)');
      return;
    }

    // Fetch open board items (this is a simplified version - adapt to your actual board schema)
    const res = await fetch(`${supaUrl}/rest/v1/board_items?status=neq.archived&select=*`, {
      headers: {
        Authorization: `Bearer ${supaKey}`,
        apikey: supaKey,
      },
    }).catch(() => null);

    if (!res || !res.ok) {
      await ctx.reply('Could not fetch board state');
      return;
    }

    const items: any[] = await res.json();
    const output = await formatPulse(items);
    await replyChunked(ctx, output);
  } catch (e) {
    console.error('[zoe/index] pulse command failed:', e);
    await ctx.reply(`Pulse failed: ${sanitizeErrorForUser(e)}`);
  }
});

// Shared agenda body so /agenda and its /list alias run the SAME handler.
// (Previously /list did `ctx.api.sendMessage(chat, '/agenda')`, which posted the
// literal text "/agenda" from the bot - it never ran the handler, so /list did
// nothing.)
async function sendAgenda(ctx: Context): Promise<void> {
  try {
    const supaUrl = process.env.SUPABASE_URL;
    const supaKey = process.env.SUPABASE_ANON_KEY;

    if (!supaUrl || !supaKey) {
      await ctx.reply('Board integration not configured (missing SUPABASE_URL + SUPABASE_ANON_KEY)');
      return;
    }

    const res = await fetch(`${supaUrl}/rest/v1/board_items?status=neq.archived&select=*`, {
      headers: {
        Authorization: `Bearer ${supaKey}`,
        apikey: supaKey,
      },
    }).catch(() => null);

    if (!res || !res.ok) {
      await ctx.reply('Could not fetch board state');
      return;
    }

    const items: any[] = await res.json();
    const output = await formatAgenda(items);
    await replyChunked(ctx, output);
  } catch (e) {
    console.error('[zoe/index] agenda command failed:', e);
    await ctx.reply(`Agenda failed: ${sanitizeErrorForUser(e)}`);
  }
}

bot.command('agenda', async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  await sendAgenda(ctx);
});

// /focus was in the command menu and in /help with no handler behind it
// (measured 2026-09-18: typing it did nothing). Same toggle the Focus
// keyboard label and the cockpit button already run.
bot.command('focus', async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  if (await isFocusMode()) {
    const released = await endFocus();
    await ctx.reply(`Focus OFF. ${released.length} queued ping${released.length === 1 ? '' : 's'} released.`);
  } else {
    await startFocus();
    await ctx.reply('Focus ON. Non-urgent pings queue until you send /focus again.');
  }
});

bot.command('list', async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  // /list is an alias for /agenda (show all items).
  await sendAgenda(ctx);
});


// Auto-allowlist: when someone is added to a CONFIGURED group, add them to that
// group's member_allowlist so they can talk to ZOE. Without this, a new member
// is silently ignored by shouldRespond (sender not in allowlist) - so "add a
// person to the chat" would not work. Only fires for groups ZOE already knows
// (getGroupConfig != null), never for random chats; bots are skipped.
// When ZOE itself is added to a group/channel (my_chat_member status transition):
bot.on("my_chat_member", async (ctx) => {
  const update = ctx.myChatMember;
  if (!update) return;
  const newStatus = update.new_chat_member.status;
  if (newStatus !== "member" && newStatus !== "administrator") return;

  const chatId = update.chat.id;
  const title = "title" in update.chat ? (update.chat.title ?? "(untitled)") : "(untitled)";
  const addedBy = update.from?.id;

  try {
    const existing = await getGroupConfig(chatId);
    if (!existing) {
      await autoRegisterGroup(chatId, title, addedBy);
      // Registered silent (ORD-1598) and no greeting: ZOE says nothing in a new
      // group until Zaal runs /zg to enable it.
      console.log(`[zoe/groups] auto-registered group ${chatId} ("${title}") silent via my_chat_member`);
    }
  } catch (err) {
    console.error("[zoe/groups] my_chat_member registration failed:", (err as Error).message);
  }
});

bot.on("message:new_chat_members", async (ctx) => {
  const chatId = ctx.chat?.id;
  if (chatId === undefined) return;
  const title = "title" in ctx.chat ? (ctx.chat.title ?? "(untitled)") : "(untitled)";
  const newMembers = ctx.message?.new_chat_members ?? [];
  const isBotAdded = newMembers.some((m) => m.id === botIdHolder.value || (m.is_bot && m.username?.toLowerCase() === usernameHolder.value?.toLowerCase()));

  let cfg = await getGroupConfig(chatId);
  if (!cfg && isBotAdded) {
    // Silent and no greeting (ORD-1598): enabling a group is Zaal's call.
    cfg = await autoRegisterGroup(chatId, title, ctx.from?.id);
    return;
  }
  if (!cfg) return;
  const added: string[] = [];
  for (const member of ctx.message?.new_chat_members ?? []) {
    if (member.is_bot) continue;
    try {
      await addAllowlistMember(chatId, member.id);
      added.push(member.first_name || String(member.id));
    } catch (err) {
      console.error('[zoe] auto-allowlist failed for', member.id, err);
    }
  }
  if (added.length > 0) {
    // No welcome line: ZOE speaks in a group only when tagged or replied to
    // (ruling 300, 2026-11-07). The allowlisting itself is unchanged.
    console.log(`[zoe] auto-allowlisted ${added.length} new member(s) in ${cfg.chat_title}: ${added.join(', ')}`);
  }
});


bot.on('message:text', async (ctx) => {
  const text = ctx.message.text;
  if (text.startsWith('/')) return; // commands handled above

  // FIRST: a typed answer to a terminal grill item (terminal-grill.ts). The
  // bar-label and batch-answer branches below match "<word>: ..." and return,
  // so "A: Ryan Miller" was logged as a batch answer and never reached the seat
  // (dreamnet-54 on #3807). The most specific route goes first
  // (first-handler-wins.md); every other message falls through untouched.
  if (ctx.chat.type === 'private' && isFromZaal(ctx)) {
    try {
      const tg = await captureTerminalTypedReply({
        replyToId: ctx.message.reply_to_message?.message_id,
        text,
        readPage: async () => parseTerminalsPage((await readTerminalsPage(terminalsVaultDir())).text),
      });
      if (tg.handled) {
        await ctx.reply(
          tg.outcome === 'recorded' ? `${tg.id}: sent to the seat, word for word.`
          : tg.outcome === 'already-answered' ? `${tg.id} was already answered for this page; this reply was not sent.`
          : tg.outcome === 'stale' ? 'The seat page changed since that card; this reply was not sent. /grill shows the current item.'
          : `${tg.id} is not on the seat page any more; this reply was not sent.`,
        );
        if (tg.outcome === 'recorded') {
          featureRan('terminal-grill', 'typed');
          await advanceAfterTerminalAnswer();
        }
        return;
      }
    } catch (e) {
      console.error('[zoe/terminal-grill] typed answer failed:', (e as Error)?.message);
      await ctx.reply('Could not record that reply - nothing was sent to the seat.').catch(logSwallowed('reply'));
      return;
    }
  }

  // Cockpit button-bar taps arrive as plain text (a reply keyboard sends the
  // label). Intercept them BEFORE the concierge treats them as conversation,
  // and route each to its existing action. Zaal-only + private chat.
  if (isFromZaal(ctx) && ctx.chat.type === 'private' && isBarLabel(text)) {
    try {
      if (text === 'Needs Me') {
        const r = await surfaceGrill({ ...grillDeps(zaalId), bypassCap: true });
        if (!r.sent) await ctx.reply('Nothing needs you right now - the queue is clear.');
      } else if (text === 'Agenda') {
        await sendAgenda(ctx);
      } else if (text === 'Budget') {
        await ctx.reply(formatSpendStatus(false));
      } else if (text === 'Focus') {
        if (await isFocusMode()) {
          const released = await endFocus();
          await ctx.reply(`Focus OFF. ${released.length} queued ping${released.length === 1 ? '' : 's'} released.`);
        } else {
          await startFocus();
          await ctx.reply('Focus ON. Non-urgent pings queue until you tap Focus again.');
        }
      } else if (text === 'Note') {
        await ctx.reply('Send it as: note: <your thought>');
      } else if (text === 'Board') {
        const boardUrl = process.env.BOARD_MINI_URL || 'https://thezao.xyz/board';
        await ctx.reply('ZAO board:', { reply_markup: new InlineKeyboard().url('Open board', boardUrl) });
      }
    } catch (e) {
      console.error('[zoe/index] button-bar action failed:', e);
      await ctx.reply(`That action hit a snag: ${sanitizeErrorForUser(e)}`);
    }
    return;
  }

  const chatType = ctx.chat.type;
  const chatId = ctx.chat.id;

  // FEATURE 6: BATCH-ANSWER parsing
  // Parse "1:A 2:best 3:skip" format for multi-question answers
  // isCommandPrefixed keeps `build:`/`fix:`/`ship:` out of the batch parser.
  // Guarding here as well as inside parseBatchAnswer is deliberate: this branch
  // RETURNS, so if it matches, nothing downstream ever runs. Defence at the
  // gate as well as in the room.
  if (
    chatType === 'private' &&
    isFromZaal(ctx) &&
    text.includes(':') &&
    !isCommandPrefixed(text) &&
    !isUrlLed(text) &&
    /^\d+:|^[a-z]+:/i.test(text.trim())
  ) {
    const answers = parseBatchAnswer(text);
    if (answers.length > 0) {
      // Log each batch answer
      for (const ans of answers) {
        const logText = `[batch-answer] ${ans.choice}: ${ans.value}`;
        await pushRecent(
          { from: 'zaal', text: logText, sender: 'batch-answer' },
          String(chatId),
        ).catch((e) => console.error('[zoe/index] batch-answer log failed:', (e as Error)?.message));
      }
      await ctx.reply(`Logged ${answers.length} answer${answers.length !== 1 ? 's' : ''} from batch.`);
      return;
    }
  }


  // Reply-bridge for teammate ack: when Zaal replies to one of our asks,
  // handle either the legacy "what should I reply?" flow or the new draft-approval flow.
  if (chatType === 'private' && isFromZaal(ctx) && ctx.message.reply_to_message?.message_id) {
    const replyToId = ctx.message.reply_to_message.message_id;
    try {
      // Resolve-by-reply: if Zaal replied to the pinned OPEN grill question, his
      // text is the resolution. Record it, move the source task off the board's
      // needs-you queue, unpin, and advance to the next grill item. This is the
      // "what do I press to resolve" answer - a reply IS the resolve.
      const gr = await resolveGrillByReply(replyToId, text.trim());
      if (gr) {
        const gid = groupIds().zaalBotzGroup;
        await pushRecent(
          { from: 'zaal', text: `[grill-resolve] ${gr.title ?? gr.key}: ${gr.value}`, sender: 'grill' },
          String(gid || zaalId),
        ).catch((e) => console.error('[zoe/grill] resolve log failed:', (e as Error)?.message));
        await resolveTaskDecision(gr.key, gr.value).catch((e) =>
          console.error('[zoe/grill] board resolve failed:', (e as Error)?.message),
        );
        await ctx.api.unpinChatMessage(zaalId, replyToId).catch(logSwallowed('unpinChatMessage'));
        // Strip the answered card's buttons. Zaal, 2026-08-11: "when I reply to
        // these they don't remove the buttons." Both other resolve paths (the
        // tap at grill:ans and the typed-answer capture in the DM path) already
        // did this; only the reply path unpinned and left a live keyboard
        // behind, so an answered card still read as open and re-tapping it
        // re-answered an item that was already off the queue.
        await ctx.api
          .editMessageReplyMarkup(zaalId, replyToId, { reply_markup: { inline_keyboard: [] } })
          .catch(() => {});
        await ctx.reply(`Resolved: ${gr.value}. Logged it and moved it off your plate.`);
        await surfaceGrill({ ...grillDeps(zaalId), bypassCap: true }).catch((e) =>
          console.error('[zoe/grill] advance failed:', (e as Error)?.message),
        );
        return;
      }

      // Feature 1: Reply-after-button context. Check if Zaal replied to a recently-answered
      // grill card to add context. If so, append the reply text to the task's notes.
      const recentAnswer = await addContextToRecentAnswer(replyToId, text.trim());
      if (recentAnswer) {
        await appendTaskContext(recentAnswer.taskKey, text.trim()).catch((e) =>
          console.error('[zoe/grill] context append failed:', (e as Error)?.message),
        );
        await ctx.reply(`Added context to the task.`);
        return;
      }

      // Try draft flow first
      const draft = await getPendingDraft(replyToId);
      if (draft) {
        // Draft approval/edit/skip handler
        const trimmed = text.trim();
        const firstChar = trimmed.charAt(0);

        if (firstChar === '1') {
          // APPROVE: post the draft as-is
          const success = await postDraftAnswerToTask(draft, draft.draftAnswer);
          if (success) {
            await clearPendingDraft(replyToId);
            await ctx.reply(`Approved and posted to "${draft.taskTitle}".`);
            console.log(`[zoe/index] draft-approval reply-bridge: approved for task ${draft.taskId}`);
            return;
          } else {
            await ctx.reply('Failed to post draft to the task. Check the board API.');
            return;
          }
        } else if (firstChar === '2') {
          // EDIT: take the rest of the text as the edited answer, or ask for it
          const edited = trimmed.slice(1).trim();
          if (edited) {
            // Use the provided text as the edited answer
            const success = await postDraftAnswerToTask(draft, edited);
            if (success) {
              await clearPendingDraft(replyToId);
              await ctx.reply(`Edited and posted to "${draft.taskTitle}".`);
              console.log(`[zoe/index] draft-approval reply-bridge: edited for task ${draft.taskId}`);
              return;
            } else {
              await ctx.reply('Failed to post edited answer to the task. Check the board API.');
              return;
            }
          } else {
            // No text provided; ask for the edited version
            await ctx.reply(
              `Got it. Send me your edited answer and I'll post it. Just reply to this message with the text.`,
            );
            // For now, we'll need Zaal to send a follow-up. In a more elaborate version,
            // we could store an "awaiting edit" state, but for MVP this is good enough.
            return;
          }
        } else if (firstChar === '3') {
          // SKIP: post a contextual "noted" ack instead of the draft
          // For now, just clear the draft and acknowledge
          await clearPendingDraft(replyToId);
          await ctx.reply(`Skipped the draft for "${draft.taskTitle}". The task already has a "Noted" ack.`);
          console.log(`[zoe/index] draft-approval reply-bridge: skipped for task ${draft.taskId}`);
          return;
        } else {
          // Unrecognized input; remind user of options
          await ctx.reply('Reply with 1 (approve), 2 (edit), or 3 (skip).');
          return;
        }
      }

      // Try legacy reply flow (ask-first)
      const pending = await getPendingReply(replyToId);
      if (pending) {
        const success = await postZaalReplyToTask(pending, text);
        if (success) {
          await clearPendingReply(replyToId);
          await ctx.reply(`Posted your reply to "${pending.taskTitle}". Done.`);
          console.log(`[zoe/index] teammate-ack reply-bridge: posted to task ${pending.taskId}`);
          return; // Exit early - don't process as a normal turn
        } else {
          await ctx.reply('Failed to post reply to the task. Check the board API.');
          return;
        }
      }
    } catch (err) {
      console.warn('[zoe/index] reply-bridge handler failed (nbd):', (err as Error)?.message);
      // Fall through to normal message handling if the bridge fails
    }

    // FEATURE 1: REPLY-TO-ROUTE + QUESTION-CONTEXT
    // If Zaal replies to a ZOE question message (without matching draft/pending flows),
    // look up the message ID and route as [answer:qid]
    if (chatType === 'private' && isFromZaal(ctx) && ctx.message.reply_to_message?.message_id) {
      const result = await handleReplyRoute(ctx, { isFromZaal: true });
      if (result.handled) {
        if (result.contextType === 'question') {
          await ctx.reply(result.saved === false ? ZOEBOT_NOT_SAVED : `Got your answer for ${result.id}. Processing...`);
        } else if (result.contextType === 'task') {
          await ctx.reply(`Got your reply to task ${result.id}. Processing...`);
        }
        return;
      }
    }
  }

  // DM path: Zaal-only allowlist preserved.
  if (chatType === 'private') {
    if (!isFromZaal(ctx)) {
      // ZOE_MEMBER_DM=1 (member-dm.ts, default OFF): a ZAO member gets a
      // talk-only turn in their own scope. Never the private scope, never a
      // tool. Everyone else, and everyone while the flag is off, gets the
      // owner-only line exactly as before.
      if (memberDmEnabled() && ctx.from && isZaoMember(ctx.from.id, await readGroups().catch(() => []))) {
        enqueueTurn(chatId, () => handleMemberDm(ctx, text)).catch((e) =>
          console.error('[zoe/index] member DM turn failed:', (e as Error)?.message),
        );
        return;
      }
      await ownerOnly(ctx);
      return;
    }
    // #51 typed-answer capture: a PLAIN typed message that is option-shaped for
    // the active grill decision ("2", "map", "1 and 3") resolves it directly -
    // previously only button taps and exact swipe-replies registered, so a
    // typed answer sat unregistered until Zaal tapped Later. Only fires on an
    // exact option match, so normal DM chat is never eaten.
    if (!ctx.message.reply_to_message) {
      try {
        const active = await getActiveGrill();
        const matched = active ? matchTypedAnswer(text, active.options) : null;
        if (active && matched) {
          const r = await applyGrillAnswer(matched, undefined, (messageId) =>
            ctx.api.unpinChatMessage(zaalId, messageId),
          );
          if (r.key) {
            const gid = groupIds().zaalBotzGroup;
            await pushRecent(
              { from: 'zaal', text: `[grill-answer] ${r.title ?? r.key}: ${matched}`, sender: 'grill' },
              String(gid || zaalId),
            ).catch((e) => console.error('[zoe/grill] typed-answer log failed:', (e as Error)?.message));
            await resolveTaskDecision(r.key, matched).catch((e) =>
              console.error('[zoe/grill] board resolve failed:', (e as Error)?.message),
            );
            // Strip the now-answered card's buttons (best-effort).
            if (active.messageId) {
              await ctx.api
                .editMessageReplyMarkup(zaalId, active.messageId, { reply_markup: { inline_keyboard: [] } })
                .catch(() => {});
            }
            await ctx.reply(`Locked in: ${matched}. Logged it and moved it off your plate.`);
            await surfaceGrill({ ...grillDeps(zaalId), bypassCap: true }).catch((e) =>
              console.error('[zoe/grill] advance failed:', (e as Error)?.message),
            );
            return;
          }
        }
      } catch (e: unknown) {
        console.error('[zoe/grill] typed-answer capture failed:', (e as Error)?.message);
      }
    }

    // BACKLOG GRILL typed answer. Deliberately placed AFTER the block above:
    // the grill up there BLOCKS on its item, so if it has an open decision a
    // bare "1" belongs to it. This only claims what that one declined.
    //
    // Guarded tightly, per first-handler-wins: it fires only when a backlog
    // card is genuinely open AND the text is a bare 1-5 or one of the five
    // words. Anything longer falls through to normal chat, so a sentence is
    // never eaten - the "work on it with a typed brief" path lives on the
    // buttons, not here, precisely so ordinary DM prose stays untouched.
    if (!ctx.message.reply_to_message && /^\s*([1-5]|done|keep|work|drop|skip)\s*$/i.test(text)) {
      try {
        const { readState } = await import('./backlog-grill-runner');
        const bgState = await readState();
        if (bgState.activeTaskId) {
          const r = await applyBacklogAnswer(text);
          if (r.ok) {
            await ctx.reply(r.message);
            return;
          }
        }
      } catch (e) {
        console.error('[zoe/backlog-grill] typed answer failed:', (e as Error)?.message);
      }
    }
    // Thread context: when Zaal QUOTE-REPLIES a message, fold what he replied to
    // into the turn so a short reply ("zol yes") anchors to the right draft
    // instead of arriving context-free. Telegram only gives us the quoted text.
    const quoted = ctx.message.reply_to_message?.text ?? ctx.message.reply_to_message?.caption;
    const turnText = quoted ? wrapQuotedReply(quoted, text) : text;
    // doc 872 (live steering / "finish then apply"): run the turn OFF the poll
    // loop so a new message is received mid-turn instead of blocking the bot.
    // Same-chat turns are serialized in turn-queue; a deferred turn gets a quick
    // ack so Zaal knows it landed and will run after the current one.
    enqueueTurn(chatId, () => handlePrivateMessage(ctx, turnText), {
      onDeferred: () => {
        ctx
          .reply("Got that - finishing what I'm on, then I'll pick it up.")
          .catch(() => {});
      },
    }).catch((e) => console.error('[zoe/index] private turn failed:', (e as Error)?.message));
    return;
  }

  // ZOEBOT: Zaal's own group with ZOE (zoebot-group.ts). Every line is for her, so
  // no topics and no General rule: an answer to a question is saved, anything else
  // is a normal turn. Someone else in the group turns the private turn off.
  if (isZoebotChat(chatId) && isFromZaal(ctx)) {
    if (ctx.message.reply_to_message?.message_id) {
      const routed = await handleReplyRoute(ctx, { isFromZaal: true }).catch(() => ({ handled: false as const }));
      if (routed.handled && routed.contextType === 'question') {
        const saved = routed.saved !== false;
        if (saved && routed.id) pendingTypeAnswers.close(chatId, routed.id);
        await ctx.reply(saved ? ZOEBOT_SAVED : ZOEBOT_NOT_SAVED).catch(logSwallowed('reply'));
        return;
      }
    }
    const awaiting = openQuestionFor(
      pendingTypeAnswers.get(chatId, topicOf(ctx.message)),
      ctx.message.reply_to_message,
    );
    if (awaiting) {
      const saved = await saveZoebotAnswer(() => recordAnswer(awaiting, text, 'zoebot-type', String(chatId)));
      if (saved) pendingTypeAnswers.close(chatId, awaiting);
      await ctx.reply(saved ? ZOEBOT_SAVED : ZOEBOT_NOT_SAVED).catch(logSwallowed('reply'));
      return;
    }
    if (!(await zoebotIsPrivate(() => ctx.getChatMemberCount()))) {
      await ctx.reply(ZOEBOT_NOT_PRIVATE).catch(logSwallowed('reply'));
      return;
    }
    const quotedZ = ctx.message.reply_to_message?.text ?? ctx.message.reply_to_message?.caption;
    enqueueTurn(chatId, () => handlePrivateMessage(ctx, quotedZ ? wrapQuotedReply(quotedZ, text) : text)).catch((e) =>
      console.error('[zoe/index] zoebot turn failed:', (e as Error)?.message),
    );
    return;
  }

  // ZAAL BOTZ ops group: Zaal's own private bot group with forum topics. Treat
  // his messages here like a DM (ZOE responds), and grammy auto-threads the
  // reply back into the same topic. The group id is env config (private-instance
  // per doc 1025) so it stays out of the repo. No @-tag needed.
  const zaalBotzGroupId = groupIds().zaalBotzGroup;
  if (zaalBotzGroupId && chatId === zaalBotzGroupId && isFromZaal(ctx)) {
    const threadId = ctx.message.message_thread_id;

    // THREAD ID LOGGER: when a message arrives in a forum topic, log the topic
    // name + thread_id so Zaal can discover all topic IDs by just sending a
    // message in each one. This is how the curator learns the topic mapping.
    if (threadId && ctx.chat.is_forum) {
      const topicNameForLog = await topicNameForThread(threadId).catch(() => undefined);
      if (topicNameForLog) {
        void logTopicThreadId(topicNameForLog, threadId).catch((e) =>
          console.warn('[zoe/index] thread_id logging failed (nbd):', (e as Error)?.message),
        );
      }
    }

    // General is a chat for people (general-quiet.ts). A message to IMan is not
    // ZOE's, so it stops here: no answer, no lane, no bridge log.
    const bot_ = { botId: botIdHolder.value, botUsername: usernameHolder.value };
    const general = generalVerdict(ctx.message, bot_);
    if (general === 'for-iman') return;

    // NATIVE REPLY ROUTING: if Zaal replied DIRECTLY to a message with recorded
    // context (e.g. a relay push, qid "rl-<lane>"), route it as "[answer:<qid>]"
    // so the orchestrator reads it the same way the "Type my own" button does -
    // no button tap needed. Mirrors the private-DM handleReplyRoute path so a
    // plain reply to a relay message routes back to its lane.
    if (ctx.message.reply_to_message?.message_id) {
      const routed = await handleReplyRoute(ctx, { isFromZaal: isFromZaal(ctx) }).catch(
        () => ({ handled: false as const }),
      );
      if (routed.handled && routed.contextType === 'question') {
        const saved = routed.saved !== false;
        if (saved && routed.id) pendingTypeAnswers.close(chatId, routed.id);
        await ctx
          .reply(saved ? `Got your answer for "${routed.id}".` : ZOEBOT_NOT_SAVED, threadId ? { message_thread_id: threadId } : {})
          .catch(() => {});
        return;
      }
    }

    // Per-topic behavior (topic = intent, Zaal 2026-07-11): dropping a plain
    // message into a topic auto-acts per that topic. Internal actions fire now;
    // outbound casts are drafted with an Approve button (money/public gate).
    // If Zaal just tapped a question's "Type my own" button, this message is his
    // typed answer - log it as "[answer:<qid>]" (matching the tapped-button path)
    // and stop, so the orchestrator reads it as the answer, not a topic action.
    // Not in General, where the next line may be meant for a person, and never a
    // line for IMan. A reply to the prompt was routed above.
    const awaitingQid =
      general === 'not-general' && !isForIman(ctx.message, bot_)
        ? pendingTypeAnswers.get(chatId, topicOf(ctx.message))
        : undefined;
    if (awaitingQid) {
      // Relay answer -> route instantly + skip the [answer] log (tick would double-route).
      if (await tryInstantRelayReply(awaitingQid, text, new Date().toISOString())) {
        pendingTypeAnswers.close(chatId, awaitingQid);
        await ctx
          .reply(`Sent to ${awaitingQid.replace(/^rl-/, '')}.`, threadId ? { message_thread_id: threadId } : {})
          .catch(() => {});
        return;
      }
      const saved = await saveZoebotAnswer(() => recordAnswer(awaitingQid, text, 'zaalbotz-type', String(zaalBotzGroupId)));
      if (saved) pendingTypeAnswers.close(chatId, awaitingQid);
      await ctx
        .reply(saved ? `Got your answer for "${awaitingQid}".` : ZOEBOT_NOT_SAVED, threadId ? { message_thread_id: threadId } : {})
        .catch(() => {});
      return;
    }

    // In General only a reply to ZOE, a tag or her name gets an answer. A reply
    // to a recorded question and a "Type my own" tap were both handled above.
    if (general === 'for-the-room') return;

    const topicName = await topicNameForThread(threadId).catch(() => undefined);
    let action = routeTopic(topicName);
    const threadOpt = threadId ? { message_thread_id: threadId } : {};

    // Brand masks (doc 1021): detect brand topics and fetch ICM context to respond
    // in-character. If brain fetch succeeds, treat as chat action with brand context.
    // If no brain or fetch fails, fall back to default routing (draft for brand topics).
    let brandContext: string | undefined;
    const brandBoxId = brandBoxFor(topicName);
    if (brandBoxId) {
      const brainText = await fetchIcmBrain(brandBoxId).catch(() => null);
      if (brainText) {
        brandContext = brandSystemPreamble(brainText, topicName ?? 'Brand');
        // Override the draft routing to chat routing when we have brand context.
        action = { kind: 'chat' };
      }
    }

    // Research topic reroute: a plain topic or URL is a research subject, but a
    // conversational follow-up/command ("can u share it with me", "thanks") is
    // NOT - queuing it spins a worker to "research" that phrase (audit afaa850).
    // Reroute those to chat so ZOE answers instead of producing a junk doc.
    if (action.kind === 'research' && !extractFirstUrl(text) && isFollowUpNotResearch(text)) {
      action = { kind: 'chat' };
    }

    // Bridge log: record EVERY ZAAL BOTZ turn (all topics, incl auto-act ones)
    // under the group scope so an open Claude Code session can SSH-read Zaal's
    // topic replies and route them to the right worker (the inbox-bridge loop).
    // Text is prefixed with the topic so the reader knows which lane he replied in.
    void pushRecent(
      { from: 'zaal', text: `[${topicName ?? 'General'}] ${text}`, sender: 'zaalbotz' },
      String(zaalBotzGroupId),
    ).catch((e) => console.error('[zoe/index] zaalbotz bridge-log failed:', (e as Error)?.message));

    if (action.kind === 'research' && (await hasPrivateRepoLink(text))) {
      await ctx
        .reply('Not started: that link is not public. Send it to me in our DM with "plan:" first and say y.')
        .catch(() => {});
      return;
    }

    if (action.kind === 'research') {
      // Dedupe guard: check if this URL was already researched
      const url = extractFirstUrl(text);
      if (url) {
        const researched = await wasResearched(url, join(repoDir, 'research')).catch((e) => {
          console.error('[zoe/index] dedupe check failed (fail-open):', (e as Error)?.message);
          return false;
        });
        if (researched) {
          await ctx
            .reply('Already researched that link — see the Research topic.')
            .catch(() => {});
          return;
        }
      }

      await enqueueWork(text, { chatId, threadId }).catch((e) =>
        console.error('[zoe/index] research enqueue failed:', (e as Error)?.message),
      );
      await ctx
        .reply("On it - researching this. I'll post where it was saved when it lands.")
        .catch(() => {});
      // Kick the work-loop now so it starts immediately (else waits for the 2h cron).
      void runWorkTick({
        sendToZaal: (t: string) => sendToZaalRouted(routingDeps, t, { kind: 'status' }),
        sendToChat: (cid: number, tid: number | undefined, t: string) =>
          bot.api.sendMessage(cid, t, tid ? { message_thread_id: tid } : {}),
        defaultResearchTarget: researchTopicTarget(),
        zaalTgId: zaalId,
        repoDir,
        currentDate: currentDateString(),
      }).catch((e) => console.error('[zoe/index] research kick failed:', (e as Error).message));
      return;
    }

    if (action.kind === 'coding') {
      // Full auto-PR: the coder+critic pipeline (PR-only, own daily-cap guard).
      // A human still merges. Progress + the PR link report back into the topic.
      await ctx.reply('On it - running the coder+critic pipeline. PR link lands here.').catch(logSwallowed('reply'));
      const say = (t: string) => bot.api.sendMessage(chatId, t, threadOpt).catch(logSwallowed('sendMessage'));
      void dispatchHermesRun(
        { triggered_by_telegram_id: zaalId, triggered_in_chat_id: chatId, issue_text: text },
        {
          onPrOpened: async (_id, prNumber, prUrl, score) => {
            await say(`Coding done: PR #${prNumber} (critic ${score}/10)\n${prUrl}`);
          },
          onEscalated: async (_id, reason) => {
            await say(`Coding escalated - needs your eyes: ${reason.slice(0, 200)}`);
          },
          onFailed: async (_id, reason) => {
            await say(`Coding failed: ${reason.slice(0, 200)}`);
          },
        },
      ).catch((e) => say(`Coding pipeline error: ${(e as Error).message.slice(0, 160)}`));
      return;
    }

    if (action.kind === 'capture') {
      const res = await addTeamTask({ title: text.slice(0, 300), project: action.project }).catch(
        (e) => ({ ok: false as const, error: (e as Error).message }),
      );
      await ctx
        .reply(res.ok ? `Filed under ${action.project}.` : `Could not file it - ${res.error}`)
        .catch(() => {});
      return;
    }

    if (action.kind === 'draft') {
      // Also file a tagged note for brand topics (WaveWarZ / ZABAL Games).
      if (action.alsoCapture) {
        await addTeamTask({ title: text.slice(0, 300), project: action.alsoCapture }).catch(() => {});
      }
      const id = `${action.draftKind}-${Date.now().toString(36)}`;
      putDraft(action.draftKind, text, id);
      // Draft text is LLM-length; chunk the send, keyboard on the LAST chunk
      // so Post/Skip/Edit sits at the bottom of the draft.
      await sendChunkedToTelegram(
        (cid, t, o) => bot.api.sendMessage(cid, t, o as never),
        chatId,
        `${action.label}:\n${text}`,
        { baseOpts: { ...threadOpt }, replyMarkup: draftKeyboard(id), markupOn: 'last' },
      ).catch(() => {});
      return;
    }

    // action.kind === 'chat': normal ZOE conversation (Handoffs, Claude Code, etc).
    // May include brand-masked responses with ICM context injected.
    const quotedG = ctx.message.reply_to_message?.text ?? ctx.message.reply_to_message?.caption;
    const turnTextG = quotedG ? wrapQuotedReply(quotedG, text) : text;
    enqueueTurn(chatId, () => handlePrivateMessage(ctx, turnTextG, brandContext)).catch((e) =>
      console.error('[zoe/index] zaalbotz turn failed:', (e as Error)?.message),
    );
    return;
  }

  // Group path: gate by per-group config.
  const fromId = ctx.from?.id;
  if (!fromId) return;

  try {
    if (shouldCapture(groupSuggestCfg, { chatId, fromId, isBot: ctx.from.is_bot, text })) {
      const title = 'title' in ctx.chat ? (ctx.chat.title ?? '(untitled)') : '(untitled)';
      const suggestion = makeSuggestion({
        chatId: String(chatId),
        chatTitle: title,
        sender: [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ') || 'a member',
        text,
      });
      const saved = await addPending(ZOE_PATHS.home, suggestion);
      if (saved) featureRan('group-suggest-capture', `chat ${chatId}`);
      const now = Date.now();
      if (saved && dueToSend(groupSuggestLastSentMs, now)) {
        groupSuggestLastSentMs = now;
        void serializeGroupSuggestDelivery(async () => {
          let sendFailed = false;
          for (const s of await readUnnotifiedPending(ZOE_PATHS.home)) {
            try {
              await bot.api.sendMessage(zaalId, renderGroupSuggestion(s), {
                reply_markup: { inline_keyboard: [[
                  { text: 'Keep', callback_data: 'gs:k:' + s.id },
                  { text: 'Drop', callback_data: 'gs:d:' + s.id },
                ]] },
              });
            } catch (sendErr) {
              // one failing card must not hold back the cards queued after it
              sendFailed = true;
              console.error('[zoe/group-suggest] send failed for one card:', (sendErr as Error)?.message);
              continue;
            }
            await markPendingNotified(ZOE_PATHS.home, s.id, new Date(now));
          }
          // a failed delivery must not silence automatic notices for the 30-minute window
          if (sendFailed) groupSuggestLastSentMs = null;
        }).catch((err) => {
          console.error('[zoe/group-suggest] automatic notification failed:', (err as Error)?.message);
        });
      }
    }
  } catch (err) {
    console.error('[zoe/group-suggest] capture/send failed:', (err as Error)?.message);
  }

  let cfg = await getGroupConfig(chatId);
  if (!cfg) {
    // If the message is from Zaal or mentions ZOE, auto-register the group on the fly!
    const entities = (ctx.message.entities ?? []) as ReadonlyArray<{
      type: string;
      offset: number;
      length: number;
      user?: { id: number };
    }>;
    const mentioned = isBotMentioned({
      fromId,
      botUsername: usernameHolder.value,
      botId: botIdHolder.value,
      messageText: text,
      replyToFromId: ctx.message.reply_to_message?.from?.id,
      entities,
    });
    const isReplyToBot = botIdHolder.value !== null && ctx.message.reply_to_message?.from?.id === botIdHolder.value;
    if (fromId === zaalId || mentioned || isReplyToBot) {
      const title = "title" in ctx.chat ? (ctx.chat.title ?? "(untitled)") : "(untitled)";
      cfg = await autoRegisterGroup(chatId, title, fromId, fromId === zaalId ? "mention" : "silent");
      console.log(`[zoe/groups] auto-registered chat ${chatId} ("${title}") from mention/Zaal`);
    } else {
      if (fromId !== zaalId) {
        console.log(
          `[zoe/groups] unconfigured chat ${chatId} ("${
            "title" in ctx.chat ? ctx.chat.title : ""
          }") msg from ${fromId} (@${ctx.from?.username ?? "?"}) — Zaal: run \`/zg enable\` here to start`,
        );
      }
      return;
    }
  }

  const gate = shouldRespond(cfg, {
    fromId,
    engagedUntil: engagedUntilFor(chatId, fromId),
    botUsername: usernameHolder.value,
    botId: botIdHolder.value,
    messageText: text,
    replyToFromId: ctx.message.reply_to_message?.from?.id,
    entities: (ctx.message.entities ?? []) as ReadonlyArray<{
      type: string;
      offset: number;
      length: number;
      user?: { id: number };
    }>,
  });

  if (!gate.allow) {
    if (fromId !== zaalId && !cfg.member_allowlist.includes(fromId)) {
      console.log(
        `[zoe/groups] chat ${chatId} skipped from ${fromId} (@${ctx.from?.username ?? '?'}): ${gate.reason}`,
      );
    }
    return;
  }

  // Muted chat: drop the turn before any model call, so no tokens are spent.
  if (groupSendCap.isMuted(chatId)) return;

  // "@zoe fix: ..." in the ZAO Devz chat runs the Hermes loop, not the concierge.
  // The specific route goes first (first-handler-wins.md); a plain mention falls
  // through. No-op unless the devz fold is on.
  if (await maybeHandleMentionFix(ctx, text, usernameHolder.value, devzFold, devzFoldDeps)) return;

  // Groups: serialize per chat off the poll loop too (no deferred ack - groups
  // are noisy and an extra "queued" line per message would add to the noise).
  enqueueTurn(chatId, () => handleGroupMessage(ctx, text, String(chatId))).catch((e) =>
    console.error('[zoe/index] group turn failed:', (e as Error)?.message),
  );
});

// Voice / audio intake (Zaal DM only): transcribe via Groq Whisper, then run it
// through the exact same turn path as a typed message. Lets Zaal voice-answer.
bot.on(['message:voice', 'message:audio'], async (ctx) => {
  const zaalBotzGroupIdV = groupIds().zaalBotzGroup;
  const isZaalBotzV = zaalBotzGroupIdV !== 0 && ctx.chat.id === zaalBotzGroupIdV;
  // Scope before owner (voiceGate, owner-only.ts): voice is handled in Zaal's DM
  // and in the ZAAL BOTZ group; anyone else's voice note in a group gets silence.
  const isZoebotV = isZoebotChat(ctx.chat.id);
  const gate = voiceGate(ctx.chat.type, isFromZaal(ctx), isZaalBotzV || isZoebotV);
  if (gate === 'owner-line') {
    await ownerOnly(ctx);
    return;
  }
  if (gate === 'silent') return;
  const chatId = ctx.chat.id;
  const fileId = ctx.message.voice?.file_id ?? ctx.message.audio?.file_id;
  if (!fileId) return;
  if (!transcriptionConfigured()) {
    await ctx
      .reply('Voice received, but transcription is off. Add GROQ_API_KEY to bot/.env (free at console.groq.com) and restart me.')
      .catch(() => {});
    return;
  }
  let transcript: string;
  try {
    transcript = await transcribeTelegramFile(token, fileId);
  } catch (err) {
    await ctx.reply(`Could not transcribe that - ${sanitizeErrorForUser(err, { log: true })}`).catch(logSwallowed('reply'));
    return;
  }
  if (!transcript) {
    await ctx.reply('(that voice note came through empty)').catch(logSwallowed('reply'));
    return;
  }
  // ZOEBOT voice: a spoken answer to an open question is saved as that answer.
  // Anything else goes on to the DM turn below, but only while the group is private.
  if (isZoebotV) {
    const repliedZ = ctx.message.reply_to_message?.message_id;
    const awaitingZ =
      (repliedZ ? (await getMessageContext(repliedZ, chatId))?.qid : undefined) ??
      openQuestionFor(pendingTypeAnswers.get(chatId, topicOf(ctx.message)), ctx.message.reply_to_message);
    if (awaitingZ) {
      const saved = await saveZoebotAnswer(() => recordAnswer(awaitingZ, transcript, 'zoebot-voice', String(chatId)));
      if (saved) pendingTypeAnswers.close(chatId, awaitingZ);
      await ctx
        .reply(saved ? `Got your answer: "${transcript.slice(0, 200)}"` : ZOEBOT_NOT_SAVED)
        .catch(logSwallowed('reply'));
      return;
    }
    if (!(await zoebotIsPrivate(() => ctx.getChatMemberCount()))) {
      await ctx.reply(ZOEBOT_NOT_PRIVATE).catch(logSwallowed('reply'));
      return;
    }
  }
  // ZAAL BOTZ group voice: a spoken answer to a pending "Type my own" question
  // becomes [answer:<qid>]; otherwise it's bridge-logged under its topic so the
  // open session reads it. (Voice-answer any button-question, hands-free.)
  if (isZaalBotzV) {
    const threadId = ctx.message.message_thread_id;
    const replyOpt = threadId ? { message_thread_id: threadId } : {};
    // Same General rule as typed text, with the transcript as the text.
    const spoken = { text: transcript, reply_to_message: ctx.message.reply_to_message, is_topic_message: ctx.message.is_topic_message };
    const bot_ = { botId: botIdHolder.value, botUsername: usernameHolder.value };
    const general = generalVerdict(spoken, bot_);
    if (general === 'for-iman') return;
    // In General a voice note answers only the question it replies to. Elsewhere
    // an open "Type my own" tap in the same topic takes it, unless it is for IMan.
    const repliedId = ctx.message.reply_to_message?.message_id;
    const awaitingQid =
      general === 'not-general'
        ? isForIman(spoken, bot_)
          ? undefined
          : pendingTypeAnswers.get(chatId, topicOf(ctx.message))
        : repliedId
          ? (await getMessageContext(repliedId, chatId))?.qid
          : undefined;
    if (general === 'for-the-room' && !awaitingQid) return;
    if (awaitingQid) {
      const saved = await saveZoebotAnswer(() =>
        recordAnswer(awaitingQid, transcript, 'zaalbotz-voice', String(zaalBotzGroupIdV)),
      );
      if (saved) pendingTypeAnswers.close(chatId, awaitingQid);
      await ctx
        .reply(saved ? `Got your voice answer for "${awaitingQid}": "${transcript.slice(0, 200)}"` : ZOEBOT_NOT_SAVED, replyOpt)
        .catch(() => {});
    } else {
      const topicName = await topicNameForThread(threadId).catch(() => undefined);
      await pushRecent(
        { from: 'zaal', text: `[${topicName ?? 'General'}] ${transcript}`, sender: 'zaalbotz-voice' },
        String(zaalBotzGroupIdV),
      ).catch((e) => console.error('[zoe/index] voice bridge-log failed:', (e as Error)?.message));
      await ctx.reply(`Heard: "${transcript.slice(0, 300)}"`, replyOpt).catch(logSwallowed('reply'));
    }
    return;
  }
  await ctx.reply(`Heard: "${transcript.slice(0, 300)}"`).catch(logSwallowed('reply'));
  // Voice resume capture: "add to my resume that I am a National Ski Patroller..."
  if (looksLikeResume(transcript)) {
    captureResume(transcript)
      .then((r) => ctx.reply(r))
      .catch((e) => console.error('[zoe/index] voice resume failed:', (e as Error)?.message));
    return;
  }
  // voice-ideas.ts (card 10465, ZOE_VOICE_IDEAS=1, default off): spoken markers
  // ("this might be a different article") split a car-ride ramble into draft
  // ideas for the post drafter. No marker, or a failed save: the normal turn.
  if (voiceIdeasEnabled()) {
    const ideas = splitVoiceIdeas(transcript);
    if (ideas.length > 1) {
      try {
        for (const [i, idea] of ideas.entries()) await appendVoiceMemo(`idea ${i + 1}/${ideas.length} (voice): ${idea}`);
        await ctx.reply(voiceIdeasReply(ideas)).catch(logSwallowed('reply'));
        featureRan('voice-ideas', `${ideas.length} ideas`);
        return;
      } catch (e) {
        console.error('[zoe/index] voice ideas not saved, answering as a turn:', (e as Error)?.message);
      }
    }
  }
  enqueueTurn(chatId, () => handlePrivateMessage(ctx, transcript), {
    onDeferred: () => {
      ctx.reply("Got that - finishing what I'm on, then I'll pick it up.").catch(logSwallowed('reply'));
    },
  }).catch((e) => console.error('[zoe/index] voice turn failed:', (e as Error)?.message));
});

// Image / document intake (Zaal DM only): download the file, then point ZOE at it.
// ZOE's Read tool already views images + PDFs (vision), so no brain-input change -
// the turn just references the saved path and ZOE Reads it.
bot.on(['message:photo', 'message:document'], async (ctx) => {
  if (ctx.chat.type !== 'private' || !isFromZaal(ctx)) return;
  const chatId = ctx.chat.id;
  const caption = ctx.message.caption ?? '';
  let fileId: string | undefined;
  let label = 'file';
  let preferName: string | undefined;
  if (ctx.message.photo?.length) {
    fileId = ctx.message.photo[ctx.message.photo.length - 1].file_id; // largest size
    label = 'image';
  } else if (ctx.message.document) {
    fileId = ctx.message.document.file_id;
    preferName = ctx.message.document.file_name;
    label = preferName || 'document';
  }
  if (!fileId) return;
  let savedPath: string;
  try {
    savedPath = await downloadTelegramFile(token, fileId, join(ZOE_PATHS.home, 'inbox'), preferName);
  } catch (err) {
    await ctx.reply(`Could not fetch that ${label} - ${sanitizeErrorForUser(err, { log: true })}`).catch(logSwallowed('reply'));
    return;
  }

  // Ingest inbound media into vault at inbox/-/ with pre-commit secret & PII screening
  let mimeType = 'application/octet-stream';
  if (ctx.message.photo?.length) {
    mimeType = 'image/jpeg';
  } else if (ctx.message.document?.mime_type) {
    mimeType = ctx.message.document.mime_type;
  }

  let vaultMediaSaved = false;
  try {
    const buffer = await fs.readFile(savedPath);
    const mediaResult = await processInboundMedia({
      filename: preferName || basename(savedPath),
      mimeType,
      buffer,
      caption,
    });

    if (!mediaResult.ok) {
      await ctx.reply(mediaResult.message).catch(logSwallowed('reply'));
      return;
    }

    if (mediaResult.savedPath) {
      const vaultDir = process.env.VAULT_DIR ?? join(homedir(), 'zao-vault');
      savedPath = join(vaultDir, mediaResult.savedPath);
      vaultMediaSaved = true;
    }
  } catch (err) {
    console.error('[zoe/index] inbound-media vault ingest error:', (err as Error)?.message);
  }

  // FEATURE 2: FILE/PHOTO/LINK AUTO-ROUTE
  // Classify the intent based on caption + media type, then log and reply
  const hasPhoto = !!ctx.message.photo;
  const hasFile = !!ctx.message.document;
  const hasUrl = /https?:\/\/\S+/i.test(caption);

  let autoRouteGuess = '';
  if (hasPhoto || hasFile || hasUrl) {
    const intent = await classifyIntent(caption, hasFile, hasPhoto, hasUrl);
    autoRouteGuess = `auto-routed: ${intent} - `;
    try {
      const guess = `[classify:${intent}] ${caption || label}`;
      await pushRecent(
        { from: 'zaal', text: guess, sender: 'auto-classify-media' },
        String(chatId),
      ).catch((e) => console.error('[zoe/index] auto-classify log failed:', (e as Error)?.message));
    } catch {
      // best-effort
    }
  }

  const vaultNote = vaultMediaSaved ? ` (vault: \`${basename(savedPath)}\`)` : '';
  await ctx.reply(`Got the ${label === 'image' ? 'image' : `file (${label})`}${vaultNote} - ${autoRouteGuess}looking at it...`).catch(logSwallowed('reply'));
  const note = caption ? `${caption}\n\n` : '';
  const turnText = `${note}[Zaal sent ${label === 'image' ? 'an image' : `a file named ${label}`}, saved at ${savedPath}. Use the Read tool to view it, then respond to ${caption ? 'the message above' : 'what it contains'}.]`;
  enqueueTurn(chatId, () => handlePrivateMessage(ctx, turnText), {
    onDeferred: () => {
      ctx.reply("Got that - finishing what I'm on, then I'll pick it up.").catch(logSwallowed('reply'));
    },
  }).catch((e) => console.error('[zoe/index] media turn failed:', (e as Error)?.message));
});

const memberDmLimiter = newMemberDmLimiter();
const recallCarry = newRecallCarry();
const BACKGROUND_RECALL_MS = backgroundRecallMs(process.env.ZOE_RECALL_BACKGROUND_MS);

/**
 * A member's DM turn (member-dm.ts). Deliberately NOT dispatchConcierge: that
 * function is the shared turn path for every scope. This one is talk-only
 * (scope-lock.ts: no tools, fresh empty dir per turn) and keeps only the
 * reply text.
 */
async function handleMemberDm(ctx: Context, text: string): Promise<void> {
  if (!ctx.chat || !ctx.from) return;
  const chatId = ctx.chat.id;
  let name = ctx.from.first_name || ctx.from.username || 'a member';
  // People list (people.ts, ZOE_PEOPLE_LOG=1, default off). A message that is
  // only "call me X" gets a thanks and no model turn.
  let nameAsk = '';
  if (peopleLogEnabled()) {
    const seen = await recordPersonTurn({ platform: 'telegram', id: ctx.from.id, handle: name, text });
    if (seen?.nameOnlyReply) {
      await ctx.reply(seen.nameOnlyReply).catch(logSwallowed('reply'));
      featureRan('people-log', 'telegram name');
      return;
    }
    if (seen) {
      name = seen.label;
      nameAsk = seen.askSuffix;
      featureRan('people-log', 'telegram');
    }
  }
  const progress = startProgressNarration(ctx, chatId, { first: null });
  try {
    const outcome = await runMemberDmTurn(
      {
        buildBlocks: (scope) => buildMemoryBlocks(scope, `DM with ${name}`),
        runTurn: async (blocks, message, senderLabel) => {
          const r = await runConciergeTurn({
            message,
            blocks,
            senderLabel,
            model: ZOE_QUICK_MODEL,
            conversational: true,
            // talk-only: concierge.ts runs it in a fresh empty dir and removes
            // it after, so workspace_dir is never used for this turn.
            toolPolicy: 'none',
            context: { zaal_tg_id: zaalId, workspace_dir: repoDir, current_date: currentDateString() },
          });
          return { reply: r.reply };
        },
        remember: (turn, scope) => pushRecent(turn, scope),
        reply: async (answer) => {
          // The name question rides on a real answer only, never on the limit or empty line.
          const asks = !!nameAsk && answer !== MEMBER_DM_LIMIT_LINE && answer !== MEMBER_DM_EMPTY_LINE;
          const out = asks ? answer + nameAsk : answer;
          if (!(await progress.deliver(out))) await replyChunked(ctx, out);
          if (asks && ctx.from) await markAsked('telegram', ctx.from.id);
        },
      },
      { userId: ctx.from.id, name, text, nowMs: Date.now(), limiter: memberDmLimiter, perHour: memberDmPerHour() },
    );
    if (outcome === 'answered') featureRan('member-dm', `user ${ctx.from.id}`);
  } catch (err) {
    console.error('[zoe/index] member DM failed:', err instanceof Error ? err.message : String(err));
    await ctx.reply("Something went wrong on my side. Try again in a bit.").catch(logSwallowed('reply'));
  } finally {
    progress.stop();
  }
}

async function handlePrivateMessage(ctx: Context, text: string, brandContext?: string): Promise<void> {
  // Track activity for inactivity detection (best-effort: never blocks the handler).
  touchLastSeen().catch(() => {});
  // Pending-approval interception (doc 759 keystone). If ZOE is waiting on a
  // y/n for this chat, route the reply to the resolver. Ambiguous messages
  // (not-an-approval) fall through to normal handling and leave the pending
  // item in place — it auto-expires via TTL.
  //
  // Command-prefixed messages (plan:/note:/nudge) are exempt (H1): they always
  // reach their handler even while a pending is armed. The pending stays in
  // place, so a later free-form DM still resolves it.
  // ZAAL BOTZ group turns come through here too. Only a private chat may see,
  // and so use up, a waiting reflection or approval (ORD-2528).
  const pending = pendingForChat(ctx.chat?.type, getPending('private'));
  if (pending) {
    if (pending.kind === 'await-reflection') {
      // The next free-form DM is Zaal's reflection answer — UNLESS it's a
      // command (plan:/note:/nudge toggle) OR an agent-worthy request. A
      // command is not a reflection answer; neither is "research X and draft
      // Y" (that's a job to dispatch). Let those fall through to normal
      // handling and leave the reflection pending armed (it auto-expires via
      // TTL). Fixes doc 770 H1 (a `plan:` in the reflection window was
      // swallowed) and the auto-decompose swallow (an agent request sent while
      // an unanswered reflection was pending got logged as a reflection answer
      // instead of spawning agents). A plain question (looksLikeQuestion) also
      // falls through and leaves the pending armed.
      if (!isZoeCommand(text) && !shouldDecompose(text) && !looksLikeQuestion(text)) {
        await clearPending('private');
        await handleReflectionAnswer(ctx, text);
        return;
      }
    } else {
      const reply = parseApprovalReply(text);
      if (reply.decision !== 'not-an-approval') {
        await resolvePendingApproval(ctx, pending, reply);
        return;
      }
      // reflexion with outstanding voice-note requests: a free-form (non-y/n)
      // reply is Zaal's clarification — re-run reflexion with it as the
      // transcript (typed clarification stands in for an audio voice note).
      if (pending.kind === 'reflexion' && pending.hasVoiceNoteRequests && text.trim().length > 10) {
        await clearPending('private');
        await runReflexionFlow(ctx, pending.answers, text);
        return;
      }
    }
  }

  // X desk (ZOE_X_DESK=1): a DM carrying an x.com / twitter.com post link gets
  // three reply drafts. Placed AFTER the pending block so a waiting answer
  // (reflection, approval, reflexion) always wins, and skipped while a pending
  // item is still armed or an "Add a why" reply is expected, so a link typed as
  // that answer reaches it. Ahead of delegation, decompose, the DM build
  // classifier and the concierge, any of which would otherwise claim
  // "<link> reply to this" (first-handler-wins.md).
  const dmChatId = ctx.chat?.id;
  if (dmChatId !== undefined) {
    const xLink = claimXLink(text, {
      // getPending returns undefined (not null) when nothing is armed.
      pendingArmed: Boolean(getPending('private')),
      whyArmed: pendingWhyReplies.has(dmChatId),
    });
    if (xLink) {
      await ctx.reply('Reading the post and drafting 3 replies...');
      try {
        await sendXDeskCard(dmChatId, xLink);
      } catch (e) {
        console.error('[zoe/x-desk] failed:', (e as Error)?.message);
        await ctx.reply('The X desk hit an error drafting that one. Send the link again in a minute.');
      }
      return;
    }
    // Self-upgrade intake (ZOE_SELF_UPGRADE=1, self-upgrade.ts, doc 2652): a
    // GitHub repo link is queued as a `resource` for a fit check against live
    // code. Same gate shape as the X desk: pending answers and an expected
    // "Add a why" reply win. The work loop runs it; the result is a doc + PR.
    const resource = claimResourceLink(text, {
      pendingArmed: Boolean(getPending('private')),
      whyArmed: pendingWhyReplies.has(dmChatId),
    });
    if (resource && !(await hasPrivateRepoLink(text))) {
      // Stage 2 dedupe (doc 2652). Both reads fail open: an unreadable queue or
      // library queues the link rather than dropping it.
      const decision = resourceDecision(resource, {
        queuedInputs: await queuedInputs('resource').catch(() => []),
        docs: await findDocsMatching(join(repoDir, 'research'), repoMentionTest(resource)).catch(() => []),
        recheck: isRecheck(text),
      });
      if (decision.kind === 'queued') {
        await ctx.reply(`${resource.owner}/${resource.repo} is already in the work queue for a fit check. Nothing added.`);
        featureRan('self-upgrade-dedupe', `queued ${resource.owner}/${resource.repo}`);
        return;
      }
      if (decision.kind === 'researched') {
        await ctx.reply(
          `Already covered: ${decision.docs.map((d) => `research/${d}`).join(', ')}. Send "recheck ${resource.url}" for a fresh fit check against today's code.`,
        );
        featureRan('self-upgrade-dedupe', `researched ${resource.owner}/${resource.repo}`);
        return;
      }
      await enqueueWork(resourceInput(resource), { chatId: dmChatId }, 'resource');
      const depth = await queueDepth().catch(() => 0);
      await ctx.reply(
        `Queued ${resource.owner}/${resource.repo} for a self-upgrade fit check: what we would EXTEND, build NEW, or SKIP, checked against our live code. It lands as a private research note (${depth} in the work queue, at most ${selfUpgradeDailyCap()} resources a day).`,
      );
      featureRan('self-upgrade-intake', `${resource.owner}/${resource.repo}`);
      return;
    }
  }

  // Hourly nudge toggle. Accepts "nudges" and the legacy "tips" phrasing.
  const nudgeToggle = /^(stop|pause|disable)\s+(nudges?|tips?)$/i.exec(text.trim())
    ? 'off'
    : /^(start|resume|enable)\s+(nudges?|tips?)$/i.exec(text.trim())
      ? 'on'
      : null;
  if (nudgeToggle === 'off') {
    await disableNudges();
    await ctx.reply('Hourly nudges paused. Send "start nudges" to resume.');
    return;
  }
  if (nudgeToggle === 'on') {
    await enableNudges();
    const status = await nudgesEnabled();
    await ctx.reply(status ? 'Hourly nudges on.' : 'Nudge toggle failed - check logs.');
    return;
  }

  // Close a cowork tracker task straight from TG: "/done 123", "done #123",
  // optional note after a dash ("done 123 - shipped in PR #99"). Same
  // markDone() the control plane uses; fails soft with a clear message when
  // the cowork API creds (COWORK_API_URL + COWORK_BOT_TOKEN) are missing.
  const doneCmd = /^\/?done\s+#?([\w-]+)(?:\s*[-:]\s*(.+))?$/i.exec(text.trim());
  if (doneCmd) {
    const r = await markDone(doneCmd[1], doneCmd[2] ?? 'closed by Zaal via ZOE');
    await ctx.reply(
      r.ok
        ? `Task ${doneCmd[1]} marked done.`
        : `Could not mark ${doneCmd[1]} done: ${'error' in r && r.error ? r.error : 'cowork API not configured'}`,
    );
    return;
  }

  // Update task status from TG: "/task 123 blocked - waiting on X",
  // "task 123 in_progress", "/task #123 todo", etc.
  // Supports status: blocked, todo, in_progress (maps to WIP), done
  // Optional note after dash or colon. Fails soft like doneCmd.
  const taskStatusCmd = /^\/?task\s+#?([\w-]+)\s+(blocked|todo|in_progress|done)(?:\s*[-:]\s*(.+))?$/i.exec(text.trim());
  if (taskStatusCmd) {
    const [, id, statusStr, noteText] = taskStatusCmd;
    const statusMap: Record<string, TaskStatus> = {
      blocked: 'BLOCKED',
      todo: 'TODO',
      in_progress: 'WIP',
      done: 'DONE',
    };
    const mappedStatus = statusMap[statusStr.toLowerCase()];
    const notes = noteText ? noteText.trim() : undefined;
    const r = await updateItem(id, { status: mappedStatus, notes });
    await ctx.reply(
      r.ok
        ? `Task ${id} status updated to ${statusStr.toLowerCase()}.${notes ? ` Note: ${notes}` : ''}`
        : `Could not update ${id}: ${'error' in r && r.error ? r.error : 'cowork API not configured'}`,
    );
    return;
  }

  // List all open team tasks: "/tasks" or "tasks"
  const tasksCmd = /^\/?tasks\s*$/i.exec(text.trim());
  if (tasksCmd) {
    try {
      const tasks = await getOpenTeamTasks();
      const formatted = formatTeamTasks(tasks);
      await replyChunked(ctx, formatted);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[zoe/index] tasks list failed:', msg);
      await ctx.reply(`Could not fetch tasks: ${msg.slice(0, 100)}`);
    }
    return;
  }

  // doc 796 — phantom-thread undo. "untrack th-... th-..." deletes mis-extracted
  // commitment threads so ZOE never nudges on something Zaal never committed to.
  const untrackMatch = /^untrack\s+(.+)$/i.exec(text.trim());
  if (untrackMatch) {
    const ids = untrackMatch[1].match(/th-[\w-]+/gi) ?? [];
    let removed = 0;
    for (const id of ids) {
      if (await deleteThread(id)) removed += 1;
    }
    await ctx.reply(
      removed > 0
        ? `Untracked ${removed} thread${removed === 1 ? '' : 's'}. I won't nudge on those.`
        : 'No matching threads to untrack.',
    );
    return;
  }

  // doc 796 — a reply after a proactive nudge acks the latest push, so the
  // unacked self-throttle stays honest (an answered ping isn't "ignored").
  // Best-effort; the concierge still handles the content (e.g. "done with X"
  // emits a resolve thread_op).
  await ackPush().catch(() => {});
  if (attentionEnabled()) void recordTap('reply');

  // Note: capture path
  const noteMatch = NOTE_PREFIX.exec(text);
  if (noteMatch) {
    try {
      const count = await appendClaudeNote(noteMatch[2]);
      await ctx.reply(
        `Saved. ${count} note${count === 1 ? '' : 's'} pending for next Claude Code session.`,
      );
      console.log(`[zoe/index] note saved (#${count}): ${noteMatch[2].slice(0, 80)}`);
    } catch (err) {
      console.error('[zoe/index] note save failed:', err);
      await ctx.reply(`(note save failed - ${sanitizeErrorForUser(err)})`);
    }
    return;
  }

  // Work-loop enqueue: `queue: <topic>` adds a research topic ZOE works
  // autonomously (research-only, capped) and lands as a doc PR.
  const queueMatch = QUEUE_PREFIX.exec(text);
  if (queueMatch) {
    const item = await enqueueWork(queueMatch[1]);
    const depth = await queueDepth();
    await ctx
      .reply(`Queued #${depth} for the work-loop: "${item.input.slice(0, 80)}". On it now.`)
      .catch(() => {});
    void runWorkTick({
      sendToZaal: (t: string) => sendToZaalRouted(routingDeps, t, { kind: 'status' }),
      sendToChat: (chatId: number, threadId: number | undefined, t: string) =>
        bot.api.sendMessage(chatId, t, threadId ? { message_thread_id: threadId } : {}),
      defaultResearchTarget: researchTopicTarget(),
      zaalTgId: zaalId,
      repoDir,
      currentDate: currentDateString(),
    }).catch((e) => console.error('[zoe/index] work-loop kick failed:', (e as Error).message));
    return;
  }

  // Which command this is, decided ONCE by COMMAND_TABLE rather than by four
  // independent regex tests whose relative order was only implied by where they
  // happen to sit in this file. The branches below still run in the same order;
  // the difference is that the order is now declared in commands.ts and asserted
  // by a test, instead of being a property of line numbers in a 3700-line file.
  const command = classifyCommand(text);

  // Hyperfocus guard: `/focus` or `/focus on` enables focus mode.
  if (command === 'focus-on') {
    await startFocus();
    await ctx.reply('Focus mode ON. Non-urgent pings will queue until you send /focus off.');
    return;
  }

  // Hyperfocus guard: `/focus off` disables focus mode and sends queued digest.
  if (command === 'focus-off') {
    const queuedPings = await endFocus();
    const digest = buildFocusDigest(queuedPings);
    await ctx.reply('Focus mode OFF.\n\n' + digest);
    return;
  }

  // Session checkpoint: `/checkpoint <note>` saves a breadcrumb.
  const checkpointMatch = CHECKPOINT_PREFIX.exec(text);
  if (checkpointMatch) {
    if (!ctx.chatId) return;
    const chatId = ctx.chatId.toString();
    await saveCheckpoint(chatId, checkpointMatch[1]);
    await ctx.reply(`Checkpoint saved: "${checkpointMatch[1].slice(0, 60)}${checkpointMatch[1].length > 60 ? '...' : ''}"`);
    return;
  }

  // Trust audit: `/audit` scans for fallen tasks/captures.
  if (command === 'audit') {
    if (!ctx.chatId) return;
    const progress = startProgressNarration(ctx, ctx.chatId, { first: 'Running audit...' });
    try {
      const report = await runAudit([], Date.now());
      const formatted = formatAuditForTelegram(report);
      progress.stop();
      await replyChunked(ctx, formatted);
    } catch (err) {
      progress.stop();
      console.error('[zoe/index] audit failed:', err);
      await ctx.reply(`Audit failed: ${sanitizeErrorForUser(err)}`);
    }
    return;
  }

  // Budget status: `/budget` shows today's spend and remaining headroom.
  if (command === 'budget') {
    const detailed = text.toLowerCase().includes('detailed');
    try {
      const budgetText = formatSpendStatus(detailed);
      await ctx.reply(budgetText);
    } catch (err) {
      console.error('[zoe/index] budget lookup failed:', err);
      await ctx.reply(`Budget lookup failed: ${sanitizeErrorForUser(err)}`);
    }
    return;
  }

  // Goal decomposition + dispatch: opt-in `plan:`/`decompose:` prefix.
  const planMatch = PLAN_PREFIX.exec(text);
  if (planMatch) {
    await handlePlanCommand(ctx, planMatch[2]);
    return;
  }

  // Efficiency (doc 863): agent-worthy DMs auto-route to the decompose+approve
  // flow so Zaal never has to remember the `plan:` prefix. ZOE proposes a plan
  // and ASKS y/n - no agent spends until he approves. Plain questions + short
  // messages stay inline (shouldDecompose filters them). We never clobber a
  // waiting y/n approval (plan/learn/reflexion/bonfire), but an unanswered
  // evening reflection IS superseded - a fresh agent request means Zaal moved
  // on, so we clear it and dispatch rather than swallow the request.
  // Active agent delegation: natural-language delegation in DMs
  // ("look into X", "investigate Y", "draft a brief on Z").
  const delegation = detectDelegationIntent(text);
  if (
    delegation.isDelegated &&
    delegationAllowed({ fromId: ctx.from?.id, zaalId, chatType: ctx.chat?.type }) &&
    !(await hasPrivateRepoLink(text))
  ) {
    await dispatchDelegatedTask(delegation.cleanTask, delegation.kind, {
      sendAck: (ack: string) => ctx.reply(ack).catch(logSwallowed('reply')),
      workDeps: {
        sendToZaal: (t: string) => sendToZaalRouted(routingDeps, t, { kind: 'status' }),
        sendToChat: (chatId: number, threadId: number | undefined, t: string) =>
          bot.api.sendMessage(chatId, t, threadId ? { message_thread_id: threadId } : {}),
        defaultResearchTarget: researchTopicTarget(),
        zaalTgId: zaalId,
        repoDir,
        currentDate: currentDateString(),
      },
    });
    return;
  }

  if (shouldDecompose(text)) {
    const blocking = getPending('private');
    if (!blocking || blocking.kind === 'await-reflection') {
      if (pendingForChat(ctx.chat?.type, blocking)) await clearPending('private');
      await handlePlanCommand(ctx, text, { autoDetected: true });
      return;
    }
  }

  await dispatchConcierge(ctx, text, 'private', 'Zaal', brandContext);
}

async function handleGroupMessage(
  ctx: Context,
  text: string,
  scope: ChatScope,
): Promise<void> {
  const label = senderLabel(ctx);
  // In groups we keep the special "note:" capture path Zaal-only.
  const noteMatch = NOTE_PREFIX.exec(text);
  if (noteMatch && isFromZaal(ctx)) {
    try {
      const count = await appendClaudeNote(noteMatch[2]);
      await ctx.reply(
        `Saved. ${count} note${count === 1 ? '' : 's'} pending for next Claude Code session.`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await ctx.reply(`(note save failed - ${msg.slice(0, 200)})`);
    }
    return;
  }

  // Group assistant escalation: when a group member asks ZOE to tell/notify/ask Zaal
  if (!isFromZaal(ctx)) {
    const escalation = detectGroupEscalation(text);
    if (escalation.isEscalation && escalation.note) {
      const chatTitle = ctx.chat && 'title' in ctx.chat ? (ctx.chat.title ?? scope) : scope;
      const header = `[Group Message - ${chatTitle}]\nFrom: ${label}\n`;
      // Telegram rejects messages over 4096 chars, and a rejected DM means Zaal
      // gets nothing. Cut long notes and point at the group for the rest.
      // The cut-off suffix carries the group title (up to 128 chars), so size it
      // first; a flat allowance let a long title push the DM past 4096.
      const suffix = `\n(cut here, full text in ${chatTitle})`;
      const room = 4000 - header.length - 2; // 2 for the quotes around the note
      const note =
        escalation.note.length > room
          ? `${escalation.note.slice(0, Math.max(0, room - suffix.length))}${suffix}`
          : escalation.note;
      // Hard cap as a last line of defence, whatever header and label hold.
      const dmNotice = `${header}"${note}"`.slice(0, 4096);
      await bot.api.sendMessage(zaalId, dmNotice).catch((err) => {
        console.error('[zoe/index] failed to send group escalation DM to Zaal:', err);
      });
      // Remember the relay in the group and in Zaal's DM. This path returns
      // before dispatchConcierge, so without these ZOE cannot answer a
      // follow-up about the message in either place (doc 2570).
      await pushRecent({ from: 'other', text, sender: label }, scope).catch((e) =>
        console.error('[zoe/index] escalation group log failed:', (e as Error)?.message),
      );
      await pushRecent({ from: 'zoe', text: dmNotice }, 'private').catch((e) =>
        console.error('[zoe/index] escalation DM log failed:', (e as Error)?.message),
      );
      await applyTaskOps([
        {
          op: 'add',
          task: {
            title: `[Group ${chatTitle}] ${label}: ${escalation.note.slice(0, 60)}`,
            description: `Group escalation from ${label} (ID: ${ctx.from?.id}) in ${chatTitle}: "${escalation.note}"`,
            priority: 'high',
            status: 'pending',
            source: 'group-escalation',
            notes: [`Received in ${chatTitle} from ${label}`],
          },
        },
      ]).catch((err) => console.error('[zoe/index] failed to mirror escalation to tasks:', err));

      await ctx.reply(`Noted. I have passed this message directly to Zaal's priority inbox.`, {
        reply_parameters: ctx.message?.message_id ? { message_id: ctx.message.message_id } : undefined,
      });
      console.log(`[zoe/index] group escalation from ${label} in ${chatTitle} delivered to Zaal: "${escalation.note}"`);
      return;
    }
  }

  // Hand over the message this one replies to: the gate above drops every untagged
  // message, so another member's words are nowhere in ZOE's memory (30 Dec 2026).
  const replied = ctx.message?.reply_to_message;
  const quoted = replied?.text ?? replied?.caption;
  const author = replied?.from?.id === botIdHolder.value ? 'ZOE (you)' : (replied?.from?.first_name ?? 'a member');
  await dispatchConcierge(ctx, quoted ? wrapGroupQuotedReply(quoted, author, text) : text, scope, label);
}

// A concierge turn can take 60s+ on Opus. Telegram clears the typing
// indicator after ~5s, so without this the user stares at silence and
// assumes the bot is dead. We refresh the typing action every 4s and narrate
// progress with up to two text pings as the turn drags on (doc 872).
const ACK_THRESHOLD_MS = 6000;
const TYPING_REFRESH_MS = 4000;
// Second, "still on it" narration ping for genuinely long turns. Keeps Zaal
// informed without being chatty - capped at these two pings total.
const SECOND_NARRATION_MS = 28000;

interface ProgressHandle {
  stop: () => void;
  /**
   * Put the final answer on screen through the thinking spinner. Resolves true
   * when the spinner placeholder was edited into the answer; false when the
   * caller must send it (spinner off, turn was fast, or answer too long).
   */
  deliver: (text: string) => Promise<boolean>;
}

/**
 * Keep the typing indicator alive and narrate progress on a slow turn:
 * one ack at ACK_THRESHOLD_MS, one "still on it" at SECOND_NARRATION_MS.
 * Returns a handle whose stop() clears the timers (call it once the reply is
 * sent). doc 872 progress narration; replaces the old single-ack pattern.
 *
 * With ZOE_THINKING_SPINNER=1 a slow turn also gets one in-chat "thinking |"
 * line that cycles and is then edited into the answer (thinking-spinner.ts).
 * The text acks are skipped while the spinner runs: an ack sent after the
 * placeholder would sit BELOW it, and the answer would land above the ack.
 */
function startProgressNarration(
  ctx: Context,
  chatId: number,
  messages: { first: string | null; second?: string },
): ProgressHandle {
  // Thread the typing action into the forum topic the message came from. A bare
  // sendChatAction(chatId) in a forum group shows "typing" in the General topic
  // only, so a member asking in any other topic saw no sign of life at all.
  const threadOpt = ctx.msg?.is_topic_message ? { message_thread_id: ctx.msg.message_thread_id } : {};
  const sendTyping = (): void => {
    ctx.api.sendChatAction(chatId, 'typing', threadOpt).catch(logSwallowed('sendChatAction'));
  };
  sendTyping();
  const typingInterval = setInterval(sendTyping, TYPING_REFRESH_MS);

  // Groups get no progress notes or placeholder (group-reply-guard.ts): the reply cap counts real sends.
  const noteable = progressMessagesAllowed(ctx.chat?.type);
  const spinnerOn = noteable && thinkingSpinnerEnabled();
  const replyTo = ctx.chat?.type !== 'private' && ctx.msg?.message_id ? { message_id: ctx.msg.message_id } : undefined;
  const spinner = spinnerOn
    ? startThinkingSpinner({
        send: async (text) => {
          const m = await ctx.reply(text, replyTo ? { reply_parameters: replyTo } : {});
          return m.message_id;
        },
        edit: async (id, text) => {
          await ctx.api.editMessageText(chatId, id, text);
        },
        remove: async (id) => {
          await ctx.api.deleteMessage(chatId, id);
        },
      })
    : NO_SPINNER;

  // Conversational turns pass first=null: no "working on it" filler (ack-theater).
  // The native typing indicator still runs; a genuinely long turn can still emit
  // the honest `second` ping. Work turns keep both. (zoe-conversational spec).
  const firstAck =
    noteable && messages.first && !spinnerOn
      ? setTimeout(() => {
          ctx.reply(messages.first as string).catch(logSwallowed('reply'));
        }, ACK_THRESHOLD_MS)
      : null;
  const secondAck =
    noteable && messages.second && !spinnerOn
      ? setTimeout(() => {
          ctx.reply(messages.second as string).catch(logSwallowed('reply'));
        }, SECOND_NARRATION_MS)
      : null;
  const clearNarration = (): void => {
    clearInterval(typingInterval);
    if (firstAck) clearTimeout(firstAck);
    if (secondAck) clearTimeout(secondAck);
  };
  return {
    stop: () => {
      clearNarration();
      spinner.stop().catch(() => {});
    },
    deliver: async (text) => {
      clearNarration();
      return spinner.deliver(text).catch(() => false);
    },
  };
}

/**
 * Run one DM build and narrate every phase back into the same chat.
 *
 * The narrator already exposed EIGHT hooks - coder start/done, critic
 * start/done, retry, escalate, fail, PR. #2956 wired three of them, which is why
 * a build went quiet after "on it" and only spoke again at the end. A silent
 * three-minute gap is indistinguishable from a hang, and the natural response to
 * a hang is to send the request again - which is how you get two builds.
 *
 * So: every hook reports. Retries especially, because a retry is the single most
 * reassuring thing to see - it means the critic caught something and the loop is
 * working, not that it is stuck.
 */
async function startDmBuild(chatId: number, task: string, reason: string): Promise<void> {
  beginBuild(chatId, task);

  // ONE message that updates, not six that pile up. Found by reading the
  // Telegram Bot API changelog: ZOE only ever edited messages inside button
  // callbacks and had never held a message id across a long operation, so a
  // single build emitted start / coded / critic / retry / PR as separate blocks -
  // a screenful on a phone to find the one line that matters.
  const live = new LiveStatus({
    send: async (text, markup) => {
      const m = await bot.api
        .sendMessage(chatId, text, markup ? { reply_markup: markup as never } : {})
        .catch(() => null);
      return m?.message_id ?? null;
    },
    edit: async (messageId, text, markup) => {
      await bot.api.editMessageText(chatId, messageId, text, {
        ...(markup ? { reply_markup: markup as never } : {}),
      });
    },
  });

  const startedAt = Date.now();
  const history: string[] = [];
  const show = (phase: string, opts: { done?: boolean; force?: boolean } = {}) =>
    live.render(
      renderBuildStatus({
        task,
        phase,
        history,
        elapsedSec: Math.round((Date.now() - startedAt) / 1000),
        done: opts.done,
      }),
      opts.done ? undefined : runningKeyboard(),
      opts.force ?? opts.done,
    );

  await show(`Building (${reason})`);

  void dispatchHermesRun(
    {
      triggered_by_telegram_id: zaalId,
      triggered_in_chat_id: chatId,
      issue_text: task,
      shouldCancel: () => isCancelRequested(chatId),
    },
    {
      onCoderStart: async (runId, attempt, max) => {
        setRunId(chatId, runId);
        setPhase(chatId, `coding (attempt ${attempt}/${max})`);
        await show(`Coding - attempt ${attempt}/${max}`);
      },
      onCoderDone: async (_id, _attempt, filesChanged) => {
        setPhase(chatId, 'coded, awaiting critic');
        const n = filesChanged.length;
        history.push(`wrote ${n} file${n === 1 ? '' : 's'}: ${filesChanged.slice(0, 3).join(', ')}`);
        await show('Critic reviewing');
      },
      onCriticStart: async () => {
        setPhase(chatId, 'critic reviewing');
        await show('Critic reviewing');
      },
      onCriticDone: async (_id, score) => {
        setPhase(chatId, `critic scored ${score}/10`);
        history.push(`critic scored ${score}/10`);
        await show(`Critic scored ${score}/10`);
      },
      // A retry is GOOD news - the critic caught something and the loop works.
      // Said plainly, or it reads as failure.
      onRetry: async (_id, nextAttempt, feedback) => {
        setPhase(chatId, `retrying (attempt ${nextAttempt})`);
        history.push(`retry ${nextAttempt}: ${feedback.slice(0, 90)}`);
        await show(`Critic pushed back - going again (attempt ${nextAttempt})`);
      },
      onPrOpened: async (_id, prNumber, prUrl, score) => {
        const followUp = takeFollowUp(chatId);
        endBuild(chatId);
        await live.flush();
        history.push(`PR #${prNumber} opened`);
        await live.render(
          renderBuildStatus({
            task,
            phase: `Built it: PR #${prNumber} (critic ${score}/10) - yours to merge`,
            history,
            elapsedSec: Math.round((Date.now() - startedAt) / 1000),
            done: true,
          }),
          doneKeyboard(prUrl),
          true,
        );
        if (followUp) await runQueuedFollowUp(chatId, followUp);
      },
      onEscalated: async (_id, escalateReason) => {
        const followUp = takeFollowUp(chatId);
        endBuild(chatId);
        await live.flush();
        await show(`Stopped - needs your eyes: ${escalateReason.slice(0, 180)}`, { done: true });
        if (followUp) await runQueuedFollowUp(chatId, followUp);
      },
      onFailed: async (_id, failReason) => {
        const cancelled = failReason.includes('cancelled');
        const followUp = takeFollowUp(chatId);
        endBuild(chatId);
        await live.flush();
        await show(
          cancelled ? 'Stopped. No PR opened, nothing merged.' : `Could not build it: ${failReason.slice(0, 180)}`,
          { done: true },
        );
        // A cancel makes a queued correction stale - surface it, do not run it.
        if (followUp) {
          if (cancelled) {
            await bot.api
              .sendMessage(chatId, `You had queued: "${followUp.slice(0, 140)}"\nSend it again if you still want it.`)
              .catch(() => {});
          } else {
            await runQueuedFollowUp(chatId, followUp);
          }
        }
      },
    },
  ).catch(async (e) => {
    endBuild(chatId);
    await show(`Build pipeline error: ${(e as Error).message.slice(0, 160)}`, { done: true });
  });
}

/** Run the correction Zaal queued mid-build, once the first run has ended. */
async function runQueuedFollowUp(chatId: number, text: string): Promise<void> {
  const say = (t: string) => bot.api.sendMessage(chatId, t).catch(logSwallowed('sendMessage'));
  const intent = detectBuildIntent(text);
  if (!intent.build || !intent.task) {
    // It was a comment, not a build. Say so plainly rather than silently
    // dropping it - a swallowed message is how trust in the surface dies.
    await say(`Your follow-up did not read as a build (${intent.reason}), so I left it:\n"${text.slice(0, 160)}"`);
    return;
  }
  await say(`Now the follow-up: "${intent.task.slice(0, 140)}"`);
  await startDmBuild(chatId, intent.task, intent.reason);
}

async function dispatchConcierge(
  ctx: Context,
  text: string,
  scope: ChatScope,
  label: string,
  brandContext?: string,
): Promise<void> {
  if (!ctx.chat) return;
  const chatId = ctx.chat.id;

  // The private scope is Zaal's alone. Every caller already gates on that; this
  // is the second lock, so a new entry point that forgets its gate still cannot
  // open the private scope to anyone else (first-handler-wins.md rule 2).
  if (!privateScopeAllowed(scope, isFromZaal(ctx))) {
    console.error(`[zoe/index] refused private concierge scope for non-owner ${ctx.from?.id ?? '?'}`);
    await ownerOnly(ctx);
    return;
  }

  // BUILD FROM THE DM, AND BE ABLE TO TALK TO IT WHILE IT RUNS.
  //
  // #2956 wired the DM to the coder (a 1 -> ~4: you can start a build and get a
  // PR link). This adds the part that makes it a conversation rather than a
  // fire-and-forget button: real phase-by-phase progress, "stop", and a
  // correction that queues instead of starting a competing second build.
  //
  // Flag-gated (ZOE_DM_BUILD=1, default OFF). PR-only is what makes auto-
  // dispatch safe: the pipeline opens a PR, a human merges (agent-loops rule 8).
  // "reply <id> <your words>" - the syntax every bus message tells him to type.
  //
  // Until now nothing parsed it, so typing it fell through to the concierge and
  // was answered as ordinary chat. bus-bridge.ts has had parseBusReply() for
  // exactly this and was left deliberately unwired; this is that wiring step.
  //
  // Capture-quality why reply (card b8cba711): Zaal just tapped "Add a why" on a
  // bare capture, so this DM text IS the why. Checked FIRST in the private scope
  // - the pending state is explicit, set only by that tap, and cleared here
  // (first-handler-wins: a claiming branch must name exactly what it claims).
  if (scope === 'private') {
    const whyKey = pendingWhyReplies.get(chatId);
    if (whyKey) {
      pendingWhyReplies.delete(chatId);
      const held = pendingBareCaptures.get(whyKey);
      pendingBareCaptures.delete(whyKey);
      if (held) {
        held.description = text.trim();
        const n = await mirrorCapturesToTracker([held]).catch(() => 0);
        await ctx
          .reply(
            n
              ? `Boarded with why: "${held.title.slice(0, 60)}" - ${text.trim().slice(0, 80)}`
              : `Board write failed - "${held.title.slice(0, 60)}" stays in ZOE's local tasks`,
          )
          .catch(() => {});
        return;
      }
      // Held capture evaporated (restart) - fall through so the text is not lost.
    }
  }

  // Checked BEFORE the build classifier, because "reply ab12cd fix the api" must
  // be a bus reply, not a build request - the prefix is explicit and wins.
  if (scope === 'private') {
    const busReply = parseBusReply(text);
    if (busReply) {
      const res = await sendBusReply({
        to: process.env.BUS_PARTNER ?? 'coordinator',
        subject: replySubject(),
        body: busReply.text,
      });
      await ctx.reply(res.reply).catch(logSwallowed('reply'));
      if (!res.ok) {
        console.warn(`[zoe/index] bus reply not sent (${res.reason}) - text preserved in the chat`);
      }
      return;
    }
  }

  if (scope === 'private' && process.env.ZOE_DM_BUILD === '1') {
    const running = getActiveBuild(chatId);

    // A message arriving DURING a build is about that build. Treating it as a
    // fresh turn is what made mid-run corrections either start a second build or
    // disappear into the concierge while the wrong PR kept going.
    if (running) {
      if (isStopRequest(text)) {
        requestCancel(chatId);
        await ctx
          .reply(
            'Stopping after the current attempt - killing it mid-attempt would leave a ' +
              'half-written worktree and nothing to show for the tokens. No PR will open.',
          )
          .catch(() => {});
        return;
      }
      const { replaced } = queueFollowUp(chatId, text);
      await ctx
        .reply(
          `${describeActive(running)}\n\n` +
            (replaced
              ? 'Swapped your correction for this newer one - I keep only the latest, so you get one PR, not three.'
              : 'Queued that as the follow-up. It runs when this finishes.') +
            '\nSay "stop" to drop the current one instead.',
        )
        .catch(() => {});
      return;
    }

    const intent = detectBuildIntent(text);
    if (intent.build && intent.task) {
      await startDmBuild(chatId, intent.task, intent.reason);
      return;
    }
    // Declined, but borderline: offer the tap instead of making him retype the
    // whole thing with a `build:` prefix. The classifier stays stingy; the COST
    // of its stinginess drops to one button.
    if (worthOffering(text, intent.reason)) {
      const key = stashPending(text);
      await ctx
        .reply(`Want me to build that? (${intent.reason})`, { reply_markup: maybeKeyboard(key) })
        .catch(() => {});
      return;
    }
  }

  // Conversational turns (short chat, no link/plan/build) answer directly on the
  // quick model with NO "working on it" ack. Real work keeps the honest progress
  // narration + default/hard model. (zoe-conversational spec, 2026-07-16).
  const conversational = isConversationalTurn(text);
  const progress = startProgressNarration(ctx, chatId, {
    first: conversational ? null : 'Got it. Working on this one - reply incoming.',
    second: "Still on it - bigger one than it looked. Hang tight.",
  });

  try {
    // doc 869 fix: enforce ZOE's documented 50-call/day cap. Warn (alert) once
    // crossed; soft-block only if ZOE_CALL_CAP_ENFORCE=block, so the owner is
    // never silently locked out by default.
    const budget = checkAndRecordZoeCall();
    if (!budget.allowed) {
      console.error(`[zoe/index] ALERT daily LLM call cap hit (${budget.count}/${budget.cap}) — soft-blocked this turn`);
      progress.stop();
      await ctx
        .reply(`I've hit today's ${budget.cap}-call cap (set ZOE_CALL_CAP_ENFORCE=off or bump ZOE_DAILY_CALL_CAP to keep going).`)
        .catch(() => {});
      return;
    }
    if (budget.justCrossed) {
      console.error(`[zoe/index] ALERT daily LLM call cap exceeded (${budget.count}/${budget.cap}) — still answering (warn-only)`);
      // An operator note: the log line above covers a group, where members cannot act on it.
      if (scope === 'private') await ctx.reply(`Past today's ${budget.cap}-call budget (${budget.count}). Still answering, but worth a glance.`).catch(logSwallowed('reply'));
    }

    const chatTitle =
      ctx.chat && 'title' in ctx.chat ? ctx.chat.title : undefined;
    await pushRecent({ from: label === 'Zaal' ? 'zaal' : 'other', text, sender: label }, scope);

    const groupCfg = scope === 'private' ? null : await getGroupConfig(chatId);
    // Group memory read-back (group-memory.ts, #168 item 2): yesterday's
    // summary for a listed group, read here so memory.ts stays pure.
    const yesterday =
      scope === 'private' ? undefined : await readYesterdayLine(groupMemoryCfg, ZOE_PATHS.home, scope, new Date()).catch(() => undefined);
    if (yesterday) featureRan('group-memory-readback', `chat ${scope}`);
    const blocks = await buildMemoryBlocks(scope, chatTitle, groupCfg?.persona_override, yesterday);
    // doc 796 Move 2: surface live commitment threads so the concierge can
    // resolve/snooze/drop them by id (DMs with Zaal only).
    if (scope === 'private') {
      blocks.open_threads = renderOpenThreadsBlock();
      try {
        const pulse = await getCompanionPulse();
        // A pulse with no source is not presence; do not put it in the prompt
        // as if it were measured (VPS has no vault and no snapshot today).
        if (pulse.source !== 'fallback') blocks.companion_presence = renderCompanionOverview(pulse);
      } catch {
        // best-effort
      }
    }

    // Pull relevant prior context from the ZABAL knowledge graph (Bonfire) via
    // recall()/delve and inject it into the turn. DMs only + substantive
    // messages (skip "y"/"ok"/short acks). Best-effort: no-op if Bonfire
    // unconfigured or delve returns nothing; never blocks the turn.
    // EXCEPTION: skip recall if the message has a URL + research intent. Links
    // should be fetched + analyzed by research-worker, not answered from recall.
    // recall-carry.ts: the reply waits TURN_RECALL_TIMEOUT_MS; a search still
    // running after that keeps going in the background and its result is used
    // on the next message in this chat (Bonfire delves measured ~14 s).
    let recallContext: string | undefined;
    // ORD-2537: a link to a private repo never starts research by itself.
    const privateLink = await hasPrivateRepoLink(text);
    const linkResearch = wantsLinkResearch(text) && !privateLink;
    if (recallAllowedForTurn(scope, text, linkResearch)) {
      try {
        const r = await turnRecall(
          recallCarry,
          String(chatId),
          text,
          async (query, timeoutMs) => {
            const res = await recall({ query, reason: 'concierge turn context', expected_kind: 'mixed', timeoutMs });
            return res.kind === 'sdk_response' ? res.text : undefined;
          },
          { turnMs: TURN_RECALL_TIMEOUT_MS, backgroundMs: BACKGROUND_RECALL_MS },
        );
        recallContext = r.context;
        if (r.context) featureRan('recall-context', r.outcome);
      } catch (err) {
        console.warn('[zoe/index] recall failed (nbd):', (err as Error).message);
      }
    }

    const gapLog = gapLogEnabled() && blocks.chat_scope === 'private';
    const result = await runConciergeTurn({
      message: text,
      blocks,
      senderLabel: label,
      // Chat -> quick model for instant replies; real work -> selectModel picks
      // default/hard. (zoe-conversational spec).
      model: conversational ? ZOE_QUICK_MODEL : undefined,
      recallContext,
      brandContext,
      linkResearchIntent: linkResearch,
      // Conversational turns skip task/quest/thread context blocks (irrelevant overhead).
      conversational,
      // capability-gaps.ts: this call site strips the GAP line just below.
      gapLog,
      // scope-lock.ts: only Zaal's private turn gets tools; every other scope talks.
      toolPolicy: toolPolicyForScope(scope),
      context: {
        zaal_tg_id: zaalId,
        workspace_dir: repoDir,
        current_date: currentDateString(),
      },
    });

    // scope-lock.ts: outside the private scope no op the model returns is
    // applied, mirrored or summarised. Cleared here, before anything reads one.
    const droppedOps = stripOpsOutsidePrivate(result, scope);
    if (droppedOps > 0) console.log(`[zoe/index] ${droppedOps} op(s) dropped outside the private scope (${scope})`);

    // Capability gaps (ZOE_GAP_LOG=1, capability-gaps.ts): the DM prompt asks for
    // a final `GAP:` line when she had no way to do what was asked. Take it off
    // before anything below can send the reply, then keep the want. A failed
    // write must not cost him the answer.
    if (gapLog) {
      const extracted = extractGap(result.reply);
      result.reply = extracted.reply;
      if (extracted.gap) {
        try {
          if (await appendGap(extracted.gap)) featureRan('capability-gap-log', 'a gap was recorded');
        } catch (err) {
          console.error('[zoe/index] capability gap not recorded:', (err as Error).message);
        }
      }
    }

    if (result.task_ops.length > 0) {
      const { added } = await applyTaskOps(result.task_ops);
      // Mirror new captures into the Supabase tracker WITH context, so a voice/
      // forward/DM capture becomes a self-explaining grill card (not a bare title).
      // Quality gate (card b8cba711): a capture with no why/who is HELD behind a
      // one-button prompt instead of boarding silently - 5 seconds at capture
      // time beats a wasted grill round six weeks later. Local ZoeTask store is
      // untouched either way; only the board mirror is gated.
      if (added.length > 0) {
        const { ok, bare } = splitCapturesByQuality(added);
        if (ok.length > 0) {
          await mirrorCapturesToTracker(ok).catch((e) =>
            console.warn('[zoe/index] capture->tracker mirror failed (nbd):', (e as Error).message),
          );
        }
        for (const t of bare) {
          const key = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
          pendingBareCaptures.set(key, t);
          await ctx
            .reply(`"${t.title.slice(0, 100)}" has no why - board it anyway?`, {
              reply_markup: {
                inline_keyboard: [
                  [
                    { text: 'Add a why', callback_data: `capq:w:${key}` },
                    { text: 'Board it bare', callback_data: `capq:b:${key}` },
                  ],
                ],
              },
            })
            .catch(() => {});
        }
      }
    }

    if (result.quest_ops.length > 0) {
      await applyQuestOps(result.quest_ops);
    }

    // Deeper memory: persist decision ops (increment 1)
    for (const op of result.decision_ops) {
      try {
        await appendDecision({
          decision: op.decision,
          rationale: op.rationale,
          context: op.context,
        });
      } catch (err) {
        console.error('[zoe/index] decision op failed:', (err as Error).message);
      }
    }

    // Deeper memory: persist build-state ops (increment 1)
    for (const op of result.build_state_ops) {
      try {
        await appendBuildState({
          feature: op.feature,
          status: op.status,
          pr: op.pr,
          branch: op.branch,
          reason: op.reason,
        });
      } catch (err) {
        console.error('[zoe/index] build-state op failed:', (err as Error).message);
      }
    }

    // Inline op summary (doc 890): tell Zaal what state changed this turn
    // ("tasks: 2 add, 1 complete") so he sees it in the reply without /tasks.
    // Relay/CRM/thread ops already do this; task + quest ops did not.
    let taskPostscript = '';
    {
      const opLines: string[] = [];
      if (result.task_ops.length > 0) {
        const counts: Record<string, number> = {};
        for (const op of result.task_ops) counts[op.op] = (counts[op.op] ?? 0) + 1;
        opLines.push(`tasks: ${Object.entries(counts).map(([k, n]) => `${n} ${k}`).join(', ')}`);
      }
      if (result.quest_ops.length > 0) {
        const counts: Record<string, number> = {};
        for (const op of result.quest_ops) counts[op.op] = (counts[op.op] ?? 0) + 1;
        opLines.push(`quests: ${Object.entries(counts).map(([k, n]) => `${n} ${k}`).join(', ')}`);
      }
      if (opLines.length > 0) taskPostscript = '\n\n' + opLines.join(' · ');
    }

    // Cross-bot relay (Phase 2 Bonfire integration). ZOE can ask other bots
    // in Telegram groups (e.g. @zabal_bonfire_bot in ZAO Civilization) by
    // emitting bot_relay_ops in her JSON reply. v1 is fire-and-forget;
    // result summary appends to her DM reply so Zaal sees what was sent.
    let relayPostscript = '';
    if (result.bot_relay_ops && result.bot_relay_ops.length > 0) {
      try {
        const relayResults = await runBotRelayOps(
          (chatId, text) => bot.api.sendMessage(chatId, text),
          result.bot_relay_ops,
        );
        const summary = summarizeRelayResults(relayResults);
        if (summary) relayPostscript = '\n\n' + summary;
      } catch (err) {
        console.error('[zoe/index] bot relay failed:', (err as Error).message);
        relayPostscript = '\n\n(bot relay failed - check logs)';
      }
    }

    // CRM write path (doc 772). ZOE can upsert a contact + log an interaction
    // by emitting crm_ops in her JSON reply; this POSTs to the app's
    // /api/crm/interactions with the CRM_BOT_SECRET bearer. Fire-and-forget;
    // a one-line summary appends to her DM reply.
    let crmPostscript = '';
    if (result.crm_ops && result.crm_ops.length > 0) {
      try {
        const crmResults = await runCrmOps(result.crm_ops);
        const summary = summarizeCrmResults(crmResults);
        if (summary) crmPostscript = '\n\n' + summary;
      } catch (err) {
        console.error('[zoe/index] crm write failed:', (err as Error).message);
        crmPostscript = '\n\n(CRM write failed - check logs)';
      }
    }

    // Open-threads (doc 796 Move 2). ZOE opens/advances commitments Zaal makes
    // ("I'll ship X today") so a later reasoning tick can surface them at the
    // right time. Opening a thread also emits to Bonfire (cross-agent memory).
    let threadPostscript = '';
    if (result.thread_ops && result.thread_ops.length > 0) {
      try {
        const summary = await applyThreadOps(result.thread_ops);
        const line = summarizeThreadOps(summary);
        if (line) threadPostscript = '\n\n' + line;
      } catch (err) {
        console.error('[zoe/index] thread ops failed:', (err as Error).message);
      }
    }

    // Bonfire: mirror this turn's captures + task/quest changes into the
    // ZABAL knowledge graph. Best-effort, fire-and-forget — never blocks the
    // reply, never throws. No-op if BONFIRE_API_KEY/BONFIRE_ID are unset.
    mirrorTurn({
      captures: result.captures,
      task_ops: result.task_ops as unknown as Array<Record<string, unknown>>,
      quest_ops: result.quest_ops as unknown as Array<Record<string, unknown>>,
    })
      .then((m) => {
        if (m.mirrored > 0) {
          console.log(`[zoe/index] bonfire mirror — ${m.mirrored} episode(s), ${m.skipped} skipped`);
        }
      })
      .catch((e) => console.error('[zoe/index] bonfire mirror failed:', e));

    // Knowledge extraction fan-out (doc 862): on substantive DMs, fan out 4
    // Haiku readers that comb Zaal's message for people/projects/decisions/
    // commitments and write graph-ready episodes. Silent, fire-and-forget,
    // never blocks the reply. DMs only - group chatter does not seed Zaal's graph.
    if (scope === 'private' && text.trim().length >= EXTRACT_MIN_LEN) {
      fanOutKnowledgeExtractors(text, { cwd: repoDir })
        .then((f) => {
          if (f.written > 0) {
            console.log(`[zoe/index] extract — ${f.written} episode(s), ${f.skipped} skipped`);
          }
        })
        .catch((e) => console.error('[zoe/index] extract fan-out failed:', e));
    }

    // Stay silent means send nothing (group-reply-guard.ts). Checked before the
    // reply is logged as sent and before the empty-reply notice below, which
    // would otherwise post a message of its own into the group.
    if (scope !== 'private') {
      const gv = groupReplyVerdict(result.reply);
      if (!gv.send) {
        console.log(`[zoe/loop-guard] group reply suppressed in chat ${chatId}: ${gv.reason}`);
        return;
      }
    }

    await pushRecent({ from: 'zoe', text: result.reply }, scope);

    const safeReply = result.reply.trim() + taskPostscript + relayPostscript + crmPostscript + threadPostscript;
    if (safeReply.length < 5) {
      await ctx.reply('(empty reply guarded - check logs)');
      console.error(
        '[zoe/index] empty reply blocked, raw:',
        JSON.stringify(result).slice(0, 300),
      );
      return;
    }

    // With the thinking spinner on, the placeholder becomes the answer in place;
    // otherwise (or when the answer is too long for one message) send it fresh.
    if (await progress.deliver(safeReply)) {
      featureRan('thinking-spinner', `chat ${chatId}`);
    } else {
      await replyChunked(ctx, safeReply, {
        replyToMessageId: scope === 'private' ? undefined : ctx.message?.message_id,
      });
    }
    // A reply was SENT in a group: for a while everyone's next lines in this
    // chat reach ZOE without a re-mention (groups.ts, the chat-wide engaged
    // window, item 135). Zaal's own mention opens it too ("after any
    // @mention"). Only here, after the send, so an empty or guarded reply
    // opens no window; the per-sender turn cap lives in groups.ts.
    if (scope !== 'private' && ctx.from) markEngaged(scope, ctx.from.id);

    // The tail question (terminal-grill.ts, ZOE_TAIL_QUESTION, doc 2679 PR 3):
    // after answering Zaal in his DM, the first waiting seat item follows as its
    // own card, at most once per cooldown. Class `gated`, so the send budget
    // counts it as an ask, not as part of the reply. Never blocks the reply.
    // tailCardScopeAllowed is the private-scope rule, pinned by a test.
    if (tailCardScopeAllowed(scope)) {
      runWithSendClass('gated', () =>
        maybeSendTailCard({
          send: (t, buttons) => bot.api.sendMessage(zaalId, t, { reply_markup: { inline_keyboard: toGrammyRows(buttons) } }),
        }),
      )
        .then((r) => {
          if (r === 'sent') featureRan('terminal-grill', 'tail card');
        })
        .catch((e) => console.error('[zoe/terminal-grill] tail card failed:', (e as Error)?.message));
    }

    // Inline research -> saved note (closes the gap where research answered
    // inline, not via the worker dispatch, never landed a note). A private DM
    // with a link and the word "research" outside the link saves the answer to
    // the private library. Fire-and-forget.
    if (scope === 'private' && !privateLink && asksToResearchLink(text)) {
      commitResearchDoc({ question: text, findings: result.reply })
        .then((d) => ctx.reply(describeSavedNote(d)).catch(logSwallowed('reply')))
        .catch((e) => console.error('[zoe/index] inline research note failed:', (e as Error)?.message));
    }

    if (process.env.DEBUG_ZOE) {
      console.log(
        `[zoe/index] turn handled — scope=${scope} sender=${label} model=${result.model} cost=$${result.costUsd.toFixed(
          4,
        )} tokens=${result.inputTokens}/${result.outputTokens} duration=${result.durationMs}ms`,
      );
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[zoe/index] concierge turn failed:', msg);
    // An auth failure is one plain sentence, not raw CLI JSON in a group
    // (concierge-error-reply.ts, 2026-11-10). Every other error is unchanged.
    // null: ZOE chose to stay silent in a group, so nothing is sent.
    const line = conciergeErrorReply(err, scope);
    if (line) await ctx.reply(line);
  } finally {
    progress.stop();
  }
}

function zoeContext() {
  return {
    zaal_tg_id: zaalId,
    workspace_dir: repoDir,
    current_date: currentDateString(),
  };
}

/**
 * `plan:`/`decompose:` handler — decompose the goal, store it as a pending
 * approval, and render it for y/n. On "y" the resolver dispatches the workers.
 * If the plan has unresolved ambiguities, nothing is stored (there's nothing
 * to dispatch yet) and ZOE just asks for clarification.
 */
async function handlePlanCommand(
  ctx: Context,
  goal: string,
  opts: { autoDetected?: boolean } = {},
): Promise<void> {
  if (!ctx.chat) return;
  const chatId = ctx.chat.id;
  // A plan asked for in a group is approved in the DM: nothing about a pending
  // approval is posted in a group (ORD-2528).
  const inDm = ctx.chat.type === 'private';
  const sayInDm = async (t: string): Promise<void> => {
    if (inDm) {
      await replyChunked(ctx, t);
      return;
    }
    await sendChunkedToTelegram((cid, chunk) => bot.api.sendMessage(cid, chunk), zaalId, t);
    await ctx.reply('Sent to your DM.').catch(logSwallowed('reply'));
  };
  // Refuse-when-busy (doc 770 H2): don't decompose (or clobber) a plan while a
  // different approval is already waiting on Zaal's y/n. Checked before the
  // decompose spend.
  const busy = getPending('private');
  if (wouldClobber(busy, 'plan')) {
    await sayInDm(
      `You've got a pending ${pendingKindLabel(busy!.kind)} waiting on your y/n. Reply to it (or say "cancel") first, then re-send your plan.`,
    );
    return;
  }
  const progress = startProgressNarration(ctx, chatId, {
    first: 'Decomposing into a routed plan — one moment.',
    second: 'Still mapping the subtasks - almost there.',
  });

  // H2 (doc 770): note if a new plan replaces an unresolved approval, so a
  // live plan-gate / reflexion / learn pending is never silently clobbered.
  const prior = getPending('private');

  try {
    const result = await decomposeGoal({ goal, context: zoeContext() });
    const { plan } = result;
    const dispatchable = plan.ambiguities.length === 0 && plan.subtasks.length > 0;
    // Auto-dispatch a single research-worker task (no y/n) - a plain "research
    // this URL" shouldn't need a confirm; it's read-only + lands a doc PR.
    // ORD-2537: with a private repo link the plan waits for his y like any other.
    const singleResearch =
      dispatchable &&
      plan.subtasks.length === 1 &&
      plan.subtasks[0].worker === 'research-worker' &&
      !(await hasPrivateRepoLink(goal));
    let priorNote = '';
    // Arming a plan would replace a reflection that is waiting in the DM, and a
    // group message must never use that up.
    if (dispatchable && !inDm && prior?.kind === 'await-reflection') {
      if (singleResearch) {
        await runApprovedPlan(ctx, goal, plan, []);
      } else {
        await sayInDm(`Plan not queued for "${goal.slice(0, 200)}". Answer what is waiting here first, then send it again.`);
      }
      return;
    }
    if (dispatchable) {
      if (prior && (prior.kind === 'plan-gate' || prior.kind === 'reflexion' || prior.kind === 'learn')) {
        priorNote = `\n\n(Heads up: this replaced a pending ${prior.kind} you hadn't resolved.)`;
      }
      const pendingPlan: PendingApproval = {
        kind: 'plan',
        chatScope: 'private',
        createdAt: new Date().toISOString(),
        goal,
        plan,
      };
      await setPending(pendingPlan);
      if (singleResearch) {
        await ctx
          .reply('On it - researching this and saving the result privately (no confirm needed for a single research task).')
          .catch(() => {});
        await resolvePendingApproval(ctx, pendingPlan, { decision: 'approve-all', ids: [] });
        return;
      }
    }
    const autoNote =
      opts.autoDetected && dispatchable
        ? 'This looks like multi-step work, so I drafted a plan to run with agents.\n\n'
        : '';
    await sayInDm(autoNote + renderPlanForApproval(plan) + priorNote);
    console.log(
      `[zoe/index] plan proposed — subtasks=${plan.subtasks.length} ambiguities=${plan.ambiguities.length} dispatchable=${dispatchable} cost=$${result.costUsd.toFixed(4)}`,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[zoe/index] decompose failed:', msg);
    await ctx.reply(`(decompose error - ${msg.slice(0, 200)})`);
  } finally {
    progress.stop();
  }
}

/**
 * Route a parsed y/n/edit reply against whatever ZOE is waiting to approve.
 * Wraps the resolver in a try/catch (doc 770 H5): the inner path clears the
 * pending item before dispatching, so a throw from ctx.reply / setPending /
 * dispatch would otherwise propagate to grammY and the user would see nothing
 * with the plan already lost. On error we always reply so Zaal can re-send.
 */
async function resolvePendingApproval(
  ctx: Context,
  pending: PendingApproval,
  reply: ApprovalReply,
): Promise<void> {
  try {
    await doResolvePendingApproval(ctx, pending, reply);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[zoe/index] approval resolution failed:', msg);
    await ctx
      .reply(`(couldn't complete that — ${msg.slice(0, 200)}. Nothing is pending now; re-send when ready.)`)
      .catch(() => {});
  }
}

async function doResolvePendingApproval(
  ctx: Context,
  pending: PendingApproval,
  reply: ApprovalReply,
): Promise<void> {
  // Bonfire submissions have their own promote/reject/LREM lifecycle (doc 781
  // Phase 2) — route the whole decision there before the generic plan handling.
  if (pending.kind === 'bonfire-submission') {
    await resolveBonfireSubmission(ctx, pending, reply);
    return;
  }

  if (reply.decision === 'reject') {
    await clearPending(pending.chatScope);
    await ctx.reply('Cancelled. Nothing dispatched.');
    return;
  }

  if (reply.decision === 'edit') {
    await clearPending(pending.chatScope);
    if (pending.kind === 'plan' || pending.kind === 'plan-gate') {
      await ctx.reply('Re-planning with your changes…');
      await handlePlanCommand(ctx, `${pending.goal}\n\nRevision from Zaal: ${reply.editText ?? ''}`);
    } else {
      await ctx.reply('Okay, dropped that. Send a fresh request when ready.');
    }
    return;
  }

  // approve-all / approve-ids
  switch (pending.kind) {
    case 'plan':
      await clearPending(pending.chatScope);
      await runApprovedPlan(ctx, pending.goal, pending.plan, []);
      return;
    case 'plan-gate':
      await clearPending(pending.chatScope);
      await runApprovedPlan(ctx, pending.goal, pending.plan, pending.completed);
      return;
    case 'reflexion':
      await clearPending(pending.chatScope);
      await applyReflexionPatches(ctx, pending.patches, reply);
      return;
    case 'learn':
      await clearPending(pending.chatScope);
      await applyLearnProposals(ctx, pending.proposals, reply);
      return;
    case 'await-reflection':
      // Shouldn't reach here (handled in the interception), but be safe.
      await clearPending(pending.chatScope);
      return;
  }
}

// --- ZABAL Bonfire submission queue (doc 781 Phase 2) ----------------------

/** Fetch the queue and arm the oldest pending submission for y/n review. */
async function showNextSubmission(ctx: Context): Promise<void> {
  let pending;
  try {
    pending = await fetchPending();
  } catch (err) {
    await ctx.reply(`(bonfire queue read failed — ${(err as Error).message.slice(0, 160)})`);
    return;
  }
  if (pending.length === 0) {
    await ctx.reply('ZABAL Bonfire queue is empty — nothing to review.');
    return;
  }
  // LPUSH puts newest at the head, so the last element is the oldest (FIFO).
  const entry = pending[pending.length - 1];
  const armed = await setPending({
    kind: 'bonfire-submission',
    chatScope: 'private',
    createdAt: new Date().toISOString(),
    entry,
  });
  if (!armed.armed) {
    await ctx.reply(
      `Can't review yet — you have a pending ${pendingKindLabel(armed.blockedBy!.kind)}. Resolve that first, then /bonfire.`,
    );
    return;
  }
  await replyChunked(ctx, renderSubmission(entry, pending.length));
}

/** Promote / reject one reviewed submission, then advance to the next. */
async function resolveBonfireSubmission(
  ctx: Context,
  pending: PendingBonfireSubmission,
  reply: ApprovalReply,
): Promise<void> {
  await clearPending(pending.chatScope);
  const { item, raw } = pending.entry;
  const who = item.username ? `@${item.username}` : `fid ${item.fid}`;

  if (reply.decision === 'edit') {
    // No meaningful "edit" for a submission — leave it queued, re-arm for y/n.
    await setPending({
      kind: 'bonfire-submission',
      chatScope: 'private',
      createdAt: new Date().toISOString(),
      entry: pending.entry,
    });
    await ctx.reply('Left in the queue (submissions are promote/reject only — reply y or n).');
    return;
  }

  if (reply.decision === 'reject') {
    await removeFromQueue(raw).catch(() => 0);
    console.log(`[zoe/bonfire] rejected ${item.id} from ${who}`);
    await ctx.reply(`Rejected ${item.type} from ${who} — removed from the queue.`);
    await showNextSubmission(ctx);
    return;
  }

  // approve-all / approve-ids -> promote into the canonical graph.
  const result = await promoteSubmission(item);
  if (!result.ok) {
    const why = result.skipped ?? result.error ?? 'unknown';
    await ctx.reply(`Could not promote ${item.type} from ${who} (${why}). Left in the queue.`);
    return;
  }
  await removeFromQueue(raw).catch(() => 0);
  console.log(`[zoe/bonfire] promoted ${item.id} from ${who} to the graph`);
  await ctx.reply(`✅ Promoted ${item.type} from ${who} to the ZABAL Bonfire graph.`);
  await showNextSubmission(ctx);
}

/** Dispatch an approved plan with live Telegram progress, then report. */
async function runApprovedPlan(
  ctx: Context,
  goal: string,
  plan: DecompositionPlan,
  alreadyCompleted: string[],
): Promise<void> {
  if (!ctx.chat) return;
  const chatId = ctx.chat.id;
  // H5 (doc 770): the whole dispatch + gate-stash + reply path is wrapped so a
  // throw (ctx.reply, setPending disk write, etc.) can never silently drop the
  // plan. dispatchPlan never throws by contract; this guards the rest.
  try {
    await ctx.reply(alreadyCompleted.length > 0 ? 'Continuing past the gate…' : 'Dispatching the plan…');

    const report = await dispatchPlan({
      goal,
      plan,
      context: zoeContext(),
      chatId,
      zaalTgId: zaalId,
      alreadyCompleted,
      hooks: {
        onSubtaskStart: async (st) => {
          await ctx.reply(`▶ ${st.id} (${st.worker}): ${st.title}`.slice(0, 300)).catch(logSwallowed('reply'));
        },
        // doc 872 progress narration: tick each subtask as it lands so a long
        // plan reads as live progress, not silence between start and summary.
        onSubtaskDone: async (st, res) => {
          const mark = res.status === 'completed' ? '✓' : res.status === 'failed' ? '✗' : '↻';
          await ctx.reply(`${mark} ${st.id} ${res.status}`.slice(0, 120)).catch(logSwallowed('reply'));
          // Durability: a completed research-worker subtask becomes a numbered doc
          // + PR to main (trusted Node commit; the worker stays sandboxed).
          if (st.worker === 'research-worker' && res.status === 'completed' && res.output) {
            const doc = await commitResearchDoc({ question: goal, findings: res.output });
            // Zaal's private chat, even when the plan was asked for in a group.
            await bot.api.sendMessage(zaalId, describeSavedNote(doc)).catch(logSwallowed('sendMessage'));
          }
        },
      },
    });

    // Paused at a gate — stash the partial plan so the next "y" resumes it.
    if (report.status === 'paused-for-gate' && report.gateAfterId) {
      await setPending({
        kind: 'plan-gate',
        chatScope: 'private',
        createdAt: new Date().toISOString(),
        goal,
        plan,
        completed: report.completedIds,
        gateAfterId: report.gateAfterId,
      });
    }

    // Alert if any worker hit auth errors during dispatch
    if (report.authErrorsDetected && ctx.chat) {
      const failedAuth = report.results.filter((r) => r.authError);
      const detail = failedAuth.map((r) => `${r.worker} (${r.subtaskId})`).join(', ');
      await alertAuthFailure(bot, zaalId, `Research/task workers failed with auth errors: ${detail}. Recent research may not have completed.`);
    }

    await replyChunked(ctx, report.summary);
    console.log(
      `[zoe/index] dispatch ${report.status} — ${report.results.length} subtask(s) $${report.totalCostUsd.toFixed(2)}`,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[zoe/index] runApprovedPlan failed:', msg);
    await ctx.reply(`(dispatch error - ${msg.slice(0, 200)})`).catch(logSwallowed('reply'));
  }
}

// --- Reflexion / Gap 4: learn-from-reflection -> memory patches ------------

/**
 * Loosely parse a free-form evening-reflection reply into the 3 answer slots.
 * If the reply has numbered parts (1. / 2) / 3:) map them; otherwise dump the
 * whole thing into `extra` and let the reflexion prompt sort it out.
 */
function parseReflectionAnswers(text: string): ReflectionAnswers {
  const parts = text
    .split(/\n?\s*[1-3][.):]\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length >= 3) {
    return {
      shipped: parts[0],
      stuck: parts[1],
      tomorrow_first: parts[2],
      extra: parts.slice(3).join('\n') || undefined,
    };
  }
  return { shipped: '', stuck: '', tomorrow_first: '', extra: text };
}

/** Entry from the await-reflection interception: parse + run reflexion. */
async function handleReflectionAnswer(ctx: Context, rawText: string): Promise<void> {
  await runReflexionFlow(ctx, parseReflectionAnswers(rawText));
}

/**
 * Run the reflexion layer over reflection answers (optionally clarified by a
 * voice note), then offer high-confidence memory patches for y/n approval.
 */
async function runReflexionFlow(
  ctx: Context,
  answers: ReflectionAnswers,
  voiceNoteTranscript?: string,
): Promise<void> {
  if (!ctx.chat) return;
  const chatId = ctx.chat.id;
  await ctx.api.sendChatAction(chatId, 'typing').catch(logSwallowed('sendChatAction'));
  try {
    const [human_md, persona_md] = await Promise.all([readHuman(), readPersona()]);
    const result = await runReflexion({
      answers,
      human_md,
      persona_md,
      context: zoeContext(),
      voiceNoteTranscript,
    });
    const { plan } = result;

    if (plan.patches.length === 0) {
      await ctx.reply('Reflection logged. No memory updates needed tonight.');
      return;
    }

    // Stash high-confidence patches for y/n; low-confidence ones get a
    // voice-note request and are resolved on Zaal's next free-form reply.
    if (plan.highConfidence.length > 0 || plan.needsVoiceNote.length > 0) {
      const armed = await setPending({
        kind: 'reflexion',
        chatScope: 'private',
        createdAt: new Date().toISOString(),
        patches: plan.highConfidence,
        answers,
        hasVoiceNoteRequests: plan.needsVoiceNote.length > 0,
      });
      if (!armed.armed) {
        // doc 770 H2: a live approval is already waiting — don't clobber it.
        await ctx.reply(
          `Reflection logged, but I couldn't queue the memory updates — you have a pending ${pendingKindLabel(
            armed.blockedBy!.kind,
          )} first. Resolve it and re-run reflect.`,
        );
        return;
      }
    }

    if (plan.highConfidence.length > 0) {
      await replyChunked(ctx, plan.approval_message);
    }
    if (plan.voice_note_request) {
      await replyChunked(ctx, plan.voice_note_request);
    }
    console.log(
      `[zoe/index] reflexion — ${plan.highConfidence.length} hi-conf, ${plan.needsVoiceNote.length} need-voice, cost=$${result.costUsd.toFixed(4)}`,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[zoe/index] reflexion failed:', msg);
    await ctx.reply(`(reflexion error - ${msg.slice(0, 200)})`);
  }
}

/** Apply the Zaal-approved subset of reflexion patches to the memory files. */
async function applyReflexionPatches(
  ctx: Context,
  patches: ProposedPatch[],
  reply: ApprovalReply,
): Promise<void> {
  const selected =
    reply.decision === 'approve-all'
      ? patches
      : patches.filter((p) => reply.ids.includes(p.id.toLowerCase()));

  if (selected.length === 0) {
    await ctx.reply('No matching patch ids — nothing applied. Reply "y all" or "y patch-1".');
    return;
  }

  // Apply per target file: read once, fold all selected patches in, write once.
  const byTarget = new Map<ProposedPatch['target'], ProposedPatch[]>();
  for (const p of selected) {
    byTarget.set(p.target, [...(byTarget.get(p.target) ?? []), p]);
  }

  const applied: string[] = [];
  try {
    for (const [target, group] of byTarget) {
      let content = target === 'human.md' ? await readHuman() : await readPersona();
      for (const patch of group) {
        content = applyPatch(content, patch);
        applied.push(`${patch.id} -> ${target}`);
      }
      if (target === 'human.md') await writeHuman(content);
      else await writePersona(content);
    }
    await ctx.reply(`Applied ${applied.length} patch${applied.length === 1 ? '' : 'es'}:\n${applied.join('\n')}`);
    console.log(`[zoe/index] reflexion patches applied: ${applied.join(', ')}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[zoe/index] applyReflexionPatches failed:', msg);
    await ctx.reply(`(patch apply failed - ${msg.slice(0, 200)})`);
  }
}

/** Apply the Zaal-approved subset of weekly learn proposals (Gap 5). */
async function applyLearnProposals(
  ctx: Context,
  proposals: LearnProposal[],
  reply: ApprovalReply,
): Promise<void> {
  const selected =
    reply.decision === 'approve-all'
      ? proposals
      : proposals.filter((p) => reply.ids.includes(p.id.toLowerCase()));
  if (selected.length === 0) {
    await ctx.reply('No matching proposal ids — nothing applied. Reply "y all" or "y lp-1".');
    return;
  }
  const applied: string[] = [];
  for (const p of selected) {
    try {
      await applyLearnProposal(p);
      applied.push(`${p.id} -> ${p.target}`);
    } catch (err) {
      console.error('[zoe/index] applyLearnProposal failed:', (err as Error).message);
    }
  }
  await ctx.reply(
    applied.length > 0
      ? `Applied ${applied.length} learning${applied.length === 1 ? '' : 's'}:\n${applied.join('\n')}`
      : '(learning apply failed - check logs)',
  );
  console.log(`[zoe/index] learnings applied: ${applied.join(', ')}`);
}

// One-click ANSWER: for a decision with baked-in options (pick 1/2/3, yes/no),
// the buttons ARE the options. Tapping records the answer, logs the decision so
// ZOE's brain + loops act on it, then surfaces the next item.
bot.callbackQuery(/^grill:ans:(.+)$/, async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  const value = ctx.match[1];
  const r = await applyGrillAnswer(value, undefined, (messageId) =>
    ctx.api.unpinChatMessage(zaalId, messageId),
  );
  await ctx.answerCallbackQuery({ text: r.note }).catch(() => {});
  await ctx
    .editMessageText(grillResolvedText(ctx.callbackQuery.message?.text, `Locked in: ${value}`), {
      reply_markup: { inline_keyboard: [] },
    })
    .catch(() => {});
  if (r.key) {
    const gid = groupIds().zaalBotzGroup;
    await pushRecent(
      { from: 'zaal', text: `[grill-answer] ${r.title ?? r.key}: ${value}`, sender: 'grill' },
      String(gid || zaalId),
    ).catch((e) => console.error('[zoe/grill] answer log failed:', (e as Error)?.message));
    // Move the resolved decision off the board's needs-you queue (best-effort).
    await resolveTaskDecision(r.key, value).catch((e) =>
      console.error('[zoe/grill] board resolve failed:', (e as Error)?.message),
    );
  }
  await surfaceGrill({ ...grillDeps(zaalId), bypassCap: true }).catch((e) =>
    console.error('[zoe/grill] advance failed:', (e as Error)?.message),
  );
});

// #51 multi-choice: "Pick multiple" swaps the card's keyboard for toggle rows
// ([x]/[ ] per option) + Send/Cancel. Single taps elsewhere stay instant.
// BACKLOG GRILL taps. One handler for all five - the verdict is the suffix.
// The task id rides in the data (`bg:<key>:<taskId>`) because up to 20 cards
// are outstanding at once - without it a tap on card 3 would be applied to
// whichever card was sent last. Cards sent before this shipped carry no id and
// still fall back to the card in play.
// `drop` stays accepted for cards sent before the 2026-08-20 Park swap
// (card 1b7fe7c9) - parseVerdict maps a tapped/typed drop to park.
bot.callbackQuery(/^bg:(done|keep|work|park|drop|skip)(?::(.+))?$/, async (ctx) => {
  const [, key, taskId] = /^bg:(done|keep|work|park|drop|skip)(?::(.+))?$/.exec(
    ctx.callbackQuery.data || '',
  ) ?? [];
  if (!key) return;
  try {
    const r = await applyBacklogAnswer(
      key,
      undefined,
      taskId,
      (messageId) =>
        ctx.api.pinChatMessage(zaalId, messageId, { disable_notification: true }),
      (messageId) => ctx.api.unpinChatMessage(zaalId, messageId),
    );
    await ctx.answerCallbackQuery({ text: r.message.slice(0, 190) });
    // Edit the card so an answered one cannot be answered twice, and so a
    // scroll-back through the queue shows what was decided.
    await ctx
      .editMessageText(`${ctx.callbackQuery.message?.text || ''}\n\n-> ${r.message}`)
      .catch(() => {});
  } catch (e) {
    await ctx.answerCallbackQuery({ text: 'That did not land - try again.' }).catch(logSwallowed('answerCallbackQuery'));
    console.error('[zoe/backlog-grill] tap failed:', (e as Error)?.message);
  }
});

bot.callbackQuery('grill:multi', async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  const active = await getActiveGrill();
  if (!active) {
    await ctx.answerCallbackQuery({ text: 'Nothing active.' }).catch(logSwallowed('answerCallbackQuery'));
    return;
  }
  await ctx.answerCallbackQuery().catch(() => {});
  await ctx
    .editMessageReplyMarkup({ reply_markup: { inline_keyboard: toGrammyRows(multiKeyboard(active.options, active.selected)) } })
    .catch(() => {});
});

bot.callbackQuery(/^grill:tog:(.+)$/, async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  const r = await toggleGrillMulti(ctx.match[1]);
  if (!r) {
    await ctx.answerCallbackQuery({ text: 'Nothing active.' }).catch(logSwallowed('answerCallbackQuery'));
    return;
  }
  await ctx.answerCallbackQuery().catch(() => {});
  await ctx
    .editMessageReplyMarkup({ reply_markup: { inline_keyboard: toGrammyRows(multiKeyboard(r.options, r.selected)) } })
    .catch(() => {});
});

bot.callbackQuery('grill:multicancel', async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  const active = await getActiveGrill();
  await ctx.answerCallbackQuery().catch(() => {});
  if (!active) return;
  // Back to single-tap rows (same shape formatGrill builds for a decision).
  const answerRow = active.options.map((o) => ({ text: o.label.slice(0, 28), callback_data: `grill:ans:${o.value}`.slice(0, 60) }));
  const tailRow = [{ text: 'Skip', callback_data: 'grill:skip' }, { text: 'Later', callback_data: 'grill:snooze' }];
  if (active.options.length >= 3) tailRow.unshift({ text: 'Pick multiple', callback_data: 'grill:multi' });
  const rows = [answerRow, tailRow];
  if (grillStopEnabled()) rows.push(toGrammyRows([STOP_ROW])[0]);
  await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: rows } }).catch(logSwallowed('editMessageReplyMarkup'));
});

// gpause:stop / gpause:resume - Zaal's Stop grill button (grill-pause.ts).
// The pause is a file, read before every grill send, so it holds across restarts.
bot.callbackQuery(/^gpause:(stop|resume)$/, async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  const stop = ctx.match[1] === 'stop';
  try {
    await setGrillPaused(stop);
  } catch (e) {
    console.error('[zoe/grill-pause] could not store the pause:', (e as Error)?.message);
    await ctx.answerCallbackQuery({ text: 'Could not save that - the grill state did not change.' }).catch(logSwallowed('answerCallbackQuery'));
    return;
  }
  featureRan('grill-pause', stop ? 'stopped' : 'resumed');
  console.log(`[zoe/grill-pause] ${stop ? 'stopped' : 'resumed'} by Zaal`);
  await ctx.answerCallbackQuery({ text: stop ? 'Grill stopped.' : 'Grill back on.' }).catch(logSwallowed('answerCallbackQuery'));
  await ctx.reply(
    stop ? 'Grill stopped. No grill messages until you tap Resume.' : 'Grill back on. The next question comes on its usual schedule, or now with /grill.',
    stop ? { reply_markup: { inline_keyboard: toGrammyRows([RESUME_ROW]) } } : {},
  );
});

bot.callbackQuery('grill:multisend', async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  const r = await commitGrillMulti();
  if (!r) {
    await ctx.answerCallbackQuery({ text: 'Toggle at least one option first.' }).catch(logSwallowed('answerCallbackQuery'));
    return;
  }
  await ctx.answerCallbackQuery({ text: r.note }).catch(logSwallowed('answerCallbackQuery'));
  await ctx
    .editMessageText(grillResolvedText(ctx.callbackQuery.message?.text, `Locked in: ${r.value}`), {
      reply_markup: { inline_keyboard: [] },
    })
    .catch(() => {});
  if (r.key) {
    const gid = groupIds().zaalBotzGroup;
    await pushRecent(
      { from: 'zaal', text: `[grill-answer] ${r.title ?? r.key}: ${r.value}`, sender: 'grill' },
      String(gid || zaalId),
    ).catch((e) => console.error('[zoe/grill] multi log failed:', (e as Error)?.message));
    await resolveTaskDecision(r.key, r.value).catch((e) =>
      console.error('[zoe/grill] board resolve failed:', (e as Error)?.message),
    );
  }
  await surfaceGrill({ ...grillDeps(zaalId), bypassCap: true }).catch((e) =>
    console.error('[zoe/grill] advance failed:', (e as Error)?.message),
  );
});

// grill:approve - the one-tap resolve for a single-action decision ("yes, do
// this") or an unblock. Records the call AND moves the source task off the
// board's needs-you queue, then advances. This is what "resolve" means for an
// item that has no clean 1/2/3 options.
bot.callbackQuery('grill:approve', async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  const r = await applyGrillAnswer('approved', undefined, (messageId) =>
    ctx.api.unpinChatMessage(zaalId, messageId),
  );
  await ctx.answerCallbackQuery({ text: r.note }).catch(logSwallowed('answerCallbackQuery'));
  await ctx
    .editMessageText(grillResolvedText(ctx.callbackQuery.message?.text, 'Approved - on it.'), {
      reply_markup: { inline_keyboard: [] },
    })
    .catch(() => {});
  if (r.key) {
    const gid = groupIds().zaalBotzGroup;
    await pushRecent(
      { from: 'zaal', text: `[grill-approve] ${r.title ?? r.key}: approved`, sender: 'grill' },
      String(gid || zaalId),
    ).catch((e) => console.error('[zoe/grill] approve log failed:', (e as Error)?.message));
    await resolveTaskDecision(r.key, 'approved').catch((e) =>
      console.error('[zoe/grill] board resolve failed:', (e as Error)?.message),
    );
  }
  await surfaceGrill({ ...grillDeps(zaalId), bypassCap: true }).catch((e) =>
    console.error('[zoe/grill] advance failed:', (e as Error)?.message),
  );
});

// Grill buttons (Done / Skip / Later) act on the active grill item, then the
// next item pops immediately - the "answer and the next one comes" behavior.
bot.callbackQuery(/^grill:(done|skip|snooze)$/, async (ctx) => {
  if (!(await ownerOnly(ctx))) return;
  const action = ctx.match[1] as 'done' | 'skip' | 'snooze';
  const note = await applyGrillAction(action, undefined, (messageId) =>
    ctx.api.unpinChatMessage(zaalId, messageId),
  );
  await ctx.answerCallbackQuery({ text: note }).catch(logSwallowed('answerCallbackQuery'));
  const outcome = action === 'done' ? 'Done.' : action === 'skip' ? 'Skipped.' : 'Later - I will bring it back.';
  await ctx
    .editMessageText(grillResolvedText(ctx.callbackQuery.message?.text, outcome), {
      reply_markup: { inline_keyboard: [] },
    })
    .catch(() => {});
  // Advance: surface the next item that needs him.
  await surfaceGrill({ ...grillDeps(zaalId), bypassCap: true }).catch((e) =>
    console.error('[zoe/grill] advance failed:', (e as Error)?.message),
  );
});

bot.callbackQuery(NUDGE_CALLBACK, async (ctx) => {
  const action = ctx.match[1];
  const taskId = ctx.match[2];
  // Logic lives in nudges.ts applyNudgeAction (tested there): Later/Shelve
  // snooze the named task, or the whole stream for id-less buttons.
  const answer = await applyNudgeAction(action, taskId);
  await ctx.answerCallbackQuery({ text: answer });
  console.log(`[zoe/index] nudge ${action}${taskId ? ` task=${taskId}` : ''}`);
});

// Show all on the one-message morning digest (attention.ts showAllAction).
bot.callbackQuery(SHOW_ALL_CALLBACK, async (ctx) => {
  const { answer, full } = await showAllAction();
  await ctx.answerCallbackQuery({ text: answer });
  if (!full || ctx.chat?.id === undefined) return;
  await sendChunkedToTelegram((cid, t, o) => bot.api.sendMessage(cid, t, o as never), ctx.chat.id, full);
});

// Final callback fallback: registered LAST, so it only runs when a callback
// matched no handler above (question/veto/draft/post/nudge all pass through on
// no-match). Instead of leaving Zaal with a silent spinner on a stale/expired
// button, give feedback + log the orphan data. Only Zaal's callbacks reach here
// (non-Zaal is acked+returned at the top handler).
bot.on('callback_query:data', async (ctx) => {
  console.log(`[zoe/index] unhandled callback data: ${ctx.callbackQuery.data?.slice(0, 40)}`);
  await ctx
    .answerCallbackQuery({ text: "That button expired or isn't recognized - the message may be old." })
    .catch(() => {});
});


/** A board run_task, executed in Zaal's private scope with tools. Callers: a
 *  trusted board command, or Zaal tapping Run on a held one (board-trust.ts). */
async function runBoardTask(instructions: string, todoId: string): Promise<Record<string, unknown>> {
  coworkTask = `run_task ${todoId}`.trim();
  try {
    const blocks = await buildMemoryBlocks('private');
    const result = await runConciergeTurn({
      message:
        `You are executing an assigned task${todoId ? ` (cowork todo #${todoId})` : ''}. ` +
        `Instructions: ${instructions || '(none provided)'}\n\n` +
        `Do what you can from here and summarize the outcome concisely.`,
      blocks,
      senderLabel: 'Board',
      toolPolicy: toolPolicyForScope('private'),
      context: { zaal_tg_id: zaalId, workspace_dir: repoDir, current_date: currentDateString() },
    });
    if (result.task_ops.length > 0) {
      const { added } = await applyTaskOps(result.task_ops);
      if (added.length > 0)
        await mirrorCapturesToTracker(added).catch((e) =>
          console.warn('[zoe/index] capture->tracker mirror failed (nbd):', (e as Error).message),
        );
    }
    let todoMarked = false;
    if (todoId) {
      const r = await markDone(todoId, 'completed by ZOE via control plane');
      todoMarked = r.ok;
    }
    return { reply: result.reply, todo_marked: todoMarked };
  } finally {
    coworkTask = 'idle (polling)';
  }
}


async function main(): Promise<void> {
  await ensureZoeHome();
  await loadPending(); // restore any approval ZOE was waiting on before restart
  await loadThreads(); // restore open commitment threads (doc 796 Move 2)
  console.log(
    '[zoe/index] ZOE booting — token set, zaalId=',
    zaalId,
    ' repoDir=',
    repoDir,
  );

  try {
    const me = await bot.api.getMe();
    usernameHolder.value = me.username;
    botIdHolder.value = me.id;
    console.log('[zoe/index] bot identity:', `@${me.username} (${me.id})`);
  } catch (err) {
    console.error('[zoe/index] getMe failed:', (err as Error).message);
  }

  // Register the `/` command menus: private cockpit commands for Zaal, assistant commands for groups.
  await bot.api.setMyCommands(privateCommandMenu(), { scope: { type: "all_private_chats" } }).catch((err: unknown) => {
    console.error("[zoe/index] setMyCommands private failed:", (err as Error).message);
  });
  await bot.api.setMyCommands(GROUP_COMMANDS, { scope: { type: "all_group_chats" } }).catch((err: unknown) => {
    console.error("[zoe/index] setMyCommands group failed:", (err as Error).message);
  });

  startScheduler({
    bot,
    zaalTgId: zaalId,
    repoDir,
    routingDeps,
    groupMemoryDraft: groupMemoryCfg
      ? (prompt) => xDeskDraft('You write short, plain day summaries of a Telegram group for The ZAO.', prompt)
      : undefined,
  });

  // Caster (doc 761, Phase 2). Approval callback always attached; the event-stream subscriber
  // only starts when a node gRPC is configured. Single-agent persona via CASTER_PERSONA.
  attachCaster(bot, { zaalId });
  if (process.env.FARCASTER_NODE_GRPC && process.env.CASTER_ENABLED === '1') {
    const persona =
      process.env.CASTER_PERSONA ??
      'You are the ZAO community caster. Reply in a warm, sharp, builder voice. Never shill, never overpromise.';
    try {
      await subscribeToCasts((cast) => {
        // Fire-and-forget per cast (the pipeline self-gates + returns a verdict
        // we don't consume here). Wrapped so the callback returns void — unbreaks
        // the bot typecheck after #729. See doc 770/773.
        // handleCastTrigger calls runCasterPipeline exactly as before unless
        // ZOE_CASTER_GUARDS=true, in which case the guard battery runs first.
        void handleCastTrigger(bot, zaalId, cast, persona).catch((err: unknown) => {
          console.error('[zoe/index] caster trigger failed:', (err as Error).message);
        });
      });
      console.log('[zoe/index] caster event stream subscribed');
    } catch (err) {
      console.warn('[zoe/index] caster event stream not started:', (err as Error).message);
    }
  }

  try {
    const seed = await seedInitialTasks();
    if (seed.seeded > 0) {
      console.log(`[zoe/index] seeded ${seed.seeded} initial tasks from doc 601`);
    }
  } catch (err) {
    console.warn('[zoe/index] task seed failed (nbd):', (err as Error).message);
  }

  // Heartbeat to the coworking status board (dormant unless COWORK_API_URL/TOKEN set).
  // metaFn enriches each heartbeat with live detail for the board's per-bot panel.
  void readClaudeHealth();
  startHeartbeat(60_000, () => 'up', { unit: 'zoe-bot' }, () => ({
    current_task: coworkTask,
    last_error: coworkLastError,
    uptime_s: Math.round((Date.now() - COWORK_BOOT_TS) / 1000),
    claude: getClaudeHeartbeatStatus(),
  }));

  // Phases 2-4 Control/Task/Converse: pull + execute commands from the board.
  // ZOE has a brain, so it serves run_task (assign a cowork todo) and ask
  // (answer a question) via the concierge; lifecycle is handled generically.
  startCommandPoller({
    onPause: () => {
      coworkPaused = true;
      coworkTask = 'paused';
      void reportEvent('paused', 'paused via control plane', { unit: 'zoe-bot' });
    },
    onResume: () => {
      coworkPaused = false;
      coworkTask = 'idle (polling)';
      void reportEvent('resumed', 'resumed via control plane', { unit: 'zoe-bot' });
    },
    onAsk: async (args, meta) => {
      const prompt = typeof args.prompt === 'string' ? args.prompt : '';
      if (!prompt) return { error: 'no prompt' };
      coworkTask = 'answering (ask)';
      void reportEvent('ask', prompt.slice(0, 200), { unit: 'zoe-bot' });
      // board-trust.ts: only a named, trusted author gets Zaal's private scope
      // and tools. Any other ask (including every ask with no author) talks only.
      const trusted = isTrustedBoardCommand(meta.createdBy);
      const scope = trusted ? 'private' : BOARD_UNTRUSTED_SCOPE;
      const blocks = await buildMemoryBlocks(scope, trusted ? undefined : 'cowork board');
      const result = await runConciergeTurn({
        message: prompt,
        blocks,
        senderLabel: trusted ? 'Board' : `Board (${meta.createdBy ?? 'unknown author'})`,
        toolPolicy: toolPolicyForScope(scope),
        context: { zaal_tg_id: zaalId, workspace_dir: repoDir, current_date: currentDateString() },
      });
      coworkTask = 'idle (polling)';
      return trusted ? { reply: result.reply } : { reply: result.reply, talk_only: true };
    },
    onRunTask: async (args, meta) => {
      const instructions = typeof args.instructions === 'string' ? args.instructions : '';
      const todoId = args.todo_id != null && args.todo_id !== '' ? String(args.todo_id) : '';
      void reportEvent('run_task', instructions.slice(0, 200), { unit: 'zoe-bot', todo_id: todoId });
      if (!isTrustedBoardCommand(meta.createdBy)) {
        // board-trust.ts: an untrusted run_task never runs on its own. Zaal
        // gets one card; it runs with tools only on his tap.
        const task = { commandId: meta.id, instructions, todoId, createdBy: meta.createdBy };
        const key = boardRunApprovals.hold(task, Date.now());
        const card = runTaskApprovalCard(task, key);
        await bot.api
          .sendMessage(zaalId, card.text, { reply_markup: card.keyboard, zoeSendClass: 'gated' } as never)
          .catch((e) => console.error('[zoe/index] board run_task approval card failed:', (e as Error)?.message));
        return { held: true, message: "held for Zaal's approval: it runs only when he taps Run" };
      }
      return runBoardTask(instructions, todoId);
    },
  });

  // Boot Discord client (optional, no-op if DISCORD_BOT_TOKEN unset).
  let discordClient: Client | null = null;
  try {
    discordClient = await bootDiscordClient();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[zoe/index] Discord client boot failed (Telegram still active):', msg);
  }

  await bot.start({
    onStart: (info) => {
      console.log(`[zoe/index] polling as @${info.username}`);
      coworkTask = 'idle (polling)';
      void reportEvent('startup', `online as @${info.username}`, { unit: 'zoe-bot' });
    },
  });
}

void main();
