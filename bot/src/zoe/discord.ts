/**
 * ZOE Discord surface — responsive assistant in the ZAO Discord.
 *
 * Boots a discord.js client that reads channels for context but only responds
 * when pinged/@mentioned or DM'd. NEVER posts proactively. Reuses ZOE's
 * existing answer brain (concierge) to generate replies in ZOE's voice.
 *
 * Env config:
 * - DISCORD_BOT_TOKEN: bot token from Discord Developer Portal
 * - DISCORD_ZAAL_ID: Zaal's Discord user ID (optional, for owner-only logic)
 * - DISCORD_COMMUNITY_ASKS_ENABLED: set to "1" to enable Stage 1b approval flow
 *   (non-owner messages route through Zaal for button-approval before sending)
 *
 * - DISCORD_CHANNEL_READ: "0" turns whole-channel reading off (default on)
 *
 * Intents:
 * - Guilds, Guild Messages, Direct Messages (not privileged)
 * - Message Content (privileged), unless DISCORD_CHANNEL_READ=0. Zaal,
 *   2026-10-18: ZOE helps in the ZAO Discords, so an @mention reply sees the
 *   channel's recent messages. It still only REPLIES to DMs and @mentions.
 *   The Portal toggle must match, or Discord closes the gateway with 4014.
 *   Doc 2685 D2 had dropped this intent when ZOE read only DMs and @mentions.
 *
 * Other people's turns are capped per hour (DISCORD_TURNS_PER_HOUR, default 6;
 * doc 2685 D1). Zaal's are not.
 */

import { toolPolicyForScope } from './scope-lock';
import {
  Client,
  GatewayIntentBits,
  ChannelType,
  EmbedBuilder,
  ButtonBuilder,
  ButtonStyle,
  ActionRowBuilder,
  MessageFlags,
  PermissionFlagsBits,
  type ActionRowData,
  type ApplicationCommandDataResolvable,
  type ButtonComponentData,
  ComponentType,
  GuildScheduledEventEntityType,
  GuildScheduledEventPrivacyLevel,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Guild,
  type GuildMember,
  type GuildTextBasedChannel,
  type Message,
  type TextBasedChannel,
} from 'discord.js';
import { discordIcmEnabled, zaoGroundingFor } from './brand-brain';
import { runConciergeTurn } from './concierge';
import { buildMemoryBlocks } from './memory';
import {
  communityAskOutcome,
  DISCORD_CONTEXT_MESSAGES,
  discordChannelRead,
  discordScopeFor,
  discordShouldReply,
  discordTurnAllowed,
  discordTurnsPerHour,
  formatChannelContext,
  mentionsZoe,
} from './discord-scope';
import { appendGap, extractGap, gapLogEnabled } from './capability-gaps';
import { featureRan } from './feature-ran';
import { markAsked, NAME_SAVED_PUBLIC_LINE, peopleLogEnabled, recordPersonTurn } from './people';
import { MEMBER_DM_LIMIT_LINE, newMemberDmLimiter } from './member-dm';
import {
  allowAlert,
  newAlertLimiter,
  newRecentPosts,
  parseSpamButton,
  recordPost,
  SPAM_ALERT_SCORE,
  SPAM_BUTTON_PREFIX,
  type SpamAction,
  spamAlertText,
  spamButtonId,
  spamWatchEnabled,
  scoreSpam,
} from './discord-spam';
import {
  appendJoinLog,
  inRows,
  inviteUsed,
  parseRoleButton,
  ROLE_BUTTON_PREFIX,
  ROLE_PICKER_TEXT,
  roleButtonId,
  safeSelfRole,
  selfRoleNames,
  welcomeChannelName,
  welcomeEnabled,
  welcomeText,
} from './discord-welcome';
import {
  allowFeedbackCard,
  buildFeedbackCard,
  feedbackChannels,
  feedbackProject,
  newFeedbackLimiter,
  shouldCaptureFeedback,
  writeFeedbackOrder,
} from './discord-feedback';
import { addTeamTask } from './team-tracker';
import { createOrderRow } from './agent-orders';
import {
  ADMIN_REFUSAL_LINE,
  ARCHIVE_POST_PERMS,
  type AdminEnv,
  appendAdminLog,
  archivePerms,
  discordAdminEnabled,
  isDiscordOwner,
  overridesToClear,
  parseAdminCommand,
  runAdminCommand,
} from './discord-admin';
import cron from 'node-cron';
import {
  buildDiscordDigest,
  claimDigestDay,
  DIGEST_CRON,
  DIGEST_FETCH_LIMIT,
  DIGEST_WINDOW_MS,
  type DigestChannel,
  discordDigestEnabled,
  releaseDigestDay,
} from './discord-digest';
import { ADMIN_SLASH_COMMANDS, ADMIN_SLASH_NAMES, KICK_CONFIRM_PREFIX, slashToAdminCommand } from './discord-slash';
import { config as loadEnv } from 'dotenv';

loadEnv();

const DISCORD_BOT_TOKEN = process.env.DISCORD_BOT_TOKEN;
const DISCORD_ZAAL_ID = process.env.DISCORD_ZAAL_ID;
const COMMUNITY_ASKS_ENABLED = process.env.DISCORD_COMMUNITY_ASKS_ENABLED === '1';
const CHANNEL_READ = discordChannelRead();

const turnLimiter = newMemberDmLimiter();
const feedbackLimiter = newFeedbackLimiter();

/**
 * A post in a feedback channel (discord-feedback.ts) becomes a board card.
 * Runs alongside the normal handler and never replies in the channel; a cap or
 * a board failure is logged, not shown.
 */
async function captureFeedback(message: Message<true>): Promise<void> {
  const name = 'name' in message.channel ? message.channel.name : '';
  if (!shouldCaptureFeedback({ channelName: name, bot: message.author.bot, content: message.content }, feedbackChannels())) return;
  if (!allowFeedbackCard(feedbackLimiter, message.author.id, Date.now())) {
    console.log(`[zoe/discord-feedback] cap reached, not carded: ${message.url}`);
    return;
  }
  const post = {
    guildName: message.guild.name,
    channelName: name,
    authorName: message.member?.displayName ?? message.author.username,
    content: message.content,
    url: message.url,
    postedAt: message.createdAt,
  };
  const card = buildFeedbackCard(post, feedbackProject());
  const res = await addTeamTask(card);
  await writeFeedbackOrder(post, createOrderRow);
  if (res.ok) {
    console.log(`[zoe/discord-feedback] carded ${message.url}`);
    featureRan('discord-feedback', name);
  } else {
    console.error(`[zoe/discord-feedback] board write failed for ${message.url}: ${res.error}`);
  }
}

