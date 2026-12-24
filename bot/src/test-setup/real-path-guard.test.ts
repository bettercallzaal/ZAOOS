import fs, { existsSync, promises as fsp, writeFileSync } from 'node:fs';
import { appendFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ZOE_PATHS } from '../zoe/memory';
import { isRealPath, takeRealPathWrites } from './real-path-guard';

// A folder that does not exist, so even a broken guard could not create a file here.
const real = join(process.env.BOT_TEST_REAL_HOME ?? '', '.zao', 'no-such-folder-guard-test');
const file = join(real, 'x.txt');

describe('the tests run in a temporary home folder', () => {
  it('home, ZOE_HOME and the paths the bot works out are not real', () => {
    expect(process.env.BOT_TEST_REAL_HOME).toBeTruthy();
    expect(homedir()).not.toBe(process.env.BOT_TEST_REAL_HOME);
    for (const path of [homedir(), process.env.ZOE_HOME ?? '', ZOE_PATHS.home]) {
      expect(relative(tmpdir(), path)).toMatch(/^bot-test-home-/);
      expect(isRealPath(path)).toBe(false);
    }
  });
});

describe('real-path guard', () => {
  afterEach(() => {
    takeRealPathWrites();
  });

  it('stops and notes a write to a real path, however fs is imported', async () => {
    expect(() => fs.writeFileSync(file, 'x')).toThrow(/real path/);
    expect(() => writeFileSync(file, 'x')).toThrow(/real path/);
    expect(() => fs.openSync(file, 'a')).toThrow(/real path/);
    expect(() => fs.createWriteStream(file)).toThrow(/real path/);
    await expect(fsp.writeFile(file, 'x')).rejects.toThrow(/real path/);
    await expect(appendFile(file, 'x')).rejects.toThrow(/real path/);
    await expect(fsp.rename(join(tmpdir(), 'a'), file)).rejects.toThrow(/real path/);
    expect(takeRealPathWrites()).toHaveLength(7);
    expect(existsSync(real)).toBe(false);
  });

  it('notes the write when the caller hides the error', async () => {
    await fsp.appendFile(file, 'x').catch(() => {});
    expect(takeRealPathWrites()).toEqual([`appendFile ${file}`]);
  });

  it('leaves reading, and writing in the temp folder, alone', () => {
    expect(() => fs.openSync(file, 'r')).toThrow(/ENOENT/);
    const dir = fs.mkdtempSync(join(tmpdir(), 'guard-ok-'));
    writeFileSync(join(dir, 'ok.txt'), 'ok');
    fs.rmSync(dir, { recursive: true });
    expect(takeRealPathWrites()).toEqual([]);
  });
});
