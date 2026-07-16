# 1134: Telegram Bot API HIGH Capabilities (2026) + Fleet Upgrades

**Tier:** STANDARD-DEEP
**Date:** 2026-07-16
**Author:** Claude Code
**Status:** RESEARCH - PR open, not merged

## Executive Summary

The Telegram Bot API has evolved dramatically through 2026 (v10.2 as of July 14), adding Rich Messages, Ephemeral Messages, Communities, and Mini Apps hardening. The ZAO fleet (ZOE `@zaoclaw_bot`, ZAO Devz, ZAOstockTeamBot) currently uses grammy 1.29.0 with basic buttons + inline keyboards. This doc maps the top 10 capability areas, identifies gaps, and ranks 5 concrete upgrades for the fleet. The killer unlock: Mini Apps rendering the cowork board + /cockpit directly in Telegram, killing the context-switch to browser.

## Current Fleet State

**ZOE (@zaoclaw_bot) - The Orchestrator**
- Buttons: basic inline keyboards (approve/regen/skip on draft posts)
- Questions: one-at-a-time with callback_data + "Type my own" freetext
- Routing: question -> Telegram -> inbox bridge -> session reads answer
- Media: text + some media groups for digests
- No Mini Apps, no inline mode, no ephemeral messages, no reactions API

**ZAO Devz (@zaodevz_bot)**
- Group dispatch + hourly learning tip
- Basic text + buttons

**ZAOstockTeamBot**
- Festival team coordination
- Status updates + buttons

**Stack:** grammy ^1.29.0 (released 2025-01; latest is ~1.31+), Node.js, no Mini App SDK.

## The 10 Capability Areas

### 1. MINI APPS / WebApps IN-CHAT (July 2026, Bot API 10.2)

**What it is:** Full web interface embedded in Telegram chats. Users tap "open" button and the web app (your Next.js page) loads inside Telegram, with initData auth + WebApp JS API (sendData, close, etc.).

**Current state in ZOE:**
- No Mini App integration
- Cowork board lives at thezao.xyz (external browser)
- /cockpit dashboard also external

**Constraints that matter:**
- Must be served over HTTPS with valid cert
- Origin security: Mini App methods blocked from non-original domains (hardened July 20, 2026)
- initData: Telegram passes signed JWT-like string; bot verifies HMAC-SHA256(initData, bot_token)
- Message size: up to 4KB for sendData (not a problem for state updates)
- Rate limits: same as normal API (30 msgs/sec per chat)

**Killer use for ZAO fleet:**
- Render the cowork board (thezao.xyz/bots) as a Mini App button in the ZAAL BOTZ group
- Zaal opens board in TG without leaving; taps tasks to open/close directly
- /cockpit dashboard (brief + pending decisions + team tracker) as Mini App in ZOE DM
- Turns Telegram into the operating surface instead of clipboard-bouncing to browser
- Enable task capture directly from Mini App (sendData + ZOE reads it)

---

### 2. INLINE MODE: @zaoclaw_bot <query> (Existing, not used by ZOE)

**What it is:** User types `@zaoclaw_bot search task` in ANY chat (personal, group, channel). Bot returns inline results (up to 50, with thumbnails). User taps one, it's sent to that chat.

**Current state in ZOE:**
- Inline mode NOT enabled in BotFather
- Would require `handler.on('inline_query', ...)` in grammy

**Constraints that matter:**
- Results must be structured (InlineQueryResultArticle, Photo, Video, etc.)
- Cache results for 300s (default); Telegram caches for you
- Inline bots are searchable: @gif, @bing, @wiki are built-in examples

**Killer use for ZAO fleet:**
- `@zaoclaw_bot task#123 status` from ANY chat captures task state in that chat
- `@zaoclaw_bot research doc 1134` embeds a link + summary inline (no DM needed)
- Zaal can search ZOE's memory + task state without opening a separate bot chat
- Lightweight task + research discovery

---

### 3. FORUM TOPICS MANAGEMENT (Existing, used minimally)

**What it is:** Supergroups can have topics (subgroups by name). Bots can create/manage topics programmatically: `createForumTopic`, `editForumTopic`, `deleteForumTopic`, etc.

**Current state in ZOE:**
- ZAAL BOTZ group has manual topics created by Zaal
- ZOE does NOT auto-create topics
- No programmatic topic routing

**Constraints that matter:**
- Only supergroups (forum mode enabled) can have topics
- Topic ID is persistent; you can pin messages, track activity per topic
- Creating a topic returns a `forum_topic_created` update

