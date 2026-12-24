import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  answerReceipt,
  isOpenQuestion,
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
/** Run a tick every minute, both ends included. */
const run = async (f: Fake, from: string, to: string): Promise<string[]> => {
  const sent: string[] = [];
  for (let t = et(from).getTime(); t <= et(to).getTime(); t += 60_000) sent.push(...(await f.tick(new Date(t))).sent);
  return sent;
};
/** Answered long before the pass, so he is not tapping now. */
const answer = (...qids: string[]): void =>
  writeFileSync(join(home, 'answers.jsonl'), qids.map((qid) => `${JSON.stringify({ qid, value: 'yes', sender: 'zaalbotz-btn', scope: 'g', ts: et('11:00').toISOString() })}\n`).join(''));

interface Fake {
  sends: { id: number; text: string; opts: Record<string, unknown> }[];
  closed: number[];
  /** messageId -> qid, as recorded for replies. */
  links: Record<number, string>;
  /** When each send and edit was made, taps included, as the chat breaker sees them. */
  calls: number[];
  asked: boolean[];
  events: string[];
  fail: boolean;
  failClose: boolean;
  /** Fail only a message with this text in it. */
  refuse: string;
  tick: (at: Date) => ReturnType<typeof runOpenQuestionsTick>;
}

function fake(): Fake {
  let id = 100;
  const f: Fake = {
    sends: [],
    closed: [],
    links: {},
    calls: [],
    asked: [],
    events: [],
    fail: false,
    failClose: false,
    refuse: '',
    tick: (at) => {
      const deps: OpenQuestionsDeps = {
        chatId: -1001234567890,
        now: () => at,
        send: async (text, opts, asked) => {
          f.asked.push(asked);
          f.calls.push(at.getTime());
          if (f.fail || (f.refuse && text.includes(f.refuse))) throw new Error('blocked');
          f.sends.push({ id: ++id, text, opts });
          f.events.push(`send ${id}`);
          return id;
        },
        close: async (mid) => {
          f.calls.push(at.getTime());
          if (f.failClose) throw new Error('cannot edit');
          f.closed.push(mid);
          f.events.push(`close ${mid}`);
        },
        link: async (mid, qid) => {
          f.links[mid] = qid;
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
  process.env.ZOE_OPEN_QUESTIONS = '1';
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

  it('a bad maximum falls back to 5', () => {
    for (const v of ['0', '-1', '6', '99', 'x', '2.5']) expect(maxOpen({ ZOE_OPEN_QUESTIONS_MAX: v })).toBe(5);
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
    expect((await f.tick(et('12:00'))).sent).toEqual(['top', 'a', 'b', 'c']);
    expect(await run(f, '12:01', '12:03')).toEqual(['d']);
    expect(f.sends[0].text).toBe('Grill: 5 open, 2 more after these\nQuestion 1 of 5\nWhat top\n\nIf yes: Yes top\nMy pick: Yes.');
    expect(f.sends[4].text).toContain('Question 5 of 5');
    const kb = (f.sends[0].opts.reply_markup as { inline_keyboard: { callback_data: string }[][] }).inline_keyboard;
    expect(parseQuestionCallback(kb[0][0].callback_data)).toMatchObject({ qid: 'top', value: 'yes', isType: false });
    expect(parseQuestionCallback(kb[1][0].callback_data)?.isType).toBe(true);
    expect(await run(f, '12:04', '12:08')).toEqual([]);
  });
  it('sends fewer when there are fewer, and nothing for an empty queue', async () => {
    const f = fake();
    await f.tick(et('12:00'));
    expect(f.sends).toHaveLength(0);
    queue(line('a'), line('b'));
    await f.tick(et('12:01'));
    expect(f.sends.map((s) => s.text.split('\n')[1])).toEqual(['Question 1 of 2', 'Question 2 of 2']);
  });
  it('refills the free number after a tap and never asks an answered question', async () => {
    queue(...['a', 'b', 'c', 'd', 'e', 'f', 'old'].map((q) => line(q)));
    answer('old');
    const f = fake();
    await run(f, '12:00', '12:03');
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
    const r = await f.tick(et('12:02'));
    expect(r).toMatchObject({ displaced: ['b'], sent: ['urgent'] });
    expect(f.events).toEqual(['close 102', 'send 103']);
    answer('urgent');
    expect((await f.tick(et('12:04'))).sent).toEqual(['b']); // it came back from the queue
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
    expect(reminders(f)[0]).toBe('Reminder: 2 questions are open. Start with this one: https://t.me/c/1234567890/101\nTo type an answer, reply to the question itself, not to this message.');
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

describe('the chat breaker', () => {
  /** The most sends and edits in any 60 seconds. */
  const worst = (calls: number[]): number => Math.max(...calls.map((t) => calls.filter((x) => x > t - 60_000 && x <= t).length));
  const row = (qid: string, at: number, sender = 'zaalbotz-btn'): string => `${JSON.stringify({ qid, value: 'yes', sender, scope: 'g', ts: new Date(at).toISOString() })}\n`;

  it.each([['zaalbotz-btn', 0], ['zaalbotz-btn', 5], ['zaalbotz-btn', 50], ['reply-thread', 5], ['reply-thread', 50]])(
    'answers by %s %i seconds after each pass, for every open question, never pass 8 in a minute',
    async (sender, delay) => {
      queue(...Array.from({ length: 30 }, (_, i) => line(`k${i}`)));
      const f = fake();
      let rows = '';
      for (let m = 0; m < 40; m++) {
        const t = et('12:00').getTime() + m * 60_000;
        await f.tick(new Date(t));
        for (const o of (await readOpenState()).open) {
          rows += row(o.qid, t + delay * 1000, sender);
          f.calls.push(t + delay * 1000); // the edit after a tap, or the thank-you after a reply
        }
        writeFileSync(join(home, 'answers.jsonl'), rows);
      }
      expect(worst(f.calls)).toBeLessThanOrEqual(8);
      expect(f.sends.length).toBeGreaterThanOrEqual(30); // slower, but nothing is stuck
    },
  );
  it('five quick taps right after the set is full stay under it, and so does a swap of the whole set', async () => {
    queue(...['a', 'b', 'c', 'd', 'e'].map((q) => line(q)));
    const f = fake();
    await run(f, '12:00', '12:02');
    expect((await readOpenState()).open).toHaveLength(5);
    for (let i = 0; i < 5; i++) f.calls.push(et('12:02').getTime() + 5000 + i * 1000);
    expect(worst(f.calls)).toBeLessThanOrEqual(8);
    const g = fake();
    f.calls.length = 0;
    queue(...['a', 'b', 'c', 'd', 'e'].map((q) => line(q)), ...['v', 'w', 'x', 'y', 'z'].map((q) => line(q, 'safety')));
    await run(g, '12:10', '12:20');
    expect((await readOpenState()).open.map((o) => o.qid).sort()).toEqual(['v', 'w', 'x', 'y', 'z']);
    expect(worst(g.calls)).toBeLessThanOrEqual(3); // 5 more stay free for the 5 open questions
  });
  it.each([60, 55])('five late taps, a pass, and quick taps on the new ones stay under it (passes %i seconds apart)', async (step) => {
    queue(...Array.from({ length: 30 }, (_, i) => line(`k${i}`)));
    const f = fake();
    await run(f, '12:00', '12:10');
    let rows = '';
    for (let n = 0; n < 6; n++) {
      const t = et('12:12').getTime() + n * step * 1000;
      const seen = new Set(rows.split('\n').filter(Boolean).map((l) => JSON.parse(l).qid));
      const tapAll = async (at: number): Promise<void> => {
        for (const o of (await readOpenState()).open.filter((x) => !seen.has(x.qid))) {
          rows += row(o.qid, at);
          f.calls.push(at);
          seen.add(o.qid);
        }
        writeFileSync(join(home, 'answers.jsonl'), rows);
      };
      if (n === 0) await tapAll(t - 5000);
      await f.tick(new Date(t));
      await tapAll(t + 3000);
    }
    expect(worst(f.calls)).toBeLessThanOrEqual(8);
  });
  it.each(['zaalbotz-btn', 'reply-thread'].flatMap((w) => [1, 3, 7, 10, 20, 45, 90].map((n) => [w, n] as const)))(
    'he answers by %s every %i seconds with a pass right after each: still never over 8 in a minute, and nothing is stuck',
    async (sender, every) => {
      queue(...Array.from({ length: 40 }, (_, i) => line(`k${i}`)));
      const f = fake();
      const start = et('12:00').getTime();
      let rows = '';
      for (let sec = 0; sec < 1800; sec++) {
        const t = start + sec * 1000;
        if (sec % 60 === 0) await f.tick(new Date(t));
        if (sec < 200 || sec % every) continue;
        const o = (await readOpenState()).open[0];
        if (!o) continue;
        rows += row(o.qid, t, sender);
        writeFileSync(join(home, 'answers.jsonl'), rows);
        f.calls.push(t);
        await f.tick(new Date(t));
      }
      expect(worst(f.calls)).toBeLessThanOrEqual(8);
      expect(f.sends.length).toBeGreaterThanOrEqual(every === 90 ? 20 : 35);
    },
  );
  it('a set of five still gets its reminder', async () => {
    queue(...['a', 'b', 'c', 'd', 'e'].map((q) => line(q)));
    const f = fake();
    await run(f, '12:00', '12:20');
    expect(f.sends.filter((x) => x.text.startsWith('Reminder'))).toHaveLength(1);
  });
});

describe('answers in words', () => {
  const typed = (qid: string): void => writeFileSync(join(home, 'answers.jsonl'), `${JSON.stringify({ qid, value: 'yes, after Friday', sender: 'reply-thread', scope: 'g', ts: et('12:03').toISOString() })}\n`);
  it('every question is recorded for replies, and again when the record was lost', async () => {
    queue(line('a'), line('b'));
    const f = fake();
    await f.tick(et('12:00'));
    expect(f.links).toEqual({ 101: 'a', 102: 'b' });
    f.links = {};
    await f.tick(et('12:01'));
    expect(f.links).toEqual({ 101: 'a', 102: 'b' });
  });
  it('a reply to the reminder counts only when one question is open', async () => {
    queue(line('a'), line('b'));
    const f = fake();
    await run(f, '12:00', '12:15');
    expect(f.sends.at(-1)?.text).toContain('reply to the question itself');
    expect(f.links[103]).toBeUndefined();
    answer('a');
    await run(f, '12:16', '12:31');
    expect(f.sends.at(-1)?.text).toBe('Reminder: 1 question is open: https://t.me/c/1234567890/102');
    expect(f.links[104]).toBe('b');
  });
  it('the buttons come off a question answered in words, and a tapped one is left alone', async () => {
    queue(line('a'));
    const f = fake();
    await f.tick(et('12:00'));
    typed('a');
    await f.tick(et('12:04'));
    expect(f.closed).toEqual([101]);
    await f.tick(et('12:05'));
    expect(f.closed).toEqual([101]);
    queue(line('b'));
    await f.tick(et('12:10'));
    answer('b');
    await f.tick(et('12:11'));
    expect(f.closed).toEqual([101]);
  });
  it('an answered question that cannot be closed does not hold up the next one', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    queue(line('a'));
    const f = fake();
    await f.tick(et('12:00'));
    typed('a');
    queue(line('a'), line('b'));
    f.failClose = true;
    expect(await run(f, '12:04', '12:10')).toEqual(['b']);
    expect((await readOpenState()).closing).toEqual([]);
  });
  it('a question knows its own message, and an unreadable state counts as open', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await isOpenQuestion('a', 101)).toBe(false);
    queue(line('a'));
    await fake().tick(et('12:00'));
    expect(await isOpenQuestion('a', 101)).toBe(true);
    expect(await isOpenQuestion('a', 7)).toBe(false);
    expect(await isOpenQuestion('b', 101)).toBe(false);
    writeFileSync(statePath(), '{');
    expect(await isOpenQuestion('a', 101)).toBe(true);
  });
});

describe('the count', () => {
  it('every question says how many are open and how many wait behind them, at send time', async () => {
    queue(...['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((q) => line(q)));
    const f = fake();
    await run(f, '12:00', '12:03');
    expect(f.sends[0].text.split('\n').slice(0, 2)).toEqual(['Grill: 5 open, 2 more after these', 'Question 1 of 5']);
    answer('a');
    await run(f, '12:04', '12:06');
    expect(f.sends.at(-1)?.text.split('\n').slice(0, 2)).toEqual(['Grill: 5 open, 1 more after these', 'Question 1 of 5']);
    answer('a', 'b');
    await run(f, '12:07', '12:10');
    expect(f.sends.at(-1)?.text).toContain('Grill: 5 open, no more after these');
  });
  it('the receipt counts the open and the waiting ones, and says when the answer is not in the file', async () => {
    queue(...['a', 'b', 'c'].map((q) => line(q)));
    expect(await answerReceipt('a')).toEqual({ saved: false, text: 'Not saved. Please try again.' });
    answer('a');
    expect(await answerReceipt('a')).toEqual({ saved: true, text: 'Saved. 2 left.' });
  });
});

describe('the night hold while he is tapping', () => {
  const tapAt = (qid: string, hhmm: string): void =>
    writeFileSync(join(home, 'answers.jsonl'), `${JSON.stringify({ qid, value: 'yes', sender: 'zaalbotz-btn', scope: 'g', ts: et(hhmm).toISOString() })}\n`);
  const start = async (): Promise<Fake> => {
    process.env.ZOE_QUIET = '1';
    queue(...['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((q) => line(q)));
    const f = fake();
    await run(f, '20:00', '20:03');
    expect(f.sends).toHaveLength(5);
    return f;
  };
  it('a tap brings the next question, without sound and as a reply to him', async () => {
    const f = await start();
    tapAt('a', '21:45'); // outside the silent hours, inside the hold
    expect((await f.tick(et('21:45'))).sent).toEqual(['f']);
    expect(f.sends.at(-1)?.opts.disable_notification).toBe(true);
    expect(f.asked.at(-1)).toBe(true);
    expect(f.asked[0]).toBe(false);
  });
  it('no tap, or one from long ago: nothing goes out', async () => {
    const f = await start();
    const before = f.calls.length;
    expect((await f.tick(et('21:45'))).action).toBe('quiet');
    tapAt('a', '21:20');
    expect((await f.tick(et('21:45'))).action).toBe('quiet');
    expect(f.calls).toHaveLength(before);
  });
  it('fifteen minutes after the last tap it is quiet again, and no reminder goes out before that', async () => {
    const f = await start();
    tapAt('a', '21:45');
    await run(f, '21:45', '23:30');
    expect(f.sends).toHaveLength(6);
    expect((await f.tick(et('21:59'))).action).toBe('ok');
    expect((await f.tick(et('22:00'))).action).toBe('quiet');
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
