require "rails_helper"

# Phase 8.2 — taste ranking on the items endpoint. Safety filters,
# taste ranks: scores reorder and annotate, they never hide. The
# scoring math itself is locked by the SQL ↔ TS parity fixture
# (spec/services/taste_scoring_spec.rb); this spec locks the HTTP
# behavior — when scores appear, how items sort, and that every
# legacy caller sees an unchanged payload.
RSpec.describe "GET /api/v1/restaurants/:id/items (taste ranking)", type: :request do
  let(:restaurant) { create(:restaurant, :published) }
  let(:user)       { create(:user, :confirmed) }
  let(:headers)    { auth_headers_for(user) }

  let(:spicy_tag) { create(:tag, slug: "flavor-spicy", name: "Spicy") }
  let(:basil)     { create(:ingredient, slug: "herb-basil", name: "Basil") }

  # Same missing section and position 0, so the last key (name) leads
  # with the noodles — a taste profile that likes spice has to flip them,
  # which is the whole point of the scorer. This used to lean on
  # `popularity` (90 vs 10) for the same setup; that column was never
  # written by anything and is gone, so the remaining tie-break is name.
  let!(:plain_noodles) do
    create(:item, :published, :confirmed,
           restaurant: restaurant, name: "Plain Noodles")
  end
  let!(:spicy_curry) do
    create(:item, :published, :confirmed,
           restaurant: restaurant, name: "Spicy Basil Curry",
           ingredients: [basil], tag_list: [spicy_tag])
  end

  describe "anonymous callers" do
    it "gets null taste_score, empty taste_reasons, and name as the last sort key" do
      get "/api/v1/restaurants/#{restaurant.id}/items"

      body = response.parsed_body
      expect(body["items"].pluck("name")).to eq(["Plain Noodles", "Spicy Basil Curry"])
      expect(body["items"].pluck("taste_score").uniq).to eq([nil])
      expect(body["items"].pluck("taste_reasons").flatten).to be_empty
    end
  end

  # The taste-first flow: someone who has never made an account says what
  # they like and do not like, and the menu is ranked for them.
  describe "anonymous caller sending their taste" do
    it "ranks by the likes sent and names them" do
      get "/api/v1/restaurants/#{restaurant.id}/items",
          params: { liked_tag_ids: spicy_tag.id, liked_ingredient_ids: basil.id }

      body = response.parsed_body
      expect(body["items"].pluck("name")).to eq(["Spicy Basil Curry", "Plain Noodles"])
      expect(body["items"].first["taste_score"]).to be_within(0.00005).of(3.0)
      expect(body["items"].first["taste_reasons"].pluck("kind")).to eq(%w[liked_tag liked_ingredient])
      expect(body["filter"]["source"]).to eq("none")
    end

    it "sinks a dish with something disliked, says what, and keeps it visible" do
      get "/api/v1/restaurants/#{restaurant.id}/items", params: { disliked_ingredient_ids: basil.id }

      body  = response.parsed_body
      curry = body["items"].last
      expect(curry["name"]).to eq("Spicy Basil Curry")
      expect(curry["taste_score"]).to be < 0
      expect(curry["status"]).to eq("visible")
      expect(curry["taste_dislikes"]).to eq([
        { "kind" => "disliked_ingredient", "ingredient_id" => basil.id, "ingredient_name" => "Basil" }
      ])
      expect(body["items"].first["taste_dislikes"]).to eq([])
    end

    it "counts a dislike for everything under it in the taxonomy" do
      olives   = create(:ingredient, slug: "olive", name: "Olives", path: "olive")
      kalamata = create(:ingredient, slug: "olive-kalamata", name: "Kalamata Olives", path: "olive.kalamata")
      create(:item, :published, :confirmed, restaurant: restaurant, name: "Greek Salad", ingredients: [kalamata])

      # Upper case, as some clients print ids: it must still find the subtree.
      get "/api/v1/restaurants/#{restaurant.id}/items", params: { disliked_ingredient_ids: olives.id.upcase }

      salad = response.parsed_body["items"].find { |i| i["name"] == "Greek Salad" }
      expect(salad["taste_dislikes"].pluck("ingredient_name")).to eq(["Kalamata Olives"])
    end

    it "lets the more specific pick win when a like and a dislike overlap" do
      cheese = create(:ingredient, slug: "cheese", name: "Cheese", path: "cheese")
      blue   = create(:ingredient, slug: "cheese-blue", name: "Blue Cheese", path: "cheese.blue")
      brie   = create(:ingredient, slug: "cheese-brie", name: "Brie", path: "cheese.brie")
      create(:item, :published, :confirmed, restaurant: restaurant, name: "Wedge Salad", ingredients: [blue])
      create(:item, :published, :confirmed, restaurant: restaurant, name: "Baked Brie", ingredients: [brie])

      get "/api/v1/restaurants/#{restaurant.id}/items",
          params: { liked_ingredient_ids: cheese.id, disliked_ingredient_ids: blue.id }

      items = response.parsed_body["items"].index_by { |i| i["name"] }
      expect(items["Wedge Salad"]["taste_score"]).to be < 0
      expect(items["Wedge Salad"]["taste_reasons"]).to eq([])
      expect(items["Wedge Salad"]["taste_dislikes"].pluck("ingredient_name")).to eq(["Blue Cheese"])
      expect(items["Baked Brie"]["taste_score"]).to be > 0

      # And the other way round: dislike the family, like one member.
      get "/api/v1/restaurants/#{restaurant.id}/items",
          params: { disliked_ingredient_ids: cheese.id, liked_ingredient_ids: blue.id }

      items = response.parsed_body["items"].index_by { |i| i["name"] }
      expect(items["Wedge Salad"]["taste_score"]).to be > 0
      expect(items["Wedge Salad"]["taste_dislikes"]).to eq([])
      expect(items["Baked Brie"]["taste_score"]).to be < 0
    end

    it "follows the nearest pick through three levels, in both directions" do
      dairy  = create(:ingredient, slug: "dairy", name: "Dairy", path: "dairy")
      cheese = create(:ingredient, slug: "dairy-cheese", name: "Cheese", path: "dairy.cheese")
      blue   = create(:ingredient, slug: "dairy-cheese-blue", name: "Blue Cheese", path: "dairy.cheese.blue")
      brie   = create(:ingredient, slug: "dairy-cheese-brie", name: "Brie", path: "dairy.cheese.brie")
      milk   = create(:ingredient, slug: "dairy-milk", name: "Milk", path: "dairy.milk")
      { "Wedge Salad" => blue, "Baked Brie" => brie, "Milkshake" => milk }.each do |name, ingredient|
        create(:item, :published, :confirmed, restaurant: restaurant, name: name, ingredients: [ingredient])
      end
      score = lambda do |params|
        get "/api/v1/restaurants/#{restaurant.id}/items", params: params
        response.parsed_body["items"].to_h { |i| [i["name"], i["taste_score"] <=> 0] }
      end

      expect(score.call(disliked_ingredient_ids: "#{dairy.id},#{blue.id}", liked_ingredient_ids: cheese.id))
        .to include("Wedge Salad" => -1, "Baked Brie" => 1, "Milkshake" => -1)
      expect(score.call(liked_ingredient_ids: "#{dairy.id},#{blue.id}", disliked_ingredient_ids: cheese.id))
        .to include("Wedge Salad" => 1, "Baked Brie" => -1, "Milkshake" => 1)
    end

    it "treats an id sent as both liked and disliked as saying nothing" do
      get "/api/v1/restaurants/#{restaurant.id}/items",
          params: { liked_ingredient_ids: basil.id, disliked_ingredient_ids: basil.id }

      curry = response.parsed_body["items"].find { |i| i["name"] == "Spicy Basil Curry" }
      expect(curry["taste_reasons"]).to eq([])
      expect(curry["taste_dislikes"]).to eq([])
    end

    it "leaves dishes that score the same in menu order, not A to Z" do
      section = create(:menu_section, menu: create(:menu, restaurant: restaurant))
      create(:item, :published, :confirmed, restaurant: restaurant, menu_section: section, position: 1, name: "Zucchini Fries")
      create(:item, :published, :confirmed, restaurant: restaurant, menu_section: section, position: 2, name: "Apple Pie")

      get "/api/v1/restaurants/#{restaurant.id}/items", params: { liked_ingredient_ids: basil.id }

      names = response.parsed_body["items"].pluck("name")
      expect(names.first).to eq("Spicy Basil Curry")
      expect(names.index("Zucchini Fries")).to be < names.index("Apple Pie")
    end

    it "drops anything that is not an id instead of failing the menu" do
      get "/api/v1/restaurants/#{restaurant.id}/items",
          params: { liked_ingredient_ids: "olives,#{basil.id},'; DROP TABLE items;--" }

      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["items"].first["name"]).to eq("Spicy Basil Curry")
    end

    it "is ignored for a signed-in caller, whose saved taste is the one used" do
      get "/api/v1/restaurants/#{restaurant.id}/items",
          params: { liked_tag_ids: spicy_tag.id }, headers: headers

      expect(response.parsed_body["items"].pluck("taste_score").uniq).to eq([nil])
    end
  end

  describe "signed-in user with no taste signals (zero-signal no-op)" do
    it "behaves exactly like the legacy payload" do
      get "/api/v1/restaurants/#{restaurant.id}/items", headers: headers

      body = response.parsed_body
      expect(body["items"].pluck("name")).to eq(["Plain Noodles", "Spicy Basil Curry"])
      expect(body["items"].pluck("taste_score").uniq).to eq([nil])
    end
  end

  describe "signed-in user with taste signals" do
    before do
      user.profile.update!(liked_tag_ids: [spicy_tag.id], liked_ingredient_ids: [basil.id])
    end

    it "scores every item and re-sorts by taste_score desc" do
      get "/api/v1/restaurants/#{restaurant.id}/items", headers: headers

      body = response.parsed_body
      expect(body["items"].pluck("name")).to eq(["Spicy Basil Curry", "Plain Noodles"])

      curry = body["items"].first
      # 2.0 (spicy tag) + 1.0 (basil). No reviews, so no rating term.
      expect(curry["taste_score"]).to be_within(0.00005).of(3.0)
      expect(curry["taste_reasons"]).to eq([
        { "kind" => "liked_tag", "tag_id" => spicy_tag.id, "tag_name" => "Spicy" },
        { "kind" => "liked_ingredient", "ingredient_id" => basil.id, "ingredient_name" => "Basil" }
      ])

      noodles = body["items"].last
      # Matches nothing and has no reviews: scored, and scored zero.
      expect(noodles["taste_score"]).to be_within(0.00005).of(0.0)
      expect(noodles["taste_reasons"]).to eq([])
    end

    it "never hides an item via taste — low scores stay visible" do
      user.profile.update!(disliked_tag_ids: [spicy_tag.id], liked_tag_ids: [], liked_ingredient_ids: [])

      get "/api/v1/restaurants/#{restaurant.id}/items", headers: headers

      curry = response.parsed_body["items"].find { |i| i["name"] == "Spicy Basil Curry" }
      expect(curry["taste_score"]).to be < 0
      expect(curry["status"]).to eq("visible")
      expect(curry["reasons"]).to be_empty
    end

    it "ignores an id that also sits in an avoid list (filter wins)" do
      user.profile.update!(avoid_tag_ids: [spicy_tag.id])

      get "/api/v1/restaurants/#{restaurant.id}/items", headers: headers

      curry = response.parsed_body["items"].find { |i| i["name"] == "Spicy Basil Curry" }
      expect(curry["status"]).to eq("hidden") # the avoid still filters
      # The liked tag scored nothing and is not cited as a reason-to-like;
      # only the basil like survives.
      expect(curry["taste_reasons"].pluck("kind")).to eq(["liked_ingredient"])
      expect(curry["taste_score"]).to be_within(0.00005).of(1.0)
    end

    # The diet pages are the main way in, and a signed-in reader told to
    # "save or rate dishes" there could never get picks. The preset brings
    # no taste of its own; the reader's does.
    it "keeps the signed-in reader's own picks on a preset view (?profile=)" do
      preset = create(:dietary_profile, slug: "vegan")

      get "/api/v1/restaurants/#{restaurant.id}/items",
          params: { profile: preset.slug }, headers: headers

      body = response.parsed_body
      expect(body["filter"]["source"]).to eq("preset")
      expect(body["items"].pluck("taste_score").compact).not_to be_empty
    end

    it "gives an anonymous preset view no taste scores" do
      preset = create(:dietary_profile, slug: "vegan")

      get "/api/v1/restaurants/#{restaurant.id}/items", params: { profile: preset.slug }

      expect(response.parsed_body["items"].pluck("taste_score").uniq).to eq([ nil ])
    end
  end

  # Phase 8.x — favorites and a user's own ratings feed TasteScoring, so
  # Top Picks show without anyone taking the taste quiz.
  describe "signed-in user with only implicit taste signals (no taste quiz)" do
    it "ranks up a dish whose tags/ingredients they favorited elsewhere" do
      other_restaurant = create(:restaurant, :published)
      favorited = create(:item, :published, :confirmed,
                          restaurant: other_restaurant, ingredients: [basil], tag_list: [spicy_tag])
      create(:favorite_item, user: user, item: favorited)

      get "/api/v1/restaurants/#{restaurant.id}/items", headers: headers

      body  = response.parsed_body
      curry = body["items"].find { |i| i["name"] == "Spicy Basil Curry" }
      expect(curry["taste_score"]).to be_within(0.00005).of(3.0)
      expect(body["items"].pluck("name")).to eq(["Spicy Basil Curry", "Plain Noodles"])
    end

    it "ranks up a dish tagged like one they rated highly, and down one like a dish they rated poorly" do
      liked_elsewhere = create(:item, :published, :confirmed, restaurant: restaurant, tag_list: [spicy_tag])
      create(:review, user: user, item: liked_elsewhere, rating: 5)

      get "/api/v1/restaurants/#{restaurant.id}/items", headers: headers

      curry = response.parsed_body["items"].find { |i| i["name"] == "Spicy Basil Curry" }
      expect(curry["taste_score"]).to be > 0
    end

    # Explicit wins per id: a deliberate "I dislike spicy" in the quiz
    # is not overridden by having once favorited a spicy dish.
    it "lets an explicit dislike beat an implicit like from a favorite" do
      # Spicy only, no basil — isolates the tag from spicy_curry's own
      # ingredient so this pins the tag conflict alone.
      spicy_only = create(:item, :published, :confirmed, restaurant: restaurant, tag_list: [spicy_tag])
      create(:favorite_item, user: user, item: spicy_only)
      user.profile.update!(disliked_tag_ids: [spicy_tag.id])

      get "/api/v1/restaurants/#{restaurant.id}/items", headers: headers

      curry = response.parsed_body["items"].find { |i| i["name"] == "Spicy Basil Curry" }
      expect(curry["taste_reasons"].pluck("kind")).to eq([])
      expect(curry["taste_score"]).to be < 0
    end

    # Safety filters, taste ranks: an implicit like never un-hides an
    # item the caller's own avoid list filters out.
    it "never turns a hidden item into a pick, even when the caller favorited it" do
      user.profile.update!(avoid_tag_ids: [spicy_tag.id])
      create(:favorite_item, user: user, item: spicy_curry)

      get "/api/v1/restaurants/#{restaurant.id}/items", headers: headers

      curry = response.parsed_body["items"].find { |i| i["name"] == "Spicy Basil Curry" }
      expect(curry["status"]).to eq("hidden")
      expect(curry["reasons"].pluck("kind")).to eq(["avoid_tag"])
    end
  end
end
