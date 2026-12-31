/**
 * agent-orders.ts - ZOE works the Notion Agent orders board like the other agents.
 *
 * Board: Notion data source 41f074f5-adac-813b-98fe-000b6b8e7180 (Eden Creators workspace).
 * Columns used: Order (title), Order ID, Status, Agent, Claimed at, Result, Details,
 * Tier, Urgent. "Zaal's answer" is never read for writes here: only Zaal writes it.
 *
 * Gate: ZOE_AGENT_ORDERS=1 (default OFF, never set in code). The Notion integration
 * token comes from NOTION_AGENT_ORDERS_TOKEN, a secret Zaal sets on the VPS. Nothing
 * here prints or stores it.
 *
 * Each tick (scheduler.ts, every 10 minutes):
 *   1. Rows with Agent = ZOE and Status = Open: set Status Claimed + Claimed at, then
 *      hand the row to ZOE's task list (tasks.ts applyTaskOps, source agent-orders:<page id>).
 *   2. Rows with Agent = ZOE and Status = Claimed whose local task is completed: prepend a
 *      stamped Result line and set Status Needs check. Never sets Done.
 */

import { applyTaskOps } from './tasks';
import { readTasks } from './memory';
import { featureRan } from './feature-ran';

export const AGENT_ORDERS_DATA_SOURCE_ID = '41f074f5-adac-813b-98fe-000b6b8e7180';
const NOTION_API = 'https://api.notion.com/v1';
const NOTION_VERSION = '2025-09-03';
const AGENT_NAME = 'ZOE';
const STAMP_TZ = 'America/New_York';
const RESULT_MAX_CHARS = 1900;

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface OrderRow {
  pageId: string;
  orderId: string;
  title: string;
  details: string;
  status: string;
  result: string;
  urgent: boolean;
  tier: string;
}

export interface NotionOrdersClient {
  queryRows(status: 'Open' | 'Claimed'): Promise<OrderRow[]>;
  patchRow(pageId: string, properties: Record<string, unknown>): Promise<void>;
}

export type LocalTaskState = 'missing' | 'open' | 'completed';

export interface AgentOrdersDeps {
  client: NotionOrdersClient;
  /** Hands the row to ZOE's task list. Throws on failure. */
  intake: (row: OrderRow) => Promise<void>;
  localTaskState: (pageId: string) => Promise<LocalTaskState>;
  now: () => Date;
}

export interface AgentOrdersTickResult {
  skipped?: 'flag-off';
  claimed: number;
  intakeFailed: number;
  reported: number;
}

export function agentOrdersEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ZOE_AGENT_ORDERS === '1';
}

export function sourceForPage(pageId: string): string {
  return `agent-orders:${pageId}`;
}

export function buildQueryBody(status: 'Open' | 'Claimed'): Record<string, unknown> {
  return {
    filter: {
      and: [
        { property: 'Agent', select: { equals: AGENT_NAME } },
        { property: 'Status', select: { equals: status } },
      ],
    },
    page_size: 50,
  };
}

export function buildClaimProperties(nowIso: string): Record<string, unknown> {
  return {
    Status: { select: { name: 'Claimed' } },
    'Claimed at': { date: { start: nowIso } },
  };
}

/** "[ZOE, VPS] HH:MM EST Sun 29 Nov: text" - time read from the system clock, New York zone. */
export function stampLine(now: Date, text: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: STAMP_TZ,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'short',
  }).formatToParts(now);
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  return `[ZOE, VPS] ${get('hour')}:${get('minute')} ${get('timeZoneName')} ${get('weekday')} ${get('day')} ${get('month')}: ${text}`;
}

/** Prepends a stamped Result line (newest first) and moves the row to Needs check. */
export function buildResultProperties(now: Date, previousResult: string, text: string): Record<string, unknown> {
  const line = stampLine(now, text);
  const combined = previousResult ? `${line}\n${previousResult}` : line;
  return {
    Result: { rich_text: [{ type: 'text', text: { content: combined.slice(0, RESULT_MAX_CHARS) } }] },
    Status: { select: { name: 'Needs check' } },
  };
}

function plainText(prop: unknown): string {
  const p = prop as { title?: Array<{ plain_text?: string }>; rich_text?: Array<{ plain_text?: string }> } | undefined;
  const parts = p?.title ?? p?.rich_text ?? [];
  return parts.map((t) => t.plain_text ?? '').join('');
}

export function rowFromPage(page: unknown): OrderRow {
  const p = page as {
    id: string;
    properties: Record<string, unknown>;
  };
  const props = p.properties;
  const idProp = props['Order ID'] as { unique_id?: { prefix?: string; number?: number } } | undefined;
  const orderId = idProp?.unique_id
    ? `${idProp.unique_id.prefix ?? ''}-${idProp.unique_id.number ?? ''}`
    : '';
  return {
    pageId: p.id,
    orderId,
    title: plainText(props['Order']),
    details: plainText(props['Details']),
    status: (props['Status'] as { select?: { name?: string } } | undefined)?.select?.name ?? '',
    result: plainText(props['Result']),
    urgent: (props['Urgent'] as { checkbox?: boolean } | undefined)?.checkbox === true,
    tier: (props['Tier'] as { select?: { name?: string } } | undefined)?.select?.name ?? '',
  };
}

