/**
 * type-answers.ts - the wait that a question's "Type my own" tap opens (ORD-2528).
 *
 * The next message in the SAME chat and topic is the answer, for a limited time.
 * With no limit and no topic, a tap that was never followed up took a later,
 * unrelated message as the answer.
 */

export const TYPE_ANSWER_TTL_MS = 15 * 60_000;

/** The forum topic of a message. General and DMs have none. */
export function topicOf(m: { is_topic_message?: boolean; message_thread_id?: number } | undefined): number | undefined {
  return m?.is_topic_message ? m.message_thread_id : undefined;
}

export class TypeAnswers {
  private readonly waiting = new Map<string, { chatId: number; qid: string; expires: number }>();

  open(chatId: number, topic: number | undefined, qid: string, now = Date.now()): void {
    this.waiting.set(`${chatId}:${topic ?? 0}`, { chatId, qid, expires: now + TYPE_ANSWER_TTL_MS });
  }

  /** The question waiting in this chat and topic, if the wait has not expired. */
  get(chatId: number, topic: number | undefined, now = Date.now()): string | undefined {
    const w = this.waiting.get(`${chatId}:${topic ?? 0}`);
    return w && now < w.expires ? w.qid : undefined;
  }

  /** The question is answered: stop waiting for it in every topic of the chat. */
  close(chatId: number, qid: string): void {
    for (const [key, w] of this.waiting) {
      if (w.chatId === chatId && w.qid === qid) this.waiting.delete(key);
    }
  }
}
