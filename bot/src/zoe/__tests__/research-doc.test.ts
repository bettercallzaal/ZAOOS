// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

// exec is promisify(execFile) — mock promisify to return a controllable fn
const mockExec = vi.hoisted(() => vi.fn());
vi.mock('node:util', () => ({ promisify: vi.fn().mockReturnValue(mockExec) }));

const mockMkdir = vi.hoisted(() => vi.fn());
const mockWriteFile = vi.hoisted(() => vi.fn());
vi.mock('node:fs', () => ({
  promises: {
    mkdir: mockMkdir,
    writeFile: mockWriteFile,
  },
}));

import { assessFindings, commitResearchDoc, stripPreamble } from '../research-doc';

afterEach(() => vi.clearAllMocks());

// ── helpers ───────────────────────────────────────────────────────────────────

function execOk(stdout = ''): { stdout: string; stderr: string } {
  return { stdout, stderr: '' };
}

/** Both gh calls succeed: the visibility check says private, the write returns a URL. */
function setupHappyPath(url = 'https://github.com/ZAODEVZ/ZAOresearch-private/blob/main/note.md', isPrivate = 'true') {
  mockMkdir.mockResolvedValue(undefined);
  mockWriteFile.mockResolvedValue(undefined);
  mockExec.mockImplementation(async (_cmd: string, args: string[]) =>
    args.includes('PUT') ? execOk(`${url}\n`) : execOk(`${isPrivate}\n`),
  );
}

function putArgs(): string[] {
  const call = mockExec.mock.calls.find(([, args]) => (args as string[]).includes('PUT'));
  return (call?.[1] as string[]) ?? [];
}

/** The note as it was sent to the private library. */
function sentNote(): string {
  const field = putArgs().find((a) => a.startsWith('content=')) ?? 'content=';
  return Buffer.from(field.slice('content='.length), 'base64').toString('utf8');
}

/** Everything that left the process: every command argument and every file written. */
function everythingWritten(): string {
  const commands = mockExec.mock.calls.map(([cmd, args]) => `${cmd} ${(args as string[]).join(' ')}`);
  const files = mockWriteFile.mock.calls.map(([path, body]) => `${path} ${body}`);
  return [...commands, sentNote(), ...files].join('\n').toLowerCase();
}

// Invented. No real message belongs in this file.
const MESSAGE =
  'look into this for me https://example.com/post my neighbour Pat wants to sell the purple canoe before spring';
const ECHOING_FINDINGS = [
  '## My neighbour Pat wants to sell the purple canoe',
  '',
  'The request was: my neighbour Pat wants to sell the purple canoe before spring.',
  '',
  'Used canoes sell best in April.',
  '',
  '## Sources',
  '- [FULL] A guide - https://example.com/guide',
].join('\n');

describe('commitResearchDoc never publishes (ORD-2537)', () => {
  it('writes only to the private library, with no git push and no public repo', async () => {
    setupHappyPath();
    const r = await commitResearchDoc({ question: MESSAGE, findings: ECHOING_FINDINGS });
    expect(r).toMatchObject({ ok: true, where: 'private-library' });
    for (const [cmd, args] of mockExec.mock.calls) {
      expect(cmd).toBe('gh');
      expect((args as string[])[(args as string[]).indexOf('api') + 1 + ((args as string[]).includes('PUT') ? 2 : 0)])
        .toMatch(/^repos\/ZAODEVZ\/ZAOresearch-private(\/|$)/);
    }
    expect(everythingWritten()).not.toContain('bettercallzaal/zaoos');
  });

  it('keeps the message out of the path, title, commit and file', async () => {
    setupHappyPath();
    await commitResearchDoc({ question: MESSAGE, findings: ECHOING_FINDINGS });
    expect(sentNote()).toContain('Used canoes sell best in April.');
    expect(sentNote()).toContain('https://example.com/guide');
    for (const word of ['neighbour', 'purple', 'canoe before spring']) {
      expect(everythingWritten()).not.toContain(word);
    }
  });

  it.each([
    ['the library is not private', () => setupHappyPath(undefined, 'false')],
    [
      'the write is refused',
      () => {
        setupHappyPath();
        mockExec.mockImplementation(async (_c: string, args: string[]) => {
          if (args.includes('PUT')) throw new Error('403');
          return execOk('true\n');
        });
      },
    ],
  ])('keeps the note on the server when %s', async (_name, arrange) => {
    arrange();
    const r = await commitResearchDoc({ question: MESSAGE, findings: ECHOING_FINDINGS });
    expect(r).toMatchObject({ ok: true, where: 'server' });
    expect(r.url).toBeUndefined();
    expect(mockWriteFile).toHaveBeenCalledOnce();
    expect(String(mockWriteFile.mock.calls[0][1])).not.toContain('purple');
  });

  it('reports failure, and still publishes nothing, when the server copy fails too', async () => {
    setupHappyPath(undefined, 'false');
    mockMkdir.mockRejectedValue(new Error('disk full'));
    const r = await commitResearchDoc({ question: MESSAGE, findings: ECHOING_FINDINGS });
    expect(r).toEqual({ ok: false, error: 'disk full' });
    expect(putArgs()).toEqual([]);
  });
});

