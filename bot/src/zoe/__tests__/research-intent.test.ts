// @vitest-environment node
// ORD-2537. Every message here is invented.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  asksToResearchLink,
  describeSavedNote,
  hasPrivateRepoLink,
  wantsLinkResearch,
} from '../research-intent';

describe('words inside a link are not a request', () => {
  const linkOnly = 'parking this here https://example.com/research/analysis-of-kites';

  it('a link with "research" in its address starts nothing', () => {
    expect(wantsLinkResearch(linkOnly)).toBe(false);
    expect(asksToResearchLink(linkOnly)).toBe(false);
  });

  it('a real request still works', () => {
    expect(wantsLinkResearch('look into this https://example.com/kites')).toBe(true);
    expect(asksToResearchLink('research this https://example.com/kites')).toBe(true);
  });
});

describe('a link to a private repo never starts research by itself', () => {
  it('is private when GitHub says so, or when the lookup fails', async () => {
    const text = 'look into this https://github.com/someone/secret-kites/pull/3';
    expect(await hasPrivateRepoLink(text, async () => false)).toBe(true);
    expect(await hasPrivateRepoLink(text, async () => Promise.reject(new Error('404')))).toBe(true);
  });

  it('asks about the right repo and passes a public one', async () => {
    const isPublic = vi.fn(async () => true);
    expect(await hasPrivateRepoLink('see https://github.com/someone/kites.git.', isPublic)).toBe(
      false,
    );
    expect(isPublic).toHaveBeenCalledWith('someone/kites');
  });

  it.each([
    'https://raw.githubusercontent.com/someone/kites/main/a.md',
    'https://api.github.com/repos/someone/kites',
  ])('reads the repo from %s', async (url) => {
    const isPublic = vi.fn(async () => false);
    expect(await hasPrivateRepoLink(url, isPublic)).toBe(true);
    expect(isPublic).toHaveBeenCalledWith('someone/kites');
  });

  it('does not look anything up for other links', async () => {
    const isPublic = vi.fn(async () => false);
    expect(await hasPrivateRepoLink('look into https://example.com/kites', isPublic)).toBe(false);
    expect(isPublic).not.toHaveBeenCalled();
  });
});

describe('index.ts uses these rules (it cannot be imported in a test)', () => {
  const source = readFileSync(join(__dirname, '..', 'index.ts'), 'utf8');

  it('checks for a private link on every path that starts research by itself', () => {
    expect(source.match(/hasPrivateRepoLink\(/g)).toHaveLength(5);
  });

  it('no longer tests the whole message, link included, for the word research', () => {
    expect(source).not.toContain('/res[ae]arch/i.test(text)');
    expect(source).toContain('asksToResearchLink(text)');
  });
});

describe('describeSavedNote', () => {
  it('says where the note is', () => {
    expect(describeSavedNote({ ok: true, where: 'private-library', url: 'u' })).toContain(
      'private research library: u',
    );
    expect(describeSavedNote({ ok: true, where: 'server', path: '/p' })).toContain(
      'only on the server: /p',
    );
    expect(describeSavedNote({ ok: false, error: 'x' })).toContain('could not save');
  });
});
