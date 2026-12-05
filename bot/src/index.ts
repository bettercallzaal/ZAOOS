import { config as loadEnv } from 'dotenv';
loadEnv();

import { Bot, Context } from 'grammy';
import { installLoopGuards } from './bot-update-guards';
import { installTelegramAutoRetry } from './telegram-auto-retry';
import { startHeartbeat, reportEvent, startCommandPoller } from './lib/cowork';
import {
  resolveMember,
  linkUsernameToMember,
  unlinkUsername,
  type TeamMember,
} from './auth';
import { buildStatus, buildMyTodos, buildMyContributions, buildAllOpenTodos, buildTeamRoster, markTimelineDone } from './status';
import { addGemba, addIdea, addNote } from './capture';
import { addZsFb } from './zsfb';
import { executeFromText } from './actions';
import { ask } from './llm';
import { ensureChatRegistered, getChatRow, getZaalDmId, setChatMode, setPostDigests } from './group';
import { scheduleAll } from './schedule';
import { alertDevops, buildHealthReport } from './ops';
import { morningDigest, eveningRecap, weekAheadDigest, fridayRetro } from './digest';
import { cmdOp } from './onepagers';
import { cmdFix, cmdFixStatus, cmdZsEdit } from './hermes/commands';
import { cmdRegenSelf, cmdRegenForName } from './regen';
import {
  cmdCircles,
  cmdJoin,
  cmdLeave,
  cmdMyCircles,
  cmdCoordinators,
  cmdCharter,
} from './circles';
import { cmdBoard } from './miniapp';
import { installAgentMarkupGuard } from './agent-markup';

const token = process.env.ZAOSTOCK_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN;
if (!token) {
  console.error('Missing ZAOSTOCK_BOT_TOKEN');
  process.exit(1);
}

const ADMIN_IDS = (process.env.BOT_ADMIN_TELEGRAM_IDS ?? '')
  .split(',')
  .map((s) => Number(s.trim()))
  .filter((n) => Number.isFinite(n) && n > 0);

const bot = new Bot<Context>(token);
// First transformer installed = innermost: retries sit below every guard (telegram-auto-retry.ts).
installTelegramAutoRetry(bot);

// ---- Cowork control plane ---------------------------------------------------
// Reconciled from the VPS deploy, 2026-08-17. This wiring ran in production for
// weeks while existing nowhere in git, so the board could pause this bot and the
// repo had no record of it. lib/cowork.ts already anticipated this consumer - its
// restart comment names `zaostock-bot Restart=always` - so only the wiring was
// missing, not the capability.
const COWORK_BOOT_TS = Date.now();
let coworkTask = 'booting';
let coworkLastError: string | null = null;
let coworkPaused = false;

// A `pause` command from the board drops incoming Telegram updates. Registered
// before every other handler so pausing is total rather than partial.
bot.use(async (_ctx, next) => {
  if (coworkPaused) return;
  await next();
});

// Bot-to-bot loop guard (ORD-1564): drop updates sent by bots, unless the sender
// is on ZOE_ALLOWED_BOT_SENDERS (our own bots, default empty).
// Also: group send cap (3 a minute per group, alert to Zaal's DM on a trip),
// sender_chat/via_bot drop, dedupe, per-user cooldown, reply depth, BOT_READ_ONLY=1.
installLoopGuards(bot, {
  opsChatId: () => 0,
  exemptIds: () => [...ADMIN_IDS, getZaalDmId() ?? 0],
  onTrip: (chatId) => {
    alertDevops(bot, `loop guard: chat ${chatId} hit 3 messages in 60s, muted for 10 min`).catch(
      () => undefined,
    );
  },
});

