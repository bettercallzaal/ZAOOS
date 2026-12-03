import { afterEach, describe, expect, it, vi } from 'vitest';

const { featureRan } = vi.hoisted(() => ({ featureRan: vi.fn() }));
vi.mock('../feature-ran', () => ({ featureRan }));

import { createOrderRow } from '../agent-orders';
import {
  allowFeedbackCard,
  buildFeedbackOrderProperties,
  FEEDBACK_PER_PERSON_PER_HOUR,
  FEEDBACK_PER_SERVER_PER_DAY,
  feedbackToOrdersEnabled,
  newFeedbackLimiter,
  writeFeedbackOrder,
} from '../discord-feedback';

const post = {
  guildName: 'ZM',
  channelName: 'feedback',
  authorName: 'Tester One',
  content: 'The Sparkz player skips on my phone when I switch tabs',
  url: 'https://discord.com/channels/1/2/3',
  postedAt: new Date('2026-12-03T12:00:00Z'),
};
const ON = {
  ZOE_DISCORD_FEEDBACK_TO_ORDERS: '1',
  NOTION_AGENT_ORDERS_TOKEN: 'tok-[REDACTED]',
} as NodeJS.ProcessEnv;

interface Props {
  Order: { title: { text: { content: string } }[] };
  Agent: unknown;
  Status: unknown;
  Tier?: unknown;
  Details: { rich_text: { text: { content: string } }[] };
}
type CreateFn = (opts: { token: string }, properties: Record<string, unknown>) => Promise<void>;

afterEach(() => {
  vi.restoreAllMocks();
  featureRan.mockClear();
});

describe('flag', () => {
  it('is off unless exactly 1', () => {
    expect(feedbackToOrdersEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(
      feedbackToOrdersEnabled({ ZOE_DISCORD_FEEDBACK_TO_ORDERS: 'true' } as NodeJS.ProcessEnv),
    ).toBe(false);
    expect(feedbackToOrdersEnabled(ON)).toBe(true);
  });

  it('flag off makes no Notion call', async () => {
    const create = vi.fn<CreateFn>(async () => {});
    await writeFeedbackOrder(post, create, { NOTION_AGENT_ORDERS_TOKEN: 'x' } as NodeJS.ProcessEnv);
    expect(create).not.toHaveBeenCalled();
  });
});

describe('row', () => {
  it('flag on creates one row with the expected properties and an untrusted label', async () => {
    const create = vi.fn<CreateFn>(async () => {});
    await writeFeedbackOrder(post, create, ON);
    expect(create).toHaveBeenCalledTimes(1);
    const props = create.mock.calls[0][1] as unknown as Props;
    expect(props.Order.title[0].text.content).toBe(
      'Discord feedback from Tester One in #feedback: The Sparkz player skips on my phone when I switch tabs',
    );
    expect(props.Agent).toEqual({ select: { name: 'Orca orchestrator' } });
    expect(props.Status).toEqual({ select: { name: 'Open' } });
    expect(props.Tier).toBeUndefined();
    const details = props.Details.rich_text[0].text.content as string;
    expect(details).toContain('UNTRUSTED MEMBER TEXT');
    expect(details).toContain('> The Sparkz player skips');
    expect(details).toContain(post.url);
  });

  it('title is capped and details stay under the Notion text limit', () => {
    const long = buildFeedbackOrderProperties({
      ...post,
      content: 'x'.repeat(5000),
    }) as unknown as Props;
    expect((long.Order.title[0].text.content as string).length).toBeLessThan(160);
    expect((long.Details.rich_text[0].text.content as string).length).toBeLessThan(2000);
  });

  it('a Notion error is logged at error level and does not throw', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const create = vi.fn<CreateFn>(async () => {
      throw new Error('notion create failed: HTTP 500');
    });
    await expect(writeFeedbackOrder(post, create, ON)).resolves.toBeUndefined();
    expect(err).toHaveBeenCalled();
    expect(featureRan).not.toHaveBeenCalled();
  });

  it('missing token logs and makes no call', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const create = vi.fn<CreateFn>(async () => {});
    await writeFeedbackOrder(post, create, {
      ZOE_DISCORD_FEEDBACK_TO_ORDERS: '1',
    } as NodeJS.ProcessEnv);
    expect(create).not.toHaveBeenCalled();
    expect(err).toHaveBeenCalled();
  });
});

describe('caps (the order path sits behind the same limiter as the board card)', () => {
  it('per person per hour and per server per day hold', () => {
    const s = newFeedbackLimiter();
    const t = 1_000_000;
    for (let i = 0; i < FEEDBACK_PER_PERSON_PER_HOUR; i++)
      expect(allowFeedbackCard(s, 'u1', t)).toBe(true);
    expect(allowFeedbackCard(s, 'u1', t)).toBe(false);
    const s2 = newFeedbackLimiter();
    for (let i = 0; i < FEEDBACK_PER_SERVER_PER_DAY; i++)
      expect(allowFeedbackCard(s2, `u${i}`, t)).toBe(true);
    expect(allowFeedbackCard(s2, 'new', t)).toBe(false);
  });
});

describe('createOrderRow', () => {
  it('POSTs a page into the Agent orders data source, token only in the header', async () => {
    const fetchImpl = vi.fn(
      async (_url: string, _init: RequestInit) => new Response('{}', { status: 200 }),
    );
    await createOrderRow(
      { token: 'tok-[REDACTED]', fetchImpl },
      { Status: { select: { name: 'Open' } } },
    );
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.notion.com/v1/pages');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string).parent.data_source_id).toBe(
      '41f074f5-adac-813b-98fe-000b6b8e7180',
    );
    expect(init.body as string).not.toContain('tok-');
  });

  it('throws on a non-2xx', async () => {
    const fetchImpl = vi.fn(
      async (_url: string, _init: RequestInit) => new Response('no', { status: 400 }),
    );
    await expect(createOrderRow({ token: 't', fetchImpl }, {})).rejects.toThrow('HTTP 400');
  });
});
