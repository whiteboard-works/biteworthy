# Schema overview

The v2 data model lives in `apps/api/db/migrate/`. This is a 60-second tour.

## Identity

- `users` — Devise-backed (email + JWT), Apple/Google OAuth via `provider`
  + `uid`. UUID PKs throughout. `email` is `citext`, so uniqueness holds
  across case even on the write paths Devise doesn't own
  (`from_omniauth`, admin creates, seeds). `guest` marks an account made
  silently so someone can scan a menu before signing up
  (`POST /api/v1/auth/guest`): it has a placeholder `.invalid` email, can
  only add a restaurant, upload, and scan a restaurant it added
  (`allow_guest` in the controllers), and has its own scan quotas in `Ingestion::StartRun`.
  `contributions_locked_at` / `contributions_locked_reason` /
  `contributions_unlocked_at` take away
  contributing (uploads, scans, photo reads, adding a restaurant or city)
  without touching what the account reads; set when photo reads are
  flagged, cleared by an admin with `set_contribution_lock`.
- `user_profiles` — one per user. `avoid_ingredient_ids[]`,
  `avoid_tag_ids[]`, `prefer_tag_ids[]`, plus `strictness` enum and
  `home_city_id` (nullable FK to `cities`, nullified on delete — the
  chat's default for "nearby", never a filter), and `chat_notes`
  (private free text the chat reads as context, never a filter).
- `diners` — up to 10 per user: the people they order for (a spouse, a
  child, a friend), each with a `name` (unique per user, case-insensitive),
  `avoid_ingredient_ids[]`, `avoid_tag_ids[]`, and `strictness`. Private to
  the one account: not shared, searchable, or linked to another user.
  `?diners=me,<id>` on the items endpoints filters a menu for several
  people at once (`Menus::Party`): avoid lists are unioned inside
  `Menus::Filter.build` and the strictest setting applies. `you` / `me` are
  reserved names (the caller's own label). Included in the
  account export and destroyed with the account.

## Taxonomy (the unique-value engine)

- **Avoid lists store what the person chose, not its subtree.** `Menus::Subtree`
  expands a node to its ltree descendants when the filter is built, so avoiding
  `dairy` hides a dish tagged `dairy-cheddar`. Resolution happens outside the
  filter, in `Menus::Filter.resolve_subtrees`, so the filter stays a plain id
  intersection and every consumer of an avoid set expands identically —
  including the SQL count in `Cities::RestaurantRanking`.
- `ingredients` — hierarchical via `path ltree`. Closed catalog: only
  admins/AI-pending-review can add nodes. `aliases[]` lets "garbanzo"
  resolve to "chickpea". `allergen` flag drives the strict-mode UI.
- `tags` — also hierarchical via `path ltree`. Five families:
  `diet`, `allergen`, `cuisine`, `prep`, `flavor`.
- `dietary_profiles` — curated bundles (Celiac, Vegan, Halal, ...) that
  pre-fill a UserProfile in one tap.

## Place

- `cities` → `restaurants` → `addresses`, `hours`. No more "Durango"
  default — every restaurant lives in an explicit city.
- `restaurants` also carry two ActiveStorage attachments, `logo` and
  `banner` (owner branding). `Restaurants::Branding` is the only writer
  — verified owner or admin — and the API serves WebP variants only.

## Menu

- `menus` → `menu_sections` → `items`.
- `items` carry **denormalized arrays**: `ingredient_ids uuid[]`,
  `tag_ids uuid[]`. The Active Record join models (`ItemIngredient`,
  `ItemTag`) keep these in sync via after_save / after_destroy
  callbacks — both through the shared `SyncsDenormalizedIds` concern,
  which rebuilds the array from the join rows inside the UPDATE that
  writes it. Bulk writers wrap their loop in
  `Item.defer_denormalization` (one rebuild per item instead of one per
  join row), or call `resync_denormalized_ids` themselves when they
  wrote the joins with `insert_all` and no callback fired. The arrays
  are what the filter and the taste scorer read; the join tables are
  the source of truth + audit log.
- `item_variants` — sized pricing.
- `item_modifiers` — choices/additions/sides collapsed into one table.
  Ingestion writes these: a staged item's `addons_payload` promotes to
  `kind: "addition"` rows on accept.

Each join row carries `confidence` (`confirmed | suggested | inferred`)
and `source` (`human | ai | owner | match | derived | ingredient_derived`).
`derived` is name/keyword inference (pizza → wheat); `ingredient_derived`
is an allergen tag inherited from an ingredient. This powers strict-mode
honest disclosure: *we know X, we suspect Y, we inferred Z*.

## Enum columns

Every enum-ish column is a plain `string` whose allowed values live in
a model constant (`Item::STATUSES`, `ItemTag::SOURCES`, …) — there are
no Postgres enum types. Since Rails validations don't survive
`update_all` / `update_columns` / `upsert_all`, each one is also backed
by a validated `CHECK` constraint named `<table>_<column>_valid`.
`spec/models/enum_check_constraints_spec.rb` fails if a
model constant and its constraint drift apart — **widen the constant
and you must ship a migration widening the constraint in the same PR**.

## Reviews + community

- `reviews` — per-item, 1–5 + body. Unique on `[user_id, item_id]`.
- `dish_photo_submissions` — diner photos of a dish, pending until an
  admin approves. Approve-and-set (`status=approved`) prepares a copy of
  the diner bytes, then under an item row lock (then the submission lock)
  attaches that copy, sets `items.photo_submission_id` for the
  "Photo by …" credit, and marks the row approved in one transaction. A
  failure leaves the submission pending and the item unchanged; the
  previous item photo is purged after the new blob is stored. WebP
  variants generate from those bytes. `approve_keep` accepts without
  replacing the current photo. Withdrawals are `withdrawn` (bytes purged)
  so they still count toward the 10/day limit. Rejected rows purge their
  blob. Stored images are rewritten through libvips with metadata stripped
  (no EXIF/GPS) after a raw-size and pixel-dimension bound. Rate-limited
  to 10 per user per day and 3 pending per diner per dish.
  `source_upload_id` is the `POST /attachments` blob a chat
  `submit_dish_photo` came from (unique per user + dish), so a replayed
  confirmation returns the existing row; null for REST submissions.
- `suggestions` — polymorphic edit proposals queue. Replaces the 2020
  points/levels gamification with a real moderation pipeline.

## Ingestion

- `ingestion_runs` — state machine: `queued → extracting → resolving →
  staged → published` (or `failed`). Tracks model used + cost.
- `ingestion_items` — staged items waiting on contributor decisions
  (`pending | accepted | rejected | edited`). `addons_payload` holds
  nested add-on/upsell lines (`{name, price_cents, source}`).
- `restaurant_photo_reads` — one row per vision call that read a
  restaurant's identity off photos (`Restaurants::ReadPhotos`): `outcome`
  (`pending | read | off_topic | hostile | failed`), `model`,
  `api_cost_cents`. No photo and nothing that was read is stored. It is the
  per-user daily counter, part of the daily spend ceiling
  (`Ingestion::DailySpend`), and the record of a flag; deleting the user
  nulls `user_id`, never the row.
- `jev_observations` — one row per Jev call, live (`cuisine`) or shadow (`hidden_wheat_shadow`): polymorphic subject (run or restaurant), outcome, latency, tokens, `agree`, bounded `details`. The trial ledger that outlives a deploy; deleting the owner nulls `subject`, never the row, so the dashboard's history keeps the spend.

## The filter (Phase 3 punchline)

The filter does **not** run in SQL, and it never removes rows. The read
path is:

```ruby
# ItemsController#index — apps/api/app/controllers/api/v1/items_controller.rb
restaurant.items.published
          .includes(menu_section: :menu, photo_attachment: :blob)
          .order(name: :asc)
```

…then, per item, in Ruby:

```ruby
(item.denormalized_ingredient_ids & filter.avoid_ingredient_ids)  # → avoid_ingredient
(item.denormalized_tag_ids        & filter.avoid_tag_ids)         # → avoid_tag
filter.strictness == "strict" && item.confidence != "confirmed"   # → unconfirmed_strict
```

`denormalized_*` and not `item.ingredient_ids`: the latter resolves to
the has_many-through reader, which **shadows** the identically-named
column and fires a query per item per association. A spec in
`spec/requests/api/v1/restaurants/items_spec.rb` fails if a read path
here starts touching `item_ingredients` / `item_tags` again.

An item with a non-empty `reasons[]` serializes as `status: "hidden"`
and carries the reasons. **That is deliberate**: honest disclosure means
a hidden item has to be able to say why, so it can't be filtered out in
the WHERE clause. A menu is tens-to-hundreds of rows, so loading all of
them is the cheap option anyway.

Ranking is a separate query. `TasteScoring.scores_for` (see
`app/services/taste_scoring.rb`) computes, for every published item at
the restaurant:

```
score = 2.0 * |tag_ids ∩ liked_tag_ids|
      + 1.0 * |ingredient_ids ∩ liked_ingredient_ids|
      - 2.0 * |tag_ids ∩ disliked_tag_ids|
      - 1.0 * |ingredient_ids ∩ disliked_ingredient_ids|
      + 0.5 * (avg_visible_rating - 3) / 2
```

It only runs for a signed-in user with taste signals; everyone else
keeps section position (nulls last), then item position, then name.
Scores reorder and highlight — they never hide. Note that
`user_profiles.prefer_tag_ids` is **not** an input to any of this.

The array-overlap SQL the schema is shaped for does exist, one level
up: `Cities::RestaurantRanking` ranks a city's restaurants by how many
dishes survive a preset, using

```sql
COUNT(items.id) FILTER (
  WHERE items.status = 'published'
    AND NOT (items.ingredient_ids && ARRAY[…]::uuid[])
    AND NOT (items.tag_ids        && ARRAY[…]::uuid[])
)
```

`&&` is Postgres's array-overlap operator. That one query replaces 30
calls to the items endpoint during SEO page SSR.

Both the ranking count above and the per-item filter read the same
avoid set, expanded once through `Menus::Filter.resolve_subtrees` so an
avoided parent node also excludes its `ltree` descendants.

Nothing mirrors either computation client-side. `packages/filter-engine`
holds wire types and presentation helpers only; a TS copy of the filter
and the scorer used to live there and was deleted in Aug 2026 (no
callers, and its parity test compared TS to TS). The scorer's regression
fixture survives at `packages/filter-engine/fixtures/taste-parity.json`,
now read only by `apps/api/spec/services/taste_scoring_spec.rb`.
