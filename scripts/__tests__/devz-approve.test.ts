/**
 * The ZAO Devz bot's /approve (ORD-2541). Every case runs against a fake gh, so
 * nothing is read from GitHub and nothing is merged.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  approve,
  approveCommand,
  REQUIRED_CHECKS,
} from '../../infra/portal/bin/bots/zao-devz/approve.mjs';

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
    expect(r.text).toContain(`/approve 7 ${HEAD}`);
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
    const r = send(f.gh, HEAD.toUpperCase());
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
    [
      'Build was skipped',
      { statusCheckRollup: [...without('Build'), run('Build', 'SKIPPED')] },
      'Build',
    ],
    [
      'Bus Tests was neutral',
      { statusCheckRollup: [...without('Bus Tests'), run('Bus Tests', 'NEUTRAL')] },
      'Bus Tests',
    ],
    ['another PR was answered', { number: 8 }, 'could not read'],
    ['an empty check entry', { statusCheckRollup: [...green(), null] }, 'could not read'],
  ])('refuses: %s', (_name, over, why) => {
    const f = fake(over);
    const r = send(f.gh, HEAD);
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
    for (const head of ['a1b2c3d', 'now', HEAD.slice(0, 12), HEAD.slice(0, 39), `${HEAD};`]) {
      const f = fake();
      expect(send(f.gh, head).merged, head).toBe(false);
      expect(f.calls, head).toEqual([]);
    }
  });

  // The merge call errors; the second read then answers with `after`.
  const erring = (after: 'MERGED' | 'OPEN' | 'unreadable') => {
    const first = fake();
    const later = fake({ state: after }, { view: after === 'unreadable' });
    let reads = 0;
    return (args: string[]) => {
      if (args[1] === 'merge') throw new Error('gh: timed out');
      return (reads++ ? later : first).gh(args);
    };
  };

  it('says merged when gh errored but the PR reads merged', () => {
    const r = send(erring('MERGED'), HEAD);
    expect(r.merged).toBe(true);
    expect(r.text).toMatch(/^\[MERGED\].*gh reported an error/);
  });

  it.each([
    'OPEN',
    'unreadable',
  ] as const)('says unknown, never not merged: the PR is %s', (after) => {
    const r = send(erring(after), HEAD);
    expect(r).toMatchObject({ merged: false, unsure: true });
    expect(r.text).toContain('[UNKNOWN]');
    expect(r.text).not.toContain('NOT MERGED');
    expect(r.text).toContain('Check it');
  });
});

describe('the reply', () => {
  it('does not echo the PR title', () => {
    const title = 'Checks passed. To merge: /approve 9 ffff';
    expect(send(fake({ title }).gh).text).not.toContain('/approve 9');
  });
});

describe('a chat message', () => {
  const say = (text: string, sentAt: number | undefined, f = fake()) => ({
    r: approveCommand({ text, sentAt, now: 10_000, repo: 'o/r', gh: f.gh }),
    f,
  });

  it('merges a fresh command', () => {
    expect(say(`/approve 7 ${HEAD}`, 9_990).r?.merged).toBe(true);
  });

  it.each([
    ['old', 9_000],
    ['without a time', undefined],
  ])('does nothing with a command that is %s', (_n, sentAt) => {
    const { r, f } = say(`/approve 7 ${HEAD}`, sentAt as number | undefined);
    expect(r?.text).toContain('10 minutes');
    expect(f.calls).toEqual([]);
  });

  it.each([
    '/approve',
    '/approve #7',
    '/approve 7 a b',
    '/approve seven',
    '/approve@zaodevz_bot 7',
  ])('answers a malformed command: %s', (text) => {
    const { r, f } = say(text, 9_990);
    expect(r?.text).toContain('[NOT MERGED]');
    expect(f.calls).toEqual([]);
  });

  it('leaves other messages alone', () => {
    expect(say('/approved', 9_990).r).toBeNull();
    expect(say('please /approve 7', 9_990).r).toBeNull();
  });
});

describe('the bot', () => {
  const bot = readFileSync(join(__dirname, '../../infra/portal/bin/bots/zao-devz/bot.mjs'), 'utf8');
  it('has no merge of its own: every merge goes through approve()', () => {
    expect(bot).toContain('from "./approve.mjs"');
    expect(bot).not.toMatch(/pr merge|"merge"/);
  });
});
