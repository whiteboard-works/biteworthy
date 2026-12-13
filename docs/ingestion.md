# AI ingestion pipeline

The cold-start unlock. A contributor hands us a menu — a photo, a URL, or
pasted text — and within a minute the dishes are staged with ingredient and
tag suggestions. A short review and the restaurant is live.

The 2020 product needed a small army of Durango volunteers hand-typing
menus. v2 reduces that to a conversation. The AI does the typing; humans
do the verifying.

**Verification is a conversation, not a swipe deck.** The pipeline below is
driven by the ingestion tools in `app/services/tools/ingestion/` — over MCP,
or from the first-party chat. `Api::V1::ScansController` (`/api/v1/scans`,
added 2026-09-26) is a thin REST adapter over three of them — start, status,
accept — so a scan screen can poll a row instead of paying a model round per
status check. Editing, rejecting and undoing staged dishes stay tool-only.
See `docs/mcp.md`.

## Inputs

| Input | Source |
|---|---|
| Photo | Mobile camera, multi-page capture |
| URL | Restaurant's own menu page or same-origin PDF. DoorDash / order.online, Google Maps, and Toast ordering HTML are refused (`Ingestion::HostPolicy`) — including a DoorDash/Toast white-label on a custom domain (`script`/`link` CDN hosts or `x-dd-`/`x-toast-` headers after fetch). A restaurant site that only links to DoorDash, or embeds an order iframe, stays allowed. Ask for the own-site URL, a paste, or an upload. A fetched HTML page is reduced to its visible text plus any schema.org Menu JSON-LD (`Ingestion::HtmlText`) before extraction; a JS-rendered page with no menu in its HTML fails as `no_menu_text`, or as `no_dishes_found` if the model finds nothing. |
| PDF | Upload from web or mobile |

All three end up as ActiveStorage blobs attached to an `IngestionRun`.

## Stages

States: `queued → extracting → resolving → staged → published` (or `failed`
at any point). Each stage is idempotent and resumable.

The logic lives in services — `Ingestion::StartRun`, `ExtractRun`,
`ResolveRun` — with `ExtractMenuJob` / `ResolveItemsJob` / `GapFillResolveJob`
as thin Solid Queue wrappers around them.

**Dispatch is explicit at the call site.** `transition_to!` used to enqueue
the next job from an after-transition hook, which meant
`transition_to!(:extracting)` silently fired an Anthropic call and no call
site read as though it did. Each service now enqueues the next one itself.

Extraction runs in a job rather than inline because the vision call takes
tens of seconds — far too long to block a tool call or a chat turn.
`start_menu_scan` returns immediately and the caller polls `get_scan_status`.

### 1. Extract

Vision-capable Claude reads the input directly (no OCR step). This is
the pipeline's one heavyweight LLM call. (The extraction prompt does
**not** carry the taxonomy — that belongs to the gap-fill stage below.)

**Two schemas, one source.** The response is *constrained* by
structured outputs (`output_config.format`) and then *validated*
against the full schema. `Ingestion::SchemaForRequest.derive` produces
the wire form from `MenuExtractionSchema` by rewriting `oneOf` as
`anyOf` and dropping every keyword structured outputs reject — the list
lives in `SchemaForRequest::UNSUPPORTED` (`minLength`, `maxLength`,
`minimum`, `maximum`, `exclusiveMinimum`, `exclusiveMaximum`,
`multipleOf`, `minItems`, `maxItems`, `pattern`, `format`). Derived
rather than hand-written because two schemas drift silently: a wire
schema missing a field still produces valid-looking output, just
without the field.

Keywords are only stripped where they *are* keywords. One level below a
`properties` key the same words are field names, so a property called
`format` survives while a `format:` constraint beside it does not.

The two schemas can disagree in exactly one direction, and it is worth
knowing rather than calling this lossless: a response with `"w": 0` or
`"name": ""` satisfies the grammar the model was constrained to and
then fails the full schema's `exclusiveMinimum` / `minLength`. That run
pays for output the API told the model was acceptable. Left to fail
rather than coerced — an empty dish name is bad data, and repairing it
quietly would publish a nameless dish instead of refusing one.

