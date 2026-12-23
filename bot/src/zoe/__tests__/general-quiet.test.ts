/**
 * ORD-2528: General is a chat for people. Zaal's message to a teammate there was
 * taken as the answer to an old question and as his evening reflection, and the
 * memory patches from it were posted in the group.
 *
 * The rules are pure (general-quiet.ts). The wiring is asserted on index.ts
 * SOURCE, read as text: agent-loops rule 21 forbids importing it.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { tapScope } from '../answers';
import { generalVerdict, isForIman, pendingForChat, type GroupMessage } from '../general-quiet';
import { TYPE_ANSWER_TTL_MS, TypeAnswers, topicOf } from '../type-answers';

const read = (f: string) => readFileSync(fileURLToPath(new URL(`../${f}`, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
// ZOEBOT is another chat with its own two blocks (zoebot-group.ts, tested there). They
// are cut out here so these checks read only the ZAAL BOTZ path. Each must be found.
const cut = (src: string, from: string, to: string) => {
  const a = src.indexOf(from);
  const b = src.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error(`not found in index.ts: ${from}`);
  return src.slice(0, a) + src.slice(b);
};
const INDEX = cut(
  cut(read('index.ts'), "  // ZOEBOT: Zaal's own group", '  // ZAAL BOTZ ops group'),
  '  // ZOEBOT voice:',
  '  // ZAAL BOTZ group voice',
);
const TICK = read('orchestrator-tick.ts');

const BOT = { botId: 77, botUsername: 'zaoclaw_bot' };
const IMAN = { id: 5, first_name: 'IMan' };
const ZOE = { id: 77, username: 'zaoclaw_bot' };
const verdict = (m: GroupMessage) => generalVerdict(m, BOT);
const mention = (text: string, handle: string): GroupMessage => ({
  text,
  entities: [{ type: 'mention', offset: text.indexOf(handle), length: handle.length }],
});

/** The source of one top-level block: from `start` to the next bot.on/command or function. */
function block(start: string): string {
  const at = INDEX.indexOf(start);
  expect(at, start).toBeGreaterThan(-1);
  const rest = INDEX.slice(at + start.length);
  const end = rest.search(/\n(bot\.|async function |function )/);
  return INDEX.slice(at, at + start.length + (end < 0 ? rest.length : end));
}

describe('a message to IMan in General', () => {
  it.each<[string, GroupMessage]>([
    ['a reply', { text: 'did you see this', reply_to_message: { from: IMAN } }],
    ['a tag', mention('ok @imanafrikah ship it', '@imanafrikah')],
    ['a name tag', { text: 'see IMan', entities: [{ type: 'text_mention', offset: 4, length: 4, user: IMAN }] }],
    ['the name first', { text: 'IMan can you check the hats app' }],
    ['a tag, even when it also opens with ZOE', mention('zoe and @iman look', '@iman')],
  ])('gets no answer: %s', (_n, m) => {
    expect(verdict(m)).toBe('for-iman');
  });

  it('is not sent to a lane: the handler stops before reply routing and the bridge log', () => {
    const h = block("bot.on('message:text'");
    const stop = h.indexOf("if (general === 'for-iman') return;");
    expect(stop).toBeGreaterThan(-1);
    for (const later of ['handleReplyRoute(ctx, { isFromZaal: isFromZaal(ctx) })', 'pendingTypeAnswers.get(chatId, ', 'sender: \'zaalbotz\'']) {
      expect(h.indexOf(later), later).toBeGreaterThan(stop);
    }
  });

  it('a plain message no longer answers the last question ZOE asked', () => {
    expect(INDEX).not.toContain('takePendingAnswer');
  });
});