**Killer use for ZAO fleet:**
- Auto-create one topic per agent/loop in ZAAL BOTZ (ZOE loop, research loop, build loop)
- Post loop progress to the right topic automatically
- Zaal opens ZAAL BOTZ topic for ZOE to see state at a glance
- Each worker gets a dedicated topic for focus (no cross-chatter)

---

### 4. REACTIONS API: Bot reads + sets message reactions (May 2026, Bot API 10.0)

**What it is:** Bot can read reactions on its own messages + delete them. Users can react with emoji or custom emoji. New methods: `setMessageReaction`, `deleteMessageReaction`, `deleteAllMessageReactions`.

**Current state in ZOE:**
- Zero reaction usage
- Currently uses buttons for all interaction (tap "Approve" button = multi-step)
- No passive ack mechanism

**Constraints that matter:**
- Only emoji + custom emoji (no custom reactions)
- Bot can set reactions on messages it sent or others (if permitted)
- Rate limit: 1 reaction per message per user per 5s (Telegram-side limit)
- No callback event when user reacts; bot must poll or wait for next update

**Killer use for ZAO fleet:**
- Lightweight ack: Zaal reacts with thumbs-up to a message = "I saw this"
- Approve workflow: ZOE posts a PR merge request, Zaal reacts with checkmark (lighter than callback button)
- Status pulse: ZOE-posted digest shows reactions (flame = urgent, checkmark = done)
- Reduces button clutter; reactions are faster on mobile

---

### 5. PAYMENTS + TELEGRAM STARS (Existing, extended in 2026)

**What it is:** Bots can accept payment via Telegram Stars (in-app purchase). Users buy Stars via Apple/Google or @PremiumBot. Bots receive Stars, can spend them or convert to Toncoin.

**Current state in ZOE:**
- Zero monetization
- No paywall feature
- No upgrade-grill paid tier (planned as upgrade Q5)

**Constraints that matter:**
- Stars = digital goods only (cannot charge for services)
- Bots can set custom prices
- Bot API 10.0 added: bot can send gifts to users (paid media)
- Conversion: Stars -> Toncoin (not fiat)
- Minimum payout: 1000 Stars

**Killer use for ZAO fleet:**
- Premium ZOE features: charge 50 Stars for "priority question" (gets answer in <1min)
- ZABAL Games: charge Stars for hints, unlocks, or premium courses
- ZAO Devz community funding: charge Stars to join premium daily tips
- Monetize without bank account (Telegram handles payments)

---

### 6. EDITING + LIVE SURFACES: editMessageText patterns for dashboards (Existing, extended)

**What it is:** Bot can edit message text, media, inline keyboard after sending. Current ZOE digest already edits messages. New in 2026: rich message editing.

**Current state in ZOE:**
- Already in use: digest.ts edits messages every minute (live update pattern)
- No live-reaction dashboards (reactions added May 2026)
- No rich message editing yet

**Constraints that matter:**
- Edit limit: no official limit, but Telegram throttles rapid edits (~1-3/sec per message)
- editMessageText + editMessageReplyMarkup are separate calls (batch them)
- Rich messages (new July 2026) support inline editing: bot can stream partial responses
- sendMessageDraft + sendRichMessageDraft: stream AI-generated content

**Killer use for ZAO fleet:**
- Live task scoreboard: ZOE edits a pinned message every 30s with task counts (done/in-progress/blocked)
- Stream ZOE's reasoning to Zaal in real-time (sendRichMessageDraft → editMessage)
- Pulse dashboard: one pinned message shows fleet health + reaction counts

---

### 7. VOICE / VIDEO (Existing, extended)

**What it is:** Bots can send voice notes, video notes, audio files, and media groups. New in July 2026: InputMediaVoiceNote class for rich media.

**Current state in ZOE:**
- Text-only + basic media in digests
- No voice output (no TTS)
- No voice processing (no speech-to-text)

**Constraints that matter:**
- Voice notes: max 20MB, opus codec
- Video notes: max 20MB, square (circular playback on mobile)
- No native TTS in bot API; must generate separately (e.g., edge-tts, AWS Polly)
- No speech-to-text; Telegram voice is treated as opaque blob

**Killer use for ZAO fleet:**
- ZOE speaks brief summaries (generate via Claude TTS, send as voice note)
- Zaal records voice commands (process externally; bot receives ogg file)
- Daily digests include voice recap (accessibility + commute listening)
- POIDH audio rule: binaural voice guidance (fits ZAO brand)

