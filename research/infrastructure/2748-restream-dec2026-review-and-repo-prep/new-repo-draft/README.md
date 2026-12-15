# zao-restream (draft)

> Draft README for the proposed repo in ZAOOS research doc 2748. Copy it in when the repo exists; nothing here is built yet.

How The ZAO goes live on Restream: every show as a file, every overlay in one place, and the steps before and after each stream.

Restream is the system of record (channels, events, recordings, clips, chat, analytics). This repo holds what ZAO adds on top.

## What is here

| Path | What |
|---|---|
| `shows/` | One YAML file per show: destinations, Studio scenes (layout, placeholders, captions, ticker, QR code, widgets, host notes) and who appears on which scene |
| `overlays/` | Browser-source pages for Restream Studio widgets and OBS: ZABAL Games, WaveWarZ "Now battling", ZM |
| `prompts/` | Prompts for an AI assistant connected to the Restream MCP server, such as "set up today's ZM" or "post-show wrap" |
| `src/restream/` | Small typed client for the Restream REST API (OAuth refresh, events, recordings, transcripts, analytics, captions, tickers, QR codes) |
| `src/postshow/` | After a stream ends: recording link, transcript, chat export and analytics, then a new entry in `bettercallzaal/zao-media` |
| `runbooks/` | Operator pages: ZM daily, WaveWarZ Studio, ZABAL Games Studio, IRL festival (ATEM), failover |

## Two ways to drive Restream

- **Restream MCP server** (`https://mcp.restream.io/mcp`, OAuth): for setting up Studio scenes, graphics and widgets, scheduling events and switching destinations. It is the only programmatic way to build Studio scenes today. Connect it in Claude, Cursor or ChatGPT from their connector directories.
- **Restream REST API** (developers.restream.io): for code that runs without a person, mainly the post-show pipeline.

Neither can invite guests, put a guest on a scene, or start the stream. Those stay in Restream Studio:

1. Open the event in Studio. Scenes and placeholders are already built from `shows/<show>.yaml`.
2. Guests wait in the green room for a mic and camera check.
3. In Sources, open "All scenes" next to each participant and tick the scenes they belong on (the `on_scenes` list in the show file).
4. Go live. Switch scenes with Option/Alt + 1..9 or a Stream Deck.

## Setup

1. Register an app at developers.restream.io (Applications, Create New), add the redirect URI, pick only the scopes needed.
2. Put the credentials in `~/.zao/private/restream.env`:

```bash
RESTREAM_CLIENT_ID=
RESTREAM_CLIENT_SECRET=
RESTREAM_REFRESH_TOKEN=
```

Never commit them.

3. Deploy `overlays/` (Vercel or GitHub Pages). Add each overlay URL to Studio as a custom web-page widget, by hand or through the MCP `create_studio_widget` tool.

## Rules

- A person approves any MCP write during a live show.
- Show files hold no secrets and no stream keys.
- Research about Restream stays in ZAOOS `research/`; this repo links to it.
