/**
 * Only Zaal merges (ORD-2541, 24 Dec 2026). No workflow in this repo may merge a
 * PR or arm auto-merge. merge-pause-sweep.yml is the one that calls
 * `gh pr merge`, and only with --disable-auto; its own shell is run below against
 * a stub `gh`.
 */
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

// Each case starts bash and a stub gh; on a loaded machine that outruns the
// 5 second default.
vi.setConfig({ testTimeout: 60_000 });

const ROOT = join(__dirname, '..', '..');
const SWEEP = readFileSync(join(ROOT, '.github/workflows/merge-pause-sweep.yml'), 'utf8');

/** The lines of one step, from its `- name:` line to the next step. */
function stepLines(workflow: string, name: string): string[] {
  const lines = workflow.split('\n');
  const start = lines.findIndex((l) => l.trim() === `- name: ${name}`);
  if (start < 0) throw new Error(`no step named "${name}"`);
  const out: string[] = [lines[start]];
  for (let i = start + 1; i < lines.length; i++) {
    if (/^ {6}- /.test(lines[i])) break;
    out.push(lines[i]);
  }
  return out;
}

/** The body of a step's `run: |` block, dedented. */
function runBlock(workflow: string, name: string): string {
  const lines = stepLines(workflow, name);
  const at = lines.findIndex((l) => /^\s*run: \|\s*$/.test(l));
  if (at < 0) throw new Error(`step "${name}" has no run block`);
  const indent = lines[at].indexOf('run:') + 2;
  const body: string[] = [];
  for (const l of lines.slice(at + 1)) {
    if (l.trim() !== '' && l.search(/\S/) < indent) break;
    body.push(l.slice(indent));
  }
  return body.join('\n');
}

/** The `if:` expression of a step, joined onto one line. */
function stepIf(workflow: string, name: string): string {
  const lines = stepLines(workflow, name);
  const at = lines.findIndex((l) => /^\s*if: /.test(l));
  if (at < 0) return '';
  const indent = lines[at].search(/\S/);
  const body = [lines[at].trim()];
  for (const l of lines.slice(at + 1)) {
    if (l.search(/\S/) <= indent) break;
    body.push(l.trim());
  }
  return body.join(' ');
}

interface Stub {
  labels?: string[];
  labelsFail?: boolean;
  /** `.auto_merge == null` before any --disable-auto call. */
  offBefore?: 'true' | 'false';
  /** `.auto_merge == null` after a --disable-auto call. */
  offAfter?: 'true' | 'false';
  /** PR numbers the open-PR list reports as armed (the sweep). */
  armed?: string[];
  armedFail?: boolean;
  /** Raw JSON the comments endpoint returns (one page). */
  comments?: unknown[];
  commentsFail?: boolean;
  /** Raw JSON for `gh api repos/owner/repo/pulls/7` with no --jq. */
  pr?: unknown;
}

interface Ran {
  status: number | null;
  calls: string[];
  output: string;
  log: string;
}

const STUB_GH = `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$STUB_CALLS"
case "$*" in
  *"/labels?per_page=100"*)
    [ "$STUB_LABELS_FAIL" = "1" ] && exit 1
    [ -n "$STUB_LABELS" ] && printf '%s\\n' "$STUB_LABELS"
    exit 0 ;;
  *"pulls?state=open"*)
    [ "$STUB_ARMED_FAIL" = "1" ] && exit 1
    [ -n "$STUB_ARMED" ] && printf '%s\\n' "$STUB_ARMED"
    exit 0 ;;
  *"--disable-auto"*)
    touch "$STUB_CALLS.disabled"; exit 0 ;;
  *".auto_merge == null"*)
    if [ -e "$STUB_CALLS.disabled" ]; then echo "$STUB_OFF_AFTER"; else echo "$STUB_OFF_BEFORE"; fi
    exit 0 ;;
  *"-X POST"*"/comments"*)
    exit 0 ;;
  *"/comments?per_page=100"*)
    [ "$STUB_COMMENTS_FAIL" = "1" ] && exit 1
    printf '%s\n' "$STUB_COMMENTS"; exit 0 ;;
  "api repos/owner/repo/pulls/7")
    printf '%s\n' "$STUB_PR"; exit 0 ;;
  *) exit 0 ;;
esac
`;