// Routing policy: bot must NEVER post in the ZAO Festivals General topic.
// Anything that lacks an explicit message_thread_id when targeting that
// supergroup gets redirected to the Operations topic. Set OPS_TOPIC_ID via
// .env if it ever changes; default 2 matches current ZAO Festivals layout.
const ZAO_FESTIVALS_CHAT_ID = -1003960864140;
const OPS_TOPIC_ID = Number(process.env.OPS_TOPIC_ID ?? 2);
bot.api.config.use(async (prev, method, payload) => {
  if (method === 'sendMessage' || method === 'sendPhoto' || method === 'sendDocument' || method === 'sendVideo' || method === 'sendAnimation') {
    const p = payload as { chat_id?: number | string; message_thread_id?: number };
    const chatId = typeof p.chat_id === 'number' ? p.chat_id : Number(p.chat_id);
    if (chatId === ZAO_FESTIVALS_CHAT_ID && (p.message_thread_id == null || Number.isNaN(p.message_thread_id))) {
      p.message_thread_id = OPS_TOPIC_ID;
    }
  }
  return prev(method, payload);
});

// Agent-internal markup never reaches a human. ZAOOS#3383: on 2026-05-13 this
// bot posted a raw <think> block into #marketing as the message body, and it sat
// there as the channel preview for three and a half months. Nothing errored -
// Telegram accepted it and returned 200 - so no automated check could have
// caught it.
//
// The strip lives HERE, at the outbound boundary, rather than in each handler.
// The regex already existed in src/actions.ts but only on the JSON-parsing path,
// which is exactly how the one caller that mattered was missed. A boundary that
// each caller has to remember is a boundary that gets forgotten.
//
// The transformer itself now lives in agent-markup.ts as installAgentMarkupGuard,
// because this file was the ONLY bot that had it: ZOE (src/zoe/index.ts) sends
// model replies to Zaal on the same kind of path and had no strip at all.
installAgentMarkupGuard(bot);

// Register every chat we see (on first message).
bot.use(async (ctx, next) => {
  if (ctx.chat) {
    try {
      await ensureChatRegistered({
        chat_id: ctx.chat.id,
        chat_type: ctx.chat.type,
        title: 'title' in ctx.chat ? (ctx.chat.title ?? '') : '',
        forum_enabled: 'is_forum' in ctx.chat ? Boolean(ctx.chat.is_forum) : false,
      });
    } catch {
      /* ignore */
    }
  }
  await next();
});

async function currentMember(ctx: Context): Promise<TeamMember | null> {
  return resolveMember(ctx.from?.id, ctx.from?.username);
}

async function requireMember(ctx: Context): Promise<TeamMember | null> {
  const member = await currentMember(ctx);
  if (member) return member;
  const u = ctx.from?.username ? `@${ctx.from.username}` : 'your account';
  await ctx.reply(`Not on the roster yet. Ping Zaal to link ${u}.`);
  return null;
}

function isAdmin(ctx: Context): boolean {
  const id = ctx.from?.id;
  if (!id) return false;
  return ADMIN_IDS.includes(id);
}

// ---- Commands ---------------------------------------------------------------

bot.command('start', async (ctx) => {
  const member = await currentMember(ctx);
  if (member) {
    await ctx.reply(
      [
        `Hey ${member.name}. Hermes here - I read, I write, I ship.`,
        '',
        'I do two jobs:',
        '  1) save you typing on team ops (/mytodos /do /idea /circles /op /digest)',
        '  2) edit the ZAOstock site for you (/zsfb to log, /zsedit to actually ship a PR)',
        '',
        'Dashboard for full context: https://zaoos.com/stock/team',
        'Type /help for the full surface.',
      ].join('\n'),
    );
    return;
  }
  const u = ctx.from?.username ? `@${ctx.from.username}` : 'your account';
  await ctx.reply(
    [
      `Hey - Hermes here. I run the ZAOstock team ops + ship code edits to the site.`,
      `ZAO Festivals presents ZAOstock, Oct 3 in Ellsworth.`,
      '',
      `Don't recognize ${u} on the roster yet. Ping Zaal to link you.`,
      '',
      'Open to anyone: /status /help /ask /press',
      'Dashboard: https://zaoos.com/stock/team',
    ].join('\n'),
  );
});

