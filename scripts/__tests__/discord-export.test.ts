// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { restGet, setToken } = vi.hoisted(() => {
  const restGet = vi.fn();
  const setToken = vi.fn();
  return { restGet, setToken };
});

vi.mock('@discordjs/rest', () => ({
  REST: class {
    setToken(token: string) {
      setToken(token);
      return { get: restGet };
    }
  },
}));

import {
  checkOutDir,
  contentLooksBlocked,
  DISCORD_EPOCH,
  dateToSnowflake,
  EMPTY_CONTENT_WARNING,
  type ExportedMessage,
  fetchRange,
  type Getter,
  main,
  parseArgs,
  renderMarkdown,
} from '../discord-export';

// One fake HOME for the whole file, made by mkdtemp and removed by its captured path.
const HOME = mkdtempSync(join(tmpdir(), 'discord-export-test-'));
mkdirSync(join(HOME, 'zao-vault', 'notes'), { recursive: true });
mkdirSync(join(HOME, 'repo'), { recursive: true });
afterAll(() => {
  if (HOME) rmSync(HOME, { recursive: true, force: true });
});

/** Snowflake for an instant, the same formula the script uses. */
const sf = (iso: string, inc = 0): bigint =>
  (BigInt(Date.parse(iso) - DISCORD_EPOCH) << 22n) + BigInt(inc);

function msg(id: bigint, content = 'hi'): Record<string, unknown> {
  return {
    id: id.toString(),
    timestamp: new Date(Number(id >> 22n) + DISCORD_EPOCH).toISOString(),
    content,
    author: { username: 'user', global_name: 'User Name' },
    attachments: [],
  };
}

/** A fake channel: serves GETs from an id-sorted list the way Discord pages them (newest first). */
function fakeChannel(ids: bigint[]): { get: Getter; calls: URLSearchParams[] } {
  const sorted = [...ids].sort((a, b) => (a < b ? -1 : 1));
  const calls: URLSearchParams[] = [];
  const get: Getter = async (_route, query) => {
    const q = query ?? new URLSearchParams();
    calls.push(q);
    const limit = Number(q.get('limit') ?? 50);
    const after = q.get('after');
    const before = q.get('before');
    let page: bigint[];
    if (after) page = sorted.filter((id) => id > BigInt(after)).slice(0, limit);
    else {
      const pool = before ? sorted.filter((id) => id < BigInt(before)) : sorted;
      page = pool.slice(Math.max(0, pool.length - limit));
    }
    return page.reverse().map((id) => msg(id));
  };
  return { get, calls };
}

describe('dateToSnowflake', () => {
  it('is (ms - discord epoch) << 22', () => {
    const ms = Date.parse('2026-11-01T00:00:00.000Z');
    expect(dateToSnowflake('2026-11-01')).toBe(BigInt(ms - 1420070400000) << 22n);
  });

  it('round-trips back to the same instant', () => {
    expect(Number(dateToSnowflake('2024-02-29') >> 22n) + DISCORD_EPOCH).toBe(
      Date.parse('2024-02-29T00:00:00Z'),
    );
  });

  it('clamps dates before the discord epoch to 0 and rejects garbage', () => {
    expect(dateToSnowflake('2010-01-01')).toBe(0n);
    expect(() => dateToSnowflake('nope')).toThrow('not a date');
  });
});

describe('parseArgs', () => {
  it.each([
    [['--out', '/x'], 'at least one --channel'],
    [['--channel', '123456'], '--out <dir> is required'],
    [['--channel', 'abc', '--out', '/x'], 'numeric id'],
    [['--channel', '123456', '--after', '2026/11/01', '--out', '/x'], 'YYYY-MM-DD'],
    [['--channel', '123456', '--format', 'csv', '--out', '/x'], 'md or json'],
    [
      ['--channel', '123456', '--after', '2026-11-02', '--before', '2026-11-01', '--out', '/x'],
      'must be before',
    ],
  ])('%j -> refuses with %s', (argv, fragment) => {
    const res = parseArgs(argv);
    expect(typeof res).toBe('string');
    expect(res).toContain(fragment);
  });

  it('accepts repeated channels and defaults to md', () => {
    const res = parseArgs([
      '--channel',
      '111111',
      '--channel',
      '222222',
      '--threads',
      '--out',
      '~/zao-vault/x',
    ]);
    expect(res).toEqual({
      channels: ['111111', '222222'],
      after: undefined,
      before: undefined,
      format: 'md',
      out: '~/zao-vault/x',
      threads: true,
    });
  });
});

