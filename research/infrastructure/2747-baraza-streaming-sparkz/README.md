---
topic: infrastructure
type: decision
status: research-complete
last-validated: 2026-12-13
related-docs: "2100, 2034, 2029, 2316, 2477, 2291"
original-query: "Zaal, 11:33 EST Sun Dec 13 2026: we also want to add baraza streaming into our sparkz application (ORD-2318)"
tier: QUICK
---

# 2747 - Baraza streaming inside Sparkz: what it is, where it fits, smallest first test

> **Goal:** Say what "Baraza streaming" is, where it fits in the Sparkz integrations idea (any open-source tool plugs into any Hearth by API or MCP), and give the smallest safe first test. Research and plan only. Nothing signed up for, paid for or posted. All sources read 2026-12-13.

## Short answer

"Baraza streaming" is Aziz's product: **Baraza TV** (Nairobi, Build Africa DAO, also written Build-A-Dao). It is a broadcast and streaming media kit: an OBS v5 setup, overlays, a rundown, a relay, a live bridge, and AI anchors rendered through HeyGen/Hedra + ElevenLabs. Sparkz already has the seam built, in stub mode: `docs/BARAZA-INTEGRATION.md` and `src/lib/adapters/media-kit/` in bettercallzaal/sparkz. So this is not a new integration. The real work is flipping the existing one on for one Hearth, and deciding what "streaming" means (see the Deep think question).

## 1. Which product is "Baraza"

| Candidate | What it is | Fit | Source |
|---|---|---|---|
| Baraza TV / Baraza Protocol (Build Africa DAO, Aziz) | Broadcaster + streaming media kit, AI anchors, OBS live bridge. Repos `Build-Africa-DAO/baraza-tv` (private, no license shown) and `Build-Africa-DAO/baraza-protocol` | **Best fit.** Named in the Zaal x Aziz call as "the streaming media kit for Sparkz" | ZAOOS `research/events/2100-aziz-baraza-sparkz-streaming-kit/`; Sparkz `docs/BARAZA-INTEGRATION.md`; GitHub code search, read 2026-12-13 |
| Baraza Media Lab (Kenya) | Media experimentation lab, not a streaming product | No | https://www.afrilabs.com/hub/baraza-media-lab/ (read via search 2026-12-13) |
| Radio Baraza (Nairobi) | Online radio station of Development Through Media | No | https://streema.com/radios/Radio_Baraza (read via search 2026-12-13) |
| "The Baraza" podcast | Podcast, 2021-2022 | No | https://podcasts.apple.com/podcast/id1570051688 |

No public listing for a hosted "Baraza streaming" product turned up on the open web. A search for Baraza TV / Build Africa DAO / baraza-protocol returned nothing direct. Treat the public web footprint as UNVERIFIED and rely on Aziz and the repos.

## 2. Did IMan or ZAO Africa mention it

IMan: not found. A search of `bettercallzaal` code and issues for "baraza" returned only ZAOOS docs and nothing in `iman-desk`. The vault read-only grep (`git -C ~/zao-vault grep -i baraza HEAD`) shows it comes from Aziz and Miss Lulu (Baraza partnership, Build Africa DAO), plus a "Baraza Live Bridge" login item and the `baraza-tv` repo on the Windows desktop (2026-10-12 file index). The partnership is Aziz-led, not IMan-led. Aziz is also the ZAOstock virtual-side lead (ZAOOS doc 2316).

## 3. Best fit: what it does, license, API, cost

- **Does:** turns a Hearth spark or recap into an AI-anchor video segment (anchors "amina" and "jabari", vertical or landscape), and has live-show tooling (OBS bridge, relay). Content plan and Baraza Games spec in the baraza-tv repo describe live polls, quizzes and Q&A for on-air shows.
- **Open source:** UNVERIFIED. `baraza-tv` is private and shows no license. The call said "everything open source so Aziz can PR against it", so intent is open, but no license file is confirmed. Sparkz's side is open source (Sparkz is public).
- **API / MCP:** a REST render job. `POST /api/render` returns a `jobId`; `GET /api/render/{jobId}` returns `status` and `videoUrl`; auth is `Authorization: Bearer`. This is a wire spec Sparkz wrote for Aziz to build against. Whether Aziz has shipped it is UNVERIFIED. Live-show (`startLiveShow`), `distribute` and `transcribe` are "not in v1". No MCP offered that we could confirm.
- **Cost:** no public pricing found. UNVERIFIED. Real costs sit under it: HeyGen/Hedra and ElevenLabs per render, plus Livepeer if used (doc 2034 recommends Livepeer Studio API first). Revenue is said to flow back to community on both sides.