bot.command('help', async (ctx) => {
  const isGroup = ctx.chat?.type !== 'private';
  await ctx.reply(
    [
      'Hermes - team ops + code edits. Dashboard has the full state.',
      '',
      'Edit the ZAOstock site:',
      '  /zsfb <text> - log feedback on /test, no PR (auto-tagged by section)',
      '  /zsedit <text> - ship the edit. I clone, write, critique, open a PR. Capped per day.',
      '  /fix [zaostock|zaoos] <issue> - admin: same loop, broader scope',
      '  /fix_status [run_id] - check open code runs',
      '',
      'Read team state:',
      '  /status - festival snapshot, top blockers',
      '  /mytodos - what you are owning',
      '  /mytodos_all - everything open across the team (claimable)',
      '  /mycontributions - your last 7 days',
      '  /digest morning|evening|week|retro - the brief I post automatically',
      '',
      'Tell me what happened:',
      '  /do <text> - I parse + update the board',
      '  /idea <text> - drop into the pool, Zaal sees daily',
      '  /note <text> - meeting note, goes to dashboard',
      '  /gemba <text> - quick standup log',
      '',
      'Ask me anything:',
      '  /ask <question> - LLM reply, no DB write',
      '  /whoami - confirm who I think you are',
      '  /regen - DM me to get a fresh dashboard login code (1/day; admin /regen <Name> to regen for someone else)',
      '',
      'Circles:',
      '  /circles - all 8 + who coordinates',
      '  /join <slug> - grab one (music, ops, partners, finance, merch, marketing, media, host)',
      '  /leave <slug> - step out',
      '  /mycircles - what you are in',
      '',
      '1-pagers (sponsor / partner / venue briefings):',
      '  /op - list',
      '  /op <slug> - read one',
      '  /op <slug> status <draft|review|final|sent|archived>',
      '  /op <slug> note <text> - log activity',
      '  /op <slug> share <recipient> - log a send',
      '  /op <slug> append <text> - extend the body',
      '',
      'External (anyone, no link needed):',
      '  /press - press kit + contact info',
      '',
      'Ops:',
      '  /chatinfo - chat + topic ids',
      isGroup
        ? '\n@mention me in a group to act. I respond only when tagged.'
        : '\nIn DM I auto-parse plain text. Just type what happened.',
      'Dashboard is your hub: https://zaoos.com/stock/team',
    ].join('\n'),
  );
});

bot.command('status', async (ctx) => {
  await ctx.reply(await buildStatus());
});

bot.command('mytodos', async (ctx) => {
  const member = await requireMember(ctx);
  if (!member) return;
  await ctx.reply(await buildMyTodos(member));
});

bot.command('mytodos_all', async (ctx) => {
  await ctx.reply(await buildAllOpenTodos());
});

bot.command('mycontributions', async (ctx) => {
  const member = await requireMember(ctx);
  if (!member) return;
  await ctx.reply(await buildMyContributions(member));
});

// /timeline-done <id-prefix or unique title fragment> - close out a stuck
// timeline entry without leaving Telegram. Was a 60-pending entry problem
// because the dashboard had no easy "mark done" UX. Now anyone in the team
// can clear them from chat.
bot.command('timeline_done', async (ctx) => {
  const member = await requireMember(ctx);
  if (!member) return;
  const arg = (ctx.match ?? '').trim();
  await ctx.reply(await markTimelineDone(arg, member));
});

bot.command('fix', async (ctx) => {
  const member = await resolveMember(ctx.from?.id, ctx.from?.username);
  await cmdFix(ctx, member);
});

bot.command('fix_status', async (ctx) => {
  await cmdFixStatus(ctx);
});

// /zsedit - team-facing direct edit of bettercallzaal/zaostock /test site.
// Open to all team members, target locked to zaostock, per-member daily cap,
// kill switch via ZSEDIT_DISABLED env. See bot/src/hermes/commands.ts.
bot.command('zsedit', async (ctx) => {
  const member = await resolveMember(ctx.from?.id, ctx.from?.username);
  await cmdZsEdit(ctx, member);
});

