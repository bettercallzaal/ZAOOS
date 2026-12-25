/**
 * needs-zaal-digest.ts - scheduled "Needs Zaal" digest to Telegram (08:00 and 20:00 ET).
 *
 * Built from:
 * 1. Open tracker cards needing human decision / next_owner = 'me'
 * 2. Lane `## for the grill` sections in `handoffs/status/*.md`
 * 3. Cards due in < 48 hours
 *
 * All interactive decision cards place the RECOMMENDED option as the first inline button.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, basename } from 'node:path';
import { COCKPIT_TASK_LIMIT, readCockpitTasks } from '../cockpit/adapters';
import { VERDICTS, type VerdictKey, verdictButtons } from './backlog-grill';
import { refreshVault, vaultFreshnessLine, type VaultFreshness } from './vault-freshness';
import { wasSendBlocked } from './send-budget';
import { RESUME_ROW, isGrillPaused } from './grill-pause';
import { readAutoDeferred, type AutoDeferred } from './grill-queue';

export interface LaneGrillItem {
  lane: string;
  text: string;
  recommended?: string;
  cardId?: string;
  sourceFile: string;
}

export interface NeedsZaalTask {
  id: string;
  title: string;
  status: string;
  priority?: string | null;
  due?: string | null;
  notes?: string | null;
  metadata?: Record<string, unknown> | null;
  recommended?: string;
}

export interface FilteredNeedsZaal {
  dueSoon: NeedsZaalTask[];
  decisions: NeedsZaalTask[];
}

const STRUCK_RE = /^(?:\*\*)?(?:~~|\*\(struck)/;
const ITEM_RE = /^(?:- |\d{1,3}\. )/;
const RECOMMENDATION_RE = /(?:\(|\*\*)?(?:recommended|recommendation|recommends?):\s*([^\n.;()]+?)(?:\)|\*\*)?(?:\.|$)/i;
const CARD_REF_RE = /\b(?:card|task)\s*#?\s*([0-9a-f-]{4,36})\b/i;

/**
 * Parse open items from lane `## for the grill` sections across handoffs/status/*.md.
 */
export function parseLaneGrillSections(
  vaultDir: string,
  readFileFn: (path: string) => string | null = (p) => {
    try {
      return readFileSync(p, 'utf8');
    } catch {
      return null;
    }
  },
  fileListFn?: string[],
  onUnavailable?: () => void,
): LaneGrillItem[] {
  const statusDir = join(vaultDir, 'handoffs', 'status');
  let files: string[] = [];

  if (fileListFn) {
    files = fileListFn;
  } else {
    try {
      files = readdirSync(statusDir).filter((f) => f.endsWith('.md'));
    } catch {
      onUnavailable?.();
      return [];
    }
  }

  const items: LaneGrillItem[] = [];

  for (const file of files) {
    const fullPath = file.startsWith('/') ? file : join(statusDir, file);
    const content = readFileFn(fullPath);
    if (content === null) {
      onUnavailable?.();
      continue;
    }

    const lane = basename(file, '.md');
    const lines = content.split(/\r?\n/);

    let inGrill = false;
    const grillLines: string[] = [];

    for (const ln of lines) {
      if (/^#{1,6}\s/.test(ln)) {
        if (inGrill) break; // Next section ends the grill section
        if (/^##\s+for the grill\b/i.test(ln.trim())) {
          inGrill = true;
          continue;
        }
      }
      if (inGrill) {
        grillLines.push(ln);
      }
    }

    const seen = new Set<string>();
    // Parse bullets / numbered items
    for (let i = 0; i < grillLines.length; i++) {
      const line = grillLines[i].trim();
      if (!ITEM_RE.test(line)) continue;

      const rawBullet = line.replace(ITEM_RE, '').trim();
      if (STRUCK_RE.test(rawBullet)) continue;
      if (/^nothing\b/i.test(rawBullet)) continue;

      if (seen.has(rawBullet)) continue;
      seen.add(rawBullet);

      // Check recommendation
      let recommended: string | undefined;
      const recMatch = RECOMMENDATION_RE.exec(rawBullet);
      if (recMatch && recMatch[1]) {
        recommended = recMatch[1].trim();
      }

      // Check card ID
      let cardId: string | undefined;
      const cardMatch = CARD_REF_RE.exec(rawBullet);
      if (cardMatch && cardMatch[1]) {
        cardId = cardMatch[1].trim();
      }

      items.push({
        lane,
        text: rawBullet,
        recommended,
        cardId,
        sourceFile: `handoffs/status/${lane}.md`,
      });
    }
  }

  return items;
}

