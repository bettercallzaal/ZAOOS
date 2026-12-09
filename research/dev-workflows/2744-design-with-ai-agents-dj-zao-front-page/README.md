---
topic: dev-workflows
type: guide
status: research-complete
last-validated: 2026-12-08
superseded-by:
related-docs: "2639, 2728, 2111, 2564"
original-query: "[screenshot of the DJ ZAO front page] this cannot be the start to dj zao help me find how to design with ai agents best /zao-research (Zaal, DJ ZAO lane pane, 8 Dec 2026)"
tier: STANDARD
---

# 2744 - Designing with AI agents: the workflow that works, and a redesign path for the DJ ZAO front page

> **Goal:** Say why the DJ ZAO front page reads as empty, name the workflow that gets strong visual design out of AI agents as of December 2026, and turn it into steps a lane can run on that page, inside Zaal's standing ruling that a person sets a public look.

## Key Decisions

| # | Decision | Why |
|---|---|---|
| 1 | **The front page is empty because its one job was removed, not because of the tool that built it.** `PLAY THE MIX` was hidden on 2026-12-06 (DJ-ZAO #111, ORD-1764) two days after the page shipped (#104), and nothing took its place. What is left is a wordmark, a sentence about something not open yet, and three outline links. | `web/index.html` line 67: `<a class="lh-play" href="/launch" hidden>`. No restyle fixes a page with nothing to do on it. Content comes first (Findings 1). |
| 2 | **"Design with AI agents" means the agent makes options and a person picks. Every source read agrees, and so does Zaal's own ruling.** USE this shape: brief, real content, tokens, three to six sketches on a canvas, Zaal picks one, the agent builds it in small rounds with screenshots, a different agent grades it. | Ruling 53 (8 Oct 2026) and the 28 Oct 2026 homepage ruling: AI concepts "are sketches only, and you or a human designer set the look". Bakaus: "It's never going to be a tool for one-shot design." El Mghari: publishing the first generation unchanged "leaves the agent's defaults in charge of the product" (Findings 2). |
| 3 | **USE Claude Design for the sketches.** It is already in Zaal's plan, it is HTML underneath so a picked sketch hands off to Claude Code without redrawing, and the Sparkz lane has already used it (an 8-screen redesign canvas, 19 Nov 2026). | Findings 3. Cost: it draws on the same usage limits as Claude Code. |
| 4 | **KEEP Penpot for the case it was ruled in for: a human designer who needs to move things by hand.** SKIP it as the place agents sketch. Its agent connection only works while the file is open in a browser tab with the plugin connected, and it was not connected when this doc was written. | Zaal, 25 Nov 2026, ORD-648. Penpot help: if the tab is unloaded "its plugin disconnects and that session is no longer available" (Findings 3). |
| 5 | **Write one `DESIGN.md` for DJ ZAO before any sketch.** Five DJ ZAO pages use four font stacks and three accent colours today, and the front page's gold appears nowhere else in the app. | Findings 4. Which gold and which typeface are Zaal's picks; the file records them so every later page starts from the same place. |
| 6 | **Do NOT install another design skill yet.** `pbakaus/impeccable` (Apache-2.0, 123,839 stars) is the strongest candidate found and its code was not read for this doc. An install is a settings change, so it is Zaal's call; the default is no until one DJ ZAO round has run on what is already here. | Docs 2639 and 2728 found the problem is not a missing skill: the installed skills tell an agent to choose a look, which ruling 53 gives to a person. |

## Findings

### 1. What is on the DJ ZAO front page today

Read from `web/index.html` on branch `bettercallzaal/djzao` at `5ad0feb`, and from the screenshot Zaal sent on 8 Dec 2026.

History of the page, from `git log -- web/index.html`:

| Date | Commit | What happened |
|---|---|---|
| 2026-12-04 | `54281ad` (#104) | Listener front page added. Zaal's order is quoted in the file: "upgrade the ui to have way less ... super simple UI, ZAO branded, for sharing music in ZAO, start of ZAO Music in corner" |
| 2026-12-06 | `ea98641` (#111) | `PLAY THE MIX` and the song count hidden until artists give their OK (ORD-1764) |

The page was built around one gold button. With it hidden, the page keeps its frame and loses its subject. Anthropic's design skill says a hero should "open with the most characteristic thing in the subject's world". For DJ ZAO that is music playing, two decks, or a person on the decks right now. None of the three is on the page.

Against the tell list in Anthropic's `frontend-design` skill (71 lines, read in full from disk; upstream unchanged since `41bbe19`, 2026-09-03):

| Tell the skill names | On this page | Where |
|---|---|---|
| "Accenting just a single word or phrase in a headline" | yes: `DJ <span>ZAO</span>` with ZAO in gold | line 65, style line 50 |
| "Using all caps for labels" | yes: the `ZAO Music` corner label, uppercase with 2px tracking | lines 46-47 |
| Near-black ground with one bright accent (cluster 2), tinted near-black standing in for black (cluster 5) | yes: `#0a0a0a` with `#f5c542` | line 44 |
| Gradient wash as decoration (cluster 4) | yes: radial gradient behind the card | line 44 |
| One border radius and identical boxes | partly: three outline boxes, same border, 12px radius | lines 58-60 |

A single tell proves nothing (doc `dev-workflows/2728-ai-slop-claude-sites-ui-skills`, Findings 1). Four on a page with five elements is the page.

Other measured problems, none of them taste:

- The card is capped at 420px wide (line 48). On a phone that fills the screen. On Zaal's desktop it is a phone column in the middle of an empty window.
- The first link sends the visitor off the site to Sparkz before they have heard anything (line 70).
- `<meta name="description">` still reads "Professional two-deck DJ platform with mixing, effects, streaming, and full offline travel mode" (line 10). That describes the DJ tool, not the listener page a shared link now opens.
- `theme-color` is cyan `#00d4ff` (line 15) on a gold page.

### 2. The workflow, from eight sources read this week

No source recommends a one-shot prompt. The steps below appear in at least two sources each.

| Step | What | Source |
|---|---|---|
| 1. Brief | One sentence each for subject, audience and the page's one job, confirmed by the owner before any design | Anthropic skill: "identify it yourself before designing, and confirm with the client" |
| 2. Real content first | A screen inventory in plain text, "No code yet"; real copy and live data, not placeholders | kent-tokyo; doc `dev-workflows/2639-agent-built-sites-authentic` step 2 |
| 3. Tokens in a file | Colours, type roles and spacing in a `DESIGN.md` that `CLAUDE.md` points at, so every session starts from the same choices | kent-tokyo (Google Stitch `DESIGN.md` format); El Mghari: save recurring corrections in `AGENTS.md`, a skill or a Markdown file |
| 4. References | Screenshots of real things the owner likes. El Mghari's page calls "Give agents references and screenshots" his highest-priority recommendation | AI Engineer World's Fair 2026 talk |
| 5. Options, a person picks | "Generate five or six alternatives, then let the user choose a direction" | El Mghari; ruling 53; doc 2728 decision 4 |
| 6. Build in small rounds with screenshots | One component at a time, "two or three visually verifiable changes per round", checked at 375px. "LLMs work well when they can verify their own output. For most code, that means tests. For UI, that means screenshots." | kent-tokyo; Aaron Ross |
| 7. A separate grader | The builder never grades its own design; Anthropic measured builders praising mediocre work | doc 2639 decision 4 (Anthropic harness article, read there) |
| 8. The person finishes | AI does "the first 80% quickly"; the person owns "the final 20%". "There is no auto." | Paul Bakaus, Latent Space interview |

Where sources disagree:

- **Canvas or code.** Sam Henri Gold (18 Apr 2026) argues design tools' shapes are "a lossy approximation of the thing", that models "were trained on code, not Figma primitives", and that the source of truth moves back to code. Edwin Morris (Jane Street, 5 Feb 2026) skips Figma for some new apps and still uses it for others. A designer on the Hacker News thread about Morris's post replies that designing in code is "technology-first" and pen and paper "is still hard to beat". Unresolved; this doc takes the code side for agents and keeps Penpot for a human designer.
- **Does it converge on the same look?** Yes, by users' own reports. On the Claude Design launch thread (1,235 points) the most-replied comment says "You'll get a competent UI with little effort but nothing truly unique". On the Jane Street thread a Claude Design user writes "the designs often look very similar and generally adhere to contemporary web tropes". This is the reason step 5 ends with a person choosing, and the reason references (step 4) matter more than any prompt wording.
- **The cost falls on review.** A frontend engineer on the same thread: with working prototypes replacing written specs there is "extra cognitive burden of reading the code and trying to determine what were the intended changes, and what's the slop". Morris's own fix is a note on the pull request that "the code is disposable". For ZAO: a sketch is thrown away after the pick, and the build is a fresh small PR.

### 3. Tools, as of 8 Dec 2026

| Tool | What it is | State here | Verdict |
|---|---|---|---|
| **Claude Design** (Anthropic Labs) | Canvas for designs and prototypes; HTML underneath. Launched 17 Apr 2026. Since 17 Jun 2026: import a design system "from a GitHub repo, design files, or raw uploads"; `/design-sync` pulls the local codebase's design system in; `/design` creates and edits projects from Claude Code; handoff "continues from your existing work instead of starting over from a screenshot" | On by default on Pro, Max, Ultra and Team. Used by the Sparkz lane on 19 Nov 2026 (8-screen redesign canvas, vault `handoffs/status/sparkz.md` line 198) | USE for step 5. Shares usage limits with Claude Code; one reviewer cited by VentureBeat used 80 percent of a weekly Pro allowance in about 25 minutes (secondhand, before the June changes) |
| **Penpot** + its MCP server | Open-source design tool (63,283 stars). The MCP server is "free and open"; tools are `execute_code`, `export_shape`, `import_image`, `high_level_overview`, `penpot_api_info` | Ruled in by Zaal on 25 Nov 2026 (ORD-648). A call from this session returned "No Penpot sessions are connected". The old `penpot/penpot-mcp` repo is archived (last push 2026-03-19); the help page now installs `@penpot/mcp@stable` | KEEP for a human designer's edits and for vector assets. SKIP as the agents' sketch surface: the file must be open in a tab the whole time |
| **Anthropic `frontend-design` skill** | Plan in two passes, a list of generated-design tells, a writing section. Apache-2.0 | On disk, not enabled (doc 2639). The ECC plugin that doc flagged as always-on now reads `false` in `enabledPlugins` | USE its tell list and its plan format (4-6 named colours, type roles, ASCII wireframes) inside the sketch step. Its "make opinionated choices" stance still stops at Zaal's pick |
| **Impeccable** (`pbakaus/impeccable`) | "An open-source design skills system that gives coding agents a vocabulary for improving interfaces": words such as bolder, quieter, denser mapped to changes. Apache-2.0 (LICENSE file read), 123,839 stars, pushed 8 Dec 2026, 105 open issues | Not installed. Code not read | Zaal's call, default no for now (decision 6). Third-party pages give command counts of 23 and 24; neither is verified |
| **design-slop-cop** | Deterministic DOM check for 18 generated-design patterns. MIT, 21 stars, last push 2026-07-07 | Adopted on paper in doc 2728 decision 6; no recorded run found in that doc's actions | USE as the before and after score in step 7 |
| **Screenshot loop** | `claude --chrome`, the `browse` skill, or Playwright | All present on this Mac (doc 2639 Findings 4) | USE at 390px and 1280px every round |

### 4. DJ ZAO has no design system yet

Counted with `/usr/bin/grep -c` in `web/` at `5ad0feb`:

| Accent colour | `index.html` | `styles.css` | `mixz.css` | `listen.html` |
|---|---|---|---|---|
| `#f5c542` (front page gold) | 3 | 0 | 0 | 0 |
| `#00d4ff` (cyan) | 2 | 3 | 7 | 1 |
| `#f5a623` (ZAOOS and ZAO101 gold) | 0 | 0 | 4 | 0 |
| `#f5c518` (thezao.com gold) | 0 | 0 | 0 | 0 |

Fonts declared per page: `index.html` Bricolage Grotesque, `listen.html` Inter, `mix.html` and `go.html` system UI. The front page's gold is a third gold that matches neither ZAO site. Doc 2728 asked Zaal on 1 Nov 2026 to pick between `#f5c518` and `#f5a623`; no answer was found in vault `decisions/` on origin/main (searched for "f5c518", "f5a623", "which gold" and "pick the gold": no hits, with a control phrase from ruling 53 found by the same command). Vault `notes/` and `handoffs/` were not searched for it.

A sketch made before these are settled bakes in a fourth set of choices.

### 5. The redesign path for the front page

Owner of the look: Zaal, as the default. No ruling names a designer for DJ ZAO (vault `decisions/`, `notes/` and `handoffs/` searched on origin/main for "dj zao" near "design", "ui", "look" or "brand": no hits; the DJ ZAO lane has no handoff file, so that surface was not searched).

| Step | Who | What, and when it is done |
|---|---|---|
| 1 | lane drafts, Zaal confirms | Brief, three sentences. Draft: subject "a DJ booth that only plays ZAO artists"; audience "someone a ZAO member just sent a link to, on a phone"; one job "music in their ears in one tap" |
| 2 | lane | Content inventory: what can truthfully be on the page today. Already in the repo: four lobbies (`web/dj/Lobbies.js`: zaal, guest, pkmn, r3plicant), Steve Strange's artist page from his Audius songs (#107), the decks themselves. Not available until artists say yes: the launch mix and its song count (ORD-1764) |
| 3 | lane drafts, Zaal picks the gold and the typeface | `DESIGN.md` at the repo root: one gold, one ground, type roles, spacing, and the brief from step 1 |
| 4 | Zaal | Three to five screenshots of music pages or apps he likes the feel of. Anything: a radio site, a club flyer, a hardware mixer |
| 5 | lane | Three sketches on one Claude Design canvas, each at 390px and 1280px, using only real content from step 2. Starting ideas below |
| 6 | Zaal | Picks one, or parts of several. Recorded as a ruling |
| 7 | lane | Build in rounds of two or three visible changes, screenshot each round, keep every round. Fresh-agent grade, `design-slop-cop` score before and after, axe and Lighthouse (doc `dev-workflows/2564-ui-improvement-audit-tools`) |
| 8 | Zaal | Looks once on his phone before merge |

Three starting ideas for step 5. These are content structures for sketches, not looks:

| Idea | The first screen is | Needs |
|---|---|---|
| **A (default) - Who is on the decks** | The lobbies as the page: which one is live right now, one tap to listen, and when nobody is live, when the last set was | A live or not-live signal per lobby; `web/dj/Lobbies.js` has the list, the signal is to be checked in `LiveStream.js` |
| B - The decks themselves | The real two-deck view, playing, with the listener able to do one thing: press play. DJ mode is the same screen unlocked | Something DJ ZAO is cleared to play today. Steve Strange's Audius songs are the one candidate found; his OK for front-page use is Zaal's fact |
| C - The artists | The ZAO artists as the page, each opening as they give their OK, so the wait becomes the content | Names and photos with each artist's OK; blocked on the same OKs as the launch mix |

Fixes that need no design decision and can ship now as one small PR: the meta description, the `theme-color`, and the card's desktop width behaviour.

## Also See

- [Doc 2639](../2639-agent-built-sites-authentic/) - the human-designer split under ruling 53 and `site-pass.md`
- [Doc 2728](../2728-ai-slop-claude-sites-ui-skills/) - the measured tell lists, the open gold question, the skill changes
- [Doc 2111](../2111-anti-ai-slop-web-design/) - five fixes for AI-built surfaces
- [Doc 2564](../2564-ui-improvement-audit-tools/) - axe-core and Lighthouse CI as the deterministic gate
- Vault `decisions/grill-2026-10-07-seat-morning.md` items 53 and 54; `decisions/grill-2026-10-28-misc.md` lines 32-41; `decisions/ruling-2026-11-25-max-chat-1856.md` (ORD-648, Penpot)

## Next Actions

| Action | Owner | Type | By When |
|---|---|---|---|
| Confirm or correct the three-sentence brief in Findings 5 step 1; done when his answer is recorded as a ruling | @Zaal | Decision | 2026-12-10 |
| Send three to five reference screenshots for DJ ZAO; done when they are in the DJ-ZAO repo or the vault | @Zaal | Input | 2026-12-10 |
| Pick the DJ ZAO gold and typeface from the `DESIGN.md` draft; done when recorded | @Zaal | Decision | 2026-12-12 |
| Open a DJ-ZAO PR fixing the meta description, `theme-color` and desktop card width; done when the PR is open with 390px and 1280px screenshots | DJ ZAO lane | PR | 2026-12-09 |
| Draft `DESIGN.md` for DJ ZAO from the measured tokens in Findings 4; done when the PR is open | DJ ZAO lane | PR | 2026-12-10 |
| Build three sketches (ideas A, B, C) on one Claude Design canvas at 390px and 1280px; done when Zaal has the canvas link | DJ ZAO lane | Sketch | 2026-12-11, after the brief is confirmed |
| Pick a sketch; done when recorded as a ruling | @Zaal | Decision | 2026-12-13 |
| Say yes or no to trying Impeccable on DJ ZAO after the first round; default no; done when recorded | @Zaal | Decision | 2026-12-15 |
| Read the `design-slop-cop` and Impeccable code and report whether each is safe to run here; done when a note is added to this doc | DJ ZAO lane | Check | 2026-12-12 |

## Sources

All fetched 8 Dec 2026. Quotes are from the fetched text.

1. Anthropic, `frontend-design` SKILL.md - https://github.com/anthropics/skills/tree/main/skills/frontend-design - [FULL, 71 lines on disk; upstream last commit `41bbe19`, 2026-09-03, via `gh api`]
2. Anthropic, "Introducing Claude Design by Anthropic Labs", 17 Apr 2026 - https://www.anthropic.com/news/claude-design-anthropic-labs - [FULL, HTTP 200]
3. Anthropic, "Claude Design now stays on brand for daily work", 17 Jun 2026, with a September 2026 update note - https://claude.com/blog/claude-design-stays-on-brand-for-daily-work - [FULL, HTTP 200]
4. Michael Nunez, VentureBeat, 17 Jun 2026 - https://venturebeat.com/technology/anthropic-ships-major-claude-design-overhaul-with-design-system-imports-code-round-trips-and-a-fix-for-its-token-burning-problem - [FULL, HTTP 200; the 80 percent figure is a reviewer it cites, not checked]
5. Penpot help, "Penpot MCP server" - https://help.penpot.app/mcp/ - [FULL, HTTP 200; the page states no plan and no release status]
6. Penpot, MCP server product page - https://penpot.app/ai/mcp-server - [PARTIAL - marketing page read; FAQ answers were not in the extract; used only for "free and open"]
7. Smashing Magazine, "Penpot Is Experimenting With MCP Servers", 8 Jan 2026, sponsored by Penpot - https://smashingmagazine.com/2026/01/penpot-experimenting-mcp-servers-ai-powered-design-workflows/ - [FULL; out of date on status, not cited for any claim]
8. Richard MacManus, Latent Space, "Skill engineering and the case against one-shot AI design" (interview with Paul Bakaus), dated Jul 2, year not shown on the page - https://www.latent.space/p/skill-engineering-design - [FULL, HTTP 200]
9. `pbakaus/impeccable` - https://github.com/pbakaus/impeccable - [PARTIAL - repo metadata and LICENSE file read (Apache-2.0); code and README not read; no claim about its commands rests on it]
10. Aaron Ross, DEV, "The eyes have it: closing the agentic design loop", posted Feb 3, year not shown - https://dev.to/ashmortar/the-eyes-have-it-closing-the-agentic-design-loop-3819 - [FULL]
11. kent-tokyo, DEV, "What I do before letting Claude Code touch web app design", posted Jun 3, year not shown - https://dev.to/kent-tokyo/what-i-do-before-letting-claude-code-touch-web-app-design-53n0 - [FULL]
12. Hassan El Mghari, AI Engineer World's Fair 2026, "The missing layer: design taste in AI agents" - https://www.ai.engineer/talks/7GMKdpLsxwU-missing-layer-design-taste-in-ai-agents - [PARTIAL - the page's written summary read and the two quotes confirmed in the page HTML by curl; the transcript loads in the browser only and was not read after a web fetch and a curl with redirects. Quotes are the page's wording, not checked against his speech]
13. Edwin Morris, Jane Street blog, "I design with Claude more than Figma now", 5 Feb 2026 - https://blog.janestreet.com/i-design-with-claude-code-more-than-figma-now-index/ - [FULL]
14. Sam Henri Gold, "Thoughts and feelings around Claude Design", 18 Apr 2026 - https://samhenri.gold/blog/20260418-claude-design/ - [FULL]
15. Hacker News, "I design with Claude more than Figma now", 324 points - https://news.ycombinator.com/item?id=48431981 - [PARTIAL - the six most-replied of 47 top-level comments read through the Algolia API; replies not read]. Community source.
16. Hacker News, "Claude Design", 1,235 points - https://news.ycombinator.com/item?id=47806725 - [PARTIAL - the six most-replied of 123 top-level comments read; replies not read]. Community source.
17. `AdrianKrebs/design-slop-cop` - https://github.com/AdrianKrebs/design-slop-cop - [PARTIAL - metadata only (21 stars, pushed 2026-07-07); licence as read in doc 2728]
18. DJ-ZAO `web/index.html`, `web/dj/Lobbies.js`, `web/*.css` at `5ad0feb`, and Zaal's screenshot of 8 Dec 2026 - [FULL for the lines cited]
19. zao-vault on origin/main: `decisions/grill-2026-10-07-seat-morning.md` items 53-54, `decisions/grill-2026-10-28-misc.md`, `decisions/ruling-2026-11-25-max-chat-1856.md`, `handoffs/status/sparkz.md` line 198 - [FULL for the lines cited]

Not escalated further: 15 and 16 are partial by choice, and each quote stands as one person's comment, not a consensus. 9 and 17 carry no claim beyond licence, stars and dates. No Reddit thread was read; the community requirement is met by 15 and 16.