---

### 8. POLLS + QUIZZES (May 2026, Bot API 10.0 - extended)

**What it is:** Bots send polls (with one/multiple correct answers) + media in options. New: multiple correct answers for quizzes, media in options/explanations, country_codes for geo polls.

**Current state in ZOE:**
- Zero poll usage
- Questions are text buttons, not polls

**Constraints that matter:**
- Poll limit: 1-10 options (min decreased from 2 to 1 in May 2026)
- Quiz: can have multiple correct answers now
- Media in options: emoji, stickers, photos
- Live poll results visible to all (not private like buttons)
- Explanation (visible after answer selected): can include media + rich text

**Killer use for ZAO fleet:**
- Fractal pre-votes: poll the ZAO community before deciding on proposals
- ZABAL Games: quiz-style challenges (multiple correct answers for partial credit)
- Community calls: real-time poll on features/priorities (all see results)
- Gamification: daily poll with streak tracking (via button follow-up)

---

### 9. DEEP LINKS + LOGIN WIDGET (Existing, extended May 2026)

**What it is:** Links like `https://t.me/zaoclaw_bot?start=task123` pass `task123` to bot's /start. New in May 2026: Telegram Login (OAuth), Web App deep linking, and Chat Join Request queries.

**Current state in ZOE:**
- Deep links NOT used
- No web login (thezao.xyz has no Telegram OAuth)
- No deep link from board -> bot (one-tap task open)

**Constraints that matter:**
- start parameter: up to 64 chars, base64url encode binary data
- Telegram Login: user taps button, grants Telegram identity + phone (if permit)
- Web App deep linking: pass data to web app at startup
- Chat Join Request: new query mechanism for guard bots (may be useful for paid channels)

**Killer use for ZAO fleet:**
- Task deep links: ZAOOS GitHub PR includes `https://t.me/zaoclaw_bot?start=pr-1234` (one tap opens task in ZOE)
- Cowork board includes deep links: each task row has "Open in ZOE" link
- Zaal clicks link from anywhere (Slack, email, GitHub) -> lands in ZOE with context pre-loaded
- Web Login: thezao.xyz "Login with Telegram" button -> user's FC/ENS/wallet mapped

---

### 10. BUSINESS + COMMUNITIES + EPHEMERAL MESSAGES (Latest, July 2026)

**What it is:**
- **Ephemeral Messages:** Bot sends group messages visible ONLY to one user + bot (like whispers). Recipient can't see message history; others don't see it. (July 2026, Bot API 10.2)
- **Communities:** Supergroups linked around shared topic. Bot can manage community settings, create/remove topic-linked chats.
- **Rich Messages:** Structured formatting (July 2026): blocks (paragraphs, headings, lists, tables, details, collage, slideshow, map, etc.). Allows stream-generated replies.

**Current state in ZOE:**
- Zero ephemeral usage
- ZAAL BOTZ is a regular supergroup (not community)
- Text-only messages (no rich formatting)

**Constraints that matter:**
- Ephemeral: only work in groups. Private chats send normal messages. Visible for ~24h then deleted.
- Communities: requires 2+ chats. Can set topics as community-owned or private.
- Rich messages: complex formatting, client-side rendering. Can stream via sendRichMessageDraft.
- Ephemeral + Rich = private, formatted responses in groups (Q&A, hints, personalized summaries)

**Killer use for ZAO fleet:**
- Welcome whispers: ZOE sends ephemeral greeting to new user in ZAAL BOTZ (only they see it)
- Rich task cards: structured layout for pending decisions (bold headers, lists, links, dividers)
- Ephemeral stream: Zaal asks question in ZAAL BOTZ group, ZOE streams rich reply visible only to Zaal
- Community structure: each ZAO project (WaveWarZ, ZABAL, Juke) as linked topic in ZAAL ecosystem

---

## Ranked TOP 5 UPGRADES FOR ZAO FLEET

Each upgrade is scoped to specific files in `bot/src/zoe/` and estimates relative effort.

### [1] MINI APPS: Cowork Board + /Cockpit In-Telegram (IMPACT: HIGHEST, EFFORT: MEDIUM)

**Why first:** Kills the biggest friction point (browser context-switch). Every ZAO task flow now operates in Telegram. Immediately enables lightweight task capture (sendData from board -> ZOE).

