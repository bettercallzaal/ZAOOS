// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isZoebotChat, saveZoebotAnswer, zoebotIsPrivate } from '../zoebot-group';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('isZoebotChat', () => {
  it('matches only the configured group', () => {
    vi.stubEnv('ZOEBOT_GROUP_ID', '-100456');
    expect(isZoebotChat(-100456)).toBe(true);
    expect(isZoebotChat(-100123)).toBe(false);
  });
  it('matches nothing when no group is set, not even chat 0', () => {
    for (const v of ['', 'not-a-number']) {
      vi.stubEnv('ZOEBOT_GROUP_ID', v);
      expect(isZoebotChat(0)).toBe(false);
      expect(isZoebotChat(-100456)).toBe(false);
    }
  });
});

describe('zoebotIsPrivate', () => {
  it.each([[2, true], [1, true], [3, false], [0, false], [Number.NaN, false]])('%s members -> %s', async (n, want) => {
    expect(await zoebotIsPrivate(async () => n)).toBe(want);
  });
  it('is false when Telegram cannot say', async () => {
    expect(await zoebotIsPrivate(async () => { throw new Error('down'); })).toBe(false);
  });
});

describe('saveZoebotAnswer', () => {
  it('says true only when the save worked', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await saveZoebotAnswer(async () => {})).toBe(true);
    expect(await saveZoebotAnswer(async () => { throw new Error('disk'); })).toBe(false);
  });
});

/** index.ts boots the poller on import, so its wiring is checked in the source. */
describe('wiring in index.ts', () => {
  const src = readFileSync(join(__dirname, '..', 'index.ts'), 'utf8');
  const typed = src.slice(src.indexOf('  // ZOEBOT: Zaal'), src.indexOf('  // ZAAL BOTZ ops group: Zaal'));
  const vStart = src.indexOf('  // ZOEBOT voice:');
  const voice = src.slice(vStart, src.indexOf('  // ZAAL BOTZ group voice:', vStart));

  it('answers typed lines only from Zaal in ZOEBOT', () => {
    expect(typed).toContain('if (isZoebotChat(chatId) && isFromZaal(ctx)) {');
  });
  it('checks who is in the group before any private turn', () => {
    const check = typed.indexOf('zoebotIsPrivate(');
    expect(check).toBeGreaterThan(0);
    expect(typed.indexOf('handlePrivateMessage(')).toBeGreaterThan(check);
    expect(voice).toMatch(/if \(!\(await zoebotIsPrivate\([^\n]+\n[^\n]+\n\s+return;/);
  });
  it('lets his voice notes through in ZOEBOT', () => {
    expect(src).toContain('voiceGate(ctx.chat.type, isFromZaal(ctx), isZaalBotzV || isZoebotV)');
  });
  it('unpins a question in the chat it was asked in', () => {
    expect(src.match(/unpinChatMessage\(ctx\.callbackQuery\.message\?\.chat\.id \?\? gid, pinnedMid\)/g)?.length).toBe(2);
    expect(src).not.toContain('unpinChatMessage(gid, pinnedMid)');
  });
});