// -- assessFindings + the draft hold --
// Fixtures are the shapes of two real docs from 2026-09-20 that reached public
// main stamped research-complete while saying of themselves they were not.

const DOC_2511_SHAPE = [
  'Some findings.',
  '',
  '## Sources',
  '- [PARTIAL - WebFetch returns model summary, not raw text] "Do Faces Help" - https://example.com/a',
  '- [PARTIAL - search result summary only, not fetched] "Best Practices" - https://example.com/b',
  '- [FAILED - no direct community thread found within budget] Community source. **Shipping blocker per learning 2026-07-12 not resolved.**',
].join('\n');

const DOC_2510_SHAPE = [
  'Budget is critically low. I have enough internal data to synthesize an honest answer.',
  '',
  '## Sources',
  '- [FULL] Doc 1214 - internal doc, read this run',
  '- [FULL] Doc 2501 - internal doc, read this run',
].join('\n');

const GOOD_DOC = [
  'Findings with evidence.',
  '',
  '## Sources',
  '- [FULL] Official docs - https://example.com/docs',
  '- [FULL] GitHub README - https://example.com/readme',
  '- [PARTIAL - summary only] A blog - https://example.com/blog',
].join('\n');

describe('assessFindings', () => {
  it('holds the doc 2511 shape: no FULL source, a FAILED one, a named shipping blocker', () => {
    const r = assessFindings(DOC_2511_SHAPE);
    expect(r.complete).toBe(false);
    expect(r).toMatchObject({ full: 0, partial: 2, failed: 1 });
    expect(r.reasons).toHaveLength(3);
  });

  it('holds the doc 2510 shape: FULL sources present, but the worker said its budget ran low', () => {
    const r = assessFindings(DOC_2510_SHAPE);
    expect(r.complete).toBe(false);
    expect(r.full).toBe(2);
    // Doc 2510 also cited no URLs at all, which is now its own reason (card 9907).
    expect(r.reasons).toEqual(['the worker said its budget ran low', 'the findings cite no URLs']);
  });

  it('passes a doc with a FULL source, nothing FAILED and no stated blocker', () => {
    expect(assessFindings(GOOD_DOC)).toMatchObject({ complete: true, full: 2, partial: 1, failed: 0, reasons: [] });
  });

  it('holds findings that carry no source marks at all', () => {
    expect(assessFindings('ZAO is a music DAO.').complete).toBe(false);
  });

  it('counts marks in a numbered source list as well as a bulleted one', () => {
    const r = assessFindings('1. [FULL] Source A - https://a.example\n2) [FULL] Source B - https://b.example\n3. [PARTIAL - summary] Source C');
    expect(r).toMatchObject({ complete: true, full: 2, partial: 1, failed: 0 });
  });

  it('counts a mark only at the start of a list item, not a mention in prose', () => {
    expect(assessFindings('The worker said [FULL] access was unavailable.').full).toBe(0);
  });
});

