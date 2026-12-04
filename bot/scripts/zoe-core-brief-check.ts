/**
 * zoe-core-brief-check.ts - fail loudly if bot/src/zoe/core-brief.md is not fit
 * to ship into public Telegram group prompts (ORD-1566).
 *
 *   cd bot && npx tsx scripts/zoe-core-brief-check.ts
 *
 * Fails (exit 1) when the brief is missing, empty, over the size cap, or holds an
 * email, a phone number, a 64-hex string, a key pattern, a banned dash or emoji,
 * or a retired partner name. Exit 0 clean, 2 when it could not run.
 * Not wired into the midnight workflow (scheduler.ts) yet: that, and any Notion
 * sync, needs Zaal's call on which Notion page is the public source.
 */
import { CORE_BRIEF_MAX_CHARS, CORE_BRIEF_PATH, coreBriefProblems } from '../src/zoe/core-brief';
import { readFileSync } from 'node:fs';

let text: string | undefined;
try {
  text = readFileSync(CORE_BRIEF_PATH, 'utf8');
} catch (err) {
  console.error(`core-brief-check: cannot read ${CORE_BRIEF_PATH}: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}

const problems = coreBriefProblems(text);
const words = text.trim().split(/\s+/).length;
if (problems.length > 0) {
  console.error(`core-brief-check: FAIL ${CORE_BRIEF_PATH}`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`core-brief-check: OK ${CORE_BRIEF_PATH} (${text.length} of ${CORE_BRIEF_MAX_CHARS} characters, ${words} words)`);
