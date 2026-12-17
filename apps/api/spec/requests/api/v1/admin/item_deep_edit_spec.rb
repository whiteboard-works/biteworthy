require "rails_helper"

# Admin deep-edit is the "fix it at the source" counterpart to verify
# editing: once a dish is live, this is the only way to correct what it
# claims. The rules that protect allergy users are the point —
# admin-set joins default to `confirmed`/`human` (so strict mode trusts
# them), an optional `added_confidence` marks only newly added rows as
# a cautionary guess (`derived`, so the trusted-source allow-list will
# not remap them to confirmed), removals go row-by-row so the
# denormalized arrays the filter query reads stay in sync, and
# dish-level `confidence` is re-derived from the weakest join rather
# than being settable here.
RSpec.describe "Admin item deep edit", type: :request do
  let(:admin)      { create(:user, :admin) }
  let(:restaurant) { create(:restaurant, :published) }
  let(:item)       { create(:item, restaurant: restaurant) }

  let!(:beef)   { create(:ingredient, slug: "meat-beef", name: "Beef") }
  let!(:tofu)   { create(:ingredient, slug: "soy-tofu", name: "Tofu") }
  let!(:vegan)  { create(:tag, slug: "diet-vegan", name: "Vegan", path: "diet_vegan", family: "diet") }

  def patch_item(payload)
    patch "/api/v1/admin/items/#{item.id}",
          params: payload.to_json,
          headers: auth_headers_for(admin).merge("Content-Type" => "application/json")
  end

  describe "ingredient + tag join sync" do
    it "adds joins as confirmed/human so strict mode trusts them" do
      patch_item(ingredient_slugs: %w[meat-beef], tag_slugs: %w[diet-vegan])

      expect(response).to have_http_status(:ok)
      expect(item.item_ingredients.pluck(:confidence, :source)).to eq([%w[confirmed human]])
      expect(item.item_tags.pluck(:confidence, :source)).to eq([%w[confirmed human]])
      expect(response.parsed_body["ingredients"].map { |i| i["slug"] }).to eq(%w[meat-beef])
      expect(response.parsed_body["tags"].first).to include("name" => "Vegan", "family" => "diet")
    end

    # THE P0. The filter query reads the denormalized items.ingredient_ids
    # COLUMN, not the join table — and `item.ingredient_ids` in Ruby is
    # the has_many-through reader, which shadows that column and would
    # pass even if the callbacks never ran. Read the raw attribute (and
    # re-run the actual filter predicate) so a removal that skipped the
    # after_destroy callbacks fails loudly instead of leaving an
    # allergen visible on a dish that no longer lists it.
    def denormalized_ingredient_ids
      item.reload.read_attribute(:ingredient_ids)
    end

    def filter_sees_ingredient?(ingredient)
      Item.where(id: item.id)
          .where("items.ingredient_ids && ARRAY[?]::uuid[]", ingredient.id)
          .exists?
    end

    it "keeps the denormalized column in sync on add AND remove" do
      patch_item(ingredient_slugs: %w[meat-beef soy-tofu])
      expect(denormalized_ingredient_ids).to contain_exactly(beef.id, tofu.id)
      expect(filter_sees_ingredient?(beef)).to be true

      patch_item(ingredient_slugs: %w[soy-tofu])

      expect(denormalized_ingredient_ids).to eq([tofu.id])
      expect(item.item_ingredients.count).to eq(1)
      # The assertion that actually matters: the filter no longer sees
      # beef on this dish.
      expect(filter_sees_ingredient?(beef)).to be false
    end

    it "keeps the denormalized tag column in sync too" do
      patch_item(tag_slugs: %w[diet-vegan])
      expect(item.reload.read_attribute(:tag_ids)).to eq([vegan.id])

      patch_item(tag_slugs: [])
      expect(item.reload.read_attribute(:tag_ids)).to eq([])
    end

    it "clears every chip when an explicit empty list is sent" do
      patch_item(ingredient_slugs: %w[meat-beef])
      expect(item.reload.read_attribute(:ingredient_ids)).to eq([beef.id])

      patch_item(ingredient_slugs: [])

      expect(response).to have_http_status(:ok)
      expect(item.reload.read_attribute(:ingredient_ids)).to eq([])
      expect(item.item_ingredients).to be_empty
    end

    it "leaves joins alone when the key is absent" do
      patch_item(ingredient_slugs: %w[meat-beef])
      patch_item(name: "Renamed only")

      expect(item.reload.read_attribute(:ingredient_ids)).to eq([beef.id])
      expect(item.name).to eq("Renamed only")
    end

    it "re-derives beer gluten when a published gluten-free beer is renamed" do
      beer = create(:ingredient, slug: "alcohol-beer", name: "Beer", path: "alcohol.beer")
      gluten_tag = create(:tag, slug: "contains-gluten", name: "Contains gluten",
                                family: "allergen", path: "allergen.contains_gluten")
      gf_tag = create(:tag, slug: "gluten-free", name: "Gluten free",
                            family: "diet", path: "diet.gluten_free")
      item.update!(name: "Gluten-Free Beer")
      ItemIngredient.create!(item: item, ingredient: beer, confidence: "confirmed", source: "human")
      ItemTag.create!(item: item, tag: gf_tag, confidence: "confirmed", source: "match")

      patch_item(name: "House Beer")

      expect(response).to have_http_status(:ok)
      expect(item.reload.name).to eq("House Beer")
      expect(item.item_ingredients.find_by!(ingredient: beer)).to be_present
      expect(item.item_tags.find_by!(tag: gluten_tag))
        .to have_attributes(source: "ingredient_derived")
    end

    # WBW-243: adding egg on a live dish left allergen tags stale, so an
    # egg-avoider still saw Khao Soi as safe. Staged edits already
    # re-derive; published edits must do the same without wiping a
    # curator's own tags.
    it "re-derives allergen tags from edited ingredients and keeps hand-added tags" do
      egg = create(:ingredient, slug: "egg", name: "Egg", path: "egg")
      egg_tag = create(:tag, slug: "contains-egg", name: "Contains Egg",
                             family: "allergen", path: "allergen.contains_egg")
      dairy_tag = create(:tag, slug: "contains-dairy", name: "Contains Dairy",
                               family: "allergen", path: "allergen.contains_dairy")
      ItemTag.create!(item: item, tag: vegan, confidence: "confirmed", source: "human")
      ItemTag.create!(item: item, tag: dairy_tag, confidence: "suggested", source: "human")

      patch_item(ingredient_slugs: %w[egg])

      expect(response).to have_http_status(:ok)
      expect(item.item_ingredients.find_by!(ingredient: egg))
        .to have_attributes(confidence: "confirmed", source: "human")
      expect(item.item_tags.find_by!(tag: egg_tag))
        .to have_attributes(confidence: "confirmed", source: "ingredient_derived")
      expect(item.item_tags.find_by!(tag: vegan))
        .to have_attributes(confidence: "confirmed", source: "human")
      expect(item.item_tags.find_by!(tag: dairy_tag))
        .to have_attributes(confidence: "suggested", source: "human")
      expect(item.reload.read_attribute(:tag_ids)).to include(egg_tag.id, vegan.id, dairy_tag.id)

      patch_item(ingredient_slugs: %w[meat-beef])

      expect(item.item_tags.find_by(tag: egg_tag)).to be_nil
      expect(item.item_tags.find_by!(tag: dairy_tag))
        .to have_attributes(confidence: "suggested", source: "human")
    end

    it "keeps an explicitly retained ingredient_derived allergen when the parent ingredient is removed" do
      egg = create(:ingredient, slug: "egg", name: "Egg", path: "egg")
      egg_tag = create(:tag, slug: "contains-egg", name: "Contains Egg",
                             family: "allergen", path: "allergen.contains_egg")

      patch_item(ingredient_slugs: %w[egg])
      expect(item.item_tags.find_by!(tag: egg_tag).source).to eq("ingredient_derived")

      patch_item(ingredient_slugs: %w[meat-beef], tag_slugs: %w[contains-egg])

      expect(response).to have_http_status(:ok)
      expect(item.item_ingredients.find_by!(ingredient: beef)).to be_present
      expect(item.item_tags.find_by!(tag: egg_tag))
        .to have_attributes(source: "ingredient_derived", confidence: "confirmed")
    end

    it "inherits a suggested parent join's confidence onto the derived allergen tag" do
      egg = create(:ingredient, slug: "egg", name: "Egg", path: "egg")
      egg_tag = create(:tag, slug: "contains-egg", name: "Contains Egg",
                             family: "allergen", path: "allergen.contains_egg")
      ItemIngredient.create!(item: item, ingredient: egg, confidence: "suggested", source: "human")

      patch_item(ingredient_slugs: %w[egg])

      expect(response).to have_http_status(:ok)
      expect(item.item_ingredients.find_by!(ingredient: egg))
        .to have_attributes(confidence: "suggested", source: "human")
      expect(item.item_tags.find_by!(tag: egg_tag))
        .to have_attributes(confidence: "suggested", source: "ingredient_derived")
    end

    # Unlike the extractor's payloads (silently filtered), an admin typo
    # must not vanish into a no-op.
    it "422s an unknown slug and changes nothing" do
      patch_item(ingredient_slugs: %w[meat-beef ghost-ingredient])

      expect(response).to have_http_status(:unprocessable_entity)
      expect(response.parsed_body).to eq(
        "error" => "unknown_ingredient_slugs", "slugs" => ["ghost-ingredient"]
      )
      expect(item.reload.item_ingredients).to be_empty
    end

    it "never lets confidence be set directly" do
      patch_item(confidence: "confirmed", name: "Still suggested")

      expect(response).to have_http_status(:ok)
      expect(item.reload.confidence).to eq("suggested")
    end

    # A curator adding "this American-Chinese sauce likely has wheat soy
    # sauce" must not land as verified. Default stays confirmed/human so
    # existing admin edits still outrank a future scan.
    describe "added_confidence" do
      let!(:gluten) do
        create(:tag, slug: "contains-gluten", name: "Contains gluten",
                     family: "allergen", path: "allergen.contains_gluten")
      end

      it "defaults omitted added_confidence to confirmed/human" do
        patch_item(ingredient_slugs: %w[meat-beef], added_confidence: nil)

        expect(response).to have_http_status(:ok)
        expect(item.item_ingredients.pluck(:confidence, :source)).to eq([%w[confirmed human]])
      end

      it "marks only newly added rows suggested/derived and leaves kept rows alone" do
        ItemIngredient.create!(item: item, ingredient: beef, confidence: "confirmed", source: "human")
        ItemTag.create!(item: item, tag: vegan, confidence: "confirmed", source: "human")

        patch_item(
          ingredient_slugs: %w[meat-beef soy-tofu],
          tag_slugs: %w[diet-vegan contains-gluten],
          added_confidence: "suggested"
        )

        expect(response).to have_http_status(:ok)
        expect(item.item_ingredients.find_by!(ingredient: beef))
          .to have_attributes(confidence: "confirmed", source: "human")
        expect(item.item_ingredients.find_by!(ingredient: tofu))
          .to have_attributes(confidence: "suggested", source: "derived")
        expect(item.item_tags.find_by!(tag: vegan))
          .to have_attributes(confidence: "confirmed", source: "human")
        expect(item.item_tags.find_by!(tag: gluten))
          .to have_attributes(confidence: "suggested", source: "derived")
        # derived is the point of the source pick: TRUSTED_SOURCES is
        # match/human/owner, so a later admin remap cannot confirm these.
        expect(Ingestion::ConfidenceMapper::TRUSTED_SOURCES).not_to include("derived")
        expect(Ingestion::ConfidenceMapper.map_confidence(1.0, "derived", "confirmed"))
          .to eq("suggested")
      end

      # The point of the marking: a cautionary allergen tag must pull the
      # dish off confirmed so strict mode no longer treats it as verified.
      it "re-derives dish confidence from the weakest current join row" do
        item.update!(confidence: "confirmed")
        ItemIngredient.create!(item: item, ingredient: beef, confidence: "confirmed", source: "human")

        patch_item(tag_slugs: %w[contains-gluten], added_confidence: "suggested")

        expect(response).to have_http_status(:ok)
        expect(item.reload.confidence).to eq("suggested")
      end

      # The filter reads denormalized tag_ids, not join confidence — a
      # suggested contains-gluten still has to hide the dish from someone
      # avoiding gluten, or the cautionary mark would be decoration.
      it "still hides a dish with a suggested contains-gluten tag from an avoid list" do
        item.update!(confidence: "confirmed", status: "published")

        patch_item(tag_slugs: %w[contains-gluten], added_confidence: "suggested")
        expect(response).to have_http_status(:ok)

        filter = Menus::Filter.new(
          avoid_ingredient_ids: [],
          avoid_tag_ids:        [gluten.id],
          strictness:           "balanced",
          source:               "user_profile",
          preset_slug:          nil
        )
        dish = item.reload
        reasons = filter.reasons_for(dish, Menus::Labels.for_filter([dish], filter))

        expect(reasons).to include(hash_including(kind: "avoid_tag", tag_id: gluten.id))
      end

      it "422s an unknown added_confidence and writes nothing" do
        patch_item(ingredient_slugs: %w[meat-beef], added_confidence: "pretty-sure")

        expect(response).to have_http_status(:unprocessable_entity)
        expect(response.parsed_body).to eq(
          "error" => "invalid_added_confidence",
          "value" => "pretty-sure",
          "allowed" => %w[confirmed suggested inferred]
        )
        expect(item.reload.item_ingredients).to be_empty
      end
    end
  end

  describe "variants + modifiers" do
    it "prices a new row in the restaurant's currency when none is sent" do
      restaurant.city.update!(country: "BR")
      patch_item(variants: [{ size: nil, price_cents: 2490 }])

      expect(item.reload.item_variants.pluck(:currency)).to eq(["BRL"])
    end

    it "keeps a currency the admin chose" do
      restaurant.city.update!(country: "BR")
      patch_item(variants: [{ size: nil, price_cents: 1200, currency: "USD" }])

      expect(item.reload.item_variants.pluck(:currency)).to eq(["USD"])
    end

    it "replaces variants wholesale in payload order" do
      item.item_variants.create!(size: "old", price_cents: 100, position: 0)

      patch_item(variants: [
        { size: "small", price_cents: 650 },
        { size: "large", price_cents: 950 }
      ])

      expect(response).to have_http_status(:ok)
      expect(item.reload.item_variants.order(:position).pluck(:size, :price_cents))
        .to eq([["small", 650], ["large", 950]])
    end

    # "Large — market price" is a real menu row, and a re-scan apply
    # writes them (IngestionItem#apply_update! passes price_cents
    # through with no blank guard). If the editor dropped them, an admin
    # fixing a typo on a sibling row would silently delete one.
    it "keeps a size-only variant instead of dropping it" do
      patch_item(variants: [{ size: "Large" }, { size: "Small", price_cents: 500 }])

      expect(response).to have_http_status(:ok)
      expect(item.reload.item_variants.order(:position).pluck(:size, :price_cents))
        .to eq([["Large", nil], ["Small", 500]])
    end

    it "drops a wholly empty variant row and clears on an empty list" do
      patch_item(variants: [{ size: "", price_cents: "" }, { size: "ok", price_cents: 500 }])
      expect(item.reload.item_variants.pluck(:size)).to eq(["ok"])

      patch_item(variants: [])
      expect(item.reload.item_variants).to be_empty
    end

    it "replaces modifiers and defaults the kind to addition" do
      patch_item(modifiers: [
        { name: "Add avocado", price_cents: 200 },
        { name: "Side salad", kind: "side" }
      ])

      expect(response).to have_http_status(:ok)
      expect(item.reload.item_modifiers.order(:name).pluck(:name, :kind, :price_cents))
        .to eq([["Add avocado", "addition", 200], ["Side salad", "side", nil]])
      expect(response.parsed_body["modifiers"].map { |m| m["name"] })
        .to eq(["Add avocado", "Side salad"])
    end
  end

  describe "price floors" do
    # This endpoint writes to an ALREADY-published menu, so it needs at
    # least the floor the staged-edit path enforces.
    it "422s a negative or non-numeric variant price and writes nothing" do
      item.item_variants.create!(size: "regular", price_cents: 1_200, position: 0)

      patch_item(variants: [{ size: "neg", price_cents: -500 }])
      expect(response).to have_http_status(:unprocessable_entity)
      expect(response.parsed_body).to eq("error" => "invalid_price_cents", "values" => ["-500"])

      patch_item(variants: [{ size: "junk", price_cents: "abc" }])
      expect(response).to have_http_status(:unprocessable_entity)

      # The live prices survived both attempts.
      expect(item.reload.item_variants.pluck(:size, :price_cents)).to eq([["regular", 1_200]])
    end

    it "422s a negative modifier price" do
      patch_item(modifiers: [{ name: "Add avocado", price_cents: -900 }])

      expect(response).to have_http_status(:unprocessable_entity)
      expect(item.reload.item_modifiers).to be_empty
    end

    it "still allows a free (zero) price" do
      patch_item(variants: [{ size: "free", price_cents: 0 }])

      expect(response).to have_http_status(:ok)
      expect(item.reload.item_variants.pluck(:price_cents)).to eq([0])
    end
  end

  describe "menu section moves" do
    it "moves an item into a section of its own restaurant and back out" do
      section = create(:menu_section, menu: create(:menu, restaurant: restaurant))

      patch_item(menu_section_id: section.id)
      expect(item.reload.menu_section_id).to eq(section.id)

      patch_item(menu_section_id: nil)
      expect(item.reload.menu_section_id).to be_nil
    end

    it "422s a section belonging to another restaurant" do
      foreign = create(:menu_section, menu: create(:menu, restaurant: create(:restaurant)))

      patch_item(menu_section_id: foreign.id)

      expect(response).to have_http_status(:unprocessable_entity)
      expect(response.parsed_body["error"]).to eq("foreign_menu_section")
      expect(item.reload.menu_section_id).to be_nil
    end
  end

  describe "photo uploads" do
    let(:jpeg_file) do
      Rack::Test::UploadedFile.new(
        Rails.root.join("spec/fixtures/files/test-image.jpg"),
        "image/jpeg"
      )
    end

    let(:png_file) do
      Rack::Test::UploadedFile.new(
        Rails.root.join("spec/fixtures/files/test-image.png"),
        "image/png"
      )
    end

    def patch_with_photo(photo:, extra_params: {})
      patch "/api/v1/admin/items/#{item.id}",
            params: extra_params.merge(photo: photo),
            headers: auth_headers_for(admin)
    end

    it "attaches a photo and returns photo_url" do
      patch_with_photo(photo: jpeg_file)

      expect(response).to have_http_status(:ok)
      expect(item.reload.photo).to be_attached
      expect(response.parsed_body["photo_url"]).to be_present
      expect(response.parsed_body["photo_url"]).to include("test-image.jpg")
    end

    it "replaces an existing photo" do
      item.photo.attach(
        io: File.open(Rails.root.join("spec/fixtures/files/test-image.jpg")),
        filename: "old-photo.jpg",
        content_type: "image/jpeg"
      )
      old_blob_id = item.photo.blob.id

      patch_with_photo(photo: png_file)

      expect(response).to have_http_status(:ok)
      expect(item.reload.photo).to be_attached
      expect(item.photo.blob.id).not_to eq(old_blob_id)
      expect(item.photo.filename.to_s).to eq("test-image.png")
    end

    it "removes a photo when remove_photo is true" do
      item.photo.attach(
        io: File.open(Rails.root.join("spec/fixtures/files/test-image.jpg")),
        filename: "dish.jpg",
        content_type: "image/jpeg"
      )

      patch "/api/v1/admin/items/#{item.id}",
            params: { remove_photo: "true" }.to_json,
            headers: auth_headers_for(admin).merge("Content-Type" => "application/json")

      expect(response).to have_http_status(:ok)
      expect(item.reload.photo).not_to be_attached
      expect(response.parsed_body["photo_url"]).to be_nil
    end

    it "can edit other fields and attach a photo in the same request" do
      patch_with_photo(
        photo: jpeg_file,
        extra_params: { name: "Renamed with photo", ingredient_slugs: ["meat-beef"] }
      )

      expect(response).to have_http_status(:ok)
      expect(item.reload.name).to eq("Renamed with photo")
      expect(item.photo).to be_attached
      expect(item.item_ingredients.pluck(:confidence, :source)).to eq([%w[confirmed human]])
    end

    it "422s a file that exceeds the 5 MB limit" do
      oversized = Rack::Test::UploadedFile.new(
        StringIO.new("x" * (HasPhotoValidation::MAX_PHOTO_BYTES + 1)),
        "image/jpeg",
        original_filename: "huge.jpg"
      )

      patch_with_photo(photo: oversized)

      expect(response).to have_http_status(:unprocessable_entity)
      expect(response.parsed_body["photo"]).to include("must be 5 MB or smaller")
      expect(item.reload.photo).not_to be_attached
    end

    it "422s a file with a disallowed content type" do
      bad_file = Rack::Test::UploadedFile.new(
        StringIO.new("not an image"),
        "application/pdf",
        original_filename: "menu.pdf"
      )

      patch_with_photo(photo: bad_file)

      expect(response).to have_http_status(:unprocessable_entity)
      expect(response.parsed_body["photo"]).to be_present
      expect(item.reload.photo).not_to be_attached
    end

    it "accepts photo_signed_id from the attachments flow" do
      blob = ActiveStorage::Blob.create_and_upload!(
        io: File.open(Rails.root.join("spec/fixtures/files/test-image.jpg")),
        filename: "from-signed-id.jpg",
        content_type: "image/jpeg"
      )

      patch "/api/v1/admin/items/#{item.id}",
            params: { photo_signed_id: blob.signed_id }.to_json,
            headers: auth_headers_for(admin).merge("Content-Type" => "application/json")

      expect(response).to have_http_status(:ok)
      expect(item.reload.photo).to be_attached
      expect(item.photo.blob.id).to eq(blob.id)
    end

    describe "WebP variants" do
      before do
        item.photo.attach(
          io: File.open(Rails.root.join("spec/fixtures/files/test-image.jpg")),
          filename: "dish.jpg",
          content_type: "image/jpeg"
        )
      end

      it "exposes photo_urls with thumb, card, and full variants" do
        patch "/api/v1/admin/items/#{item.id}",
              params: {}.to_json,
              headers: auth_headers_for(admin).merge("Content-Type" => "application/json")

        expect(response).to have_http_status(:ok)
        photo_urls = response.parsed_body["photo_urls"]
        expect(photo_urls).to be_present
        expect(photo_urls).to have_key("thumb")
        expect(photo_urls).to have_key("card")
        expect(photo_urls).to have_key("full")
        expect(photo_urls["thumb"]).to include("/representations/")
        expect(photo_urls["card"]).to include("/representations/")
        expect(photo_urls["full"]).to include("/representations/")
      end

      it "generates WebP variants from JPEG input" do
        thumb_variant = item.photo.variant(:thumb)
        card_variant = item.photo.variant(:card)
        full_variant = item.photo.variant(:full)

        # Process the variants - .image.blob gets the variant's blob, not the original
        thumb_blob = thumb_variant.processed.image.blob
        card_blob = card_variant.processed.image.blob
        full_blob = full_variant.processed.image.blob
        original_blob = item.photo.blob

        # All variants should be WebP format
        expect(thumb_blob.content_type).to eq("image/webp")
        expect(card_blob.content_type).to eq("image/webp")
        expect(full_blob.content_type).to eq("image/webp")

        # Variant blobs should differ from original
        expect(thumb_blob.id).not_to eq(original_blob.id)
        expect(card_blob.id).not_to eq(original_blob.id)
        expect(full_blob.id).not_to eq(original_blob.id)

        # Verify WebP magic bytes (RIFF....WEBP header)
        thumb_bytes = thumb_blob.download
        expect(thumb_bytes[0..3]).to eq("RIFF")
        expect(thumb_bytes[8..11]).to eq("WEBP")
      end

      it "keeps the original photo as-is" do
        original_blob = item.photo.blob
        expect(original_blob.content_type).to eq("image/jpeg")
        expect(original_blob.filename.to_s).to eq("dish.jpg")
      end

      it "preprocesses the card variant on upload" do
        patch_with_photo(photo: jpeg_file)
        item.reload

        # Card variant should be preprocessed (representation should process without error)
        card_variant = item.photo.variant(:card)
        expect(card_variant).to be_present
        expect { card_variant.processed }.not_to raise_error
      end
    end
  end

  it "404s non-admins" do
    patch "/api/v1/admin/items/#{item.id}",
          params: { name: "nope" }.to_json,
          headers: auth_headers_for(create(:user)).merge("Content-Type" => "application/json")

    expect(response).to have_http_status(:not_found)
    expect(item.reload.name).not_to eq("nope")
  end

  # The restaurant-verified lock has to hold on every admin edit path, not
  # just the edit_item tool, or a second admin can quietly undo it.
  it "refuses a dish another user restaurant-verified" do
    item.mark_restaurant_verified!(create(:user, :admin))

    patch_item(name: "nope")

    expect(response).to have_http_status(:forbidden)
    expect(response.parsed_body["error"]).to eq("restaurant_verified")
    expect(item.reload.name).not_to eq("nope")
  end
end
