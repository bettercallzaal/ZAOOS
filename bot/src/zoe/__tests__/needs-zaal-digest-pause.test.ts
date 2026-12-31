import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A board card the digest treats as a decision, so it would get a verdict card.
vi.mock('../../cockpit/adapters', () => ({
  COCKPIT_TASK_LIMIT: 200,
  readCockpitTasks: vi.fn(async () => [
    { id: 'card-1234-5678', title: '[decision] Pick the venue', status: 'todo', priority: 1, due: null, notes: null, next_owner: null },
  ]),
}));

import { readCockpitTasks } from '../../cockpit/adapters';

import { runNeedsZaalDigest } from '../needs-zaal-digest';
import { setGrillPaused } from '../grill-pause';

// dreamnet-54's review of #3793: the 08:00 and 20:00 digest sends "for the
// grill" questions with verdict buttons and never read the Stop grill pause.

let dir: string;
const refresh = async () => ({ state: 'FRESH' as const, behind: 0, ahead: 0, dirty: false, pulled: 0, headCommittedAt: new Date('2026-10-08T00:00:00Z'), reason: '' });

beforeEach(async () => {
  dir = await fs.mkdtemp(join(tmpdir(), 'nzd-pause-'));
  await fs.mkdir(join(dir, 'handoffs', 'status'), { recursive: true });
  await fs.writeFile(join(dir, 'handoffs', 'status', 'lane-a.md'), '# lane-a\n\n## for the grill\n\n- Should the lane ship the widget? Recommended: yes\n');
  process.env.ZOE_GRILL_PAUSE_PATH = join(dir, 'grill-pause.json');
});
afterEach(async () => {
  delete process.env.ZOE_GRILL_STOP;
  delete process.env.ZOE_GRILL_PAUSE_PATH;
  await fs.rm(dir, { recursive: true, force: true });
});

async function run(state: 'FRESH' | 'STALE' | 'UNKNOWN' = 'FRESH', defer = false) {
  const sent: { text: string; options?: { reply_markup?: { inline_keyboard: { callback_data: string }[][] } } }[] = [];
  const botApi = { sendMessage: async (_c: number, text: string, options?: never) => { sent.push({ text, options }); return defer ? { zoeSendBudget: 'deferred' } : { message_id: sent.length }; } };
  const r = await runNeedsZaalDigest({ botApi, zaalTgId: 1, timeSlot: 'morning', vaultDir: dir, now: new Date('2026-10-08T12:00:00Z'), refresh: async () => ({ ...await refresh(), state }) });
  return { r, sent };
}

