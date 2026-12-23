// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

const mockStat = vi.hoisted(() => vi.fn());
const mockReadFile = vi.hoisted(() => vi.fn());
const mockWriteFile = vi.hoisted(() => vi.fn());
const mockMkdir = vi.hoisted(() => vi.fn());

vi.mock('node:fs', () => ({
  promises: { stat: mockStat, readFile: mockReadFile, writeFile: mockWriteFile, mkdir: mockMkdir },
}));

import {
  cleanupStaleContexts,
  clearMessageContext,
  getMessageContext,
  recordMessageContext,
} from '../message-context';
import { zoebotSendGate } from '../zoebot-group';

afterEach(() => vi.clearAllMocks());

// ensureContextStore: stat ZOE_HOME then stat CONTEXT_PATH → both exist
function stubBothExist() {
  mockStat.mockResolvedValue({ isDirectory: () => true }); // for both stat calls
}

function stubFileExists(data: Record<string, unknown>) {
  mockStat.mockResolvedValue({}); // both stat calls succeed
  mockReadFile.mockResolvedValue(JSON.stringify(data));
}

const CHAT = -100;

describe('the same message number in two chats', () => {
  it('finds a question that ZOEBOT moved to the DM by the id his reply carries', async () => {
    let file = '{}';
    mockStat.mockResolvedValue({});
    mockReadFile.mockImplementation(async () => file);
    mockWriteFile.mockImplementation(async (_path: string, data: string) => {
      file = data;
    });
    const gate = zoebotSendGate({ dmChatId: () => 42, memberCount: async () => 3 });
    vi.stubEnv('ZOEBOT_GROUP_ID', '-100456');
    const send = async () => ({ ok: true, result: { message_id: 501 } });
    const asked = (await gate(send as never, 'sendMessage' as never, { chat_id: -100456, text: 'How is the site?' } as never)) as unknown as { result: { message_id: number } };
    vi.unstubAllEnvs();
    expect(asked.result.message_id).not.toBe(501);
    await recordMessageContext(asked.result.message_id, { chatId: 42, qid: 'thezao-day' });
    expect((await getMessageContext(501, 42))?.qid).toBe('thezao-day');
  });
  it('keeps one record per chat', async () => {
    let file = '{}';
    mockStat.mockResolvedValue({});
    mockReadFile.mockImplementation(async () => file);
    mockWriteFile.mockImplementation(async (_path: string, data: string) => {
      file = data;
    });
    await recordMessageContext(5, { chatId: -100, qid: 'q-group' });
    await recordMessageContext(5, { chatId: 42, qid: 'q-dm' });
    expect((await getMessageContext(5, -100))?.qid).toBe('q-group');
    expect((await getMessageContext(5, 42))?.qid).toBe('q-dm');
    expect(await getMessageContext(5, -200)).toBeUndefined();
  });
});

// ── recordMessageContext ───────────────────────────────────────────────────────

describe('recordMessageContext', () => {
  it('writes the context entry to the store keyed by messageId string', async () => {
    stubFileExists({});
    mockWriteFile.mockResolvedValue(undefined);
    await recordMessageContext(101, { chatId: CHAT, qid: 'q-1', questionText: 'What is ZAO?' });
    const written = JSON.parse(mockWriteFile.mock.calls[mockWriteFile.mock.calls.length - 1][1]);
    expect(written['-100:101']).toBeDefined();
    expect(written['-100:101'].qid).toBe('q-1');
    expect(written['-100:101'].questionText).toBe('What is ZAO?');
  });

  it('preserves existing entries for other message IDs', async () => {
    stubFileExists({ '-100:200': { qid: 'q-old', ts: '2026-01-01T00:00:00Z' } });
    mockWriteFile.mockResolvedValue(undefined);
    await recordMessageContext(201, { chatId: CHAT, taskId: 'task-1' });
    const written = JSON.parse(mockWriteFile.mock.calls[mockWriteFile.mock.calls.length - 1][1]);
    expect(written['-100:200']).toBeDefined();
    expect(written['-100:201'].taskId).toBe('task-1');
  });
});

