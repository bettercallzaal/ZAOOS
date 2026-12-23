import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isSilentTime,
  logPath,
  maxOpen,
  openQuestionsEnabled,
  parseQueue,
  queuePath,
  readOpenState,
  runOpenQuestionsTick,
  statePath,
  type OpenQuestionsDeps,
} from '../open-questions';
import { parseQuestionCallback } from '../questions';

const KEYS = ['ZOE_HOME', 'ZOE_QUIET', 'ZOE_QUIET_FROM', 'ZOE_QUIET_UNTIL', 'ZOE_OPEN_QUESTIONS', 'ZOE_OPEN_QUESTIONS_MAX', 'ZOE_OPEN_QUESTIONS_SILENT', 'ZOE_OPEN_QUESTIONS_BLOCK'];
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
let home: string;

/** 23 December 2026, Eastern (UTC-5). */
const et = (hhmm: string, day = 23): Date => new Date(`2026-12-${day}T${hhmm}:00-05:00`);

const line = (qid: string, priority = 'other', extra: object = {}): string =>
  JSON.stringify({ qid, what: `What ${qid}`, onYes: `Yes ${qid}`, pick: 'Yes.', priority, groupSafe: true, ...extra });
const queue = (...lines: string[]): void => writeFileSync(queuePath(), `${lines.join('\n')}\n`);
const answer = (...qids: string[]): void =>
  writeFileSync(join(home, 'answers.jsonl'), qids.map((qid) => `${JSON.stringify({ qid, value: 'yes', sender: 'x', scope: 'g', ts: et('12:00').toISOString() })}\n`).join(''));

interface Fake {
  sends: { id: number; text: string; opts: Record<string, unknown> }[];
  closed: number[];
  events: string[];
  fail: boolean;
  /** Fail only a message with this text in it. */
  refuse: string;
  tick: (at: Date) => ReturnType<typeof runOpenQuestionsTick>;
}

function fake(): Fake {
  let id = 100;
  const f: Fake = {
    sends: [],
    closed: [],
    events: [],
    fail: false,
    refuse: '',
    tick: (at) => {
      const deps: OpenQuestionsDeps = {
        chatId: -1001234567890,
        now: () => at,
        send: async (text, opts) => {
          if (f.fail || (f.refuse && text.includes(f.refuse))) throw new Error('blocked');
          f.sends.push({ id: ++id, text, opts });
          f.events.push(`send ${id}`);
          return id;
        },
        close: async (mid) => {
          f.closed.push(mid);
          f.events.push(`close ${mid}`);
        },
        pin: async () => undefined,
        unpin: async () => undefined,
      };
      return runOpenQuestionsTick(deps);
    },
  };
  return f;
}

beforeEach(() => {
  for (const k of KEYS) delete process.env[k];
  home = mkdtempSync(join(tmpdir(), 'openq-'));
  process.env.ZOE_HOME = home;
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  vi.restoreAllMocks();
});

describe('switches', () => {
  it('is off unless ZOE_OPEN_QUESTIONS is exactly 1', () => {
    expect(openQuestionsEnabled({})).toBe(false);
    expect(openQuestionsEnabled({ ZOE_OPEN_QUESTIONS: 'true' })).toBe(false);
    expect(openQuestionsEnabled({ ZOE_OPEN_QUESTIONS: '1' })).toBe(true);
  });
  it('the scheduler checks the switch before it does anything', () => {
    const src = readFileSync(join(__dirname, '..', 'scheduler.ts'), 'utf8');
    const at = src.indexOf('if (!openQuestionsEnabled()) return;');
    expect(at).toBeGreaterThan(0);
    expect(src.indexOf('runOpenQuestionsTick({')).toBeGreaterThan(at);
  });
  it('a bad maximum falls back to 5', () => {
    for (const v of ['0', '-1', '99', 'x', '2.5']) expect(maxOpen({ ZOE_OPEN_QUESTIONS_MAX: v })).toBe(5);
    expect(maxOpen({ ZOE_OPEN_QUESTIONS_MAX: '3' })).toBe(3);
  });
});

