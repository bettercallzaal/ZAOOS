import { describe, expect, it } from 'vitest';
import { looksLikeQuestion } from '../looks-like-question';

describe('looksLikeQuestion', () => {
  it('treats "What can u do" as a question', () => {
    expect(looksLikeQuestion('What can u do')).toBe(true);
  });
  it('treats a trailing question mark as a question', () => {
    expect(looksLikeQuestion("what's on today?")).toBe(true);
    expect(looksLikeQuestion('shipped it, ok?  ')).toBe(true);
  });
  it('keeps a normal reflection as not a question', () => {
    expect(looksLikeQuestion('Good day, shipped the hats fix and slept ok')).toBe(false);
  });
  it('does not treat a long do/did reflection as a question', () => {
    expect(looksLikeQuestion('Did the workout. Tomorrow: finish the deck')).toBe(false);
  });
  it('treats a short do/does/did opener as a question', () => {
    expect(looksLikeQuestion('Do you remember the plan')).toBe(true);
  });
  it('does not treat a long statement that opens with an auxiliary as a question', () => {
    expect(looksLikeQuestion('Can confirm the deck shipped and the hats fix is live')).toBe(false);
    expect(looksLikeQuestion('Will rest tomorrow, long day and a late night')).toBe(false);
    expect(looksLikeQuestion('Is what it is, slow day but the PR landed')).toBe(false);
  });
  it('treats a short auxiliary opener as a question', () => {
    expect(looksLikeQuestion('Can you post it')).toBe(true);
  });
  it('does not match words that merely begin with a keyword', () => {
    expect(looksLikeQuestion('Whatever, long day and I am tired now')).toBe(false);
    expect(looksLikeQuestion('')).toBe(false);
  });
});
