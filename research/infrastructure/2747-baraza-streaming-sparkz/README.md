---
topic: infrastructure
type: decision
status: research-complete
last-validated: 2026-12-13
related-docs: "2100, 2034, 2029, 2316, 2477"
original-query: "Zaal, 11:33 EST Sun Dec 13 2026: we also want to add baraza streaming into our sparkz application (ORD-2318)"
tier: QUICK
---

# 2747 - Baraza streaming inside Sparkz: what it is, where it fits, smallest first test

> **Goal:** Say what "Baraza streaming" is, where it fits in the Sparkz integrations idea (any open-source tool plugs into any Hearth by API or MCP), and give the smallest safe first test. Research and plan only. Nothing signed up for, paid for or posted. Sources are listed in the Sources table at the end (read 2026-12-13 unless a row says otherwise). Every measured or external claim names a Sources row (S1-S9) or carries UNVERIFIED.

## Short answer

"Baraza streaming" is Aziz's product: **Baraza TV** (Nairobi, Build Africa DAO, also written Build-A-Dao). It is a broadcast and streaming media kit with AI anchors rendered asynchronously through HeyGen/Hedra + ElevenLabs and an OBS live bridge, which Sparkz v1 does not wire (S1). Sparkz already has the seam built, in stub mode (S1, S2). So this is not a new integration. The real work is flipping the existing one on for one Hearth, and deciding what "streaming" means (see the Deep think question).

## 1. Which product is "Baraza"

| Candidate | What it is | Fit | Source |
|---|---|---|---|
| Baraza TV (Build Africa DAO, Aziz) | Broadcaster + streaming media kit, AI anchors, OBS live bridge. No public repo found (UNVERIFIED), so its contents and license are UNVERIFIED | **Best fit.** Named in the Zaal x Aziz call as "the streaming media kit for Sparkz" | S1, S3 |
| Baraza Media Lab (Kenya) | Media experimentation lab, not a streaming product | No | https://www.afrilabs.com/hub/baraza-media-lab/ (read via search 2026-12-13) |
| Radio Baraza (Nairobi) | Online radio station of Development Through Media | No | https://streema.com/radios/Radio_Baraza (read via search 2026-12-13) |
| "The Baraza" podcast | Podcast, 2021-2022 | No | https://podcasts.apple.com/podcast/id1570051688 |

No public listing for a hosted "Baraza streaming" product turned up in our web searches (search results not reproduced here, so UNVERIFIED). Treat the public web footprint as UNVERIFIED and rely on Aziz and the public Sparkz spec (S1). The spelling "Build-A-Dao" and "Build Africa DAO" are as given in the call (S3); the DAO itself is UNVERIFIED on the open web.

## 2. Did IMan or ZAO Africa mention it

IMan: yes. ZAOOS docs 2316, 2029 and 2100 each name Iman in connection with Aziz and Baraza, and doc 2316 records a call with Iman present that set a Baraza test plan and confirmed Aziz as ZAOstock virtual-side lead (S9). ZAO Africa: UNVERIFIED (no source found).

## 3. Best fit: what it does, license, API, cost

- **Does:** turns a Hearth spark or recap into an AI-anchor video segment (anchors "amina" and "jabari", vertical or landscape) (S1, S2). A live OBS bridge (`startLiveShow`) is listed as not in Sparkz v1 (S1).
- **Open source:** UNVERIFIED. No public repo found (UNVERIFIED), and no license is confirmed. The call said everything open source so Aziz can PR against it (S3), so intent is open, but no license file is confirmed. Sparkz's side is public on GitHub (S1).
- **API / MCP:** a REST render job. `POST /api/render` returns a `jobId`; `GET /api/render/{jobId}` returns `status` and `videoUrl`; auth is `Authorization: Bearer`. This is a wire spec Sparkz wrote for Aziz to build against (S1, S2). Whether Aziz has shipped it is UNVERIFIED. Live-show (`startLiveShow`), `distribute` and `transcribe` are "not in v1" (S1). No Baraza-side MCP is documented; UNVERIFIED.
- **Cost:** no public pricing found. UNVERIFIED. Per-render costs from HeyGen/Hedra and ElevenLabs are UNVERIFIED (no price read; the providers are named in S1 only). Livepeer cost if used is UNVERIFIED (doc 2034 recommends Livepeer Studio API first, S4). Revenue flowing back to community is Aziz's statement on the call (S3), not a contract.

