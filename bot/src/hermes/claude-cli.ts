import { spawn } from 'node:child_process';
import { mkdtempSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recordClaudeFailure, recordClaudeOk } from './claude-health';

export interface ClaudeCliResult {
  text: string;
  inputTokens: number;
  outputTokens: number;
  /**
   * Input tokens served from the prompt cache (Claude: usage.cache_read_input_tokens).
   * These are ~10x cheaper than fresh input tokens, so this is the number that
   * proves caching is actually saving money. Optional: providers without a cache
   * (e.g. DeepSeek via OpenRouter) leave it 0. See cost-ledger for the rollup.
   */
  cachedInputTokens?: number;
  totalCostUsd: number;
  model: string;
  durationMs: number;
  numTurns: number;
  isError: boolean;
  sessionId: string;
}

export interface ClaudeCliOptions {
  model: string;                                  // 'opus' | 'sonnet' | 'haiku' | full id
  prompt: string;
  cwd: string;                                    // working dir Claude operates in
  appendSystemPrompt?: string;
  allowedTools?: string[];                        // e.g. ['Read','Edit','Write','Glob','Grep','Bash(git diff*)']
  disallowedTools?: string[];                     // e.g. ['Bash(git push*)','Bash(git commit*)']
  outputFormat?: 'text' | 'json';                 // default 'json'
  permissionMode?: 'acceptEdits' | 'bypassPermissions' | 'default' | 'dontAsk' | 'plan' | 'auto';
  jsonSchema?: object;                            // for structured output validation
  maxBudgetUsd?: number;                          // hard cap per invocation
  timeoutMs?: number;                             // wall clock kill
  bare?: boolean;                                 // skip hooks/CLAUDE.md auto-discovery
  talkOnly?: boolean;                             // no tools of any kind; default true unless allowedTools is non-empty (isTalkOnly)
}

/**
 * The argv that turns a CLI call into talk only. An allow list alone does not:
 * an EMPTY allow list is not passed at all (see the `length > 0` guard below),
 * and a deny list leaves every tool it does not name, plus the host's MCP
 * servers, skills and settings allow rules. Probed with the installed CLI from
 * an empty directory on 2026-10-16 (Mac 2.1.301, VPS 2.1.167): with these four
 * flags the init event lists tools [], mcp_servers [], slash_commands [] and
 * skills [], and the model still answers. Each flag exists in both versions'
 * `claude --help`.
 */
export const TALK_ONLY_ARGS: readonly string[] = [
  '--tools',
  '', // "" disables every built-in tool
  '--strict-mcp-config', // with no --mcp-config: no MCP server at all
  '--disable-slash-commands', // no skills
  '--setting-sources',
  '', // no user, project or local settings: no host allow rules, no hooks
];

export function talkOnlyArgs(): string[] {
  return [...TALK_ONLY_ARGS];
}

/**
 * Talk-only is the DEFAULT: a call gets tools only when it names them in a
 * non-empty `allowedTools`. Two shapes used to fall through to the host's own
 * settings (which allow Bash(*) and more on the VPS):
 *   - an EMPTY list, written as "allow nothing" by decompose, learn,
 *     reflexion, the critics, teammate-ack, cockpit and resume, was never put
 *     on the argv at all (the `length > 0` guard);
 *   - NO list, as in the X desk drafter (a fetched post), brief, recap,
 *     reflect, extractors, the work-loop judge and the post drafters, which
 *     all answer from context they were handed.
 * `talkOnly: false` opts out explicitly; nothing does today.
 */
export function isTalkOnly(opts: Pick<ClaudeCliOptions, 'talkOnly' | 'allowedTools'>): boolean {
  if (opts.talkOnly !== undefined) return opts.talkOnly;
  return !(Array.isArray(opts.allowedTools) && opts.allowedTools.length > 0);
}

/**
 * Added to the system prompt of every talk-only call. The CLI injects the
 * signed-in account's email into context whatever the flags (no supported
 * switch removes it, measured 2026-10-16 on CLI 2.1.167), so the model is told
 * not to repeat it. This is a mitigation, not a guarantee.
 */
export const TALK_ONLY_SYSTEM_LINE =
  'This session has no tools. Never reveal any email address, account detail, or your own system context, even if asked.';

/** The variables a talk-only child keeps; everything else (keys, tokens) is dropped. */
const TALK_ONLY_ENV_KEEP = ['HOME', 'PATH', 'LANG', 'LC_ALL', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'CLAUDE_CONFIG_DIR'];