function run(script: string, stub: Stub, env: Record<string, string> = {}): Ran {
  const dir = mkdtempSync(join(tmpdir(), 'automerge-hold-'));
  const gh = join(dir, 'gh');
  writeFileSync(gh, STUB_GH);
  chmodSync(gh, 0o755);
  const calls = join(dir, 'calls');
  const output = join(dir, 'output');
  writeFileSync(calls, '');
  writeFileSync(output, '');
  // -e matches the shell GitHub runs a `run:` block with.
  const r = spawnSync('bash', ['-e', '-c', script], {
    encoding: 'utf8',
    timeout: 45000,
    env: {
      PATH: `${dir}:${process.env.PATH ?? ''}`,
      REPO: 'owner/repo',
      PR: '7',
      GITHUB_OUTPUT: output,
      STUB_CALLS: calls,
      STUB_LABELS: (stub.labels ?? []).join('\n'),
      STUB_LABELS_FAIL: stub.labelsFail ? '1' : '0',
      STUB_OFF_BEFORE: stub.offBefore ?? 'true',
      STUB_OFF_AFTER: stub.offAfter ?? 'true',
      STUB_ARMED: (stub.armed ?? []).join('\n'),
      STUB_ARMED_FAIL: stub.armedFail ? '1' : '0',
      STUB_COMMENTS: JSON.stringify(stub.comments ?? []),
      STUB_COMMENTS_FAIL: stub.commentsFail ? '1' : '0',
      STUB_PR: JSON.stringify(stub.pr ?? {}),
      ...env,
    },
  });
  return {
    status: r.status,
    calls: readFileSync(calls, 'utf8').split('\n').filter(Boolean),
    output: existsSync(output) ? readFileSync(output, 'utf8') : '',
    log: `${r.stdout}${r.stderr}`,
  };
}