describe('silent hours', () => {
  it.each([
    ['18:44', false], ['18:45', true], ['21:29', true], ['21:30', false],
    ['21:59', false], ['22:00', true], ['03:59', true], ['04:00', false], ['12:00', false],
  ])('%s Eastern -> silent %s', (t, want) => {
    expect(isSilentTime(et(t), {})).toBe(want);
  });
  it('a typo keeps the default hours, it does not turn the sound on', () => {
    expect(isSilentTime(et('19:00'), { ZOE_OPEN_QUESTIONS_SILENT: '7pm' })).toBe(true);
    expect(isSilentTime(et('19:00'), { ZOE_OPEN_QUESTIONS_SILENT: '' })).toBe(true);
  });
});

describe('the queue', () => {
  it('orders by priority, then by place in the file; the last line for a qid wins', () => {
    const { questions } = parseQueue([line('a'), line('b', 'blocking'), line('c', 'safety'), line('d', 'blocking'), line('a', 'other', { what: 'New' })].join('\n'), {});
    expect(questions.map((q) => q.qid)).toEqual(['c', 'b', 'd', 'a']);
    expect(questions[3].what).toBe('New');
  });
  it('refuses what is not safe for the group, or not a whole question', () => {
    const { questions, refused } = parseQueue(
      [
        line('unmarked', 'other', { groupSafe: undefined }), line('money', 'other', { what: 'Pay $40 now?' }), line('usdc', 'other', { onYes: 'It sends 25 USDC' }),
        line('word', 'other', { what: 'About SecretThing' }), line('nopick', 'other', { pick: '' }), line('prio', 'urgent'),
        line('z'.repeat(70)), line('opts', 'other', { options: [] }), 'not json', line('good'), line('gone', 'safety', { withdrawn: true }),
      ].join('\n'),
      { ZOE_OPEN_QUESTIONS_BLOCK: 'secretthing' },
    );
    expect(questions.map((q) => q.qid)).toEqual(['good']);
    expect(refused).toHaveLength(9);
  });
  it.each(['Pay USD 500', '500 USDT', '0.5 BTC', '500 bucks', '2 SOL', '5k', 'USDC 25', '25usdc', '$1', '40 $', '\u20ac 9', '\u20b9500', '1.5m', '30 cents', 'dollars', '0.1eth', 'SOL 3', '20 pounds'])(
    'money: "%s" is refused',
    (t) => {
      for (const extra of [{ what: `About ${t} now` }, { onYes: `${t}.` }, { pick: t }, { options: [t, 'No'] }]) {
        expect(parseQueue(line('a', 'other', extra), {}).refused).toEqual(['a: holds a money amount']);
      }
    },
  );
  it('ordinary numbers and words still pass', () => {
    const what = 'Close 177 GB in 2 folders by 10:30 AM on PR 4391? It takes 15 minutes. We solved step 3, method 2.';
    expect(parseQueue(line('a', 'other', { what }), {}).refused).toEqual([]);
  });
  it.each(['ord:2', 'a b', 'a.b', 'a/b', '\u00e9'])('the id "%s" is refused', (qid) => {
    expect(parseQueue(line(qid), {}).questions).toEqual([]);
  });
  it.each(['task-1', 'research-x', 'rl-seat', 'q-priority-what', 'RL-seat', 'coding-1', 'the-zao-2', 'wavewarz-3'])('the reserved id "%s" is refused', (qid) => {
    expect(parseQueue(line(qid), {}).refused).toEqual([`${qid}: reserved id prefix`]);
  });
  it('every id in the follow-up table is reserved', () => {
    const src = readFileSync(join(__dirname, '..', 'orchestrator-tick.ts'), 'utf8');
    const ids = [...src.matchAll(/fromQid: '([^']+)'/g)].map((m) => m[1]);
    expect(ids.length).toBeGreaterThan(3);
    for (const qid of ids) expect(parseQueue(line(qid), {}).questions).toEqual([]);
  });
  it('refuses over-long text and options, and options that store the same answer', () => {
    const { questions, refused } = parseQueue(
      [line('long', 'other', { what: 'x'.repeat(5000) }), line('wide', 'other', { options: ['x'.repeat(41)] }), line('many', 'other', { options: [...'abcdefghi'] }),
        line('same', 'other', { options: ['+', '-'] }), line('fits', 'other', { what: 'x'.repeat(900) })].join('\n'),
      {},
    );
    expect(questions.map((q) => q.qid)).toEqual(['fits']);
    expect(refused).toHaveLength(4);
  });
});