## 4. Where it fits in the integrations idea

I could not find the ORD-2291 integrations plan. Doc 2291 in ZAOOS is the infra capability audit, which is unrelated (UNVERIFIED: not re-read for this doc). The "any open-source tool plugs into any Hearth" plan, ORD-534 and "Watch Spark" are UNVERIFIED (no source found). Use the existing adapter pattern instead: Sparkz has adapter folders approval-channel, backing-provider, connector, media-kit and signal-source (S5); the media-kit seam is the Baraza socket (S2); and a `/mcp` route exists in the Sparkz repo (S6), though whether it is deployed and reachable is UNVERIFIED.

| Placement | Fit | Why |
|---|---|---|
| A "Stream" or "Watch" live Spark type on a Hearth | **Best** | Matches Zaal's toggle set (void / agent / website / app / game / stream / ads) from the Aziz call (S3). Media-kit already exists as the seam (S2) |
| Next to the JubJub Watch Spark (ORD-534) | Good, later | JubJub (doc 2477, S7) is described there as the watch-to-earn pay layer for video (not re-verified here, UNVERIFIED). Baraza makes the video, JubJub would pay for watching. UNVERIFIED how ORD-534 is built |
| A player on music Hearths | Weak now | Baraza output is AI-anchor video (live shows are not in Sparkz v1), not a music player (S1). DJ ZAO as the music surface is UNVERIFIED here |
| Next to DJ ZAO | Optional | Anchor segments could introduce a DJ ZAO set. Not a first test |

## 5. Plan: smallest first test

One Hearth (Zoostr), behind an off switch.

1. Off switch: media-kit stays on the stub only while `BARAZA_API_URL` is unset. Setting the URL alone switches Sparkz to the live Baraza client; `BARAZA_API_KEY` only adds the auth header (S2). The key is therefore not an off switch. The per-Hearth `baraza_stream_enabled` setting below is a proposal, not existing code. Add one admin setting `baraza_stream_enabled` per Hearth, default off. With it off the Hearth shows nothing new.
2. Test: from the Zoostr Hearth, admin presses "make a segment". It sends one recap script to Baraza's render API (the 1,200-character cap is the Sparkz code's own `MAX_SCRIPT_CHARS = 1200` in `types.ts` and the wire spec, S1, S2; it is Sparkz's own limit, not a confirmed Baraza API limit, so UNVERIFIED on Aziz's side), polls the job, and shows the returned `videoUrl` on the Hearth to the admin only. Nothing posts to Farcaster.
3. Pass: one segment renders, plays, and the Hearth page does not break with the switch off.
4. Not in the test: live OBS show, distribution, payments, JubJub.

Needs from Zaal: a go on the first test, Aziz's live API base URL and a key issued by Aziz (set by Zaal, never pasted in chat or the repo), confirmation Aziz's render API is shipped, and a yes that Zoostr is the test Hearth. Money: any per-render cost on Aziz's side is his to state (UNVERIFIED until he does); Zaal approves before anything paid. Whether Zoostr is running today is UNVERIFIED here.

## Deep think question for Zaal

