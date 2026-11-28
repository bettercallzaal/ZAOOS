import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { checkFleetLiveness, healFleet, fleetConsensus } from '../fleet-health';

let tmp: string;
beforeEach(async () => {
  tmp = join(tmpdir(), 'zoe-fleet-test-' + Math.random().toString(36).slice(2));
  await fs.mkdir(tmp, { recursive: true });
  vi.stubEnv('ZOE_HOME', tmp);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(tmp, { recursive: true, force: true });
});

describe('checkFleetLiveness', () => {
  it('no alerts when all active', async () => {
    expect(await checkFleetLiveness(['a', 'b'], async () => true)).toEqual([]);
  });
  it('alerts the down units', async () => {
    const a = await checkFleetLiveness(['a', 'b'], async (u) => u === 'a');
    expect(a[0].message).toContain('b');
  });
  it('throwing checker counts as down', async () => {
    const a = await checkFleetLiveness(['x'], async () => {
      throw new Error('boom');
    });
    expect(a).toHaveLength(1);
  });
});

describe('healFleet', () => {
  it('does nothing when all active', async () => {
    const restart = vi.fn();
    const a = await healFleet({ date: '2026-06-30', units: ['a'], isActive: async () => true, restart });
    expect(a).toEqual([]);
    expect(restart).not.toHaveBeenCalled();
  });

  it('restarts a down unit and reports healed when it comes back', async () => {
    let up = false;
    const restart = vi.fn(async () => {
      up = true;
    });
    const a = await healFleet({
      date: '2026-06-30',
      units: ['worker'],
      isActive: async () => up,
      restart,
    });
    expect(restart).toHaveBeenCalledOnce();
    expect(a[0].code).toBe('unit-healed');
  });

  it('reports down when restart fails to revive', async () => {
    const a = await healFleet({
      date: '2026-06-30',
      units: ['worker'],
      isActive: async () => false,
      restart: async () => {},
    });
    expect(a[0].code).toBe('unit-down');
    expect(a[0].message).toContain('did not bring it up');
  });

  it('never restarts zoe-bot (core unit)', async () => {
    const restart = vi.fn();
    const a = await healFleet({ date: '2026-06-30', units: ['zoe-bot'], isActive: async () => false, restart });
    expect(restart).not.toHaveBeenCalled();
    expect(a[0].message).toContain('not auto-restarted');
  });

  it('stops restarting after the cap (crash-loop guard)', async () => {
    const restart = vi.fn(async () => {});
    const run = () =>
      healFleet({ date: '2026-06-30', units: ['worker'], isActive: async () => false, restart });
    for (let i = 0; i < 12; i++) await run();
    expect(restart).toHaveBeenCalledTimes(3); // default cap 3
  });
});

// Backoff and max-retry: lesson from Arca's OpenClaw gateway outage (2026-03-29);
// verified-serving idea adapted from openclaw/openclaw docs (MIT).
// systemctl is mocked at the child_process boundary so the DEFAULT checker and
// restarter (the code that runs on the VPS) are exercised, not only injected fakes.
const sys = vi.hoisted(() => ({
  active: new Map<string, boolean>(),
  restarts: [] as string[],
  bringsUp: new Set<string>(),
}));
vi.mock('node:child_process', () => ({
  exec: (cmd: string, cb: (err: Error | null, out?: { stdout: string; stderr: string }) => void) => {
    const unit = cmd.split(' ').pop() as string;
    if (cmd.includes(' is-active ')) {
      const on = sys.active.get(unit) ?? false;
      // real `systemctl is-active` exits non-zero when inactive
      if (on) cb(null, { stdout: 'active\n', stderr: '' });
      else cb(Object.assign(new Error('inactive'), { stdout: 'inactive\n' }));
      return;
    }
    if (cmd.includes(' restart ')) {
      sys.restarts.push(unit);
      if (sys.bringsUp.has(unit)) sys.active.set(unit, true);
      cb(null, { stdout: '', stderr: '' });
      return;
    }
    cb(new Error(`unexpected command: ${cmd}`));
  },
}));

