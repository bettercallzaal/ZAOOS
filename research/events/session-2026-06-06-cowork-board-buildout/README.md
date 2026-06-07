# Session handoff - 2026-06-06 19:00
> from MacBook (M4) - ZAOcowork branches + ZAO OS V1 cwd -> to cloud CC container
> doc: research/events/session-2026-06-06-cowork-board-buildout/README.md
> chain: sibling:~/.zao/handoff/session-2026-06-06-raycast-siri-cowork-continue/README.md

## !! READ THIS FIRST - MCP is Mac-only !!

The **`supabase-cowork` MCP** (read-only live queries to the cowork tracker DB, project `etwvzrmlxeobinrlytza`) is OAuth-authenticated **only on the Mac terminal**. The cloud container will NOT have it. So:
- **Any live cowork-tracker DB read / verify / SQL -> go back to the Mac terminal** and use the `mcp__supabase-cowork__execute_sql` tool.
- **Tracker writes** go via `~/bin/zao-tracker` (uses `SUPABASE_SERVICE_KEY` from `~/.zao/zao.env`, **Mac-only**) or `/coworkvps` (SSH to the VPS). The cloud container cannot write the tracker directly.
- The cloud container is great for: code/build work on `~/Desktop/repos/ZAOcowork`, research, docs, PRs. NOT for live tracker DB ops.

## Receiver instructions (read me FIRST, then do exactly this)

1. Read ALL sections A-E before acting.
2. Section C: no uncommitted diff - everything is committed/pushed/merged.
3. Create TaskList from section A.
4. Use B as the "why" - do not re-litigate.
5. Section D: nothing running.
6. Section E is the cold-start map.
7. Reply: "Ingested handoff cowork-board-buildout. <N> tasks queued. Ready."

## A. Tasks to absorb

- [ ] **Verify cowork auto-close live** after PR #52 deploys: `curl -X POST https://www.thezao.xyz/api/v1/auto-close -H "Authorization: Bearer <AUTOCLOSE_KEY - stored in the ZAODEVZ/ZAOcowork GitHub Actions secret + (to set) Vercel env; ask Zaal>"`. Expect `{ok:true,closed:[...],checked:N}`. If 503 -> the Vercel `AUTOCLOSE_KEY` env var is not set (Zaal must add it). If 307 -> #52 not deployed yet.
- [ ] **Zaal (Vercel GUI):** set `AUTOCLOSE_KEY` = `<AUTOCLOSE_KEY - stored in the ZAODEVZ/ZAOcowork GitHub Actions secret + (to set) Vercel env; ask Zaal>` in the ZAOcowork Vercel project; confirm `GITHUB_TOKEN` is set (gates activity strip + auto-close PR-state reads).
- [ ] **Zaal (GitHub GUI):** register a webhook on `bettercallzaal/ZAOOS` -> `https://www.thezao.xyz/api/github/webhook`, Pull-requests events, secret = the cowork app's existing `GITHUB_WEBHOOK_SECRET` (real-time auto-close; the 15-min poll covers it otherwise).
- [ ] **Zaal (visual board check):** origins `↗` links on cards; "Run workshop" Arun task shows `⛔ 1`; mark "Schedule workshop" done -> "Run workshop" auto-unblocks; activity strip shows ZAOOS counts.
- [ ] **Dev follow-up:** systemic tracker fixes - make `~/bin/zao-tracker` / the meeting writer idempotent on `legacy_id` (dup `meeting-1..5` happened), and auto-close `pr-auto`/`research-doc` tracker tasks when their PR/doc merges (stops cruft re-accumulating).
- [ ] **Dev follow-up:** `thezao-tracker` `?task=<id>` deep-link in Board.tsx (~15 lines) - needs that repo cloned.
- [ ] **Merge** PR #788 (doc 803 local AI stack) + PR #789 (doc 804 A-Corp) - from the parallel terminal.
- [ ] **Personal (Zaal):** Raycast+Ollama wiring, Apple Intelligence+ChatGPT, reinstall Chrome Remote Desktop, dotfiles on cloud container.

## B. Why - decisions + pivots + friction

