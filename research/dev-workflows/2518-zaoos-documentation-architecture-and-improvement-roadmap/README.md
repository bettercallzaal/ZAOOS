---
topic: dev-workflows
type: audit
status: research-complete
last-validated: 2026-09-20
superseded-by:
related-docs: 836, 601, 869, 872, 882, 2411, 2500, 2514
original-query: "can we do deep resaerhc on the zaoos and improving that repos docuimentaion"
tier: DEEP
---

# 2518 - ZAOOS documentation architecture and improvement roadmap

> **Goal:** Measure the complete documentation estate of ZAOOS, diagnose the systemic temporal decay across root files and subsystem READMEs, and establish an actionable 4-phase architecture roadmap that brings repository documentation into alignment with current disk reality (6,769 files, 1.48M lines).

## Key Decisions

| # | Decision | Because | Evidence |
|---|---|---|---|
| 1 | **Modernize root entry documents (README.md, CLAUDE.md, AGENTS.md) to reflect September 2026 reality.** | Current root docs describe an early spring 2026 state: claiming ZAOstock is graduating on 2026-04-29 (graduated 5 months ago), citing 136 to 1,400 research docs (actual: 2,343+), and completely omitting the 94,000 line bot/ subsystem from project maps. | `README.md:54,58,711`; `CLAUDE.md:12,27-40`; `AGENTS.md:41-50` |
| 2 | **Rewrite `bot/README.md` to document the full autonomous agent fleet.** | `bot/README.md` is frozen as "ZAOstock Team Bot (v1)" describing an April 2026 standup prototype, ignoring ZOE, Cockpit CLI, Hermes webhook and PR runner, ZAI, and multi-agent coordination. | `bot/README.md:1-66`; `ls bot/src/` |
| 3 | **Archive dead root directories and scratch files from spring 2026.** | `ZAO-STOCK/` (28 files, 5,654 lines), `build-log/` (4 files), `csv import/` (6 files), `tmp/` (4 files), `TASKS.md`, and `BUILDLOG.md` have been untouched since March/April 2026 and pollute root agent context. | `git log -1 ZAO-STOCK/README.md` (2026-04-24); `git ls-files` census |
| 4 | **Maintain research library index accuracy via automated sync.** | `research/README.md` claims "~1,700+ active docs snapshot 2026-07-25" and omits topics like technology, brand, and media. Disk reality is 2,373 READMEs across 17 topics, with 824 docs citing active code paths. | `python3 scripts/check-doc-currency.py --stats`; `research/README.md:3` |

## Codebase Census (Measured 2026-09-20)

Measured directly from git-tracked files on `main` at commit `91b5f5d3c`:
- **Total Tracked Files:** 6,769 (`git ls-files | wc -l`)
- **Total Lines of Code and Docs:** 1,482,172 lines (sum of line counts across all git-tracked files)

### Directory Distribution

| Directory | Files | Lines | Purpose and Status |
|:---|---:|---:|:---|
| `research/` | 2,935 | 764,380 | Numbered research corpus (2,373 READMEs, doc IDs 001 to 2518) |
| `src/` | 1,610 | 331,127 | Next.js 16 app router: 324 API routes across 62 domains, 296 components, 18 hooks |
| `bot/` | 500 | 94,224 | Autonomous bot and agent fleet: ZOE, Cockpit, Hermes, ZAI, critics, schedulers |
| `docs/` | 640 | 94,098 | 477 daily logs, 100 superpower specs, 20 weekly recaps, 5 ADRs, 14 root docs |
| `.claude/` | 346 | 81,637 | AI coding rules (38 in `.claude/rules/`), prompt templates, memory blocks |
| `(root)` | 42 | 46,431 | Root configs, `package-lock.json` (42,139 lines), entry docs |
| `scripts/` | 314 | 32,735 | Database migrations, research index guards, audit tooling, CI checks |
| `infra/` | 58 | 6,479 | Infrastructure: bus, hindsight, n8n, portal, vps services |
| `ZAO-STOCK/` | 28 | 5,654 | Dead: April 2026 festival planning assets; orphaned after spinout |
| `packages/` | 49 | 4,223 | Monorepo packages: agents, config, db, heart-fleet, publish |
| `public/` | 18 | 2,620 | Static web assets and icons |
| `plugins/` | 20 | 2,167 | Monorepo plugins: supabase-sync, zao-plugin-farcaster-notifications, research |
| `tools/` | 24 | 1,957 | Utility tool scripts |
| `android/` | 53 | 1,654 | Capacitor Android mobile wrapper |
| `apps/` | 14 | 1,409 | Sub-applications: zabal-snap |
| `content/` | 4 | 1,327 | Static markdown/content strings |
| `tmp/` | 4 | 1,095 | Dead: 4 orphaned scratch files from March/April 2026 |
| `ios/` | 19 | 1,082 | Capacitor iOS mobile wrapper |
| `.github/` | 8 | 1,071 | CI/CD GitHub Actions workflows |
| `csv import/` | 6 | 1,048 | Dead: Raw Airtable CSV dumps from March 2026 |
| `build-log/` | 4 | 183 | Dead: Scaffold logs from March 12, 2026 |