describe('fetchRange paging', () => {
  // 250 messages, one per minute from 2026-10-31 23:00Z, so the range edge falls mid-stream.
  const start = Date.parse('2026-10-31T23:00:00Z');
  const ids = Array.from({ length: 250 }, (_, i) => sf(new Date(start + i * 60_000).toISOString()));

  it('walks forwards from --after and stops at the --before edge', async () => {
    const { get, calls } = fakeChannel(ids);
    const after = dateToSnowflake('2026-11-01') - 1n;
    const before = sf('2026-11-01T03:00:00Z');
    const { messages, capped } = await fetchRange(get, '1', after, before);
    // 00:00 to 02:59 inclusive = 180 messages; the 60 before midnight and the 10 after 03:00 are out.
    expect(messages).toHaveLength(180);
    expect(messages[0].timestamp).toBe('2026-11-01T00:00:00.000Z');
    expect(messages.at(-1)?.timestamp).toBe('2026-11-01T02:59:00.000Z');
    expect(capped).toBe(false);
    // Stopped on reaching the edge: pages of 100 starting at the cursor, no page after the edge.
    expect(calls).toHaveLength(2);
  });

  it('walks backwards from --before to the start of the channel, oldest first', async () => {
    const { get, calls } = fakeChannel(ids);
    const { messages } = await fetchRange(get, '1', null, sf('2026-11-01T00:00:00Z'));
    expect(messages).toHaveLength(60);
    expect(messages[0].timestamp).toBe('2026-10-31T23:00:00.000Z');
    expect(calls).toHaveLength(1);
  });

  it('pages a full history backwards with no cursor', async () => {
    const { get, calls } = fakeChannel(ids);
    const { messages } = await fetchRange(get, '1', null, null);
    expect(messages).toHaveLength(250);
    expect(new Set(messages.map((m) => m.id)).size).toBe(250);
    expect(calls).toHaveLength(3);
    expect(calls[0].get('before')).toBeNull();
  });
});

describe('checkOutDir', () => {
  it('refuses a repo path', () => {
    const res = checkOutDir(join(HOME, 'repo', 'exports'), HOME);
    expect(res).toHaveProperty('refused');
    expect('refused' in res && res.refused).toContain('REFUSED');
  });

  it('refuses a sibling whose name only starts with zao-vault', () => {
    expect(checkOutDir(join(HOME, 'zao-vault-public', 'x'), HOME)).toHaveProperty('refused');
  });

  it('refuses a symlink inside the vault that points at a repo', () => {
    const link = join(HOME, 'zao-vault', 'sneaky');
    symlinkSync(join(HOME, 'repo'), link);
    expect(checkOutDir(join(link, 'out'), HOME)).toHaveProperty('refused');
  });

  it('accepts a not-yet-created dir under the vault, with ~ expansion', () => {
    const res = checkOutDir('~/zao-vault/notes/discord/', HOME);
    expect(res).toHaveProperty('dir');
    expect('dir' in res && res.dir.endsWith(join('zao-vault', 'notes', 'discord'))).toBe(true);
  });

  it('accepts ~/.zao/private', () => {
    expect(checkOutDir('~/.zao/private/discord', HOME)).toHaveProperty('dir');
  });
});