- **3 cowork board modules shipped + merged today:** PR #48 (context: card origins via `legacy_id` resolver + GitHub auto-close), PR #50 (task dependencies + auto-flow: BLOCKED<->TODO toggle, unblock-on-close), PR #51 (public `/shipped` layer, default-deny curation). PR #52 = a fix found by testing (the poll endpoint was 307-redirected by middleware; whitelisted `/api/v1/auto-close`).
- **`/shipped` verified live** via curl: renders, only the 3 curated tasks show, zero owner/notes/detail leak. Public layer works.
- **Status casing:** the live DB uses **lowercase** statuses (`todo/done/blocked/in_progress`) - the greenfield `schema.sql` CHECK is uppercase but is NOT what's deployed. A code reviewer flagged this as a "critical bug"; it was a FALSE POSITIVE (proven: 98 tasks closed with lowercase `done` this session worked). Do NOT "fix" code to uppercase - it would break it. Live "WIP" is stored as `in_progress`, not `wip`.
- **Privacy model (public layer):** default-deny. A done task is public only if `public_override=true` OR it's in a project with `is_public=true` (and not individually hidden). Public path selects ONLY title+project+completed_at.
- **Friction: GraphQL rate limit.** `gh pr create` hits the 5000/hr GraphQL limit repeatedly. Create PRs via REST: `gh api repos/OWNER/REPO/pulls -X POST -f title=... -f head=... -f base=main -f body=...`.
- **Friction: read-only MCP can't DDL.** Migrations (007/008/009) had to be applied by Zaal in the Supabase dashboard SQL editor - the `supabase-cowork` MCP is read-only and `psql` isn't installed on the Mac. All 3 migrations are now applied (verified).
- **Friction: foreground `sleep` is blocked** in this harness; use `run_in_background: true` + the task-notification, or Monitor.
- **Tracker meeting actions** for 3 calls were added this session: Jose (7), Arun Phillips (10, + one dependency wired: schedule->run-workshop), Rodo (8). Owner=Zaal for all (Arun/Rodo/Both don't resolve as team_members; name-prefixed in the title instead).

## C. Git state
- `~/Desktop/repos/ZAOcowork`: on `ws/fix-autoclose-public-route`, working tree clean. PRs #48/#50/#51 merged; #52 merged by Zaal just now. No uncommitted diff.
- `~/Documents/ZAO OS V1`: docs 801/802/UPDATES merged; this handoff doc is the only new file (uncommitted, intentional - bundles aren't auto-committed).
- Nothing to `git apply`.

## D. In-flight
- Background jobs: none. Subagents: none. Wakeups: none. Open AskUserQuestion: none.

## E. Cold-start map
- **Files touched (ZAOcowork, all merged):** migrations 007/008/009; `src/lib/source-resolver.ts`, `source-status.ts`, `auto-close.ts`, `dependencies.ts`, `dep-flow.ts`, `public-feed.ts`; routes `api/v1/auto-close`, `api/source-status`, `api/dependencies`, `api/tasks-min`, `api/repo-activity`; `api/github/webhook` (extended); `Board.tsx`, `TaskRoom.tsx`, `NavBar.tsx`, `ActivityStrip.tsx`, `page.tsx`, `middleware.ts`; specs+plans under `docs/superpowers/`.
- **Files touched (ZAO OS V1):** docs 801 (MCP audit), 802 (skill starter guide + UPDATES), CLAUDE.md (context7+serena rules); this handoff.
- **Config touched (~/.claude, ~/bin):** `settings.json` (200 skills off + SessionStart worksession-guard hook), `~/.claude.json` (added `supabase-cowork` read-only MCP), `~/bin/worksession-guard.sh`.
- **Skills invoked:** `/zao-research` (doc 801), brainstorming x3, writing-plans x3, subagent-driven-development (cowork modules), `/clipboard` x3, `/handoff` (this).
- **Memory writes:** `feedback_ship_stack_changes_to_starter_guide` (new), `project_git_pack_corruption_repair` (updated: iCloud root cause). Parallel terminal also wrote `project_arun`, `project_colorado_acorp`.
- **Last-known mental model:** The cowork board (thezao.xyz) went from a flat task list to context-rich + self-closing + dependency-flowing + publicly-showcased in one day, all merged. We were testing it live - public layer confirmed, auto-close poll bug fixed (#52). Remaining is Zaal's GUI config (Vercel env, webhook) + visual board verification + the systemic tracker idempotency fix.
- **Open questions:** none blocking. The 3 test-public tasks on /shipped are showcase-safe; Zaal may keep or unflag them.

## Inline copy-paste block (for fast receiver paste)

```
Ingest the bundle at ~/Documents/ZAO OS V1/research/events/session-2026-06-06-cowork-board-buildout/README.md and follow receiver instructions at the top. 8 tasks to absorb. NOTE: the supabase-cowork MCP is Mac-only - come back to the Mac terminal for any live tracker DB reads.
```