// Maximum message length for Discord (2000 chars).
const DISCORD_MAX = 1990;

/** Pending community messages awaiting Zaal approval. Keyed by approval-token. */
const pendingCommunityMessages = new Map<
  string,
  // askedId: the person whose draft carries the one-time name question, marked asked once it is sent.
  { reply: string; channel: TextBasedChannel; messageId: string; senderName: string; askedId?: string }
>();

/**
 * Split a long string into Discord-sized chunks, preferring paragraph then
 * line then word boundaries. Falls back to a hard cut if no boundary is found.
 */
function chunkMessage(text: string, max = DISCORD_MAX): string[] {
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
 * The guild operations discord-admin.ts runs, bound to the server and the
 * channel the command was sent in (null for a kick confirmation, which needs
 * none). Only reached for Zaal's own "admin:" messages and slash commands.
 */
const ADMIN_AUDIT_REASON = 'ZOE admin command, run by Zaal';
function discordAdminEnv(guild: Guild, here: GuildTextBasedChannel | null): AdminEnv {
  const fetchChannel = async (id: string) => {
    const ch = await guild.channels.fetch(id).catch(() => null);
    if (!ch) throw new Error('that channel is not in this server');
    return ch;
  };
  return {
    async findCategory(name) {
      const c = guild.channels.cache.find(
        (ch) => ch.type === ChannelType.GuildCategory && ch.name.toLowerCase() === name.toLowerCase(),
      );
      return c ? { id: c.id, name: c.name } : null;
    },
    async createCategory(name) {
      const c = await guild.channels.create({ name, type: ChannelType.GuildCategory });
      return { id: c.id, name: c.name };
    },
    async createTextChannel(name, parentId) {
      const c = await guild.channels.create({ name, type: ChannelType.GuildText, parent: parentId });
      return { id: c.id, name: c.name };
    },
    async channelName(id) {
      const ch = await guild.channels.fetch(id).catch(() => null);
      return ch ? ch.name : null;
    },
    async renameChannel(id, name) {
      await (await fetchChannel(id)).setName(name);
    },
    async archiveChannel(id, archiveCategoryId) {
      const ch = await fetchChannel(id);
      if (ch.isThread()) throw new Error('a thread cannot be archived this way; it archives itself');
      await ch.setParent(archiveCategoryId, { lockPermissions: false });
      await ch.permissionOverwrites.edit(guild.roles.everyone, archivePerms(false));
      // A role or member override that ALLOWS posting beats the @everyone deny,
      // so clear those allows (set neutral, not deny). Evaluator note, #4022.
      const postBits = ARCHIVE_POST_PERMS.map((p) => PermissionFlagsBits[p]);
      const toClear = overridesToClear(ch.permissionOverwrites.cache.values(), guild.roles.everyone.id, postBits);
      for (const id of toClear) await ch.permissionOverwrites.edit(id, archivePerms(null));
      return { cleared: toClear.length };
    },
    async createThread(name) {
      if (!here || here.type !== ChannelType.GuildText) throw new Error('threads start from a text channel');
      const th = await here.threads.create({ name });
      return { id: th.id, name: th.name };
    },
    async setPinned(channelId, messageId, pin) {
      const ch = channelId ? await fetchChannel(channelId) : here;
      if (!ch || !ch.isTextBased()) throw new Error('that channel has no messages to pin');
      const target = await ch.messages.fetch(messageId);
      await (pin ? target.pin() : target.unpin());
    },
    ownerId: DISCORD_ZAAL_ID,
    selfId: guild.client.user?.id,
    // A single member fetch by id needs no privileged members intent.
    async member(userId) {
      const m = await guild.members.fetch(userId).catch(() => null);
      return m ? { name: m.displayName, manageable: m.manageable, moderatable: m.moderatable, kickable: m.kickable } : null;
    },
    async role(roleId) {
      const r = await guild.roles.fetch(roleId).catch(() => null);
      return r ? { name: r.name, editable: r.editable } : null;
    },
    async setRole(userId, roleId, give) {
      const m = await guild.members.fetch(userId);
      await (give ? m.roles.add(roleId, ADMIN_AUDIT_REASON) : m.roles.remove(roleId, ADMIN_AUDIT_REASON));
    },
    async setNick(userId, nick) {
      await (await guild.members.fetch(userId)).setNickname(nick, ADMIN_AUDIT_REASON);
    },
    async timeout(userId, ms) {
      await (await guild.members.fetch(userId)).timeout(ms, ADMIN_AUDIT_REASON);
    },
    // Reached only from a confirmed kick (runAdminCommand's kick case).
    async kick(userId, reason) {
      await (await guild.members.fetch(userId)).kick(reason);
    },
    async voiceChannel(id) {
      const ch = await guild.channels.fetch(id).catch(() => null);
      return ch && (ch.type === ChannelType.GuildVoice || ch.type === ChannelType.GuildStageVoice) ? { name: ch.name } : null;
    },
    // Members-only (GuildOnly); Administrator covers Manage Events.
    async createEvent(e) {
      const base = {
        name: e.name,
        scheduledStartTime: e.start,
        scheduledEndTime: e.end,
        privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
        reason: ADMIN_AUDIT_REASON,
        ...(e.description ? { description: e.description } : {}),
      } as const;
      const ev = e.channelId
        ? await guild.scheduledEvents.create({
            ...base,
            entityType:
              (await guild.channels.fetch(e.channelId))?.type === ChannelType.GuildStageVoice
                ? GuildScheduledEventEntityType.StageInstance
                : GuildScheduledEventEntityType.Voice,
            channel: e.channelId,
          })
        : await guild.scheduledEvents.create({
            ...base,
            entityType: GuildScheduledEventEntityType.External,
            entityMetadata: { location: e.location ?? '' },
          });
      return { id: ev.id, url: ev.url };
    },
  };
}

/** Reasons for kicks waiting on Zaal's Confirm press, by user id. Ten minutes. */
const pendingKicks = new Map<string, { reason?: string; at: number }>();
const KICK_CONFIRM_MS = 10 * 60_000;

// Plain component data rather than ButtonBuilder: the builders package here
// types against a different discord-api-types than discord.js (buildApprovalRow
// works around the same thing with a cast).
function kickConfirmRow(userId: string): ActionRowData<ButtonComponentData> {
  return {
    type: ComponentType.ActionRow,
    components: [
      { type: ComponentType.Button, customId: `${KICK_CONFIRM_PREFIX}${userId}`, label: 'Confirm kick', style: ButtonStyle.Danger },
      { type: ComponentType.Button, customId: `zadm_kickno_${userId}`, label: 'Cancel', style: ButtonStyle.Secondary },
    ],
  };
}

/**
 * A slash command from discord-slash.ts. Same rules as "admin:" text: flag on,
 * in a server, Zaal only, logged either way. Every reply is ephemeral, so only
 * Zaal sees it, and pings nobody.
 */
async function handleAdminSlash(i: ChatInputCommandInteraction): Promise<void> {
  const by = i.user.id;
  if (!discordAdminEnabled()) {
    await i.reply({ content: 'Admin commands are off right now.', flags: MessageFlags.Ephemeral });
    return;
  }
  if (!i.inCachedGuild()) {
    await appendAdminLog({ action: `/${i.commandName}`, ok: false, by, refused: 'not in a server' });
    await i.reply({ content: 'Run admin commands in the server.', flags: MessageFlags.Ephemeral });
    return;
  }
  if (!isDiscordOwner(by, DISCORD_ZAAL_ID)) {
    await appendAdminLog({ action: `/${i.commandName}`, ok: false, by, guildId: i.guildId, refused: 'not owner' });
    await i.reply({ content: ADMIN_REFUSAL_LINE, flags: MessageFlags.Ephemeral });
    return;
  }
  if (i.commandName === 'roles') {
    await i.deferReply({ ephemeral: true });
    await postRolePicker(i);
    return;
  }
  const cmd = slashToAdminCommand(i.commandName, {
    sub: i.options.getSubcommand(false),
    string: (n) => i.options.getString(n),
    integer: (n) => i.options.getInteger(n),
    id: (n) => {
      const v = i.options.get(n)?.value;
      return typeof v === 'string' ? v : null;
    },
  });
  if (!cmd) return;
  await i.deferReply({ ephemeral: true });
  const here = i.channel?.isTextBased() ? i.channel : null;
  const result = await runAdminCommand(cmd, discordAdminEnv(i.guild, here));
  const action = result.confirmKick ? 'kick-asked' : result.action;
  await appendAdminLog({ action, ok: result.ok, target: result.target, by, guildId: i.guildId });
  console.log(`[zoe/discord-admin] /${action} ${result.ok ? 'ok' : 'failed'} in guild ${i.guildId}`);
  if (result.ok) featureRan('discord-admin', `/${action}`);
  if (result.confirmKick && cmd.kind === 'kick') {
    pendingKicks.set(result.confirmKick, { reason: cmd.reason, at: Date.now() });
  }
  await i.editReply({
    content: result.reply,
    allowedMentions: { parse: [] },
    components: result.confirmKick ? [kickConfirmRow(result.confirmKick)] : [],
  });
}

/** The Confirm or Cancel press under a /kick. Zaal only, and only within ten minutes. */
async function handleKickButton(i: ButtonInteraction): Promise<void> {
  const by = i.user.id;
  const confirm = i.customId.startsWith(KICK_CONFIRM_PREFIX);
  const userId = i.customId.slice(confirm ? KICK_CONFIRM_PREFIX.length : 'zadm_kickno_'.length);
  if (!discordAdminEnabled() || !i.inCachedGuild() || !isDiscordOwner(by, DISCORD_ZAAL_ID)) {
    await appendAdminLog({ action: 'kick', ok: false, by, target: userId, refused: 'button: not owner, no server, or flag off' });
    await i.reply({ content: ADMIN_REFUSAL_LINE, flags: MessageFlags.Ephemeral });
    return;
  }
  const pending = pendingKicks.get(userId);
  pendingKicks.delete(userId);
  if (!confirm) {
    await i.update({ content: 'Not kicked.', components: [] });
    return;
  }
  if (!pending || Date.now() - pending.at > KICK_CONFIRM_MS) {
    await i.update({ content: 'That confirmation expired. Run /kick again.', components: [] });
    return;
  }
  const result = await runAdminCommand({ kind: 'kick', userId, confirmed: true, reason: pending.reason }, discordAdminEnv(i.guild, null));
  await appendAdminLog({ action: 'kick', ok: result.ok, target: userId, by, guildId: i.guildId });
  console.log(`[zoe/discord-admin] kick ${result.ok ? 'ok' : 'failed'} in guild ${i.guildId}`);
  if (result.ok) featureRan('discord-admin', 'kick');
  await i.update({ content: result.reply, components: [], allowedMentions: { parse: [] } });
}

const recentPosts = newRecentPosts();
const spamAlerts = newAlertLimiter();
/** Spam kicks waiting on Zaal's second press, by "guild:user". Ten minutes. */
const pendingSpamKicks = new Map<string, number>();

function spamRow(guildId: string, userId: string, actions: Array<[SpamAction, string, ButtonStyle.Danger | ButtonStyle.Secondary]>): ActionRowData<ButtonComponentData> {
  return {
    type: ComponentType.ActionRow,
    components: actions.map(([a, label, style]) => ({ type: ComponentType.Button, customId: spamButtonId(a, guildId, userId), label, style })),
  };
}

/**
 * Spam watch (discord-spam.ts, ZOE_DISCORD_SPAM_WATCH=1): score a guild message
 * and, past the line, DM Zaal the reasons with buttons. Never touches the
 * message or the member itself. Zaal, server admins and moderators are skipped.
 */
async function watchForSpam(message: Message<true>, client: Client): Promise<void> {
  if (!DISCORD_ZAAL_ID || message.author.id === DISCORD_ZAAL_ID) return;
  const perms = message.member?.permissions;
  if (perms?.has(PermissionFlagsBits.Administrator) || perms?.has(PermissionFlagsBits.ManageMessages)) return;
  const now = Date.now();
  const verdict = scoreSpam({
    content: message.content,
    accountAgeMs: now - message.author.createdTimestamp,
    canMentionEveryone: !!perms?.has(PermissionFlagsBits.MentionEveryone),
    sameTextOtherChannels: message.content.trim() ? recordPost(recentPosts, message.author.id, message.channelId, message.content, now) : 0,
  });
  if (verdict.score < SPAM_ALERT_SCORE) return;
  if (!allowAlert(spamAlerts, message.author.id, now)) return;
  const text = spamAlertText({
    authorName: message.member?.displayName ?? message.author.username,
    channelName: 'name' in message.channel ? message.channel.name : 'channel',
    content: message.content,
    url: message.url,
    verdict,
  });
  // Buttons only while admin commands are on; otherwise the alert is information.
  const components = discordAdminEnabled()
    ? [
        spamRow(message.guildId, message.author.id, [
          ['to60', 'Timeout 1 hour', ButtonStyle.Secondary],
          ['to1440', 'Timeout 1 day', ButtonStyle.Secondary],
          ['kick', 'Kick', ButtonStyle.Danger],
          ['ignore', 'Ignore', ButtonStyle.Secondary],
        ]),
      ]
    : [];
  const zaal = await client.users.fetch(DISCORD_ZAAL_ID);
  // SuppressEmbeds as well as the defanged text: no preview of anything in it.
  await zaal.send({ content: text, components, allowedMentions: { parse: [] }, flags: MessageFlags.SuppressEmbeds });
  console.log(`[zoe/discord-spam] alerted Zaal, score ${verdict.score}: ${message.url}`);
  featureRan('discord-spam', String(verdict.score));
}

/**
 * A press under a spam alert, in Zaal's DM. The server comes from the button
 * id. Zaal only, admin on; kick needs a second press within ten minutes.
 */
async function handleSpamButton(i: ButtonInteraction, client: Client): Promise<void> {
  const by = i.user.id;
  const b = parseSpamButton(i.customId);
  const guild = b ? client.guilds.cache.get(b.guildId) : undefined;
  if (!b || !guild || !discordAdminEnabled() || !isDiscordOwner(by, DISCORD_ZAAL_ID)) {
    await appendAdminLog({ action: 'spam-button', ok: false, by, target: b?.userId, refused: 'not owner, unknown server, or flag off' });
    await i.reply({ content: ADMIN_REFUSAL_LINE, flags: MessageFlags.Ephemeral });
    return;
  }
  const key = `${b.guildId}:${b.userId}`;
  const done = async (reply: string, action: string, ok: boolean): Promise<void> => {
    await appendAdminLog({ action, ok, target: b.userId, by, guildId: b.guildId });
    if (ok) featureRan('discord-spam', action);
    await i.update({ content: `${i.message.content}

${reply}`, components: [], allowedMentions: { parse: [] } });
  };
  if (b.action === 'ignore') {
    pendingSpamKicks.delete(key);
    await done('Ignored.', 'spam-ignore', true);
    return;
  }
  if (b.action === 'kick') {
    pendingSpamKicks.set(key, Date.now());
    await i.update({
      content: `${i.message.content}

Kick them? They can rejoin with an invite.`,
      components: [spamRow(b.guildId, b.userId, [['kickyes', 'Confirm kick', ButtonStyle.Danger], ['ignore', 'Cancel', ButtonStyle.Secondary]])],
      allowedMentions: { parse: [] },
    });
    return;
  }
  if (b.action === 'kickyes') {
    const at = pendingSpamKicks.get(key);
    pendingSpamKicks.delete(key);
    if (!at || Date.now() - at > KICK_CONFIRM_MS) {
      await done('That confirmation expired. Use /kick in the server.', 'spam-kick', false);
      return;
    }
    const r = await runAdminCommand({ kind: 'kick', userId: b.userId, confirmed: true, reason: 'Spam, flagged by ZOE, kicked by Zaal' }, discordAdminEnv(guild, null));
    await done(r.reply, 'spam-kick', r.ok);
    return;
  }
  const minutes = b.action === 'to60' ? 60 : 1440;
  const r = await runAdminCommand({ kind: 'timeout', userId: b.userId, minutes }, discordAdminEnv(guild, null));
  await done(r.reply, 'spam-timeout', r.ok);
}

/**
 * The self-role buttons (discord-welcome.ts): one per role named in
 * ZOE_DISCORD_SELF_ROLES that exists here and sits below ZOE's role. Empty
 * when none qualify.
 */
function roleRows(guild: Guild): ActionRowData<ButtonComponentData>[] {
  const wanted = new Set(selfRoleNames().map((n) => n.toLowerCase()));
  const roles = [...guild.roles.cache.values()]
    .filter((r) => wanted.has(r.name.toLowerCase()) && r.editable && safeSelfRole(r.permissions) && r.id !== guild.roles.everyone.id)
    .sort((a, b) => b.position - a.position);
  return inRows(roles).map((row) => ({
    type: ComponentType.ActionRow,
    components: row.map((r) => ({ type: ComponentType.Button, customId: roleButtonId(r.id), label: r.name.slice(0, 80), style: ButtonStyle.Secondary })),
  }));
}

/** /roles post: Zaal puts the picker in the channel he ran it in. */
async function postRolePicker(i: ChatInputCommandInteraction<'cached'>): Promise<void> {
  const rows = roleRows(i.guild);
  const here = i.channel;
  if (rows.length === 0 || !here?.isTextBased()) {
    await i.editReply({ content: 'No roles to offer. Set ZOE_DISCORD_SELF_ROLES to role names that sit below my role.' });
    return;
  }
  await here.send({ content: ROLE_PICKER_TEXT, components: rows, allowedMentions: { parse: [] } });
  await appendAdminLog({ action: '/roles post', ok: true, by: i.user.id, guildId: i.guildId, target: here.id });
  featureRan('discord-roles', 'post');
  await i.editReply({ content: 'Posted the role picker.' });
}

/**
 * Anyone's press on a role button: add or remove that role for THEMSELVES.
 * Only a role still named in ZOE_DISCORD_SELF_ROLES and still below ZOE's role,
 * so an old button cannot hand out a role that was taken off the list.
 */
async function handleRoleButton(i: ButtonInteraction): Promise<void> {
  const roleId = parseRoleButton(i.customId);
  if (!roleId || !i.inCachedGuild()) {
    await i.reply({ content: 'That button does not work here.', flags: MessageFlags.Ephemeral });
    return;
  }
  const role = i.guild.roles.cache.get(roleId);
  const allowed = new Set(selfRoleNames().map((n) => n.toLowerCase()));
  if (!role || !allowed.has(role.name.toLowerCase()) || !role.editable || !safeSelfRole(role.permissions)) {
    await i.reply({ content: 'That role is not one you can pick yourself any more.', flags: MessageFlags.Ephemeral });
    return;
  }
  const member: GuildMember = i.member;
  const has = member.roles.cache.has(role.id);
  await (has ? member.roles.remove(role, 'Picked by the member') : member.roles.add(role, 'Picked by the member'));
  featureRan('discord-roles', has ? 'remove' : 'add');
  await i.reply({ content: has ? `Removed ${role.name}.` : `Added ${role.name}.`, flags: MessageFlags.Ephemeral });
}

/** Invite use counts per server, to tell which invite a new member used. */
const inviteUses = new Map<string, Map<string, number>>();

async function readInvites(guild: Guild): Promise<Map<string, number> | null> {
  try {
    const invites = await guild.invites.fetch();
    return new Map([...invites.values()].map((v) => [v.code, v.uses ?? 0]));
  } catch (err) {
    console.error(`[zoe/discord-welcome] could not read invites in ${guild.id}: ${(err as Error).message}`);
    return null;
  }
}

/** A new member (ZOE_DISCORD_WELCOME=1): record the invite privately, then greet them with the role buttons. */
async function welcomeMember(member: GuildMember): Promise<void> {
  const guild = member.guild;
  const after = await readInvites(guild);
  const code = after ? inviteUsed(inviteUses.get(guild.id) ?? new Map(), after) : null;
  if (after) inviteUses.set(guild.id, after);
  const inviter = code ? (await guild.invites.fetch(code).catch(() => null))?.inviterId ?? undefined : undefined;
  await appendJoinLog({ guildId: guild.id, userId: member.id, invite: code, ...(inviter ? { inviter } : {}) });
  const channel = guild.channels.cache.find((c) => c.type === ChannelType.GuildText && c.name.toLowerCase() === welcomeChannelName());
  if (!channel || channel.type !== ChannelType.GuildText) {
    console.warn(`[zoe/discord-welcome] no #${welcomeChannelName()} channel in ${guild.id}; joined ${member.id}, not greeted`);
    return;
  }
  // Pings only the new member.
  await channel.send({ content: welcomeText(`<@${member.id}>`), components: roleRows(guild), allowedMentions: { users: [member.id] } });
  featureRan('discord-welcome', guild.id);
}

/**
 * The daily digest (discord-digest.ts): read the last 24 hours of every text
 * channel ZOE can read, and DM Zaal the summary. Read-only on the server; the
 * one send is a DM to DISCORD_ZAAL_ID. A channel that fails to read is skipped.
 */
async function runDiscordDigest(client: Client): Promise<void> {
  if (!DISCORD_ZAAL_ID) return;
  const cutoff = Date.now() - DIGEST_WINDOW_MS;
  for (const guild of client.guilds.cache.values()) {
    if (!(await claimDigestDay(guild.id))) continue;
    const me = guild.members.me;
    const channels: DigestChannel[] = [];
    for (const ch of guild.channels.cache.values()) {
      if (ch.type !== ChannelType.GuildText) continue;
      const perms = me ? ch.permissionsFor(me) : null;
      if (!perms?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory])) continue;
      try {
        const got = await ch.messages.fetch({ limit: DIGEST_FETCH_LIMIT });
        const inWindow = [...got.values()].filter((m) => m.createdTimestamp >= cutoff && !m.system);
        channels.push({
          id: ch.id,
          name: ch.name,
          capped: got.size >= DIGEST_FETCH_LIMIT && inWindow.length === got.size,
          messages: inWindow.reverse().map((m) => ({
            id: m.id,
            authorId: m.author.id,
            authorName: m.member?.displayName ?? m.author.username,
            bot: m.author.bot,
            content: m.content,
            createdAt: m.createdTimestamp,
            replyToId: m.reference?.messageId,
            mentionsOwner: m.mentions.users.has(DISCORD_ZAAL_ID),
          })),
        });
      } catch (err) {
        console.error(`[zoe/discord-digest] could not read #${ch.name}: ${(err as Error).message}`);
      }
    }
    const text = buildDiscordDigest(guild.name, guild.id, channels, DISCORD_ZAAL_ID, CHANNEL_READ);
    if (!text) {
      console.log(`[zoe/discord-digest] guild ${guild.id}: no messages in 24h, nothing sent`);
      continue;
    }
    try {
      const zaal = await client.users.fetch(DISCORD_ZAAL_ID);
      for (const chunk of chunkMessage(text)) await zaal.send({ content: chunk, allowedMentions: { parse: [] } });
      console.log(`[zoe/discord-digest] guild ${guild.id}: sent, ${channels.length} channels read`);
      featureRan('discord-digest', guild.id);
    } catch (err) {
      console.error(`[zoe/discord-digest] could not DM Zaal: ${(err as Error).message}`);
      await releaseDigestDay(guild.id);
    }
  }
}