describe('needs-zaal digest and the Stop grill pause', () => {
  it.each(['STALE', 'UNKNOWN'] as const)('withholds %s questions without hiding fresh board decisions', async state => {
    const { r, sent } = await run(state);
    expect(r.laneCount).toBeNull();
    expect(sent[0].text).not.toMatch(/ship the widget|All clear/i);
    expect(sent[0].text).toContain('Lane questions unavailable');
    expect(sent[0].text).toContain('Pick the venue');
  });

  it('does not send verdict cards after a budget deferral', async () => {
    const { r, sent } = await run('FRESH', true);
    expect(r.delivered).toBe(false);
    expect(sent).toHaveLength(1);
  });

  it('does not declare all clear when the lane folder is missing', async () => {
    vi.mocked(readCockpitTasks).mockResolvedValueOnce([]);
    await fs.rename(join(dir, 'handoffs'), join(dir, 'missing'));
    const { r, sent } = await run();
    expect(r.laneCount).toBeNull();
    expect(sent[0].text).not.toContain('All clear');
  });

  it('counts a repeated due decision once and preserves distinct IDs with the same title', async () => {
    const [task] = (await readCockpitTasks())!;
    const due = { ...task, due: '2026-10-08T13:00:00Z' };
    vi.mocked(readCockpitTasks).mockResolvedValueOnce([due, due, { ...due, id: 'other' }]);
    const { r, sent } = await run();
    expect(r).toMatchObject({ dueCount: 2, decisionCount: 2, laneCount: 1 });
    expect(sent[0].text).toContain('3 items');
    expect(sent[0].text.match(/Pick the venue/g)).toHaveLength(2);
    expect(sent).toHaveLength(3);
  });

  it('does not treat a capped sample as a complete operational count', async () => {
    await fs.writeFile(join(dir, 'handoffs', 'status', 'lane-a.md'), '');
    const [task] = (await readCockpitTasks())!;
    vi.mocked(readCockpitTasks).mockResolvedValueOnce(
      Array.from({ length: 200 }, (_, i) => ({ ...task, id: String(i), title: 'Routine' })),
    );
    const { sent } = await run();
    expect(sent[0].text).toContain('first 200 board rows');
    expect(sent[0].text).not.toMatch(/All clear|0 items|Tap inline/);
  });

  it('preserves paused deadlines without questions or exact totals on a capped read', async () => {
    process.env.ZOE_GRILL_STOP = '1';
    await setGrillPaused(true);
    const [task] = (await readCockpitTasks())!;
    vi.mocked(readCockpitTasks).mockResolvedValueOnce(Array.from({ length: 200 }, (_, i) => ({
      ...task, id: String(i), due: i ? null : '2026-10-08T13:00:00Z',
    })));
    const { r, sent } = await run();
    expect(r).toMatchObject({ dueCount: null, decisionCount: null });
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toMatch(/\[card 0\] \*\*\[decision\] Pick the venue\*\* \(Due: /);
    expect(sent[0].text).toContain('Question count unavailable');
    expect(sent[0].text).not.toMatch(/Tap inline|200 board decisions/);
  });

  it('paused: a due decision keeps its title and card id but no recommendation or buttons', async () => {
    process.env.ZOE_GRILL_STOP = '1';
    await setGrillPaused(true);
    const [task] = (await readCockpitTasks())!;
    vi.mocked(readCockpitTasks).mockResolvedValueOnce([{ ...task, due: '2026-10-08T13:00:00Z', notes: 'Recommended: the old hall' }]);
    const { sent } = await run();
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toContain('[card card-123] **[decision] Pick the venue** (Due: ');
    expect(sent[0].text).not.toMatch(/Recommended|the old hall|ship the widget/);
  });

  it('a due decision listed once keeps its card id', async () => {
    const [task] = (await readCockpitTasks())!;
    vi.mocked(readCockpitTasks).mockResolvedValueOnce([{ ...task, due: '2026-10-08T13:00:00Z' }]);
    const { sent } = await run();
    expect(sent[0].text).toContain('[card card-123] **[decision] Pick the venue** (Due: ');
    expect(sent[0].text.match(/Pick the venue/g)).toHaveLength(1);
  });

  it.each([false, true])('names a skipped board row and claims no total (grill paused: %s)', async paused => {
    if (paused) {
      process.env.ZOE_GRILL_STOP = '1';
      await setGrillPaused(true);
    }
    await fs.writeFile(join(dir, 'handoffs', 'status', 'lane-a.md'), '');
    vi.mocked(readCockpitTasks).mockImplementationOnce(async onSkipped => {
      onSkipped?.(1);
      return [];
    });
    const { r, sent } = await run();
    expect(r).toMatchObject({ dueCount: null, decisionCount: null });
    expect(sent[0].text).toContain('Skipped 1 malformed board row.');
    expect(sent[0].text).not.toMatch(/All clear|0 items|0 questions/);
  });

  it('counts skipped rows toward the board limit', async () => {
    const [task] = (await readCockpitTasks())!;
    vi.mocked(readCockpitTasks).mockImplementationOnce(async onSkipped => {
      onSkipped?.(1);
      return Array.from({ length: 199 }, (_, i) => ({ ...task, id: String(i), title: 'Routine' }));
    });
    const { sent } = await run();
    expect(sent[0].text).toContain('first 200 board rows');
  });

  it('paused: one overview, no grill questions in it, no verdict cards, a Resume button', async () => {
    process.env.ZOE_GRILL_STOP = '1';
    await setGrillPaused(true);
    const { r, sent } = await run();
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toMatch(/grill paused/i);
    expect(sent[0].text).not.toContain('ship the widget');
    expect(sent[0].text).not.toContain('Pick the venue');
    const data = sent[0].options?.reply_markup?.inline_keyboard.flat().map((b) => b.callback_data) ?? [];
    expect(data).toEqual(['gpause:resume']);
    expect(r).toMatchObject({ grillPaused: true, laneCount: 1 });
  });

  it('flag on, not paused: questions and the verdict card go out as before', async () => {
    process.env.ZOE_GRILL_STOP = '1';
    const { r, sent } = await run();
    expect(sent.length).toBe(2);
    expect(sent[0].text).toContain('ship the widget');
    expect(sent[1].options?.reply_markup?.inline_keyboard.flat().some((b) => b.callback_data.startsWith('bg:'))).toBe(true);
    expect(r.grillPaused).toBe(false);
  });

  it('preserves lane questions without claiming an unavailable board is clear', async () => {
    vi.mocked(readCockpitTasks).mockResolvedValueOnce(null);
    const { r, sent } = await run();
    expect(r).toMatchObject({ dueCount: null, decisionCount: null, laneCount: 1 });
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toContain('Team board unavailable');
    expect(sent[0].text).toContain('ship the widget');
    expect(sent[0].text).not.toContain('All clear');
  });

  it('flag off: a leftover pause file changes nothing', async () => {
    await fs.writeFile(process.env.ZOE_GRILL_PAUSE_PATH!, JSON.stringify({ paused: true }));
    const { sent } = await run();
    expect(sent.length).toBe(2);
    expect(sent[0].text).toContain('ship the widget');
  });
});