export function extractRecommendation(notes?: string | null, metadata?: Record<string, unknown> | null, title?: string): string | undefined {
  if (metadata && typeof metadata.recommended === 'string' && metadata.recommended.trim()) {
    return metadata.recommended.trim();
  }
  if (notes) {
    const m = RECOMMENDATION_RE.exec(notes);
    if (m && m[1]) return m[1].trim();
  }
  if (title) {
    const m = RECOMMENDATION_RE.exec(title);
    if (m && m[1]) return m[1].trim();
  }
  return undefined;
}

/**
 * Filter tasks into dueSoon (< 48h) and board decisions.
 */
export function filterNeedsZaalTasks(
  tasks: NeedsZaalTask[],
  now: Date = new Date(),
): FilteredNeedsZaal {
  const nowMs = now.getTime();
  const cutoff48h = nowMs + 48 * 3600 * 1000;
  const overdueGrace = nowMs - 24 * 3600 * 1000; // include recently overdue items

  const dueSoon: NeedsZaalTask[] = [];
  const decisions: NeedsZaalTask[] = [];

  const seen = new Set<string>();
  for (const t of tasks) {
    if (t.status === 'done' || seen.has(t.id)) continue;
    seen.add(t.id);

    const rec = extractRecommendation(t.notes, t.metadata, t.title);
    const taskWithRec: NeedsZaalTask = rec ? { ...t, recommended: rec } : t;

    // Due soon check (<48h)
    if (t.due) {
      const dueMs = Date.parse(t.due);
      if (Number.isFinite(dueMs) && dueMs <= cutoff48h && dueMs >= overdueGrace) {
        dueSoon.push(taskWithRec);
      }
    }

    // Decisions / needs human check
    const isHumanRoute = t.metadata?.route === 'human';
    const isDecision = t.metadata?.decision === true;
    const isMeOwner = t.metadata?.next_owner === 'me';
    const isDecisionTitle = /\[decision\]|\bgrill\b/i.test(t.title);

    if (isHumanRoute || isDecision || isMeOwner || isDecisionTitle) {
      decisions.push(taskWithRec);
    }
  }

  return { dueSoon, decisions };
}

/**
 * Builds verdict buttons with the RECOMMENDED option as the very first button.
 */
export function buildNeedsZaalButtons(
  taskId: string,
  recommended?: string,
): { text: string; data: string }[][] {
  const d = (key: VerdictKey) => `bg:${key}:${taskId}`;

  if (!recommended) {
    return verdictButtons(taskId);
  }

  const rec = recommended.toLowerCase().trim();
  let recKey: VerdictKey = 'work';
  let recLabel = `★ Work`;

  if (/\b(done|close|closed|approve|yes)\b/i.test(rec)) {
    recKey = 'done';
    recLabel = `★ Done`;
  } else if (/\b(keep|stay|hold)\b/i.test(rec)) {
    recKey = 'keep';
    recLabel = `★ Keep`;
  } else if (/\b(park|defer|shelve|snooze)\b/i.test(rec)) {
    recKey = 'park';
    recLabel = `★ Park`;
  } else {
    recKey = 'work';
    recLabel = `★ ${recommended.slice(0, 16)}`;
  }

  // Row 1: Recommended option first
  const firstRow = [{ text: recLabel, data: d(recKey) }];

  // Row 2 & 3: The other remaining standard verdicts
  const otherVerdicts = VERDICTS.filter((v) => v.key !== recKey);
  const row2 = otherVerdicts.slice(0, 2).map((v) => ({ text: `${v.n} ${v.key[0].toUpperCase() + v.key.slice(1)}`, data: d(v.key) }));
  const row3 = otherVerdicts.slice(2).map((v) => ({ text: `${v.n} ${v.key[0].toUpperCase() + v.key.slice(1)}`, data: d(v.key) }));

  return [firstRow, row2, row3].filter((r) => r.length > 0);
}