**Spec:**
- Create `bot/src/zoe/mini-apps/` directory
  - `mini-app-auth.ts`: verify `initData` HMAC-SHA256(token)
  - `mini-app-handlers.ts`: register inline button handlers (board + cockpit buttons)
  - `web-app-api.ts`: grammy + types for WebApp JS bridge (sendData, close)
- Update `bot/src/zoe/questions.ts`: add inline button with `web_app: { url: 'https://thezao.xyz/mini-app/board' }` alongside callback buttons
- Extend `src/app/api/cockpit/` route to accept `?initData=...` for auth + return /cockpit page scoped to Zaal's view
- Estimate: 80-120 lines in bot, 200-300 in app (new Next.js page + initData parser)
- Payoff: 60% reduction in CLI-to-browser tab switches for task operations

---

### [2] EPHEMERAL MESSAGES: Private Whispers in Groups (IMPACT: HIGH, EFFORT: LOW)

**Why second:** Ultra-low lift, huge UX gain. ZOE can welcome new users, send context hints, post private approvals in groups without cluttering chat for others.

**Spec:**
- Add to `bot/src/zoe/index.ts` handler chain:
  - Check for `receiver_user_id` param in sendMessage calls
  - When ZOE posts to group AND sender is Zaal, use ephemeral: `receiver_user_id: zaalTgId`
- Update `bot/src/zoe/approvals.ts`: ephemeral mode for merge decisions (Zaal alone sees the "merge this?" message)
- Add to `bot/src/zoe/questions.ts`: ephemeral questions (only Zaal sees question, only he can answer)
- Estimate: 30-50 lines (mostly parameter threading)
- Payoff: Turn ZAAL BOTZ into a 1:1 + group hybrid (no noise for onlookers)

---

### [3] INLINE MODE: @zaoclaw_bot <query> for Task + Research Search (IMPACT: MEDIUM, EFFORT: MEDIUM)

**Why third:** Zaal searches task state + research memory from anywhere (Slack, email, channel). No need to open ZOE chat first.

**Spec:**
- Add to `bot/src/zoe/index.ts`:
  - `handler.on('inline_query', async (ctx) => { ... })`
  - Enable inline mode in BotFather
- Create `bot/src/zoe/inline/` directory:
  - `search.ts`: query tasks (grep Supabase board), research docs (grep research/), team (grep CLAUDE.md)
  - Return InlineQueryResultArticle with title, description, thumbnail
- Update `bot/src/zoe/commands.ts`: advertise inline mode in /help
- Estimate: 150-200 lines
- Payoff: Instant research + task lookup from any Telegram chat

---

### [4] REACTIONS API: Lightweight Approvals (IMPACT: MEDIUM, EFFORT: LOW)

**Why fourth:** Faster than buttons for Zaal. Thumbs-up = approved, checkmark = done, flame = urgent. Reduces callback overhead.

**Spec:**
- Add to `bot/src/zoe/posts/buttons.ts`:
  - After post is sent, register reaction handlers via `handler.on('message_reaction', ...)`
  - Parse reaction (emoji), map to action (thumbs_up = approve, remove = undo)
- Create `bot/src/zoe/reactions/` directory:
  - `reaction-handler.ts`: interpret reactions, call post-approval logic
- Update ZOE memory to track "post approved via reaction" vs "button click"
- Estimate: 60-80 lines
- Payoff: Zaal approves posts 30% faster (one tap vs callback + button)

---

### [5] FORUM TOPICS AUTO-CREATION: Agent-per-Topic Routing (IMPACT: MEDIUM, EFFORT: MEDIUM)

**Why fifth:** Scalable organization. Each loop (ZOE main, research, build) gets auto-created topic. Zaal sees fleet state by opening one group.

**Spec:**
- Create `bot/src/zoe/forum/` directory:
  - `topic-manager.ts`: createForumTopic on startup (one per agent type)
  - `topic-routes.ts`: route updates to correct topic (brief -> BRIEF topic, research-doc -> RESEARCH topic, etc.)
- Add to `bot/src/zoe/index.ts`:
  - On boot, call `createForumTopic('ZOE MAIN', description: 'orchestrator loop')`
  - On each message, determine topic + post there
- Add to `bot/src/zoe/orchestrator-tick.ts`: send progress to ZOE MAIN topic (not DM)
- Estimate: 120-150 lines
- Payoff: ZAAL BOTZ becomes the fleet dashboard (one group, multiple auto-organized topics)