## Findings

### 1. Root Documentation Temporal Drift

The root documentation suffers from severe temporal drift:
1. **`README.md`:**
   - Mentions ZAOstock is "Graduating to its own repo + zaostock.com (Wed 2026-04-29)" (line 54). ZAOstock graduated 5 months ago to `ZAODEVZ/ZAOstock`.
   - Mentions "Research library (~1,400 active docs across 7 topic areas)" (line 58). Reality is 2,343+ docs across 17 topics.
   - Mentions "Sprint 6 AI Agent - ElizaOS + Claude + pgvector ... Planned (Q4 2026)" (line 711). In reality, `bot/` contains 94,224 lines of custom TypeScript agents (ZOE, Cockpit, Hermes, ZAI), not ElizaOS.
   - Completely omits `bot/`, `packages/`, `plugins/`, and `infra/` from the architecture overview.
2. **`CLAUDE.md`:**
   - Line 12 repeats the April 29 graduation claim for ZAOstock.
   - The Project Map table (lines 27-40) covers `src/app/api/`, `src/components/`, `src/hooks/`, `src/lib/`, `community.config.ts`, `research/`, `scripts/`, and `~/zao-vault/`, but completely omits `bot/` (94k lines), `packages/`, `plugins/`, `infra/`, and `evals/`.
3. **`AGENTS.md`:**
   - Line 48 claims "~1,275 active research docs (counts verified 2026-07-17, Doc 836)".
   - Project Structure block omits `bot/`, `packages/`, and `plugins/`.

### 2. Dead Root Artifacts

Several directories and files in the repository root are obsolete artifacts from the initial March/April 2026 scaffold:
- `ZAO-STOCK/`: 28 files, 5,654 lines. Last modified on 2026-04-24 (`feat(stock): one-pagers page - sponsor/partner/venue briefings (#297)`). ZAOstock development moved to `ZAODEVZ/ZAOstock`.
- `build-log/`: 4 files, 183 lines. Frozen at Entry 004 on 2026-03-12.
- `csv import/`: 6 files, 1,048 lines. Raw Airtable CSV exports from March 2026.
- `tmp/`: 4 files, 1,095 lines. Stray HTML files from March/April 2026.
- `TASKS.md`: 78 lines. Frozen on 2026-04-01 ("Missing Pages from /nexus").
- `BUILDLOG.md`: 85 lines. Frozen on 2026-03-12 (Entry 003).
- `RESEARCH.md`: 257 lines. An early Farcaster client brief from March 12, 2026, superseded by `research/`.

### 3. Agent Fleet Subsystem (`bot/`) Documentation Void

The `bot/` directory is the third largest subsystem in ZAOOS by line count (94,224 lines across 500 files), yet its documentation is almost completely missing:
- `bot/README.md` is titled "ZAOstock Team Bot (v1)" and documents an April 2026 festival coordination prototype deployed to `~/zaostock-bot/` on the VPS for Zaal and Iman.
- It contains zero mention of:
  - `bot/src/zoe/`: The primary Telegram concierge bot, router, turn queue, memory engine, proactive scheduler, and needs-zaal digest system.
  - `bot/src/devz/`: Dual-bot Coder + Critic runner (`@zaodevz_bot` + `@zoe_hermes_bot`).
  - `bot/src/cockpit/`: Cockpit CLI agent interface and terminal operator dashboard.
  - `bot/src/hermes/`: Autonomous PR/fix pipeline.
  - `bot/src/zai/`: Autonomous research and reasoning loops.
  - `bot/src/fleet-agent/`: Fleet agent coordination.
