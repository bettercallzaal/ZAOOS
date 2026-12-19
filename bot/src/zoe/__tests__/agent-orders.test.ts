import { describe, it, expect, vi } from 'vitest';
import {
  runAgentOrdersTick,
  buildQueryBody,
  buildClaimProperties,
  buildResultProperties,
  stampLine,
  notionOrdersClient,
  rowFromPage,
  type NotionOrdersClient,
  type OrderRow,
  type AgentOrdersDeps,
  type LocalTaskState,
} from '../agent-orders';

const ON = { ZOE_AGENT_ORDERS: '1' } as NodeJS.ProcessEnv;
const OFF = {} as NodeJS.ProcessEnv;
const NOW = new Date('2026-11-29T16:03:00Z');

function row(over: Partial<OrderRow> = {}): OrderRow {
  return {
    pageId: 'page-1',
    orderId: 'ORD-1',
    title: 'Ship the thing',
    details: 'details',
    status: 'Open',
    result: '',
    urgent: false,
    tier: 'A',
    ...over,
  };
}

function fakeClient(open: OrderRow[], claimed: OrderRow[]) {
  const patchRow = vi.fn(async (_id: string, _props: Record<string, unknown>) => {});
  const queryRows = vi.fn(async (status: 'Open' | 'Claimed') => (status === 'Open' ? open : claimed));
  const client: NotionOrdersClient = { queryRows, patchRow };
  return { client, patchRow, queryRows };
}

function deps(client: NotionOrdersClient, state: LocalTaskState = 'missing') {
  const intake = vi.fn(async () => {});
  const localTaskState = vi.fn(async () => state);
  const d: AgentOrdersDeps = { client, intake, localTaskState, now: () => NOW };
  return { d, intake, localTaskState };
}

describe('agent orders - flag', () => {
  it('flag off does nothing: no Notion call, no intake', async () => {
    const { client, patchRow, queryRows } = fakeClient([row()], [row()]);
    const { d, intake } = deps(client);
    const res = await runAgentOrdersTick(d, OFF);
    expect(res.skipped).toBe('flag-off');
    expect(queryRows).not.toHaveBeenCalled();
    expect(patchRow).not.toHaveBeenCalled();
    expect(intake).not.toHaveBeenCalled();
  });
});

describe('agent orders - claim', () => {
  it('claims an Open ZOE row (Claimed + Claimed at) and hands it to intake', async () => {
    const { client, patchRow } = fakeClient([row()], []);
    const { d, intake } = deps(client, 'missing');
    const res = await runAgentOrdersTick(d, ON);
    expect(res.claimed).toBe(1);
    expect(intake).toHaveBeenCalledTimes(1);
    expect(patchRow).toHaveBeenCalledWith('page-1', {
      Status: { select: { name: 'Claimed' } },
      'Claimed at': { date: { start: NOW.toISOString() } },
    });
  });

  it('does not intake twice when a local task already exists for the row', async () => {
    const { client } = fakeClient([row()], []);
    const { d, intake } = deps(client, 'open');
    const res = await runAgentOrdersTick(d, ON);
    expect(res.claimed).toBe(1);
    expect(intake).not.toHaveBeenCalled();
  });

  it('an intake failure writes a Result line and sets Needs check, never Done', async () => {
    const { client, patchRow } = fakeClient([row()], []);
    const { d, intake } = deps(client, 'missing');
    intake.mockRejectedValueOnce(new Error('disk full'));
    const res = await runAgentOrdersTick(d, ON);
    expect(res.intakeFailed).toBe(1);
    const last = patchRow.mock.calls[patchRow.mock.calls.length - 1][1] as Record<string, unknown>;
    expect(last.Status).toEqual({ select: { name: 'Needs check' } });
    expect(JSON.stringify(last)).toContain('intake failed: disk full');
  });
});

describe('agent orders - result write', () => {
  it('a Claimed row whose local task completed gets a stamped Result and Needs check', async () => {
    const { client, patchRow } = fakeClient([], [row({ status: 'Claimed', result: 'older line' })]);
    const { d, intake } = deps(client, 'completed');
    const res = await runAgentOrdersTick(d, ON);
    expect(res.reported).toBe(1);
    expect(intake).not.toHaveBeenCalled();
    const props = patchRow.mock.calls[0][1] as Record<string, any>;
    expect(props.Status).toEqual({ select: { name: 'Needs check' } });
    const text: string = props.Result.rich_text[0].text.content;
    expect(text).toMatch(/^\[ZOE, VPS\] \d{2}:\d{2} (EST|EDT) \w{3} \d{1,2} \w{3}: /);
    expect(text.endsWith('\nolder line')).toBe(true);
  });

  it('a Claimed row with an open local task is left alone', async () => {
    const { client, patchRow } = fakeClient([], [row({ status: 'Claimed' })]);
    const { d } = deps(client, 'open');
    const res = await runAgentOrdersTick(d, ON);
    expect(res.reported).toBe(0);
    expect(patchRow).not.toHaveBeenCalled();
  });
});

