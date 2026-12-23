# zao-stream scope (draft)

Copy this in when `bettercallzaal/zao-stream` exists. This file does not create that repo. It holds no keys and it does not turn on live-show controls.

Verified on ZAOOS branch `ws/restream-review-1215` at `bed2af322` (wording fix after `723629451`), research doc 2748, sections 6 through 8. 15 December 2026.

## What this repo owns

- One YAML file per show: at most 3 destinations (YouTube, X, Twitch), 720p Studio layouts, placeholders, captions, ticker, QR code, widgets, and host notes. WaveWarZ is already on Studio.
- The ZABAL Games browser-source overlay, once it moves. Today it lives only at ZAOOS `src/app/overlay/zabal-games/` (`https://zaoos.com/overlay/zabal-games`). It has no other repo.
- Read-only prompts and a thin post-show step that files one zao-media pull request.
- Runbooks for the person in Studio.
- A `livepeer/` note that the hosted Studio API is retired. No Livepeer code.

## What this repo does not own

- **WaveWarZ overlay.** `github.com/bettercallzaal/wavewarz-overlay` redirects to `bettercallzaal/wavewarz-stream`. Do not fork it.
  - The Restream/OBS widget is `index.html` at `/?left=&right=` (optional `&sub=`). It also polls `/ww-activity.json`, which that repo rewrites to `wwtracker.vercel.app`.
  - `stream/index.html` is the public watch page for `stream.wavewarz.info` (player, vote, chat). It is not the widget.
  - The page names `wavewarz-overlay.vercel.app` as a parent host. Which host is pasted into Studio is UNCHECKED.
- **Post-show transcription and clips.** `bettercallzaal/ZAOVideoEditor` already does both from the YouTube VOD. Restream's own README line there calls those VODs the canonical source. Do not build a second clipper here. ZAOOS `src/lib/autocliper` is a third clip path and is not extended by this repo.
- **Spaces multistream.** Stream.io direct RTMP stays in ZAOOS. A person runs it on Direct. Relay calls the retired Livepeer API and is not a fallback. That code is frozen under doc 2691.
- **A new bot, and any live scene or destination write.** The Restream connector stays read-only. Pre-show writes need a separate go from Zaal, one event at a time, and only while that event is not live. This draft does not grant that go.

## Handoff

The post-show step uses `handoff/packet.template.md`. zao-media's dispatch (`bettercallzaal/zao-media` `.github/workflows/media-api.yml`, read 2026-12-15) requires `title` and `date`. It writes `hasTranscript: false` on every item. `content/*.json` is what the build turns into `media-log.md`. It force-pushes `media/<slug>`, and unless the payload sets `slug`, the slug is the date followed by the title. A retry updates the same branch. Two shows overwrite each other only if they have the same date and the same title.

## UNCHECKED

- Inspection of `bettercallzaal/zao-streamer-kit`. Doc 2691 read it on 2026-10-20 as private OBS tools. The token used for doc 2748 cannot open it now.
- The exact widget host pasted into Restream Studio.
- `bettercallzaal/zaalclip`. `gh repo view` could not resolve it.
- `ZAODEVZ/ZAOresearch`. `gh repo view` could not resolve it.
- The contents of `ZAODEVZ/zabalgames`, `ZAODEVZ/ZAOstock`, and `ZAODEVZ/ZAOcowork`. Those three names resolve and the repos are public. Their files were not read.

`wavewarz-overlay` is not on this list. The redirect to `wavewarz-stream` was checked.
