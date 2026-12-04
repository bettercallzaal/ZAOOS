// @vitest-environment node

import type { Api, RawApi } from 'grammy';
import { Composer, Context } from 'grammy';
import type { UserFromGetMe } from 'grammy/types';
import { describe, expect, it, vi } from 'vitest';
import { botChainDepth, botLoopGuard, parseBotAllowlist } from '../bot-loop-guard';

const ME = { id: 1, is_bot: true, username: 'zaoclaw_bot', first_name: 'ZOE' } as UserFromGetMe;
const CHAT = { id: -1001, type: 'supergroup', title: 'Third party' };
const OURS = { id: 1, is_bot: true, first_name: 'ZOE', username: 'zaoclaw_bot' };
const OTHER_BOT = { id: 777, is_bot: true, first_name: 'DvlsCue', username: 'DvlsCueBot' };
const HUMAN = { id: 42, is_bot: false, first_name: 'Ana' };

function ctxFor(message: Record<string, unknown>): Context {
  const update = { update_id: 1, message: { message_id: 10, date: 0, chat: CHAT, ...message } };
  return new Context(update as never, {} as Api<RawApi>, ME);
}

/** Runs the guard in front of a handler that stands for "reply via the LLM". */
async function run(message: Record<string, unknown>, env: NodeJS.ProcessEnv = {}) {
  const llm = vi.fn(async () => 'answer');
  const reply = vi.fn();
  const root = new Composer<Context>();
  root.use(botLoopGuard(env));
  root.on('message:text', async () => {
    reply(await llm());
  });
  await root.middleware()(ctxFor(message), async () => {});
  return { llm, reply };
}

describe('botLoopGuard', () => {
  it('drops a message from a bot: no LLM call, no reply', async () => {
    const { llm, reply } = await run({ from: OTHER_BOT, text: 'hello @zaoclaw_bot' });
    expect(llm).not.toHaveBeenCalled();
    expect(reply).not.toHaveBeenCalled();
  });

  it('drops the verbatim loop input: a bot saying "not authorized" in reply to ZOE', async () => {
    const { llm, reply } = await run({
      from: OTHER_BOT,
      text: 'not authorized',
      reply_to_message: {
        message_id: 9,
        date: 0,
        chat: CHAT,
        from: OURS,
        text: '(Staying silent...)',
      },
    });
    expect(llm).not.toHaveBeenCalled();
    expect(reply).not.toHaveBeenCalled();
  });

  it('passes a human, including a human replying to ZOE', async () => {
    const { llm, reply } = await run({
      from: HUMAN,
      text: 'thanks',
      reply_to_message: { message_id: 9, date: 0, chat: CHAT, from: OURS, text: 'hi' },
    });
    expect(llm).toHaveBeenCalledTimes(1);
    expect(reply).toHaveBeenCalledWith('answer');
  });

  it('passes an allowlisted own bot (by username and by id)', async () => {
    const byName = await run(
      { from: OTHER_BOT, text: 'hi' },
      { ZOE_ALLOWED_BOT_SENDERS: '@dvlscuebot' },
    );
    expect(byName.reply).toHaveBeenCalledTimes(1);
    const byId = await run({ from: OTHER_BOT, text: 'hi' }, { ZOE_ALLOWED_BOT_SENDERS: 'x, 777' });
    expect(byId.reply).toHaveBeenCalledTimes(1);
  });

  it('still drops an allowlisted bot replying to a bot (chain depth 2)', async () => {
    const { reply } = await run(
      {
        from: OTHER_BOT,
        text: 'again',
        reply_to_message: { message_id: 9, date: 0, chat: CHAT, from: OURS, text: 'x' },
      },
      { ZOE_ALLOWED_BOT_SENDERS: 'DvlsCueBot' },
    );
    expect(reply).not.toHaveBeenCalled();
  });

  it('drops via_bot messages and channel sender_chat, keeps an anonymous group admin', async () => {
    expect(
      (await run({ from: HUMAN, via_bot: OTHER_BOT, text: 'x' })).reply,
    ).not.toHaveBeenCalled();
    expect(
      (await run({ from: HUMAN, sender_chat: { id: -500, type: 'channel' }, text: 'x' })).reply,
    ).not.toHaveBeenCalled();
    const anon = await run({
      from: { id: 1087968824, is_bot: true, first_name: 'Group' },
      sender_chat: { id: CHAT.id, type: 'supergroup' },
      text: 'x',
    });
    expect(anon.reply).toHaveBeenCalledTimes(1);
  });

  it('parses the allowlist and counts chain depth', () => {
    const a = parseBotAllowlist(' @Foo, 12 ,,bar');
    expect([...a.ids]).toEqual([12]);
    expect([...a.names].sort()).toEqual(['bar', 'foo']);
    expect(botChainDepth({ from: HUMAN })).toBe(0);
    expect(botChainDepth({ from: HUMAN, reply_to_message: { from: OURS } })).toBe(1);
    expect(botChainDepth({ from: OTHER_BOT, reply_to_message: { from: OURS } })).toBe(2);
  });
});
