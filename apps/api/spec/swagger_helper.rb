# frozen_string_literal: true

require "rails_helper"

# rswag generates the OpenAPI document by walking every spec under
# `spec/integration/**/*_spec.rb` that uses the rswag DSL. The output
# goes straight into the repo-root `docs/openapi.json` so the JS-side
# codegen (`pnpm --filter @biteworthy/api-types build:codegen`) can
# read it without needing to know about `apps/api`'s internal layout.
RSpec.configure do |config|
  config.openapi_root = Rails.root.join("../../docs").to_s

  config.openapi_specs = {
    "openapi.json" => {
      openapi: "3.0.3",
      info: {
        title: "BiteWorthy API",
        version: "v1",
        description: "JSON API for the BiteWorthy v2 product. Generated from rswag specs."
      },
      paths: {},
      servers: [
        { url: "http://localhost:3000", description: "Local dev" },
        { url: "https://api.biteworthy.app", description: "Production (planned)" }
      ],
      components: {
        securitySchemes: {
          bearerAuth: {
            type: :http,
            scheme: :bearer,
            bearerFormat: "JWT",
            description: "Authorization: Bearer <jwt> — minted by signup/login/refresh."
          }
        },
        schemas: {
          Error: {
            type: :object,
            properties: {
              error: { type: :string }
            }
          },
          City: {
            type: :object,
            required: %w[id slug name region country],
            properties: {
              id:      { type: :string, format: :uuid },
              slug:    { type: :string },
              name:    { type: :string },
              region:  { type: :string, nullable: true },
              country: { type: :string }
            }
          },
          # Which part of a new logo/banner to keep (Images::Fit). As
          # multipart fields: `logo_crop[anchor]`, `logo_crop[x]`, ….
          BrandingCrop: {
            type: :object,
            properties: {
              anchor: { type: :string, enum: %w[center top bottom left right],
                        description: "Edge kept when trimming to the slot's shape. Default center." },
              x: { type: :number, description: "Box left, fraction of width (0–1)." },
              y: { type: :number, description: "Box top, fraction of height (0–1)." },
              w: { type: :number, description: "Box width, fraction of width (0–1)." },
              h: { type: :number, description: "Box height, fraction of height (0–1)." }
            }
          },
          # The public restaurant row: GET /restaurants/{id} and the
          # branding door answer with it.
          RestaurantDetail: {
            type: :object,
            required: %w[id slug name about phone website status web_path
                         claimed_at claimed_by_user_id city time_zone hours logo_url banner_url
                         favorited],
            properties: {
              id:                 { type: :string, format: :uuid },
              slug:               { type: :string },
              name:               { type: :string },
              about:              { type: :string, nullable: true },
              phone:              { type: :string, nullable: true },
              website:            { type: :string, nullable: true },
              status:             { type: :string, enum: %w[draft published closed] },
              web_path:           { type: :string },
              claimed_at:         { type: :string, format: "date-time", nullable: true },
              claimed_by_user_id: { type: :string, format: :uuid, nullable: true },
              city: {
                type: :object,
                required: %w[id slug name region],
                properties: {
                  id:     { type: :string, format: :uuid },
                  slug:   { type: :string },
                  name:   { type: :string },
                  region: { type: :string, nullable: true }
                }
              },
              address: {
                type: :object,
                nullable: true,
                properties: {
                  street:      { type: :string, nullable: true },
                  city:        { type: :string, nullable: true },
                  region:      { type: :string, nullable: true },
                  postal_code: { type: :string, nullable: true },
                  country:     { type: :string, nullable: true }
                }
              },
              time_zone: { type: :string, nullable: true, description: "IANA timezone (e.g. America/Denver)" },
              hours: {
                type: :array,
                description: "Opening hours sorted by day_of_week then opens_at. " \
                             "Supports multiple shifts per day (lunch/dinner). " \
                             "Null times mean closed that day.",
                items: {
                  type: :object,
                  required: %w[day_of_week opens_at closes_at],
                  properties: {
                    day_of_week: { type: :integer, description: "0=Sunday, 6=Saturday" },
                    opens_at:    { type: :string, nullable: true, pattern: "^[0-2][0-9]:[0-5][0-9]$" },
                    closes_at:   { type: :string, nullable: true, pattern: "^[0-2][0-9]:[0-5][0-9]$" }
                  }
                }
              },
              logo_url:   { type: :string, nullable: true,
                            description: "200px WebP of the owner-set logo; null when none." },
              banner_url: { type: :string, nullable: true,
                            description: "1600x600 WebP of the owner-set banner; null when none." },
              favorited:  { type: :boolean, description: "Whether the caller saved it; false anonymously." }
            }
          },
          Pagination: {
            type: :object,
            required: %w[total limit offset],
            properties: {
              total:  { type: :integer },
              limit:  { type: :integer },
              offset: { type: :integer }
            }
          },
          # The IngestionItemsController serialization — shared by the
          # items index, single-item PATCH, and accept_all responses.
          IngestionItemPayload: {
            type: :object,
            required: %w[id ingestion_run_id name decision],
            properties: {
              id:               { type: :string, format: :uuid },
              ingestion_run_id: { type: :string, format: :uuid },
              item_id:          { type: :string, format: :uuid, nullable: true },
              position:         { type: :integer, nullable: true },
              name:             { type: :string },
              description:      { type: :string, nullable: true },
              section_name:     { type: :string, nullable: true },
              decision:         { type: :string, enum: %w[pending accepted rejected edited] },
              decided_at:       { type: :string, format: "date-time", nullable: true },
              # Payload row shapes. Promote reads ingredients/tags by `slug`
              # only (the extractor's per-row `confidence` float is advisory);
              # prices need `price_cents` (a size with no price is dropped).
              ingredients_payload: {
                type: :array,
                items: {
                  type: :object,
                  required: %w[slug],
                  properties: {
                    slug:       { type: :string },
                    confidence: { type: :number },
                    source:     { type: :string }
                  }
                }
              },
              tags_payload: {
                type: :array,
                items: {
                  type: :object,
                  required: %w[slug],
                  properties: {
                    slug:       { type: :string },
                    confidence: { type: :number },
                    source:     { type: :string }
                  }
                }
              },
              prices_payload: {
                type: :array,
                items: {
                  type: :object,
                  properties: {
                    size:        { type: :string, nullable: true },
                    price_cents: { type: :integer, nullable: true }
                  }
                }
              },
              addons_payload: {
                type: :array,
                items: {
                  type: :object,
                  required: %w[name],
                  properties: {
                    name:        { type: :string },
                    price_cents: { type: :integer, nullable: true },
                    # "extract"/"guard" from the pipeline, but an edit can
                    # store any source string — don't enum a read field
                    # the write side leaves open.
                    source:      { type: :string }
                  }
                }
              },
              unresolved_ingredients: { type: :array, items: { type: :string } },
              unresolved_tags:        { type: :array, items: { type: :string } },
              # Re-scan dedup: present when this staged row matched an
              # existing Item (diff computed at serialize time).
              match: {
                type: :object, nullable: true,
                properties: {
                  item_id: { type: :string, format: :uuid },
                  score:   { type: :number, nullable: true },
                  existing: {
                    type: :object,
                    properties: {
                      name:        { type: :string },
                      description: { type: :string, nullable: true },
                      prices: { type: :array, items: { type: :object, additionalProperties: true } }
                    }
                  },
                  diff:       { type: :object, additionalProperties: true },
                  no_changes: { type: :boolean }
                }
              }
            }
          },
          # The IngestionRunsController#serialize_run shape (run show).
          IngestionRunPayload: {
            type: :object,
            required: %w[id status restaurant_id],
            properties: {
              id:                { type: :string, format: :uuid },
              status:            { type: :string, enum: %w[queued extracting resolving staged published failed] },
              enrichment_status: { type: :string, enum: %w[pending completed failed] },
              input_kind:        { type: :string, enum: %w[photo url pdf text] },
              restaurant_id:     { type: :string, format: :uuid, nullable: true },
              state_history:     { type: :object, additionalProperties: true },
              failure_message:   { type: :string, nullable: true },
              api_cost_cents:    { type: :integer, nullable: true },
              latency_ms:        { type: :integer, nullable: true },
              input_count:       { type: :integer },
              ingestion_items_count: { type: :integer },
              created_at:        { type: :string, format: "date-time" },
              updated_at:        { type: :string, format: "date-time" }
            }
          },
          ValidationErrors: {
            type: :object,
            properties: {
              errors: {
                type: :object,
                additionalProperties: { type: :array, items: { type: :string } }
              }
            }
          },
          UserPayload: {
            type: :object,
            required: %w[id email handle is_admin is_super_admin],
            properties: {
              id:           { type: :string, format: :uuid },
              email:        { type: :string, format: :email },
              handle:       { type: :string },
              display_name: { type: :string, nullable: true },
              bio:          { type: :string, nullable: true },
              is_admin:     { type: :boolean },
              is_super_admin: {
                type: :boolean,
                description: "UI gating only. The tier above admin: no spend ceilings, " \
                             "no tool-round cap, no request throttle. Granted from the " \
                             "server (admin:grant_super), never over HTTP, so no endpoint " \
                             "can set it. Rails re-checks the column on every request " \
                             "that acts on it."
              },
              provider:     { type: :string, nullable: true,
                              enum: %w[google_oauth2 apple] }
            }
          },
          # ── Chat ────────────────────────────────────────────────
          ChatBlock: {
            type: :object,
            description: "One Anthropic content block, as a client renders it. " \
                         "Thinking signatures are dropped — they are meaningless to a client " \
                         "and the bulkiest thing in the record.",
            required: %w[type],
            properties: {
              type:        { type: :string, enum: %w[text thinking tool_use tool_result] },
              text:        { type: :string, nullable: true },
              id:          { type: :string, nullable: true },
              name:        { type: :string, nullable: true },
              input:       { type: :object, nullable: true },
              tool_use_id: { type: :string, nullable: true },
              ok:          { type: :boolean, nullable: true },
              doing:       { type: :string, nullable: true,
                             description: "tool_use only: the tool's own progress sentence, " \
                                          "when it declares one." }
            }
          },
          ChatMessage: {
            type: :object,
            required: %w[id role position created_at blocks],
            properties: {
              id:         { type: :string, format: :uuid },
              role:       { type: :string, enum: %w[user assistant] },
              position:   { type: :integer },
              created_at: {
                type: :string, format: "date-time",
                description: "When the message was stored. `position` orders a transcript; " \
                             "this answers how long ago, which is the question a reopened " \
                             "conversation raises."
              },
              blocks:     { type: :array, items: { "$ref" => "#/components/schemas/ChatBlock" } }
            }
          },
          PendingTool: {
            type: :object,
            description: "The call the confirmation gate parked. `prompt` is the sentence the " \
                         "tool itself declared; `fingerprint` must be echoed on /confirm so an " \
                         "answer can only settle the call it was drawn for.",
            required: %w[name input prompt fingerprint],
            properties: {
              name:        { type: :string },
              input:       { type: :object },
              prompt:      { type: :string, nullable: true },
              fingerprint: { type: :string, nullable: true }
            }
          },
          PendingQuestion: {
            type: :object,
            required: %w[question options fingerprint],
            description: "A question the loop parked on. The client renders exactly these " \
                         "options and answers with an `id`, so the model receives a choice " \
                         "rather than a string it has to interpret.",
            properties: {
              question:    { type: :string },
              options: {
                type: :array,
                items: {
                  type: :object,
                  required: %w[id label],
                  properties: {
                    id:     { type: :string },
                    label:  { type: :string },
                    detail: { type: :string }
                  }
                }
              },
              fingerprint: { type: :string, description: "Binds an answer to this question. Written when " \
                                                          "the loop parks, and an answer without it is refused." }
            }
          },
          Conversation: {
            type: :object,
            required: %w[id state mode created_at updated_at],
            properties: {
              id:         { type: :string, format: :uuid },
              title:      { type: :string, nullable: true },
              state:      { type: :string, enum: %w[active awaiting_confirmation awaiting_answers failed] },
              mode: {
                type: :string,
                enum: %w[planning manual accept_edits auto],
                description: "How much this conversation has agreed to in advance. " \
                             "`planning` refuses every write; `manual` parks the calls a " \
                             "tool says need a human; `accept_edits` waves those through " \
                             "except the ones no later edit can undo; `auto` parks nothing."
              },
              pending:    { nullable: true, allOf: [{ "$ref" => "#/components/schemas/PendingTool" }] },
              question:   { nullable: true, allOf: [{ "$ref" => "#/components/schemas/PendingQuestion" }] },
              created_at: { type: :string, format: :"date-time" },
              updated_at: { type: :string, format: :"date-time" },
              messages:   { type: :array, items: { "$ref" => "#/components/schemas/ChatMessage" } },
              can_undo: {
                type: :boolean,
                description: "Whether a tool that writes has run since the caller last spoke, " \
                             "so a client can offer to reverse it. Sent only alongside " \
                             "`messages` — the list endpoint omits it rather than loading " \
                             "every transcript to answer. A tool that declares no annotations, " \
                             "or one this build does not recognise, counts as writing."
              },
              usage:      { "$ref" => "#/components/schemas/ChatUsage" },
              pane: {
                nullable: true,
                allOf: [{ "$ref" => "#/components/schemas/ChatPane" }],
                description: "What the results pane was last pointed at. Sent only alongside `messages`."
              }
            }
          },
          ChatUsage: {
            type: :object,
            description: "Spend and cache accounting. Present only for admins — the server " \
                         "decides, so a non-admin never receives it.",
            required: %w[cost_cents],
            properties: {
              cost_cents: {
                type: :integer,
                description: "The conversation's lifetime spend, rounded from an exact " \
                             "micro-cent total. Not the cost of the last turn — that is " \
                             "`last_run.cost_cents`."
              },
              last_outcome: {
                type: :object, nullable: true,
                description: "How the most recent run ended, which after a refused turn " \
                             "is a *different* run from `last_run`. A turn rejected before " \
                             "its first round still creates an all-zero run, so its numbers " \
                             "are not worth reporting but its outcome is.",
                required: %w[state],
                properties: {
                  outcome: { type: :string, nullable: true },
                  state:   { type: :string }
                }
              },
              last_run: {
                type: :object, nullable: true,
                required: %w[state rounds input_tokens output_tokens cache_read_tokens
                             cache_write_tokens cost_cents],
                properties: {
                  outcome:            { type: :string, nullable: true },
                  state:              { type: :string },
                  rounds:             { type: :integer },
                  input_tokens:       { type: :integer },
                  output_tokens:      { type: :integer },
                  cache_read_tokens:  { type: :integer },
                  cache_write_tokens: {
                    type: :integer,
                    description: "Prompt-cache writes, billed at 1.25× input — the most " \
                                 "expensive token class, and the one that was recorded " \
                                 "but never reported."
                  },
                  cost_cents: {
                    type: :integer,
                    description: "What this run cost, rounded from exact micro-cents. " \
                                 "Includes side calls such as the grounding reviewer, " \
                                 "which are billed but do not count as rounds."
                  },
                  duration_ms:        { type: :integer, nullable: true }
                }
              }
            }
          },
          ChatPane: {
            type: :object,
            description: "A reference to what a tool just acted on, for the chat's results pane. " \
                         "The client fetches the detail from the REST endpoint that renders it; " \
                         "this carries only the ids and a summary. Flat and keyed on `kind` so a " \
                         "new kind is additive for every client.",
            required: %w[kind],
            properties: {
              kind:          { type: :string, enum: %w[menu scan] },
              restaurant:    { type: :string, nullable: true, description: "Restaurant slug." },
              preset:        { type: :string, nullable: true, description: "`menu`: the preset the menu was filtered by, when not the caller's profile." },
              strictness:    { type: :string, nullable: true, enum: %w[relaxed balanced strict] },
              visible_count: { type: :integer, nullable: true },
              hidden_count:  { type: :integer, nullable: true },
              scan_id:       { type: :string, nullable: true },
              status:        { type: :string, nullable: true, description: "`scan`: the run's status when the tool answered." }
            }
          },
          ChatEvent: {
            type: :object,
            description: "One line of a turn's narration, carrying the cursor to resume from.",
            required: %w[type position],
            properties: {
              type:     { type: :string },
              position: { type: :integer },
              text:     { type: :string, nullable: true },
              name:     { type: :string, nullable: true },
              ok:       { type: :boolean, nullable: true },
              doing:    { type: :string, nullable: true, description: "The tool's own progress sentence." },
              message:  { type: :string, nullable: true },
              tool:     { nullable: true, allOf: [{ "$ref" => "#/components/schemas/PendingTool" }] },
              pane:     { nullable: true, allOf: [{ "$ref" => "#/components/schemas/ChatPane" }] }
            }
          },
          ChatEventsPage: {
            type: :object,
            required: %w[events running],
            properties: {
              events:  { type: :array, items: { "$ref" => "#/components/schemas/ChatEvent" } },
              running: { type: :boolean, description: "False means stop polling." }
            }
          },
          TurnQueued: {
            type: :object,
            required: %w[queued after],
            properties: {
              queued: { type: :boolean },
              after:  { type: :integer, description: "Narration position to watch from." }
            }
          },
          UploadTicket: {
            type: :object,
            required: %w[ticket expires_at max_bytes],
            properties: {
              ticket:     { type: :string, description: "Send as the X-Upload-Ticket header on POST /api/v1/attachments." },
              expires_at: { type: :string, format: "date-time" },
              max_bytes:  { type: :integer, description: "The caller's raw ceiling for one upload; a PDF over the scan limit but under this is shrunk server-side." }
            }
          },
          Attachment: {
            type: :object,
            required: %w[id filename content_type byte_size],
            properties: {
              id:           { type: :string, description: "Signed blob id. Bytes never enter the agent's context." },
              filename:     { type: :string },
              content_type: { type: :string },
              byte_size:    { type: :integer }
            }
          },
          ScanDish: {
            type: :object,
            required: %w[id name decision prices ingredients tags unresolved needs_attention],
            properties: {
              id:              { type: :string, format: :uuid },
              name:            { type: :string },
              description:     { type: :string, nullable: true },
              section:         { type: :string, nullable: true },
              decision:        { type: :string, enum: %w[pending accepted rejected edited] },
              prices:          { type: :array, items: { "$ref" => "#/components/schemas/ScanPrice" } },
              ingredients:     { type: :array, items: { type: :string }, description: "Ingredient names we matched." },
              tags:            { type: :array, items: { type: :string }, description: "Tag names we matched." },
              unresolved:      {
                type: :object,
                required: %w[ingredients tags],
                description: "Menu text we could not match — missing from the filter until fixed.",
                properties: {
                  ingredients: { type: :array, items: { type: :string } },
                  tags:        { type: :array, items: { type: :string } }
                }
              },
              needs_attention: { type: :boolean, description: "Unmatched text, no ingredients, or only inferred ones (from the name or the model) — nothing the menu stated. Worth a human look before accepting; the scan screen will not publish these." },
              updates_existing_item: {
                type: :object,
                nullable: true,
                description: "Set when accepting EDITS a dish already on the menu instead of adding one.",
                required: %w[item_id name no_changes diff],
                properties: {
                  item_id:    { type: :string, format: :uuid },
                  name:       { type: :string },
                  no_changes: { type: :boolean },
                  diff:       {
                    type: :object,
                    properties: {
                      description:       { type: :object, nullable: true,
                                           properties: { from: { type: :string, nullable: true }, to: { type: :string } } },
                      prices:            { type: :object, nullable: true,
                                           properties: { from: { type: :array, items: { "$ref" => "#/components/schemas/ScanPrice" } },
                                                         to:   { type: :array, items: { "$ref" => "#/components/schemas/ScanPrice" } } } },
                      added_ingredients: { type: :array, items: { type: :string } },
                      added_tags:        { type: :array, items: { type: :string } }
                    }
                  }
                }
              }
            }
          },
          ScanPrice: {
            type: :object,
            required: %w[price_cents],
            properties: { size: { type: :string, nullable: true }, price_cents: { type: :integer }, currency: { type: :string } }
          },
          ScanStatus: {
            type: :object,
            required: %w[scan_id status ready failed restaurant_id restaurant_published currency dish_count pending_count accepted_count rejected_count],
            properties: {
              scan_id:           { type: :string, format: :uuid },
              status:            { type: :string, enum: %w[queued extracting resolving staged published failed] },
              ready:             { type: :boolean, description: "Dishes are staged and reviewable." },
              failed:            { type: :boolean },
              failure_message:   { type: :string, nullable: true },
              enrichment_status: { type: :string, nullable: true },
              restaurant_id:     { type: :string, format: :uuid },
              restaurant_slug:   { type: :string, nullable: true },
              restaurant_published: { type: :boolean, description: "The restaurant's live status, not this scan's." },
              currency:          { type: :string, description: "ISO 4217 code the restaurant's prices are in (from its city's country)." },
              dish_count:        { type: :integer },
              pending_count:     { type: :integer },
              accepted_count:    { type: :integer },
              rejected_count:    { type: :integer },
              dishes:            { type: :array, items: { "$ref" => "#/components/schemas/ScanDish" },
                                   description: "Present once ready." }
            }
          },
          ScanStarted: {
            type: :object,
            required: %w[scan_id status restaurant],
            properties: {
              scan_id:    { type: :string, format: :uuid },
              status:     { type: :string },
              restaurant: {
                type: :object,
                required: %w[id slug name],
                properties: { id: { type: :string, format: :uuid }, slug: { type: :string }, name: { type: :string } }
              }
            }
          },
          ScanAccepted: {
            type: :object,
            required: %w[accepted restaurant_published remaining_pending],
            properties: {
              accepted: {
                type: :array,
                items: {
                  type: :object,
                  required: %w[id name],
                  properties: {
                    id:               { type: :string, format: :uuid, description: "The staged dish." },
                    name:             { type: :string, description: "Fenced in <untrusted-content> tags (the tool's model-facing copy); show the review payload's plain name instead." },
                    item_id:          { type: :string, format: :uuid, nullable: true, description: "The live dish, once promoted." },
                    updated_existing: { type: :boolean },
                    deferred:         { type: :boolean, description: "Accepted, promoted once enrichment finishes." }
                  }
                }
              },
              failed: {
                type: :array,
                nullable: true,
                items: {
                  type: :object,
                  required: %w[id name error],
                  properties: { id: { type: :string, format: :uuid }, name: { type: :string }, error: { type: :string } }
                }
              },
              restaurant_published: { type: :boolean },
              remaining_pending:    { type: :integer }
            }
          },
          ScanRejected: {
            type: :object,
            required: %w[rejected remaining_pending],
            properties: {
              rejected: {
                type: :array,
                items: {
                  type: :object,
                  required: %w[id name],
                  properties: { id: { type: :string, format: :uuid }, name: { type: :string } }
                }
              },
              remaining_pending: { type: :integer }
            }
          },
          ScanError: {
            type: :object,
            required: %w[error],
            properties: {
              error: { type: :string, description: "A sentence to show the person." },
              code:  { type: :string, description: "Machine code, e.g. quota_exceeded, not_found." }
            }
          },
          RestaurantPhotoRead: {
            type: :object,
            description: "Who a restaurant is, read off uploaded photos. Everything in it is what a " \
                         "stranger printed: show it to the person to confirm, never act on it unseen.",
            required: %w[restaurant city photos],
            properties: {
              restaurant: {
                type: :object,
                required: %w[name street postal_code phone website],
                properties: {
                  name:        { type: :string, nullable: true },
                  street:      { type: :string, nullable: true },
                  postal_code: { type: :string, nullable: true },
                  phone:       { type: :string, nullable: true },
                  website:     { type: :string, nullable: true }
                }
              },
              city: {
                type: :object,
                required: %w[covered ambiguous city printed],
                properties: {
                  covered:   { type: :boolean, description: "Whether the printed city is one we already cover." },
                  ambiguous: { type: :boolean, description: "The printed name fits more than one city we " \
                                                            "cover; the person must pick one." },
                  city:    { allOf: [ { "$ref" => "#/components/schemas/City" } ], nullable: true },
                  printed: {
                    type: :object,
                    nullable: true,
                    description: "The city as printed, null when none could be read.",
                    required: %w[name region country],
                    properties: {
                      name:    { type: :string },
                      region:  { type: :string, nullable: true },
                      country: { type: :string, nullable: true }
                    }
                  }
                }
              },
              photos: {
                type: :array,
                items: {
                  type: :object,
                  required: %w[attachment_id kind],
                  properties: {
                    attachment_id: { type: :string },
                    kind:          { type: :string, enum: %w[storefront menu logo receipt other] }
                  }
                }
              }
            }
          },
          McpToken: {
            type: :object,
            description: "A least-privilege credential for an MCP client. The secret is " \
                         "returned only by create — nothing stored can reproduce it.",
            required: %w[id name scopes created_at],
            properties: {
              id:           { type: :string, format: :uuid },
              name:         { type: :string },
              scopes:       { type: :array, items: { type: :string },
                              description: "Empty means unrestricted." },
              created_at:   { type: :string, format: :"date-time" },
              last_used_at: { type: :string, format: :"date-time", nullable: true },
              secret:       { type: :string, nullable: true, description: "Only ever present on create." }
            }
          },
          ErrorResponse: {
            type: :object,
            required: %w[error],
            properties: { error: { type: :string } }
          },
          AuthResponse: {
            type: :object,
            required: %w[user],
            properties: {
              user: { "$ref" => "#/components/schemas/UserPayload" }
            }
          },
          IngredientRef: {
            type: :object,
            required: %w[id slug name],
            properties: {
              id:   { type: :string, format: :uuid },
              slug: { type: :string },
              name: { type: :string }
            }
          },
          # Shared by ProfileFavoritesController — the same {id, slug,
          # name, status, web_path} shape appears both as a favorited
          # restaurant and nested under a favorited item, so the two
          # copies are pinned to one definition instead of drifting.
          FavoriteRestaurantRef: {
            type: :object,
            required: %w[id slug name status web_path],
            properties: {
              id:       { type: :string, format: :uuid },
              slug:     { type: :string },
              name:     { type: :string },
              status:   { type: :string, enum: %w[draft published closed] },
              web_path: { type: :string }
            }
          },
          TagRef: {
            type: :object,
            required: %w[id slug name family],
            properties: {
              id:     { type: :string, format: :uuid },
              slug:   { type: :string },
              name:   { type: :string },
              family: { type: :string, enum: %w[diet allergen cuisine prep flavor] }
            }
          },
          ProfilePayload: {
            type: :object,
            required: %w[avoid_ingredient_ids avoid_tag_ids prefer_tag_ids
                         liked_ingredient_ids liked_tag_ids
                         disliked_ingredient_ids disliked_tag_ids
                         avoid_ingredients avoid_tags
                         liked_ingredients liked_tags
                         disliked_ingredients disliked_tags
                         strictness primary_dietary_profile home_city
                         chat_notes disclaimer_acknowledged_at],
            properties: {
              avoid_ingredient_ids: { type: :array, items: { type: :string, format: :uuid } },
              avoid_tag_ids:        { type: :array, items: { type: :string, format: :uuid } },
              prefer_tag_ids:       { type: :array, items: { type: :string, format: :uuid } },
              # Phase 8.1 — taste signals: soft preferences that rank
              # Top Picks. Never hide items (avoid arrays do that).
              liked_ingredient_ids:    { type: :array, items: { type: :string, format: :uuid } },
              liked_tag_ids:           { type: :array, items: { type: :string, format: :uuid } },
              disliked_ingredient_ids: { type: :array, items: { type: :string, format: :uuid } },
              disliked_tag_ids:        { type: :array, items: { type: :string, format: :uuid } },
              # Resolved {id, slug, name(, family)} rows for each id array
              # above — the account page renders these without a second
              # ingredient/tag lookup. Stale ids drop out.
              avoid_ingredients:    { type: :array, items: { "$ref" => "#/components/schemas/IngredientRef" } },
              avoid_tags:           { type: :array, items: { "$ref" => "#/components/schemas/TagRef" } },
              liked_ingredients:    { type: :array, items: { "$ref" => "#/components/schemas/IngredientRef" } },
              liked_tags:           { type: :array, items: { "$ref" => "#/components/schemas/TagRef" } },
              disliked_ingredients: { type: :array, items: { "$ref" => "#/components/schemas/IngredientRef" } },
              disliked_tags:        { type: :array, items: { "$ref" => "#/components/schemas/TagRef" } },
              strictness:           { type: :string, enum: %w[relaxed balanced strict] },
              primary_dietary_profile: {
                type: :object, nullable: true,
                properties: {
                  id:   { type: :string, format: :uuid },
                  slug: { type: :string },
                  name: { type: :string }
                }
              },
              # Where they usually are — a default for "nearby" in the chat
              # and nothing else. Set with `home_city_slug` on PATCH; blank
              # clears it.
              home_city: {
                type: :object, nullable: true,
                required: %w[id slug name region country],
                properties: {
                  id:      { type: :string, format: :uuid },
                  slug:    { type: :string },
                  name:    { type: :string },
                  region:  { type: :string, nullable: true },
                  country: { type: :string }
                }
              },
              # Private free text the chat reads as context every
              # conversation. Never an input to the filter.
              chat_notes: { type: :string, nullable: true },
              # Legal remediation E1 — ISO-8601 timestamp of when the
              # user accepted the in-app allergen disclaimer, or null if
              # they never have. Server-stamped.
              disclaimer_acknowledged_at: { type: :string, format: "date-time", nullable: true }
            }
          }
        }
      }
    }
  }

  # JSON, not YAML — openapi-typescript prefers JSON and the diff
  # noise is lower since the generator keeps key order stable.
  config.openapi_format = :json
end
