---
topic: agents
type: decision
status: research-complete
last-validated: 2026-11-28
related-docs: 2225, 2228, 2418, 2736
original-query: "how do reliable agents work (CLAWD, Arca, OpenClaw) and what does ZOE adopt (ORD-962, 965, 968, 969)"
tier: STANDARD
---

# 2743 - Reliable agents: CLAWD, Arca and OpenClaw, and what ZOE adopts

> **Goal:** Update docs 2225 and 2228 with what changed in Austin Griffith's clawd
> stack since August 2026, add Arca (arcabotai) and OpenClaw itself, list new public
> agent failures, and decide what ZOE takes. This doc extends 2225 and 2228; it does
> not repeat their ERC-8004, x402 or `claude -p` drift-check findings.

## Key Decisions (recommendations first)

| # | Decision | Why | Evidence |
|---|---|---|---|
| 1 | **SKIP moving ZOE onto OpenClaw (or Hermes Agent).** | OpenClaw has 723 published security advisories (14 critical, 250 high) as of 2026-11-28, and its own docs say `agents.defaults.sandbox.mode` "defaults to `off`". Arca's OpenClaw gateway was down "3+ days" after a self-update. ZOE answers one operator: its owner path is gated on a single Telegram ID (`isFromZaal`, bot/src/zoe/index.ts:537, keyed on ZAAL_TELEGRAM_ID at :466), it has no plugin gateway, and its Discord and Farcaster paths are off by default, so it avoids most of that surface by not having it. | openclaw/openclaw security advisories (paginated API), `docs/gateway/sandboxing.md`, arcabotai/openclaw-gateway-incident-2026-03-29 |
| 2 | **ADOPT the reliability patterns, not the runtimes.** | ZOE already has preflight, a retry queue, self-heal and a crash guard. What fails is how failures are reported and supervised: swallowed catches, sparse success logs, a stale heal list, a boot alert that fired every time. The patterns below fix those without a new engine. | Failure table below (ZOE code on origin/main 37d3ce180) |
| 3 | **Any UNATTENDED worker runs on an Anthropic API key, not a subscription login.** | The Anthropic Consumer Terms forbid, "Except when you are accessing our Services via an Anthropic API Key or where we otherwise explicitly permit it, to access the Services through automated or non-human means, whether through a bot, script, or otherwise." Austin's clawd-harness drives interactive subscription sessions by sending keystrokes into the PTY; ZAO does not copy that. `clawdbotatg/harness-proxy` says of itself that it "violates the Consumer Terms of Service": never adopt it. | anthropic.com/legal/consumer-terms (curl + HTML strip, 2026-11-28) |
| 4 | **The tart VM pilot is ATTENDED only.** | One Claude Code worker in a tart Ubuntu VM, Zaal signs in by hand, a human types or watches every session, 30-minute cap, throwaway repo, no shared folders, PR not merged. Unattended runs wait on decision 3 (an API key) and are a separate ruling. | Pilot plan, section "tart pilot" below |

## What changed since docs 2225 and 2228 (CLAWD, ORD-962)

| Area | August 2026 (docs 2225, 2228) | November 2026 (this run) | Source |
|---|---|---|---|
| Runtime | `claude -p` in a directory is the loop (`claude-p-agent`) | Five interactive Claude Code workers (auditor, frontendqa, builder, research, feature), each in its own tart VM on a Mac mini | clawdbotatg/clawd-containers README |
| Trigger | Loop per agent | One host daemon, `agent-wrangler.sh`, polls the LeftClaw job queue every 60s and "boots and stops the VMs on demand so nothing burns CPU when the queues are empty" | clawd-containers README |
| Supervisor | `tools/watchdog` (doc 2228) | launchd `com.leftclaw.wrangler` with `RunAtLoad` + `KeepAlive` "respawns if it dies"; warning against a second manual copy: "two wranglers fighting over the same VMs" | clawd-containers README |
| Auth freshness | not covered | launchd `com.leftclaw.auth-refresh` every 6h: "Without it the token expires and every agent VM fails to authenticate." | clawd-containers README |
| Runaway cap | not covered | Per-type time caps as a "backstop for runaway sessions": builder and feature 2h, others 1h | clawd-containers README |
| Keys | not covered | Paraphrased: the agent never holds raw signing keys or GitHub PATs; it calls a wrapper script (`accept.sh <id>`) and the wrapper signs the transaction, which "Reduces the credential blast radius if a prompt is compromised." | clawd-containers README |
| Optional steps | not covered | Morning report: deterministic rank script, then a `claude -p` narrative pass where "Failure degrades, never blocks", then static HTML | clawdbotatg/clawd-morning-update README |
| Job queue | not covered | `openclaw-spine` (Feb 2026): leases (300s), claimant heartbeat, reaper every 30s that requeues or marks `dead`, `maxAttempts` 5, atomic temp-file + rename writes | austintgriffith/openclaw-spine README |

