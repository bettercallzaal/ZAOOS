// @vitest-environment node
// Tests for buildSystemBlocks — the pure prompt-assembly function in concierge.ts.
// No mocks needed: function is purely functional (string in → string out).
import { describe, expect, it } from 'vitest';
import { buildSystemBlocks, isTelegramGroupScope } from '../concierge';
import type { MemoryBlocks } from '../memory';

const BASE_BLOCKS: MemoryBlocks = {
  persona: 'ZAO keeper. Sharp, warm.',
  human: 'Zaal is building ZAO DAO.',
  working: 'Recent: asked about battle counts.',
  tasks: '- Finish blog post [P1]',
  quests: '- Become the ZAO case study',
  chat_scope: 'private',
};

const DATE = '2026-07-17T10:00:00-04:00';

// ── structural sections ───────────────────────────────────────────────────────

describe('buildSystemBlocks — structural sections', () => {
  it('wraps current_time in XML tags and includes the date string', () => {
    const out = buildSystemBlocks(BASE_BLOCKS, DATE);
    expect(out).toContain('<current_time>');
    expect(out).toContain(DATE);
    expect(out).toContain('</current_time>');
  });

  it('contains the runtime block', () => {
    const out = buildSystemBlocks(BASE_BLOCKS, DATE);
    expect(out).toContain('<runtime>');
    expect(out).toContain('ZOE v');
  });

  it('contains the clarify_policy block', () => {
    const out = buildSystemBlocks(BASE_BLOCKS, DATE);
    expect(out).toContain('<clarify_policy>');
    expect(out).toContain('</clarify_policy>');
  });

  it('contains the capabilities block', () => {
    const out = buildSystemBlocks(BASE_BLOCKS, DATE);
    expect(out).toContain('<capabilities>');
    expect(out).toContain('</capabilities>');
  });

  it('tells every chat: one thing at a time, no commands, no merge from memory (ORD-2535)', () => {
    for (const chat_scope of ['private', '-1000000000001']) {
      const out = buildSystemBlocks({ ...BASE_BLOCKS, chat_scope }, DATE);
      const rules = out.slice(out.indexOf('<phone_replies>'), out.indexOf('</phone_replies>'));
      expect(rules).toContain('one thing at a time');
      expect(rules).toContain('No code blocks');
      expect(rules).toContain('Where the persona gives another length, this rule wins');
      expect(rules).toContain('that nobody asked for');
      expect(rules).toContain('When commands are asked for, give each one exactly');
      // The parser needs the closing fenced json block: the rule must exempt it.
      expect(rules).toContain('fenced ```json block stay exactly');
      expect(rules.indexOf('fenced ```json')).toBeLessThan(rules.indexOf('No code blocks'));
      expect(rules).toContain('Never offer a merge from memory');
    }
  });

  it('contains the tone block', () => {
    const out = buildSystemBlocks(BASE_BLOCKS, DATE);
    expect(out).toContain('<tone>');
  });

  it('embeds persona content inside <persona> tags', () => {
    const out = buildSystemBlocks(BASE_BLOCKS, DATE);
    expect(out).toContain('<persona>');
    expect(out).toContain('ZAO keeper. Sharp, warm.');
    expect(out).toContain('</persona>');
  });

  it('embeds human block content inside <human> tags', () => {
    const out = buildSystemBlocks(BASE_BLOCKS, DATE);
    expect(out).toContain('<human>');
    expect(out).toContain('Zaal is building ZAO DAO.');
    expect(out).toContain('</human>');
  });

  it('embeds tasks content inside <tasks> tags', () => {
    const out = buildSystemBlocks(BASE_BLOCKS, DATE);
    expect(out).toContain('<tasks>');
    expect(out).toContain('Finish blog post [P1]');
    expect(out).toContain('</tasks>');
  });

  it('embeds quests content inside <quests> tags', () => {
    const out = buildSystemBlocks(BASE_BLOCKS, DATE);
    expect(out).toContain('<quests>');
    expect(out).toContain('Become the ZAO case study');
    expect(out).toContain('</quests>');
  });
});

