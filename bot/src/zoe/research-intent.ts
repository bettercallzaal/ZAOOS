// research-intent.ts - when a message may start research (ORD-2537).
//
// Two rules: words inside a link never count as a request, and a link to a
// private repo never starts research without a yes from Zaal.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { ResearchDocResult } from './research-doc';

const exec = promisify(execFile);

/** The message with every link taken out. */
export function stripUrls(text: string): string {
  return text.replace(/https?:\/\/\S+/gi, ' ');
}

const INTENT_KEYWORDS = [
  'research',
  'analyze',
  'analysis',
  'look into',
  'dig into',
  'thoughts',
  'what do you think',
  'what do you reckon',
  'take on',
  'break down',
  'summarize',
  "what's our",
  'whats our',
  'vet',
  'due diligence',
];

/** A link AND a research word outside the link. */
export function wantsLinkResearch(text: string): boolean {
  if (!/https?:\/\/\S+/i.test(text)) return false;
  const words = stripUrls(text).toLowerCase();
  return INTENT_KEYWORDS.some((keyword) => words.includes(keyword));
}

/** A link AND the word "research" outside the link (the inline save rule). */
export function asksToResearchLink(text: string): boolean {
  return /https?:\/\/\S+/i.test(text) && /res[ae]arch/i.test(stripUrls(text));
}

const REPO_LINK =
  /(?:github\.com[/:](?!repos\/)|api\.github\.com\/repos\/|raw\.githubusercontent\.com\/)([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)/gi;

async function ghSaysPublic(repo: string): Promise<boolean> {
  const { stdout } = await exec('gh', ['api', `repos/${repo}`, '--jq', '.private'], {
    timeout: 15_000,
  });
  return stdout.trim() === 'false';
}

/**
 * True when the message links to a GitHub repo that is not confirmed public.
 * Fails closed: a lookup that errors counts as private.
 */
export async function hasPrivateRepoLink(
  text: string,
  isPublic: (repo: string) => Promise<boolean> = ghSaysPublic,
): Promise<boolean> {
  for (const m of text.matchAll(REPO_LINK)) {
    const repo = `${m[1]}/${m[2].replace(/\.+$/, '').replace(/\.git$/, '')}`;
    const open = await isPublic(repo).catch(() => false);
    if (!open) return true;
  }
  return false;
}

/** The line that tells Zaal where a saved note went. */
export function describeSavedNote(doc: ResearchDocResult): string {
  if (!doc.ok) return `(could not save the research note: ${doc.error})`;
  return doc.where === 'private-library'
    ? `Saved to the private research library: ${doc.url}`
    : `I could not save the research note to the private library, so it is only on the server: ${doc.path}`;
}