- `bot/src/zoe/README.md` has not been updated since early May:
  - Line 26 lists retired child bots (`Magnetiq`, `Attabotty`) decommissioned on 2026-06-29.
  - Line 52 lists only 10 files in `bot/src/zoe/`, whereas the directory now contains 157 files including `needs-zaal-digest.ts`, `send-budget.ts`, `turn-queue.ts`, `call-budget.ts`, `cost-router.ts`, `inbound-media.ts`, `telegram-ui.ts`, and `proactive-scheduler.ts`.

### 4. Docs Directory Disconnect

The `docs/` folder contains 640 files, but lacks clear internal navigation:
- `docs/ZAO-OS-PROJECT-STATUS.md` (537 lines) is dated March 22, 2026 ("136 research docs, 105 API routes, 87+ components").
- 5 QA test bench documents in `docs/` date from March 2026 (`QA-BACKEND-TEST-BENCH.md`, `QA-INTEGRATION-TEST-BENCH.md`, `QA-TEST-BENCH.md`, `QA-TEST-CHECKLIST.md`, `TESTING_CHECKLIST.md`).
- Stray research documents sit in `docs/` (`XMTP_RESEARCH.md`, `HIVE_RESEARCH.md`, `MINIAPP_RESEARCH.md`) rather than in `research/`.
- `docs/adr/` contains 4 high-value Architecture Decision Records (ADRs 001-004) established between April and September 2026, providing a solid model for structural documentation.

### 5. Research Library Scope and Currency

Running `python3 scripts/check-doc-currency.py --stats`:
- **Paths cited across research docs:** 1,758 code paths.
- **Docs citing at least one code path:** 824 research documents.
- While `research/<topic>/README.md` indexes are maintained via `scripts/backfill-research-index.sh` and CI, `research/README.md` itself has not been updated since 2026-07-25, missing 600+ newer research docs and several top-level topic directories (`technology`, `brand`, `media`).

---

## 4-Phase Improvement Roadmap

### Phase 1: Research and Architectural Baseline
- Author Research Doc 2518 (this document) to record the verified census and architectural analysis into the permanent research corpus.
- Tag and reserve doc 2518 using `zao-doc-next` compare-and-swap concurrency guard.

### Phase 2: Root Documentation Modernization
- **Update `README.md`:**
  - Modernize ecosystem intro and citable statistics.
  - Correct status of ZAOstock (link to `ZAODEVZ/ZAOstock`).
  - Update research corpus citation (2,343+ docs).
  - Add `bot/` autonomous agent fleet and `packages/` monorepo modules to the architecture section.
  - Replace spring sprint checklist with current architectural overview.
- **Update `CLAUDE.md` and `AGENTS.md`:**
  - Update Project Map to include `bot/`, `packages/`, `plugins/`, `infra/`, `evals/`.
  - Refresh research count references.
- **Archive Spring 2026 Clutter:**
  - Move `ZAO-STOCK/`, `build-log/`, `csv import/`, `tmp/`, `TASKS.md`, `BUILDLOG.md`, and `RESEARCH.md` into `docs/_archive/spring-2026-scaffold/`.

### Phase 3: Agent Subsystem Overhaul (`bot/`)
- **Rewrite `bot/README.md`:**
  - Document the full modern agent architecture: ZOE, Cockpit, Hermes, ZAI, Devz, Fleet.
  - Document deployment and operations: systemd units (`zoe-bot.service`, `zao-devz-stack.service`), environment variables, logging.
- **Update `bot/src/zoe/README.md`:**
  - Remove retired brand bots (`Magnetiq`, `Attabotty`).
  - Refresh key files table to reflect the 157 files in `bot/src/zoe/` (digest generation, budget gates, queue management, media ingestion).

### Phase 4: Docs Subsystem & Research Index Alignment
- **Refresh `docs/`:**
  - Update `docs/ZAO-OS-PROJECT-STATUS.md` with September 2026 metrics, archiving the March 2026 sprint breakdown.
  - Create a clean index in `docs/README.md` detailing `docs/daily/`, `docs/weekly/`, `docs/adr/`, and `docs/superpowers/`.
- **Align `research/README.md`:**
  - Update topic table to match disk reality (2,343+ docs).
  - Add missing topic sections (`technology`, `brand`, `media`).
  - Update key starting points to cite high-impact 2026 research docs.