describe('General: ZOE speaks only when spoken to', () => {
  it.each<[string, GroupMessage]>([
    ['chat between people', { text: 'we ship friday' }],
    ['talking about her', { text: 'i asked zoe yesterday' }],
    ['another word', { text: 'zoey is coming' }],
    ['a reply to someone else', { text: 'yes', reply_to_message: { from: { id: 9, first_name: 'Sam' } } }],
  ])('stays quiet: %s', (_n, m) => {
    expect(verdict(m)).toBe('for-the-room');
  });

  it.each<[string, GroupMessage]>([
    ['a reply to ZOE', { text: 'yes do it', reply_to_message: { from: ZOE } }],
    ['a tag', mention('hey @zaoclaw_bot what is next', '@zaoclaw_bot')],
    ['her name first', { text: 'Zoe, what is next' }],
  ])('answers: %s', (_n, m) => {
    expect(verdict(m)).toBe('for-zoe');
  });

  it("a reply to ZOE's question counts even when it names or tags IMan", () => {
    expect(verdict({ text: 'IMan will take it', reply_to_message: { from: ZOE } })).toBe('for-zoe');
    expect(verdict({ ...mention('@iman can take it', '@iman'), reply_to_message: { from: ZOE } })).toBe('for-zoe');
  });

  it('an open "Type my own" takes no line in General, typed or spoken', () => {
    const typed = block("bot.on('message:text'");
    expect(typed).toContain(
      "general === 'not-general' && !isForIman(ctx.message, bot_)\n        ? pendingTypeAnswers.get(chatId, topicOf(ctx.message))",
    );
    const voice = block("bot.on(['message:voice', 'message:audio']");
    expect(voice).toContain("general === 'not-general'\n        ? isForIman(spoken, bot_)\n          ? undefined");
    expect(voice).toContain('(await getMessageContext(repliedId, chatId))?.qid');
    for (const h of [typed, voice]) expect(h.match(/pendingTypeAnswers\.get\(/g)).toHaveLength(1);
  });

  it('leaves other topics as they were', () => {
    expect(verdict({ text: 'we ship friday', is_topic_message: true })).toBe('not-general');
  });

  it('typed text and voice notes both stop when not spoken to', () => {
    expect(block("bot.on('message:text'")).toContain("if (general === 'for-the-room') return;");
    expect(block("bot.on(['message:voice', 'message:audio']")).toContain("if (general === 'for-the-room' && !awaitingQid) return;");
  });
});

describe("a reply to ZOE's question in General", () => {
  it('is still routed, ahead of the quiet gate', () => {
    const h = block("bot.on('message:text'");
    const route = h.indexOf('handleReplyRoute(ctx, { isFromZaal: isFromZaal(ctx) })');
    expect(route).toBeGreaterThan(-1);
    expect(h.indexOf("if (general === 'for-the-room') return;")).toBeGreaterThan(route);
  });

  it('can be routed for the questions the orchestrator posts', () => {
    expect(TICK).toContain('recordMessageContext(mid, { chatId: deps.groupId, qid: action.nextQuestion.qid })');
    expect(TICK).toContain('recordMessageContext(mid, { chatId: deps.groupId, qid: t.qid })');
  });
});

describe('reflections and approvals stay private', () => {
  const waiting = { kind: 'await-reflection' };

  it.each(['group', 'supergroup', 'channel', undefined])('a %s message never uses up a waiting reflection', (type) => {
    expect(pendingForChat(type, waiting)).toBeUndefined();
  });

  it('a private reply still does', () => {
    expect(pendingForChat('private', waiting)).toBe(waiting);
  });

  it('the handler reads the pending item through that rule, including before auto-decompose clears it', () => {
    const fn = block('async function handlePrivateMessage(');
    expect(fn).toContain("const pending = pendingForChat(ctx.chat?.type, getPending('private'));");
    expect(fn).toContain("if (pendingForChat(ctx.chat?.type, blocking)) await clearPending('private');");
  });

  it('no memory note or approval is sent to a group', () => {
    // Memory patches are rendered only by the reflexion flow, which only the
    // private pending interception reaches.
    const callers = INDEX.match(/(?<!function )runReflexionFlow\(ctx/g) ?? [];
    expect(callers).toHaveLength(2);
    expect(block('async function handleReflectionAnswer(')).toContain('runReflexionFlow(ctx');
    expect(block('async function handlePrivateMessage(')).toContain('handleReflectionAnswer(ctx, text)');
    // A plan approval asked for in a group goes to the DM.
    const plan = block('async function handlePlanCommand(');
    expect(plan).toContain('sayInDm(autoNote + renderPlanForApproval(plan) + priorNote)');
    expect(plan).not.toContain('replyChunked(ctx, autoNote');
    expect(plan).toContain("!inDm && prior?.kind === 'await-reflection'");
    // A submission review is not opened in a group.
    expect(block("bot.command('bonfire'")).toContain("ctx.chat.type !== 'private'");
  });
});

describe('a "Type my own" wait', () => {
  const CHAT = -100;

  it('takes the next line in the topic it was tapped in, and no other', () => {
    const w = new TypeAnswers();
    w.open(CHAT, 12, 'q1', 0);
    expect(w.get(CHAT, 34, 1)).toBeUndefined();
    expect(w.get(CHAT, undefined, 1)).toBeUndefined();
    expect(w.get(-200, 12, 1)).toBeUndefined();
    expect(w.get(CHAT, 12, 1)).toBe('q1');
  });

  it('expires', () => {
    const w = new TypeAnswers();
    w.open(CHAT, 12, 'q1', 0);
    expect(w.get(CHAT, 12, TYPE_ANSWER_TTL_MS - 1)).toBe('q1');
    expect(w.get(CHAT, 12, TYPE_ANSWER_TTL_MS)).toBeUndefined();
  });

  it('ends once the question is answered', () => {
    const w = new TypeAnswers();
    w.open(CHAT, 12, 'q1', 0);
    w.close(CHAT, 'q1');
    expect(w.get(CHAT, 12, 1)).toBeUndefined();
  });

  it('reads no topic on General or a DM, where a reply can still carry a thread id', () => {
    expect(topicOf({ message_thread_id: 9 })).toBeUndefined();
    expect(topicOf({ message_thread_id: 9, is_topic_message: true })).toBe(9);
  });

  it('skips a line for IMan in another topic', () => {
    expect(isForIman({ ...mention('@iman yours', '@iman'), is_topic_message: true }, BOT)).toBe(true);
    expect(isForIman({ text: 'IMan can you look', is_topic_message: true }, BOT)).toBe(true);
    expect(isForIman({ text: 'ship friday', is_topic_message: true }, BOT)).toBe(false);
    // A topic IMan opened: its first message is not a reply to IMan.
    const opened = { from: IMAN, forum_topic_created: {} };
    expect(isForIman({ text: 'ship friday', is_topic_message: true, reply_to_message: opened }, BOT)).toBe(false);
  });

  it('opens on the tap, for that topic', () => {
    expect(INDEX).toContain('pendingTypeAnswers.open(cbChat, topicOf(ctx.callbackQuery.message), q.qid)');
  });
});

describe('a button answer is recorded against the chat it was tapped in', () => {
  it('keeps a DM tap private and names a group by its id', () => {
    expect(tapScope({ id: 42, type: 'private' })).toBe('private');
    expect(tapScope(undefined)).toBe('private');
    expect(tapScope({ id: -200, type: 'supergroup' })).toBe('-200');
  });

  it('for option and reaction buttons both', () => {
    expect(INDEX).toContain("recordAnswer(q.qid, q.value, 'zaalbotz-btn', tapped,");
    expect(INDEX).toContain("recordAnswer(r.qid, r.reaction, 'zaalbotz-btn', tapped,");
    expect(INDEX.match(/const tapped = tapScope\(ctx\.callbackQuery\.message\?\.chat\);/g)).toHaveLength(2);
  });
});
