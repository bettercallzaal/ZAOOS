/**
 * Cockpit brief - assemble the fixed CockpitBrief schema from the adapters,
 * format it for Telegram, and persist it to the artifact store (episode lesson:
 * save run evidence to the filesystem so context persists across sessions).
 *
 * Read-only in 'brief' mode; 'triage' additionally attaches gated write
 * proposals (still not applied). Applying is a separate, approved step.
 */

import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import {
  fetchCockpitTasks,
  fetchReviewPRs,
  partitionHandoffs,
  partitionCaptures,
  toHandoff,
  toCapture,
  topThree,
  needsYou,
  blocked,
  findStale,
  buildProposals,
} from './adapters';
import type { CockpitBrief, CockpitMode } from './types';

/** Artifact store root - mirrors ~/.zao/zoe convention. Override with $COCKPIT_HOME. */
export const COCKPIT_HOME = process.env.COCKPIT_HOME || join(homedir(), '.zao', 'cockpit');

/** Build the cockpit brief. `now` is injectable for tests. */
export async function buildCockpitBrief(mode: CockpitMode = 'brief', now = Date.now()): Promise<CockpitBrief> {
  // Tracker tasks + open PRs run in parallel; either failing degrades to [].
  const [allTasks, reviewPRs] = await Promise.all([fetchCockpitTasks(), fetchReviewPRs()]);
  // Handoffs ("handoff:*") + idea captures ("inbox:*") each get their own lane.
  const { handoffs: handoffTasks, rest: afterHandoffs } = partitionHandoffs(allTasks);
  const { captures: captureTasks, rest: tasks } = partitionCaptures(afterHandoffs);
  const you = needsYou(tasks);
  const stale = findStale(tasks, now);
  const blk = blocked(tasks);
  const handoffs = handoffTasks
    .slice()
    .sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''))
    .map(toHandoff);
  const captures = captureTasks
    .slice()
    .sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''))
    .map((t) => toCapture(t, now));
  return {
    date: new Date(now).toISOString().slice(0, 10),
    top3: topThree(tasks),
    needsYou: you,
    needsReview: reviewPRs,
    handoffs,
    captures,
    stale,
    blocked: blk,
    counts: {
      open: tasks.length,
      needsYou: you.length,
      needsReview: reviewPRs.length,
      handoffs: handoffs.length,
      captures: captures.length,
      stale: stale.length,
      blocked: blk.length,
    },
    proposedWrites: mode === 'brief' ? [] : buildProposals(tasks, now),
  };
}

const STALE_DUE_DAYS = 14;

/**
 * UTC midnight of a YYYY-MM-DD prefix, or null when it is not a real calendar
 * date. Date.parse alone rolls 2026-02-30 over to March, so round-trip it.
 */
function strictDayMs(iso: string): number | null {
  const day = iso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const ms = Date.parse(`${day}T00:00:00Z`);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10) === day ? ms : null;
}
/** True when `due` (ISO date) is more than 14 days before `today` (YYYY-MM-DD). */
function isLongOverdue(due: string, today: string): boolean {
  const d = strictDayMs(due);
  const t = strictDayMs(today);
  if (d === null || t === null) return false;
  return t - d > STALE_DUE_DAYS * 24 * 60 * 60 * 1000;
}

function lineAt(today: string) {
  return (t: { title: string; due: string | null; priority: string | null }): string => {
    const base = line(t);
    if (t.due && isLongOverdue(t.due, today)) {
      const date = t.due.slice(0, 10);
      return `- ${t.title}${t.priority ? ` [${t.priority}]` : ''} (overdue since ${date}, check it is still real)`;
    }
    return base;
  };
}

function line(t: { title: string; due: string | null; priority: string | null }): string {
  const due = t.due ? ` (due ${t.due.slice(0, 10)})` : '';
  const pri = t.priority ? ` [${t.priority}]` : '';
  return `- ${t.title}${pri}${due}`;
}

