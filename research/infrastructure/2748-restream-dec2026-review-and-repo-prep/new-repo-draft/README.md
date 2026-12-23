# zao-stream (draft)

> Draft README for the proposed private repo `bettercallzaal/zao-stream`, from ZAOOS research doc 2748. Copy it in when the repo exists; nothing here is built yet.

How The ZAO goes live: every show as a file, every overlay in one place, and the steps before and after each stream. Restream carries the live shows. Livepeer has a slot for network experiments on finished recordings, never on the live path.

Restream is the system of record (channels, events, recordings, chat, analytics). This repo holds what ZAO adds on top.

## Account limits this repo is built for

- Restream **Standard**: 3 channels at once. Default destinations: YouTube, X, Twitch. A fourth means dropping one for that show.
- Studio output is **720p** on Standard. Overlays are designed at 1280x720.
- Recordings are kept **15 days**. The post-show pipeline pulls them before then.
- Clips are a paid add-on, not part of Standard.

## What is here

| Path | What |
|---|---|
| `shows/` | One YAML file per show: destinations (max 3), Studio scenes (layout, placeholders, captions, ticker, QR code, widgets, host notes) and who appears on which scene |
| `overlays/` | ZABAL Games browser-source pages, once they move out of ZAOOS. WaveWarZ stays in `bettercallzaal/wavewarz-stream`; show files link to `/?left=&right=` on that deploy |
| `prompts/` | Read-only prompts for an AI assistant connected to the Restream MCP server: stream status, chat, analytics, transcripts, and setup plans a person applies |
| `src/restream/` | Small typed client for the Restream REST API (OAuth refresh, events, recordings, transcripts, analytics) |
| `src/postshow/` | After a stream ends: one zao-media pull request (title, date, YouTube link). Transcription and clips stay in `bettercallzaal/ZAOVideoEditor` |
| `runbooks/` | Operator pages: ZM daily, WaveWarZ Studio, ZABAL Games Studio, IRL festival (ATEM), failover |
| `livepeer/` | Notes only. Livepeer Studio was retired in December 2026. No ingest, relay, playback, or clipping |
| `docs/SCOPE.md` | What this repo does and does not own, and the UNCHECKED list |
| `handoff/packet.template.md` | Blank post-show row for zao-media. No keys. No live controls |

## Already built elsewhere

Detail is in `docs/SCOPE.md`. The post-show blanks are `handoff/packet.template.md`. Do not copy these into this repo.

- WaveWarZ overlay: `bettercallzaal/wavewarz-overlay` redirects to `wavewarz-stream`. The widget is `/?left=&right=` and it polls `wwtracker.vercel.app`. `stream/index.html` is the public watch page on `stream.wavewarz.info`. Which of those hosts is pasted into Studio is UNCHECKED.
- Post-show clips and transcripts: `bettercallzaal/ZAOVideoEditor`, from the YouTube VOD. This repo only files the zao-media row.
- zao-media accepts `title` and `date`. Its workflow writes `hasTranscript: false` every time, and `content/*.json` is what generates `media-log.md`. A retry force-pushes a branch named from the date and the title, so only a second show with the same date and title can overwrite an open pull request.
- ZABAL Games overlay: still only at `src/app/overlay/zabal-games/` in ZAOOS. It has no other repo yet.
- UNCHECKED until someone can open them: `zao-streamer-kit` (readable on 2026-10-20, not with the token used for doc 2748), `zaalclip`, `ZAODEVZ/ZAOresearch`. `ZAODEVZ/zabalgames`, `ZAOstock`, and `ZAOcowork` resolve and are public; their contents were not read, so those contents are UNCHECKED. The Studio widget host in use is UNCHECKED.

## Two ways to read Restream

- **Restream MCP server** (`https://mcp.restream.io/mcp`, OAuth): connect it in Claude, Cursor or ChatGPT from their connector directories. Used **read-only**.
- **Restream REST API** (developers.restream.io): for code that runs without a person, mainly the post-show pipeline. Read-only calls.

Neither can put a guest on a scene or start the stream. The REST API can return a Studio event's guest invite link, and the read scope `stream.read` is enough to fetch it. Do not call that route: anyone with the link can join the Studio room as a guest. Invites, scenes and going live stay in Restream Studio:

1. Open the event in Studio. Build the scenes and placeholders from `shows/<show>.yaml` (by hand, or by an agent with Zaal's explicit go on a test event).
2. Guests wait in the green room for a mic and camera check.
3. In Sources, open "All scenes" next to each participant and tick the scenes they belong on (the `on_scenes` list in the show file).
4. Go live. Switch scenes with Option/Alt + 1..9 or a Stream Deck.

## Setup

1. Register an app at developers.restream.io (Applications, Create New), add the redirect URI, pick only read scopes.
2. Put the credentials in `~/.zao/private/restream.env`:

```bash
RESTREAM_CLIENT_ID=
RESTREAM_CLIENT_SECRET=
RESTREAM_REFRESH_TOKEN=
```

Never commit them.

3. Deploy `overlays/` only for pages that do not already have a host (ZABAL Games). WaveWarZ already deploys from `wavewarz-stream`. Add each overlay URL to Studio as a custom web-page widget by hand.

## The streaming agent

A person runs it in Claude or Cursor. It is not a separate bot. The full permission list, the failure rules, and the zao-media payload are section 7 of ZAOOS research doc 2748.

- **Before the show.** Draft a plan from `shows/<show>.yaml` and stop. Call Restream's `check_event_channels_activation` so the plan respects the 3-channel cap. More than 3 destinations is refused.
- **During the show.** Read-only. No scene changes, no destination toggles, no other Restream write. Webinar registrant tools stay off (they return email addresses).
- **After the show.** Read the recording, `get_event_transcript`, the chat export, and the viewer and message stats. File one zao-media pull request (`event_type` `add-media`, `publish` false). Do not call `list_event_transcriptions` (it starts a transcription job) and do not create clips.
- **Stream.io.** Direct RTMP for a Spaces room stays in ZAOOS and is operated by a person. This agent does not start it. The Spaces Relay mode calls the retired Livepeer API and is not a fallback.
- **Livepeer.** No calls. `livepeer/README.md` records why a post-show transcode is not built.

## Rules

- The Restream connector stays read-only. No agent switches scenes or destinations during a live show unless Zaal explicitly allows that, in a later ruling. This draft does not allow it.
- Pre-show writes (scenes, captions, widgets) also need Zaal's go each time, and only on an event that is not live.
- Show files hold no secrets and no stream keys. Tokens stay in `~/.zao/private/`.
- Research about Restream and Livepeer stays in ZAOOS `research/` (doc 2748 and the docs it links); this repo links to it.