bot.command('press', async (ctx) => {
  await ctx.reply(
    [
      'ZAO Festivals presents ZAOstock - Year 1, Oct 3 2026, Ellsworth Maine.',
      '',
      'Press kit + 1-pagers: https://zaoos.com/stock/onepagers',
      'Public overview: https://zaoos.com/stock/onepagers/overview',
      'Landing page: https://zaoos.com/stock',
      '',
      'Run by The ZAO (ZTalent Artist Organization). Music first.',
      '',
      'For interviews, photo passes, sponsor inquiries, partnership:',
      '  zaal@thezao.com',
      '',
      'Newsletter: https://paragraph.com/@thezao',
    ].join('\n'),
  );
});

bot.command('gemba', async (ctx) => {
  const member = await requireMember(ctx);
  if (!member) return;
  await ctx.reply(await addGemba(member, ctx.match));
});

bot.command('idea', async (ctx) => {
  const member = await requireMember(ctx);
  if (!member) return;
  await ctx.reply(await addIdea(member, ctx.match));
});

bot.command('note', async (ctx) => {
  const member = await requireMember(ctx);
  if (!member) return;
  await ctx.reply(await addNote(member, ctx.match));
});

// /zsfb <comment> - low-friction ZAOstock /test feedback (open to all team).
// Saves to suggestions with [zsfb:<section>] prefix for downstream
// Hermes triage. Distinct from /idea so the /test backlog stays scoped.
bot.command('zsfb', async (ctx) => {
  const member = await requireMember(ctx);
  if (!member) return;
  await ctx.reply(await addZsFb(member, ctx.match ?? ''));
});

// /regen - mint a new dashboard login code.
// No arg + DM -> regen own code (any team member, daily-capped).
// With <Name> arg -> admin-only regen for someone else (DMs target if linked).
bot.command('regen', async (ctx) => {
  const member = await resolveMember(ctx.from?.id, ctx.from?.username);
  const arg = (ctx.match ?? '').toString().trim();
  if (arg) {
    await cmdRegenForName(ctx, member);
  } else {
    await cmdRegenSelf(ctx, member);
  }
});

bot.command('ask', async (ctx) => {
  const text = ctx.match?.trim();
  if (!text) {
    await ctx.reply('Usage: /ask <question>');
    return;
  }
  try {
    const reply = await ask(
      text,
      `You are Hermes, the ZAOstock team bot. You handle team ops + ship code edits to the ZAOstock site. Answer briefly (under 300 words). If the user is asking about festival state, tell them to use /status or /mytodos. If they want to change the site, tell them /zsfb (log) or /zsedit (ship).`,
    );
    await ctx.reply(reply.text);
  } catch (err) {
    await ctx.reply(`Couldn't reach LLM: ${err instanceof Error ? err.message : 'unknown'}`);
  }
});

bot.command('do', async (ctx) => {
  const member = await requireMember(ctx);
  if (!member) return;
  const text = ctx.match?.trim();
  if (!text) {
    await ctx.reply(
      'Usage: /do <natural language>. Examples:\n  /do add todo call Bangor Savings by Friday\n  /do mark Bangor Savings as contacted\n  /do add milestone merch order 2026-09-01',
    );
    return;
  }
  await ctx.reply('Working on it...');
  const result = await executeFromText(member, text);
  await ctx.reply(result.reply);
});

