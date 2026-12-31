import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Three scanners each keep their own email allowlist. An address added back to
 * one of them stops being redacted or blocked, and no behaviour test notices,
 * so the exact lists are pinned here.
 */
const PUBLIC_ADDRESSES = [
  'hello@thezao.com',
  'info@thezao.com',
  'support@thezao.com',
  'zaal@bettercallzaal.com',
  'zoe-zao@agentmail.to',
];

// Public no-reply role address, used in commit trailers. git-pii-scan only.
const NO_REPLY = 'noreply@anthropic.com';

// The fixed SSH address in GitHub clone links, not a mailbox. git-pii-scan only.
const GIT_SSH = 'git@github.com';

function allowlist(path: string, block: RegExp): string[] {
  const source = readFileSync(resolve(__dirname, '..', path), 'utf8');
  const body = source.match(block)?.[1];
  if (!body) throw new Error(`no email allowlist found in scripts/${path}`);
  const addresses = body.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) ?? [];
  return [...new Set(addresses)].sort();
}

describe('scanner email allowlists', () => {
  it.each([
    ['git-pii-scan.py', /^EMAIL_ALLOW = \{([\s\S]*?)^\}/m, [...PUBLIC_ADDRESSES, NO_REPLY, GIT_SSH]],
    ['bonfire-ingest/pii_scan.py', /^EMAIL_ALLOWLIST = \{([\s\S]*?)^\}/m, PUBLIC_ADDRESSES],
    ['zoe/nightly-redact.mjs', /^const EMAIL_ALLOW = new Set\(\[(.*?)\]\);/m, PUBLIC_ADDRESSES],
  ])('%s allows exactly the public addresses', (path, block, expected) => {
    expect(allowlist(path, block)).toEqual([...expected].sort());
  });
});
