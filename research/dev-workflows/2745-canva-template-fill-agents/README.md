---
topic: dev-workflows
type: guide
status: research-complete
last-validated: 2026-12-13
superseded-by:
related-docs: "dev-workflows/2516-canva-agent-permissions, dev-workflows/2517-canva-mcp-agent-reports, security/2515-canva-connect-api-authz"
original-query: "QUICK research: the Canva connector for agents, filling human-made templates (thumbnails, flyers). Rule: no AI-made art. Scope is agents filling templates a human made (BCZ YapZ thumbnails, flyers). Cover the Canva Connect API (autofill/brand templates, designs, exports) and the Canva MCP connector: what an agent can do, the auth Zaal would need (his account; never ask for or store keys), plan limits (which features need Canva Enterprise or Teams), and rate limits. Fetched and verified sources only, with links. End with a Next Actions table. (ORD-2256, Agent orders)"
tier: QUICK
---

# 2745 - Agents filling human-made Canva templates (thumbnails, flyers): what the connector can do in December 2026

> **Goal:** Say what an agent can do today to fill a Canva template a person designed (BCZ YapZ thumbnails, event flyers), what auth Zaal needs, which plan each step needs, and the rate limits. Rule for this whole doc: no AI-made art. The agent fills text and swaps in images a human supplied; it never generates imagery.

This is a QUICK re-check of three earlier docs against Canva's docs as fetched on 2026-12-13. One fact in those docs has changed (Key Decision 2), and one capability is not mentioned in any of them (Key Decision 3: a grep of docs 2515, 2516 and 2517 for `create_from_design` and `update_design` on 2026-12-13 found 0 hits).

## Key Decisions

