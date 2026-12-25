/**
 * open-questions-calls.ts - one count of the sends and edits the open questions
 * make in ZAAL BOTZ, shared by the pass (open-questions.ts) and the thank-you
 * after a reply (open-question-tap.ts).
 *
 * The chat breaker (bot-update-guards.ts) refuses a chat for 5 minutes above 8
 * of them in 60 seconds. ZOE's other messages use the same 8 and do not come
 * back when they are refused, so 3 always stay free for them. What is left goes
 * to the next question first and to taking off old buttons last.
 *
 * The breaker counts in memory, so this does too: a restart clears both. Calls
 * are taken before they are made, in one step without an await, so two callers
 * at the same moment cannot both use the last one.
 */
import { breakerOptionsFromEnv, DEFAULT_BREAKER_MAX, DEFAULT_BREAKER_WINDOW_MS } from '../bot-update-guards';

/** The breaker sees a call a little after it is taken here. */
export const WINDOW_MARGIN_MS = 5_000;

/** Calls that stay free, by what the call is for. Of 8: 5 with a thank-you, 4
 *  with a question or a reminder, 2 with an old message whose buttons come off.
 *  So BOT_BREAKER_MAX must be 7 or more for all three to happen. */
export const KEEP_FREE = { thanks: 3, question: 4, tidy: 6 } as const;

let taken: number[] = [];

/** Take `n` calls if enough stay free. False = do not make them. */
export function takeCalls(n: number, what: keyof typeof KEEP_FREE, nowMs: number): boolean {
  const breaker = breakerOptionsFromEnv(process.env);
  const since = nowMs - (breaker.windowMs ?? DEFAULT_BREAKER_WINDOW_MS) - WINDOW_MARGIN_MS;
  taken = taken.filter((t) => t > since);
  if (taken.length + n + KEEP_FREE[what] > (breaker.max ?? DEFAULT_BREAKER_MAX)) return false;
  for (let i = 0; i < n; i++) taken.push(nowMs);
  return true;
}

/** For tests, and nothing else: what a restart does. */
export function forgetCalls(): void {
  taken = [];
}
