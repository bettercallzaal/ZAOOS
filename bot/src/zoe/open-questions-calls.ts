/**
 * open-questions-calls.ts - what the open questions keep in memory: one count of the sends and edits the open questions
 * make in ZAAL BOTZ, shared by the pass (open-questions.ts) and his taps and
 * replies (open-question-tap.ts).
 *
 * The chat breaker (bot-update-guards.ts) refuses a chat for 5 minutes above 8
 * of them in 60 seconds. It counts in memory, so this does too: a restart clears
 * both. Calls are taken before they are made, in one step without an await, so
 * a pass and a tap at the same moment cannot both use the last one.
 */
import { breakerOptionsFromEnv, DEFAULT_BREAKER_MAX, DEFAULT_BREAKER_WINDOW_MS } from '../bot-update-guards';

/** The breaker sees a call a little after it is taken here. */
export const WINDOW_MARGIN_MS = 5_000;
/** Calls a pass leaves free for his next taps. */
export const SPARE_FOR_TAPS = 2;

let taken: number[] = [];

/** Take `n` calls if they fit with `spare` left free. False = do not make them. */
export function takeCalls(n: number, spare: number, nowMs: number): boolean {
  const breaker = breakerOptionsFromEnv(process.env);
  const since = nowMs - (breaker.windowMs ?? DEFAULT_BREAKER_WINDOW_MS) - WINDOW_MARGIN_MS;
  taken = taken.filter((t) => t > since);
  if (taken.length + n + spare > (breaker.max ?? DEFAULT_BREAKER_MAX)) return false;
  for (let i = 0; i < n; i++) taken.push(nowMs);
  return true;
}

/** Messages whose buttons a tap has taken off. After a restart a pass edits such
 *  a message once more, which is safe. */
const cleared = new Set<number>();
export const markCleared = (messageId: number): void => void cleared.add(messageId);
/** Was it cleared? Asked once, then forgotten. */
export const takeCleared = (messageId: number): boolean => cleared.delete(messageId);

/** For tests, and nothing else: what a restart does. */
export function forgetAll(): void {
  taken = [];
  cleared.clear();
}