| # | Decision | Why (source) |
|---|---|---|
| 1 | **USE the Canva MCP connector in Claude as the first route, once Zaal confirms the connector is signed in as his own Canva account (the one that owns or can edit the YapZ and flyer designs); skip building a REST integration for now.** The connected identity was NOT checked in this run (Finding 1), so this recommendation is conditional on that confirmation. | The MCP server is an OAuth-per-user surface signed into from Claude; it exposes `get-design-dataset`, `autofill-design`, `create-design-from-brand-template` and `export-design`. No developer app, no client secret, nothing for an agent to hold. ([MCP access page](https://www.canva.dev/docs/apps/mcp/access/), [MCP tools page](https://www.canva.dev/docs/apps/mcp/tools/)) |
| 2 | **Autofill no longer needs Canva Enterprise.** The REST autofill sources name Pro, Teams and Enterprise; the MCP tools page names "Pro and above" (Pro, Business, Enterprise). Docs 2516 and 2517 said Enterprise only; that stopped being true on 2026-09-21. | REST changelog, 2026-09-21: "The Autofill APIs are now available to apps acting on behalf of users on a Canva Pro or Canva Teams plan, in addition to Canva Enterprise." The MCP tools page now lists `autofill-design`, `get-brand-template-dataset` and `get-design-dataset` as "Pro and above". |
| 3 | **A brand template is no longer required on REST. A person can label fields on an ordinary design and the agent fills that design.** | REST autofill job types `create_from_design` (new design from a labelled design) and `update_design` (fill in place) went generally available on 2026-08-25 (REST changelog). On MCP, the connector's own `autofill-design` tool schema (read 2026-12-13) accepts a `design_id` source, with `update_in_place` "only available to some accounts"; filling from a design over MCP is untested in this run. This lowers the setup for YapZ thumbnails: label the existing design, no Brand Template publishing step. |
| 4 | **The human step is labelling. One check on BCZ YapZ returned no fillable fields, from an unchecked identity, so it is not known whether the design is labelled.** A person opens the design, Apps, Bulk Create, Labels, selects each element, Data field, names it, Save labels. | Canva Help Center answer returned by the connector's `help` tool on 2026-12-13. Measured the same day: `get-design-dataset` on the "BCZ Yaps" design (`DAG9sBKW9Nw`, 27 pages) returned `{}`, which the tool defines as "the design cannot be autofilled". That is all the check showed: the connector's signed-in identity was not checked (Finding 1), so the result may not reflect Zaal's own view of the design. |
| 5 | **Never call the generative tools on this workflow:** `generate-design`, `create-design-from-candidate`, `generate-image`, `remove-background`, `separate-image-layers`, and the REST design and image generation jobs. | They are all on the MCP tools page and the REST changelog (image generation job from 2026-10-01, design generation job from 2026-09-29). The no-AI-art rule makes them out of scope here; autofill with human-supplied text and image assets stays inside it. |
| 6 | **SKIP REST service apps for now.** | Service apps (OAuth client credentials, no user) arrived 2026-11-06 per the REST changelog, and the autofill page lists a `service:design:content:write` scope. They need a client secret held by a server, which is a key-handling decision for Zaal, and nothing in this order needs unattended filling. Plan requirements for service apps were not read: UNVERIFIED. |

## Findings

### 1. What an agent can do against a human-made template

REST paths below are relative to the base URL `https://api.canva.com/rest/v1` (the endpoint pages' own examples, e.g. `POST https://api.canva.com/rest/v1/autofills`).

| Step | MCP tool | REST endpoint | Plan (Canva's wording) |
|---|---|---|---|
| Find the template | `search-designs`, `search-brand-templates` | `GET /brand-templates` | designs: all plans; brand templates: Pro and above |
| Read its fillable fields | `get-design-dataset`, `get-brand-template-dataset` | `GET /brand-templates/{id}/dataset` | Pro and above |
| Fill it (text, image asset, chart, sheet, video) | `autofill-design` (brand template or `design_id` source; design source untested) | `POST /autofills` with `type` = `create_from_brand_template`, `create_from_design` or `update_design` | REST: Pro (incl. Education, Nonprofits), Teams, Enterprise; MCP: Pro and above |
| Upload a human-supplied photo to fill an image field | `upload-asset-from-url` | asset upload job via URL (GA 2026-10-19, REST changelog) | all plans |
| Fine edits without labels | `start-editing-transaction`, `perform-editing-operations`, `commit-editing-transaction` | none (MCP only, per doc 2515) | all plans, needs edit access |
| Export PNG/JPG/PDF/MP4 (REST) | n/a | `POST /exports` | the export job page: PNG `lossless` defaults to true; on the Free plan, export height and width for a fixed-dimension design are limited |
| Export PNG/JPG/PDF/MP4 (MCP) | `export-design` | n/a | MCP tools page: all plans; Free gets standard quality, Pro and above gets "Pro quality with lossless PNG, transparent backgrounds"; premium elements can fail with `license_required` |

Plan legend on the MCP tools page: "Pro and above: Feature is available to Canva Pro, Business, and Enterprise plans". The REST pages say "Canva Pro, Canva Teams, or Canva Enterprise". The connector's `help` answer (Sources, row "Canva Help Center answer") opened with "On your Canva Teams plan". That is the help service's own wording about the signed-in account, not a plan read from account settings, so the connected account's plan is UNVERIFIED. If it is Teams, the cited REST pages show Teams can use REST autofill. Whether Teams counts as "Pro and above" for the MCP rows was not found in any source read in this run, so that is UNVERIFIED.

Measured on the connected account, 2026-12-13 (read-only calls): `search-brand-templates` with limit 10 returned 7 brand templates and no continuation token (among them "Copy of Landscape - WaveWarz" and "ZAO-CHELLA - Twitter Posts"); `search-designs` for "YapZ" found "BCZ Yaps" (`DAG9sBKW9Nw`, 27 pages). **Which Canva identity the connector is signed in as was not checked in this run**: no call that returns the signed-in user was made, so it is unknown whether these results come from Zaal's own account. Doc 2516 showed that different identities see different libraries, so a fill must run from the account that owns or can edit the design.

### 2. Auth Zaal would need

- **MCP route (recommended):** none beyond what exists. "Every user of the Canva MCP server authenticates individually, and the operations available to them match their own level of access in Canva" (MCP access page). Zaal signs in to Canva through the Claude connector once with his own account; the token stays with the host. Whether that sign-in is already in place, and as which account, is unchecked (Finding 1): Zaal confirms it before any fill runs. Editing and filling need **edit** access on the design, and a pending share invite is not access (doc 2516, decision 3).
- **REST route (not recommended now):** a Developer Portal app with a client ID and secret, OAuth 2.0 authorization code with PKCE (doc 2515, Finding 1). Scopes: `design:content:read` (export job page), `design:content:write` (autofill job page), `brandtemplate:meta:read` (list brand templates page), `brandtemplate:content:read` (brand template dataset page), and `asset:write` for uploads (doc 2515's scope table; the asset upload endpoint page was not fetched in this run). Zaal would create the app and keep the secret himself; no agent asks for or stores it.

### 3. Rate limits

| Operation | MCP | REST (per user, auth code apps) |
|---|---|---|
| `autofill-design` / `POST /autofills` | 60 req/min | 60 req/min (service apps: 100 req/min per app) |
| `get-brand-template-dataset` / `GET /brand-templates/{id}/dataset` | 100 req/min | 100 req/min |
| `search-brand-templates` / `GET /brand-templates` | 100 req/min | 100 req/min |
| `search-designs`, `list-brand-kits` | 100 req/min | not read in this run (no REST page for these was fetched) |
| `get-design-dataset` | no tool-specific limit: the shared Default cap of 300 req/min per user applies | n/a (no REST rate row read for Get design dataset) |
| `create-design-from-brand-template` | 20 req/min | n/a |
| `export-design` / `POST /exports` | 20 req/min | 20 req/min, plus 75 exports per 5 min and 500 per 24 h per user, 75 per 5 min per document, 750 per 5 min and 5,000 per 24 h per app |
| editing transactions | start/commit/cancel 20 req/min, perform 50 req/min | n/a |
| any tool marked Default | 300 req/min per user across all that user's MCP clients | n/a |

The autofill page also says "Usage limits will be introduced in the future", and users "on a Canva plan that doesn't include autofill access" get "a limited number of autofill uses" (`trial_information`, a preview feature; the page gives no number). Headroom against these limits was not measured: the batch size and request count per run are not known yet.

### 4. How this fits the code we already have

`src/lib/cards/export-sizes.ts` holds the export sizes for ZAO's in-code card builder (its header cites doc 2690, section 8), and `src/components/cards/exportCard.ts` re-renders the card at full size in the browser and pads it onto the share or NFT canvas (its header comment). Doc 2690 ([business/2690-zao-card-builder-artist-ui](../../business/2690-zao-card-builder-artist-ui/), section 8, Preview and export) is the design for that builder. That stays the route for cards whose look is defined in code. The Canva route is for pieces a person designs by hand in Canva and wants refilled: the YapZ thumbnail and flyers. The two do not overlap.

## Next Actions

| # | Action | Owner | Type | Done when |
|---|---|---|---|---|
| 0 | Confirm the Claude Canva connector is signed in as Zaal's own Canva account, and that this account can edit "BCZ Yaps" | Zaal | Human check, before any fill | Zaal names the account on the ORD row; if it is another identity, reconnect as his own first |
| 1 | After action 0, check `get-design-dataset` on "BCZ Yaps" from Zaal's own sign-in; if it is still `{}`, label one YapZ thumbnail page (suggested fields: title, guest name, guest photo, episode number) with Bulk Create, Labels | Zaal (or the designer) | Human, in Canva | `get-design-dataset` on `DAG9sBKW9Nw` returns the field names |
| 2 | Agent dry run, untested on MCP: `autofill-design` with the design as source and `update_in_place` off (a new copy, never an in-place fill of the master) with one episode's text and a human-supplied photo, then `export-design` PNG | Agent lane, after action 1 | Agent, MCP | One PNG exported; master unchanged; output reviewed by Zaal before any posting |
| 3 | Do the same for one flyer template, labelled by a person | Zaal, then an agent lane | Human then agent | One flyer exported and reviewed |
| 4 | Add a correction note to docs 2516 and 2517 pointing to this doc for the plan tier and `create_from_design` | Next lane touching those docs | Doc edit PR | Both docs carry the pointer |
| 5 | Re-validate plan tiers and limits by 2027-01-13 (autofill usage limits are announced as coming) | Research lane | Doc re-check | `last-validated` updated |

## Sources

| Source | Method | Status |
|---|---|---|
| [Canva MCP tools and rate limits](https://www.canva.dev/docs/apps/mcp/tools/) | curl + HTML strip, 2026-12-13 (old URL /docs/mcp/tools/ 301s here) | [FULL] |
| [Canva MCP access and permissions](https://www.canva.dev/docs/apps/mcp/access/) | curl + HTML strip, 2026-12-13 | [FULL] |
| [About Canva MCP](https://www.canva.dev/docs/apps/mcp/) | curl + HTML strip, 2026-12-13 | [FULL] |
| Canva connector `autofill-design` tool schema (the `design_id` and `update_in_place` parameter text) | read from the connector's tool definition, 2026-12-13; no call made | [FULL] for the schema text; filling from a design over MCP is untested |
| [REST: Create design autofill job](https://www.canva.dev/docs/apps/rest-apis/reference/autofills/create-design-autofill-job/) | curl + HTML strip, 2026-12-13 | [FULL] |
| [REST: Get brand template dataset](https://www.canva.dev/docs/apps/rest-apis/reference/brand-templates/get-brand-template-dataset/) | curl + HTML strip, 2026-12-13 | [FULL] |
| [REST: List brand templates](https://www.canva.dev/docs/apps/rest-apis/reference/brand-templates/list-brand-templates/) | curl + HTML strip, 2026-12-13 | [FULL] |
| [REST: Create design export job](https://www.canva.dev/docs/apps/rest-apis/reference/exports/create-design-export-job/) | curl + HTML strip, 2026-12-13 | [FULL] |
| [REST changelog](https://www.canva.dev/docs/apps/rest-apis/changelog/) | curl + HTML strip, 2026-12-13; entries 2026-06-04 to 2026-11-30 read | [FULL] |
| Canva Help Center answer on Labels and data fields, which opened "On your Canva Teams plan" | Canva connector `help` tool, 2026-12-13; the plan wording is the help service's, not an account read | [FULL] for the labelling steps; the account plan is UNVERIFIED |
| Connected account: `search-brand-templates`, `search-designs`, `get-design-dataset` | Canva connector, read-only, 2026-12-13 | [PARTIAL - results read in full; the signed-in identity was not checked] |
| canva.dev/docs/connect/guidelines/autofill/ | curl | [FAILED - 404; the autofill job page covered the same facts] |
| Service app plan requirements | not fetched | [PARTIAL - plan gate for service apps unread; marked UNVERIFIED in decision 6, not load-bearing] |

Earlier ZAO docs: [2515](../../security/2515-canva-connect-api-authz/) (OAuth flow, scope table, MCP-only editing transactions), [2516](../2516-canva-agent-permissions/) (identities, edit access, pending invites), [2517](../2517-canva-mcp-agent-reports/), [2690](../../business/2690-zao-card-builder-artist-ui/) (the in-code card builder, section 8).

Repo files read on 2026-12-13: `src/lib/cards/export-sizes.ts` (header, lines 1 to 5) and `src/components/cards/exportCard.ts` (header comment, lines 4 to 6).
