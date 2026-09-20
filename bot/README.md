# ZAO Autonomous Bot and Agent Fleet

> **The agent layer of the ZAO ecosystem.** 94,000 lines of TypeScript running autonomous concierges, developer copilots, CLI cockpits, and background operational loops.

## Subsystems

| Subsystem | Directory | Purpose | Key Entry Point |
|---|---|---|---|
| **ZOE** | `bot/src/zoe/` | Primary concierge orchestrator (@zaoclaw_bot). Handles DMs and group chat, task queue, multi-block memory, proactive digests, media ingestion, and cost-budgeted LLM routing. | `bot/src/zoe/index.ts` |
| **ZAO Devz** | `bot/src/devz/` | Dual-bot Coder + Critic runner (@zaodevz_bot and @zoe_hermes_bot) in one process, narrating PR and issue fixes across developer channels. | `bot/src/devz/index.ts` |
| **Cockpit** | `bot/src/cockpit/` | Terminal CLI agent interface and operator cockpit for executing tasks and monitoring live fleet state. | `bot/src/cockpit/index.ts` |
| **Hermes** | `bot/src/hermes/` | Autonomous fix-PR engine (coder, critic, review pipeline) folded into ZOE. | `bot/src/hermes/index.ts` |
| **ZAI** | `bot/src/zai/` | Autonomous researcher and reasoning agent loops. | `bot/src/zai/index.ts` |
| **Fleet Agent** | `bot/src/fleet-agent/` | Multi-agent coordination and cross-surface fleet routing. | `bot/src/fleet-agent/index.ts` |

---

## Architectural Principles

1. **Grounded Reality:** Agents read code and git status before proposing changes or assertions.
2. **Deterministic Budgets:** Every send and LLM invocation passes through hard daily budget gates (`send-budget.ts`, `call-budget.ts`) to prevent runaway costs or Telegram rate limits.
3. **Responsive Turn Model:** Telegram turns run off the polling loop via `turn-queue.ts` so slow LLM calls never block inbound messages or drop updates.
4. **Multi-Block Memory:** Runtime memory is divided into explicit scopes (`persona.md`, `human.md`, per-chat `recent/*.json`, and `tasks.json`).
5. **Fail Loudly and Safely:** Fatal errors log alarms with specific error classes; operational digests report deferred items honestly without false delivery confirmations.

---

## Operations and Deployment

### VPS Deployment (Ubuntu 24.04 LTS)

The production fleet runs as systemd user units under the `zaal` user on the primary VPS:

- `zoe-bot.service` - runs the ZOE concierge bot (`bot/src/zoe/index.ts`)
- `zao-devz-stack.service` - runs the ZAO Devz dual-bot stack

```bash
# Check status
systemctl --user status zoe-bot
journalctl --user -u zoe-bot -f -n 100

# Restart after updates
systemctl --user restart zoe-bot
```

### Local Development

```bash
cd bot
pnpm install
# Set required env vars in bot/.env:
# ZOE_BOT_TOKEN=...
# ZAAL_TELEGRAM_ID=...
pnpm tsx src/zoe/index.ts
```

### Testing

Bot unit tests live in `bot/src/zoe/__tests__/` and run via Vitest:

```bash
npx vitest run bot/src/zoe/__tests__
```

---

## References

- Research Doc 601 - Hermes-as-ZOE-Brain Architecture Decision
- Research Doc 869 - ZOE Cost Routing and Budget Gates
- Research Doc 872 - ZOE Turn Queue and Responsiveness Model
- Research Doc 2518 - ZAOOS Documentation Architecture and Census
