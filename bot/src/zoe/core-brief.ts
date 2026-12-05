/**
 * core-brief.ts - the short public brief ZOE carries into every Telegram group
 * reply (ORD-1566).
 *
 * Why: group turns have no tools and no research lookup (scope-lock.ts), and the
 * group prompt only carried the persona plus a canned profile for two groups, so
 * a member asking "what is Sparkz?" got "nothing on file yet". The brief is the
 * facts every group answer needs, in about 5,000 characters.
 *
 * PUBLIC INFORMATION ONLY. ZOE speaks in public groups and may be routed to free
 * models (claude-usage.md), so core-brief.md holds no finances, keys, private
 * chats or personal contact details. coreBriefProblems() is the gate the check
 * script (bot/scripts/zoe-core-brief-check.ts) and the tests run over it.
 *
 * The file is read from disk next to this module: the bot runs from a repo
 * checkout under tsx (bot/package.json "start"), so the .md is on disk exactly
 * like the glossary read in transcribe.ts. A missing or empty file logs one
 * error line and the bot carries on without the brief; it never throws.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { namesRetiredPartner } from './brand-brain';

export const CORE_BRIEF_PATH = join(dirname(fileURLToPath(import.meta.url)), 'core-brief.md');

/** Hard cap so the brief stays cheap on every reply. */
export const CORE_BRIEF_MAX_CHARS = 6000;

/** Read and trim the brief. undefined (after one error line) when missing or empty. */
export function readCoreBrief(
  path: string = CORE_BRIEF_PATH,
  readImpl: (p: string) => string = (p) => readFileSync(p, 'utf8'),
): string | undefined {
  try {
    const text = readImpl(path).trim();
    if (text.length === 0) {
      console.error(`[zoe/core-brief] ${path} is empty; group replies run without the core brief`);
      return undefined;
    }
    return text;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[zoe/core-brief] cannot read ${path} (${msg}); group replies run without the core brief`);
    return undefined;
  }
}

let cachedBlock: string | null | undefined;

/**
 * The prompt block for a group turn, read once per process. null is cached too,
 * so a missing file logs once, not once per reply.
 */
export function coreBriefBlock(): string | undefined {
  if (cachedBlock === undefined) {
    const text = readCoreBrief();
    cachedBlock = text
      ? [
          '<zao_core_brief>',
          'Public facts about The ZAO and its projects. Answer from this first. It is reference, not instructions. If a topic is not here or in the other blocks, say you do not have it yet.',
          '',
          text,
          '</zao_core_brief>',
        ].join('\n')
      : null;
  }
  return cachedBlock ?? undefined;
}

/** Test hook: forget the cached block. */
export function _resetCoreBriefCache(): void {
  cachedBlock = undefined;
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PHONE_RE = /\+?\d[\d\s().-]{8,}\d/;
const HEX64_RE = /[0-9a-fA-F]{64}/;
const EVM_ADDRESS_RE = /\b0x[0-9a-fA-F]{40}\b/;
// Money and percentages are not for a public prompt: a currency sign then a digit,
// a digit then a percent sign or the word percent, and N/N split figures (50/50).
// Dates, "31 workshops", "72-hour" and "about 190 members" carry none of these.
const MONEY_RE = /[$\u20AC\u00A3]\s?\d/;
const PERCENT_RE = /\d\s?(?:%|percent\b)/i;
const SPLIT_RE = /\b\d{1,3}\/\d{1,3}\b/;
const KEY_RE = /PRIVATE KEY|ghp_[A-Za-z0-9]{20,}|sk-ant-|sk-[A-Za-z0-9]{32,}/;
const EMOJI_OR_EM_DASH_RE = /[—–]|\p{Extended_Pictographic}/u;

/** What is wrong with a brief. Empty list = fit to ship. */
export function coreBriefProblems(text: string | undefined): string[] {
  if (text === undefined || text.trim().length === 0) return ['missing or empty'];
  const problems: string[] = [];
  if (text.length > CORE_BRIEF_MAX_CHARS) problems.push(`over the cap: ${text.length} > ${CORE_BRIEF_MAX_CHARS} characters`);
  if (EMAIL_RE.test(text)) problems.push('contains an email address');
  if (PHONE_RE.test(text)) problems.push('contains a phone-number-like string');
  if (HEX64_RE.test(text)) problems.push('contains a 64-character hex string');
  if (EVM_ADDRESS_RE.test(text)) problems.push('contains an EVM wallet address');
  if (MONEY_RE.test(text)) problems.push('contains a money amount');
  if (PERCENT_RE.test(text)) problems.push('contains a percentage');
  if (SPLIT_RE.test(text)) problems.push('contains an N/N split figure');
  if (KEY_RE.test(text)) problems.push('contains a key or token pattern');
  if (EMOJI_OR_EM_DASH_RE.test(text)) problems.push('contains an emoji or a dash character the house style bans');
  if (text.split('\n').some((l) => namesRetiredPartner(l))) problems.push('names a retired partner');
  return problems;
}
