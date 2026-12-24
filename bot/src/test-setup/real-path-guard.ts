/**
 * Test setup: a test that writes to a real path fails.
 *
 * vitest.config.ts gives the tests a temporary home folder. This is the check
 * behind it. Every fs call that writes is wrapped: when the target is inside a
 * real folder the call is stopped before it touches the disk, and it is noted so
 * the test fails even when the bot code catches the error, which it often does.
 *
 * Real folders: the home folder the run started with, the account's own home
 * folder, the server's home folder, and any data folder set in the environment.
 * The system temp folder and this checkout stay writable when they sit inside
 * one of those.
 *
 * Not covered: a program that a test starts. It gets the temporary home folder,
 * but its own writes are not checked.
 */
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir, userInfo } from 'node:os';
import { isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach } from 'vitest';

type AnyFn = (...args: unknown[]) => unknown;
interface GuardState {
  writes: string[];
}

const KEY = Symbol.for('zao.bot.real-path-guard');
const store = globalThis as unknown as Record<symbol, GuardState | undefined>;

/** Works for Windows too: relative() ignores letter case there. */
function isInside(dir: string, path: string): boolean {
  const rel = relative(dir, path);
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !/^\.\.[\\/]/.test(rel));
}

function accountHome(): string {
  try {
    return userInfo().homedir;
  } catch {
    return ''; // No account entry, as in some containers.
  }
}

const realDirs = [
  process.env.BOT_TEST_REAL_HOME ?? '',
  accountHome(),
  '/home/zaal',
  ...(JSON.parse(process.env.BOT_TEST_REAL_PATHS ?? '[]') as string[]),
]
  .filter(Boolean)
  .map((p) => resolve(p));
const writableDirs = [tmpdir(), fileURLToPath(new URL('../../..', import.meta.url))].map((p) => resolve(p));

/** True when `path` is in a real folder and not in a writable folder inside it. */
export function isRealPath(path: string): boolean {
  const target = resolve(path);
  return realDirs.some(
    (real) => isInside(real, target) && !writableDirs.some((ok) => isInside(real, ok) && isInside(ok, target)),
  );
}

/** The real-path writes stopped so far. Clears the list. */
export function takeRealPathWrites(): string[] {
  return store[KEY]?.writes.splice(0) ?? [];
}

function check(name: string, target: unknown): void {
  let path: string;
  if (typeof target === 'string') path = target;
  else if (target instanceof URL) path = fileURLToPath(target);
  else if (Buffer.isBuffer(target)) path = target.toString();
  else return; // An open file: its path was checked when it was opened.
  if (!isRealPath(path)) return;
  const message = `${name} ${resolve(path)}`;
  store[KEY]?.writes.push(message);
  throw new Error(`a test tried to write to a real path: ${message}`);
}

/** Which arguments of each call are written to. */
const WRITES: Record<string, number[]> = {
  writeFile: [0], appendFile: [0], mkdir: [0], mkdtemp: [0], rm: [0], rmdir: [0], unlink: [0],
  truncate: [0], utimes: [0], chmod: [0], rename: [0, 1], copyFile: [1], cp: [1], link: [1], symlink: [1],
};

function wrap(owner: Record<string, unknown>, name: string, run: (args: unknown[]) => void, isAsync: boolean): void {
  const original = owner[name] as AnyFn | undefined;
  if (typeof original !== 'function') return;
  owner[name] = isAsync
    ? async function (this: unknown, ...args: unknown[]) {
        run(args);
        return original.apply(this, args);
      }
    : function (this: unknown, ...args: unknown[]) {
        run(args);
        return original.apply(this, args);
      };
}

function opensForWriting(flags: unknown): boolean {
  if (typeof flags === 'number') {
    const { O_WRONLY, O_RDWR, O_CREAT, O_TRUNC, O_APPEND } = fs.constants;
    return (flags & (O_WRONLY | O_RDWR | O_CREAT | O_TRUNC | O_APPEND)) !== 0;
  }
  return typeof flags === 'string' && /[wa+]/.test(flags);
}

if (!store[KEY]) {
  store[KEY] = { writes: [] };
  const sync = fs as unknown as Record<string, unknown>;
  const promises = fs.promises as unknown as Record<string, unknown>;
  for (const [name, targets] of Object.entries(WRITES)) {
    const run = (args: unknown[]) => targets.forEach((i) => check(name, args[i]));
    wrap(sync, name, run, false);
    wrap(sync, `${name}Sync`, run, false);
    wrap(promises, name, run, true);
  }
  const open = (args: unknown[]) => {
    if (opensForWriting(args[1])) check('open', args[0]);
  };
  wrap(sync, 'open', open, false);
  wrap(sync, 'openSync', open, false);
  wrap(promises, 'open', open, true);
  wrap(sync, 'createWriteStream', (args) => check('createWriteStream', args[0]), false);
  // So that `import { writeFile } from 'node:fs/promises'` gets the wrapped call.
  syncBuiltinESMExports();
}

function failOnRealWrites(): void {
  const writes = takeRealPathWrites();
  if (writes.length > 0) {
    throw new Error(`this test tried to write to a real path:\n  ${writes.join('\n  ')}\nUse a temporary folder.`);
  }
}

afterEach(failOnRealWrites);
afterAll(failOnRealWrites); // Writes made while the file loads or in its own hooks.