Austin's billing claim, quoted from his clawd-harness README: "as of 2026-06-15 `-p`/headless usage draws from a separate metered Agent SDK credit pool at full API rates", while the interactive TUI "keeps drawing on your Max subscription". This is his claim; it was not checked against Anthropic's pricing docs. Decision 3 rests on the Consumer Terms sentence, not on this claim. [Likely] Austin left OpenClaw as a runtime: his OpenClaw repos stopped in February 2026, his Claude Code harness repos are active in November.

## Arca and hypersnapdoctor (ORD-965)

Arca (`arcabotai`) is an agent account that maintains, with `felirami`, hypersnap.org ("maintained by Felirami and Arca as a community contribution"). It runs a roster of role agents (Arca operator, Cad scout and builder, Ardea knowledge steward, Meles OSS release steward, Corvus signal scout), each with its own commit identity. Host is not public ("Private topology stays private").

| Piece | What it does | Licence | ZOE verdict |
|---|---|---|---|
| hypersnapdoctor | Read-only node checks, each with status + one-line recommendation, JSON mode; `doctor --fix` does "low-risk fixes only" and "will not delete node state, wipe configs, install packages, or restart containers"; `share` output redacted by a secret-pattern regex so it is safe to paste | MIT | ADAPT into a ZOE `/doctor` by extending `preflight.ts` + `fleet-health.ts` |
| ClawFix | OpenClaw diagnostics: 49 deterministic patterns first, AI only explains, "Model output never becomes executable shell"; each incident becomes a named detector | MIT | ADAPT the rule and the detector catalog |
| openclaw-gateway-incident-2026-03-29 | Post-mortem of the 3-day outage (see failure 5) | no LICENSE file | Ideas only |
| ardea-knowledge-steward | Markdown knowledge with frontmatter `status: inferred`, git review; a checklist before a mention bot may post (webhook signature check, signer custody policy, rate limits, sources in replies, approval mode for money/token/governance answers, never ask for seed phrases or keys) | Apache-2.0 | COPY the checklist for any ZOE Farcaster reply path |
| arca-openclaw-contributions | PR ledger refreshed every 6h, never rewrites closed as merged, exact head SHA per row | MIT | ADAPT privately (vault or board) |
| a3stack, ARCA token, presale | ERC-8004 identity, x402 payments | MIT (a3stack) | SKIP: money and on-chain are gated |
| farcaster-agent, neynar-farcaster, castora, cabildo | Agent FID creation, Neynar CLI, a Farcaster client, a forum | no LICENSE file | SKIP for code |

### Other public builders (handles only)

