// Shared catch handler for best-effort Telegram calls in index.ts (ORD-962).
// It still swallows the error and never rethrows, but it leaves one warn line
// so a failing reply or edit is visible in the logs instead of vanishing.

// Telegram 400s that are expected in normal use and would only be noise:
// editing a message to the text it already has, and answering a callback
// query after Telegram's answer window has closed.
const BENIGN_PATTERNS: readonly RegExp[] = [/message is not modified/i, /query is too old/i];

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  try {
    return String(err);
  } catch {
    return 'unprintable error';
  }
}

export function isBenignTelegramError(message: string): boolean {
  return BENIGN_PATTERNS.some((re) => re.test(message));
}

/** Returns a `.catch` handler that logs `[zoe/index] <site>: <message>` at warn, skipping benign Telegram 400s. */
export function logSwallowed(site: string): (err: unknown) => void {
  return (err: unknown): void => {
    try {
      const message = errorMessage(err);
      if (isBenignTelegramError(message)) return;
      console.warn(`[zoe/index] ${site}: ${message}`);
    } catch {
      // Logging must never turn a swallowed error into a thrown one.
    }
  };
}