describe('renderMarkdown', () => {
  it('renders author, ISO time, reply-to, content and attachments', () => {
    const messages: ExportedMessage[] = [
      {
        id: '10',
        timestamp: '2026-11-01T12:00:00.000Z',
        author: 'Ada',
        content: 'hello\nsecond line',
        attachments: ['https://cdn.example.com/a.png'],
        replyTo: '9',
      },
      {
        id: '11',
        timestamp: '2026-11-01T12:01:00.000Z',
        author: 'Bo',
        content: 'yo',
        attachments: [],
        replyTo: null,
      },
    ];
    expect(renderMarkdown('#general', '2026-11-01', 'now', messages)).toBe(
      [
        '# #general',
        '',
        'Range: 2026-11-01 to now (UTC). Messages: 2.',
        '',
        '**Ada** - 2026-11-01T12:00:00.000Z (id 10, reply to 9)',
        '',
        'hello',
        'second line',
        '',
        '- attachment: https://cdn.example.com/a.png',
        '',
        '**Bo** - 2026-11-01T12:01:00.000Z (id 11)',
        '',
        'yo',
        '',
      ].join('\n'),
    );
  });
});

describe('contentLooksBlocked', () => {
  const m = (content: string): ExportedMessage => ({
    id: '1',
    timestamp: 't',
    author: 'a',
    content,
    attachments: [],
    replyTo: null,
  });
  it('fires only when there are messages and every one is empty', () => {
    expect(contentLooksBlocked([m(''), m('')])).toBe(true);
    expect(contentLooksBlocked([m(''), m('x')])).toBe(false);
    expect(contentLooksBlocked([])).toBe(false);
  });
});

describe('main', () => {
  const logger = () => ({ log: vi.fn<(l: string) => void>(), error: vi.fn<(l: string) => void>() });

  beforeEach(() => {
    restGet.mockReset();
    setToken.mockReset();
  });

  it('exits 2 without a token and never builds a client', async () => {
    const l = logger();
    const code = await main(['--channel', '123456', '--out', '~/zao-vault/x'], {}, l, HOME);
    expect(code).toBe(2);
    expect(l.error.mock.calls[0][0]).toContain('DISCORD_BOT_TOKEN is not set');
    expect(setToken).not.toHaveBeenCalled();
  });

  it('exits 2 on a refused --out without calling discord', async () => {
    const l = logger();
    const code = await main(
      ['--channel', '123456', '--out', join(HOME, 'repo')],
      { DISCORD_BOT_TOKEN: 'test-token' },
      l,
      HOME,
    );
    expect(code).toBe(2);
    expect(l.error.mock.calls[0][0]).toContain('REFUSED');
    expect(restGet).not.toHaveBeenCalled();
  });

  it('writes one file per channel, prints a count, warns loudly when all text is empty, never logs the token', async () => {
    const token = 'test-token-value';
    const ids = [sf('2026-11-01T10:00:00Z'), sf('2026-11-01T10:01:00Z')];
    restGet.mockImplementation(async (route: string) => {
      if (route === '/channels/123456') return { id: '123456', name: 'General Chat' };
      return ids
        .slice()
        .reverse()
        .map((id) => msg(id, ''));
    });
    const l = logger();
    const code = await main(
      ['--channel', '123456', '--after', '2026-11-01', '--out', '~/zao-vault/notes/discord'],
      { DISCORD_BOT_TOKEN: token },
      l,
      HOME,
    );
    expect(code).toBe(0);
    expect(setToken).toHaveBeenCalledWith(token);
    expect(l.log).toHaveBeenCalledTimes(1);
    expect(l.log.mock.calls[0][0]).toMatch(/^#General Chat: 2 messages -> /);
    expect(l.error).toHaveBeenCalledWith(EMPTY_CONTENT_WARNING);
    const written = readFileSync(
      join(HOME, 'zao-vault', 'notes', 'discord', 'general-chat-2026-11-01-now.md'),
      'utf8',
    );
    expect(written).toContain('Messages: 2.');
    const everything = [...l.log.mock.calls, ...l.error.mock.calls].flat().join('\n');
    expect(everything).not.toContain(token);
  });

  it('exits 1 when a discord call fails and names the channel', async () => {
    restGet.mockRejectedValue(new Error('Missing Access'));
    const l = logger();
    const code = await main(
      ['--channel', '123456', '--out', '~/zao-vault/notes/discord'],
      { DISCORD_BOT_TOKEN: 'test-token' },
      l,
      HOME,
    );
    expect(code).toBe(1);
    expect(l.error.mock.calls[0][0]).toBe('FAILED channel 123456: Missing Access');
  });
});