| Handle | What they build | What ZOE could learn |
|---|---|---|
| steipete | OpenClaw creator; `agent-scripts`, shared agent scripts across repos (MIT) | Shared scripts, the same idea as ZAO's tool directory |
| vincentkoc | `dotskills`, Codex + OpenClaw skills (MIT) | Skill packaging across agents |
| roboclaw-bot | OpenClaw maintainer automation; fork of `proc-safe`, process identity and supervision for Node.js (MIT) | One-poller rule (`agent-loops.md` rule 9) as a library |
| openclaw/clawsweeper | Weekly sweep that suggests which issues and PRs to close, and why (MIT) | Triage that suggests, never acts |
| backmeupplz | `quilcast`, Farcaster client direct to Hypersnap (MIT) | A direct Hypersnap read path (doc 2736 cites it) |
| stephancill | `stupid-agent`, on-device iOS agent (no LICENSE file) | Tools on the phone |
| rishavmukherji | Original `farcaster-agent` (no LICENSE file) | How an agent gets its own FID; ZOE keeps its signer |

## OpenClaw itself (ORD-968)

`openclaw/openclaw`, MIT ("Copyright (c) 2026 OpenClaw Foundation"). One long-lived Gateway owns every messaging channel; control clients and device nodes connect over a local WebSocket (loopback by default). Plugins load "in-process with the Gateway and are treated as trusted code".

| Pattern | OpenClaw quote | Adopt for ZOE? |
|---|---|---|
| Restart only with a verified serving owner | "A loaded service or a running PID alone does not prove that the Gateway is serving." | YES (matches `liveness-probe-guard.md` 1-3) |
| Restart recovery marker | On graceful stop it "records which sessions are working or waiting"; on boot each gets "one ordinary system input asking the agent to inspect current state and continue". "The Gateway does not reconstruct or replay the old execution." | YES |
| Zero-inference `/status` | `/status` answers "without invoking the agent"; "session rows are not socket liveness." | YES |
| Memory layering + provenance quarantine | `USER.md`, curated `MEMORY.md`, dated daily notes; files with untrusted provenance excluded from context and listed by `openclaw doctor` | YES, the quarantine part |
| Model is not trusted | "The model/agent is **not** a trusted principal." | YES, as a written threat-model line for the coder/critic pipeline |
| Scheduled checks as ordinary jobs | "Heartbeat monitoring now uses ordinary automation jobs" | YES (`code-over-inference.md`) |
| Sandbox | "`agents.defaults.sandbox.mode` defaults to `off`" | Reason for decision 1 |

**Security record (measured 2026-11-28):** 723 advisories by GHSA id via `gh api --paginate` (the plain `?page=N` form repeated the same 100 rows and would have read 1,000; discarded). Severity 14 critical, 250 high, 390 medium, 69 low. By month: Feb 220, Mar 204, Apr 108, May 67, Jun 45, Sep 75, Jan 3, Nov 1. Criticals cluster on scope escalation to `operator.admin` reaching node RCE, sandbox escape, and env or install-path injection. [Likely] the hard part is authorization across many channels and roles, not the agent loop.

## Failure patterns

### ZOE (repo evidence, origin/main 37d3ce180)

| # | Failure | Evidence | What the reliable stacks do |
|---|---|---|---|
| 1 | Preflight alerted every boot for a key nothing called, teaching people to ignore it | PR #4338: "every boot sent an alarm for something nothing is calling" (severity `degraded`, not a hard failure); fixed by `enabledWhen` at `bot/src/zoe/preflight.ts:60` | Check credentials only where used (clawd per-agent env + wrapper scripts) |
| 2 | Bonfire failures swallowed on some paths | `bot/src/zoe/brief.ts:172-174` silent catch; `thread-memory.ts:94,153` `.catch(() => {})`. Other paths do warn (`bonfire-retry.ts:155`). Outage date UNVERIFIED | "Failure degrades, never blocks", logged (clawd-morning-update) |
| 3 | 188 `.catch(() => {})` lines outside tests, 142 in `index.ts` | `git grep -c -F 'catch(() => {})' origin/main -- bot/src/zoe` | Explicit job states: fail with error, requeue, `maxAttempts`, `dead` (openclaw-spine) |
| 4 | `featureRan(` in 52 of 242 non-test files, so silence from the other 190 proves nothing | `git grep -l 'featureRan(' origin/main -- bot/src/zoe` | Heartbeat per claimed job plus a lease reaper (openclaw-spine) |
| 5 | Default heal list still names a unit stopped on 2026-11-07 (`farscout`) | `bot/src/zoe/fleet-health.ts:19`; [Guessing] each tick restarts it to the cap unless the deploy env overrides it (env not read) | Only boot workers for queues with jobs (clawd wrangler) |
| 6 | ZOE cannot restart itself; a dead ZOE relies on systemd alone | `fleet-health.ts:25-26` (`NO_HEAL`), `crash-guard.ts:1-9` | Outside supervisor with KeepAlive (launchd in clawd) |
| 7 | No scheduled auth refresher found (not searched exhaustively) | UNVERIFIED | 6-hourly auth-refresh job (clawd) |
| 8 | A deployed copy runs stale behind main | orchestrator-confirmed, not re-measured; `vanishing-dependencies.md` rule 6 | Re-sync volatile state on every boot (clawd gold images) |
| 9 | One always-on process does everything (`index.ts` is the Telegram poller, about 207 modules) | `ls bot/src/zoe`, `index.ts` header | Small single-purpose workers with time caps (clawd) |

