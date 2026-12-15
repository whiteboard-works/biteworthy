require "swagger_helper"

RSpec.describe "restaurants/items", type: :request do
  # One ingredient/tag association with its provenance — the same row the
  # `explain_item` MCP tool emits. `confidence` + `source` are the
  # honest-disclosure columns; the dish page renders them verbatim.
  # Scoped to the example group rather than a bare ::Object constant.
  association_row_schema = {
    type: :object,
    required: %w[slug name confidence source],
    properties: {
      slug:       { type: :string, nullable: true },
      name:       { type: :string, nullable: true },
      confidence: { type: :string, enum: %w[confirmed suggested inferred] },
      source:     { type: :string, enum: %w[human ai owner match derived ingredient_derived] }
    }
  }.freeze
  # `id` is a diner id, or "me" for the caller.
  diner_label_schema = {
    type: :object,
    required: %w[id name],
    properties: {
      id:   { type: :string },
      name: { type: :string }
    }
  }.freeze

  path "/api/v1/restaurants/{restaurant_id}/items" do
    parameter name: :restaurant_id, in: :path, type: :string, format: :uuid,
              description: "Published restaurant id"
    parameter name: :profile, in: :query, type: :string, required: false,
              description: "DietaryProfile slug whose avoid lists to apply — on top of a " \
                           "signed-in caller's own avoids, never instead of them"
    parameter name: :strictness, in: :query, type: :string, required: false,
              schema: { type: :string, enum: %w[relaxed balanced strict] },
              description: "Override the strictness from profile/user"
    parameter name: :profile_token, in: :query, type: :string, required: false,
              description: "A share token minted by `encodeProfileToken`, carrying " \
                           "the sharer's avoid lists and strictness. Takes precedence " \
                           "over `profile`; a signed-in caller's own avoids are added on " \
                           "top, never dropped. " \
                           "Refused with 422 when it is malformed, expired, or refers " \
                           "to an ingredient or tag that no longer exists — the last " \
                           "because the response would otherwise be labelled " \
                           "`source: \"profile_token\"` over a menu nothing was " \
                           "filtered out of."
    parameter name: :diners, in: :query, type: :string, required: false,
              description: "Who the menu is for: comma-separated diner ids from " \
                           "`/api/v1/profile/diners`, with `me` for the caller. The avoid " \
                           "lists of everyone named are combined and the strictest setting " \
                           "applies (`strictness` can raise it, not lower it); leaving out " \
                           "`me` leaves out the caller's own avoids and taste ranking. " \
                           "Signed-in only (401 otherwise); 404 when an id is not one of " \
                           "the caller's diners, rather than filtering without them."

    {
      liked_ingredient_ids:    "ingredients the caller likes",
      liked_tag_ids:           "tags (cuisines, flavours) the caller likes",
      disliked_ingredient_ids: "ingredients the caller dislikes",
      disliked_tag_ids:        "tags (cuisines, flavours) the caller dislikes"
    }.each do |taste_param, what|
      parameter name: taste_param, in: :query, type: :string, required: false,
                description: "Anonymous callers only: comma-separated ids (at most 50) of #{what}. " \
                             "They rank the menu and never hide a dish; an id covers everything " \
                             "under it in the taxonomy. Ignored when signed in, where the saved " \
                             "profile's taste is used."
    end

    get("List published items at this restaurant with per-item filter status") do
      tags "Restaurants"
      produces "application/json"
      security [{}, { bearerAuth: [] }]

      response(200, "items + per-item status (visible | hidden) + reasons[]") do
        schema type: :object,
               required: %w[restaurant_id filter items],
               properties: {
                 restaurant_id: { type: :string, format: :uuid },
                 filter: {
                   type: :object,
                   properties: {
                     source:               { type: :string, enum: %w[none preset user_profile profile_token diners] },
                     preset_slug:          { type: :string, nullable: true },
                     strictness:           { type: :string, enum: %w[relaxed balanced strict] },
                     avoid_ingredient_ids: { type: :array, items: { type: :string, format: :uuid } },
                     avoid_tag_ids:        { type: :array, items: { type: :string, format: :uuid } },
                     diners: {
                       type: :array,
                       description: "Who the menu was filtered for; empty unless `diners` was sent",
                       items: diner_label_schema
                     }
                   }
                 },
                 items: {
                   type: :array,
                   items: {
                     type: :object,
                     required: %w[id restaurant_id name confidence ingredient_ids tag_ids status reasons],
                     properties: {
                       id:             { type: :string, format: :uuid },
                       restaurant_id:  { type: :string, format: :uuid },
                       name:           { type: :string },
                       description:    { type: :string, nullable: true },
                       confidence:     { type: :string, enum: %w[confirmed suggested inferred] },
                       ingredient_ids: { type: :array, items: { type: :string, format: :uuid } },
                       tag_ids:        { type: :array, items: { type: :string, format: :uuid } },
                       position:       { type: :integer, description: "Dish order within its menu section" },
                       status:         { type: :string, enum: %w[visible hidden] },
                       reasons: {
                         type: :array,
                         items: {
                           type: :object,
                           required: %w[kind],
                           properties: {
                             kind:              { type: :string, enum: %w[avoid_ingredient avoid_tag unconfirmed_strict] },
                             ingredient_id:     { type: :string, format: :uuid },
                             ingredient_name:   { type: :string, nullable: true },
                             ingredient_family: { type: :string, nullable: true },
                             tag_id:            { type: :string, format: :uuid },
                             tag_name:          { type: :string, nullable: true },
                             tag_family:        { type: :string, nullable: true },
                             confidence:        { type: :string, enum: %w[confirmed suggested inferred] },
                             diners: {
                               type: :array,
                               description: "Only when `diners` was sent: whose restriction this is. " \
                                            "Empty when it came from the preset, share link, or " \
                                            "`strictness` param instead.",
                               items: diner_label_schema
                             }
                           }
                         }
                       },
                       # Phase 8.2 — taste ranks, never hides. Null /
                       # empty unless the signed-in caller's profile
                       # carries taste signals, or an anonymous caller
                       # sent the taste params.
                       taste_score: { type: :number, nullable: true },
                       # What the dish has that the caller dislikes. It
                       # lowers the score and is named; it never hides.
                       taste_dislikes: {
                         type: :array,
                         items: {
                           type: :object,
                           required: %w[kind],
                           properties: {
                             kind:            { type: :string, enum: %w[disliked_tag disliked_ingredient] },
                             tag_id:          { type: :string, format: :uuid },
                             tag_name:        { type: :string, nullable: true },
                             ingredient_id:   { type: :string, format: :uuid },
                             ingredient_name: { type: :string, nullable: true }
                           }
                         }
                       },
                       taste_reasons: {
                         type: :array,
                         items: {
                           type: :object,
                           required: %w[kind],
                           properties: {
                             kind:            { type: :string, enum: %w[liked_tag liked_ingredient] },
                             tag_id:          { type: :string, format: :uuid },
                             tag_name:        { type: :string, nullable: true },
                             ingredient_id:   { type: :string, format: :uuid },
                             ingredient_name: { type: :string, nullable: true }
                           }
                         }
                       }
                     }
                   }
                 }
               }

        let(:restaurant_id) { create(:restaurant, :published).id }
        let(:profile)       { nil }
        let(:strictness)    { nil }
        run_test!
      end

      response(401, "`diners` sent without signing in") do
        schema "$ref" => "#/components/schemas/Error"
        let(:restaurant_id) { create(:restaurant, :published).id }
        let(:profile)       { nil }
        let(:strictness)    { nil }
        let(:diners)        { "me" }
        run_test!
      end

      response(404, "restaurant not found, not published, or unknown profile slug") do
        let(:restaurant_id) { "00000000-0000-0000-0000-000000000000" }
        let(:profile)       { nil }
        let(:strictness)    { nil }
        let(:profile_token) { nil }
        run_test!
      end

      # A share link is a claim that the menu below it is filtered. When
      # the token cannot support that claim the endpoint refuses rather
      # than serving an unfiltered menu under a filtered label.
      response(422, "profile_token malformed, expired, or naming ids that no longer exist") do
        schema "$ref" => "#/components/schemas/Error"
        let(:restaurant)    { create(:restaurant, :published) }
        let(:restaurant_id) { restaurant.id }
        let(:profile)       { nil }
        let(:strictness)    { nil }
        let(:profile_token) do
          ProfileToken.encode(avoid_ingredient_ids: [ SecureRandom.uuid ],
                              avoid_tag_ids: [], strictness: "balanced")
        end
        run_test!
      end
    end
  end

  path "/api/v1/restaurants/{restaurant_id}/items/{id}" do
    parameter name: :restaurant_id, in: :path, type: :string,
              description: "Published restaurant id or slug"
    parameter name: :id, in: :path, type: :string, format: :uuid,
              description: "Published item id"
    parameter name: :profile, in: :query, type: :string, required: false,
              description: "DietaryProfile slug whose avoid lists to apply — on top of a " \
                           "signed-in caller's own avoids, never instead of them"
    parameter name: :profile_token, in: :query, type: :string, required: false,
              description: "A share token (see the list endpoint). A signed-in caller's " \
                           "own avoids are added on top, never dropped."
    parameter name: :diners, in: :query, type: :string, required: false,
              description: "Who the menu is for: comma-separated diner ids from " \
                           "`/api/v1/profile/diners`, with `me` for the caller. The avoid " \
                           "lists of everyone named are combined and the strictest setting " \
                           "applies (`strictness` can raise it, not lower it); leaving out " \
                           "`me` leaves out the caller's own avoids and taste ranking. " \
                           "Signed-in only (401 otherwise); 404 when an id is not one of " \
                           "the caller's diners, rather than filtering without them."

    get("Show one published dish with detected ingredients/tags + provenance") do
      tags "Restaurants"
      produces "application/json"
      security [{}, { bearerAuth: [] }]

      response(200, "the dish, its filter verdict, and every association with confidence + source") do
        schema type: :object,
               required: %w[id restaurant_id name confidence ingredient_ids tag_ids
                            status reasons detected_ingredients detected_tags favorited],
               properties: {
                 id:             { type: :string, format: :uuid },
                 restaurant_id:  { type: :string, format: :uuid },
                 name:           { type: :string },
                 description:    { type: :string, nullable: true },
                 confidence:     { type: :string, enum: %w[confirmed suggested inferred] },
                 ingredient_ids: { type: :array, items: { type: :string, format: :uuid } },
                 tag_ids:        { type: :array, items: { type: :string, format: :uuid } },
                 menu_section_id:   { type: :string, format: :uuid, nullable: true },
                 menu_section_name: { type: :string, nullable: true },
                 menu_section_position: { type: :integer, nullable: true },
                 position:       { type: :integer, description: "Dish order within its menu section" },
                 status:         { type: :string, enum: %w[visible hidden] },
                 # Full per-kind reason shape documented on the index
                 # endpoint above; kept generic here to avoid a drifting
                 # second copy.
                 reasons:        { type: :array, items: { type: :object } },
                 overridden_by_user: { type: :boolean },
                 reviews_count:  { type: :integer },
                 photo_url:      { type: :string, nullable: true },
                 photo_credit:   {
                   type: :object,
                   nullable: true,
                   required: %w[display_name],
                   properties: {
                     display_name: { type: :string }
                   }
                 },
                 taste_score:    { type: :number, nullable: true },
                 taste_reasons:  { type: :array, items: { type: :object } },
                 # Shared with the list serializer; the detail is not scored, so always empty.
                 taste_dislikes: { type: :array, items: { type: :object } },
                 favorited:      { type: :boolean },
                 detected_ingredients: {
                   type: :array,
                   items: association_row_schema.merge(
                     required: association_row_schema[:required] + %w[allergen],
                     properties: association_row_schema[:properties].merge(
                       allergen: { type: :boolean }
                     )
                   )
                 },
                 detected_tags: { type: :array, items: association_row_schema }
               }

        let(:restaurant) { create(:restaurant, :published) }
        let(:restaurant_id) { restaurant.id }
        # The item carries real join rows — an empty detected_* array
        # would validate the row schema vacuously (Rule 7).
        let(:id) do
          item = create(:item, :published, restaurant: restaurant)
          ItemIngredient.create!(item: item, ingredient: create(:ingredient),
                                 confidence: "inferred", source: "ai")
          ItemTag.create!(item: item, tag: create(:tag),
                          confidence: "confirmed", source: "human")
          item.id
        end
        let(:profile) { nil }
        let(:profile_token) { nil }
        run_test!
      end

      response(422, "profile_token malformed, expired, or naming ids that no longer exist") do
        schema "$ref" => "#/components/schemas/Error"
        let(:restaurant)    { create(:restaurant, :published) }
        let(:restaurant_id) { restaurant.id }
        let(:id)            { create(:item, :published, restaurant: restaurant).id }
        let(:profile)       { nil }
        let(:profile_token) do
          ProfileToken.encode(avoid_ingredient_ids: [ SecureRandom.uuid ],
                              avoid_tag_ids: [], strictness: "balanced")
        end
        run_test!
      end

      response(404, "restaurant or item not found / not published") do
        let(:restaurant_id) { "00000000-0000-0000-0000-000000000000" }
        let(:id)            { "00000000-0000-0000-0000-000000000000" }
        let(:profile)       { nil }
        let(:profile_token) { nil }
        run_test!
      end
    end
  end
end