## 4. Where it fits in the integrations idea

I could not find the ORD-2291 integrations plan. Doc 2291 in ZAOOS is the infra capability audit, which is unrelated. Searches of sparkz docs and ZAOOS for "2291" and "integrations" found no "any open-source tool plugs into any Hearth" plan, and no ORD-534 or "Watch Spark" text. Treat that plan as UNVERIFIED and use the existing adapter pattern instead: Sparkz uses ports and adapters (approval-channel, signal-source, backing-provider, media-kit), the media-kit seam is the Baraza socket, and `/mcp` exists in Sparkz for tool exposure.

| Placement | Fit | Why |
|---|---|---|
| A "Stream" or "Watch" live Spark type on a Hearth | **Best** | Matches Zaal's toggle set (void / agent / website / app / game / stream / ads) from the Aziz call. Media-kit already exists as the seam |
| Next to the JubJub Watch Spark (ORD-534) | Good, later | JubJub (doc 2477) is the watch-to-earn pay layer for video. Baraza makes the video, JubJub pays for watching. UNVERIFIED how ORD-534 is built |
| A player on music Hearths | Weak now | Baraza output is AI-anchor video and live shows, not a music player. DJ ZAO is the music surface |
| Next to DJ ZAO | Optional | Anchor segments could introduce a DJ ZAO set. Not a first test |

## 5. Plan: smallest first test

One Hearth (Zoostr, already live), behind an off switch.

1. Off switch: media-kit stays on the stub unless `BARAZA_API_URL` and `BARAZA_API_KEY` are set. Add one admin setting `baraza_stream_enabled` per Hearth, default off. With it off the Hearth shows nothing new.
2. Test: from the Zoostr Hearth, admin presses "make a segment". It sends one recap script (at most 1200 chars) to Baraza's render API, polls the job, and shows the returned `videoUrl` on the Hearth to the admin only. Nothing posts to Farcaster.
3. Pass: one segment renders, plays, and the Hearth page does not break with the switch off.
4. Not in the test: live OBS show, distribution, payments, JubJub.

Needs from Zaal: a go on the first test, Aziz's live API base URL and a key issued by Aziz (set by Zaal, never pasted in chat or the repo), confirmation Aziz's render API is shipped, and a yes that Zoostr is the test Hearth. Money: any per-render cost on Aziz's side is his to state; Zaal approves before anything paid.

## Deep think question for Zaal

What should "Baraza streaming" mean in Sparkz first?
- A. AI-anchor recap segments on a Hearth (the render API, already wired in stub mode). Smallest, can test this week once Aziz's API is up.
- B. Live shows: a Hearth can go live through Baraza's OBS bridge and Livepeer (doc 2034). Bigger, needs Aziz's live bridge and a hosting cost decision.
- C. Both, with A first and B after the first segment renders.
My pick: A, on the Zoostr Hearth, behind an off switch, admin-only, nothing posted.
One-line go: "Go A: ask Aziz for his render API URL and key, test one Zoostr segment, admin-only."

## Next Actions

| Action | Owner | Done when |
|---|---|---|
| Answer the Deep think question | Zaal | A, B or C chosen |
| Ask Aziz if the render API is live, its license, and its price | Zaal | Three answers in hand |
| Add `baraza_stream_enabled` per-Hearth switch and admin-only preview | Sparkz lane | PR open, switch default off |
| Find the ORD-2291 integrations plan and ORD-534 | Coordinator | Plan linked here or confirmed missing |

## Also See

- [Doc 2100](../../events/2100-aziz-baraza-sparkz-streaming-kit/) - the Aziz call
- [Doc 2034](../2034-livepeer-baraza-integration/) - Livepeer into Baraza
- [Doc 2477](../../business/2477-jubjub-sdk-integration-spec/) - JubJub SDK spec
- Sparkz `docs/BARAZA-INTEGRATION.md` - the wire spec
