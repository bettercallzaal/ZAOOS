/**
 * Pure helper: is this DM plainly a question? Used so a question sent while an
 * await-reflection pending is armed falls through to the normal handler
 * instead of being logged as the reflection answer.
 *
 * Rule: true when the trimmed text ends with "?", or starts (case-insensitive)
 * with what, how, why, when, where or who. The auxiliary openers (can, could,
 * will, should, is, are, do, does, did) also start plain statements
 * ("Can confirm the deck shipped", "Will rest tomorrow"), so they only count
 * when the message is under 6 words.
 */
const ALWAYS_QUESTION_STARTS = /^(what|how|why|when|where|who)\b/i;
const SHORT_QUESTION_STARTS = /^(can|could|will|should|is|are|do|does|did)\b/i;

export function looksLikeQuestion(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (t.endsWith('?')) return true;
  if (ALWAYS_QUESTION_STARTS.test(t)) return true;
  const words = t.split(/\s+/).length;
  return words < 6 && SHORT_QUESTION_STARTS.test(t);
}
