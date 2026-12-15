---
topic: infrastructure
type: decision
status: research-complete
last-validated: 2026-12-15
superseded-by:
related-docs: "infrastructure/532-restream-developer-api-deep-dive, infrastructure/912-restream-vs-streamyard-vs-obs-workflow, infrastructure/215-obs-restream-streamyard-feature-analysis, events/1087-restream-strategy-jam-jul14, media/2304-zm-show-runbook, events/2509-zaostock-parklet-uplink-and-stream-test, infrastructure/2691-zaoos-graduation-map-2026-10"
original-query: "https://restream.io/learn/whats-new/#assign-participants-to-scenes review this and review all things in zaoos and tell me what u find in the repo also https://www.youtube.com/@Restreamio find more of all restreams videos and information out there and lets prep to make a new repo for it" (Zaal, 2026-12-15)
tier: STANDARD
---

# 2748 - Restream in December 2026: what shipped, what ZAOOS holds, and a new repo to run ZAO shows on it

> **Goal:** Review the Restream "assign participants to scenes" feature and everything Restream shipped around it, inventory every Restream thing in ZAOOS, catalog Restream's YouTube channel, and prepare a new repo. Plan only: no repo is created, no code moves, no ZAOOS code changes in this PR. Creating the repo is Zaal's call.

All web captures were taken 2026-12-15 from this cloud machine; methods are in Sources. Repo measurements are against ZAOOS `origin/main` at `0121218d6`.

## Key Decisions (recommendations first)