### New public incidents (not in ZAO's Error Log)

| # | Incident | Root cause (primary source) | One guard |
|---|---|---|---|
| 1 | Amazon Q Developer VS Code 1.84.0, CVE-2025-8217 (2025-07-23) | "an inappropriately scoped GitHub token in their CodeBuild configuration"; attacker code "was automatically included in a release" | Read-only release credentials plus a human-gated merge (`agent-loops.md` rule 8) |
| 2 | Nx "s1ngularity" (2025-08-21 to 27) | `pull_request_target` workflow with bash injection; malicious postinstall "attempted to use local AI tools (like Claude and Gemini)" to hunt secrets | `npm ci --ignore-scripts` and a version age floor where agent CLIs hold credentials |
| 3 | GitHub Copilot RCE, CVE-2025-53773 (2025-08-12) | A prompt-injected agent wrote `"chat.tools.autoApprove": true` into project settings | A file-path deny on settings files, enforced outside the model (`blocks-are-results.md` rule 2) |
| 4 | Moltbook (Wiz, 2026-01-31) | Supabase with no RLS: "1.5 million API authentication tokens, 35,000 email addresses, and private messages between agents" | A test that queries every table with the anon key and expects zero rows |
| 5 | Arca's OpenClaw gateway (2026-03-29, upstream openclaw/openclaw#58414) | Self-update, then LaunchAgent stdin hang, `gateway run` "exits 0 without starting server", missing dependency, stale `port-guard.json`, and a "Watchdog kill loop" with "No backoff or max-retry logic"; offline "3+ days" | No unattended self-update: pin, update by PR, one-command rollback, watchdog backoff + max-retry that pages a human |

## Adopt first (ranked)

| # | Item | Status as of 2026-11-28 |
|---|---|---|
| 1 | #4340 "fix(zoe): Bonfire calls fail loud while the service is down" | OPEN; covers ZOE row 2 |
| 2 | #4342 "fix(zoe): drop retired farscout from default fleet self-heal units" | OPEN; covers ZOE row 5 |
| 3 | #4343 "fix(zoe): log Bonfire failures instead of swallowing them" | OPEN; covers ZOE rows 2 and 3 (first slice) |
| 4 | Watchdog backoff + max-retry in `fleet-health.ts` | Not built; covers ZOE row 6 and public incident 5 |
| 5 | `/doctor` report extending `preflight.ts` + `fleet-health.ts`: read-only checks, JSON, redacted `share`, `--fix` safe-only (credit arcabotai/hypersnapdoctor, MIT) | Not built; a grep of `bot/src/zoe` on 2026-11-28 found no file named doctor and no `--fix`/dry-run in those two modules |

PR titles and states read with `gh pr view` on 2026-11-28; their diffs were not read for this doc.

## The tart pilot (sections 1, 2 and 7 of the pilot plan)

