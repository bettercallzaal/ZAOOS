---
topic: dev-workflows
type: decision
status: research-complete
last-validated: 2026-12-13
superseded-by:
related-docs: "dev-workflows/2513-orca-ade-capabilities, dev-workflows/2407-orca-tmux-lane-integration, agents/2543-orca-antigravity-bridge, dev-workflows/2740-orca-cheatsheet-and-gap-review"
original-query: "ORD-2259: can Orca show the Mac's terminals on the Desktop (Windows) and back, as a live view, and what would it take? (reconstructed)"
tier: QUICK
---

# 2746 - Orca already shows the Mac's terminals on the Desktop; the gap is a poll loop and a stable link, not a new tool

> **Goal:** Answer whether a live cross-machine terminal view is possible, and what it takes. Orca 1.4.306 on the Desktop, measured 2026-12-13.

## Key Decisions (recommendations first)

| # | Decision | Why |
|---|---|---|
| 1 | **USE Orca environments over Tailscale. It is already built and paired.** | `orca environment list` on the Desktop shows a `mac` environment at a Tailscale address (redacted). In a local run on 2026-12-13 (see Sources) the call `orca terminal list --environment mac --json` returned 7 Mac terminals, and `orca worktree list --environment mac` returned Mac worktrees. So the pairing is not mobile-scope any more (doc 2740 decision 1 found worktree.list refused under mobile scope). |
| 2 | **TREAT the "Mac unreachable" report as a reachability fault, not a missing feature.** | The same command answered later the same day. Cause not measured (Mac asleep, Orca closed, or Tailscale down) - UNVERIFIED. |
| 3 | **BUILD a thin poll view, not a streaming tool.** Use `orca terminal read --environment mac --terminal <h> --screen` (rendered frame) or `--cursor <n>` (only new lines) on a 2-5 second loop. | The CLI help shows only a bounded `read` with `--cursor`; no stream command was found (local help run, see Sources). A poll is "live enough" for supervising lanes and is read-only. |
| 4 | **KEEP writes (`terminal send`) behind the existing no-auto-send ruling.** | Zaal's no-auto-send ruling, cited in agents/2543. A view needs read only. |
| 5 | **SKIP ttyd and upterm.** | Both add a listener or a third-party relay for something Orca already does over the tailnet. UNVERIFIED: not checked against the ttyd or upterm docs. |
| 6 | **KEEP Mac-to-Desktop as the same mechanism, reversed.** | Needs the Desktop to run `orca serve` (or the app) and the Mac to hold a saved environment for it. Mac-to-Desktop is UNVERIFIED: doc 2740 says the Mac holds a "desktop" environment, but it was not run from the Mac. Windows `orca serve service install` is not available (orca.dev/docs/remote-servers) so the Desktop must keep the app open. |

## What the local CLI offers (read-only, run 2026-12-13)

| Command | What it gives |
|---|---|
| `orca terminal list/show/read/wait/send/create/switch/close/rename/split` | Full terminal set. `read` supports `--screen` (rendered) and `--cursor` (incremental). `wait --for exit\|tui-idle`. |
| `--environment <name>` on terminal commands | Runs the command against a saved paired server. "terminal handles belong to the server that issued them". |
| `--pairing-code` | One-off run against an `orca://pair?...` code, no saved environment (local `orca terminal --help`, see Sources). |
| `orca environment add/list/show/rm/status/update` | Saved remote runtimes. `status` is for managed SSH servers only. |
| `orca host list` | On the Desktop: one Pi host connected; three other ssh targets not connected. |
| `orca serve` / `orca pair` | Headless server and new pairing without restart. Serve accepts localhost, LAN and Tailscale clients; public only with `--allow-public`. `--refuse-public` blocks it. |

Note: in the local run on 2026-12-13 (see Sources), `orca environment show` errored "Unknown command" in 1.4.306, though the help text lists it.

## Options compared

