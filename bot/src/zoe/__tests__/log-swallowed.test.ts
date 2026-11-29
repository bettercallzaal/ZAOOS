import { afterEach, describe, expect, it, vi } from 'vitest';
import { isBenignTelegramError, logSwallowed } from '../log-swallowed';

describe('logSwallowed', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('logs one warn line naming the site and the message', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    logSwallowed('answerCallbackQuery')(new Error('Forbidden: bot was blocked by the user'));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      '[zoe/index] answerCallbackQuery: Forbidden: bot was blocked by the user',
    );
  });

  it('logs non-Error rejections as strings', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    logSwallowed('reply')('plain string');
    expect(warn).toHaveBeenCalledWith('[zoe/index] reply: plain string');
  });

  it.each([
    'Bad Request: message is not modified: specified new message content and reply markup are exactly the same',
    'Bad Request: query is too old and response timeout expired or query ID is invalid',
  ])('stays silent on the benign Telegram 400: %s', (msg) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    logSwallowed('editMessageText')(new Error(msg));
    expect(warn).not.toHaveBeenCalled();
    expect(isBenignTelegramError(msg)).toBe(true);
  });

  it('never throws, even when console.warn throws', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {
      throw new Error('logger down');
    });
    expect(() => logSwallowed('reply')(new Error('boom'))).not.toThrow();
  });

  it('works as a .catch handler: the promise resolves, never rejects', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(
      Promise.reject(new Error('network down')).catch(logSwallowed('sendChatAction')),
    ).resolves.toBeUndefined();
  });
});
