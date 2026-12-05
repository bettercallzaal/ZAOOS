// @vitest-environment node
// ORD-1566: ZOE answered "nothing on file here about Sparkz" in a Telegram group
// because a group turn carried no ZAO facts. These tests build the real group
// system prompt (no network, no model call) and check the core brief is in it.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildSystemBlocks } from '../concierge';
import type { MemoryBlocks } from '../memory';
import {
  CORE_BRIEF_MAX_CHARS,
  CORE_BRIEF_PATH,
  _resetCoreBriefCache,
  coreBriefProblems,
  readCoreBrief,
} from '../core-brief';

const DATE = '2026-12-04T10:00:00-05:00';

const GROUP_BLOCKS: MemoryBlocks = {
  persona: 'ZAO keeper. Sharp, warm.',
  human: '',
  working: 'Recent: a member asked a question.',
  tasks: '',
  quests: '',
  chat_scope: '-1001234567890',
  chat_title: 'Some ZAO group',
  group_context: 'Group Profile: Some ZAO group',
};

const PRIVATE_BLOCKS: MemoryBlocks = { ...GROUP_BLOCKS, chat_scope: 'private', chat_title: undefined, group_context: undefined };

afterEach(() => {
  vi.restoreAllMocks();
  _resetCoreBriefCache();
});

describe('core brief in the Telegram group prompt', () => {
  it('is present in a group prompt, inside its own block', () => {
    const out = buildSystemBlocks(GROUP_BLOCKS, DATE);
    expect(out).toContain('<zao_core_brief>');
    expect(out).toContain('</zao_core_brief>');
    expect(out).toContain('Sparkz (trysparkz.com)');
  });

  it('leaves the private (Zaal DM) prompt unchanged', () => {
    expect(buildSystemBlocks(PRIVATE_BLOCKS, DATE)).not.toContain('<zao_core_brief>');
  });

  it('is not added to a non-Telegram group scope such as a Discord channel', () => {
    const out = buildSystemBlocks({ ...GROUP_BLOCKS, chat_scope: 'discord:123' }, DATE);
    expect(out).not.toContain('<zao_core_brief>');
  });

  it('keeps an explicit brandContext next to the brief', () => {
    const out = buildSystemBlocks(GROUP_BLOCKS, DATE, undefined, '<zao_context>BRAND-SENTINEL</zao_context>');
    expect(out).toContain('<zao_core_brief>');
    expect(out).toContain('BRAND-SENTINEL');
  });

  it('tells the model to use the brief first and say "nothing on file" only when it truly lacks the topic', () => {
    const out = buildSystemBlocks(GROUP_BLOCKS, DATE);
    expect(out).toContain('Check <zao_core_brief> first');
    expect(out).toContain('Only when the brief and these blocks truly lack the topic');
  });
});

// Each row: the basic question and the fact strings a prompt must carry to answer it.
// DJ ZAO, IMan and Gustavo were todo until Zaal approved their public facts (ORD-1570).
const ANSWERABLE: Array<[string, string[]]> = [
  ['What is Sparkz?', ['Sparkz (trysparkz.com)', 'start with a Hearth, not a token']],
  ['What is The ZAO?', ['ZTalent Artist Organization', 'decentralized impact network']],
  ['What is WaveWarZ?', ['live-traded music battles', 'Hurric4n3ike']],
  ['What is ZABAL?', ['ZABAL Gamez', 'build-a-thon']],
  ['What is COC Concertz?', ['joint venture between The ZAO and the COC', 'Thy Revolution']],
  ['What is ZAOstock?', ['3 October 2026', 'Ellsworth, Maine']],
  ['Where do I find ZAO projects?', ['thezao.com', 'trysparkz.com', 'github.com/bettercallzaal/zaoos']],
  ['What is DJ ZAO?', ['DJ ZAO: MixZ renamed with an agent']],
  ['Who is IMan?', ['IMan (IMan Afrikah)', 'made the ZAO Hats app']],
  ['Who is Gustavo?', ['Gustavo (DvlsMojo)', 'DeepMeeting']],
];

describe('ten basic questions: the group prompt carries the facts', () => {
  const prompt = buildSystemBlocks(GROUP_BLOCKS, DATE);

  it.each(ANSWERABLE)('%s', (_question, facts) => {
    for (const fact of facts) expect(prompt).toContain(fact);
  });

  it('scores 10 of 10', () => {
    expect(ANSWERABLE.length).toBe(10);
  });
});

describe('the brief file', () => {
  it('passes its own gate: present, under the cap, no email, phone, key or banned name', () => {
    const text = readCoreBrief(CORE_BRIEF_PATH);
    expect(coreBriefProblems(text)).toEqual([]);
    expect(text?.length).toBeLessThanOrEqual(CORE_BRIEF_MAX_CHARS);
  });

  it('the gate does not trip on the legitimate numbers, and the old brief text is refused', () => {
    expect(coreBriefProblems('Held 3 October 2026, noon to 6 PM. 31 workshops, 72-hour windows, about 190 members, since 30 July 2024.')).toEqual([]);
    const old = 'Artists earn about 1 percent per trade. A 50/50 joint venture.';
    expect(coreBriefProblems(old)).toEqual(['contains a percentage', 'contains an N/N split figure']);
  });

  it('a missing file does not throw; it logs one error and the group prompt still builds', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const missing = readCoreBrief('/nonexistent/core-brief.md');
    expect(missing).toBeUndefined();
    expect(err).toHaveBeenCalledTimes(1);
    expect(() => buildSystemBlocks(GROUP_BLOCKS, DATE)).not.toThrow();
  });

  it('an empty file is treated as missing', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(readCoreBrief('x', () => '  \n')).toBeUndefined();
    expect(err).toHaveBeenCalledTimes(1);
  });

  it('the gate refuses what must never ship', () => {
    expect(coreBriefProblems(undefined)).toEqual(['missing or empty']);
    expect(coreBriefProblems('a'.repeat(CORE_BRIEF_MAX_CHARS + 1)).join()).toContain('over the cap');
    expect(coreBriefProblems('mail someone@example.com').join()).toContain('email');
    expect(coreBriefProblems('call 12-34-56-78-90 now').join()).toContain('phone');
    expect(coreBriefProblems(`key ${'ab'.repeat(32)}`).join()).toContain('64-character hex');
    expect(coreBriefProblems(`send to 0x${'ab'.repeat(20)} please`).join()).toContain(
      'EVM wallet address',
    );
    expect(coreBriefProblems('plain text about 0x and wallets')).toEqual([]);
    expect(coreBriefProblems('fees of $5 apiece').join()).toContain('money');
    expect(coreBriefProblems('about 1 percent per trade').join()).toContain('percentage');
    expect(coreBriefProblems('a 12% cut').join()).toContain('percentage');
    expect(coreBriefProblems('a 50/50 split').join()).toContain('split');
    expect(coreBriefProblems('a dash — here').join()).toContain('dash');
  });
});