bot.command('chatinfo', async (ctx) => {
  const chat = ctx.chat;
  if (!chat) return;
  const threadId = ctx.message?.message_thread_id;
  const row = await getChatRow(chat.id);
  await ctx.reply(
    [
      'Chat info:',
      `  chat_id: ${chat.id}`,
      `  type: ${chat.type}`,
      `  title: ${'title' in chat ? chat.title ?? '(DM)' : '(DM)'}`,
      `  forum: ${'is_forum' in chat ? Boolean(chat.is_forum) : false}`,
      threadId != null
        ? `  message_thread_id: ${threadId}`
        : '  (no thread_id - posted in General or non-forum chat)',
      '',
      `  mode: ${row?.mode ?? 'unknown'}`,
      `  post_digests: ${row?.post_digests ?? false}`,
    ].join('\n'),
  );
});

// ---- Admin commands ---------------------------------------------------------

bot.command('setmode', async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply('Admin only.');
    return;
  }
  const parts = (ctx.match ?? '').trim().split(/\s+/);
  if (parts.length !== 2) {
    await ctx.reply('Usage: /setmode <chat_id> <team|devops|staging>');
    return;
  }
  const chatId = Number(parts[0]);
  const mode = parts[1] as 'team' | 'devops' | 'staging';
  if (!['team', 'devops', 'staging'].includes(mode)) {
    await ctx.reply('mode must be team | devops | staging');
    return;
  }
  await setChatMode(chatId, mode);
  await ctx.reply(`Set chat ${chatId} mode to ${mode}.`);
});

bot.command('setdigests', async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply('Admin only.');
    return;
  }
  const parts = (ctx.match ?? '').trim().split(/\s+/);
  if (parts.length !== 2) {
    await ctx.reply('Usage: /setdigests <chat_id> on|off');
    return;
  }
  const chatId = Number(parts[0]);
  const on = parts[1] === 'on';
  await setPostDigests(chatId, on);
  await ctx.reply(`Set chat ${chatId} post_digests to ${on}.`);
});

bot.command('link', async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply('Admin only.');
    return;
  }
  const raw = (ctx.match ?? '').trim();
  const m = raw.match(/^(@?\S+)\s+(.+)$/);
  if (!m) {
    await ctx.reply('Usage: /link @username Member Name\nExample: /link @dfreshmaker DFresh');
    return;
  }
  const [, username, memberName] = m;
  const res = await linkUsernameToMember(username, memberName);
  if (!res.ok) {
    await ctx.reply(`Link failed: ${res.reason}`);
    return;
  }
  await ctx.reply(
    `Linked @${res.member.telegram_username} -> ${res.member.name} (${res.member.role}${
      res.member.scope ? ` / ${res.member.scope}` : ''
    }).`,
  );
});

bot.command('unlink', async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply('Admin only.');
    return;
  }
  const raw = (ctx.match ?? '').trim();
  if (!raw) {
    await ctx.reply('Usage: /unlink @username');
    return;
  }
  const res = await unlinkUsername(raw);
  if (!res.ok) {
    await ctx.reply(res.reason);
    return;
  }
  await ctx.reply(`Unlinked @${raw.replace(/^@/, '').toLowerCase()} (was ${res.name}).`);
});

bot.command('whoami', async (ctx) => {
  const member = await currentMember(ctx);
  if (!member) {
    const u = ctx.from?.username ? `@${ctx.from.username}` : '(no username)';
    await ctx.reply(`Not linked. Your Telegram: id=${ctx.from?.id ?? '?'}, ${u}`);
    return;
  }
  await ctx.reply(
    `${member.name} (${member.role}${member.scope ? ` / ${member.scope}` : ''}) - linked via @${member.telegram_username ?? '(id only)'}.`,
  );
});

bot.command('ping', async (ctx) => {
  await ctx.reply(`pong ${Date.now()}`);
});

bot.command('version', async (ctx) => {
  const buildDate = new Date().toISOString().slice(0, 10);
  await ctx.reply(`v1.6 hermes loop (build: ${buildDate})`);
});

bot.command('uptime', async (ctx) => {
  const seconds = Math.floor(process.uptime());
  await ctx.reply(`Bot has been alive for ${seconds} seconds`);
});

bot.command('health', async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply('Admin only.');
    return;
  }
  await ctx.reply(await buildHealthReport());
});

