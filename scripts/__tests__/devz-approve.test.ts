/**
 * The ZAO Devz bot's /approve (ORD-2541). Every case runs against a fake gh, so
 * nothing is read from GitHub and nothing is merged.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { approve, REQUIRED_CHECKS } from '../../infra/portal/bin/bots/zao-devz/approve.mjs';

const HEAD = 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0';
const run = (name: string, conclusion = 'SUCCESS', status = 'COMPLETED') => ({
  name,
  conclusion,
  status,
});
const green = () => [
  ...REQUIRED_CHECKS.map((n) => run(n)),
  run('sweep', 'SKIPPED'),
  { context: 'Vercel', state: 'SUCCESS' },
];

function fake(over: Record<string, unknown> = {}, fail: { view?: boolean; merge?: boolean } = {}) {
  const calls: string[][] = [];
  const pr = {
    number: 7,
    title: 'A change',
    state: 'OPEN',
    isDraft: false,
    baseRefName: 'main',
    headRefOid: HEAD,
    labels: [],
    statusCheckRollup: green(),
    ...over,
  };
  const gh = (args: string[]) => {
    calls.push(args);
    if (fail[args[1] as 'view' | 'merge']) throw new Error('gh: HTTP 502');
    return args[1] === 'view' ? JSON.stringify(pr) : '';
  };
  const merges = () => calls.filter((c) => c[1] === 'merge');
  return { gh, calls, merges };
}

const send = (gh: (args: string[]) => string, head?: string, number = '7') =>
  approve({ number, head, repo: 'o/r', gh });

describe('/approve <pr>', () => {
  it('shows the head and the command to send, and merges nothing', () => {
    const f = fake();
    const r = send(f.gh);
    expect(r.merged).toBe(false);
    expect(r.text).toContain(HEAD);
    expect(r.text).toContain(`/approve 7 ${HEAD.slice(0, 12)}`);
    expect(f.merges()).toEqual([]);
  });

  it('gives no command to send when the PR cannot be merged', () => {
    const r = send(fake({ labels: [{ name: 'hold' }] }).gh);
    expect(r.text).toContain('hold');
    expect(r.text).not.toContain('/approve 7');
  });
});

describe('/approve <pr> <head>', () => {
  it('merges exactly the head it was sent, pinned', () => {
    const f = fake();
    const r = send(f.gh, HEAD.slice(0, 12).toUpperCase());
    expect(r.merged).toBe(true);
    expect(f.merges()).toEqual([
      [
        'pr',
        'merge',
        '7',
        '--repo',
        'o/r',
        '--squash',
        '--delete-branch',
        '--match-head-commit',
        HEAD,
      ],
    ]);
  });

  const without = (name: string) => green().filter((c) => !('name' in c) || c.name !== name);
  it.each<[string, Record<string, unknown>, string]>([
    ['the head changed', { headRefOid: 'f'.repeat(40) }, 'the head changed'],
    ['a check failed', { statusCheckRollup: [...green(), run('extra', 'FAILURE')] }, 'extra'],
    [
      'a check is pending',
      { statusCheckRollup: [...green(), run('extra', '', 'IN_PROGRESS')] },
      'extra',
    ],
    [
      'a check was cancelled',
      { statusCheckRollup: [...green(), run('extra', 'CANCELLED')] },
      'extra',
    ],
    [
      'a status is pending',
      { statusCheckRollup: [...green(), { context: 'deploy', state: 'PENDING' }] },
      'deploy',
    ],
    ['a required check is missing', { statusCheckRollup: without('Test') }, 'Test'],
    [
      'a required check was skipped',
      { statusCheckRollup: [...without('Test'), run('Test', 'SKIPPED')] },
      'Test',
    ],
    ['there are no checks', { statusCheckRollup: [] }, 'required checks'],
    [
      'the check list may be cut short',
      { statusCheckRollup: Array.from({ length: 100 }, () => run('Test')) },
      'too many',
    ],
    ['a hold label', { labels: [{ name: 'hold' }] }, 'hold'],
    ['a hold:reason label', { labels: [{ name: 'hold:licence' }] }, 'hold:licence'],
    ['a draft', { isDraft: true }, 'draft'],
    ['already closed', { state: 'CLOSED' }, 'not open'],
    ['another base branch', { baseRefName: 'dev' }, 'main'],
    ['a short read', { labels: undefined }, 'could not read'],
  ])('refuses: %s', (_name, over, why) => {
    const f = fake(over);
    const r = send(f.gh, HEAD.slice(0, 12));
    expect(r.merged).toBe(false);
    expect(r.text).toContain('[NOT MERGED]');
    expect(r.text).toContain(why);
    expect(f.merges()).toEqual([]);
  });

  it('refuses when the read fails', () => {
    const f = fake({}, { view: true });
    const r = send(f.gh, HEAD);
    expect(r.text).toContain('could not read');
    expect(f.merges()).toEqual([]);
  });

  it('refuses a head that is too short or not hex, without reading', () => {
    for (const head of ['a1b2c3d', 'now', 'a1b2c3d4e5f6;']) {
      const f = fake();
      expect(send(f.gh, head).merged, head).toBe(false);
      expect(f.calls, head).toEqual([]);
    }
  });

  it('says to check the PR when the merge call errors', () => {
    const r = send(fake({}, { merge: true }).gh, HEAD);
    expect(r.merged).toBe(false);
    expect(r.text).toContain('Check the PR');
  });
});

describe('the bot', () => {
  const bot = readFileSync(join(__dirname, '../../infra/portal/bin/bots/zao-devz/bot.mjs'), 'utf8');
  it('has no merge of its own: every merge goes through approve()', () => {
    expect(bot).toContain('from "./approve.mjs"');
    expect(bot).not.toMatch(/pr merge|"merge"/);
  });
});
