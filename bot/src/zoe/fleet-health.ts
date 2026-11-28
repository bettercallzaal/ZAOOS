/**
 * fleet-health.ts - process/unit liveness + SELF-HEAL for the watcher.
 * watcher.ts checks dispatch cost/quality; this checks the fleet is RUNNING and
 * now auto-restarts what died (the agentic upgrade: detect -> heal, not just ping).
 *
 * Safe: restarts back off exponentially per unit and stop at a cap until the unit
 * recovers (crash-loop guard), and NEVER restart zoe-bot itself (that would kill the process running this). Runs on the VPS.
 */
import { promisify } from 'node:util';
import { exec as execCb } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import type { WatcherAlert } from './watcher';

const exec = promisify(execCb);

// farscout is NOT listed: retired and stopped by Zaal on 2026-11-07 (doc 882); it must never be self-healed.
export const FLEET_UNITS = (
  process.env.ZOE_FLEET_UNITS || 'zoe-bot,zao-devz-stack,cowork-agent,zaostock-bot'
)
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

/** Never auto-restart these (restarting zoe-bot from inside zoe-bot = suicide). */
export const NO_HEAL = new Set(['zoe-bot']);
const RESTART_CAP = Math.max(1, Number(process.env.ZOE_HEAL_CAP ?? 3));
const HEAL_COUNT = (): string =>
  join(process.env.ZOE_HOME || join(homedir(), '.zao', 'zoe'), 'heal-count.json');

export type UnitChecker = (unit: string) => Promise<boolean>;
export type UnitRestarter = (unit: string) => Promise<void>;

const defaultIsActive: UnitChecker = async (unit) => {
  try {
    const { stdout } = await exec(`systemctl --user is-active ${unit}`);
    return stdout.trim() === 'active';
  } catch {
    return false;
  }
};

const defaultRestart: UnitRestarter = async (unit) => {
  await exec(`systemctl --user restart ${unit}`);
};

/** Pure check: which expected units are down. */
export async function checkFleetLiveness(
  units: string[] = FLEET_UNITS,
  isActive: UnitChecker = defaultIsActive,
): Promise<WatcherAlert[]> {
  const down: string[] = [];
  for (const u of units) {
    let active = false;
    try {
      active = await isActive(u);
    } catch {
      active = false;
    }
    if (!active) down.push(u);
  }
  if (down.length === 0) return [];
  return [
    {
      level: 'warn',
      code: 'unit-down',
      message: `fleet unit(s) DOWN: ${down.join(', ')} - check systemctl --user`,
    },
  ];
}

// Backoff and max-retry: lesson from Arca's OpenClaw gateway outage (2026-03-29);
// verified-serving idea adapted from openclaw/openclaw docs (MIT).
// Arca's incident write-up (arcabotai/openclaw-gateway-incident-2026-03-29) names a
// "watchdog kill loop" with "No backoff or max-retry logic"; OpenClaw's restart
// docs note that "A loaded service or a running PID alone does not prove that the
// Gateway is serving." Re-implemented here as ideas, no code copied.
//
// Per unit, held in heal-count.json until the unit is next seen active:
//   attempts   - restarts since it was last seen active (capped at RESTART_CAP)
//   wait       - ticks still to skip before the next restart (1, 2, 4 ... after
//                restart 1, 2, 3 ...), one tick = one healFleet call
//   capAlerted - the one cap alert has been sent; stay quiet until recovery
interface UnitHealState {
  attempts: number;
  wait: number;
  capAlerted: boolean;
}
type HealState = Record<string, UnitHealState>;

async function readHealState(): Promise<HealState> {
  try {
    const c = JSON.parse(await fs.readFile(HEAL_COUNT(), 'utf8')) as { units?: HealState };
    // The pre-backoff file ({date, counts}) has no `units`: start clean.
    return c && typeof c.units === 'object' && c.units ? c.units : {};
  } catch {
    return {};
  }
}

async function writeHealState(date: string, units: HealState): Promise<void> {
  await fs.mkdir(join(HEAL_COUNT(), '..'), { recursive: true });
  await fs.writeFile(HEAL_COUNT(), JSON.stringify({ version: 2, date, units }));
}

/** Ticks to skip after the Nth restart: 1, 2, 4, 8 ... */
export function backoffTicks(attempts: number): number {
  return 2 ** Math.max(0, attempts - 1);
}

