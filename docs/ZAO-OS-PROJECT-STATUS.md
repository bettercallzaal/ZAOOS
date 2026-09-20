# ZAO OS Full Project Status and Architecture Census

> **Date:** September 20, 2026
> **Author:** Compiled from full codebase audit and research census (Doc 2518)
> **Historical Archive:** The March 2026 sprint breakdown is preserved at `docs/_archive/spring-2026-scaffold/2026-03-project-status-sprint4.md`.

---

## 1. Executive Summary

ZAOOS is the monorepo laboratory of the ZAO ecosystem. As of September 20, 2026, the codebase encompasses **6,769 git-tracked files** and **1,482,172 lines of code and documentation**.

The estate has evolved from an initial Farcaster community client into a multi-layered production monorepo comprising:
- **Next.js 16 Web Application:** 324 route handlers across 62 API domains, 296 React 19 components, and 18 custom hooks.
- **Autonomous Agent Fleet (`bot/`):** 94,224 lines across 500 files running the ZOE concierge bot, Cockpit CLI, Hermes PR engine, ZAI reasoning loops, and multi-agent coordination.
- **Monorepo Packages (`packages/`):** 5 internal packages (`agents`, `config`, `db`, `heart-fleet`, `publish`).
- **Monorepo Plugins (`plugins/`):** 4 modular plugins (`supabase-sync`, `zao-plugin-farcaster-notifications`, `zao-plugin-research`, `zao-plugin-supabase-sync`).
- **Research Corpus (`research/`):** 2,343+ active research documents across 17 topics (Doc IDs 001 to 2518), with 824 documents actively citing codebase implementation paths.

---

## 2. Codebase Census (September 20, 2026)

| Layer / Directory | Files | Lines | Primary Scope | Status |
|:---|---:|---:|:---|:---|
| `research/` | 2,935 | 764,380 | Numbered research corpus (Doc 001 to 2518) | Active (grows daily) |
| `src/` | 1,610 | 331,127 | Next.js 16 App Router (web platform & API) | Production / Active |
| `bot/` | 500 | 94,224 | Autonomous bot fleet (ZOE, Cockpit, Hermes, ZAI) | Production / Active |
| `docs/` | 640 | 94,098 | Operational logs, ADRs, daily captures, specs | Active |
| `.claude/` | 346 | 81,637 | 38 agent rules, memory templates, skills | Active |
| `(root)` | 42 | 46,431 | Project configuration, package locks, root guides | Active |
| `scripts/` | 314 | 32,735 | Migrations, collision gates, index tooling | Active |
| `infra/` | 58 | 6,479 | Services: bus, hindsight, n8n, portal, vps | Active |
| `packages/` | 49 | 4,223 | 5 internal monorepo packages | Active |
| `public/` | 18 | 2,620 | Static web assets | Active |
| `plugins/` | 20 | 2,167 | 4 extensible monorepo plugins | Active |
| `tools/` | 24 | 1,957 | Utility tool scripts | Active |
| `android/` | 53 | 1,654 | Capacitor mobile wrapper (Android) | Active |
| `apps/` | 14 | 1,409 | Sub-applications (zabal-snap) | Active |
| `content/` | 4 | 1,327 | Static markdown/copy strings | Active |
| `ios/` | 19 | 1,082 | Capacitor mobile wrapper (iOS) | Active |
| `.github/` | 8 | 1,071 | CI/CD GitHub Actions workflows | Active |

---

## 3. Subsystem Status

### 3.1 Web Application (`src/`)
- **API Surface:** 324 API route handlers across 62 domains (`src/app/api/`), all validated at boundary via Zod schemas (`src/lib/validation/schemas.ts`) and protected via session cookies.
- **Components:** 296 modular React components (`src/components/`) styled using Tailwind CSS v4.
- **Audio and Media:** Full audio player integration (Sonata pattern), custom waveform visualizations, and live streaming spaces (Stream.io and 100ms integrations).
- **Governance:** Respect-weighted voting, on-chain Fractal settlement synchronization, and ZOUNZ proposal displays.

### 3.2 Autonomous Agent Fleet (`bot/`)
- **ZOE Concierge (`bot/src/zoe/`):** Primary Telegram bot (@zaoclaw_bot). Features an off-poll turn queue (`turn-queue.ts`), multi-block memory system (`memory.ts`), hard daily call budgets (`call-budget.ts`), send budgets (`send-budget.ts`), and scheduled daily digests (`needs-zaal-digest.ts`, `brief.ts`, `reflect.ts`).
- **ZAO Devz (`bot/src/devz/`):** Dual-bot runner (@zaodevz_bot and @zoe_hermes_bot) in a single process narrating Hermes coder and critic loops.
- **Cockpit CLI (`bot/src/cockpit/`):** Operator terminal agent interface for fleet diagnostics and task execution.
- **Hermes (`bot/src/hermes/`):** Autonomous fix-PR engine integrated into ZOE's autonomous coder and critic pipeline.

### 3.3 Research Corpus (`research/`)
- **Scale:** 2,343+ documents across 17 active topics.
- **Currency:** 824 research documents actively cite code paths. Currency is verified against code modifications via `scripts/check-doc-currency.py`.
- **Integrity Guards:** Pre-commit collision checks (`scripts/check-research-doc-collisions.sh`) enforce atomic reservation tags via `zao-doc-next`, preventing number collisions.

---

## 4. Key Architectural Decisions (ADR Index)

Living architecture commitments are logged in `docs/adr/`:
- **ADR-001:** ECC Path B: full plugin install over cherry-pick (Accepted).
- **ADR-002:** Silent-failure CRITICAL audit-trail drop pattern (Accepted).
- **ADR-003:** Failure sends declare alarm class at the sink, not by lint (Proposed).
- **ADR-004:** Autopilot acts on reversible work and stops at one-way doors (Accepted).

---

## 5. Graduated Projects

Under the "Monorepo as Lab" pattern, components that mature to independent viability graduate to standalone repositories:
- **COC Concertz:** Virtual concert series (graduated to dedicated repository).
- **ZAOstock 2026:** Annual music festival platform (graduated April 29, 2026 to `ZAODEVZ/ZAOstock` and zaostock.com).
