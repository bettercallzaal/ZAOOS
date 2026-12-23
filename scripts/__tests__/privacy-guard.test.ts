/**
 * Runs test_privacy_guard.py inside `npm test`: no workflow runs the python
 * suites here (see pii-scan-merge.test.ts), and a test nobody runs proves nothing.
 */
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

it('privacy-guard stops private words and fails when it cannot check', () => {
  const r = spawnSync('python3', [resolve(__dirname, 'test_privacy_guard.py')], { encoding: 'utf8', timeout: 110_000 });
  expect(r.status, r.stderr).toBe(0);
  const ran = /Ran (\d+) tests/.exec(r.stderr);
  expect(Number(ran?.[1])).toBeGreaterThanOrEqual(17);
}, 120_000);