/** Thin Notion REST client. The token is sent only in the Authorization header. */
export function notionOrdersClient(opts: { token: string; fetchImpl?: FetchLike }): NotionOrdersClient {
  const doFetch: FetchLike = opts.fetchImpl ?? ((url, init) => fetch(url, init));
  const headers = {
    Authorization: `Bearer ${opts.token}`,
    'Notion-Version': NOTION_VERSION,
    'Content-Type': 'application/json',
  };
  return {
    async queryRows(status) {
      const unavailable = `Agent Orders ${status} unavailable`;
      const res = await doFetch(`${NOTION_API}/data_sources/${AGENT_ORDERS_DATA_SOURCE_ID}/query`, {
        method: 'POST',
        headers,
        body: JSON.stringify(buildQueryBody(status)),
      }).catch(() => { throw new Error(unavailable); });
      if (!res.ok) throw new Error(`${unavailable}: HTTP ${res.status}`);
      try {
        const json = await res.json();
        if (Array.isArray(json?.results)) {
          const rows: OrderRow[] = json.results.map(rowFromPage);
          if (rows.every(row => row.pageId && row.status === status)) return rows;
        }
      } catch {
        // Do not include response bodies or parsing details in scheduler logs.
      }
      throw new Error(unavailable);
    },
    async patchRow(pageId, properties) {
      const res = await doFetch(`${NOTION_API}/pages/${encodeURIComponent(pageId)}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ properties }),
      });
      if (!res.ok) throw new Error(`notion patch failed: HTTP ${res.status}`);
    },
  };
}

/**
 * Create one row on the Agent orders board (ORD-1349: Discord feedback). The
 * caller builds the Notion `properties` object; this only sends it. Throws on a
 * non-2xx so the caller can log it at error level.
 */
export async function createOrderRow(
  opts: { token: string; fetchImpl?: FetchLike },
  properties: Record<string, unknown>,
): Promise<void> {
  const doFetch: FetchLike = opts.fetchImpl ?? ((url, init) => fetch(url, init));
  const res = await doFetch(`${NOTION_API}/pages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${opts.token}`,
      'Notion-Version': NOTION_VERSION,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ parent: { type: 'data_source_id', data_source_id: AGENT_ORDERS_DATA_SOURCE_ID }, properties }),
  });
  if (!res.ok) throw new Error(`notion create failed: HTTP ${res.status}`);
}

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export async function runAgentOrdersTick(
  deps: AgentOrdersDeps,
  env: NodeJS.ProcessEnv = process.env,
): Promise<AgentOrdersTickResult> {
  if (!agentOrdersEnabled(env)) return { skipped: 'flag-off', claimed: 0, intakeFailed: 0, reported: 0 };

  let claimed = 0;
  let intakeFailed = 0;
  let reported = 0;

  // Phase 1: claim open ZOE rows, then hand each to ZOE's task list.
  const open = await deps.client.queryRows('Open');
  for (const row of open) {
    const now = deps.now();
    await deps.client.patchRow(row.pageId, buildClaimProperties(now.toISOString()));
    try {
      if ((await deps.localTaskState(row.pageId)) === 'missing') await deps.intake(row);
      claimed++;
    } catch (err) {
      intakeFailed++;
      await deps.client.patchRow(
        row.pageId,
        buildResultProperties(deps.now(), row.result, `intake failed: ${errText(err)}`),
      );
    }
  }

  // Phase 2: report claimed rows whose local task has finished.
  const claimedRows = await deps.client.queryRows('Claimed');
  for (const row of claimedRows) {
    if ((await deps.localTaskState(row.pageId)) !== 'completed') continue;
    await deps.client.patchRow(
      row.pageId,
      buildResultProperties(deps.now(), row.result, 'ZOE finished this order. Zaal checks the result.'),
    );
    reported++;
  }

  featureRan('agent-orders', `claimed ${claimed}, reported ${reported}, intake-failed ${intakeFailed}`);
  return { claimed, intakeFailed, reported };
}

/** Live wiring: null when the token is unset, so the caller can log loudly. */
export function liveAgentOrdersDeps(env: NodeJS.ProcessEnv = process.env): AgentOrdersDeps | null {
  const token = env.NOTION_AGENT_ORDERS_TOKEN?.trim();
  if (!token) return null;
  return {
    client: notionOrdersClient({ token }),
    intake: async (row) => {
      const urgent = row.urgent;
      await applyTaskOps([
        {
          op: 'add',
          task: {
            title: `[${row.orderId || row.pageId}] ${row.title}`.slice(0, 200),
            description: row.details,
            status: 'pending',
            priority: urgent ? 'high' : 'med',
            source: sourceForPage(row.pageId),
            notes: [],
          },
        },
      ]);
    },
    localTaskState: async (pageId) => {
      const src = sourceForPage(pageId);
      const task = (await readTasks()).find((t) => t.source === src);
      if (!task) return 'missing';
      return task.status === 'completed' ? 'completed' : 'open';
    },
    now: () => new Date(),
  };
}
