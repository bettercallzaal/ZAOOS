// research-doc.ts - turn a research-worker's findings into a research note.
// The WORKER stays sandboxed (no Bash/Write/git, by design in workers.ts); this
// trusted Node step does the save.
//
// PRIVACY (ORD-2537): a note goes to the PRIVATE research library, or stays on
// the server. It never goes to a public repo, and the message that asked for it
// is never written into the path, the title, the commit or the file.
//
// Best-effort: every failure is caught and returned, never thrown into dispatch.
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const exec = promisify(execFile);
/** The only repo a note may be sent to. Deliberately not configurable. */
export const PRIVATE_LIBRARY = 'ZAODEVZ/ZAOresearch-private';
const ZOE_HOME = process.env.ZOE_HOME ?? join(homedir(), '.zao', 'zoe');

export interface ResearchDocResult {
  ok: boolean;
  where?: 'private-library' | 'server';
  url?: string;
  path?: string;
  error?: string;
}

/** Highest doc number in a `git ls-tree` listing of research/. Exported for tests. */
export function maxDocNumFrom(lines: string): number {
  let max = 0;
  for (const line of lines.split('\n')) {
    // research/<topic>/<NNNN>-slug  - topic is NOT constrained to the TOPICS
    // list, because the repo has 25 topic dirs and TOPICS names 13. Reading only
    // the known ones would miss whichever dir happens to hold the highest number.
    const m = line.match(/^research\/[^/]+\/(\d{3,4})-/);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max;
}

export interface DocReadiness { complete: boolean; full: number; partial: number; failed: number; reasons: string[]; }

// Does the worker's OWN text support calling this doc complete? Until
// 2026-09-20 every doc was stamped `status: research-complete` and its PR was
// auto-merged to public main by docs-automerge.yml, whatever the findings said.
// Two docs in one night said of themselves that they were not done: 2510 opened
// with "Budget is critically low" and made 0 external fetches; 2511 listed 0
// FULL sources and ended "Shipping blocker ... not resolved". Both went to main
// marked complete. This reads the marks the worker already writes; it judges
// nothing the text does not say. Each rule below traces to one of those docs.
// Known limits, on purpose: findings with no source marks at all are held (a
// doc that cites nothing is not complete), and a worker that admits it is
// unfinished in words other than the two phrases below still passes if it has
// a FULL source and no FAILED one. A wrong hold costs one review; a wrong pass
// publishes. Widening the phrase list is a follow-up, not a reason to wait.
export function assessFindings(findings: string): DocReadiness {
  const marks = (tag: string): number =>
    (findings.match(new RegExp(`^\\s*(?:[-*]|\\d{1,3}[.)])\\s*\\[${tag}\\b`, 'gmi')) ?? []).length;
  const full = marks('FULL'), partial = marks('PARTIAL'), failed = marks('FAILED');
  const reasons: string[] = [];
  if (full === 0) reasons.push('no source marked FULL');
  if (failed > 0) reasons.push(`${failed} source(s) marked FAILED`);
  if (/shipping blocker/i.test(findings)) reasons.push('the findings name an unresolved shipping blocker');
  // Wordings seen in real worker output: doc 2510 "Budget is critically low",
  // doc 2539 "Budget nearly exhausted" (the second slipped past the first
  // version of this pattern and was held only because it also had a FAILED source).
  if (/budget (is )?((critically|nearly|almost|very) )?(low|exhausted)|budget (is )?running (low|out)|ran out of budget/i.test(findings)) {
    reasons.push('the worker said its budget ran low');
  }
  // Doc 2510 cited 0 URLs. A doc stamped tier STANDARD that links nothing cannot
  // be checked by anyone, whatever its marks say (card 9907, 2026-09-23).
  if (!/https?:\/\/\S+/i.test(findings)) reasons.push('the findings cite no URLs');
  return { complete: reasons.length === 0, full, partial, failed, reasons };
}

// The worker's own chatter before its first heading ("Budget is critically
// low. I have enough...", "Budget nearly exhausted. Synthesizing...") landed
// verbatim at the top of docs 2510 and 2539 (card 9907). Drop it - but only
// when it is plainly chatter: a SHORT leading block, and the first heading is
// not a Sources/References list. A worker that writes its findings as prose and
// then "## Sources" would otherwise lose its findings. Anything the chatter said
// that matters (a budget warning) is judged on the FULL text before this runs,
// and reported in the draft banner. When in doubt, keep the text whole.
const PREAMBLE_MAX = 400;
export function stripPreamble(findings: string): string {
  const m = /^#{1,6}\s+(.*)$/m.exec(findings);
  if (!m) return findings.trim();
  const lead = findings.slice(0, m.index).trim();
  if (lead.length > PREAMBLE_MAX || /^(sources?|references?)\b/i.test(m[1].trim())) return findings.trim();
  return findings.slice(m.index).trim();
}

const words = (s: string): string[] => s.toLowerCase().replace(/https?:\/\/\S+/g, ' ').match(/[\p{L}\p{N}']+/gu) ?? [];

/** True when `text` repeats `run` words in a row from the message, or the whole of a shorter one. */
function repeatsMessage(text: string, message: string, run: number): boolean {
  const m = words(message);
  if (m.length === 0) return false;
  const size = Math.min(run, m.length);
  const hay = ` ${words(text).join(' ')} `;
  for (let i = 0; i + size <= m.length; i++) {
    if (hay.includes(` ${m.slice(i, i + size).join(' ')} `)) return true;
  }
  return false;
}

/** Drop any line of the findings that quotes the message back. Links are kept. */
export function scrubMessage(findings: string, message: string): string {
  // One or two words are a subject name, not a message worth hiding.
  if (words(message).length < 3) return findings;
  return findings.split('\n').filter((line) => !repeatsMessage(line, message, 8)).join('\n');
}

/** ZOE's own short title: the worker's first heading, unless it echoes the message. */
export function shortTopic(findings: string, message: string): string {
  const heading = /^#{1,6}\s+(.*)$/m.exec(findings)?.[1] ?? '';
  const clean = heading.replace(/https?:\/\/\S+/g, '').replace(/[*_`[\]|]/g, '').trim().slice(0, 60).trim();
  if (!clean || /^(findings|sources?|references?|summary)$/i.test(clean) || repeatsMessage(clean, message, 3)) {
    return 'Research note';
  }
  return clean;
}

async function sendToPrivateLibrary(id: string, body: string): Promise<string> {
  // Ask GitHub before every write: a repo switched to public gets nothing.
  const check = await exec('gh', ['api', `repos/${PRIVATE_LIBRARY}`, '--jq', '.private'], { timeout: 30_000 });
  if (check.stdout.trim() !== 'true') throw new Error('library is not confirmed private');
  const { stdout } = await exec(
    'gh',
    ['api', '-X', 'PUT', `repos/${PRIVATE_LIBRARY}/contents/research/_zoe/${id}/README.md`,
      '-f', `message=docs: ZOE research note ${id}`,
      '-f', `content=${Buffer.from(body, 'utf8').toString('base64')}`,
      '--jq', '.content.html_url'],
    { timeout: 60_000, maxBuffer: 1024 * 1024 },
  );
  return stdout.trim();
}

/** Save one research note. `question` is only used to keep its words OUT of the note. */
export async function commitResearchDoc(opts: { question: string; findings: string }): Promise<ResearchDocResult> {
  const today = new Date().toISOString().slice(0, 10);
  const id = `${today}-${randomUUID().slice(0, 8)}`;
  // Judge the FULL text (a budget warning often lives in the preamble), then
  // keep only the document part of it.
  const ready = assessFindings(opts.findings);
  const status = ready.complete ? 'research-complete' : 'draft';
  const banner = ready.complete ? '' : `> **HELD AS DRAFT, not complete.** ${ready.reasons.join('; ')}. Sources: ${ready.full} FULL, ${ready.partial} PARTIAL, ${ready.failed} FAILED. Needs a person or a redispatch before it is cited.\n\n`;
  const text = scrubMessage(stripPreamble(opts.findings), opts.question);
  const body = `---\nstatus: ${status}\nlast-validated: ${today}\ntier: STANDARD\n---\n\n# ${shortTopic(text, opts.question)}\n\n> Drafted by ZOE's research-worker.\n\n${banner}${text}\n`;

  try {
    return { ok: true, where: 'private-library', url: await sendToPrivateLibrary(id, body) };
  } catch {
    // The exec error carries the whole command, note included. Never log it.
    console.error(`[zoe/research-doc] private library write failed for note ${id}; keeping it on the server`);
  }
  try {
    const dir = join(ZOE_HOME, 'research-notes', id);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const path = join(dir, 'README.md');
    await fs.writeFile(path, body, { encoding: 'utf8', mode: 0o600 });
    return { ok: true, where: 'server', path };
  } catch (e) {
    return { ok: false, error: (e as Error)?.message?.slice(0, 200) ?? 'unknown' };
  }
}