/**
 * Format the Needs Zaal Telegram digest.
 */
export function formatNeedsZaalDigest(opts: {
  timeSlot: 'morning' | 'evening';
  dueSoon: NeedsZaalTask[];
  laneAsks: LaneGrillItem[];
  decisions: NeedsZaalTask[];
  boardUnavailable?: boolean;
  boardLimited?: boolean;
  /** Malformed board rows that were left out of this read. */
  boardSkipped?: number;
  lanesUnavailable?: boolean;
  /** Zaal tapped Stop grill: questions are counted, not shown, and no cards follow. */
  grillPaused?: boolean;
  /** Cards the grill proceeded with or parked on its own in the last 24 hours (grill-queue.ts, ZOE_GRILL_GATE_SORT). Always listed. */
  autoDeferred?: AutoDeferred[];
}): string {
  const slotLabel = opts.timeSlot === 'morning' ? '08:00 ET (Morning)' : '20:00 ET (Evening)';
  // A due decision is one obligation. Keep the deadline and suppress a second listing.
  const decisionIds = new Set(opts.decisions.map(t => t.id));
  const dueIds = new Set(opts.dueSoon.map(t => t.id));
  const due = opts.dueSoon;
  const otherDecisions = opts.decisions.filter(t => !dueIds.has(t.id));
  const total = dueIds.size + opts.laneAsks.length + otherDecisions.length;

  const deferred = opts.autoDeferred ?? [];
  // Every auto-handled card, proceeded or deferred, is named, even on an
  // otherwise clear day, so nothing closes without him seeing it (seat rounds
  // 4 and 8 on #3984).
  const deferredBlock = deferred.length
    ? [
        `⏸️ **AUTO-PROCEEDED OR DEFERRED, last 24h (${deferred.length}):** override any of these by replying`,
        ...deferred.map((d) => `• ${d.title} (choice: ${d.choice})`),
        '',
      ]
    : [];
  const boardPartial = Boolean(opts.boardLimited || opts.boardSkipped);
  if (total === 0 && !opts.boardUnavailable && !boardPartial && !opts.lanesUnavailable) {
    const clear = `📋 **Needs Zaal Digest — ${slotLabel}**\n\n✨ All clear! No items due <48h, no lane grill questions, and no open board decisions.`;
    return deferredBlock.length ? `${clear}\n\n${deferredBlock.join('\n').trimEnd()}` : clear;
  }

  const lines: string[] = [
    `📋 **Needs Zaal Digest — ${slotLabel}**`,
    ...(opts.boardUnavailable ? ['Team board unavailable. Due tasks and decisions are unknown.'] : []),
    ...(opts.boardLimited ? [`Showing only the first ${COCKPIT_TASK_LIMIT} board rows. Further decisions may exist.`] : []),
    ...(opts.boardSkipped ? [`Skipped ${opts.boardSkipped} malformed board row${opts.boardSkipped === 1 ? '' : 's'}. Further due tasks or decisions may exist.`] : []),
    ...(opts.lanesUnavailable ? ['Lane questions unavailable or incomplete.'] : []),
    ...(opts.boardUnavailable || boardPartial || opts.lanesUnavailable ? [] : [`*${total} item${total === 1 ? '' : 's'} needing your eyes or tap:*`]),
    '',
  ];

  if (due.length > 0) {
    lines.push(`🚨 **DUE < 48 HOURS (${due.length}):**`);
    for (const t of due) {
      const dueStr = t.due ? new Date(t.due).toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Soon';
      if (opts.grillPaused && decisionIds.has(t.id)) {
        lines.push(`• [card ${t.id.slice(0, 8)}] **${t.title}** (Due: ${dueStr})`);
        continue;
      }
      const card = decisionIds.has(t.id) ? `[card ${t.id.slice(0, 8)}] ` : '';
      lines.push(`• ${card}**${t.title}** (Due: ${dueStr}${card ? ', decision needed' : ''})`);
      if (t.recommended) {
        lines.push(`  👉 Recommended: ${t.recommended}`);
      }
    }
    lines.push('');
  }

  if (opts.grillPaused) {
    const held = opts.laneAsks.length + opts.decisions.length;
    if (opts.lanesUnavailable || boardPartial) lines.push('Grill paused. Question count unavailable.');
    else if (opts.boardUnavailable) lines.push(`Grill paused. Lane questions held: ${opts.laneAsks.length}. Tap Resume grill to see them again.`);
    else lines.push(`Grill paused: ${held} question${held === 1 ? '' : 's'} held (${opts.laneAsks.length} from lanes, ${opts.decisions.length} board decisions). Tap Resume grill to see them again.`);
    if (deferredBlock.length) lines.push('', ...deferredBlock);
    return lines.join('\n').trimEnd();
  }

  if (opts.laneAsks.length > 0) {
    lines.push(`🏛️ **LANE GRILL QUESTIONS (${opts.laneAsks.length}):**`);
    for (const item of opts.laneAsks) {
      lines.push(`• [**${item.lane}**] ${item.text}`);
      if (item.recommended) {
        lines.push(`  👉 Recommended: ${item.recommended}`);
      }
    }
    lines.push('');
  }

  if (otherDecisions.length > 0) {
    lines.push(`⚡️ **BOARD DECISIONS (${otherDecisions.length}):**`);
    for (const d of otherDecisions) {
      lines.push(`• [card ${d.id.slice(0, 8)}] **${d.title}**`);
      if (d.recommended) {
        lines.push(`  👉 Recommended: ${d.recommended}`);
      }
    }
    lines.push('');
  }

  lines.push(...deferredBlock);
  if (!opts.grillPaused && (due.length || otherDecisions.length)) lines.push(`_Tap inline buttons on the cards below to rule instantly._`);
  return lines.join('\n');
}