describe('keeping the set full', () => {
  it('sends 5 of 7, most important first, numbered, with buttons the tap handler reads', async () => {
    queue(...['a', 'b', 'c', 'd', 'e', 'f'].map((q) => line(q)), line('top', 'safety'));
    const f = fake();
    const r = await f.tick(et('12:00'));
    expect(r.sent).toEqual(['top', 'a', 'b', 'c', 'd']);
    expect(f.sends[0].text).toBe('Question 1 of 5\nWhat top\n\nIf yes: Yes top\nMy pick: Yes.');
    expect(f.sends[4].text).toContain('Question 5 of 5');
    const kb = (f.sends[0].opts.reply_markup as { inline_keyboard: { callback_data: string }[][] }).inline_keyboard;
    expect(parseQuestionCallback(kb[0][0].callback_data)).toMatchObject({ qid: 'top', value: 'yes', isType: false });
    expect(parseQuestionCallback(kb[1][0].callback_data)?.isType).toBe(true);
    expect((await f.tick(et('12:01'))).sent).toEqual([]);
  });
  it('sends fewer when there are fewer, and nothing for an empty queue', async () => {
    const f = fake();
    await f.tick(et('12:00'));
    expect(f.sends).toHaveLength(0);
    queue(line('a'), line('b'));
    await f.tick(et('12:01'));
    expect(f.sends.map((s) => s.text.split('\n')[0])).toEqual(['Question 1 of 2', 'Question 2 of 2']);
  });
  it('refills the free number after a tap and never asks an answered question', async () => {
    queue(...['a', 'b', 'c', 'd', 'e', 'f', 'old'].map((q) => line(q)));
    answer('old');
    const f = fake();
    await f.tick(et('12:00'));
    answer('old', 'b');
    const r = await f.tick(et('12:05'));
    expect(r).toMatchObject({ answered: ['b'], sent: ['f'] });
    expect(f.sends.at(-1)?.text).toContain('Question 2 of 5');
    answer('old', 'b', 'a');
    expect((await f.tick(et('12:06'))).sent).toEqual([]);
    expect((await readOpenState()).open).toHaveLength(4);
  });
  it('a more important question replaces the least important one, closed first', async () => {
    process.env.ZOE_OPEN_QUESTIONS_MAX = '2';
    queue(line('a', 'blocking'), line('b'));
    const f = fake();
    await f.tick(et('12:00'));
    f.events.length = 0;
    queue(line('a', 'blocking'), line('b'), line('same'), line('urgent', 'safety'));
    const r = await f.tick(et('12:01'));
    expect(r).toMatchObject({ displaced: ['b'], sent: ['urgent'] });
    expect(f.events).toEqual(['close 102', 'send 103']);
    answer('urgent');
    expect((await f.tick(et('12:02'))).sent).toEqual(['b']); // it came back from the queue
  });
  it('an equal priority never replaces an open question', async () => {
    process.env.ZOE_OPEN_QUESTIONS_MAX = '1';
    queue(line('a'));
    const f = fake();
    await f.tick(et('12:00'));
    queue(line('a'), line('b'));
    await f.tick(et('12:01'));
    expect(f.closed).toEqual([]);
  });
  it('a withdrawn question is closed', async () => {
    queue(line('a'));
    const f = fake();
    await f.tick(et('12:00'));
    queue(line('a'), JSON.stringify({ qid: 'a', withdrawn: true }));
    await f.tick(et('12:01'));
    expect(f.closed).toEqual([101]);
    expect((await readOpenState()).open).toEqual([]);
  });
});