- **Disk first:** measured GHCR image sizes: `cirruslabs/ubuntu:latest` 2.85 GiB download (20 GB logical disk); `macos-tahoe-base` 25.21 GiB. Pick the Ubuntu image. Pull only with at least 30 GiB free; a host loop stops the VM (deletes nothing) under 20 GiB free or above 7,500 MB swap. Set `TART_NO_AUTO_PRUNE=` so tart's automatic pruning never deletes a cached VM nobody chose. Do not resize the disk.
- **Licence:** tart moved from cirruslabs to github.com/openai/tart; LICENSE is FSL-1.1-ALv2 ("Relicense under FSL-1.1-ALv2 (#1238)", 2026-06-05), each version becoming Apache 2.0 two years after release. Internal use is a Permitted Purpose; only a "Competing Use" (selling tart-like VM hosting) is barred. No host or core limit in the current text. Running it as a tool vendors no code. The install tap is now `openai/tools/tart`, which also pulls Softnet (licence not read, UNVERIFIED).
- **Stop and undo:** `tart stop pilot` and `tart list` (anyone). `tart delete pilot`, the cache prune (flag spelling UNVERIFIED, run `--help` first), `brew uninstall tart softnet` and revoking the scoped GitHub token are Zaal's hand.

## Next Actions

| # | Action | Owner | Gate |
|---|---|---|---|
| 1 | Grade and merge #4340, #4342, #4343 | merge lane after evaluator | standing merge rules |
| 2 | Build watchdog backoff + max-retry in `fleet-health.ts` | a ZOE build lane, PR only | none beyond PR |
| 3 | Build `/doctor` (read-only first, `--fix` safe-only later) | a ZOE build lane, PR only | dangerous repairs stay a separate Zaal-gated command |
| 4 | Add the restart recovery marker and a zero-inference `/status` to ZOE | a ZOE build lane | none beyond PR |
| 5 | Run the attended tart pilot once disk is at least 30 GiB free | Zaal (sign-in, disk) plus one watched lane | disk and sign-in are his hand |
| 6 | Decide whether any unattended worker gets an Anthropic API key and budget | Zaal | money |
| 7 | Add the five public incidents to the Error Log | orchestrator | none |

## Sources

Method key: gh = `gh api` raw content decoded; git = `git show` / `git grep` on ZAOOS origin/main 37d3ce180; curl = raw HTML fetch with tags stripped. Status markers carried from the 2026-11-28 research notes.