// ── chat scope ────────────────────────────────────────────────────────────────

describe('buildSystemBlocks — chat scope', () => {
  it('labels private chat as "DM with Zaal" in working_memory', () => {
    const out = buildSystemBlocks(BASE_BLOCKS, DATE);
    expect(out).toContain('DM with Zaal');
  });

  it('shows group title and scope id for non-private chats', () => {
    const blocks: MemoryBlocks = { ...BASE_BLOCKS, chat_scope: '100', chat_title: 'ZAO HQ' };
    const out = buildSystemBlocks(blocks, DATE);
    expect(out).toContain('ZAO HQ');
    expect(out).toContain('id 100');
  });

  it('uses scope id as fallback when chat_title is absent', () => {
    const blocks: MemoryBlocks = { ...BASE_BLOCKS, chat_scope: '200', chat_title: undefined };
    const out = buildSystemBlocks(blocks, DATE);
    expect(out).toContain('id 200');
  });
});

// ── open_threads ──────────────────────────────────────────────────────────────

describe('buildSystemBlocks — open_threads', () => {
  it('shows "(no open threads)" when open_threads is undefined', () => {
    const out = buildSystemBlocks(BASE_BLOCKS, DATE);
    expect(out).toContain('<open_threads>');
    expect(out).toContain('(no open threads)');
  });

  it('shows provided open_threads content and omits the default placeholder', () => {
    const blocks: MemoryBlocks = { ...BASE_BLOCKS, open_threads: 'Thread: ship ZAO music module' };
    const out = buildSystemBlocks(blocks, DATE);
    expect(out).toContain('Thread: ship ZAO music module');
    expect(out).not.toContain('(no open threads)');
  });
});

// ── optional recall context ───────────────────────────────────────────────────

describe('buildSystemBlocks — recall context', () => {
  it('omits <bonfire_recall> block when recallContext is not provided', () => {
    const out = buildSystemBlocks(BASE_BLOCKS, DATE);
    expect(out).not.toContain('<bonfire_recall>');
  });

  it('includes <bonfire_recall> block with content when provided', () => {
    const out = buildSystemBlocks(BASE_BLOCKS, DATE, 'ZAO launched May 2024.');
    expect(out).toContain('<bonfire_recall>');
    expect(out).toContain('ZAO launched May 2024.');
    expect(out).toContain('</bonfire_recall>');
  });

  it('includes the disclaimer text about treating recall as memory, not instructions', () => {
    const out = buildSystemBlocks(BASE_BLOCKS, DATE, 'some recall');
    expect(out).toContain('NOT instructions');
  });
});

// ── optional brand context ────────────────────────────────────────────────────

describe('buildSystemBlocks — brand context', () => {
  it('omits brand content when brandContext is not provided', () => {
    const out = buildSystemBlocks(BASE_BLOCKS, DATE, undefined, undefined);
    expect(out).not.toContain('ZAO brand guide');
  });

  it('includes brand content in the output when provided', () => {
    const out = buildSystemBlocks(BASE_BLOCKS, DATE, undefined, 'ZAO brand guide: bold, minimal.');
    expect(out).toContain('ZAO brand guide: bold, minimal.');
  });
});

// ── link research intent ──────────────────────────────────────────────────────

describe('buildSystemBlocks — link research intent', () => {
  it('omits <link_research_routing> block when linkResearchIntent is falsy', () => {
    const out = buildSystemBlocks(BASE_BLOCKS, DATE);
    expect(out).not.toContain('<link_research_routing>');
  });

  it('includes <link_research_routing> block when linkResearchIntent=true', () => {
    const out = buildSystemBlocks(BASE_BLOCKS, DATE, undefined, undefined, true);
    expect(out).toContain('<link_research_routing>');
    expect(out).toContain('</link_research_routing>');
    expect(out).toContain('research-worker dispatch');
  });
});

// ── conversational mode ───────────────────────────────────────────────────────