/** Format the brief in ZOE's voice (spartan, no emojis/em dashes). */
export function formatCockpitBrief(b: CockpitBrief): string {
  const parts: string[] = [];
  parts.push(`Cockpit - ${b.date}`);
  parts.push(
    `${b.counts.open} open | ${b.counts.needsYou} need you | ${b.counts.needsReview} PRs to review | ${b.counts.handoffs} handoffs | ${b.counts.captures} captures | ${b.counts.stale} stale | ${b.counts.blocked} blocked`,
  );
  if (b.top3.length) parts.push('\nDO FIRST\n' + b.top3.map(lineAt(b.date)).join('\n'));
  if (b.captures?.length) {
    const staleCount = b.captures.filter((c) => c.stale).length;
    const header = staleCount
      ? `\nIDEA INBOX (captures) - ${staleCount} stale, ship or drop`
      : '\nIDEA INBOX (captures)';
    parts.push(
      header +
        '\n' +
        b.captures
          .slice(0, 10)
          .map((c) => `- ${c.title}${c.stale ? ` (STALE ${c.ageDays}d)` : ''}`)
          .join('\n'),
    );
  }
  if (b.handoffs.length)
    parts.push(
      '\nHANDOFFS (from other terminals)\n' +
        b.handoffs
          .slice(0, 8)
          .map((h) => `- ${h.slug}: ${h.title}${h.note ? `\n  ${h.note.split('\n')[0].slice(0, 120)}` : ''}`)
          .join('\n'),
    );
  if (b.needsReview.length)
    parts.push(
      '\nNEEDS YOUR REVIEW (open PRs)\n' +
        b.needsReview
          .slice(0, 10)
          .map((p) => `- ${p.repo} #${p.number}: ${p.title}\n  ${p.url}`)
          .join('\n'),
    );
  if (b.needsYou.length) parts.push('\nNEEDS YOU\n' + b.needsYou.slice(0, 8).map(line).join('\n'));
  if (b.stale.length) parts.push('\nSTALE (review)\n' + b.stale.slice(0, 8).map(line).join('\n'));
  if (b.blocked.length) parts.push('\nBLOCKED\n' + b.blocked.slice(0, 6).map(line).join('\n'));
  if (b.proposedWrites.length)
    parts.push(
      '\nPROPOSED (approve to apply)\n' +
        b.proposedWrites.slice(0, 10).map((p) => `- [${p.kind}] ${p.title} - ${p.reason}`).join('\n'),
    );
  return parts.join('\n');
}

/**
 * Concise brief for the Claude CLI prompt.
 *
 * Sends counts + top-3 DO-FIRST + top-3 per other section so the LLM
 * has full context for the operator read without a huge token payload.
 * Keeps the operator-read API call well under COCKPIT_BUDGET_USD.
 */
export function formatCockpitBriefCli(b: CockpitBrief): string {
  const parts: string[] = [];
  parts.push(`Cockpit - ${b.date}`);
  parts.push(
    `${b.counts.open} open | ${b.counts.needsYou} need you | ${b.counts.needsReview} PRs to review | ${b.counts.handoffs} handoffs | ${b.counts.captures} captures | ${b.counts.stale} stale | ${b.counts.blocked} blocked`,
  );
  if (b.top3.length) parts.push('\nDO FIRST\n' + b.top3.slice(0, 3).map(lineAt(b.date)).join('\n'));
  if (b.needsReview.length) {
    const shown = b.needsReview.slice(0, 3);
    const extra = b.needsReview.length - shown.length;
    parts.push(
      `\nNEEDS YOUR REVIEW (${b.counts.needsReview} total)\n` +
        shown.map((p) => `- ${p.repo} #${p.number}: ${p.title}`).join('\n') +
        (extra > 0 ? `\n(+${extra} more)` : ''),
    );
  }
  if (b.handoffs.length) {
    const shown = b.handoffs.slice(0, 3);
    const extra = b.handoffs.length - shown.length;
    parts.push(
      `\nHANDOFFS (${b.counts.handoffs} total)\n` +
        shown.map((h) => `- ${h.slug}: ${h.title}`).join('\n') +
        (extra > 0 ? `\n(+${extra} more)` : ''),
    );
  }
  if (b.needsYou.length) {
    const shown = b.needsYou.slice(0, 3);
    const extra = b.needsYou.length - shown.length;
    parts.push(
      `\nNEEDS YOU (${b.counts.needsYou} total)\n` +
        shown.map(line).join('\n') +
        (extra > 0 ? `\n(+${extra} more)` : ''),
    );
  }
  if (b.blocked.length) {
    parts.push(`\nBLOCKED (${b.counts.blocked} total)\n` + b.blocked.slice(0, 3).map(line).join('\n'));
  }
  return parts.join('\n');
}

/** Persist the brief to the artifact store. Best-effort - never throws. */
export async function saveBriefArtifact(b: CockpitBrief): Promise<string | null> {
  try {
    await fs.mkdir(COCKPIT_HOME, { recursive: true });
    const path = join(COCKPIT_HOME, `brief-${b.date}.json`);
    await fs.writeFile(path, JSON.stringify(b, null, 2));
    return path;
  } catch {
    return null;
  }
}