/** Register the admin slash commands in every server ZOE is in. Guild commands appear at once. */
async function registerAdminSlash(client: Client): Promise<void> {
  for (const guild of client.guilds.cache.values()) {
    try {
      // The JSON is what Discord takes; the cast is only the builders-versus-
      // discord.js type mismatch noted at kickConfirmRow.
      await guild.commands.set(ADMIN_SLASH_COMMANDS as unknown as ApplicationCommandDataResolvable[]);
      console.log(`[zoe/discord-slash] registered ${ADMIN_SLASH_COMMANDS.length} admin commands in guild ${guild.id}`);
      featureRan('discord-slash', guild.id);
    } catch (err) {
      console.error(`[zoe/discord-slash] could not register in guild ${guild.id}: ${(err as Error).message}`);
    }
  }
}

/**
 * Build the approval row for community-ask messages.
 * The token ties button clicks back to the pending message.
 */
function buildApprovalRow(token: string): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`zask_approve_${token}`).setLabel('Approve').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`zask_regen_${token}`).setLabel('Regen').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`zask_skip_${token}`).setLabel('Skip').setStyle(ButtonStyle.Danger),
  );
}

/**
 * Send a community-ask draft to Zaal's DM for approval (Stage 1b).
 * Returns false if Zaal's DM channel cannot be opened.
 */