// Card 9907, the remaining half of the doc-2510 fix. Shapes are the real ones:
// doc 2539 (PR #3628) opened "Budget nearly exhausted. Synthesizing from
// verified fetches." then "---" then "## Findings".
const DOC_2539_SHAPE = [
  'Budget nearly exhausted. Synthesizing from verified fetches.',
  '',
  '---',
  '',
  '## Findings',
  '',
  '**Eligibility confirmed.** Body text.',
  '',
  '## Sources',
  '- [FULL, liveness-verified-2026-09-23] [YouTube Help](https://support.google.com/youtube/answer/9277801)',
  '- [FULL] [Tools](https://example.com/tools)',
].join('\n');

describe('card 9907: zero-URL docs, budget wordings, and the preamble', () => {
  it('holds a doc that cites no URLs even with FULL marks', () => {
    const r = assessFindings('## Sources\n- [FULL] Doc 1214 - internal\n- [FULL] Doc 2501 - internal');
    expect(r.complete).toBe(false);
    expect(r.reasons).toContain('the findings cite no URLs');
  });

  it('catches "Budget nearly exhausted" (doc 2539), which the first pattern missed', () => {
    expect(assessFindings(DOC_2539_SHAPE).reasons).toContain('the worker said its budget ran low');
  });

  it.each([
    'Budget is critically low.',
    'Budget nearly exhausted.',
    'budget almost exhausted, wrapping up',
    'Budget is running out.',
    'I ran out of budget.',
  ])('reads %j as a budget warning', (line) => {
    expect(assessFindings(`${line}\n- [FULL] x - https://x.example`).reasons).toContain('the worker said its budget ran low');
  });

  it('does not read ordinary prose about budgets as a warning', () => {
    const r = assessFindings('The festival budget is $5k.\n- [FULL] x - https://x.example');
    expect(r.reasons).not.toContain('the worker said its budget ran low');
  });

  it('strips the chatter before the first heading (doc 2539 shape)', () => {
    const out = stripPreamble(DOC_2539_SHAPE);
    expect(out.startsWith('## Findings')).toBe(true);
    expect(out).not.toContain('Budget nearly exhausted');
  });

  it('keeps findings written as prose before a "## Sources" heading', () => {
    expect(stripPreamble(GOOD_DOC)).toContain('Findings with evidence.');
  });

  it('keeps a long leading block: that is content, not chatter', () => {
    const long = `${'Real finding sentence. '.repeat(30)}\n\n## Detail\nmore`;
    expect(stripPreamble(long).startsWith('Real finding')).toBe(true);
  });

  it('keeps text with no heading at all', () => {
    expect(stripPreamble('Just prose, no heading.')).toBe('Just prose, no heading.');
  });

  it('the written doc omits the chatter and the banner still names the budget', async () => {
    setupHappyPath();
    await commitResearchDoc({ question: 'Super Chat?', findings: DOC_2539_SHAPE });
    const content = sentNote();
    expect(content).not.toContain('Synthesizing from verified fetches');
    expect(content).toContain('## Findings');
    expect(content).toContain('HELD AS DRAFT');
    expect(content).toContain('the worker said its budget ran low');
  });
});

describe('commitResearchDoc holds an incomplete doc as a draft', () => {
  it('writes status: draft with a banner, and says why it is held', async () => {
    setupHappyPath();
    const r = await commitResearchDoc({ question: 'Thumbnails?', findings: DOC_2511_SHAPE });
    expect(r.ok).toBe(true);
    const content = sentNote();
    expect(content).toContain('status: draft');
    expect(content).not.toContain('status: research-complete');
    expect(content).toContain('HELD AS DRAFT');
    expect(content).toContain('0 FULL, 2 PARTIAL, 1 FAILED');
  });

  it('still stamps research-complete when the evidence is there', async () => {
    setupHappyPath();
    const r = await commitResearchDoc({ question: 'Evidence?', findings: GOOD_DOC });
    expect(r.ok).toBe(true);
    const content = sentNote();
    expect(content).toContain('status: research-complete');
    expect(content).not.toContain('HELD AS DRAFT');
  });
});