bot.command('digest', async (ctx) => {
  const which = (ctx.match ?? '').trim().toLowerCase();
  let text: string;
  try {
    if (which === 'evening') {
      const r = await eveningRecap();
      text = r ?? 'No activity to recap today. Evening digest is silent when the board is quiet.';
    } else if (which === 'week') text = await weekAheadDigest();
    else if (which === 'retro') text = await fridayRetro();
    else text = await morningDigest();
  } catch (err) {
    text = `Digest failed: ${err instanceof Error ? err.message : 'unknown'}`;
  }
  await ctx.reply(text);
});

// ---- One-pagers (sponsor/partner/venue briefings) --------------------------

bot.command('op', async (ctx) => {
  const member = await currentMember(ctx);
  await cmdOp(ctx, member);
});

bot.command('team', async (ctx) => {
  await ctx.reply(await buildTeamRoster());
});

// ---- Circles governance commands -------------------------------------------

bot.command('circles', async (ctx) => {
  await cmdCircles(ctx);
});

bot.command('join', async (ctx) => {
  const member = await requireMember(ctx);
  if (!member) return;
  const slug = (ctx.match ?? '').trim().toLowerCase();
  if (!slug) {
    await ctx.reply('Usage: /join <circle-slug>\nExample: /join music');
    return;
  }
  await cmdJoin(ctx, member, slug);
});

bot.command('leave', async (ctx) => {
  const member = await requireMember(ctx);
  if (!member) return;
  const slug = (ctx.match ?? '').trim().toLowerCase();
  if (!slug) {
    await ctx.reply('Usage: /leave <circle-slug>');
    return;
  }
  await cmdLeave(ctx, member, slug);
});

bot.command('mycircles', async (ctx) => {
  const member = await requireMember(ctx);
  if (!member) return;
  await cmdMyCircles(ctx, member);
});

bot.command('coordinators', async (ctx) => {
  await cmdCoordinators(ctx);
});

bot.command('charter', async (ctx) => {
  const slug = (ctx.match ?? '').trim();
  await cmdCharter(ctx, slug || undefined);
});

bot.command('board', async (ctx) => {
  await cmdBoard(ctx);
});

// ---- Free-text + @mention handler ------------------------------------------

let cachedUsername: string | null = null;
async function ensureUsername(): Promise<string> {
  if (cachedUsername) return cachedUsername;
  const me = await bot.api.getMe();
  cachedUsername = me.username?.toLowerCase() ?? '';
  return cachedUsername;
}

bot.on('message:text', async (ctx) => {
  const text = ctx.message.text.trim();
  if (text.startsWith('/')) return; // commands handled above
  const chatType = ctx.chat?.type ?? 'private';

  if (chatType === 'private') {
    const member = await requireMember(ctx);
    if (!member) return;
    await ctx.reply('Working on it...');
    const result = await executeFromText(member, text);
    await ctx.reply(result.reply);
    return;
  }

  // Group / supergroup: respond ONLY when @-mentioned conversationally.
  // Substring match was too eager (broadcasts that mention the bot in body
  // text trigger replies). Now we require:
  //   1. A mention entity (Telegram-tagged, not just text)
  //   2. The mention is at offset 0 (first token) — i.e. directed at the bot
  const username = await ensureUsername();
  if (!username) return;
  const entities = ctx.message.entities ?? [];
  const directlyAddressed = entities.some(
    (e) =>
      e.offset === 0 &&
      (e.type === 'mention' || e.type === 'text_mention') &&
      text.slice(0, e.length).toLowerCase() === `@${username}`,
  );
  if (!directlyAddressed) return;

  const member = await requireMember(ctx);
  if (!member) return;

  const cleaned = text.replace(new RegExp(`^@${username}\\s*`, 'i'), '').trim();
  if (!cleaned) {
    await ctx.reply(`Hi ${member.name}. Tag me with something like "@${username} add todo X" or ask a question.`);
    return;
  }
  await ctx.reply('Working on it...');
  const result = await executeFromText(member, cleaned);
  await ctx.reply(result.reply);
});