/**
 * Execute a scheduled Needs Zaal digest send.
 */
export async function runNeedsZaalDigest(opts: {
  botApi: {
    sendMessage: (chatId: number, text: string, other?: any) => Promise<any>;
  };
  zaalTgId: number;
  timeSlot: 'morning' | 'evening';
  vaultDir?: string;
  now?: Date;
  /** Injectable so tests do not shell out to git. Defaults to the real refresh. */
  refresh?: (dir: string) => Promise<VaultFreshness>;
}): Promise<{ delivered: boolean; dueCount: number | null; laneCount: number | null; decisionCount: number | null; vault: VaultFreshness; grillPaused: boolean }> {
  const now = opts.now ?? new Date();
  // Stop grill (grill-pause.ts, #3793) covers the grill questions inside this
  // digest too: dreamnet-54 found it sent them, with verdict buttons, while the
  // grill was stopped. The digest itself still goes; its questions do not.
  const grillPaused = await isGrillPaused();
  const vaultDir = opts.vaultDir ?? process.env.VAULT_DIR ?? join(homedir(), 'zao-vault');

  // Pull BEFORE the read. This digest is built from a copy of the vault, and on
  // 2026-09-17 that copy was 64 commits behind with nothing refreshing it. A refresh
  // that fails must not stop fresh board decisions or revive stale questions.
  let vault: VaultFreshness;
  try {
    vault = await (opts.refresh ?? refreshVault)(vaultDir);
  } catch (err) {
    vault = {
      state: 'UNKNOWN', behind: null, ahead: null, dirty: null, pulled: 0, headCommittedAt: null,
      reason: `the freshness check itself failed (${(err as Error).message})`,
    };
  }

  let lanesUnavailable = vault.state !== 'FRESH';
  const laneAsks = lanesUnavailable ? [] : parseLaneGrillSections(vaultDir, undefined, undefined, () => {
    lanesUnavailable = true;
  });

  let boardSkipped = 0;
  const cockpitTasks = await readCockpitTasks((count) => {
    boardSkipped = count;
  });

  const adaptedTasks: NeedsZaalTask[] = (cockpitTasks ?? []).map((t) => ({
    id: t.id,
    title: t.title,
    status: t.status,
    priority: t.priority,
    due: t.due,
    notes: t.notes,
    metadata: t.next_owner ? { next_owner: t.next_owner } : null,
  }));

  const { dueSoon, decisions } = filterNeedsZaalTasks(adaptedTasks, now);

  const autoDeferred = await readAutoDeferred(now.getTime() - 24 * 3600 * 1000);
  const boardLimited = cockpitTasks !== null && cockpitTasks.length + boardSkipped >= COCKPIT_TASK_LIMIT;
  const boardComplete = cockpitTasks !== null && !boardLimited && !boardSkipped;
  const digestText = formatNeedsZaalDigest({
    timeSlot: opts.timeSlot,
    boardUnavailable: cockpitTasks === null,
    boardLimited,
    boardSkipped,
    lanesUnavailable,
    dueSoon,
    laneAsks,
    decisions,
    grillPaused,
    autoDeferred,
  });

  // First line, always: how old is the copy this was built from. Plain text, so it
  // cannot break the Markdown parse below.
  const withAge = `${vaultFreshnessLine(vault)}\n\n${digestText}`;
  // The gated sendMessage RESOLVES when the send budget defers or drops a message:
  // it returns a marker object instead of throwing. Until 2026-09-19 this function
  // ignored that and returned delivered: true, so the scheduler logged "digest sent"
  // 45 times in three days for digests that were deferred into the next morning
  // batch ("cap spent (35/3)"). A log line that prints either way cannot report the
  // state it names. Measured: zao-vault notes/zoe-digest-deferred-not-sent-2026-09-19.md
  const overview = await opts.botApi.sendMessage(
    opts.zaalTgId,
    withAge,
    grillPaused
      ? { parse_mode: 'Markdown', reply_markup: { inline_keyboard: [RESUME_ROW.map((b) => ({ text: b.text, callback_data: b.data }))] } }
      : { parse_mode: 'Markdown' },
  );
  const blocked = wasSendBlocked(overview);

  const interactiveCandidates = grillPaused || blocked
    ? []
    : [...decisions, ...dueSoon.filter((t) => !decisions.some((d) => d.id === t.id))].slice(0, 3);

  for (const card of interactiveCandidates) {
    const cardText = `⚡️ **${card.title}**\n${card.notes ? card.notes.slice(0, 140) + '\n' : ''}${card.recommended ? `👉 *Recommended:* ${card.recommended}\n` : ''}Rule with one tap:`;
    const buttons = buildNeedsZaalButtons(card.id, card.recommended);

    await opts.botApi.sendMessage(opts.zaalTgId, cardText, {
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: buttons.map((row) =>
          row.map((btn) => ({ text: btn.text, callback_data: btn.data })),
        ),
      },
    });
  }

  return {
    delivered: !blocked,
    dueCount: boardComplete ? dueSoon.length : null,
    laneCount: lanesUnavailable ? null : laneAsks.length,
    decisionCount: boardComplete ? decisions.length : null,
    vault,
    grillPaused,
  };
}