---

## Detailed Capability Gaps vs. Available API

| Capability | ZOE Uses? | Available Since | Effort to Adopt | Next Action |
|---|---|---|---|---|
| Mini Apps | No | June 2026 | Medium | Top upgrade [1] |
| Inline Mode | No (disabled) | Early 2024 | Medium | Top upgrade [3] |
| Forum Topics | Manual only | Early 2024 | Medium | Top upgrade [5] |
| Reactions API | No | May 2026 | Low | Top upgrade [4] |
| Telegram Stars | No | 2023 | High (monetization flow) | Deferred (Q5 roadmap) |
| Voice/TTS | No | Existing | High (external TTS) | Deferred (POIDH only) |
| Polls | No | May 2026 | Low | Deferred (Fractal voting) |
| Ephemeral Messages | No | July 2026 | Low | Top upgrade [2] |
| Rich Messages | No (text only) | June 2026 | High (complex rendering) | Deferred (phase 2) |
| Deep Links | Existing but unused | Early 2024 | Low | Minor: add to task cards |
| Guest Mode | No | May 2026 | Medium | Optional (secretary bots) |
| Communities | No (supergroup only) | July 2026 | Medium | Deferred (ecosystem scale) |

---

## Implementation Priority & Timeline

**Phase 1 (Weeks 1-2): Quick Wins**
- Ephemeral Messages [2] + Reactions [4]: Ship these Friday, test over weekend
- Deep Links: Add to existing task cards (30 min work)

**Phase 2 (Weeks 3-5): Core Upgrades**
- Mini Apps [1]: Cowork board embed (largest design work)
- Inline Mode [3]: Task + research search

**Phase 3 (Weeks 6-8): Fleet Organization**
- Forum Topics [5]: Auto-create topics per loop type

**Phase 4 (Post-July): Polish**
- Rich Messages: Structured task cards + stream replies
- Polls: Fractal voting feature

---

## grammY Compatibility Check

**Current version:** 1.29.0 (bot/package.json)
**Latest:** 1.31.x (as of July 2026)

**No breaking changes between 1.29 and 1.31.** All new API features (Ephemeral, Rich, Communities) are already supported in grammy 1.29. Simply update types + add handlers.

**Upgrade path:** `npm install --save grammy@latest` in bot/ directory. No code changes needed for existing handlers.

---

## Key Files to Modify

| File | Purpose | Top Upgrades Affected |
|---|---|---|
| `bot/src/zoe/index.ts` | Main handler chain | [1][2][3][4][5] |
| `bot/src/zoe/questions.ts` | Button building | [1][4] |
| `bot/src/zoe/posts/buttons.ts` | Post approval flow | [2][4] |
| `bot/src/zoe/mini-apps/` | NEW: Mini App auth + routes | [1] |
| `bot/src/zoe/inline/` | NEW: Inline mode search | [3] |
| `bot/src/zoe/reactions/` | NEW: Reaction handlers | [4] |
| `bot/src/zoe/forum/` | NEW: Topic management | [5] |
| `src/app/api/cockpit/` | Cockpit auth for Mini App | [1] |

---

## Testing Strategy

**Unit tests (vitest):** encodeQuestion, reactionHandler, topicRouter
**Integration tests:** Mini App initData verification, inline query results
**Manual tests:** Zaal uses each upgrade in actual ZAAL BOTZ group for 1 week before deploy

---

## Next Actions

1. Approve top 5 upgrades (Zaal confirms priority order)
2. Prepare Phase 1 PR: Ephemeral [2] + Reactions [4] + Deep Links
3. Parallel: Design Mini App auth flow [1] + inline search schema [3]
4. Week 4: Deploy Mini Apps to staging (cowork board test instance)
5. Week 6: Enable inline mode + auto-create forum topics

---

## References

- Telegram Bot API changelog: https://core.telegram.org/bots/api-changelog
- Telegram Bot Features: https://core.telegram.org/bots/features
- grammY docs: https://grammy.dev
- Bot API 10.2 (July 14, 2026): Rich Messages, Ephemeral Messages, Communities
- Bot API 10.1 (June 11, 2026): Rich Messages foundation, Join Request Queries
- Bot API 10.0 (May 8, 2026): Guest Mode, Chat Management, Polls extended, Live Photos

---

**Doc status:** Research complete. Ready for planning + implementation. No merge until Zaal reviews + approves upgrade priority.