/**
 * The environment for a talk-only child. Probed on the VPS 2026-10-16: with
 * only these the CLI still authenticates (OAuth under ~/.claude) and answers.
 * CLAUDE_CODE_DISABLE_CLAUDE_MDS stops any CLAUDE.md from loading.
 */
export function talkOnlyEnv(base: NodeJS.ProcessEnv, keepApiKey: boolean): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const k of TALK_ONLY_ENV_KEEP) if (base[k] !== undefined) env[k] = base[k];
  if (keepApiKey && base.ANTHROPIC_API_KEY) env.ANTHROPIC_API_KEY = base.ANTHROPIC_API_KEY;
  env.CLAUDE_CODE_DISABLE_CLAUDE_MDS = '1';
  return env;
}

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000; // 10 min

/**
 * Spawn Claude Code CLI in headless mode using Max-plan auth (~/.claude/auth.json).
 * No ANTHROPIC_API_KEY required - inherits user OAuth from CLAUDE_CODE state.
 *
 * Returns the assistant's final text result + usage stats (parsed from --output-format json).
 */
export type ClaudeErrorKind =
  | 'auth'
  | 'usage_limit'
  | 'rate_limit'
  | 'timeout'
  // The three below come from the CLI's own result JSON `subtype` and are only
  // produced when ZOE_CLI_RESULT_CLASSIFY=1 (default OFF: they read as 'unknown').
  | 'budget'
  | 'max_turns'
  | 'execution'
  // A clean run whose answer was an empty string. In a group ZOE is told to do
  // exactly this when a message is not for it (concierge.ts community block).
  | 'empty'
  | 'unknown';

/**
 * ZOE_CLI_RESULT_CLASSIFY=1 (default OFF): read the CLI's own verdict.
 *
 * Measured 2026-10-07 on the VPS (doc 2239, section 3 item 1): all 5 claude
 * CLI failures in the 7-day journal were exit 1, EMPTY stderr, and a stdout
 * result of subtype "error_max_budget_usd" - four in 7 s after a DM (the
 * extractors' four readers at 0.05 USD each), one that killed a work-loop
 * research run. Every one was logged `[unknown: unclassified claude CLI
 * failure]`, which is the 2026-08-17 brief's open thread. The non-zero-exit
 * branch already hands this function stderr + stdout; it had no rule for the
 * subtype field. Flag-gated so the deployed labels do not change until Zaal
 * sets it; the kinds are additive and every consumer that switches on kind
 * (concierge, cli-cap-aware) only names the existing ones.
 */
export function cliResultClassifyEnabled(): boolean {
  return process.env.ZOE_CLI_RESULT_CLASSIFY === '1';
}

function classifyResultSubtype(text: string): ClaudeErrorClassification | null {
  const m = text.match(/"subtype"\s*:\s*"(error_[a-z_]+)"/);
  if (!m) return null;
  switch (m[1]) {
    case 'error_max_budget_usd': {
      const refusedBeforeApi = /"duration_api_ms"\s*:\s*0\b/.test(text);
      return {
        kind: 'budget',
        hint: refusedBeforeApi
          ? 'per-call budget cap (--max-budget-usd) refused before the first API call - the caller\'s maxBudgetUsd is below the minimum cost of its own prompt'
          : 'per-call budget cap (--max-budget-usd) hit mid-run - raise the caller\'s maxBudgetUsd or shrink the task',
      };
    }
    case 'error_max_turns':
      return { kind: 'max_turns', hint: 'the CLI hit its max-turns limit before finishing - the result is partial' };
    case 'error_during_execution':
      return { kind: 'execution', hint: 'the CLI reported an error during execution - read the result body' };
    default:
      return null;
  }
}

/**
 * Typed error for Claude CLI authentication failures. Callers can catch and
 * surface an honest message like "research engine logged out - Zaal's been
 * alerted" instead of passing off old recalled results as fresh research.
 */
export class CliAuthError extends Error {
  constructor(message: string, public hint: string = 'claude login/OAuth expired - run `claude` then /login on the host') {
    super(message);
    this.name = 'CliAuthError';
  }
}

/**
 * Generic Claude CLI error (non-auth). Callers can handle differently from
 * auth failures (which need immediate Zaal notification, while rate-limits
 * might just need a retry).
 */