/**
 * Detect + heal: restart down units with per-unit exponential backoff, stop at
 * RESTART_CAP restarts (one alert, then quiet until the unit recovers), and
 * report what came back. A restart only counts as verified serving when an
 * `isServing` probe is supplied and passes; otherwise `is-active` is all we
 * know, and the outcome says "restarted, not verified serving".
 */
export async function healFleet(opts: {
  date: string;
  units?: string[];
  isActive?: UnitChecker;
  restart?: UnitRestarter;
  /** Optional real serving probe per unit. None exists today, so none is defaulted. */
  isServing?: UnitChecker;
}): Promise<WatcherAlert[]> {
  const units = opts.units ?? FLEET_UNITS;
  const isActive = opts.isActive ?? defaultIsActive;
  const restart = opts.restart ?? defaultRestart;
  const state = await readHealState();
  const alerts: WatcherAlert[] = [];
  let mutated = false;

  for (const u of units) {
    let active = false;
    try {
      active = await isActive(u);
    } catch {
      active = false;
    }
    if (active) {
      // Recovery resets the counter, the backoff and the cap alert.
      if (state[u]) {
        delete state[u];
        mutated = true;
      }
      continue;
    }

    if (NO_HEAL.has(u)) {
      alerts.push({ level: 'warn', code: 'unit-down', message: `${u} DOWN (not auto-restarted - core unit)` });
      continue;
    }

    const s: UnitHealState = state[u] ?? { attempts: 0, wait: 0, capAlerted: false };
    state[u] = s;

    if (s.attempts >= RESTART_CAP) {
      if (!s.capAlerted) {
        s.capAlerted = true;
        mutated = true;
        alerts.push({
          level: 'warn',
          code: 'unit-down',
          message: `${u} DOWN + hit restart cap (${s.attempts}/${RESTART_CAP} restarts) - stopped auto-restarting until it is seen active, needs a look`,
        });
      }
      continue;
    }

    if (s.wait > 0) {
      s.wait -= 1;
      mutated = true;
      alerts.push({
        level: 'warn',
        code: 'unit-down',
        message: `${u} DOWN - backing off after restart ${s.attempts}/${RESTART_CAP}, next try in ${s.wait + 1} tick(s)`,
      });
      continue;
    }

    s.attempts += 1;
    s.wait = backoffTicks(s.attempts);
    mutated = true;
    try {
      await restart(u);
    } catch {
      /* fall through to the re-check */
    }
    let up = false;
    try {
      up = await isActive(u);
    } catch {
      up = false;
    }
    if (!up) {
      alerts.push({
        level: 'warn',
        code: 'unit-down',
        message: `${u} DOWN - restart attempt ${s.attempts}/${RESTART_CAP} did not bring it up`,
      });
      continue;
    }
    let serving: boolean | null = null;
    if (opts.isServing) {
      try {
        serving = await opts.isServing(u);
      } catch {
        serving = false;
      }
    }
    if (serving === true) {
      alerts.push({
        level: 'info',
        code: 'unit-healed',
        message: `${u} was down - auto-restarted, active and verified serving (restart ${s.attempts}/${RESTART_CAP})`,
      });
    } else if (serving === false) {
      alerts.push({
        level: 'warn',
        code: 'unit-down',
        message: `${u} restarted and active, but the serving probe FAILED (restart ${s.attempts}/${RESTART_CAP})`,
      });
    } else {
      console.log(`[zoe/fleet-health] ${u}: restarted, not verified serving (is-active only)`);
      alerts.push({
        level: 'info',
        code: 'unit-healed',
        message: `${u} was down - restarted, not verified serving (systemctl is-active says active; restart ${s.attempts}/${RESTART_CAP})`,
      });
    }
  }

  if (mutated) await writeHealState(opts.date, state);
  return alerts;
}

/**
 * Proactive fleet consensus: one-line summary of fleet state.
 * Returns "FLEET: N/M up (names)" or "FLEET: N/M up - [DOWN: names]" with counts.
 * Used in morning brief for at-a-glance fleet health.
 */
export async function fleetConsensus(
  units: string[] = FLEET_UNITS,
  isActive: UnitChecker = defaultIsActive,
): Promise<string> {
  const total = units.length;
  const down: string[] = [];

  for (const u of units) {
    let active = false;
    try {
      active = await isActive(u);
    } catch {
      active = false;
    }
    if (!active) down.push(u);
  }

  const up = total - down.length;
  if (down.length === 0) {
    return `FLEET: ${up}/${total} up (${units.join(', ')})`;
  }
  return `FLEET: ${up}/${total} up - DOWN: ${down.join(', ')}`;
}
