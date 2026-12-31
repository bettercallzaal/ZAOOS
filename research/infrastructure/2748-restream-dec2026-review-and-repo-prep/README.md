---
topic: infrastructure
type: decision
status: research-complete
last-validated: 2026-12-15
superseded-by:
related-docs: "infrastructure/532-restream-developer-api-deep-dive, infrastructure/912-restream-vs-streamyard-vs-obs-workflow, infrastructure/215-obs-restream-streamyard-feature-analysis, events/1087-restream-strategy-jam-jul14, media/2304-zm-show-runbook, events/2509-zaostock-parklet-uplink-and-stream-test, infrastructure/2691-zaoos-graduation-map-2026-10, infrastructure/544-livepeer-streaming-zao-os, infrastructure/932-livepeer-zao-ecosystem, infrastructure/1128-znn-24-7-livepeer-channel, infrastructure/2034-livepeer-baraza-integration, technology/1566-livepeer-agent-mcp-zao-setup, infrastructure/233-spaces-streaming-full-audit"
original-query: "https://restream.io/learn/whats-new/#assign-participants-to-scenes review this and review all things in zaoos and tell me what u find in the repo also https://www.youtube.com/@Restreamio find more of all restreams videos and information out there and lets prep to make a new repo for it" (Zaal, 2026-12-15); revision 2: rename the target repo to zao-stream, add a Livepeer review, answer the live-control question (Zaal, 2026-12-15); revision 3: deeper Livepeer pass and the zao-stream streaming-agent design (Zaal, 2026-12-15)
tier: STANDARD
---

# 2748 - Restream and Livepeer in December 2026: what shipped, what ZAOOS holds, and the zao-stream repo

> **Goal:** Review the Restream "assign participants to scenes" feature and everything Restream shipped around it, inventory every Restream and Livepeer thing in ZAOOS, catalog Restream's YouTube channel, and prepare a new repo, `bettercallzaal/zao-stream`. Plan only: no repo is created, no code moves, no ZAOOS code changes in this PR (the Spaces code is frozen under doc 2691). Creating the repo is Zaal's call.

All web captures were taken 2026-12-15 from this cloud machine; methods are in Sources. Repo measurements are against ZAOOS `origin/main` at `0121218d6`. Anything not checked in code, in a doc, or by a fetch this run is marked UNCHECKED.

## Revision 2 (2026-12-15): what changed

- The target repo is now **`bettercallzaal/zao-stream`** (private, once Zaal creates it), so Restream and Livepeer streaming configs, overlays and the post-show pipeline live together. Every earlier `zao-restream` mention is renamed.
- New section 6 reviews Livepeer in ZAOOS. Headline: **Livepeer Studio, the hosted API every Livepeer call in ZAOOS uses, was retired in December 2026.** Its API now answers HTTP 410, and its live streaming, playback and stored recordings are gone (section 6, `sources/livepeer-studio-retirement.md`).
- Live control is ruled: the Restream MCP stays read-only, and no agent switches scenes or destinations during a live show without Zaal's explicit go (decision 7).

## Revision 3 (2026-12-15): what changed

- Section 6 now records a second pass over every Livepeer SDK call, the Spaces relay call graph, docs 932 and 1566, and the hosts that can be reached from this machine. A post-show Livepeer transcode inside `zao-stream` does not make sense on what is checkable.
- Section 7 is the streaming-agent design: Restream reads by default, Stream.io direct RTMP stays a person-operated path in ZAOOS, and the post-show handoff files a zao-media pull request. It is not a new bot, and it does not write during a live show.

## Revision 4 (2026-12-15): what changed

- Section 8 is a read-only pass over the repos this token can open. `wavewarz-overlay` redirects to `wavewarz-stream`, which is already the live overlay. `ZAOVideoEditor` is already the post-show clipper and treats Restream's YouTube VOD as the source. `zao-stream` should point at those, not copy them.
- `zao-streamer-kit` was readable on 2026-10-20 (doc 2691) and is not readable with this token now. `zaalclip` and `ZAODEVZ/ZAOresearch` do not resolve. `ZAODEVZ/zabalgames`, `ZAOstock`, and `ZAOcowork` are public and were not read, so their contents stay UNCHECKED. The Studio widget host in use stays UNCHECKED.

## Key Decisions (recommendations first)