// ── getMessageContext ──────────────────────────────────────────────────────────

describe('getMessageContext', () => {
  it('returns the context for a known messageId', async () => {
    stubFileExists({ '-100:42': { qid: 'q-42', ts: '2026-07-17T10:00:00Z' } });
    const ctx = await getMessageContext(42, CHAT);
    expect(ctx?.qid).toBe('q-42');
  });

  it('returns undefined for an unknown messageId', async () => {
    stubFileExists({ '-100:99': { qid: 'q-99', ts: '2026-07-17T10:00:00Z' } });
    expect(await getMessageContext(404, CHAT)).toBeUndefined();
  });

  it('returns {} (empty object result → undefined) when file does not exist', async () => {
    // stat throws for the file → writeFile creates it, then readFile returns '{}'
    mockStat
      .mockResolvedValueOnce({}) // ZOE_HOME stat ok
      .mockRejectedValueOnce(new Error('ENOENT')); // file stat fails
    mockWriteFile.mockResolvedValue(undefined); // create empty file
    mockReadFile.mockResolvedValue('{}');
    expect(await getMessageContext(1, CHAT)).toBeUndefined();
  });
});

// ── clearMessageContext ────────────────────────────────────────────────────────

describe('clearMessageContext', () => {
  it('removes the entry and writes the updated map', async () => {
    stubFileExists({ '-100:50': { qid: 'q-50', ts: '2026-07-17T10:00:00Z' }, '-100:51': { qid: 'q-51', ts: '2026-07-17T10:00:00Z' } });
    mockWriteFile.mockResolvedValue(undefined);
    await clearMessageContext(50, CHAT);
    const written = JSON.parse(mockWriteFile.mock.calls[mockWriteFile.mock.calls.length - 1][1]);
    expect(written['-100:50']).toBeUndefined();
    expect(written['-100:51']).toBeDefined();
  });
});

// ── cleanupStaleContexts ──────────────────────────────────────────────────────

describe('cleanupStaleContexts', () => {
  it('removes entries older than maxAgeMs and returns count', async () => {
    const staleTs = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(); // 25h ago
    const freshTs = new Date(Date.now() - 1 * 60 * 60 * 1000).toISOString();  // 1h ago
    stubFileExists({ '-100:1': { qid: 'stale', ts: staleTs }, '-100:2': { qid: 'fresh', ts: freshTs } });
    mockWriteFile.mockResolvedValue(undefined);
    const removed = await cleanupStaleContexts(24 * 60 * 60 * 1000);
    expect(removed).toBe(1);
    const written = JSON.parse(mockWriteFile.mock.calls[mockWriteFile.mock.calls.length - 1][1]);
    expect(written['-100:1']).toBeUndefined();
    expect(written['-100:2']).toBeDefined();
  });

  it('returns 0 and does not write when no entries are stale', async () => {
    const freshTs = new Date(Date.now() - 1 * 60 * 60 * 1000).toISOString();
    stubFileExists({ '-100:1': { qid: 'fresh', ts: freshTs } });
    mockWriteFile.mockResolvedValue(undefined);
    const removed = await cleanupStaleContexts(24 * 60 * 60 * 1000);
    expect(removed).toBe(0);
    // writeFile called only for ensureContextStore (not for the map update)
    const lastCall = mockWriteFile.mock.calls.filter(c => !c[0].endsWith('.json') || JSON.parse(c[1] as string)['-100:1']);
    expect(lastCall.length).toBe(0); // no map rewrite when nothing removed
  });

  it('keeps entries with invalid timestamps (NaN age comparison is false, not an exception)', async () => {
    // new Date('not-a-date').getTime() → NaN; NaN > maxAgeMs → false; entry NOT removed
    stubFileExists({ '-100:1': { qid: 'bad', ts: 'not-a-date' } });
    mockWriteFile.mockResolvedValue(undefined);
    const removed = await cleanupStaleContexts(1000);
    expect(removed).toBe(0);
  });
});
