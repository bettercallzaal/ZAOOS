import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';

// The tests get a temporary home folder. Without this, any test that did not set
// ZOE_HOME itself wrote to ~/.zao/zoe, the folder the live bot reads: on the
// server, test decisions ended up in the bot's own decisions file.
//
// This must happen here and not in a setup file: many modules work out their
// paths when they are imported, and test workers copy this environment on start.
// HOME (USERPROFILE on Windows) is moved as well as ZOE_HOME, because some
// modules use homedir() directly. src/test-setup/real-path-guard.ts then fails
// any test that still writes to a real path.
process.env.BOT_TEST_REAL_HOME ??= homedir();
process.env.BOT_TEST_REAL_PATHS ??= JSON.stringify(
  ['ZOE_HOME', 'VAULT_DIR', 'COCKPIT_HOME', 'ZOL_WIKI_HOME'].map((k) => process.env[k]).filter(Boolean),
);
const testHome = mkdtempSync(join(tmpdir(), 'bot-test-home-'));
const zoeHome = join(testHome, '.zao', 'zoe');
mkdirSync(zoeHome, { recursive: true });
process.env.HOME = testHome;
process.env.USERPROFILE = testHome;
process.env.ZOE_HOME = zoeHome;
for (const k of ['VAULT_DIR', 'COCKPIT_HOME', 'ZOL_WIKI_HOME']) delete process.env[k];
process.on('exit', () => {
  try {
    rmSync(testHome, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    // A leftover temporary folder must not change the test result.
  }
});

// Bot is a standalone package (no npm workspace), so it needs its own vitest
// runner. Node environment — these are server/bot unit tests, no DOM.
//
// Suites that historically used Node's built-in `node:test` runner were
// migrated to import `test` from vitest (they keep using `node:assert/strict`,
// which works fine inside vitest), so vitest now collects the whole suite.
export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    setupFiles: ['./src/test-setup/real-path-guard.ts'],
    include: ['src/**/*.test.ts'],
  },
});