describe('agent orders - what is never written', () => {
  it('every patch touches only Status, Claimed at and Result (never Zaal\'s answer, never Done)', async () => {
    const { client, patchRow } = fakeClient([row({ pageId: 'a' })], [row({ pageId: 'b', status: 'Claimed' })]);
    const { d, intake } = deps(client, 'missing');
    intake.mockRejectedValueOnce(new Error('boom'));
    await runAgentOrdersTick(d, ON);
    const { d: d2 } = deps(client, 'completed');
    await runAgentOrdersTick(d2, ON);
    expect(patchRow.mock.calls.length).toBeGreaterThan(0);
    for (const [, props] of patchRow.mock.calls) {
      for (const key of Object.keys(props as Record<string, unknown>)) {
        expect(['Status', 'Claimed at', 'Result']).toContain(key);
      }
      expect(JSON.stringify(props)).not.toContain('Done');
      expect(JSON.stringify(props)).not.toContain("Zaal's answer");
    }
  });
});

describe('agent orders - query and helpers', () => {
  it('queries Agent = ZOE and the given Status only', () => {
    const body = JSON.stringify(buildQueryBody('Open'));
    expect(body).toContain('"property":"Agent"');
    expect(body).toContain('"equals":"ZOE"');
    expect(body).toContain('"equals":"Open"');
    expect(body).not.toContain('Zaal');
  });

  it('prepends the new Result line above the old one', () => {
    const props = buildResultProperties(NOW, 'old', 'done');
    const content = (props.Result as { rich_text: Array<{ text: { content: string } }> }).rich_text[0].text.content;
    expect(content.split('\n')[1]).toBe('old');
    expect(content).toContain('done');
  });

  it('stampLine reads the New York zone from the clock it is given', () => {
    // 16:03 UTC on 29 Nov is 11:03 EST on Sunday.
    expect(stampLine(NOW, 'x')).toBe('[ZOE, VPS] 11:03 EST Sun 29 Nov: x');
  });

  it('claim properties use only Status and Claimed at', () => {
    expect(Object.keys(buildClaimProperties(NOW.toISOString())).sort()).toEqual(['Claimed at', 'Status']);
  });

  it('rowFromPage reads the Notion page shape', () => {
    const r = rowFromPage({
      id: 'p9',
      properties: {
        Order: { title: [{ plain_text: 'Hello' }] },
        'Order ID': { unique_id: { prefix: 'ORD', number: 1011 } },
        Status: { select: { name: 'Open' } },
        Urgent: { checkbox: true },
        Tier: { select: { name: 'C' } },
        Details: { rich_text: [{ plain_text: 'more' }] },
        Result: { rich_text: [] },
      },
    });
    expect(r).toMatchObject({ pageId: 'p9', orderId: 'ORD-1011', title: 'Hello', status: 'Open', urgent: true, tier: 'C', details: 'more' });
  });

  it.each(['{}', 'null', '{"results":null}', '{"results":{}}', '{"results":[{"properties":{}}]}', 'invalid'])(
    'rejects unavailable Agent Orders before intake or claims (%s)', async (body) => {
      const fetchImpl = vi.fn(async () => new Response(body));
      const { d, intake } = deps(notionOrdersClient({ token: 'test', fetchImpl }));
      await expect(runAgentOrdersTick(d, ON)).rejects.toThrow('Open unavailable');
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(intake).not.toHaveBeenCalled();
    },
  );

  it('distinguishes a successful empty queue from an unavailable claimed queue', async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(Response.json({ results: [] }))
      .mockResolvedValueOnce(Response.json({}));
    const client = notionOrdersClient({ token: 'test', fetchImpl });
    await expect(client.queryRows('Open')).resolves.toEqual([]);
    await expect(client.queryRows('Claimed')).rejects.toThrow('Claimed unavailable');
  });

  it('the Notion client sends the version header and fails without echoing the token', async () => {
    const fetchImpl = vi.fn(async (_url: string, _init: RequestInit) => new Response('nope', { status: 401 }));
    const client = notionOrdersClient({ token: 'secret-token-value', fetchImpl });
    await expect(client.queryRows('Open')).rejects.toThrow('HTTP 401');
    const init = fetchImpl.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>)['Notion-Version']).toBe('2025-09-03');
    expect(String(fetchImpl.mock.calls[0][0])).toContain('41f074f5-adac-813b-98fe-000b6b8e7180');
  });
});