| # | Recommendation | Why |
|---|---|---|
| 1 | **BUILD the new repo around Restream's official MCP server and REST API, not a home-made OAuth integration inside ZAOOS.** | Restream shipped a remote MCP server on 2026-06-25 (`https://mcp.restream.io/mcp`, 72 tools, OAuth) and relaunched its REST API on 2026-03-23 (sources/restream-changelog-2025-2026.md). Doc 532's plan (OAuth routes in ZAOOS Spaces) predates both and was never built: `src/app/api/auth/restream/` does not exist. |
| 2 | **SCOPE `zao-stream` to "how ZAO goes live": Restream show templates, overlays, the post-show pipeline, runbooks, and the Livepeer configs that still have a use (section 6).** Leave the Stream.io/Livepeer Spaces multistream code in ZAOOS. | The Spaces RTMP code (`src/lib/spaces/rtmpManager.ts`) never calls Restream; it is frozen with the streaming cluster per doc 2691 item 6. ZAO's Restream use is Studio (WaveWarZ, ZABAL Games, ZM) plus ATEM for IRL (doc 1346). Its Livepeer relay path depends on the retired Livepeer Studio API, so there is nothing to move from it. |
| 3 | **USE "assign participants to scenes" plus placeholders as the default for every ZAO multi-guest show.** Pre-build each show's scenes with placeholders (by hand, or through MCP only with Zaal's go per decision 7), then assign people to scenes by hand in Studio once they join. | Assigning a participant to a scene is a Studio-only action: the MCP FAQ answers "Can it invite guests or control who is on screen?" with "No." Placeholders can be added through MCP (`add_studio_event_scene_placeholder`). |
| 4 | **POINT show files at the overlays that already exist. Move only the one that has no other home.** `bettercallzaal/wavewarz-stream` stays the WaveWarZ overlay (section 8). ZAOOS `src/app/overlay/zabal-games/` is the piece that still lives only in the lab. `src/app/overlay/now-playing/` stays, because it calls `/api/overlay/now-playing`. | Copying `wavewarz-stream` into `zao-stream` would fork a site that is already deployed. Adding a widget URL to Studio is a Restream write, so it stays a hand step under decision 7. |
| 5 | **WIRE the post-show step into `bettercallzaal/zao-media`.** After each show, pull recording link, transcript, chat export and analytics from Restream and open a zao-media content entry. | zao-media already takes new items through a `repository_dispatch` API (its README). Restream exposes recordings, transcripts, chat history and viewer/chat analytics in both REST and MCP. |
| 6 | **DESIGN for the Standard plan.** Zaal, 2026-12-15: ZAO is on Standard. | Standard is 3 channels at once, no Restream branding, and guest channels (pricing page, 2026-12-15). The comparison table puts HD 720p in the first two Studio columns and Full HD from Professional on, so Studio output on Standard is 720p. Dual format and co-producer mode are not on this plan. Clips are a +$19/mo add-on (50 clips), not included. YouTube + X + Twitch fills all 3 slots; a fourth destination means turning one off or a second account (doc 1087's workaround). Whether a guest's paired channel counts toward the 3 is not stated on the pricing page. |
| 7 | **RULED (Zaal, 2026-12-15): the Restream MCP stays read-only for now. No agent switches scenes or destinations during a live show without Zaal's explicit go.** | MCP write tools can turn destinations off mid-broadcast (`toggle_event_channel_off`) and switch the scene on air (`update_studio_event_settings` starting scene while Studio is open). A live-show mistake is public. This covers ZOE and any assistant. Pre-show setup writes (building scenes, captions, widgets) are also off until Zaal widens the scope; the agent drafts, Zaal applies. |
| 8 | **TREAT every Livepeer Studio path in ZAOOS as dead, and do not carry it into `zao-stream`.** Keep Livepeer in `zao-stream` only as a watch item for the Livepeer network's AI tools (Daydream / Livepeer Agent MCP), and not on the live path. Do not build a post-show transcode there. | `https://livepeer.studio/api/stream` answered `410` with `"Livepeer Studio has been retired. This API is no longer available."` on 2026-12-15. The `livepeer@3.5.0` SDK ZAOOS pins defaults to `https://livepeer.studio/api` (its `lib/config.js`), and no ZAOOS route overrides it. Restream already returns the recording, transcript, chat and stats. A Livepeer transcode has no file left to transcode (section 6). |
| 9 | **RUN the streaming agent as a person-driven kit inside `zao-stream`, not as a new bot.** It reads Restream, drafts show files, and after the show files a zao-media pull request. Writes stay off unless Zaal gives a go for one event, and they stay off for the whole time that event is live. | Section 7. Stream.io direct RTMP stays in ZAOOS Spaces, operated by a person, and this agent does not start it. CLAUDE.md forbids a new bot without a doc and Zaal's go. This doc is that review, and it does not ask for a bot. |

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
| Guest invite link of a Studio event | Yes: `GET .../studio/guest-invite`, scope `stream.read` | No tool: "Inviting guests and going live still happen in Restream Studio" |
| Assign participants to scenes, go live | No | No |
| Real-time chat events | WebSocket | Read and export only |

So scene setup has to go through MCP today, and who-is-on-which-scene stays a human click in Studio. Restream's March 2026 note says programmatic Studio control is "coming soon" for the API.

## 3. What ZAOOS holds today

Grep for `restream` (case-insensitive) hits about 120 files. Almost all are research and runbooks. **No code in ZAOOS calls Restream.**

### Code

| Path | What it is | Restream? |
|---|---|---|
| `src/lib/broadcast/targetsDb.ts`, `src/app/api/broadcast/targets/route.ts` | Saved RTMP targets; `provider: 'direct' \| 'livepeer' \| 'restream'` | Enum value only; nothing sets it |
| `src/components/settings/BroadcastSettings.tsx` | UI for saved stream keys | Not imported anywhere in `src/` (orphan) |
| `src/lib/spaces/rtmpManager.ts` + `src/components/spaces/Broadcast*.tsx` | Spaces multistream: Stream.io direct RTMP, or Livepeer relay | No. Restream works only as a pasted custom RTMP target. The Livepeer relay mode is dead since Livepeer Studio's retirement (section 6) |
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
| `bettercallzaal/zao-streamer-kit` | Named in doc 2691 as private OBS tools. **Not visible** to this machine's GitHub token, so its contents are UNCHECKED. Zaal, 2026-12-15: the new work goes in a new private `bettercallzaal/zao-stream`, not into this repo. |
| `bettercallzaal/zaalclip` | Named in docs 2135 and 2256 as the clip pipeline built on the Livepeer Agent MCP. `gh repo view` could not resolve it with this token: whether it exists, and what it uses, is UNCHECKED. |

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

## 5. The new repo: `bettercallzaal/zao-stream`

Drafts to copy in once the repo exists, nothing created yet: `new-repo-draft/README.md`, `new-repo-draft/docs/SCOPE.md`, `new-repo-draft/handoff/packet.template.md`, and `new-repo-draft/shows/wavewarz-battle.example.yaml`.

**What it is:** the operator kit for ZAO shows. Restream carries every live show today; Livepeer has a slot for the parts of its network that still run (section 6), off the live path. Shows as files, overlays in one place, agent prompts for the MCP, a small REST client for the post-show pipeline, and the runbooks. Restream stays the system of record; the repo holds no database at first.

**Constraints it is built around (Zaal, 2026-12-15):**

| Constraint | Effect on `zao-stream` |
|---|---|
| Restream Standard: 3 channels at once | Default destinations are YouTube, X, Twitch. Show files list at most 3. A fourth (Instagram, Kick, Farcaster embed) means dropping one for that show. |
| Studio output is 720p on Standard | Overlays and widgets are designed at 1280x720. |
| WaveWarZ already on Studio | WaveWarZ is a Studio show file, not an OBS profile. |
| MCP read-only; no live scene or destination switching without Zaal's go | Prompts in `prompts/` are read-only (status, chat, analytics, transcript) or produce a plan Zaal applies. No prompt calls a write tool during a show. |
| Livepeer Studio retired | No Livepeer ingest, relay, playback or clip calls in the repo. |

| Part | Source | Notes |
|---|---|---|
| `shows/*.yaml` | New | One file per show: destinations, scenes (layout, placeholders, captions, ticker, QR, widgets, host notes), and who goes on which scene |
| `overlays/` | ZAOOS `src/app/overlay/zabal-games/` only, when it moves | WaveWarZ stays in `bettercallzaal/wavewarz-stream` (section 8). Show files store that URL. `now-playing` stays in ZAOOS |
| `prompts/` | New | Copy-paste prompts. Setup prompts draft a plan and stop. The post-show prompt runs the section 7 reads and files the zao-media pull request. No prompt calls a Restream write tool |
| `src/restream/` | New | Typed REST client: OAuth refresh, events, recordings, transcripts, analytics, captions/tickers/QR |
| `src/postshow/` | New, thin | Files one zao-media pull request (section 7). Does not transcribe or clip. That work is `bettercallzaal/ZAOVideoEditor` (section 8) |
| `runbooks/` | ZAOOS docs 912, 1087, 1228, 1346, 2304, 2130, 2509 | Copied as operator pages; the research stays in ZAOOS |
| `livepeer/` | This doc, section 6 | A `README.md` only: Studio is retired, no ZAOOS call uses another Livepeer host, and a post-show transcode is not worth building. Empty of code. A Daydream experiment waits on section 6's UNCHECKED list and on Zaal |

**What stays in ZAOOS:** the research docs (CLAUDE.md: research stays forever); Spaces multistream (`rtmpManager`, the dead Livepeer relay, platform OAuth, `src/lib/livepeer`, `src/app/api/livepeer`), which is frozen under doc 2691; `autocliper`; `scripts/znn/` (ffmpeg straight to YouTube, no Livepeer, so it still works). The `zabal-games` overlay route leaves only once the new repo serves the same URLs, or once a redirect is in place, because `src/app/overlay/zabal-games/README.md` gives `https://zaoos.com/overlay/zabal-games` as the base URL people paste into Studio and OBS.

**Secrets:** `RESTREAM_CLIENT_ID`, `RESTREAM_CLIENT_SECRET`, `RESTREAM_REFRESH_TOKEN`, kept in `~/.zao/private/restream.env` per doc 1228, never committed. The app is registered at developers.restream.io (create app, set redirect URI, pick scopes).

**Phases:**

1. Zaal creates `bettercallzaal/zao-stream` (private) and connects the Restream MCP to Claude or Cursor for read-only use.
2. Write `shows/zm-daily.yaml` and `shows/wavewarz-battle.yaml`. An agent drafts the scene setup as a plan; Zaal applies it in Studio (or gives an explicit go for the agent to apply it on a test event, never a live one). Zaal assigns participants by hand and runs one private test.
3. Move the overlays; register them as Studio widgets; redirect `zaoos.com/overlay/zabal-games`.
4. Post-show pipeline to zao-media for ZM. Read-only on the Restream side.
5. Optional, only with a plan change: vertical + horizontal output (Professional) and auto-posted clips (Clips add-on).

**ZAOOS fixes found along the way, not made here:** the `viewers` vs `viewerCounts` mismatch, the unwired `BroadcastSettings.tsx`, and the dead Livepeer relay path (section 6). All are in the frozen Spaces cluster (doc 2691), so they wait for that cluster's decision.

## 6. Livepeer in ZAOOS, and where it fits in `zao-stream`

### The finding that decides everything: Livepeer Studio is retired

Captured 2026-12-15 (`sources/livepeer-studio-retirement.md`):

- `https://livepeer.studio/` and `/pricing` show one page: "Livepeer Studio, the hosted video platform at livepeer.studio, shut down in December 2026. The dashboard, API, live streaming, uploads and playback are no longer available. Video, recordings and account data stored in Studio have been deleted and cannot be recovered. The Livepeer network itself is not affected."
- `GET https://livepeer.studio/api/stream` answers `410` with `{"error":"Livepeer Studio has been retired. This API is no longer available."}`.
- `rtmp.livepeer.com`, the ingest host hard-coded in ZAOOS, returned no DNS answer from this machine.
- The `livepeer` npm SDK at the version ZAOOS pins (3.5.0, `package-lock.json`) has `https://livepeer.studio/api` as its server (`lib/config.js`, from `npm pack livepeer@3.5.0`). No ZAOOS route passes another server URL.

The exact shutdown day is UNCHECKED: the page says only "December 2026".

### Code: everywhere Livepeer is referenced, configured or called

| Path | What it does | Verified in code | State now |
|---|---|---|---|
| `package.json` line 98 | `"livepeer": "^3.5.0"` | Yes | SDK for a retired API |
| `next.config.ts` line 57 | `livepeer` in a package list | Yes (the line); what the list is for was not read | Harmless |
| `.env.example` lines 98-99 | `LIVEPEER_API_KEY=`, "multistream + recording + clips" | Yes | Key is useless now. Whether it was ever set in Vercel is UNCHECKED (doc 544 said empty, doc 932 said "now set"; neither is checkable from here) |
| `src/app/api/livepeer/stream/route.ts` | POST, session check, Zod. Creates one Livepeer multistream target per destination, then a stream with `record: true`; returns ingest `rtmp://rtmp.livepeer.com/live` | Yes | Fails: API 410 |
| `src/app/api/livepeer/stream/[id]/route.ts` | GET stream status (**no session check**), DELETE (session check) | Yes | Fails: API 410. `src/lib/surface-map.ts` (line 1698) and doc 2245 list both methods as `session`; the GET does not check one |
| `src/app/api/livepeer/clip/route.ts` | POST, session check, Zod. `stream.createClip` from any `playbackId` | Yes | Fails: API 410. No UI calls it (only tests and the surface map) |
| `src/lib/livepeer/client.ts` | Browser wrappers for the three routes | Yes | `createClip` and `getLivepeerStreamStatus` have no caller outside tests |
| `src/lib/spaces/rtmpManager.ts` lines 109-224 | Spaces "relay" mode: create Livepeer stream, push one Stream.io RTMP to it, Livepeer fans out; stop deletes the stream | Yes | Fails at the first step; targets are marked errored (lines 127-135). Multistream targets created per start were never deleted, only the stream |
| `src/components/spaces/BroadcastModal.tsx` lines 49, 362-379 | Direct / Relay toggle; shows "Relay mode recommended for 3+ platforms" | Yes | Recommends a mode that cannot work |
| `src/middleware.ts` line 78 | `/api/livepeer` rate limit, 10 per minute | Yes | Harmless |
| `src/lib/broadcast/targetsDb.ts`, `api/broadcast/targets`, `scripts/archive/setup-broadcast-targets.sql` | `provider` enum includes `livepeer` | Yes | Label only |
| `src/lib/surface-map.ts`, `src/app/(auth)/overview/data.ts` | Route and domain listings | Yes | Listing only |
| `scripts/znn/` | ZNN 24/7 channel: ffmpeg loop straight to YouTube Live, "No Livepeer spend"; Livepeer named as the paid upgrade (doc 1128) | Yes | Works without Livepeer; the upgrade path is gone. Whether ZNN is running on the VPS is UNCHECKED |

Not found anywhere in ZAOOS code: a Livepeer webhook receiver, a playback player (`@livepeer/react` or `lvpr.tv` embed), a stored `playbackId`, or a Daydream / Livepeer Agent call.

Live usage is UNCHECKED: nothing in the code, the runbooks or the daily notes searched shows a ZAO show that ran through the relay. The Restream-era runbooks (1228, 1346, 2304, 2509) never use it. If any recordings were stored in Livepeer Studio, Livepeer says they are deleted.

Commit history: the last code change under `src/lib/livepeer` and `src/app/api/livepeer` is 002419ece (2026-09-08, a test fix); ZNN's ffmpeg lane landed in 8d35eda56 (2026-07-16).

### Revision 3: every call, and what a second pass could reach

**SDK calls.** Three route files construct `new Livepeer({ apiKey })` and pass nothing else. No route sets `serverURL`. The SDK default remains `https://livepeer.studio/api` (source 11). `next.config.ts` lists `livepeer` in `serverExternalPackages` so the package stays out of the client bundle. That line does not choose a host.

| Route | SDK method | Production caller |
|---|---|---|
| `POST /api/livepeer/stream` | `multistream.create` once per destination, then `stream.create` with `record: true`. The response hard-codes ingest `rtmp://rtmp.livepeer.com/live` | `createLivepeerStream` in `src/lib/livepeer/client.ts`, called only from `startRelay` in `src/lib/spaces/rtmpManager.ts` |
| `GET /api/livepeer/stream/[id]` | `stream.get` | `getLivepeerStreamStatus`. No caller outside tests. This GET does not check a session |
| `DELETE /api/livepeer/stream/[id]` | `stream.delete` | `deleteLivepeerStream`, from `startRelay` when the Stream.io push fails, and from `stopAll` when the mode is relay |
| `POST /api/livepeer/clip` | `stream.createClip` | `createClip`. No caller outside tests. `src/lib/autocliper` has its own `createClipDraft` and does not import this module |

The client test fixture uses the string `rtmp://live.livepeer.com/live/key-123`. That host is not in any production file.

**Non-Studio endpoints.** No route, script, or client calls `livepeer.cloud`, `livepeer.org`, Catalyst, an orchestrator, `lvpr.tv`, Daydream, or `dream-gateway`. Those names live in the research docs. They are not calls.

**Did any show use the relay?** The only path is `BroadcastModal` mode `relay` to `startRelay`. The feature commits are `ed047b388` (broadcast infrastructure), `f89401b24` (the RTMP manager), and `79ecfc82c` (the mode toggle). Later Livepeer commits are tests and formatting, ending at `002419ece` on 2026-09-08. ZNN (`8d35eda56`, 2026-07-16) never calls Livepeer. No commit, runbook, or daily note in the search records a Livepeer stream id, a stored `playbackId`, or a show that ran through the relay. A show that ran and was never written down is UNCHECKED.

**Docs 932 and 1566, read in full for the claims this pass depends on.** Doc 544 (2026-05-21) says `LIVEPEER_API_KEY` is empty and a production relay call returns 500. Doc 932 (updated 2026-07-15) says the key "is now set" and a free Sandbox pilot is unblocked. Doc 1566 repeats that the Studio key is set, and says the Daydream key is a separate `sk_` value. None of the three files includes a Vercel value or a successful API body. Whether the key was ever set on Vercel is UNCHECKED. A key that is set still calls an API that returns 410.

Doc 1566's "What to Report Back" list is five empty checkboxes. The file never recorded an install or a test. That shows the doc was not updated. It does not prove the install never happened, so Daydream install status stays UNCHECKED.

**Hosts checked again on 2026-12-15** (raw notes in `sources/livepeer-studio-retirement.md`):

| Host | Result |
|---|---|
| `https://livepeer.studio/api/stream` | `410`, same retirement JSON |
| `https://livepeer.org/` | `200`. The network site is up. The network is not the API ZAOOS calls |
| `https://docs.livepeer.org/` | `200` after a redirect to `/network`. The landing text is "Run the Livepeer network" (orchestrator and delegator guides). This pass did not read every docs page |
| `https://app.daydream.live` | `307` to `/dashboard`. The app host answers. That is not proof the MCP tools still exist |
| `storyboard.daydream.monster` (`/api/mcp` and `/install.sh`) | No answer from this machine. UNCHECKED |
| `github.com/livepeer/storyboard` | `gh search repos storyboard --owner livepeer` returned nothing. UNCHECKED whether the repo moved or is private. Doc 932 cited it |
| `bettercallzaal/zaalclip`, `bettercallzaal/zao-streamer-kit` | `gh repo view` could not resolve either. UNCHECKED |
| Studio shutdown day | The retirement page still says only "December 2026". UNCHECKED |
| ZNN on the VPS | Not opened. `scripts/znn/znn-stream.sh` is the ffmpeg-to-YouTube lane and does not call Livepeer. Whether the process is running is UNCHECKED |

**A post-show Livepeer workflow in `zao-stream/livepeer/` does not make sense on what is checkable.** Restream already returns the recording, the transcript, the chat, and the viewer stats, and section 7 files those into zao-media. Livepeer Studio says its recordings and account data were deleted. `record: true` and `createClip` call the retired API. There is no Livepeer file left to transcode. Daydream diarized transcripts would be an experiment on a copy of a finished Restream recording, and only after that endpoint answers and Zaal approves it. Until then `livepeer/` is a README of this paragraph, with no code.

### Docs: what they say, and what is now stale

| Doc | Date | What it says | Status 2026-12-15 |
|---|---|---|---|
| 544 Livepeer streaming for ZAO OS | 2026-05-21 | USE Livepeer Studio; keep relay as default for more than 2 targets; `record: true`; BUILD `/api/livepeer/webhook` | **Superseded**: Studio is retired. The webhook was never built |
| 233 Spaces streaming audit | 2026-05-21 | Livepeer routes MISSING, relay 404 | **Stale both ways**: the routes were added later, and are now dead for a different reason |
| 932 Livepeer for ZAO | 2026-07-15 | Pilot Studio on free Sandbox; Livepeer Inc said Studio was being wound down ("coast"); the energy moved to Daydream / Livepeer Agent | Its warning came true. The Studio pilot is gone. Whether the pilot ever ran is UNCHECKED |
| 1128 ZNN 24/7 via Livepeer | 2026-07-16 | Livepeer Studio Growth tier ($267/mo) for 24/7 with native multistream; Restream as fallback | **Superseded**: ZNN shipped the $0 ffmpeg lane instead, and the Studio tier no longer exists |
| 1566 Livepeer Agent MCP setup | 2026-07-18 | Daydream MCP at `storyboard.daydream.monster/api/mcp` for diarized transcripts and vision; private alpha; due Jul 22 | Whether Zaal installed it is UNCHECKED. The endpoint gave no answer from this machine (could be this VM's network policy): UNCHECKED |
| 992 Live clipper | 2026-07-08 | "HLS/Livepeer first (ZAO already streams there)", Livepeer clip route as the primary path | **Wrong now** and UNCHECKED then: no ZAO show is shown streaming through Livepeer. The clip route is dead |
| 2034 Livepeer + Baraza | 2026-07-23 | Recommends the Livepeer Studio API for Baraza's (Aziz's) media kit | **Superseded** for the Studio part. Aziz may need telling; this PR does not contact anyone |
| 2256, 2135 | Jul-Aug 2026 | `zaalclip` uses the Livepeer Agent MCP; keyless community gateway `dream-gateway.livepeer.cloud` | Gateway gave no answer from this machine: UNCHECKED. `zaalclip` repo not visible: UNCHECKED |
| 2297 Matteo call | 2026-08-06 | Livepeer's pitch has moved to Daydream and AI; his web3 radio would use RTMP ingest abstracted through Livepeer | Context only |
| 2691, 2692, 836, 2245 | Jul-Oct 2026 | List `api/livepeer` (6 files) inside the frozen streaming cluster | Still accurate as a listing |

This PR edits none of these docs. Marking 544, 1128 and 2034 superseded, and fixing 992, is a follow-up for a docs PR.

### How Livepeer fits into `zao-stream`

| Role | Before | Now | In `zao-stream` |
|---|---|---|---|
| Multistream fan-out | Livepeer relay (ZAOOS Spaces), or Restream | Restream only | Restream, Standard: YouTube, X, Twitch |
| Ingest for IRL / encoder shows | Doc 1128 planned Livepeer ingest | Restream RTMP/SRT ingest (Studio for WaveWarZ, ZM, ZABAL Games; ATEM/OBS for ZAOstock) | Restream |
| Recording and clips | Livepeer `record: true` + clip route | Restream cloud recordings (Standard: 15 days storage; 6 or 10 hours per stream, see the note below). Clips need the add-on | Restream recordings feed the post-show pipeline, which must pull each recording within 15 days |
| 24/7 channel (ZNN) | Livepeer Studio Growth tier as the upgrade | ffmpeg straight to YouTube, in ZAOOS `scripts/znn/` | Stays out of Restream: a looping 24/7 stream would compete for the 3 Standard channels. Whether Restream lets one Standard account run two streams at once is UNCHECKED |
| AI on recordings (diarized transcripts, highlight detection) | Livepeer Agent / Daydream (doc 1566), alpha | The Daydream app host answers; the MCP endpoint does not, from this machine. Install checklist in doc 1566 is empty | Not a workflow. Restream's own transcript covers the post-show need. A Daydream trial stays gated (section 7) |
| Self-hosted Livepeer (Catalyst, orchestrator) | Skipped in 544 and 932 | Not evaluated this run | Out of scope |

The note on recording limits: the pricing page's comparison table (raw HTML, captured this run) has five plan columns but lists four values per row: recording length "6 hrs, 10 hrs, 10 hrs, Custom" and storage "15 days, 15 days, 30 days, Custom". If Free has no cloud recording, Standard is 6 hours; if it has, Standard is 10. Standard's storage is 15 days either way. Standard's recording length is UNCHECKED.

## 7. The streaming agent for `zao-stream`

One kit, run by a person in Claude or Cursor, living in `zao-stream` once that repo exists. It is not a Telegram bot and it does not get its own process. CLAUDE.md requires a numbered doc and Zaal's go before a new bot. This section is the design, and it does not ask for one.

The kit has three phases. Pre-show it drafts a plan from `shows/<show>.yaml` and stops. During the show it only reads. After the show it reads the recording, transcript, chat and stats, then files a zao-media pull request.

### Two paths, kept apart

| Path | What works today | Who operates it | This agent |
|---|---|---|---|
| Restream Studio shows (WaveWarZ, ZM, ZABAL Games) and ATEM/OBS shows that ingest to Restream | Restream Standard: 3 channels, 720p Studio, YouTube + X + Twitch | A person in Studio. Scene assignment and going live have no API. The REST API can return the guest invite link; see Permissions | Reads. Writes only with Zaal's go, and never while that event is live |
| A Spaces room that restreams | Stream.io direct RTMP (`startDirect` in `src/lib/spaces/rtmpManager.ts`). One `startRTMPBroadcasts` call per start, one entry per destination | A person in the Spaces broadcast modal, on Direct | Does not start, stop, or retry it. The code stays in ZAOOS under doc 2691 |
| Spaces "Relay" | Nothing. `startRelay` calls `createLivepeerStream`, which calls the retired API. On failure every target is marked `error` and `isLive` is false. There is no fallback to Direct inside that function | Nobody. The modal still offers Relay and, at 3 or more destinations, says "Relay mode recommended for 3+ platforms" (`BroadcastModal.tsx`) | Tells the operator to use Direct. Hiding the toggle is a frozen-code change and waits on doc 2691 |
| ZNN 24/7 | ffmpeg straight to YouTube (`scripts/znn/znn-stream.sh`) | The VPS, if it is running. Whether it is running is UNCHECKED | Out of scope. A looping channel would compete for Standard's 3 slots |
| Livepeer | No working call | Nobody | Never a fallback, including when Restream is down |

Do not send the same show out both as a Restream Studio event and as a Spaces direct broadcast unless Zaal says so for that show. Whether anyone does that today is UNCHECKED.

### Permissions

Restream MCP tags are from `sources/restream-mcp-tools.md` (72 tools). The same boundaries apply to the REST client in `src/restream/`: a route that changes account state is a write.

**Allowed any time, including while an event is live.** These are the tools tagged read, minus the webinar pair:

- Account and channels: `get_current_user`, `list_channels`, `check_channel_api_access`.
- Events and destinations: `list_user_events`, `get_event`, `list_event_destinations`, `check_event_channels_activation`.
- Studio library, read: `get_studio_setup`, `get_studio_scene_notes`, `list_studio_brands`, `list_studio_fonts`, `list_studio_captions`, `list_studio_tickers`, `list_studio_qr_codes`, `list_studio_widgets`, `list_studio_images`, `list_studio_video_backgrounds`, `list_studio_music`.
- After the show: `list_user_recordings`, `get_recording_download_url`, `list_user_storage_files`, `get_event_analytics_viewers`, `get_event_analytics_messages`, `list_event_chat_messages`, `get_event_chat_history_download_url`, `get_event_transcript`, `list_user_clips_projects`, `get_user_clips_project_details`.
- Local files: draft or edit `shows/*.yaml`. A YAML file with more than 3 destinations is refused.

**Refused even though the MCP tags them read.** `list_event_webinar_registrants` and `get_event_webinar_registrants_download_url` return names and email addresses. ZAO shows are not webinars. The agent does not call them.

**Refused: the guest invite link.** The REST route `GET /v2/user/events/{eventId}/studio/guest-invite` needs only the `stream.read` scope, so a read-only token can fetch it. Anyone who opens the link joins the event's Studio room as a guest, and it stays valid until the host generates a new one or the event ends (source 17). The agent and `src/restream/` do not call it. The host shares the link from Studio.

**Off until Zaal gives a go for that one event, and only while the event is not live.** Every other MCP tool, all of them tagged write. That includes creating and editing events, scenes, captions, tickers, QR codes, widgets and uploads, and `toggle_event_channel_on` / `toggle_event_channel_off`. The go is for a test event or for pre-show setup. It is not a standing grant. Decision 7 still requires a fresh go each time.

**Off for the whole time an event is live, even if Zaal has given a pre-show go.** In particular `update_studio_event_settings` (while Studio is open, the starting-scene field switches the scene on air) and `update_studio_event_scene` (most edits apply live), plus both destination toggles. Nothing in this design turns those on. They stay off until Zaal says otherwise, in a later ruling.

**Off even after the show, unless Zaal names that tool.** `list_event_transcriptions` is tagged write because it starts a transcription when none exists. The agent uses `get_event_transcript` and stops if that is empty. `create_user_clips_project` and `create_user_clip_download` stay off: clips are a paid add-on, not part of Standard.

**How "live" is decided until a better field is checked.** Which `get_event` or `get_studio_setup` field means on air is UNCHECKED. Until it is checked, the agent treats an event as live when Zaal says it is, or when its scheduled start has passed and no end is recorded. In that window every write is refused.

**Secrets.** Restream credentials stay in `~/.zao/private/restream.env`. The zao-media token stays in `~/.zao/private` (the curl example in zao-media `docs/api.md` uses `ZM_TOKEN`). Neither file is committed, and neither is printed into a show file, a prompt, or a zao-media payload. `LIVEPEER_API_KEY` is not read and not copied into `zao-stream`.

**Stream.io.** No tool in this agent calls `startRTMPBroadcasts`, `stopRTMPBroadcast`, or `stopAllRTMPBroadcasts`. Stream.io's own cap on simultaneous RTMP destinations is UNCHECKED. The ZAOOS code sends every target in one call, and if that call throws, every target is marked error.

### Failure and fallback

1. A Restream read fails. Retry that read twice. Then stop and tell the operator. Do not switch the failure into a write, and do not fall over to Livepeer or to Spaces relay.
2. A show file lists a fourth destination, or `check_event_channels_activation` says the plan cannot hold the set. Refuse the plan and ask which channel to drop. Do not call `toggle_event_channel_off` to make room.
3. The operator selected Relay in Spaces. Leave the code alone. The function already fails closed: targets errored, not live, no Direct fallback. The operator switches the modal to Direct and starts again.
4. Restream is down at show time. The show waits, or the operator runs a single platform from that platform's own encoder. The agent does not invent a Livepeer ingest.
5. The recording is not ready when the show ends. Poll `list_user_recordings` until it appears, and pull it before the 15-day storage window. The download URL is temporary (the tool's own description). Copy the file out before using it, and do not store that URL as the permanent media link. How long the URL stays valid is UNCHECKED.
6. `get_event_transcript` is empty. Stop. Do not call `list_event_transcriptions` to force a job.
7. The zao-media dispatch fails. Keep the payload in a local outbox with no secrets, and retry the same event once the token works. Never set `publish` to true to get past the failure.
8. Two reads disagree. Report both. Do not write to Restream to make them match.

### Post-show handoff into zao-media

Verified against `bettercallzaal/zao-media` `docs/api.md` (public README points at it; fetched 2026-12-15). The call is:

`POST https://api.github.com/repos/bettercallzaal/zao-media/dispatches`

with `event_type` `add-media`. Required payload fields are `title` and `date` (`YYYY-MM-DD`). Set `class` to `live`, `publish` to `false` (that opens a pull request; `true` commits to main and stays off), and `youtubeUrl` only when the read returned a real YouTube link. Whether a Restream event payload includes that YouTube id is UNCHECKED. If it does not, leave `youtubeUrl` out and put the Restream event id in `summary`. Do not put the temporary recording URL in `youtubeUrl`.

One dispatch per Restream event id. The agent keeps a local log of ids already filed, because whether zao-media dedupes is UNCHECKED. Zaal merges the pull request. The agent does not merge it.

### Still gated on Zaal, or still UNCHECKED

| Item | State |
|---|---|
| Pre-show Restream writes (scenes, captions, widgets) on a named test event | Gated. Needs a go each time. Not granted here |
| Scene or destination changes during a live show | Off. Not granted here |
| `publish: true` on a zao-media dispatch | Off |
| Clips add-on and the two clip write tools | Off until the add-on is bought and Zaal names the tool |
| Daydream / Livepeer Agent, on a copy of a finished recording | Off. Endpoint did not answer. Install UNCHECKED |
| Vercel `LIVEPEER_API_KEY`, exact Studio shutdown day, `zaalclip`, `zao-streamer-kit`, ZNN process, storyboard repo | UNCHECKED. None of them unblock a build |
| Which Restream field means on air, how long a recording URL lasts, whether the event includes a YouTube id, whether zao-media dedupes, Stream.io's RTMP cap, whether one Standard account can run two streams | UNCHECKED. The rules above choose the strict reading until then |
| Hiding the Spaces Relay toggle | Gated on the doc 2691 decision. Not done in this PR |

## 8. What already exists outside ZAOOS (read 2026-12-15)

This token's `gh repo list bettercallzaal --limit 100` returned public repositories only. A private repository this token cannot see does not appear. `bettercallzaal/zao-stream` does not exist yet.

| Repo | Access | What it actually is | What `zao-stream` should do |
|---|---|---|---|
| `bettercallzaal/wavewarz-stream` | Public. Pushed 2026-11-29. `github.com/bettercallzaal/wavewarz-overlay` answers 301 to this repo | Two different pages. `index.html` is the Restream/OBS widget: `?left=&right=&sub=` on the site root, and it also polls `/ww-activity.json` (rewritten to `wwtracker.vercel.app`). `stream/index.html` is the public watch page for `stream.wavewarz.info` (player, vote, chat). The page names `wavewarz-overlay.vercel.app` as a parent host | Do not copy it. Show files link to `https://<that-deploy>/?left=&right=`. Which host is pasted into Studio today is UNCHECKED |
| `bettercallzaal/zao-media` | Public. `docs/api.md` and `.github/workflows/media-api.yml` read | `content/*.json` is what the build publishes. The dispatch requires `title` and `date`, opens a PR unless `publish` is true, and writes `hasTranscript: false` every time. There is no field for a Restream event id or a transcript body. `CLAUDE.md` also calls `media-log.md` the source of truth; the workflow only writes JSON, and the build generates the log | The post-show step files that PR and stops. It cannot attach a transcript through this API. Unless the payload sets `slug`, the slug is `<date>-<title>` (the title part lowercased and cut at 60 characters), and a PR dispatch force-pushes `media/<slug>`. A retry of the same show updates its own branch. A second show overwrites it only if it has the same date and the same title part |
| `bettercallzaal/ZAOVideoEditor` | Public. README read | Local app. Transcript, trim, vertical clips, social drafts, YouTube package. "YouTube VODs from Restream are the canonical source." Livestream-day mode marks moments during a show and clips them from the VOD after. ZABAL export writes into a local `ZAODEVZ/zabalgames` checkout and does not push | Do not rebuild this in `zao-stream`. Clips and the live transcript stay here. `zao-stream` only logs the show |
| `ZAODEVZ/zabalgames`, `ZAODEVZ/ZAOstock`, `ZAODEVZ/ZAOcowork` | Names resolve and the repos are public. Files were not read | Contents UNCHECKED. ZAOVideoEditor's README says it writes a ZABAL export into a local zabalgames checkout. What those three repos hold beyond that sentence is UNCHECKED | Do not treat them as a streaming home until someone reads them |
| `ZAODEVZ/ZAOresearch` | `gh repo view` could not resolve it | Doc 2691 read it on 2026-10-20 | UNCHECKED |
| `bettercallzaal/zao-streamer-kit` | Not resolvable now | Doc 2691 (2026-10-20) lists it as a private OBS-tools repo and says that read succeeded | UNCHECKED. Open it before creating `zao-stream`, so OBS setup is not rebuilt |
| `bettercallzaal/zaalclip` | Not resolvable | Named in docs 2135 and 2256 | UNCHECKED |
| `bettercallzaal/juke-space-recap`, `zaoscribe` | Public. READMEs only | A Farcaster-space recap video, and a Discord Whisper bot. Neither talks to Restream | Out of scope |

Inside ZAOOS, `src/app/overlay/zabal-games/` is a static URL-param page (`https://zaoos.com/overlay/zabal-games`) and is the overlay that still has no other repo. `src/app/overlay/now-playing/` fetches `/api/overlay/now-playing?fid=` and stays with the app. `src/lib/autocliper` is a third clip path and is not the one to extend.

### Stale contracts

- Doc 2748's first draft used `https://<overlay-host>/wavewarz/?left=`. The live widget is `/?left=&right=` on the `wavewarz-stream` deploy. The example show file is corrected to that shape. The production host string is still UNCHECKED.
- zao-media's API cannot carry the transcript section 7 reads from Restream. The handoff is a catalog row (title, date, YouTube URL, `class: live`). The transcript stays in ZAOVideoEditor, or in `appearances/<slug>/transcript.md` if someone adds that file by hand.
- Building `src/postshow/` as a transcriber would duplicate ZAOVideoEditor. Section 5 now scopes it to the catalog PR.

## Rulings (Zaal, 2026-12-15)

| Question | Ruling |
|---|---|
| Where the repo goes | New private **`bettercallzaal/zao-stream`** (renamed from `zao-restream` in revision 2), holding Restream and Livepeer streaming configs, overlays and the post-show pipeline. Not `zao-streamer-kit`, not `ZAODEVZ`, not `wavewarz-stream`. |
| Plan | Restream Standard. See decision 6 for what that allows. |
| WaveWarZ source | Already Restream Studio. Doc 912's OBS line is stale. |
| Live control | Restream MCP stays read-only for now. No agent switches scenes or destinations during a live show without Zaal's explicit go (decision 7). |

This machine's GitHub token cannot create repositories, so the repo itself is still Zaal's to create. The draft README and show file are ready to copy in.

## Still open

- Whether pre-show MCP writes (building scenes, captions, widgets on a test event) may run with a standing go, or need a go each time. Decision 7 and section 7 treat them as needing a go each time.
- The dead Livepeer relay in ZAOOS Spaces (the Relay toggle recommends it for 3+ platforms). Hiding or removing it is a change to frozen code, so it waits for the doc 2691 decision on the streaming cluster.
- The UNCHECKED rows in section 7. None of them change the permissions above.
- Which host is pasted into Restream Studio for the WaveWarZ widget (`wavewarz-overlay.vercel.app`, `stream.wavewarz.info`, or another). Section 8 has the URL shape, not the live host.
- Whether `zao-streamer-kit` still exists. It was readable on 2026-10-20 and is not readable with this token. `zaalclip` and `ZAODEVZ/ZAOresearch` do not resolve. `ZAODEVZ/zabalgames`, `ZAOstock`, and `ZAOcowork` resolve and are public; their files were not read, so their contents are UNCHECKED.

## Sources

| # | Source | Method | Result |
|---|---|---|---|
| 1 | https://restream.io/learn/whats-new/ and `/page/2/` to `/page/4/` | `curl -sL`, HTML stripped with Python regex; raw text in `sources/restream-changelog-2025-2026.md` | FULL, 106 entries |
| 2 | https://restream.io/mcp, https://restream.io/mcp/llms.txt, https://restream.io/mcp/llms-full.txt | WebFetch for triage; `curl` for llms.txt and llms-full.txt; tool list copied to `sources/restream-mcp-tools.md` (em dashes changed to hyphens); FAQ lines quoted above are from llms-full.txt | FULL |
| 3 | https://developers.restream.io/guide/getting-started, https://developers.restream.io/chat/relay | `curl`, navigation and page text stripped; `sources/restream-api-endpoints.md` | FULL for the endpoint list; request shapes not read |
| 4 | https://restream.io/pricing | `curl -sL -A Mozilla/5.0`, text stripped; channel counts and plan features quoted from raw text. The page has an annual-billing toggle; whether $19/$49/$239 are annual-billed prices is UNCHECKED | FULL |
| 5 | https://www.youtube.com/@Restreamio tabs | `yt-dlp --flat-playlist`; `sources/restream-youtube-catalog.md` | PARTIAL: titles, lengths, views; per-video dates and descriptions FAILED (YouTube bot check) |
| 6 | ZAOOS repo | `rg`, file reads at `0121218d6`; claims about `BroadcastPanel.tsx`, `status/route.ts`, `types.ts`, docs 532, 912, 1087, 1773 re-checked by direct grep | FULL |
| 7 | `bettercallzaal/wavewarz-stream`, `wavewarz-overlay`, `zao-media`, `zao-streamer-kit` | `gh repo view`, `gh api .../readme` | FULL for the first three; `zao-streamer-kit` FAILED (not resolvable with this token) |
| 8 | Exa web search | Rate-limited (free tier) on the first call | FAILED, not used |
| 9 | Zaal, this session, 2026-12-15 | Direct answers: plan is Standard; WaveWarZ is already on Studio; the repo is a new private `bettercallzaal/zao-stream` (renamed from `zao-restream`); MCP read-only, no live scene or destination switching without an explicit go | FULL |
| 10 | https://livepeer.studio/, https://livepeer.studio/pricing, https://livepeer.studio/api/stream | `curl -sL -A Mozilla/5.0`, text stripped; API status code and JSON body raw; `sources/livepeer-studio-retirement.md` | FULL |
| 11 | `livepeer@3.5.0` npm package | `npm pack livepeer@3.5.0`, `rg 'https://livepeer.studio/api'` over the unpacked package | FULL |
| 12 | `rtmp.livepeer.com`, `storyboard.daydream.monster/api/mcp`, `dream-gateway.livepeer.cloud` | `getent hosts`, `curl --max-time 10` | No answer from this machine. Could be this VM's network policy, so their state is UNCHECKED |
| 13 | ZAOOS Livepeer code and docs | `rg` over `src/` and `scripts/`, file reads of every Livepeer route, `client.ts`, `rtmpManager.ts`, `BroadcastModal.tsx`, `package.json`, `next.config.ts`, `git log` on those paths, docs 544, 932 and 1566 | FULL for the call graph. Vercel, the VPS, and any show that was never written down are UNCHECKED |
| 14 | `https://livepeer.org/`, `https://docs.livepeer.org/`, `https://app.daydream.live`, `storyboard.daydream.monster`, `gh search repos storyboard --owner livepeer` | `curl` status and a stripped landing snippet; `gh search`. Notes appended to `sources/livepeer-studio-retirement.md` | FULL for the status codes. Docs pages beyond the landing, and the storyboard repo's fate, are UNCHECKED |
| 15 | `bettercallzaal/zao-media` `README.md`, `CLAUDE.md`, `docs/api.md`, `.github/workflows/media-api.yml` | `gh api` on the public repo, 2026-12-15 | FULL for the dispatch shape. The workflow hard-codes `hasTranscript: false` and has no Restream event id. Dedup is by the date-and-title slug, not by event |
| 16 | `bettercallzaal/wavewarz-stream` (and the `wavewarz-overlay` redirect), `ZAOVideoEditor` README, `gh repo list bettercallzaal --limit 100`, `gh repo view` on `zao-streamer-kit`, `zaalclip`, `zao-stream`, and `ZAODEVZ/zabalgames`, `ZAOstock`, `ZAOcowork`, `ZAOresearch` | `gh api` trees, README text, `curl -sI` on the overlay URL | FULL for the files named in section 8. Private repos and the Studio widget host in use are UNCHECKED. `ZAODEVZ/zabalgames` was not read past its name |
| 17 | https://developers.restream.io/events/event-studio-guest-invite | `curl -sL -A Mozilla/5.0`, text stripped, 2026-12-23 | FULL for the route, scope and link lifecycle |