What should "Baraza streaming" mean in Sparkz first? The choice is A now, or A then B (C).
- A. AI-anchor recap segments on a Hearth (the render API, already wired in stub mode). Smallest, can test once Aziz's API is up. This is the first step: the one-segment render test, a recorded segment with no live OBS.
- B. Live shows: a Hearth can go live through Baraza's OBS bridge (S1) and Livepeer (doc 2034, S4). Bigger, future work, comes only after the render test in A passes; needs Aziz's live bridge (UNVERIFIED if built) and a hosting cost decision.
- C. A then B: A first (one-segment render test), then B (live shows) after the render test passes.
My pick: A now, then B later (C); on the Zoostr Hearth, behind an off switch, admin-only, nothing posted.
One-line go: "Go A: ask Aziz for his render API URL and key, test one Zoostr segment, admin-only."

## Next Actions

| Action | Owner | Done when |
|---|---|---|
| Answer the Deep think question | Zaal | A now, or A then B (C), chosen; A (render test) first, B (live shows) only after it passes |
| Ask Aziz if the render API is live (spec in S1, S2), its license, and its price | Zaal | Three answers in hand |
| Get the API URL and key from Aziz via Zaal (Zaal sets the key; never in chat or the repo) | Zaal | URL and key set in Sparkz env by Zaal, and any paid cost approved by Zaal |
| Confirm Zoostr is the test Hearth | Zaal | Yes or a different Hearth named |
| Add `baraza_stream_enabled` per-Hearth switch and admin-only preview | Sparkz lane | PR open, switch default off |
| Run the one-segment admin-only render test (first step; live shows come after it passes) | Sparkz lane + Zaal | One segment renders and plays for admin only, nothing posted, switch-off page unbroken, and any paid cost approved by Zaal |
| Find the ORD-2291 integrations plan and ORD-534 | Coordinator | Plan and ORD-534 each linked here or confirmed missing |

## Also See

- [Doc 2100](../../events/2100-aziz-baraza-sparkz-streaming-kit/) - the Aziz call
- [Doc 2034](../2034-livepeer-baraza-integration/) - Livepeer into Baraza
- [Doc 2477](../../business/2477-jubjub-sdk-integration-spec/) - JubJub SDK spec
- Sparkz `docs/BARAZA-INTEGRATION.md` - the wire spec

## Sources

| ID | Source | Read |
|---|---|---|
| S1 | https://github.com/bettercallzaal/sparkz/blob/main/docs/BARAZA-INTEGRATION.md (public) | 2026-12-13 |
| S2 | Sparkz repo files `src/lib/adapters/media-kit/` (`types.ts` has `MAX_SCRIPT_CHARS = 1200`, `baraza.ts` calls `/api/render`, `index.ts` picks the live client on `BARAZA_API_URL` alone; `index.ts` read 2026-12-23), via `gh api repos/bettercallzaal/sparkz/contents/src/lib/adapters/media-kit` | 2026-12-13 |
| S3 | ZAOOS `research/events/2100-aziz-baraza-sparkz-streaming-kit/README.md` (call summary) | 2026-12-13 |
| S4 | ZAOOS `research/infrastructure/2034-livepeer-baraza-integration/README.md` | 2026-12-13 |
| S5 | `gh api repos/bettercallzaal/sparkz/contents/src/lib/adapters -q '.[].name'` | 2026-12-13 |
| S6 | `gh api 'repos/bettercallzaal/sparkz/git/trees/HEAD?recursive=1'` lists `src/app/mcp/route.ts` | 2026-12-13 |
| S7 | ZAOOS `research/business/2477-jubjub-sdk-integration-spec/README.md` | 2026-12-13 (listed, not re-read in full) |
| S8 | https://www.afrilabs.com/hub/baraza-media-lab/ ; https://streema.com/radios/Radio_Baraza ; https://podcasts.apple.com/podcast/id1570051688 (section 1 rows 2-4) | 2026-12-13 via search; page text UNVERIFIED |
| S9 | ZAOOS `research/events/2316-motomoto-zaostock-virtual-catchup-aug18/README.md`, `research/events/2029-aziz-baraza-call/README.md`, `research/events/2100-aziz-baraza-sparkz-streaming-kit/README.md` | 2026-12-23 |