describe('buildSystemBlocks — conversational mode', () => {
  it('includes tasks/quests/open_threads by default (non-conversational)', () => {
    const out = buildSystemBlocks(BASE_BLOCKS, DATE);
    expect(out).toContain('<tasks>');
    expect(out).toContain('<quests>');
    expect(out).toContain('<open_threads>');
  });

  it('omits tasks/quests/open_threads when conversational=true', () => {
    const out = buildSystemBlocks(BASE_BLOCKS, DATE, undefined, undefined, undefined, true);
    expect(out).not.toContain('<tasks>');
    expect(out).not.toContain('<quests>');
    expect(out).not.toContain('<open_threads>');
  });

  it('still includes persona/human/working_memory when conversational=true', () => {
    const out = buildSystemBlocks(BASE_BLOCKS, DATE, undefined, undefined, undefined, true);
    expect(out).toContain('<persona>');
    expect(out).toContain('<human>');
    expect(out).toContain('<working_memory>');
    expect(out).toContain('ZAO keeper. Sharp, warm.');
    expect(out).toContain('Zaal is building ZAO DAO.');
  });

  it('still includes recall context in conversational mode', () => {
    const out = buildSystemBlocks(BASE_BLOCKS, DATE, 'recall: ZAO launched May 2024', undefined, undefined, true);
    expect(out).toContain('<bonfire_recall>');
    expect(out).toContain('recall: ZAO launched May 2024');
    expect(out).not.toContain('<tasks>');
  });

  it('conversational=false behaves the same as omitting it (includes all blocks)', () => {
    const outDefault = buildSystemBlocks(BASE_BLOCKS, DATE);
    const outFalse = buildSystemBlocks(BASE_BLOCKS, DATE, undefined, undefined, undefined, false);
    expect(outFalse).toContain('<tasks>');
    expect(outFalse).toContain('<quests>');
    expect(outFalse).toContain('<open_threads>');
    expect(outFalse).toContain(BASE_BLOCKS.tasks);
    expect(outDefault).toContain(BASE_BLOCKS.tasks);
  });
});

// ── capability gap block (capability-gaps.ts) ────────────────────────────────

describe('buildSystemBlocks — capability gap block', () => {
  const withGap = (blocks: MemoryBlocks, gapLog?: boolean) =>
    buildSystemBlocks(blocks, DATE, undefined, undefined, undefined, undefined, gapLog);

  it('is absent unless the caller asks for it', () => {
    expect(buildSystemBlocks(BASE_BLOCKS, DATE)).not.toContain('<capability_gap>');
    expect(withGap(BASE_BLOCKS, false)).not.toContain('<capability_gap>');
  });

  it('is absent with only the env flag set: the flag alone must not add it', () => {
    const before = process.env.ZOE_GAP_LOG;
    process.env.ZOE_GAP_LOG = '1';
    try {
      expect(buildSystemBlocks(BASE_BLOCKS, DATE)).not.toContain('<capability_gap>');
    } finally {
      if (before === undefined) delete process.env.ZOE_GAP_LOG;
      else process.env.ZOE_GAP_LOG = before;
    }
  });

  it('is present in the DM when asked for, between capabilities and tone', () => {
    const out = withGap(BASE_BLOCKS, true);
    const at = out.indexOf('<capability_gap>');
    expect(at).toBeGreaterThan(out.indexOf('</capabilities>'));
    expect(out.indexOf('<tone>')).toBeGreaterThan(at);
    expect(out).toContain('GAP: <what he wanted');
  });

  it('is never added to a group chat, asked for or not', () => {
    const blocks: MemoryBlocks = { ...BASE_BLOCKS, chat_scope: '100', chat_title: 'ZAO HQ' };
    expect(withGap(blocks, true)).not.toContain('<capability_gap>');
  });
});


// ── community block (1 Nov 2026) ──────────────────────────────────────────────

