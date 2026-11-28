/**
 * ORD-962: Bonfire failures in ZOE must be logged, not swallowed. A silent
 * catch hid a ~3 week Bonfire outage. Each case makes the Bonfire call reject
 * and asserts the caller still resolves (degrades, never blocks) AND writes one
 * named `[zoe/bonfire]` line.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  graphTopicAgeDays: vi.fn(),
  remember: vi.fn(),
  bonfireConfigured: vi.fn(),
  setBonfireId: vi.fn(),
}));

vi.mock('../recall', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../recall')>()),
  graphTopicAgeDays: mocks.graphTopicAgeDays,
  remember: mocks.remember,
  bonfireConfigured: mocks.bonfireConfigured,
}));

vi.mock('../threads', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../threads')>()),
  setBonfireId: mocks.setBonfireId,
}));

import { checkZOLStatus } from '../brief';
import { emitThreadTransition } from '../thread-memory';
import type { OpenThread } from '../threads';

const thread: OpenThread = {
  id: 'th-ord962',
  summary: 'ship the onepager',
  sourceTurn: "I'll ship the onepager today",
  createdAt: '2026-06-04T12:00:00Z',
  dueAt: null,
  status: 'open',
  lastNudgedAt: null,
  nudgeCount: 0,
  snoozeCount: 0,
  snoozeUntil: null,
  bonfireEpisodeId: null,
};

describe('Bonfire failures are logged, not swallowed (ORD-962)', () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    warn.mockRestore();
  });

  it('brief ZOL status degrades to null and logs when the Bonfire recall rejects', async () => {
    mocks.graphTopicAgeDays.mockRejectedValue(new Error('bonfire 502'));
    await expect(checkZOLStatus()).resolves.toBeNull();
    expect(warn).toHaveBeenCalledWith('[zoe/bonfire] brief ZOL recall failed: bonfire 502');
  });

  it('brief ZOL status still works on success and logs nothing', async () => {
    mocks.graphTopicAgeDays.mockResolvedValue(0);
    await expect(checkZOLStatus()).resolves.toBe('ZOL: cast today');
    expect(warn).not.toHaveBeenCalled();
  });

  it('thread emit still resolves ok and logs when stamping the Bonfire id rejects', async () => {
    mocks.bonfireConfigured.mockReturnValue(true);
    mocks.remember.mockResolvedValue({ ok: true, taskId: 'ep-1' });
    mocks.setBonfireId.mockRejectedValue(new Error('threads file locked'));
    await expect(emitThreadTransition(thread, 'open')).resolves.toEqual({ ok: true, episodeId: 'ep-1' });
    expect(warn).toHaveBeenCalledWith(
      '[zoe/bonfire] thread-memory setBonfireId (emit) failed: threads file locked',
    );
  });
});