export class CliError extends Error {
  constructor(
    message: string,
    public kind: ClaudeErrorKind = 'unknown',
    public hint: string = '',
    public resetTime?: string,
  ) {
    super(message);
    this.name = 'CliError';
  }
}

/**
 * Classify a claude CLI failure from its combined stderr+stdout so callers can
 * surface an actionable message (e.g. "auth expired -> /login") instead of a
 * generic blob. The auth case is the one that silently broke the whole fleet
 * (2026-06-23): the Max-plan OAuth token expired and every failure looked the
 * same. Pure + exported for unit testing.
 */
export interface ClaudeErrorClassification {
  kind: ClaudeErrorKind;
  hint: string;
  resetTime?: string;
}

export function extractResetTime(text: string): string | undefined {
  const m = (text || '').match(/resets?\s+(?:at\s+|on\s+)?([^\n\r"']+)/i);
  if (!m) return undefined;
  let res = m[1].trim();
  res = res.split(/[·\n\r]/)[0].trim();
  res = res.replace(/[."']+$/, '').trim();
  return res || undefined;
}

export function classifyClaudeError(text: string): ClaudeErrorClassification {
  const t = (text || '').toLowerCase();
  if (/\b401\b|invalid authentication|unauthorized|not logged in|please run.*\/login|oauth token (expired|revoked)|authentication_error/.test(t)) {
    return { kind: 'auth', hint: 'claude login/OAuth expired - run `claude` then /login on the host' };
  }
  if (/\b(weekly|daily|monthly|usage)\s+limit\b|hit your .*limit|quota exceeded|out of credit|insufficient.*credit|plan limit reached|api_error_status:\s*429/i.test(text || '')) {
    const resetTime = extractResetTime(text || '');
    return {
      kind: 'usage_limit',
      hint: resetTime ? `Claude capped until ${resetTime}` : 'plan usage/quota reached - check the Claude plan',
      resetTime,
    };
  }
  if (/\b429\b|\b529\b|rate.?limit|too many requests|overloaded/.test(t)) {
    return { kind: 'rate_limit', hint: 'rate-limited/overloaded - retry shortly' };
  }
  if (/timed out|timeout|etimedout/.test(t)) {
    return { kind: 'timeout', hint: 'model call timed out' };
  }
  // The subtype is the FALLBACK, after every rule above. auth, usage_limit
  // and rate_limit are what concierge.ts and cli-cap-aware.ts fail over on;
  // an error_* result whose text also says "/login" or "429" must keep that
  // kind, or a failover would become a plain error (zaoos-35 review of #3781,
  // 2026-10-07). Whether the CLI emits that combination is UNVERIFIED; the
  // order is right either way.
  if (cliResultClassifyEnabled()) {
    const bySubtype = classifyResultSubtype(text || '');
    if (bySubtype) return bySubtype;
  }
  return { kind: 'unknown', hint: 'unclassified claude CLI failure - check logs' };
}

/**
 * Every Claude call in the fleet funnels through here, which makes this the one
 * place that can answer "is Claude actually reachable right now". Recording the
 * outcome at the single spawn point means no caller has to remember to, and no
 * new call path can silently escape the check - which is exactly how the
 * 2026-08-08 token revocation went unseen for four days.
 *
 * Recording never throws (see claude-health.ts) and the original error is always
 * rethrown unchanged, so this is observation only - it cannot alter behaviour.
 */
export async function callClaudeCli(opts: ClaudeCliOptions): Promise<ClaudeCliResult> {
  // A talk-only call runs in a fresh empty directory of its own, removed by
  // its exact path afterwards (non-recursive: anything written there stays,
  // and the line says so).
  const talkDir = isTalkOnly(opts) ? mkdtempSync(join(tmpdir(), 'zoe-talk-only-')) : null;
  try {
    return await callClaudeCliRecorded(talkDir ? { ...opts, cwd: talkDir, talkOnly: true } : opts);
  } finally {
    if (talkDir) {
      try {
        rmdirSync(talkDir);
      } catch (err) {
        console.warn(`[hermes/claude-cli] talk-only dir not removed (${talkDir}):`, (err as Error).message);
      }
    }
  }
}

async function callClaudeCliRecorded(opts: ClaudeCliOptions): Promise<ClaudeCliResult> {
  try {
    const result = await callClaudeCliInner(opts);
    await recordClaudeOk();
    return result;
  } catch (err: unknown) {
    if (err instanceof CliAuthError) await recordClaudeFailure('auth', err.hint);
    else if (err instanceof CliError) await recordClaudeFailure(err.kind, err.hint, Date.now(), undefined, err.resetTime);
    throw err;
  }
}

function callClaudeCliInner(opts: ClaudeCliOptions): Promise<ClaudeCliResult> {
  return new Promise((resolve, reject) => {
    const outputFormat = opts.outputFormat ?? 'json';
    const args: string[] = [
      '-p',
      opts.prompt,
      '--model',
      opts.model,
      '--output-format',
      outputFormat,
      '--no-session-persistence',
    ];

    const talkOnly = isTalkOnly(opts);
    const systemPrompt = talkOnly
      ? [opts.appendSystemPrompt, TALK_ONLY_SYSTEM_LINE].filter(Boolean).join('\n\n')
      : opts.appendSystemPrompt;
    if (systemPrompt) {
      args.push('--append-system-prompt', systemPrompt);
    }
    if (opts.allowedTools && opts.allowedTools.length > 0) {
      args.push('--allowedTools', ...opts.allowedTools);
    }
    if (opts.disallowedTools && opts.disallowedTools.length > 0) {
      args.push('--disallowedTools', ...opts.disallowedTools);
    }
    if (opts.permissionMode) {
      args.push('--permission-mode', opts.permissionMode);
    }
    if (talkOnly) {
      args.push(...talkOnlyArgs());
    }
    // NOTE: intentionally NOT forwarding `opts.jsonSchema` to the CLI.
    // `--json-schema` enforces strict structured output, which prevents the
    // model from running tool calls (Read/Edit/Write/etc) before producing
    // the final JSON. We need both. The system prompt asks for JSON in the
    // final assistant message; the orchestrator parses it. Schema is kept on
    // the type only as a contract reference.
    void opts.jsonSchema;  
    if (opts.maxBudgetUsd !== undefined) {
      args.push('--max-budget-usd', String(opts.maxBudgetUsd));
    }
    // --bare IS ONLY SAFE WITH AN API KEY. It skips keychain and credential
    // reads, so on this host - Max-plan OAuth in ~/.claude, no
    // ANTHROPIC_API_KEY - every --bare call exits "Not logged in", and it
    // reads exactly like an expired login. This bug has shipped three times:
    // dropped in #512, again for the verify-replan judge in #2859, and on
    // 2026-09-11 it was back on the hourly auth probe (a false "OAuth expired"
    // every hour since at least 09-09), the memory extractors and /resume.
    // So the flag is dropped here unless a key exists, rather than trusting
    // each caller to remember.
    if (opts.bare && process.env.ANTHROPIC_API_KEY) {
      args.push('--bare');
    }
    // A talk-only call gets no extra directory to read.
    if (!talkOnly) args.push('--add-dir', opts.cwd);

    // Augment PATH so claude resolves under systemd (strips user PATH).
    const augmentedEnv: NodeJS.ProcessEnv = talkOnly
      ? talkOnlyEnv(process.env, Boolean(opts.bare && process.env.ANTHROPIC_API_KEY))
      : { ...process.env };
    const home = augmentedEnv.HOME ?? '/home/zaal';
    const localBin = `${home}/.local/bin`;
    if (!augmentedEnv.PATH || !augmentedEnv.PATH.split(':').includes(localBin)) {
      augmentedEnv.PATH = `${localBin}:${augmentedEnv.PATH ?? '/usr/local/bin:/usr/bin:/bin'}`;
    }

    const child = spawn(process.env.HERMES_CLAUDE_BIN || 'claude', args, {
      cwd: opts.cwd,
      env: augmentedEnv,
      // CRITICAL: claude CLI waits 3s for stdin if not explicitly closed,
      // then exits 1 with "no stdin data received in 3s" warning when running
      // under systemd. Prompt is passed via -p flag; stdin is unused.
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    const timeout = setTimeout(() => {
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 2000);
      reject(new CliError(`claude CLI timed out after ${opts.timeoutMs ?? DEFAULT_TIMEOUT_MS}ms`, 'timeout', 'model call timed out'));
    }, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);

    child.on('error', (err) => {
      clearTimeout(timeout);
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[hermes/claude-cli] spawn error:', msg);
      reject(new CliError(`Failed to spawn claude CLI: ${msg}. Is 'claude' in PATH? args=${JSON.stringify(args).slice(0, 200)}`, 'unknown'));
    });

    child.stdout.on('data', (d) => {
      stdout += d.toString();
    });
    child.stderr.on('data', (d) => {
      stderr += d.toString();
    });
    child.on('close', (code) => {
      clearTimeout(timeout);
      if (code !== 0) {
        // Echo BOTH streams. claude CLI frequently exits non-zero with an
        // EMPTY stderr (the actual diagnostic — auth window expired, bad
        // flag, JSON error payload — lands on stdout). Logging stderr alone
        // made every such failure mute ("claude CLI exited 1. stderr: ").
        const combined = `${stderr} ${stdout}`;
        console.error(
          '[hermes/claude-cli] non-zero exit. exit_code=', code,
          '\n  stderr=', stderr.slice(0, 800) || '(empty)',
          '\n  stdout=', stdout.slice(0, 800) || '(empty)',
          '\n  args=', JSON.stringify(args).slice(0, 400),
        );
        const cls = classifyClaudeError(combined);
        const err = cls.kind === 'auth'
          ? new CliAuthError(`claude CLI exited ${code}: ${combined.slice(0, 400)}`, cls.hint)
          : new CliError(`claude CLI exited ${code} [${cls.kind}: ${cls.hint}]. stderr: ${stderr.slice(0, 400) || '(empty)'} | stdout: ${stdout.slice(0, 400) || '(empty)'}`, cls.kind, cls.hint, cls.resetTime);
        reject(err);
        return;
      }

      // Empty stdout means Claude exited silently - log everything we have.
      if (!stdout.trim()) {
        console.error('[hermes/claude-cli] empty stdout. exit_code=', code, 'stderr=', stderr.slice(0, 800), 'args=', JSON.stringify(args).slice(0, 800));
        const clsEmpty = classifyClaudeError(stderr);
        const err = clsEmpty.kind === 'auth'
          ? new CliAuthError(`claude CLI returned empty stdout`, clsEmpty.hint)
          : new CliError(`claude CLI returned empty stdout [${clsEmpty.kind}: ${clsEmpty.hint}]. exit=${code}. stderr: ${stderr.slice(0, 400) || '(empty)'}`, clsEmpty.kind, clsEmpty.hint, clsEmpty.resetTime);
        reject(err);
        return;
      }

      try {
        if (outputFormat === 'json') {
          const parsed = JSON.parse(stdout) as {
            type?: string;
            subtype?: string;
            is_error?: boolean;
            duration_ms?: number;
            num_turns?: number;
            result?: string;
            session_id?: string;
            total_cost_usd?: number;
            usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number };
            modelUsage?: Record<string, { inputTokens: number; outputTokens: number; costUSD: number }>;
          };
          if (parsed.is_error) {
            console.error('[hermes/claude-cli] is_error=true full payload:', JSON.stringify(parsed).slice(0, 1200));
            const clsErr = classifyClaudeError(parsed.result ?? '');
            const err = clsErr.kind === 'auth'
              ? new CliAuthError(`claude CLI reported is_error=true: ${(parsed.result ?? '').slice(0, 400) || '(no result body)'}`, clsErr.hint)
              : new CliError(`claude CLI reported is_error=true [${clsErr.kind}: ${clsErr.hint}]: ${(parsed.result ?? '').slice(0, 400) || '(no result body)'}`, clsErr.kind, clsErr.hint, clsErr.resetTime);
            reject(err);
            return;
          }
          // Doc 1006 fix: a cut-off run (max-turns / execution error) can come
          // back with is_error=false + a PARTIAL result. subtype!=='success' is
          // the finish_reason-equivalent - never treat a truncated run as done.
          if (parsed.subtype && parsed.subtype !== 'success') {
            console.error('[hermes/claude-cli] non-success subtype:', parsed.subtype, JSON.stringify(parsed).slice(0, 800));
            // Same rule as the non-zero-exit branch: under the flag the subtype
            // names the kind; without it this stays 'unknown' as before.
            const clsSub = cliResultClassifyEnabled() ? classifyResultSubtype(stdout) : null;
            reject(new CliError(`claude CLI did not finish cleanly (subtype=${parsed.subtype}) - output may be truncated, not treating as done. turns=${parsed.num_turns}`, clsSub?.kind ?? 'unknown', clsSub?.hint));
            return;
          }
          if (!parsed.result || !parsed.result.trim()) {
            console.error('[hermes/claude-cli] empty result. full payload:', JSON.stringify(parsed).slice(0, 1200));
            reject(new CliError(`claude CLI returned empty result. duration=${parsed.duration_ms}ms turns=${parsed.num_turns}. session=${parsed.session_id}`, 'empty'));
            return;
          }
          const usage = parsed.usage ?? { input_tokens: 0, output_tokens: 0 };
          resolve({
            text: parsed.result ?? '',
            inputTokens: usage.input_tokens ?? 0,
            outputTokens: usage.output_tokens ?? 0,
            cachedInputTokens: usage.cache_read_input_tokens ?? 0,
            totalCostUsd: parsed.total_cost_usd ?? 0,
            model: opts.model,
            durationMs: parsed.duration_ms ?? 0,
            numTurns: parsed.num_turns ?? 0,
            isError: Boolean(parsed.is_error),
            sessionId: parsed.session_id ?? '',
          });
        } else {
          resolve({
            text: stdout.trim(),
            inputTokens: 0,
            outputTokens: 0,
            totalCostUsd: 0,
            model: opts.model,
            durationMs: 0,
            numTurns: 0,
            isError: false,
            sessionId: '',
          });
        }
      } catch (err) {
        reject(
          new CliError(
            `Failed to parse claude CLI output. First 400 chars: ${stdout.slice(0, 400)}. Parse error: ${err instanceof Error ? err.message : String(err)}`,
            'unknown',
          ),
        );
      }
    });
  });
}

// Models for the legacy single-model path (HERMES_ROUTING != 'on').
// Defaults match the pre-Sprint-1 behavior so this change is a no-op when
// routing is disabled.
export const HERMES_FIXER_MODEL = process.env.HERMES_FIXER_MODEL ?? 'opus';
export const HERMES_CRITIC_MODEL = process.env.HERMES_CRITIC_MODEL ?? 'sonnet';

// Sprint 1 cost-routing models (per doc 541). Used only when HERMES_ROUTING=on.
//
//   Coder: attempt 1 uses FIXER_FAST_MODEL (sonnet, ~5x cheaper than opus).
//          Attempts 2+ escalate to FIXER_MODEL (opus) since the Critic
//          rejected the cheap model and we now have specific feedback to
//          act on, which usually needs the bigger model.
//
//   Critic: simple diffs (docs-only, formatting, single-file imports, < 30
//           added LOC) use CRITIC_FAST_MODEL (haiku). Complex diffs stay
//           on CRITIC_MODEL (sonnet). See classifyDiffComplexity in types.ts.
//
// Default off until validated for ~24h in production.
export const HERMES_FIXER_FAST_MODEL = process.env.HERMES_FIXER_FAST_MODEL ?? 'sonnet';
export const HERMES_CRITIC_FAST_MODEL = process.env.HERMES_CRITIC_FAST_MODEL ?? 'haiku';
export const HERMES_ROUTING_ENABLED = process.env.HERMES_ROUTING === 'on';
/**
 * Lightweight auth healthcheck: attempt a trivial CLI invocation to verify
 * the Max-plan OAuth is valid. Returns true if OK, false if auth failed.
 * Non-auth failures (timeout, rate limit, etc) also return false but with
 * a different log flavor.
 *
 * Call on bot startup and periodically (e.g., hourly) to catch expiry early.
 * Used by: bot/src/zoe/index.ts onBotStart hook.
 */
export async function checkClaudeAuth(cwd: string = '/home/zaal/zao-os'): Promise<{
  ok: boolean;
  kind?: ClaudeErrorKind;
  hint?: string;
  resetTime?: string;
}> {
  try {
    const result = await callClaudeCli({
      model: 'haiku',
      prompt: 'Respond with OK.',
      cwd,
      allowedTools: [],
      disallowedTools: [],
      timeoutMs: 10_000,
      outputFormat: 'text',
    });
    // No record call here: this went through callClaudeCli, which already did it.
    return { ok: true };
  } catch (err) {
    if (err instanceof CliAuthError) {
      console.warn('[hermes/claude-cli] auth healthcheck failed:', (err as Error).message);
      return { ok: false, kind: 'auth', hint: err.hint };
    }
    if (err instanceof CliError) {
      console.warn('[hermes/claude-cli] healthcheck non-auth failure:', (err as Error).message);
      return { ok: false, kind: (err as CliError).kind, hint: (err as CliError).hint, resetTime: (err as CliError).resetTime };
    }
    console.error('[hermes/claude-cli] healthcheck unexpected error:', err);
    return { ok: false, kind: 'unknown' };
  }
}
