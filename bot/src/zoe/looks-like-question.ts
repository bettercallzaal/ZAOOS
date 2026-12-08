/**
 * Pure helper: is this DM plainly a question? Used so a question sent while an
 * await-reflection pending is armed falls through to the normal handler
 * instead of being logged as the reflection answer.
 *
 * Rule: true when the trimmed text ends with "?", or starts (case-insensitive)
 * with what, how, why, when, where, who, can, could, will, should, is, are.
 * "do" / "does" / "did" only count when the message is under 6 words, so a
 * long reflection like "Did the workout. Tomorrow: finish the deck" stays false.
 */
const ALWAYS_QUESTION_STARTS = /^(what|how|why|when|where|who|can|could|will|should|is|are)\b/i;
const SHORT_QUESTION_STARTS = /^(do|does|did)\b/i;

export function looksLikeQuestion(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (t.endsWith('?')) return true;
  if (ALWAYS_QUESTION_STARTS.test(t)) return true;
  const words = t.split(/\s+/).length;
  return words < 6 && SHORT_QUESTION_STARTS.test(t);
}