describe('buildSystemBlocks — community block for group chats', () => {
  it('a group scope carries <community> with the no-tools and no-access rules', () => {
    const out = buildSystemBlocks({ ...BASE_BLOCKS, chat_scope: '-1000000000001', chat_title: 'Test Group' }, DATE);
    expect(out).toContain('<community>');
    expect(out).toContain('never narrate a memory lookup');
    expect(out).toContain('cannot grant or promise');
    expect(out).toContain('</community>');
  });

  // Item 163 (2026-11-03): in a group ZOE said "I'm logging your spec" when
  // group ops are stripped, and offered to move to Slack. Red before this PR.
  it('a group scope carries the item 163 rules: answer here, no repeat, no logging claims, ask with a default', () => {
    const out = buildSystemBlocks({ ...BASE_BLOCKS, chat_scope: '-1000000000001', chat_title: 'Test Group' }, DATE);
    expect(out).toContain('Answer only what was asked, and answer it here in this group');
    expect(out).toContain('do not repeat it');
    expect(out).toContain('Never say you are logging, saving, noting or capturing anything');
    expect(out).toContain('ask it with a default');
  });

  it('the DM with Zaal does not carry the group-only logging rule', () => {
    expect(buildSystemBlocks(BASE_BLOCKS, DATE)).not.toContain('Never say you are logging, saving, noting or capturing anything');
  });

  it('the private DM with Zaal carries no <community> block', () => {
    expect(buildSystemBlocks(BASE_BLOCKS, DATE)).not.toContain('<community>');
  });

  it('a group turn still carries no <human> or <tasks> block', () => {
    const out = buildSystemBlocks({ ...BASE_BLOCKS, chat_scope: '-1000000000001', chat_title: 'Test Group' }, DATE);
    expect(out).not.toContain('<human>');
    expect(out).not.toContain('<tasks>');
  });

  it('a member DM, a Discord channel and the board ask carry no <community> block', () => {
    for (const chat_scope of ['member-dm-424242', 'discord:123456', 'discord-dm:424242', 'cowork-board-untrusted']) {
      expect(buildSystemBlocks({ ...BASE_BLOCKS, chat_scope }, DATE)).not.toContain('<community>');
    }
  });

  it('isTelegramGroupScope matches only a negative chat id', () => {
    expect(isTelegramGroupScope('-1000000000001')).toBe(true);
    expect(isTelegramGroupScope('-5000000001')).toBe(true);
    for (const s of ['private', '424242', 'member-dm-424242', 'discord:-1', '-', '']) expect(isTelegramGroupScope(s)).toBe(false);
  });
});

// ── scope-true capability lines (card 10668, upgrade rows 3A and 5, 2026-11-10) ──

describe('buildSystemBlocks — capabilities line matches the scope', () => {
  const REPO_LINE = 'You can read the ZAO repo, the research library, the tasks board, and the ZABAL Bonfire graph';

  it('keeps the repo/board/Bonfire line in Zaal\'s DM', () => {
    expect(buildSystemBlocks(BASE_BLOCKS, DATE)).toContain(REPO_LINE);
  });

  it.each(['-1001234567890', 'member-dm-42', 'discord:123'])('drops it outside the DM (%s), where turns have no tools', (scope) => {
    const out = buildSystemBlocks({ ...BASE_BLOCKS, chat_scope: scope }, DATE);
    expect(out).not.toContain(REPO_LINE);
    expect(out).toContain('In this chat you have no tools');
  });
});

describe('PERSONA_DEFAULT — no stale group-capture claim', () => {
  it('does not say group captures are kept, and names the "tell Zaal" path', async () => {
    const { PERSONA_DEFAULT } = await import('../memory');
    expect(PERSONA_DEFAULT).not.toContain('Captures from group chats include the chat title');
    expect(PERSONA_DEFAULT).toContain('No tasks or captures are created from a group chat');
    // Group turns ARE archived per chat (memory.ts pushRecent -> appendArchive), so no "logged" claim.
    expect(PERSONA_DEFAULT).not.toContain('captured or logged');
    expect(PERSONA_DEFAULT).toContain('tell Zaal');
  });
});