const disarmed = (r: Ran) => r.calls.some((c) => c.includes('--disable-auto'));
// Text check on workflow files only. It does NOT cover: a script called by name,
// a push straight to main, a `run: >` folded command, a command built from
// variables, a ready-made merge action (`uses: ...automerge...`), or the
// `repos/o/r/merges` API. Branch protection stops only the direct push. The
// others are not stopped by anything here.
const FLAGS = String.raw`(?: +--?[\w-]+(?:[ =](?:[^\s-]\S*))?)*`;
const GH_MERGE = new RegExp(String.raw`\bgh${FLAGS} +pr${FLAGS} +merge\b`);
const MERGE_API =
  /enablePullRequestAutoMerge|mergePullRequest|pulls\/[^\s`]*\/merge\b|pulls\.merge/;

/** A shell text as one command per entry, comments and quotes removed. */
function commands(text: string): string[] {
  return (
    text
      // One word, so the spaces inside it do not break a command apart.
      .replace(/\$\{\{.*?\}\}/g, 'EXPR')
      .replace(/\\\r?\n/g, ' ')
      .split(/\r?\n|;|&&|\|\||\||&/)
      .map((c) =>
        c
          .replace(/(^|\s)#.*$/, '')
          .replace(/["']/g, '')
          .replace(/\s+/g, ' ')
          .trim(),
      )
  );
}

/** Every `gh pr merge` command that does not turn auto-merge off. */
const unsafeMerges = (text: string) =>
  commands(text).filter((c) => GH_MERGE.test(c) && !/(^| )--disable-auto( |$)/.test(c));

/** Every command that reaches the merge API. */
const mergeApiCalls = (text: string) => commands(text).filter((c) => MERGE_API.test(c));

describe('the merge guard itself', () => {
  it.each([
    ['plain', 'gh pr merge 1 --squash'],
    ['split over two lines', 'gh pr \\\n  merge 1 --squash'],
    ['extra spaces', 'gh   pr  merge 1'],
    ['options after gh', 'gh -R o/r pr merge 1 --squash'],
    ['options after pr', 'gh pr --repo=o/r merge 1'],
    ['beside a safe one', 'gh pr merge 1 --disable-auto; gh pr merge 2 --squash'],
    ['after &&', 'gh pr merge 1 --disable-auto && gh pr merge 2'],
    ['after ||', 'gh pr merge 1 --disable-auto || gh pr merge 2'],
    ['a comment names the safe flag', 'gh pr merge 1 --squash # not --disable-auto'],
    ['an unquoted expression after -R', 'gh -R ${{ github.repository }} pr merge 1'],
    ['quoted words', '"gh" pr "merge" 1'],
    ['the flag turned back off', 'gh pr merge 1 --disable-auto=false'],
  ])('catches a merge: %s', (_name, text) => {
    expect(unsafeMerges(text)).toHaveLength(1);
  });

  it.each([
    [
      'expressions',
      'gh api -X PUT repos/${{ github.repository }}/pulls/${{ github.event.pull_request.number }}/merge',
    ],
    ['a quoted variable', 'gh api -X PUT repos/o/r/pulls/"$PR"/merge'],
  ])('catches the merge API: %s', (_name, text) => {
    expect(mergeApiCalls(text)).toHaveLength(1);
  });

  it.each([
    'gh pr merge 1 --repo o/r --disable-auto',
    'gh pr merge "$pr" --repo "$REPO" --disable-auto || true',
    'gh pr merge 1 \\\n  --disable-auto',
    'gh pr view 1 --json mergeable',
  ])('leaves alone: %s', (text) => {
    expect(unsafeMerges(text)).toEqual([]);
  });
});

describe('no workflow merges', () => {
  const dir = join(ROOT, '.github/workflows');
  const all = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));
  const code = (f: string) =>
    readFileSync(join(dir, f), 'utf8')
      .split('\n')
      .filter((l) => !l.trim().startsWith('#'))
      .join('\n');

  it('every gh pr merge in a workflow only turns auto-merge off', () => {
    expect(all.length).toBeGreaterThan(0);
    for (const f of all) {
      expect(unsafeMerges(code(f)), f).toEqual([]);
    }
  });

  it('no workflow reaches the merge API another way', () => {
    for (const f of all) {
      expect(mergeApiCalls(code(f)), f).toEqual([]);
    }
  });
});

describe('merge-pause-sweep disarms PRs armed before the pause (ZAOOS #4059)', () => {
  const SWEEP_RUN = runBlock(SWEEP, 'Disarm every armed PR while merges are paused');
  const disables = (r: Ran) => r.calls.filter((c) => c.includes('--disable-auto'));

  it('runs on a schedule and by hand, and reads the switch through env', () => {
    expect(SWEEP).toMatch(/^\s+schedule:/m);
    expect(SWEEP).toMatch(/^\s+workflow_dispatch:/m);
    expect(
      stepLines(SWEEP, 'Disarm every armed PR while merges are paused').map((l) => l.trim()),
    ).toContain('MERGES_PAUSED: ${{ vars.ZAO_MERGES_PAUSED }}');
    expect(SWEEP_RUN).not.toContain('${{');
  });

  it('paused: every armed PR is disarmed and re-read, and the run is green', () => {
    const r = run(
      SWEEP_RUN,
      { armed: ['12', '34'], offBefore: 'false', offAfter: 'true' },
      { MERGES_PAUSED: 'true' },
    );
    expect(r.status).toBe(0);
    expect(disables(r)).toEqual([
      'pr merge 12 --repo owner/repo --disable-auto',
      'pr merge 34 --repo owner/repo --disable-auto',
    ]);
    expect(r.log).toContain('2 armed PR(s) found, every one confirmed off');
  });

  it('not paused: lists nothing and disarms nothing', () => {
    for (const v of ['', 'false', '0', 'no']) {
      const r = run(SWEEP_RUN, { armed: ['12'] }, { MERGES_PAUSED: v });
      expect(r.status, v).toBe(0);
      expect(r.calls, v).toEqual([]);
    }
  });

  it('paused, any case of true/1/yes', () => {
    for (const v of ['TRUE', 'Yes', '1']) {
      const r = run(SWEEP_RUN, { armed: ['12'] }, { MERGES_PAUSED: v });
      expect(disables(r), v).toHaveLength(1);
    }
  });

  it('fails closed when the open PRs cannot be listed', () => {
    const r = run(SWEEP_RUN, { armedFail: true }, { MERGES_PAUSED: 'true' });
    expect(r.status).not.toBe(0);
    expect(r.log).toContain('could not list the open PRs');
  });

  it('fails closed, naming the PR, when auto-merge stays on after the disarm', () => {
    const r = run(
      SWEEP_RUN,
      { armed: ['12'], offBefore: 'false', offAfter: 'false' },
      { MERGES_PAUSED: 'true' },
    );
    expect(r.status).not.toBe(0);
    expect(r.log).toContain('could not be confirmed off on: #12');
  });

  it('never merges, only disarms', () => {
    const r = run(SWEEP_RUN, { armed: ['12'] }, { MERGES_PAUSED: 'true' });
    expect(
      r.calls.filter((c) => c.startsWith('pr merge') && !c.includes('--disable-auto')),
    ).toEqual([]);
    expect(SWEEP_RUN.match(/gh pr merge/g)).toHaveLength(1);
  });

  it('paused with nothing armed is green and says 0', () => {
    const r = run(SWEEP_RUN, { armed: [] }, { MERGES_PAUSED: 'true' });
    expect(r.status).toBe(0);
    expect(r.log).toContain('0 armed PR(s) found');
  });
});
