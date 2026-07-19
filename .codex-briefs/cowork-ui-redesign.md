# Codex task: redesign the ZAOcowork app UI

Repo: ZAOcowork (clone it first: `gh repo clone bettercallzaal/ZAOcowork`). Next.js 15 / React 19 / Tailwind v3 / Supabase. Work PR-only on a branch, never push to main. Boot-verify (npm run build + typecheck) before the PR.

GOAL: modern, simple, scannable board grounded in Six Sigma visual management. Phase 1 = design system + fix the existing board. Defer connector dashboards to phase 2.

## 1. Design system (do first)
- Create `src/lib/design-tokens.ts` exporting PALETTE, TYPOGRAPHY, SPACING.
- Brand palette: navy bg `#141e27`, surface `#0f1d33`, gold accent `#e0ddaa`.
- 5-color SEMANTIC status (the ONLY status colors allowed): active `#4a9eff`, onTrack `#10b981`, atRisk `#f59e0b`, blocked `#ef4444`, neutral `#141e27`.
- Build shared components: `<Card>`, `<Badge semantic icon label>`, `<StatusIndicator>`. Every status color pairs with an ICON + TEXT (never color alone).
- Replace the current Tailwind-blue accent (`#3b82f6`) everywhere with the gold/semantic tokens. Kill the 30+ ad-hoc hardcoded colors (bg-fuchsia/amber/pink/teal etc) - route all through the tokens.

## 2. Board fix (kanban: TRIAGE -> TODO -> WIP -> BLOCKED -> DONE)
- 5-second scan: owner avatar + bold title at the TOP of each card.
- Cards ALWAYS-ON rich (Zaal wants max info, kept clean): colored LEFT BORDER (green on-track / yellow at-risk 7d+ / red blocked or 14d+) AND badges: age ("11d"), priority dot, category, "overdue" when past due.
- Column headers: WIP count + oldest-item age (e.g. "WIP 4 - oldest 11d"). Border turns yellow->red when WIP over cap or age over 14d.
- COUNTER the density: collapse the FilterBar behind a toggle (progressive disclosure). Default board = clean columns; advanced filters (phase/theme/nextOwner/brands) hidden until opened. Persist filter prefs across sessions.
- Add empty states (no tasks in a column = friendly prompt, not silence).

## 3. Standardize
- Single source of truth for STATUS_COLORS / PRIORITY_COLORS / OWNER_COLORS in the tokens file; remove the duplicated maps in Board.tsx + modal + cells.
- Add a short design-system README documenting the 5-color rule + icon/text pairing.

## Constraints
Mobile-first, dark theme, Tailwind only (no inline styles/CSS modules), @/ import alias, no emojis, no em-dashes. Ship as ONE reviewable PR with before/after notes. Do NOT touch the Supabase schema.