describe('the reminder', () => {
  const reminders = (f: Fake): string[] => f.sends.filter((s) => s.text.startsWith('Reminder')).map((s) => s.text);
  it('one for the set after 15 minutes, then every 30, linked to the top question', async () => {
    queue(line('a'), line('b', 'safety'));
    const f = fake();
    await f.tick(et('12:00'));
    const at: string[] = [];
    for (let m = 1; m <= 80; m++) {
      const t = new Date(et('12:00').getTime() + m * 60_000);
      if ((await f.tick(t)).reminded) at.push(String(m));
    }
    expect(at).toEqual(['15', '45', '75']);
    expect(reminders(f)[0]).toBe('Reminder: 2 questions are open. Start with this one: https://t.me/c/1234567890/101');
  });
  it('a tap starts the 15 minutes again, and no open question means no reminder', async () => {
    queue(line('a'), line('b'));
    const f = fake();
    await f.tick(et('12:00'));
    answer('a');
    await f.tick(et('12:14'));
    expect((await f.tick(et('12:28'))).reminded).toBe(false);
    expect((await f.tick(et('12:29'))).reminded).toBe(true);
    answer('a', 'b');
    await f.tick(et('12:30'));
    expect((await f.tick(et('14:30'))).reminded).toBe(false);
    expect(reminders(f)).toHaveLength(1);
  });
});

describe('sound and night', () => {
  it('sends without sound in the silent hours and with sound outside them', async () => {
    queue(line('a'));
    const f = fake();
    await f.tick(et('18:40'));
    await f.tick(et('18:55'));
    expect(f.sends.map((s) => s.opts.disable_notification)).toEqual([undefined, true]);
  });
  it('sends nothing while the quiet window holds sends', async () => {
    process.env.ZOE_QUIET = '1';
    queue(line('a'));
    const f = fake();
    expect((await f.tick(et('23:00'))).action).toBe('quiet');
    expect(f.sends).toHaveLength(0);
    expect(existsSync(statePath())).toBe(false);
    expect((await f.tick(et('04:45', 24))).sent).toEqual(['a']);
  });
});