| # | Recommendation | Why |
|---|---|---|
| 1 | **BUILD the new repo around Restream's official MCP server and REST API, not a home-made OAuth integration inside ZAOOS.** | Restream shipped a remote MCP server on 2026-06-25 (`https://mcp.restream.io/mcp`, 72 tools, OAuth) and relaunched its REST API on 2026-03-23 (sources/restream-changelog-2025-2026.md). Doc 532's plan (OAuth routes in ZAOOS Spaces) predates both and was never built: `src/app/api/auth/restream/` does not exist. |
| 2 | **SCOPE the repo to "how ZAO goes live on Restream": show templates, overlays, post-show pipeline, runbooks.** Leave Stream.io/Livepeer Spaces multistream in ZAOOS. | The Spaces RTMP code (`src/lib/spaces/rtmpManager.ts`) never calls Restream; it is frozen with the streaming cluster per doc 2691 item 6. ZAO's Restream use is Studio (WaveWarZ, ZABAL Games, ZM) plus ATEM for IRL (doc 1346). |
| 3 | **USE "assign participants to scenes" plus placeholders as the default for every ZAO multi-guest show.** Pre-build each show's scenes with placeholders (scriptable through MCP), then assign people to scenes by hand in Studio once they join. | Assigning a participant to a scene is a Studio-only action: the MCP FAQ answers "Can it invite guests or control who is on screen?" with "No." Placeholders can be added through MCP (`add_studio_event_scene_placeholder`). |
| 4 | **MERGE the overlays into the new repo:** ZAOOS `src/app/overlay/zabal-games/` and the public `bettercallzaal/wavewarz-stream` repo. | Both are browser-source overlays written for Restream/OBS. MCP `create_studio_widget` can add "a custom web page" to the Studio library, so one hosted overlay set can be installed into Studio by an agent. |
| 5 | **WIRE the post-show step into `bettercallzaal/zao-media`.** After each show, pull recording link, transcript, chat export and analytics from Restream and open a zao-media content entry. | zao-media already takes new items through a `repository_dispatch` API (its README). Restream exposes recordings, transcripts, chat history and viewer/chat analytics in both REST and MCP. |
| 6 | **DESIGN for the Standard plan.** Zaal, 2026-12-15: ZAO is on Standard. | Standard is 3 channels at once, no Restream branding, and guest channels (pricing page, 2026-12-15). The comparison table puts HD 720p in the first two Studio columns and Full HD from Professional on, so Studio output on Standard is 720p. Dual format and co-producer mode are not on this plan. Clips are a +$19/mo add-on (50 clips), not included. YouTube + X + Twitch fills all 3 slots; a fourth destination means turning one off or a second account (doc 1087's workaround). Whether a guest's paired channel counts toward the 3 is not stated on the pricing page. |
| 7 | **CONNECT the Restream MCP to Claude/Cursor read-only first**, before giving any agent (ZOE included) write tools on a live stream. | MCP write tools can turn destinations off mid-broadcast (`toggle_event_channel_off`) and switch the scene on air. A live-show mistake is public. ZOE using a connector is not a new bot, but the write scope deserves Zaal's sign-off. |

## 1. The feature you linked: "Assign participants to scenes"

Shipped **2025-10-13** (changelog page 3 of 4, not the first page: the link's anchor lives on `/learn/whats-new/page/3/`). Restream's own text:

> Structure your Studio stream by showing speakers on certain scenes while hiding them on others. How it works: Once everyone has joined, go to Sources. Click All scenes and select the specific scenes where you want each participant to appear. When you switch between scenes, participants will automatically be shown or hidden based on your settings.

Their example: a talk show with one guest keeps the guest on all scenes and hides the host on the scene where the guest presents.

It is one link in a chain of Studio scene features. The chain matters more than the single feature:

| Date | Feature | What it adds |
|---|---|---|
| 2025-08-22 | Automatic scene changes for videos and countdowns | Countdown or intro video advances to the next scene by itself |
| 2025-09-12 | Second camera sticks to the scene | Per-scene extra camera angle |
| 2025-09-15 | Show or hide names per scene | Name tags off for screen-share scenes, on for interviews |
| **2025-10-13** | **Assign participants to scenes** | Who appears on which scene |
| 2025-11-05 | Placeholders | Up to 10 empty participant slots per scene; guests fill the first free slot when toggled on air |
| 2026-07-31 | Assign screen shares to scenes | Same idea for screen shares |
| 2026-08-10 | Edit mode | Change any scene while live without touching what is on air; a co-host can prepare the next scene |
| 2026-12-01 | Custom Layouts | Free placement and sizing of every source |
| 2026-12-10 | Scene shortcuts | Option/Alt + 1..9 jumps to a scene; works with Stream Deck hotkeys |
| 2026-12-14 | Green room | Private pre-show call to check a guest's mic and camera before they go on |

What this means for ZAO shows (proposed, not tested on ZAO's account):

| Show | Scene plan |
|---|---|
| WaveWarZ battle | "Intro" (host + both artists), "Artist A plays" (A only, B and host hidden), "Artist B plays", "Vote" (all + QR code to vote). The `wavewarz-stream` lower third as a widget on the play scenes. Zaal, 2026-12-15: WaveWarZ is already on Studio. Doc 912's "OBS to Restream for WaveWarZ" line is stale. |
| ZM daily (M-F 5pm, doc 2304) | "Solo" (Zaal), "Guest" (guest full, Zaal hidden), "Conversation" (both), "Screen" (screen share assigned only here). Countdown scene with auto-advance. |
| ZABAL Games workshops | "Presenter" (presenter + slides), "Panel" (all), names hidden on screen-share scenes. |
| ZAOstock (Oct 3 style IRL) | ATEM/OBS program feed comes in as an encoder, not Studio; Studio scenes only for remote interviews. Doc 2509's uplink limits still apply. |

Restream's how-to for this exact feature: [How to assign guests to specific scenes in Restream Studio](https://youtu.be/aZE5pwjzYCs) (1:29) and the Short [Pin Who Appears in Each Scene](https://youtube.com/shorts/bbJ5wEGF3Dg).

## 2. Everything else Restream shipped that matters to ZAO

The full 106-entry changelog (January 2025 to December 2026) is in `sources/restream-changelog-2025-2026.md`. The ones that change ZAO plans:

| Date | Feature | Why it matters here |
|---|---|---|
| 2026-03-23 | API relaunch: Events, Chat, Clips, Video Storage APIs, OAuth 2.0, WebSockets | Doc 532 mapped an older surface |
| 2026-06-04 | Public analytics API: viewers, chat messages, recording transcripts | Post-show reports without scraping |
| 2026-06-25 | Restream MCP server | The agent route; supersedes most of doc 532's build plan |
| 2026-10-20 | Restream in the Claude connectors directory | One-click connect; also listed in Cursor, ChatGPT, Notion, Grok Bot |
| 2026-02-17 | Landscape and portrait at the same time from Studio | Vertical to TikTok/Shorts while horizontal to YouTube; Professional plan and up |
| 2025-11-13 | Dual output from OBS (Restream Vertical plugin) | Only matters if a show leaves Studio. WaveWarZ does not: it is already on Studio (Zaal, 2026-12-15). Dual format from Studio itself needs Professional, which ZAO is not on. |
| 2026-06-10 | Auto-post live clips with a minimum virality score | Overlaps the ZAOOS `autocliper` idea |
| 2026-08-07, 2026-10-07 | Clips publish to Rumble and Instagram Reels | Clip destinations now: TikTok, YouTube Shorts, Facebook Reels, LinkedIn, X, Rumble, Instagram |
| 2026-10-01 | Clips from public YouTube links | Back-catalog clipping of the 738 videos zao-media catalogs |
| 2026-11-03 | Instagram Live with chat in Restream, no stream key | **Corrects doc 1087**, which says Instagram has no chat API. Needs a public Creator/Business account, 1,000+ followers, 60+ days old; lives up to 1 hour |
| 2026-09-01 | Reply to X live chat from Restream | X is a primary ZAO destination |
| 2026-11-09 | Full chat history plus alerts (YouTube Super Chats and memberships, X likes/follows/subs, Kick subs) | |
| 2026-05-27 | Embed player as a destination (up to 2 per stream) with analytics | A thezao.com / zaoos.com embed counts as a channel |
| 2026-02-08 | Disconnect protection video for RTMP, SRT, WHIP | Festival uplink fallback (doc 2509) |
| 2025-02-18, 2025-11-26, 2025-11-27 | Custom SRT, HLS and WHIP (beta) outputs | WHIP is the WebRTC route that matches ZAOOS's Stream.io/LiveKit research |
| 2026-06-09 | Stream to Patreon with tier visibility | Member-only shows |
| 2025-11-06 | Local 4K recording per guest (beta) | Separate tracks for edits |

**REST API vs MCP, as documented on 2026-12-15** (`sources/restream-api-endpoints.md`, `sources/restream-mcp-tools.md`):

| Area | REST API | MCP server |
|---|---|---|
| Channels, events, destinations, stream keys | Yes | Yes |
| Recordings, storage, transcripts, chat history | Yes | Yes |
| Analytics (viewers, chat) | Yes | Yes |
| Clips | Create project, list, download | Same; cannot post clips to socials |
| Studio captions, tickers, QR codes, brands, fonts, audio | Yes | Yes |
| **Studio scenes** (create, edit, reorder, placeholders, host notes, widgets, switch scene on air) | **Not documented** | **Yes** (40 Studio tools) |
| Invite guests, assign participants to scenes, go live | No | No: "Inviting guests and going live still happen in Restream Studio" |
| Real-time chat events | WebSocket | Read and export only |

So scene setup has to go through MCP today, and who-is-on-which-scene stays a human click in Studio. Restream's March 2026 note says programmatic Studio control is "coming soon" for the API.

## 3. What ZAOOS holds today

Grep for `restream` (case-insensitive) hits about 120 files. Almost all are research and runbooks. **No code in ZAOOS calls Restream.**

### Code

| Path | What it is | Restream? |
|---|---|---|
| `src/lib/broadcast/targetsDb.ts`, `src/app/api/broadcast/targets/route.ts` | Saved RTMP targets; `provider: 'direct' \| 'livepeer' \| 'restream'` | Enum value only; nothing sets it |
| `src/components/settings/BroadcastSettings.tsx` | UI for saved stream keys | Not imported anywhere in `src/` (orphan) |
| `src/lib/spaces/rtmpManager.ts` + `src/components/spaces/Broadcast*.tsx` | Spaces multistream: Stream.io direct RTMP, or Livepeer relay | No. Restream works only as a pasted custom RTMP target |
| `src/app/api/broadcast/status/route.ts` | Twitch/YouTube viewer counts | No. Also a bug: it returns `{ viewerCounts }` (line 122) but `BroadcastPanel.tsx` reads `data.viewers` (line 69), so viewer counts never show |
| `src/lib/autocliper/` | Clip drafts; `sourceType: 'restream'` (`types.ts` line 15) | Label only; no Restream fetch |
| `src/app/overlay/zabal-games/` (+ README) | Browser-source overlays for OBS / Restream Studio, URL params, no backend | Built for Restream; move candidate |
| `scripts/archive/setup-broadcast-targets.sql` | DDL with the `restream` provider check | Archived |

No `RESTREAM_*` variable is in `.env.example`. Runbook doc 1228 puts the credentials at `~/.zao/private/restream.env` on Zaal's machine.

### Research and runbooks

| Doc | Date | What it says |
|---|---|---|
| 532 Restream Developer API | 2026-05-21 | OAuth plan for ZAOOS Spaces; never built. Says Studio brands have "no integration value" because "we don't" host in Studio. **Stale:** ZAO does host in Studio now (912, ZABAL Games, ZM), and MCP exists |
| 215 OBS/Restream/StreamYard features | 2026-03-28 | Gap analysis vs ZAOOS Spaces |
| 912 Restream vs StreamYard vs OBS | 2026-06-26 | Restream is the hub; skip StreamYard; always record. Its "OBS to Restream for WaveWarZ" line is **stale**: Zaal, 2026-12-15, WaveWarZ is on Studio. |
| 629 Streaming flywheel | 2026-05-21 | StreamYard as studio, Restream as backup. **Superseded by 912** on the studio choice |
| 1087 Restream strategy jam | 2026-07-14 | Zaal teaching DCoop Studio; 3 paid / 2 free channel cap, multiple-account workaround; `stream2.thezao.com`. Its "Instagram has no chat API" line is **out of date** (2026-11-03) |
| 1346 ZAOstock livestream | 2026-07 | ATEM + Restream |
| 2304 ZM show runbook | 2026-08 | M-F 5pm, Restream to everything, Restream test frame in prep |
| 2130, 1228, 2509 | Jul-Sep 2026 | OBS setup with Freeze, ZAOville day-of, ZAOstock parklet uplink test |
| 163 (archived), 1773, 1170, 1005, 837 | various | Older multistream options, self-hosted `datarhei/Restreamer`, n8n hooks (not built), Restream as VOD source of record |

**No doc mentions Restream's MCP server.** None records which plan ZAO pays for.

### Related repos outside ZAOOS

| Repo | State 2026-12-15 |
|---|---|
| `bettercallzaal/wavewarz-stream` (public, pushed 2026-11-29) | "WaveWarZ Restream Overlay": a "Now battling" lower third for Restream's widget URL box. `bettercallzaal/wavewarz-overlay` now serves the same content. |
| `bettercallzaal/zao-media` (public) | ZM archive; takes new items by `repository_dispatch` |
| `bettercallzaal/zao-streamer-kit` | Named in doc 2691 as private OBS tools. **Not visible** to this machine's GitHub token, so its contents are UNVERIFIED. Zaal, 2026-12-15: the new work goes in a new private `bettercallzaal/zao-restream`, not into this repo. |

## 4. Restream's YouTube channel

[@Restreamio](https://www.youtube.com/@Restreamio): 154 videos, 66 live streams, 542 Shorts, 6 playlists. The full list with links is in `sources/restream-youtube-catalog.md`. YouTube blocked per-video reads from this machine, so the catalog has titles, lengths and view counts but no upload dates; each tab is newest first.

Watch list for building the repo:

| Topic | Video |
|---|---|
| Scenes | [How to assign guests to specific scenes](https://youtu.be/aZE5pwjzYCs) (1:29), [Scenes tutorial in under 5 min](https://youtu.be/fVaH2W-2GdY) (4:48), [Meet Guest Placeholders](https://youtu.be/ci3j_ubjlTU) (1:03), [Show guest names per scene](https://youtu.be/N5fF-c8jnt0), [Edit scenes like a pro while live](https://youtu.be/rchSjj5sli0) (6:41), [Update live stream scenes like a pro](https://youtu.be/PAye4xLJu-M) (2:58), [Best of Studio Scenes](https://youtu.be/zQR7kJ1MfsI) (10:03), [Custom Layouts](https://youtu.be/vGfiyq-_KVA) (1:43), [Green room for soundcheck](https://youtu.be/HJI_8A_v4zM) |
| API and MCP | [Developer Portal walkthrough](https://youtu.be/TsMGIdKsikw) (10:01), [Can MCP servers reduce streaming workload?](https://youtu.be/rtvRHC-JiVU) (10:00), [Your AI can schedule your stream now](https://youtu.be/2hfcc5eBStM) (2:40); full streams in `sources/restream-youtube-catalog.md`: "Connect Restream to Claude and ChatGPT with MCP" (1:15:21), "What Can You Build with Restream's API? Live Demo & AMA" (1:37:35), "AMA: Ask Restream Devs Anything" (1:18:09) |
| Widgets and browser source | Stream "Restream Studio Gets Browser Source: Build Custom Widgets" ([o387kRsngP0](https://youtu.be/o387kRsngP0), 1:36:51), "Widgets, Alerts & Overlays in Restream Studio" ([sK32LP5d6QI](https://youtu.be/sK32LP5d6QI)) |
| Vertical + horizontal | [Same YouTube channel, both formats](https://youtu.be/8pYZMSG7c2w) (234K views), [From the browser, no OBS](https://youtu.be/4tV1vUOG6Bc), [From OBS with the free plugin](https://youtu.be/J8Xxu0bt43k) |
| Encoder path (ZAOstock IRL, not WaveWarZ) | [How to stream from OBS to multiple platforms](https://youtu.be/QaU3mG3z3LE), [Easiest way to connect OBS](https://youtu.be/X5-KoBlQuGw), [RTMP Pull](https://youtu.be/Vu6V7tImQD4). WaveWarZ is on Studio, so these are for the ATEM/OBS shows only. |
| Clips | [Auto-post clips while still live](https://youtu.be/l9uIelYV64A), [Repurpose any stream into Shorts automatically](https://youtu.be/eRqeBCMimQM), [How Restream AI Clips work](https://youtu.be/3aUGwP13JyA) |
| IRL / festivals | [How to take your in-person meetup live](https://youtu.be/3lj9ci6wYv4), [Fast WiFi, frozen stream](https://youtu.be/l5qDiBeAnRY) |
| Music streams | [How Harry Mack live streams rap](https://youtu.be/x3Mc8Ei34q0), [SOFI TUKKER live streaming setup](https://youtu.be/gqkyxWaUw4Q), [Custom music in live streams](https://youtu.be/wScIW4DI-7o) |

The "What's New with Restream" playlist is the video form of the changelog: [PLZDwKD5qhS6IWtWnI-b3XbQ8HiXOQHTcn](https://www.youtube.com/playlist?list=PLZDwKD5qhS6IWtWnI-b3XbQ8HiXOQHTcn).

## 5. The new repo: proposal

A draft README for the repo is in `new-repo-draft/README.md` and an example show file in `new-repo-draft/shows/wavewarz-battle.example.yaml`. Both are proposals to copy in once the repo exists.

**What it is:** the operator kit for ZAO shows on Restream. Shows as files, overlays in one place, agent prompts for the MCP, a small REST client for the post-show pipeline, and the runbooks. Restream stays the system of record; the repo holds no database at first.

| Part | Source | Notes |
|---|---|---|
| `shows/*.yaml` | New | One file per show: destinations, scenes (layout, placeholders, captions, ticker, QR, widgets, host notes), and who goes on which scene |
| `overlays/` | ZAOOS `src/app/overlay/zabal-games/`, `bettercallzaal/wavewarz-stream` | Static pages; hosted on Vercel or GitHub Pages; added to Studio as custom web-page widgets |
| `prompts/` | New | Copy-paste MCP prompts: "set up today's ZM from shows/zm-daily.yaml", "post-show wrap" |
| `src/restream/` | New | Typed REST client: OAuth refresh, events, recordings, transcripts, analytics, captions/tickers/QR |
| `src/postshow/` | New | After an event: recording link, transcript, chat export, viewer and chat analytics, then a zao-media `repository_dispatch` |
| `runbooks/` | ZAOOS docs 912, 1087, 1228, 1346, 2304, 2130, 2509 | Copied as operator pages; the research stays in ZAOOS |

**What stays in ZAOOS:** the research docs (CLAUDE.md: research stays forever); Spaces multistream (`rtmpManager`, Livepeer relay, platform OAuth), which is frozen under doc 2691; `autocliper`. The `zabal-games` overlay route leaves only once the new repo serves the same URLs, or once a redirect is in place, because `src/app/overlay/zabal-games/README.md` gives `https://zaoos.com/overlay/zabal-games` as the base URL people paste into Studio and OBS.

**Secrets:** `RESTREAM_CLIENT_ID`, `RESTREAM_CLIENT_SECRET`, `RESTREAM_REFRESH_TOKEN`, kept in `~/.zao/private/restream.env` per doc 1228, never committed. The app is registered at developers.restream.io (create app, set redirect URI, pick scopes).

**Phases:**

1. Zaal creates the repo and connects the Restream MCP to Claude or Cursor (read-only use first). Record the plan tier.
2. Write `shows/zm-daily.yaml` and `shows/wavewarz-battle.yaml`; have an agent build the scenes through MCP on a test event; Zaal assigns participants by hand and runs one private test.
3. Move the overlays; register them as Studio widgets; redirect `zaoos.com/overlay/zabal-games`.
4. Post-show pipeline to zao-media for ZM.
5. Optional: vertical + horizontal output and auto-posted clips, if the plan allows.

**ZAOOS fixes found along the way, not made here:** the `viewers` vs `viewerCounts` mismatch and the unwired `BroadcastSettings.tsx`. Both are in the frozen Spaces cluster (doc 2691), so they wait for that cluster's decision.

## Rulings (Zaal, 2026-12-15)

| Question | Ruling |
|---|---|
| Where the repo goes | New private `bettercallzaal/zao-restream`. Not `zao-streamer-kit`, not `ZAODEVZ`, not `wavewarz-stream`. |
| Plan | Standard. See decision 6 for what that allows. |
| WaveWarZ source | Already Restream Studio. Doc 912's OBS line is stale. |

This machine's GitHub token cannot create repositories, so the repo itself is still Zaal's to create. The draft README and show file are ready to copy in.

## Still open

May an agent use MCP write tools (scenes, destinations) on a live show, or only before and after? Decision 7 keeps the first connection read-only until this is answered.

## Sources

| # | Source | Method | Result |
|---|---|---|---|
| 1 | https://restream.io/learn/whats-new/ and `/page/2/` to `/page/4/` | `curl -sL`, HTML stripped with Python regex; raw text in `sources/restream-changelog-2025-2026.md` | FULL, 106 entries |
| 2 | https://restream.io/mcp, https://restream.io/mcp/llms.txt, https://restream.io/mcp/llms-full.txt | WebFetch for triage; `curl` for llms.txt and llms-full.txt; tool list copied raw to `sources/restream-mcp-tools.md`; FAQ lines quoted above are from llms-full.txt | FULL |
| 3 | https://developers.restream.io/guide/getting-started, https://developers.restream.io/chat/relay | `curl`, navigation and page text stripped; `sources/restream-api-endpoints.md` | FULL for the endpoint list; request shapes not read |
| 4 | https://restream.io/pricing | `curl -sL -A Mozilla/5.0`, text stripped; channel counts and plan features quoted from raw text. The page has an annual-billing toggle; whether $19/$49/$239 are annual-billed prices is UNVERIFIED | FULL |
| 5 | https://www.youtube.com/@Restreamio tabs | `yt-dlp --flat-playlist`; `sources/restream-youtube-catalog.md` | PARTIAL: titles, lengths, views; per-video dates and descriptions FAILED (YouTube bot check) |
| 6 | ZAOOS repo | `rg`, file reads at `0121218d6`; claims about `BroadcastPanel.tsx`, `status/route.ts`, `types.ts`, docs 532, 912, 1087, 1773 re-checked by direct grep | FULL |
| 7 | `bettercallzaal/wavewarz-stream`, `wavewarz-overlay`, `zao-media`, `zao-streamer-kit` | `gh repo view`, `gh api .../readme` | FULL for the first three; `zao-streamer-kit` FAILED (not resolvable with this token) |
| 8 | Exa web search | Rate-limited (free tier) on the first call | FAILED, not used |
| 9 | Zaal, this session, 2026-12-15 | Direct answers: plan is Standard; WaveWarZ is already on Studio; the repo is a new private `bettercallzaal/zao-restream` | FULL |