describe('healFleet backoff, max-retry and verified serving (systemctl mocked)', () => {
  beforeEach(() => {
    sys.active.clear();
    sys.restarts.length = 0;
    sys.bringsUp.clear();
  });
  const tick = (units: string[]) => healFleet({ date: '2026-11-28', units });

  it('a unit that keeps failing is restarted at most RESTART_CAP times, with growing gaps', async () => {
    const restartTicks: number[] = [];
    for (let t = 1; t <= 15; t++) {
      const before = sys.restarts.length;
      await tick(['worker']);
      if (sys.restarts.length > before) restartTicks.push(t);
    }
    expect(sys.restarts).toEqual(['worker', 'worker', 'worker']);
    expect(restartTicks).toEqual([1, 3, 6]); // gaps of 2 then 3 ticks: skip 1, then skip 2
    const gaps = restartTicks.slice(1).map((t, i) => t - restartTicks[i]);
    expect(gaps[1]).toBeGreaterThan(gaps[0]);
  });

  it('sends exactly one cap alert, then stays quiet while the unit is still down', async () => {
    const all: string[] = [];
    for (let t = 0; t < 20; t++) all.push(...(await tick(['worker'])).map((a) => a.message));
    const capAlerts = all.filter((m) => m.includes('restart cap'));
    expect(capAlerts).toHaveLength(1);
    expect(capAlerts[0]).toContain('worker');
    expect(capAlerts[0]).toContain('3/3');
    const last = await tick(['worker']);
    expect(last).toEqual([]);
  });

  it('recovery resets the counter, the backoff and the cap alert', async () => {
    for (let t = 0; t < 10; t++) await tick(['worker']); // capped
    expect(sys.restarts).toHaveLength(3);
    sys.active.set('worker', true);
    expect(await tick(['worker'])).toEqual([]); // seen active: state cleared
    sys.active.set('worker', false);
    await tick(['worker']);
    expect(sys.restarts).toHaveLength(4); // restarted again at once, no backoff left over
    for (let t = 0; t < 10; t++) await tick(['worker']);
    expect(sys.restarts).toHaveLength(6); // a fresh cap of 3
  });

  it('labels an is-active-only restart as not verified serving', async () => {
    sys.bringsUp.add('worker');
    const a = await tick(['worker']);
    expect(a).toHaveLength(1);
    expect(a[0].code).toBe('unit-healed');
    expect(a[0].message).toContain('restarted, not verified serving');
    expect(a[0].message).not.toContain('now active');
  });

  it('uses a serving probe when one is given', async () => {
    sys.bringsUp.add('worker');
    const ok = await healFleet({ date: '2026-11-28', units: ['worker'], isServing: async () => true });
    expect(ok[0].message).toContain('verified serving');
    expect(ok[0].message).not.toContain('not verified');
  });

  it('a failing serving probe is reported as down, not healed', async () => {
    sys.bringsUp.add('worker');
    const a = await healFleet({ date: '2026-11-28', units: ['worker'], isServing: async () => false });
    expect(a[0].code).toBe('unit-down');
    expect(a[0].message).toContain('serving probe FAILED');
  });

  it('still honours NO_HEAL: zoe-bot is never restarted, on any tick', async () => {
    for (let t = 0; t < 5; t++) {
      const a = await tick(['zoe-bot']);
      expect(a[0].message).toContain('not auto-restarted');
    }
    expect(sys.restarts).toEqual([]);
  });
});

describe('fleetConsensus', () => {
  it('returns all-up consensus when all units active', async () => {
    const consensus = await fleetConsensus(['zoe-bot', 'farscout', 'zaostock-bot'], async () => true);
    expect(consensus).toBe('FLEET: 3/3 up (zoe-bot, farscout, zaostock-bot)');
  });

  it('reports down units in consensus', async () => {
    const checker = async (u: string) => u !== 'farscout';
    const consensus = await fleetConsensus(['zoe-bot', 'farscout', 'zaostock-bot'], checker);
    expect(consensus).toContain('FLEET: 2/3 up');
    expect(consensus).toContain('DOWN: farscout');
  });

  it('reports empty units gracefully', async () => {
    const consensus = await fleetConsensus([], async () => true);
    expect(consensus).toBe('FLEET: 0/0 up ()');
  });

  it('handles checker errors as down', async () => {
    const checker = async () => {
      throw new Error('check failed');
    };
    const consensus = await fleetConsensus(['worker'], checker);
    expect(consensus).toContain('DOWN: worker');
  });

  it('reports multiple down units', async () => {
    const checker = async (u: string) => !u.includes('down');
    const consensus = await fleetConsensus(['up-a', 'down-b', 'down-c', 'up-d'], checker);
    expect(consensus).toContain('FLEET: 2/4 up');
    expect(consensus).toContain('DOWN: down-b, down-c');
  });
});

describe('FLEET_UNITS default', () => {
  it('does not contain the retired farscout unit (stopped 2026-11-07, doc 882)', async () => {
    vi.stubEnv('ZOE_FLEET_UNITS', '');
    vi.resetModules();
    const { FLEET_UNITS } = await import('../fleet-health');
    expect(FLEET_UNITS).not.toContain('farscout');
    expect(FLEET_UNITS).toEqual(['zoe-bot', 'zao-devz-stack', 'cowork-agent', 'zaostock-bot']);
  });
});