async function sendCommunityAskForApproval(
  client: Client,
  token: string,
  senderName: string,
  question: string,
  draft: string,
): Promise<boolean> {
  if (!DISCORD_ZAAL_ID) return false;
  try {
    const zaalUser = await client.users.fetch(DISCORD_ZAAL_ID);
    const dm = await zaalUser.createDM();
    const embed = new EmbedBuilder()
      .setTitle(`Community question from ${senderName}`)
      .setDescription(`**Q:** ${question.slice(0, 500)}\n\n**Draft reply:**\n${draft.slice(0, 1500)}`)
      .setColor(0xf5a623)
      .setFooter({ text: 'Approve to send, Regen to regenerate, Skip to dismiss' });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await dm.send({ embeds: [embed.toJSON() as any], components: [buildApprovalRow(token).toJSON() as any] });
    return true;
  } catch (err) {
    console.error('[zoe/discord] could not DM Zaal for approval:', (err as Error).message);
    return false;
  }
}

/**
 * Boot the Discord client. Called from index.ts if DISCORD_BOT_TOKEN is set.
 * Returns the client so the caller can manage its lifecycle.
 * Safe to call multiple times; returns early if already booted.
 */
export async function bootDiscordClient(): Promise<Client | null> {
  if (!DISCORD_BOT_TOKEN) {
    console.log('[zoe/discord] DISCORD_BOT_TOKEN not set, skipping Discord client');
    return null;
  }

  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.DirectMessages,
      ...(CHANNEL_READ ? [GatewayIntentBits.MessageContent] : []),
      // Welcome on join needs the members intent (a Developer Portal switch)
      // and invite events for attribution. Only asked for when it is on.
      ...(welcomeEnabled() ? [GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildInvites] : []),
    ],
  });

  client.once('ready', () => {
    console.log(
      `[zoe/discord] connected as ${client.user?.username ?? 'unknown'}` +
        (COMMUNITY_ASKS_ENABLED ? ' [community-asks: ON]' : '') +
        (CHANNEL_READ ? ' [channel-read: ON]' : ''),
    );
    // Slash commands only exist while admin is on (ZOE_DISCORD_ADMIN=1).
    if (discordAdminEnabled()) void registerAdminSlash(client);
    if (spamWatchEnabled() && !CHANNEL_READ) {
      console.warn('[zoe/discord-spam] ZOE_DISCORD_SPAM_WATCH is on but DISCORD_CHANNEL_READ is off: no message text, so only cross-posts can be seen');
    }
    if (welcomeEnabled()) {
      for (const g of client.guilds.cache.values()) {
        void readInvites(g).then((m) => {
          if (m) inviteUses.set(g.id, m);
        });
      }
    }
    // Feedback capture reads message text; without the intent every post is
    // empty and nothing would be carded, silently (same trap as #4029).
    if (feedbackChannels().size > 0 && !CHANNEL_READ) {
      console.warn('[zoe/discord-feedback] ZOE_DISCORD_FEEDBACK_CHANNELS is set but DISCORD_CHANNEL_READ is off: no message text, so no cards');
    }
    // Daily digest to Zaal, 18:00 ET (ZOE_DISCORD_DIGEST=1, default off).
    if (discordDigestEnabled()) {
      cron.schedule(DIGEST_CRON, () => void runDiscordDigest(client).catch((e) => console.error('[zoe/discord-digest]', (e as Error).message)), {
        timezone: 'America/New_York',
      });
    }
  });

  /**
   * Handle incoming messages. RESPONSIVE ONLY:
   * - Respond to DMs from anyone (but only Zaal's DMs are "trusted" for certain ops)
   * - Respond to @mentions in channels
   * - NEVER post proactively or to channels without being pinged
   *
   * Stage 1b (DISCORD_COMMUNITY_ASKS_ENABLED=1):
   * - Non-owner messages: draft → DM Zaal for approval → send after approve
   * - Owner (Zaal) messages: respond directly as before
   */
  client.on('messageCreate', async (message) => {
    try {
      if (message.author.bot || message.system) return;

      // Spam watch: tells Zaal, never acts (discord-spam.ts). Fire and forget.
      if (spamWatchEnabled() && message.inGuild()) {
        void watchForSpam(message, client).catch((e) => console.error('[zoe/discord-spam]', (e as Error).message));
      }
      // Feedback channels to the board. Fire and forget: it never replies and
      // never stops the normal handling below (first-handler-wins.md).
      if (message.inGuild()) void captureFeedback(message).catch((e) => console.error('[zoe/discord-feedback]', (e as Error).message));

      const isOwnerDM = message.channel.isDMBased() && !!DISCORD_ZAAL_ID && message.author.id === DISCORD_ZAAL_ID;

      // Reading the channel never means speaking in it (discordShouldReply).
      const triggered = discordShouldReply({
        isDM: message.channel.isDMBased(),
        isGuildText: message.channel.type === ChannelType.GuildText,
        mentioned: mentionsZoe(message.mentions, client.user?.id),
      });
      if (!triggered) return;

      if (!discordTurnAllowed(turnLimiter, message.author.id, DISCORD_ZAAL_ID, Date.now(), discordTurnsPerHour())) {
        await message.reply({ content: MEMBER_DM_LIMIT_LINE, allowedMentions: { repliedUser: false } });
        return;
      }

      // Admin commands (discord-admin.ts, ZOE_DISCORD_ADMIN=1, default off).
      // Parsed by code, never by the model; run only for DISCORD_ZAAL_ID, and
      // anyone else is refused before any turn. Logged either way.
      if (discordAdminEnabled()) {
        const adminText = message.content.replace(new RegExp(`<@!?${client.user?.id}>`, 'g'), '').trim();
        const cmd = parseAdminCommand(adminText, message.reference?.messageId);
        if (cmd) {
          const by = message.author.id;
          let reply: string;
          if (!isDiscordOwner(by, DISCORD_ZAAL_ID)) {
            // Refused in private: a public refusal in a channel invites people to
            // keep trying (Evaluator note, #4022). If their DMs are closed, nothing is sent.
            await appendAdminLog({ action: cmd.kind, ok: false, by, guildId: message.guildId ?? undefined, refused: 'not owner' });
            await message.author.send({ content: ADMIN_REFUSAL_LINE, allowedMentions: { parse: [] } }).catch(() => undefined);
            return;
          } else if (!message.inGuild()) {
            reply = 'Run admin commands in the server, with an @mention.';
            await appendAdminLog({ action: cmd.kind, ok: false, by, refused: 'not in a server' });
          } else {
            const result = await runAdminCommand(cmd, discordAdminEnv(message.guild, message.channel));
            reply = result.reply;
            await appendAdminLog({ action: result.action, ok: result.ok, target: result.target, by, guildId: message.guildId });
            console.log(`[zoe/discord-admin] ${result.action} ${result.ok ? 'ok' : 'failed'} in guild ${message.guildId}`);
            if (result.ok) featureRan('discord-admin', result.action);
          }
          await message.reply({ content: reply, allowedMentions: { parse: [], repliedUser: false } });
          return;
        }
      }

      await message.channel.sendTyping();

      // Scope the memory to the surface. 'private' only for Zaal's own DM; a
      // guild channel or a member's DM gets the sanitized group path, the same
      // one Telegram groups use. See discord-scope.ts for the 2026-09-18 finding.
      const scope = discordScopeFor({
        isDM: message.channel.isDMBased(),
        authorId: message.author.id,
        channelId: message.channel.id,
        ownerId: DISCORD_ZAAL_ID,
      });
      const chatTitle = 'name' in message.channel && typeof message.channel.name === 'string' ? message.channel.name : undefined;
      const blocks = await buildMemoryBlocks(scope, chatTitle);
      const currentDate = new Date().toLocaleString('en-US', {
        timeZone: 'America/New_York',
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        timeZoneName: 'short',
      });

      let senderLabel = isOwnerDM ? 'Zaal' : (message.author.username ?? message.author.displayName ?? 'User');
      const messageText = message.content
        .replace(new RegExp(`<@${client.user?.id}>`, 'g'), '')
        .trim();

      // People list (people.ts, ZOE_PEOPLE_LOG=1, default off). Never Zaal, and
      // nobody at all without DISCORD_ZAAL_ID, so an unset id cannot log him.
      // A message that is only "call me X" gets a thanks and no model turn. In a
      // guild channel the thanks does not say the name back.
      let nameAsk = '';
      if (peopleLogEnabled() && DISCORD_ZAAL_ID && message.author.id !== DISCORD_ZAAL_ID) {
        const seen = await recordPersonTurn({
          platform: 'discord',
          id: message.author.id,
          handle: message.author.username ?? 'User',
          text: messageText,
        });
        if (seen?.nameOnlyReply) {
          const thanks = message.channel.isDMBased() ? seen.nameOnlyReply : NAME_SAVED_PUBLIC_LINE;
          await message.reply({ content: thanks, allowedMentions: { repliedUser: false } });
          featureRan('people-log', 'discord name');
          return;
        }
        if (seen) {
          senderLabel = seen.label;
          nameAsk = seen.askSuffix;
          featureRan('people-log', 'discord');
        }
      }

      // Whole-channel read: an @mention in a guild channel sees that channel's
      // recent messages. Same channel only, same group scope as above. A failed
      // fetch answers without context rather than not at all.
      let channelContext = '';
      if (CHANNEL_READ && !message.channel.isDMBased()) {
        try {
          const earlier = await message.channel.messages.fetch({ limit: DISCORD_CONTEXT_MESSAGES, before: message.id });
          channelContext = formatChannelContext(
            [...earlier.values()].reverse().map((m) => ({
              author: m.author.id === client.user?.id ? 'ZOE' : (m.author.username ?? 'User'),
              content: m.content,
            })),
          );
        } catch (err) {
          console.error('[zoe/discord] channel context fetch failed:', (err as Error).message);
        }
      }

      // Capability gaps (doc 2685 D7, ZOE_GAP_LOG=1): Zaal's own DM asks as in
      // Telegram; everyone else gets the community wording and a 'discord' row.
      const gapLog: boolean | 'community' = gapLogEnabled() ? (scope === 'private' ? true : 'community') : false;

      // ZAO background (brand-brain.ts): The ZAO's ICM box, plus any brand the
      // message names, so "what is ZABAL Gamez?" gets the canonical answer.
      // A failed fetch leaves the turn as it was.
      const grounding = discordIcmEnabled() ? await zaoGroundingFor(messageText).catch(() => undefined) : undefined;
      if (grounding) featureRan('discord-icm', grounding.brands.join(', '));

      const result = await runConciergeTurn({
        message: channelContext + messageText,
        blocks,
        brandContext: grounding?.context,
        context: {
          zaal_tg_id: DISCORD_ZAAL_ID ? Number(DISCORD_ZAAL_ID) : 0,
          current_date: currentDate,
          workspace_dir: process.env.ZOE_REPO_DIR ?? '/home/zaal/zao-os',
        },
        senderLabel,
        // scope-lock.ts: only Zaal's own DM gets tools; every other scope talks.
        toolPolicy: toolPolicyForScope(scope),
        gapLog,
      });

      // Take the GAP line off before the reply is queued or sent. A failed
      // write must not cost the person their answer.
      if (gapLog && result.reply) {
        // Public surface: a lowercase marker on the last line comes off too (Zaal, 2026-10-18).
        const extracted = extractGap(result.reply, { anyCaseLastLine: true });
        result.reply = extracted.reply;
        if (extracted.gap) {
          try {
            const source = scope === 'private' ? undefined : 'discord';
            if (await appendGap(extracted.gap, new Date(), undefined, source)) featureRan('discord-gap-log', scope === 'private' ? 'owner' : 'community');
          } catch (err) {
            console.error('[zoe/discord] capability gap not recorded:', (err as Error).message);
          }
        }
      }

      const replyText = result.reply ? result.reply + nameAsk : 'I could not generate a response.';

      // Stage 1b: non-owner community messages go through approval if enabled.
      if (COMMUNITY_ASKS_ENABLED && !isOwnerDM) {
        const token = `${message.id}-${Date.now().toString(36)}`;
        pendingCommunityMessages.set(token, {
          reply: replyText,
          channel: message.channel as TextBasedChannel,
          messageId: message.id,
          senderName: senderLabel,
          askedId: nameAsk && result.reply ? message.author.id : undefined,
        });

        const sent = await sendCommunityAskForApproval(client, token, senderLabel, messageText, replyText);
        const outcome = communityAskOutcome(sent);
        if (outcome === 'queued') {
          await message.reply({
            content: `Got it, ${senderLabel}. ZOE is reviewing your question and will reply shortly.`,
            allowedMentions: { repliedUser: false },
          });
          console.log(`[zoe/discord] community-ask from ${senderLabel} queued for approval (token=${token})`);
        } else {
          // Zaal could not be asked, so the draft is HELD. It used to be sent
          // unapproved here, which is the one case the approval flow exists for.
          pendingCommunityMessages.delete(token);
          await message.reply({
            content: `Got it, ${senderLabel}. ZOE will come back to you once Zaal has had a look.`,
            allowedMentions: { repliedUser: false },
          });
          console.error(`[zoe/discord] community-ask from ${senderLabel} HELD: could not reach Zaal for approval`);
        }
        return;
      }

      // Default path (owner or community-asks disabled): reply directly.
      const chunks = chunkMessage(replyText);
      for (const chunk of chunks) {
        await message.reply({ content: chunk, allowedMentions: { repliedUser: false } });
      }
      if (nameAsk && result.reply) await markAsked('discord', message.author.id);
      console.log(`[zoe/discord] replied to ${senderLabel} in ${message.channel.isDMBased() ? 'DM' : 'channel'}`);
      featureRan('discord-reply', message.channel.isDMBased() ? 'DM' : 'channel');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[zoe/discord] message handler error:', msg);
      try {
        await message.reply({
          content: `ZOE encountered an error: ${msg.slice(0, 100)}`,
          allowedMentions: { repliedUser: false },
        });
      } catch {
        console.error('[zoe/discord] could not send error reply');
      }
    }
  });

  /**
   * Stage 1b: handle button clicks on community-ask approval messages.
   * Only Zaal can approve/skip/regen. Other users get an ephemeral "not authorized".
   */
  if (welcomeEnabled()) {
    client.on('guildMemberAdd', (member) => {
      void welcomeMember(member).catch((e) => console.error('[zoe/discord-welcome]', (e as Error).message));
    });
    client.on('inviteCreate', (inv) => {
      if (inv.guild) inviteUses.get(inv.guild.id)?.set(inv.code, inv.uses ?? 0);
    });
    client.on('inviteDelete', (inv) => {
      if (inv.guild) inviteUses.get(inv.guild.id)?.delete(inv.code);
    });
  }

  client.on('interactionCreate', async (interaction) => {
    // Admin slash commands and the kick confirmation come first; the zask_
    // approval buttons below ignore everything else (first-handler-wins.md).
    try {
      if (interaction.isChatInputCommand() && ADMIN_SLASH_NAMES.has(interaction.commandName)) {
        await handleAdminSlash(interaction);
        return;
      }
      if (interaction.isButton() && interaction.customId.startsWith(SPAM_BUTTON_PREFIX)) {
        await handleSpamButton(interaction, client);
        return;
      }
      if (interaction.isButton() && interaction.customId.startsWith(ROLE_BUTTON_PREFIX)) {
        await handleRoleButton(interaction);
        return;
      }
      if (interaction.isButton() && interaction.customId.startsWith('zadm_kick')) {
        await handleKickButton(interaction);
        return;
      }
    } catch (err) {
      console.error('[zoe/discord-admin] slash command failed:', (err as Error).message);
      return;
    }
    if (!interaction.isButton()) return;
    if (!interaction.customId.startsWith('zask_')) return;

    // Fail closed: with no DISCORD_ZAAL_ID nobody is Zaal. The old check
    // skipped itself when the id was unset, so anyone could press a button
    // (unreachable today, since no approval card is sent without the id).
    if (!DISCORD_ZAAL_ID || interaction.user.id !== DISCORD_ZAAL_ID) {
      await interaction.reply({ content: 'Only Zaal can approve community asks.', flags: MessageFlags.Ephemeral });
      return;
    }

    const parts = interaction.customId.split('_');
    const action = parts[1];
    const token = parts.slice(2).join('_');
    const pending = pendingCommunityMessages.get(token);

    if (!pending) {
      await interaction.reply({
        content: 'This request has already been handled or expired.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    pendingCommunityMessages.delete(token);

    if (action === 'approve') {
      try {
        const chunks = chunkMessage(pending.reply);
        for (const chunk of chunks) {
          await pending.channel.send({ content: chunk });
        }
        if (pending.askedId) await markAsked('discord', pending.askedId);
        await interaction.reply({
          content: `Approved and sent to ${pending.senderName}.`,
          flags: MessageFlags.Ephemeral,
        });
        console.log(`[zoe/discord] approved community-ask reply for ${pending.senderName}`);
      } catch (err) {
        await interaction.reply({
          content: `Send failed: ${(err as Error).message.slice(0, 100)}`,
          flags: MessageFlags.Ephemeral,
        });
      }
    } else if (action === 'regen') {
      await interaction.reply({
        content: `Draft skipped for ${pending.senderName}. Ask ZOE again in Discord to regenerate.`,
        flags: MessageFlags.Ephemeral,
      });
      console.log(`[zoe/discord] regen requested for community-ask from ${pending.senderName}`);
    } else if (action === 'skip') {
      await interaction.reply({
        content: `Skipped — no reply sent to ${pending.senderName}.`,
        flags: MessageFlags.Ephemeral,
      });
      console.log(`[zoe/discord] skipped community-ask reply for ${pending.senderName}`);
    }
  });

  await client.login(DISCORD_BOT_TOKEN);
  return client;
}