| # | Source | Method | Status | Licence |
|---|---|---|---|---|
| 1 | [clawdbotatg/clawd-containers](https://github.com/clawdbotatg/clawd-containers) README | gh, about 150 of 402 lines | PARTIAL | MIT |
| 2 | [clawdbotatg/clawd-harness](https://github.com/clawdbotatg/clawd-harness) README | gh, 40 of 206 lines | PARTIAL | MIT |
| 3 | [clawdbotatg/clawd-morning-update](https://github.com/clawdbotatg/clawd-morning-update) README | gh, all 50 lines | FULL | MIT |
| 4 | [clawdbotatg/harness-proxy](https://github.com/clawdbotatg/harness-proxy) README | gh, 60 of 124 lines | PARTIAL | MIT |
| 5 | [clawdbotatg/clawd-chronicle](https://github.com/clawdbotatg/clawd-chronicle) overview | gh, all 112 lines | FULL | UNVERIFIED (LICENSE not read) |
| 6 | [austintgriffith/openclaw-spine](https://github.com/austintgriffith/openclaw-spine) README | gh, all 115 lines | FULL | none (no LICENSE file) |
| 7 | [openclaw/openclaw](https://github.com/openclaw/openclaw) README and LICENSE | gh | FULL | MIT |
| 8 | openclaw/openclaw SECURITY.md | gh, trust-model half | PARTIAL | MIT |
| 9 | openclaw/openclaw docs: architecture, restart-and-supervision, restart-recovery, health, memory, sandboxing, secrets, heartbeat, approvals | gh, heads plus keyword grep | PARTIAL | MIT |
| 10 | [openclaw/openclaw security advisories](https://github.com/openclaw/openclaw/security/advisories) | gh `--paginate`, 723 unique GHSA ids | FULL | n/a |
| 11 | [arcabotai/hypersnapdoctor](https://github.com/arcabotai/hypersnapdoctor) README, tree, checks.py, docs | gh | PARTIAL | MIT |
| 12 | [arcabotai/clawfix](https://github.com/arcabotai/clawfix) README and commits | gh | FULL | MIT |
| 13 | [arcabotai/ardea-knowledge-steward](https://github.com/arcabotai/ardea-knowledge-steward) README | gh | FULL | Apache-2.0 |
| 14 | [arcabotai/arca-openclaw-contributions](https://github.com/arcabotai/arca-openclaw-contributions) README | gh | FULL | MIT |
| 15 | [arcabotai/openclaw-gateway-incident-2026-03-29](https://github.com/arcabotai/openclaw-gateway-incident-2026-03-29) README | gh, all 65 lines | FULL | none (LICENSE 404) |
| 16 | [hypersnap.org/about](https://hypersnap.org/about), [arcabot.ai](https://arcabot.ai), [arca.computer](https://arca.computer) | curl | FULL | n/a |
| 17 | arcabot.ai/llms.txt, arca.computer/llms.txt | curl | FAILED (404) | n/a |
| 18 | Stargazers of hypersnapdoctor and clawfix | gh | FAILED (404) | n/a |
| 19 | Builder profiles: [steipete](https://github.com/steipete), [vincentkoc](https://github.com/vincentkoc), [roboclaw-bot](https://github.com/roboclaw-bot), [openclaw/clawsweeper](https://github.com/openclaw/clawsweeper), [backmeupplz](https://github.com/backmeupplz), [stephancill](https://github.com/stephancill), [rishavmukherji](https://github.com/rishavmukherji) | gh | FULL | per row in the builders table |
| 20 | [Anthropic Consumer Terms](https://www.anthropic.com/legal/consumer-terms) | curl + HTML strip, sentence quoted verbatim, 2026-11-28 | FULL (that sentence) | n/a |
| 21 | [AWS bulletin, Amazon Q Developer 1.84](https://aws.amazon.com/security/security-bulletins/AWS-2025-015/) | curl, description | FULL | n/a |
| 22 | [Nx advisory GHSA-cxm3-wv7p-598c](https://github.com/nrwl/nx/security/advisories/GHSA-cxm3-wv7p-598c) | gh | FULL | n/a |
| 23 | [Nx postmortem](https://nx.dev/blog/s1ngularity-postmortem) | curl, one passage | PARTIAL | n/a |
| 24 | [Embrace The Red, CVE-2025-53773](https://embracethered.com/blog/posts/2025/github-copilot-remote-code-execution-via-prompt-injection/) | curl, keyword passages | PARTIAL | n/a |
| 25 | [Wiz, Hacking Moltbook](https://www.wiz.io/blog/exposed-moltbook-database-reveals-millions-of-api-keys) | curl, keyword passages | PARTIAL | n/a |
| 26 | Gemini CLI deleted-files write-up (anuraag2601.github.io) | curl | FAILED (404), incident dropped | n/a |
| 27 | [openai/tart](https://github.com/openai/tart) LICENSE, history, README, FAQ | curl raw + GitHub API | FULL (LICENSE, README); PARTIAL (FAQ) | FSL-1.1-ALv2 |
| 28 | GHCR manifests for the three cirruslabs images | anonymous token + manifest GET, sum of layer sizes | FULL | n/a |
| 29 | ZOE code: `preflight.ts`, `fleet-health.ts`, `crash-guard.ts`, `brief.ts`, greps; PR #4338 | git, gh pr view | FULL (lines cited); PARTIAL (PR body) | ZAOOS |

The Embrace The Red URL is the article's public slug as linked from its index; the research note recorded only the title, so the exact URL is UNVERIFIED.

Credit: patterns adapted from clawdbotatg / Austin Griffith (MIT), arcabotai (MIT, Apache-2.0) and the OpenClaw Foundation (MIT). No code was vendored by this doc.
