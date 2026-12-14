import { test } from 'vitest';
import assert from 'node:assert/strict';

import { isTrustedInboxSender } from '../brief.ts';

test('counts the public contact address', () => {
  assert.equal(isTrustedInboxSender('The ZAO <info@thezao.com>', ''), true);
});

test('counts an address from the private trusted list, any case, with spaces', () => {
  assert.equal(isTrustedInboxSender('Someone <Forwarder@Example.com>', ' other@example.org , forwarder@example.com '), true);
});

test('counts the display name', () => {
  assert.equal(isTrustedInboxSender('Zaal Panthaki <x@example.net>', undefined), true);
});

test('does not count a stranger, and an empty list entry matches nothing', () => {
  assert.equal(isTrustedInboxSender('Jane Doe <jane.doe@example.com>', ',, ,'), false);
  assert.equal(isTrustedInboxSender('', ''), false);
});
