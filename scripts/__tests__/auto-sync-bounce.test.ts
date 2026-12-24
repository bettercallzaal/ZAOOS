/**
 * bounce_if_changed in infra/portal/bin/auto-sync.sh (ORD-2541). The function is
 * cut out of the script and run with stand-ins for tmux, pkill and log, so no
 * process is touched.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = readFileSync(join(__dirname, '../../infra/portal/bin/auto-sync.sh'), 'utf8').replace(
  /\r\n/g,
  '\n',
);
const fn = script.match(/^bounce_if_changed\(\) \{\n[\s\S]*?\n\}\n/m)?.[0];

// Two bots, each in its own folder, both in a file called bot.mjs.
const harness = `
HASH_DIR=hashes
file_hash() { [ -f "$1" ] && sha256sum "$1" | awk '{print $1}'; }
tmux() { echo "KILL $3"; }
pkill() { :; }
log() { :; }
${fn}
bounce_if_changed one one/bot.mjs x
bounce_if_changed two two/bot.mjs x
`;

let dir: string;
const put = (name: string, text: string) => writeFileSync(join(dir, name, 'bot.mjs'), text);
const run = () =>
  execFileSync('bash', ['-s'], { cwd: dir, input: harness, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bounce-'));
  for (const name of ['one', 'two', 'hashes']) mkdirSync(join(dir, name));
  put('one', 'first bot');
  put('two', 'second bot');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('bounce_if_changed', () => {
  it('is found in the script', () => expect(fn).toBeTruthy());

  it('restarts neither bot when nothing changed, however often it runs', () => {
    run();
    expect(run()).toEqual([]);
    expect(run()).toEqual([]);
  });

  it('restarts only the bot whose file changed, once', () => {
    run();
    put('two', 'second bot, changed');
    expect(run()).toEqual(['KILL two']);
    expect(run()).toEqual([]);
  });
});