describe('faults', () => {
  it('a blocked send is not recorded as open and waits 15 minutes', async () => {
    queue(line('a'));
    const f = fake();
    f.fail = true;
    await expect(f.tick(et('12:00'))).rejects.toThrow('blocked');
    f.fail = false;
    expect((await f.tick(et('12:14'))).sent).toEqual([]);
    expect((await f.tick(et('12:15'))).sent).toEqual(['a']);
  });
  it('after a failed send nothing else goes out for 15 minutes', async () => {
    queue(line('a', 'safety'), line('b'));
    const f = fake();
    f.fail = true;
    await expect(f.tick(et('12:00'))).rejects.toThrow('blocked');
    f.fail = false;
    await f.tick(et('12:01'));
    await f.tick(et('12:14'));
    expect(f.sends).toHaveLength(0);
    expect((await f.tick(et('12:15'))).sent).toEqual(['a', 'b']);
  });
  it('a broken state file stops the tick instead of asking again', async () => {
    queue(line('a'));
    writeFileSync(statePath(), '{"open":');
    const f = fake();
    await expect(f.tick(et('12:00'))).rejects.toThrow();
    expect(f.sends).toHaveLength(0);
  });
  it('answers that vanish do not cause answered questions to be asked again', async () => {
    queue(line('a'));
    answer('a');
    const f = fake();
    await f.tick(et('12:00'));
    rmSync(join(home, 'answers.jsonl'));
    expect((await f.tick(et('12:01'))).action).toBe('answers-unread');
    expect(f.sends).toHaveLength(0);
  });
  it('an answer row lost from the file does not bring the question back', async () => {
    queue(line('a'), line('b'));
    answer('a', 'b');
    const f = fake();
    await f.tick(et('12:00'));
    answer('b');
    await f.tick(et('12:01'));
    expect(f.sends).toHaveLength(0);
  });
  it('a question that never sends does not hold up the others or the reminder', async () => {
    queue(line('bad', 'safety'), line('a'));
    const f = fake();
    f.refuse = 'What bad';
    await expect(f.tick(et('12:00'))).rejects.toThrow('blocked');
    await expect(f.tick(et('12:15'))).rejects.toThrow('blocked');
    expect((await f.tick(et('12:30'))).sent).toEqual(['a']);
    expect((await f.tick(et('12:45'))).reminded).toBe(true);
    f.refuse = '';
    expect((await f.tick(et('13:14'))).sent).toEqual([]);
    expect((await f.tick(et('13:15'))).sent).toEqual(['bad']);
  });
  it('stays under the chat breaker: at most 6 sends and edits a pass, the rest on the next', async () => {
    queue(...['a', 'b', 'c', 'd', 'e'].map((q) => line(q)));
    const f = fake();
    await f.tick(et('12:00'));
    f.events.length = 0;
    queue(...['a', 'b', 'c', 'd', 'e'].map((q) => line(q)), ...['v', 'w', 'x', 'y', 'z'].map((q) => line(q, 'safety')));
    await f.tick(et('12:01'));
    expect(f.events).toHaveLength(6);
    await f.tick(et('12:02'));
    expect(f.events).toHaveLength(10);
    expect((await readOpenState()).open.map((o) => o.qid).sort()).toEqual(['v', 'w', 'x', 'y', 'z']);
  });
  it('logs a refused line once, and every send', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    queue(line('a'), line('bad', 'nope'));
    const f = fake();
    await f.tick(et('12:00'));
    await f.tick(et('12:01'));
    expect(err).toHaveBeenCalledTimes(1);
    expect(readFileSync(logPath(), 'utf8').trim().split('\n').map((l) => JSON.parse(l).qid)).toEqual(['a']);
  });
});

describe('zao-question-add', () => {
  const run = (...args: string[]): string =>
    execFileSync(join(__dirname, '../../../../scripts/zao-ops/zao-question-add'), args, { env: { ...process.env, ZOE_HOME: home }, encoding: 'utf8', stdio: 'pipe' });
  it('writes a line the queue accepts, and can withdraw it', () => {
    run('q1', 'blocking', 'What?', 'It "runs"', 'Yes', '--group-safe', 'Now', 'Later');
    expect(parseQueue(readFileSync(queuePath(), 'utf8'), {}).questions[0]).toMatchObject({ qid: 'q1', onYes: 'It "runs"', options: ['Now', 'Later'] });
    run('--withdraw', 'q1');
    expect(parseQueue(readFileSync(queuePath(), 'utf8'), {}).questions).toEqual([]);
  });
  it.each(['ord:2', 'task-1', 'research-1', 'rl-seat', 'q-1', 'Task-1'])('refuses the id "%s"', (qid) => {
    expect(() => run(qid, 'blocking', 'What?', 'x', 'Yes', '--group-safe')).toThrow();
    expect(existsSync(queuePath())).toBe(false);
  });
  it('refuses a question that is too long', () => {
    expect(() => run('q1', 'blocking', 'x'.repeat(5000), 'x', 'Yes', '--group-safe')).toThrow();
  });
  it('refuses without the group-safe word', () => {
    expect(() => run('q1', 'blocking', 'What?', 'x', 'Yes')).toThrow();
    expect(existsSync(queuePath())).toBe(false);
  });
});
