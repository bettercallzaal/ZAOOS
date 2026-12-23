/**
 * pending-answers.ts - "the last thing ZOE asked in a chat," so Zaal can answer
 * it by just typing (no swipe, no button).
 *
 * Since ORD-2528 (replaces the Jul 29 rule): General is a chat for people, so a
 * plain message there is NOT an answer. Only a direct reply to ZOE's message
 * (message-context.ts) or a button tap counts. Pushes still arm the qid here,
 * but no message handler consumes it.
 *
 * In-memory + last-write-wins. Resets on bot restart.
 */

const armed = new Map<number, string>(); // chatId -> qid

/** ZOE pushed something answerable to this chat; the next plain message answers it. */
export function armPendingAnswer(chatId: number, qid: string): void {
  armed.set(chatId, qid);
}

/** Consume the armed qid for this chat (returns + clears it), or undefined if none. */
export function takePendingAnswer(chatId: number): string | undefined {
  const qid = armed.get(chatId);
  if (qid !== undefined) armed.delete(chatId);
  return qid;
}

/** Read without consuming (for tests / diagnostics). */
export function peekPendingAnswer(chatId: number): string | undefined {
  return armed.get(chatId);
}

/** Clear a chat's armed answer without consuming a message (e.g. Zaal chatted instead). */
export function clearPendingAnswer(chatId: number): void {
  armed.delete(chatId);
}