**`max_tokens` is 16,000, and the number matters.** It was the client's
shared 8,000 default, which was never chosen for the one caller that
emits a long structured document. A dense menu overran it and the run
was recorded as `schema_validation_failed`, because a response cut off
at the limit is *also* unparseable JSON — a message that says the model
wrote something wrong when it wrote something unfinished. Not the
model's 128,000 ceiling: `max_tokens` is the only thing bounding how
long one non-streaming call can take, and `ANTHROPIC_READ_TIMEOUT` is
240s, so a bigger cap trades a truncated response for a socket timeout.
Anything genuinely larger belongs in more than one call.

**Truncation is now its own failure.** `AnthropicClient` reads
`stop_reason` before parsing and raises `TruncatedError` on every
non-streaming call, schema or not; extraction records it as
`menu_too_large`, gap-fill as its own label, so "too big to do in one
pass" stops being reported as a schema problem and pointing at the
prompt. The streaming path (the chat, not ingestion) only **logs** it —
the answer is already on screen word by word, and replacing something
useful with an error is the wrong trade.

**The system prompt is not cached, and never was.** It carried
`cache: true` for months on ~976 tokens against Sonnet's 1,024-token
minimum, so Anthropic silently declined; every `IngestionRun` ever
recorded shows `cached_input_tokens: 0`. The flag is gone rather than
the prompt padded — a run costs ~0.3¢ of system prompt and scans are
rare enough that a 5-minute window rarely sees two.

Output (constrained on the way out, validated on the way in):

```json
{
  "sections": [
    {
      "name": "Tacos",
      "items": [
        {
          "name": "Carne Asada Taco",
          "description": "Grilled steak, cilantro, onion, lime.",
          "prices": [{ "size": null, "price_cents": 450, "currency": null }],
          "addons": [{ "name": "guacamole", "price_cents": 200 }]
        }
      ]
    }
  ]
}
```