// ---- Error hook -------------------------------------------------------------

bot.catch((err) => {
  console.error('[zaostock-bot] error:', err);
  coworkLastError = err?.message ?? String(err);
  void reportEvent('error', coworkLastError, { unit: 'zaostock-bot' });
  alertDevops(bot, `error: ${err?.message ?? String(err)}`).catch(() => undefined);
});

// ---- Process-level safety net ----------------------------------------------
// The grammy bot.catch hook only covers errors thrown inside update handlers.
// Fire-and-forget work (mirrorTurn, bonfire relays, schedulers) and async code
// outside the update loop can still reject unhandled and crash the process
// silently. Capture both at the process level so nothing dies without a trace.
// NOTE: a hosted error tracker (Sentry) would need @sentry/node added as a dep
// (pending sign-off); until then we route through the existing devops alert.
process.on('unhandledRejection', (reason) => {
  const msg = reason instanceof Error ? `${reason.message}\n${reason.stack ?? ''}` : String(reason);
  console.error('[zaostock-bot] unhandledRejection:', msg);
  alertDevops(bot, `unhandledRejection: ${msg.slice(0, 500)}`).catch(() => undefined);
});

process.on('uncaughtException', (err) => {
  console.error('[zaostock-bot] uncaughtException:', err);
  // Best-effort alert, then let the process exit so the supervisor (systemd)
  // restarts a clean instance rather than limping on in a corrupt state.
  alertDevops(bot, `uncaughtException: ${err.message}`)
    .catch(() => undefined)
    .finally(() => process.exit(1));
});

// ---- Startup ---------------------------------------------------------------

console.log('[zaostock-bot] starting...');
// Heartbeat to the coworking status board (dormant unless COWORK_API_URL/TOKEN set).
// The 4th argument is evaluated per tick, so the board shows what the bot is
// doing now rather than only that it is alive.
startHeartbeat(60_000, () => 'up', { unit: 'zaostock-bot' }, () => ({
  current_task: coworkTask,
  last_error: coworkLastError,
  uptime_s: Math.round((Date.now() - COWORK_BOOT_TS) / 1000),
}));
bot.start({
  onStart: async (info) => {
    console.log(`[zaostock-bot] running as @${info.username}`);
    cachedUsername = info.username.toLowerCase();
    coworkTask = 'idle (polling)';
    void reportEvent('startup', `online as @${info.username}`, { unit: 'zaostock-bot' });
    scheduleAll(bot, (err, label) => {
      console.error(`[schedule] ${label} failed:`, err);
      alertDevops(bot, `${label} digest failed: ${err instanceof Error ? err.message : 'unknown'}`).catch(
        () => undefined,
      );
    });
    alertDevops(bot, `bot started · @${info.username} · ${new Date().toISOString()}`).catch(() => undefined);
  },
});

process.on('SIGTERM', () => {
  alertDevops(bot, 'bot stopping (SIGTERM)').catch(() => undefined);
  bot.stop();
});
process.on('SIGINT', () => {
  alertDevops(bot, 'bot stopping (SIGINT)').catch(() => undefined);
  bot.stop();
});

// ---- Cowork control-plane poller --------------------------------------------
// Lifecycle only (pause/resume). onRunTask/onAsk are deliberately omitted:
// lib/cowork.ts reports unsupported commands as a clear error result rather than
// dropping them, so the board shows an honest outcome instead of silence.
startCommandPoller({
  onPause: () => {
    coworkPaused = true;
    coworkTask = 'paused';
    void reportEvent('paused', 'paused via control plane', { unit: 'zaostock-bot' });
  },
  onResume: () => {
    coworkPaused = false;
    coworkTask = 'idle (polling)';
    void reportEvent('resumed', 'resumed via control plane', { unit: 'zaostock-bot' });
  },
});