| Option | Effort | Security (primary setup: no public ports or relays; option B's hosted relay is the one exception; keys never in chat) | Fit |
|---|---|---|---|
| A. Orca environment over Tailscale (exists) | Hours: a poll script plus a health check | Tailnet only. Orca refuses public addresses by default. Per-client revocable token. The pairing link is a password and must be made by Zaal at the machine, never pasted in chat (orca.dev/docs/remote-servers). | Best. Same tool the lanes already use. |
| B. Orca Relay (orca.dev outbound relay) | Low | UNVERIFIED: outbound-only and needs sign-in with Orca's hosted relay (`relay.onorca.dev`); not checked against a docs page. Third party in the path. | Fallback if Tailscale is down. UNVERIFIED for our accounts. |
| C. tmux plus ssh over Tailscale | Medium. Desktop has no ssh key to the Mac or VPS; Windows has no tmux installed. | Keys must be created and placed by Zaal, not through chat. Mac needs Remote Login on. | Duplicates A. Doc 2407 already runs lanes in `tmux new -A -s`, so a Mac tmux session could be attached read-only (`tmux attach -r`) - useful only if A fails. |
| D. Read-only log tail relay (vault file or cloud-relay line stream) | Medium: a writer on the Mac, a reader on the Desktop | No new port. Content goes through whatever channel carries it; secrets in a pane would leak. | Good for history, bad for live. Not a terminal. |
| E. ttyd / upterm style sharing | Medium | ttyd opens a listener (must bind to the Tailscale IP only); upterm routes through a public relay by default. Both can expose a writable shell. UNVERIFIED: not checked against their docs. | Worst fit. SKIP. |

## Gaps that remain

| Gap | Evidence |
|---|---|
| No stream command found; polling only. | The local `orca terminal read --help` run shows bounded output and cursors only (see Sources). |
| Reachability is the weak point. | Desktop `orca host list` shows the Mac ssh target not connected; the saved environment answered anyway at read time. |
| The Desktop's own `orca status` reports degraded: terminal daemon not running, new terminals will not survive a server restart. | `orca status`, 2026-12-13. Fix before relying on the Desktop as the target of Mac-to-Desktop view. |
| Whether the Mac-side "desktop" environment is still valid after the Desktop's server restarts. | UNVERIFIED (not run from the Mac). |

## Next Actions

| # | Action | Owner | Type | Do by |
|---|---|---|---|---|
| 1 | Write `desktop-view-mac` loop: list Mac terminals, `read --screen` one, repeat. Read-only, no `send`. | Desktop lane | PR to zorca scripts/ | next tick |
| 2 | Add a reachability probe (`orca terminal list --environment mac`, timeout 20s) to the coordinator health tick; log failure cause (Tailscale vs Orca closed). | Desktop lane | PR to zorca | next tick |
| 3 | From the Mac, run `orca terminal list --environment desktop` and report whether the reverse direction works. | Mac orchestrator | check | next tick |
| 4 | Fix the Desktop terminal daemon degradation. | Zaal / Desktop lane | fix | Zaal's go |
| 5 | If Zaal wants Option C: make an ssh key on the Desktop himself and add the public half to the Mac. Never through chat. | Zaal | his step | only if A fails |

## Sources

- Local `orca --help`, `orca terminal --help`, `orca terminal list --help`, `orca terminal read --help`, `orca serve --help`, `orca pair --help`, `orca environment --help`, `orca environment list` (addresses redacted here), `orca host list`, `orca status`, `orca terminal list --environment mac`, `orca worktree list --environment mac`, run on the Desktop 2026-12-13 [FULL - read-only; the pairing code was never printed]
- https://orca.dev/docs/remote-servers - read 2026-12-13 [FULL] (Tailscale advice, link is a password, revocable tokens, no public port forwarding)
- https://orca.dev/docs/ssh - read 2026-12-13 [FULL]
- https://orca.dev/docs/mobile - read 2026-12-13 [FULL] (pairing expiry, "not an enterprise read-only sandbox")
- https://orca.dev/docs/ways-to-run - read 2026-12-13 [FULL]
- https://github.com/stablyai/orca/releases - read 2026-12-13 [PARTIAL - top of page verbatim, v1.4.307 and 1.4.308 notes from a summary, last ~21k characters unread]: v1.4.304 (10 Dec) remote pairing QR; v1.4.305 (11 Dec) faster relay and LAN; v1.4.309 (13 Dec) latest.
- https://github.com/stablyai/orca - README read 2026-12-13 [FULL]
- [dev-workflows/2740-orca-cheatsheet-and-gap-review](../2740-orca-cheatsheet-and-gap-review/) [FULL - sections on pairing]
- [dev-workflows/2407-orca-tmux-lane-integration](../2407-orca-tmux-lane-integration/) [FULL - decision 3, tmux is the substrate]
- [agents/2543-orca-antigravity-bridge](../../agents/2543-orca-antigravity-bridge/) [FULL - terminal send/wait primitives, auto-send ruling]
- [dev-workflows/2513-orca-ade-capabilities](../2513-orca-ade-capabilities/) [PARTIAL - head read; environment is not covered]
- Community source: none found; HN thread on Orca has 0 comments per doc 2513 (QUICK tier).