Prices are in the currency's minor units. `currency` is an ISO 4217 code only when the menu prints an unambiguous symbol or code (R$, €, £, CA$, "MXN"); a bare `$` or no symbol is null, and promotion uses the restaurant's currency (its city's country). A code that is not three letters is ignored the same way (`Ingestion::Currency.pick`).

Add-on/upsell lines ("Add guacamole $2") are classified by the model
and nested under the dish they modify (`addons`, optional) — they must
never surface as standalone items. A deterministic backstop at
materialization catches stragglers: a top-level item whose name matches
`/\Aadd\s/i` folds into the previous item's `addons_payload`
(`source: "guard"`; the model's own nesting lands as
`source: "extract"`). The pattern is deliberately just the "Add …"
prefix — a false fold silently drops a dish, so anything more ambiguous
(trailing `+`, "extra") stays a card a human can reject.
First-in-section has no parent, so it stages as a normal item.

### 2. Resolve (deterministic — no LLM)

`ResolveItemsJob` resolves every item in-process, in seconds, against
the taxonomy already in Postgres:

- **Ingredient match** (`Ingestion::IngredientMatcher`): explicit
  mentions in the name/description matched against ingredient names +
  `aliases[]` — normalized, longest-phrase-first, plural-bridged. Name
  hit = confidence 1.0, alias hit = 0.95, `source: "match"`. The
  description is the ingredient authority; dish-name leftovers only
  count when the name is all the evidence there is.
- **Implied bases** (`DeterministicResolver::IMPLIED_BASE_KEYWORDS`):
  composed-dish keywords in the item NAME (pizza, burger, wrap, pasta,
  ramen, ...) union a base ingredient the description never states —
  today all map to `grain-wheat`, so a cleanly-resolved Margherita
  still carries its crust and `contains-gluten`. Unioned at confidence
  0.8, `source: "derived"` (inferred, never presented as menu-stated),
  skipped when an explicit match already covers the base's subtree, and
  gated by the one claim rule (`Ingestion::DietClaims`, enforced here
  AND on gap-fill's model rows): a name-level diet claim ("Gluten-Free
  Pizza") never receives a contradicting base from inference or from
  its own name's catalog matches — explicit description evidence still
  wins. Deliberately name-only and suppressor-free: dish semantics are
  ambiguous, so a corn-tortilla quesadilla knowingly gains a wrong
  (recoverable, hidden-with-reason) wheat row, and section names only
  ROUTE items to gap-fill rather than asserting bases. Every keyword
  hit routes to gap-fill — the map catches the base, the model catches
  the rest (sauces, batters).
- **Existing-item match** (`Ingestion::ExistingItemMatcher`): staged
  items are linked (`matched_item_id` + `match_score`) to the
  restaurant's existing Items so a re-scan stages updates instead of
  duplicates. Deterministic and greedy one-to-one: normalized-token
  equality (lowercase, punctuation stripped, singularized, stopwords
  dropped) wins at 1.0; otherwise pg_trgm `similarity() >= 0.60` with a
  token-subset veto — "Chicken Burrito" never matches "Chicken Burrito
  Bowl" no matter how similar, because a name whose token set strictly
  contains the other's is a different dish. Calibration data lives with
  the constant. A false merge corrupts a live item; a missed match is
  just a duplicate card a human can reject.
- **Tag derivation** (`Ingestion::TagDeriver`): one strategy per tag
  family. `allergen` derives from the resolved ingredients' ltree
  ancestry (`dairy.* → contains-dairy`, plus cross-root exceptions like
  oyster sauce → shellfish) — **the only code path that emits allergen
  tags**. `diet` is explicit menu claims with contradiction vetoes: a
  resolved meat suppresses "vegan"/"vegetarian", and a claim its own
  derived allergen tags contradict (wheat → no "gluten-free" badge) is
  dropped; never inferred from absence. `prep`/`flavor` are keyword
  tables. `cuisine` is a weak keyword pass; Jev owns the family's real
  coverage in gap-fill (§2b).

The run transitions to `staged` right here — the verify UI gets
populated dishes seconds after extraction.

### 2b. Gap-fill (background LLM calls)

Items the resolver flags as gaps (nothing matched, unknown leftover
phrases, a composite condiment like "caesar dressing", or a
composed-dish keyword in the name or section) get Haiku calls after
staging — one per
slice of 25 gap items, merged slice-by-slice — via `GapFillResolveJob`,
tracked by `ingestion_runs.enrichment_status`
(`pending | completed | failed`). `pending` holds through the job's
`retry_on` attempts; only the last failed attempt stamps `failed`, so
clients can treat it as final.
The Haiku prompt carries the **prompt-cached** ingredient catalog and
no tag catalog, and asks solely for what code can't do: implied
ingredients ("Caesar Salad" → anchovy, egg). Merge rules: append-only
(`source: "ai"`), unknown slugs dropped, rows contradicting a
name-level diet claim dropped (`Ingestion::DietClaims` — the same gate
the resolver's implied bases use), only items still `pending`, and
allergen/diet tags re-derived in code over the merged ingredient set.
A gap-fill failure never fails the run — it's already staged and
usable on deterministic data.

**Cuisine tags come from Jev (since 2026-10-10).** After each Haiku
slice returns, the same items go to TypeSafe's Jev (`TypesafeClient`,
`Ingestion::JevCuisineTagger`): one gate `noul` per item ("does this
belong to any culinary tradition at all?", blocking only below 0.25 so
a soda or raw onions get no cuisine however Southern the menu around
them while a borderline item is left to the cuisine questions) and one `noul` per
(item, leaf cuisine tag), each with `criteria` that pin the answer to
the item's own recipe rather than the restaurant's identity and name, for the cuisines where it bites, the dishes that merely borrow
the word (French toast, Italian soda, German chocolate cake), state
limited to the slice's names, descriptions and sections, nothing else.
The first dry runs showed why: with nineteen barbecue plates in the
slice, "ONIONS" read as Southern. A tag whose probability reaches 0.5 is
merged as `source: "ai"` with the probability as its confidence (so
`ConfidenceMapper` grades 0.8+ as suggested, below as inferred), and
the slice logs one `[jev_cuisine]` JSON line (model version, latency,
input tokens, items, tags kept, answers missing; a missing answer is
also reported through `Rails.error.report`) and writes one `JevObservation`
row (kind `cuisine`, subject the run or restaurant, outcome answered /
partial / failed, latency, tokens, the same counts), which is what
survives a deploy: `JevObservation.where(kind: "cuisine").group(:outcome).count`.
Haiku is never asked for
cuisine and never sees the cuisine catalog, so gap-fill no longer
writes `unresolved_tags`. A Jev failure never raises: the slice merges
keeping whatever AI cuisine rows it already had, the failure is
reported, and Jev is skipped for the rest of that attempt so an outage
costs one timeout rather than one per slice. A retry (any later slice's
Haiku failure triggers one) skips the Haiku call for slices already
enriched but still asks Jev, which is what repairs a slice whose Jev
call failed. With `JEV_API_KEY` unset the job warns on every attempt
that enriches and the keyword pass is all a dish gets. Jev's spend
(~2k input tokens per slice at $0.042/MTok, output free) is logged,
not added to `api_cost_cents`. Ingredients stay with Haiku: ~1,088
slugs exceed Jev's 255-option Choice limit.

**Hidden-wheat shadow (since 2026-10-11).** After each slice merges,
`Ingestion::JevHiddenWheatShadow` asks Jev one yes/no per gap dish, "as
usually prepared, is this made with wheat somewhere" (crust, bun, flour
tortilla, batter, breading, pasta, roux), and compares it with whether
the merged ingredients carry anything under `grain.wheat`. It writes
nothing to a dish: one `JevObservation` (kind `hidden_wheat_shadow`,
`agree`, counts, up to 20 disagreements) per slice. `jev_only` is the
disagreement that matters: Jev says wheat, the data says none, which is
the false negative a gluten-free filter cannot afford. Switched by
`JEV_WHEAT_SHADOW` in `deploy.yml` so the trial stops without a code
deploy. Each row keeps the dishes' `item_ids`, and a retry skips dishes
an earlier attempt observed, so a slice re-sent whole never counts a
dish twice on the dashboard. Whether a `jev_only` answer should add a
cautionary row is decided from those rows, never by this class.

The 2026-09-28 shadow trial that decided this agreed with Haiku on
95.6% of 1,085 pairs, and the disagreements were almost all Haiku
forcing a dish into one of the then seven leaf cuisines (a Venezuelan
menu as `mexican`, chai as `indian`, a Greek wrap as `italian`).

The leaf set is `db/seeds/tags.yml`, which only a freshly created
database reads (`db:prepare` seeds once); an existing deployment gets
a new leaf through an idempotent data migration, the way
`UpsertCuisineLeafTags` delivered these. Dry runs
of `retag_cuisine` on 2026-10-10 showed Jev rightly refusing those
force-fits but with nowhere else to put the dish (a Himalayan menu
losing `indian` and gaining nothing), so the set grew from 7 to 23
leaves the same day: Nepali & Tibetan, Mediterranean, Greek, Middle
Eastern, Latin American, Caribbean, Korean, Vietnamese, French,
Spanish, German, Ethiopian, Southern, Cajun & Creole, Barbecue,
Tex-Mex. Every leaf is one more Noul per dish, so a slice of ten asks
240 questions with the gate; still a few thousand of the 64k tokens a request may
carry (TypeSafe caps Choice *options* at 255, not Noul questions).
Adding a cuisine is a row in that file, a migration that upserts it,
and, only for a word that is never a dish modifier, a
`TagDeriver::Cuisine` keyword ("french" fries and "greek" yogurt are
why french and greek have none); `taxonomy_drift_spec` pins the
keywords to the seed file and the migration spec pins the migration
to it.

### 3. Stage

Items are materialized at extract time (empty payloads); resolve and
gap-fill enrich them in place. Every payload row carries provenance:

```ruby
ingredients_payload: [
  { slug: "meat-beef",    confidence: 1.0,  source: "match" },  # deterministic
  { slug: "fish-anchovy", confidence: 0.85, source: "ai"    },  # gap-fill
],
tags_payload: [
  { slug: "contains-fish", confidence: 0.85, source: "ingredient_derived", from_source: "ai" },
  { slug: "grilled",       confidence: 0.9,  source: "match"   },
]
```

(`source: "derived"` is name/keyword inference — pizza → wheat.
`source: "ingredient_derived"` is an allergen tag inherited from an
ingredient, with `from_source` carrying that ingredient's provenance.)
Matched items serialize a `match` block
(existing item + a serialize-time diff: description, prices, added
ingredients/tags); accepting one applies the diff to the existing Item —
see "Update flow (re-scan)" below.

### 4. Verify

A conversation, driven by these tools:

| Tool | Does |
|---|---|
| `list_staged_items` | The staged dishes, with resolved ingredients/tags, `confidence`/`source` on each, plus `unresolved` text and any `updates_existing_item` match. `needs_attention: true` narrows to the dishes whose filter data is wrong or empty. |
| `edit_staged_item` | Fix name / description / ingredients / tags / prices / add-ons. Lists replace wholesale; slugs must resolve. Sets `decision = 'edited'`; does not promote. |
| `accept_staged_items` | `decision = 'accepted'` and promote to a real `Item`. Each `addons_payload` row becomes an `ItemModifier` (`kind: "addition"`); each priced `prices_payload` row becomes an `ItemVariant` (size + price_cents, payload order) — rows without a price are skipped. |
| `reject_staged_items` | `decision = 'rejected'`; stays in the run for audit. Refuses a dish already promoted. |
| `undo_staged_item` | Back to pending, reversing what an accept did to the live menu. |

Confidence on promotion follows who accepted: admin → `confirmed`,
community contributor on their own run → `suggested`. `clone_menu`
uses the same rule: a community clone writes item and join confidence
at `suggested` (never higher than the source); an admin clone keeps
confidence as-is. A published source publishes the sibling — clone
has no ingestion run, so `maybe_publish!` would never fire. See
"Honest disclosure" below.

On a MATCHED (re-scan) dish, `edit_staged_item` can still change add-ons but
`apply_update!` leaves modifiers alone, so the change won't reach the live
item — a v1 non-goal, listed below.

### 4b. Update flow (re-scan)

When the resolve pass matched a staged item to an existing Item
(`matched_item_id`), accept **applies the scan as an update** instead
of creating a duplicate (`IngestionItem#apply_update!`):

- **Description** — overwritten only when the scan carries one and it
  differs. Absence of evidence never blanks data.
- **Prices** — `ItemVariant` set replaced only when the scanned set is
  non-empty and differs.
- **Ingredients/tags** — append-only at accept-confidence
  (`source: "human"`); existing joins are **never removed or
  downgraded** by a scan.
- **Trust** — same model as creation: admin accept → `confirmed` joins;
  community accept → `suggested` joins, and if that adds unconfirmed
  data to a `confirmed` Item, the Item downgrades to `suggested`
  (strict-mode users must not see unvetted associations). Never
  upgraded here — graduation stays with the admin confirm-all.
- **Undo** — every change is snapshotted into
  `ingestion_items.applied_changes`; undo restores the snapshot
  (last-writer-wins over manual edits made in between) and the card
  returns to pending still linked as an update card. If the matched
  Item was deleted before accept, the FK nullifies the link and accept
  falls back to creating a fresh Item.
- **v1 non-goals** — item *name* (identity key, often human-curated),
  `ItemModifier`s, and photos are untouched on update; removal
  detection ("this dish left the menu") is deliberately out of scope.

### 5. Publish

When the run hits ≥80% accepted (configurable per city/restaurant), the
restaurant flips to `status = 'published'` and shows up in search.

Admin repair: `POST /api/v1/admin/restaurants/:id/backfill_structure`
rebuilds missing sections and variants from accepted payloads. It
defaults to `dry_run=true`; send `dry_run=false` to write. `reorder=true`
rewrites `menu_sections.position` and `items.position` from source-menu
order (latest accepted `IngestionItem` per dish, `position` NULLS LAST
then `created_at`) without moving a dish or creating/renaming sections.
Sections with no ingestion source stay after the sourced ones.

## Reading the logs

Production logs reach PostHog (service `Biteworthy`); agents read them with
the PostHog MCP's `query-logs`, since `kamal app logs` is not available to
them. A scan's id appears on every ingestion line, so `searchTerm:
"<scan_id>"` returns its gap-fill batches (`[jev_cuisine]`,
`[jev_wheat_shadow]`), and `searchTerm: "ExtractMenuJob"` shows each
extraction's enqueue, start, and duration. Warn-level lines worth a look:
`GapFillResolveJob: dropping unknown ingredient slug` and
`gap_fill_validation_failed`. See
[`plans/import-flow-hardening.md`](plans/import-flow-hardening.md) for what
those lines led to.

## Honest disclosure

This is the rule that keeps us safe for allergy users:

- Items promoted from AI extraction stay at `confidence: suggested`
  until a human confirms each ingredient/tag association.
- Strict-mode users (`user_profiles.strictness = 'strict'`) only see
  items where `items.confidence = 'confirmed'`.
- Hidden items always show **why**: "Hidden — contains dairy (cheese)" or
  "Hidden — strict mode and ingredients not yet confirmed."

We are a filter, not a doctor. Disclaimers throughout. The data model
makes the disclaimer truthful.

## Cost target

Under $0.25 per 50-item menu, end-to-end. Resolve is free (pure code);
the only per-run LLM spend is extraction plus the gap-fill calls (one
per 25 gap items) whose prompt-cached catalog prefix costs cents to
read.
