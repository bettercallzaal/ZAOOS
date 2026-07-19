# Codex task: turn ZOE into Zaal's phone remote control

Repo: ZAOOS, bot lives in `bot/src/zoe/` (grammY Telegram bot, TypeScript). Work PR-only on a branch, boot-verify (npm run typecheck + esbuild-bundle the entry; do NOT run the live poller - it collides with the running ZOE), never push to main.

## Ground truth
- `bot/src/zoe/index.ts` = main handler; `bot/src/zoe/telegram-routing.ts` = `sendToZaal` (kind: question->DM, status->group). Message chunking already handled (PR #2063).
- The cowork board = Supabase project `etwvzrmlxeobinrlytza`, `public.tasks`. Add via REST or the `~/bin/zao-tracker` pattern (`inbox <slug> "<title>" <owner>`). Captures tag `legacy_source=inbox:tg-<ts>`.
- PRs: repos `bettercallzaal/ZAOOS` + `bettercallzaal/CoCConcertZ`. Merge via `gh api -X PUT repos/<slug>/pulls/<n>/merge -f merge_method=squash`. Docs auto-mergeable; CODE requires Zaal review (the human gate - do NOT auto-merge code).

## Feature 1 - Capture from Telegram (any message -> board task)
- A `/capture <text>` command AND: treat a plain-text DM (or a FORWARDED message) to ZOE that isn't a known command as a capture candidate.
- Flow: ZOE replies with an inline confirm "Add to board?" [Add] [Cancel] (grammY inline keyboard). On [Add], write a task to Supabase `tasks` (owner=zaal, status=todo, legacy_source=inbox:tg-<ts>, title=the text). Reply "captured -> <title>".
- This is the phone version of `~/bin/todo`. Same board the fleet reads.

## Feature 2 - PR-approval buttons (the human gate, on his phone)
- A `/prs` command: ZOE lists open PRs (ZAOOS + CoCConcertZ via gh api) as messages, each with an inline keyboard.
- Per-PR buttons: [Merge] (only enabled for DOCS-only PRs - detect via changed files all under research/ or docs), [Review] (deep link to the PR), [Skip].
- [Merge] callback: for docs-only PRs, run the gh merge REST call, reply "merged #<n>". For CODE PRs, do NOT merge from a button - the [Review] link is the only action (keeps the code-review gate intact).
- Optional proactive push: a daily / on-webhook "N PRs ready for you" message to the ZAALBOTS group with the same buttons.

## Constraints
grammY inline keyboards + callbackQuery handlers; respect existing DM-vs-group routing (captures/PRs = DM to Zaal); chunk long lists (reuse PR #2063 chunking); no secrets in code; add a vitest for docs-vs-code PR detection + the capture write; no emojis/em-dashes. Ship as ONE PR. Boot-verify: typecheck + esbuild bundle; never start the live bot.
