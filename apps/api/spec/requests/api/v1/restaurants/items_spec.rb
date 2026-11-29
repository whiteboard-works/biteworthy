require "rails_helper"

RSpec.describe "GET /api/v1/restaurants/:id/items", type: :request do
  let(:restaurant) { create(:restaurant, :published) }

  # Build a small but realistic Durango menu: a beef taco (no dairy,
  # no shellfish), a cheese quesadilla (dairy), and a salmon bowl
  # (fish — flagged allergen). Reuses the curated factory data so
  # IDs read like real ingredients.
  let(:beef)   { create(:ingredient, slug: "meat-beef") }
  let(:cheese) { create(:ingredient, slug: "dairy-cheese") }
  let(:salmon) { create(:ingredient, slug: "fish-salmon") }

  let(:vegan_tag)         { create(:tag, slug: "diet-vegan") }
  let(:contains_dairy_tag){ create(:tag, slug: "allergen-contains-dairy") }

  let!(:carne_taco) do
    create(:item, :published, :confirmed,
           restaurant: restaurant, name: "Carne Asada Taco",
           ingredients: [beef], tag_list: [])
  end
  let!(:cheese_quesadilla) do
    create(:item, :published, :confirmed,
           restaurant: restaurant, name: "Cheese Quesadilla",
           ingredients: [cheese], tag_list: [contains_dairy_tag])
  end
  let!(:salmon_bowl) do
    create(:item, :published, :confirmed,
           restaurant: restaurant, name: "Salmon Bowl",
           ingredients: [salmon])
  end

  describe "with no profile (anonymous + no params)" do
    it "returns every published item, all visible" do
      get "/api/v1/restaurants/#{restaurant.id}/items"

      expect(response).to have_http_status(:ok)
      body = response.parsed_body

      expect(body["items"].length).to eq(3)
      expect(body["items"].pluck("status").uniq).to eq(["visible"])
      expect(body["items"].pluck("reasons").flatten).to be_empty

      expect(body["filter"]).to include(
        "source"     => "none",
        "strictness" => "balanced"
      )
    end
  end

  describe "with ?profile=vegan" do
    let!(:vegan_preset) do
      preset = create(:dietary_profile, slug: "vegan")
      create(:dietary_profile_ingredient,
             dietary_profile: preset, ingredient: cheese, rule: "avoid")
      create(:dietary_profile_tag,
             dietary_profile: preset, tag: contains_dairy_tag, rule: "avoid")
      preset
    end

    # A diet link must never make a signed-in user's own avoid disappear:
    # someone avoiding beef who opens the vegan page still sees beef hidden.
    it "adds a signed-in caller's own avoids on top of the preset" do
      user = create(:user)
      user.profile.update!(avoid_ingredient_ids: [ beef.id ])

      get "/api/v1/restaurants/#{restaurant.id}/items?profile=vegan", headers: auth_headers_for(user)

      items = response.parsed_body["items"].index_by { |i| i["name"] }
      expect(items["Carne Asada Taco"]["status"]).to eq("hidden")
      expect(items["Cheese Quesadilla"]["status"]).to eq("hidden")
      expect(items["Salmon Bowl"]["status"]).to eq("visible")
      expect(response.parsed_body["filter"]["source"]).to eq("preset")
    end

    it "hides dairy items with avoid_ingredient + avoid_tag reasons" do
      get "/api/v1/restaurants/#{restaurant.id}/items?profile=vegan"

      expect(response).to have_http_status(:ok)
      body  = response.parsed_body
      items = body["items"].index_by { |i| i["name"] }

      expect(items["Carne Asada Taco"]["status"]).to     eq("visible")
      expect(items["Salmon Bowl"]["status"]).to          eq("visible")
      expect(items["Cheese Quesadilla"]["status"]).to    eq("hidden")

      reason_kinds = items["Cheese Quesadilla"]["reasons"].map { |r| r["kind"] }
      expect(reason_kinds).to contain_exactly("avoid_ingredient", "avoid_tag")

      expect(body["filter"]).to include(
        "source"      => "preset",
        "preset_slug" => "vegan",
        "strictness"  => "balanced"
      )
    end

    it "enriches reasons with the human name + family for the chip (Phase 3.4)" do
      # The factory's `dairy-cheese` slug maps to name=Cheese, path=dairy.cheese.
      # The `allergen-contains-dairy` tag has family=allergen.
      get "/api/v1/restaurants/#{restaurant.id}/items?profile=vegan"

      reasons = response.parsed_body["items"]
                        .find { |i| i["name"] == "Cheese Quesadilla" }["reasons"]
                        .index_by { |r| r["kind"] }

      expect(reasons["avoid_ingredient"]).to include(
        "ingredient_id"     => cheese.id,
        "ingredient_name"   => "Cheese",
        "ingredient_family" => "dairy"
      )
      expect(reasons["avoid_tag"]).to include(
        "tag_id"     => contains_dairy_tag.id,
        "tag_name"   => "Contains Dairy",
        "tag_family" => "allergen"
      )
    end

    it "404s on an unknown profile slug" do
      get "/api/v1/restaurants/#{restaurant.id}/items?profile=no-such-thing"
      expect(response).to have_http_status(:not_found)
    end
  end

  describe "with ?strictness=strict" do
    let!(:suggested_item) do
      # Confidence 'suggested' (not 'confirmed') — should be hidden
      # in strict mode regardless of ingredient/tag avoid lists.
      create(:item, :published,
             restaurant: restaurant, name: "AI-Inferred Quinoa Bowl",
             confidence: "suggested")
    end

    it "hides items whose item-level confidence isn't 'confirmed'" do
      get "/api/v1/restaurants/#{restaurant.id}/items?strictness=strict"

      expect(response).to have_http_status(:ok)
      body  = response.parsed_body
      items = body["items"].index_by { |i| i["name"] }

      expect(items["Carne Asada Taco"]["status"]).to    eq("visible") # confirmed
      expect(items["AI-Inferred Quinoa Bowl"]["status"]).to eq("hidden")
      expect(body["filter"]["strictness"]).to eq("strict")

      reasons = items["AI-Inferred Quinoa Bowl"]["reasons"].map { |r| r["kind"] }
      expect(reasons).to include("unconfirmed_strict")
    end

    it "echoes 'relaxed' on filter.strictness when ?strictness=relaxed (Phase 3.5 toggle)" do
      get "/api/v1/restaurants/#{restaurant.id}/items?strictness=relaxed"
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["filter"]["strictness"]).to eq("relaxed")
    end

    it "ignores garbage values and falls back to balanced (defense-in-depth for the toggle)" do
      get "/api/v1/restaurants/#{restaurant.id}/items?strictness=zomg-not-a-mode"
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["filter"]["strictness"]).to eq("balanced")
    end
  end

  describe "reviews_count payload (Phase 4.4)" do
    let(:reviewer) { create(:user) }

    it "echoes a per-item count and zero when no reviews exist" do
      create(:review, item: cheese_quesadilla, user: reviewer, rating: 5)
      create(:review, item: cheese_quesadilla, user: create(:user), rating: 4)

      get "/api/v1/restaurants/#{restaurant.id}/items"

      items = response.parsed_body["items"].index_by { |i| i["name"] }
      expect(items["Cheese Quesadilla"]["reviews_count"]).to eq(2)
      expect(items["Carne Asada Taco"]["reviews_count"]).to eq(0)
    end

    it "excludes hidden reviews from the count (Phase 4.6)" do
      visible_review = create(:review, item: cheese_quesadilla, user: reviewer, rating: 5)
      hidden_review  = create(:review, item: cheese_quesadilla, user: create(:user), rating: 1)
      hidden_review.hide!(reason: "spam")

      get "/api/v1/restaurants/#{restaurant.id}/items"

      items = response.parsed_body["items"].index_by { |i| i["name"] }
      expect(items["Cheese Quesadilla"]["reviews_count"]).to eq(1)
      expect(visible_review).to be_persisted # not used after this — silence rubocop
    end
  end

  describe "with a signed-in user (no params)" do
    let(:user) { create(:user, password: "password123") }
    let(:headers) do
      token, _ = Warden::JWTAuth::UserEncoder.new.call(user, :user, nil)
      { "Authorization" => "Bearer #{token}" }
    end

    it "uses the user's stored profile" do
      user.profile.update!(avoid_ingredient_ids: [salmon.id])

      get "/api/v1/restaurants/#{restaurant.id}/items", headers: headers

      expect(response).to have_http_status(:ok)
      body  = response.parsed_body
      items = body["items"].index_by { |i| i["name"] }

      expect(items["Salmon Bowl"]["status"]).to eq("hidden")
      expect(body["filter"]["source"]).to        eq("user_profile")
    end

    it "surfaces overridden_by_user=true for items the user marked never-hide (Phase 4.2)" do
      create(:user_item_override, user: user, item: cheese_quesadilla)

      get "/api/v1/restaurants/#{restaurant.id}/items", headers: headers

      items = response.parsed_body["items"].index_by { |i| i["name"] }
      expect(items["Cheese Quesadilla"]["overridden_by_user"]).to be(true)
      expect(items["Carne Asada Taco"]["overridden_by_user"]).to be(false)
    end

    it "always returns overridden_by_user=false anonymously" do
      create(:user_item_override, user: user, item: cheese_quesadilla)

      get "/api/v1/restaurants/#{restaurant.id}/items"

      items = response.parsed_body["items"].index_by { |i| i["name"] }
      expect(items["Cheese Quesadilla"]["overridden_by_user"]).to be(false)
    end
  end

  describe "menu section payload (Phase 3.3)" do
    let(:menu)    { create(:menu, restaurant: restaurant) }
    let(:tacos)   { create(:menu_section, menu: menu, name: "Tacos", position: 0) }
    let(:bowls)   { create(:menu_section, menu: menu, name: "Bowls", position: 1) }

    let!(:sectioned_taco) do
      create(:item, :published, :confirmed,
             restaurant: restaurant, name: "Pollo Taco",
             menu_section: tacos, ingredients: [])
    end
    let!(:sectioned_bowl) do
      create(:item, :published, :confirmed,
             restaurant: restaurant, name: "Veggie Bowl",
             menu_section: bowls, ingredients: [])
    end

    it "exposes menu_section_id + menu_section_name + position on each item" do
      get "/api/v1/restaurants/#{restaurant.id}/items"

      expect(response).to have_http_status(:ok)
      items = response.parsed_body["items"].index_by { |i| i["name"] }

      expect(items["Pollo Taco"]).to include(
        "menu_section_id"   => tacos.id,
        "menu_section_name" => "Tacos",
        "position"          => 0
      )
      expect(items["Veggie Bowl"]).to include(
        "menu_section_id"   => bowls.id,
        "menu_section_name" => "Bowls",
        "position"          => 0
      )
      # Items without a section (the original three) carry nulls.
      expect(items["Carne Asada Taco"]).to include(
        "menu_section_id"   => nil,
        "menu_section_name" => nil,
        "position"          => 0
      )
    end

    it "sorts by section position (nulls last), then item position, then name" do
      sectioned_taco.update!(position: 1)
      create(:item, :published, :confirmed,
             restaurant: restaurant, name: "Al Pastor Taco",
             menu_section: tacos, position: 0, ingredients: [])

      get "/api/v1/restaurants/#{restaurant.id}/items"

      names = response.parsed_body["items"].pluck("name")
      expect(names).to eq([
        "Al Pastor Taco",
        "Pollo Taco",
        "Veggie Bowl",
        "Carne Asada Taco",
        "Cheese Quesadilla",
        "Salmon Bowl"
      ])
    end
  end

  describe "with ?profile_token=… (Phase 3.9 shareable URLs)" do
    let(:token) do
      ProfileToken.encode(
        avoid_ingredient_ids: [cheese.id],
        avoid_tag_ids:        [],
        strictness:           "balanced"
      )
    end

    it "applies the encoded avoid_ingredient_ids" do
      get "/api/v1/restaurants/#{restaurant.id}/items?profile_token=#{token}"

      expect(response).to have_http_status(:ok)
      body  = response.parsed_body
      items = body["items"].index_by { |i| i["name"] }

      expect(items["Cheese Quesadilla"]["status"]).to eq("hidden")
      expect(items["Carne Asada Taco"]["status"]).to  eq("visible")
      expect(body["filter"]["source"]).to eq("profile_token")
    end

    it "lets ?strictness= override what the token encoded" do
      strict_token = ProfileToken.encode(
        avoid_ingredient_ids: [],
        avoid_tag_ids:        [],
        strictness:           "balanced"
      )
      get "/api/v1/restaurants/#{restaurant.id}/items?profile_token=#{strict_token}&strictness=strict"

      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["filter"]["strictness"]).to eq("strict")
    end

    it "422s on a malformed token" do
      get "/api/v1/restaurants/#{restaurant.id}/items?profile_token=not!base64@@@"
      expect(response).to have_http_status(:unprocessable_entity)
      expect(response.parsed_body["error"]).to match(/Invalid profile_token/)
    end

    # The failure a shape check cannot catch. A well-formed UUID naming
    # nothing expands to no subtree and matches no dish, so the menu comes
    # back labelled `source: "profile_token"` — *this is filtered to my
    # profile* — with every dish visible. Someone with an allergy follows
    # a friend's link and is shown the thing they avoid. Refusing beats
    # serving a claim the response cannot keep.
    it "422s rather than serve an unfiltered menu as a filtered one" do
      stale = ProfileToken.encode(
        avoid_ingredient_ids: [SecureRandom.uuid],
        avoid_tag_ids:        [],
        strictness:           "balanced"
      )

      get "/api/v1/restaurants/#{restaurant.id}/items?profile_token=#{stale}"

      expect(response).to have_http_status(:unprocessable_entity)
      expect(response.parsed_body["error"]).to match(/no longer exists/)
    end

    # Postgres matches a uuid by value, so a link carrying uppercase ids
    # has always resolved. The membership check above compares in Ruby,
    # where `pluck` returns the canonical lowercase — so a naive
    # subtraction would refuse a link that works.
    it "still accepts a token whose ids are not in canonical case" do
      shouty = ProfileToken.encode(
        avoid_ingredient_ids: [cheese.id.upcase],
        avoid_tag_ids:        [],
        strictness:           "balanced"
      )

      get "/api/v1/restaurants/#{restaurant.id}/items?profile_token=#{shouty}"

      expect(response).to have_http_status(:ok)
      items = response.parsed_body["items"].index_by { |i| i["name"] }
      expect(items["Cheese Quesadilla"]["status"]).to eq("hidden")
    end

    it "422s on a token with an unsupported schema version" do
      future = Base64.urlsafe_encode64(JSON.generate(v: 99, ai: [], at: [], s: "balanced"), padding: false)
      get "/api/v1/restaurants/#{restaurant.id}/items?profile_token=#{future}"
      expect(response).to have_http_status(:unprocessable_entity)
    end

    it "takes precedence over ?profile=<slug> when both are supplied" do
      preset = create(:dietary_profile, slug: "vegan")
      create(:dietary_profile_ingredient,
             dietary_profile: preset, ingredient: salmon, rule: "avoid")

      # Token avoids cheese, preset would avoid salmon — token wins.
      get "/api/v1/restaurants/#{restaurant.id}/items?profile_token=#{token}&profile=vegan"

      expect(response).to have_http_status(:ok)
      body  = response.parsed_body
      items = body["items"].index_by { |i| i["name"] }
      expect(items["Cheese Quesadilla"]["status"]).to eq("hidden") # token's effect
      expect(items["Salmon Bowl"]["status"]).to       eq("visible") # preset NOT applied
      expect(body["filter"]["source"]).to eq("profile_token")
    end
  end

  describe "with ?diners=… (who's eating)" do
    let(:user)    { create(:user) }
    let(:headers) { auth_headers_for(user) }
    let!(:kid)    { create(:diner, user: user, name: "Max", avoid_ingredient_ids: [salmon.id]) }

    it "filters for the picked diner and says whose restriction hid the dish" do
      get "/api/v1/restaurants/#{restaurant.id}/items", params: { diners: kid.id }, headers: headers

      expect(response).to have_http_status(:ok)
      body = response.parsed_body
      bowl = body["items"].find { |i| i["name"] == "Salmon Bowl" }

      expect(body["filter"]).to include("source" => "diners",
                                        "diners" => [{ "id" => kid.id, "name" => "Max" }])
      expect(bowl["status"]).to eq("hidden")
      expect(bowl["reasons"].first["diners"]).to eq([{ "id" => kid.id, "name" => "Max" }])
    end

    # An expired session must not turn a menu filtered for a child into an
    # unfiltered one under the same switcher.
    it "401s anonymously instead of serving the menu unfiltered" do
      get "/api/v1/restaurants/#{restaurant.id}/items", params: { diners: kid.id }

      expect(response).to have_http_status(:unauthorized)
    end

    it "404s on a diner that is gone instead of dropping them from the filter" do
      get "/api/v1/restaurants/#{restaurant.id}/items",
          params: { diners: "me,#{SecureRandom.uuid}" }, headers: headers

      expect(response).to have_http_status(:not_found)
    end

    # The client promotes an overridden dish back into the visible list.
    # "Never hide" was the caller's call about their own restriction, not
    # a child's allergy.
    it "does not apply the caller's never-hide overrides to someone else's menu" do
      create(:user_item_override, user: user, item: salmon_bowl)
      bowl = ->(diners) do
        get "/api/v1/restaurants/#{restaurant.id}/items", params: { diners: diners }, headers: headers
        response.parsed_body["items"].find { |i| i["name"] == "Salmon Bowl" }
      end

      expect(bowl.call("me")["overridden_by_user"]).to be(true)
      expect(bowl.call("me,#{kid.id}")).to include("status" => "hidden", "overridden_by_user" => false)
    end

    # The history row holds the counts the caller saw under their own
    # filter; a table of four is not that.
    it "does not record a history visit" do
      expect(RecordRestaurantVisitJob).not_to receive(:perform_later)

      get "/api/v1/restaurants/#{restaurant.id}/items", params: { diners: kid.id }, headers: headers
    end

    it "still records the visit when the caller is the only one picked" do
      expect(RecordRestaurantVisitJob).to receive(:perform_later)

      get "/api/v1/restaurants/#{restaurant.id}/items", params: { diners: "me" }, headers: headers
    end
  end

  describe "lookup by slug (Phase 3.6)" do
    it "accepts the restaurant slug in place of the UUID" do
      get "/api/v1/restaurants/#{restaurant.slug}/items"
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["restaurant_id"]).to eq(restaurant.id)
    end
  end

  describe "history-recording side effect (Phase 4.8)" do
    let(:visitor) { create(:user) }
    let(:visitor_headers) { auth_headers_for(visitor) }

    it "enqueues RecordRestaurantVisitJob with visible/hidden counts when authenticated" do
      expect(RecordRestaurantVisitJob).to receive(:perform_later).with(
        visitor.id, restaurant.id, kind_of(Integer), kind_of(Integer), kind_of(String)
      )

      get "/api/v1/restaurants/#{restaurant.id}/items", headers: visitor_headers
      expect(response).to have_http_status(:ok)
    end

    it "does NOT enqueue for anonymous callers" do
      expect(RecordRestaurantVisitJob).not_to receive(:perform_later)
      get "/api/v1/restaurants/#{restaurant.id}/items"
    end

    it "does NOT enqueue when a preset filtered the menu instead of the caller's own profile" do
      # The history row is a last-write-wins upsert per (user, restaurant,
      # day) — a /durango/<diet> click must not overwrite the counts the
      # user actually saw under their own filter.
      create(:dietary_profile, slug: "vegan")
      expect(RecordRestaurantVisitJob).not_to receive(:perform_later)

      get "/api/v1/restaurants/#{restaurant.id}/items",
          params: { profile: "vegan" }, headers: visitor_headers
      expect(response).to have_http_status(:ok)
    end

    it "swallows enqueue failures so the response still 200s" do
      allow(RecordRestaurantVisitJob).to receive(:perform_later)
        .and_raise(RuntimeError, "queue down")

      get "/api/v1/restaurants/#{restaurant.id}/items", headers: visitor_headers
      expect(response).to have_http_status(:ok)
    end
  end

  describe "404 cases" do
    it "404s on a non-existent restaurant" do
      get "/api/v1/restaurants/00000000-0000-0000-0000-000000000000/items"
      expect(response).to have_http_status(:not_found)
    end

    it "404s on a draft restaurant (not published)" do
      draft = create(:restaurant) # default status = "draft"
      get "/api/v1/restaurants/#{draft.id}/items"
      expect(response).to have_http_status(:not_found)
    end
  end

  describe "photo_url payload (Phase 4.11.3)" do
    it "echoes a signed blob URL for items with an attached photo" do
      carne_taco.photo.attach(
        io:           StringIO.new("\xff\xd8\xff\xe0fake-jpeg-bytes".b),
        filename:     "carne.jpg",
        content_type: "image/jpeg"
      )

      get "/api/v1/restaurants/#{restaurant.id}/items"

      items = response.parsed_body["items"].index_by { |i| i["name"] }
      expect(items["Carne Asada Taco"]["photo_url"]).to be_a(String)
      expect(items["Carne Asada Taco"]["photo_url"]).to match(%r{/rails/active_storage/blobs/})
      # Items without an attachment carry an explicit null so clients
      # can pattern-match without an `in payload` check.
      expect(items["Cheese Quesadilla"]["photo_url"]).to be_nil
    end
  end

  # The denormalized `items.ingredient_ids` / `items.tag_ids` columns
  # exist so rendering a menu never reads the join tables. The trap:
  # `item.ingredient_ids` resolves to the has_many-through reader,
  # which SHADOWS the identically-named column and costs one query per
  # item per association — invisible in a 3-item spec, 200 queries on a
  # 100-dish menu. The controller goes through `denormalized_*` for
  # exactly this reason; this spec fails if anyone switches it back.
  describe "join-table access" do
    def join_table_queries_during
      seen = []
      sub  = ActiveSupport::Notifications.subscribe("sql.active_record") do |*, payload|
        sql = payload[:sql].to_s
        # Matched anywhere in the statement, not just after FROM: the
        # through-association reader selects FROM "ingredients" and
        # names the join table only in its INNER JOIN clause.
        seen << sql if sql.match?(/"item_ingredients"|"item_tags"/)
      end
      yield
      seen
    ensure
      ActiveSupport::Notifications.unsubscribe(sub)
    end

    it "renders the menu without touching item_ingredients or item_tags" do
      queries = join_table_queries_during do
        get "/api/v1/restaurants/#{restaurant.id}/items"
      end

      expect(response).to have_http_status(:ok)
      expect(queries).to be_empty
    end

    it "reports the same ids the join tables hold" do
      get "/api/v1/restaurants/#{restaurant.id}/items"

      rendered = response.parsed_body["items"].index_by { |i| i["name"] }
      expect(rendered["Cheese Quesadilla"]["ingredient_ids"]).to eq([cheese.id])
      expect(rendered["Cheese Quesadilla"]["tag_ids"]).to eq([contains_dairy_tag.id])
      # …and the columns agree with the joins they were synced from.
      expect(cheese_quesadilla.reload.read_attribute(:ingredient_ids))
        .to eq(cheese_quesadilla.item_ingredients.pluck(:ingredient_id))
    end
  end
end
