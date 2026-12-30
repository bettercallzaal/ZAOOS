/**
 * concierge-error-reply.ts - the one line ZOE sends when a concierge turn fails.
 *
 * Before this file the catch in index.ts dispatchConcierge replied
 * `(concierge error - <raw message>)` in every scope. On 2026-11-10 at 13:37
 * UTC that put the claude CLI's raw result JSON ("api_error_status 401 ...
 * Failed to authenticate") into the ZAO Devz group, when Zaal asked for a
 * weekly recap. The cause, read from the VPS journal the same day, was "401
 * OAuth access token has expired": the Max-plan login under ~/.claude on the
 * host had lapsed, and the hourly auth probe had already logged it.
 *
 * An auth failure is not something a group member can act on, and the raw text
 * reads as a crash. So an auth failure becomes one plain sentence:
 *   - in a group: says ZOE cannot answer and that Zaal has to sign her back in;
 *   - in Zaal's DM: names his fix step (run `claude`, then /login, on the host).
 * Every other failure: one plain sentence in a group, the raw line in the DM.
 * On 2026-12-30 at 08:11 UTC the raw "claude CLI returned empty result" line,
 * session id included, was posted into Zabal's DevTopIA. index.ts still logs
 * the full message before it calls this, so nothing is lost for debugging.
 *
 * One case is not a failure at all: the prompt tells ZOE to answer with an empty
 * message when a group message is not for it, and claude-cli.ts raises that as a
 * CliError of kind 'empty'. In a group that means send nothing (null). The
 * 08:11 line above was this case: the message was for another bot.
 *
 * Pure, so it is tested without importing index.ts (agent-loops.md rule 21).
 */

import { CliAuthError, CliError } from '../hermes/claude-cli';

export const AUTH_FAIL_GROUP_LINE =
  "I can't answer right now: my Claude login on the server has expired. Zaal needs to sign me back in.";

export const AUTH_FAIL_DM_LINE =
  "I can't reach Claude: my login on the server has expired. Fix: open a terminal on the VPS, run `claude`, then /login.";

export const FAIL_GROUP_LINE = "Something went wrong and I couldn't answer that one. Please ask me again.";

export function isAuthFailure(err: unknown): boolean {
  if (err instanceof CliAuthError) return true;
  return err instanceof CliError && err.kind === 'auth';
}

export function conciergeErrorReply(err: unknown, scope: 'private' | string): string | null {
  if (isAuthFailure(err)) return scope === 'private' ? AUTH_FAIL_DM_LINE : AUTH_FAIL_GROUP_LINE;
  if (scope !== 'private') {
    return err instanceof CliError && err.kind === 'empty' ? null : FAIL_GROUP_LINE;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return `(concierge error - ${msg.slice(0, 200)})`;
}
