require "rails_helper"

RSpec.describe IngestionItem, type: :model do
  describe "#promote!" do
    let(:restaurant) { create(:restaurant, :published) }
    let(:run)        { create(:ingestion_run, restaurant: restaurant, status: "staged") }

    let!(:beef)         { create(:ingredient, slug: "meat-beef") }
    let!(:onion)        { create(:ingredient, slug: "vegetable-onion") }
    let!(:cilantro)     { create(:ingredient, slug: "herb-cilantro") }
    let!(:mexican_tag)  { create(:tag, slug: "cuisine-mexican") }

    let(:item) do
      create(:ingestion_item,
             ingestion_run: run, name: "Carne Asada Taco",
             description: "Grilled steak, cilantro, onion, lime.")
    end

    it "creates a real Item with status=published, confidence=confirmed" do
      promoted = item.promote!

      expect(promoted).to be_a(Item)
      expect(promoted.restaurant).to eq(restaurant)
      expect(promoted.name).to       eq("Carne Asada Taco")
      expect(promoted.status).to     eq("published")
      expect(promoted.confidence).to eq("confirmed")
    end

    # A scan resolved before IngredientImplications existed, or a gap-fill
    # retry that reused already-enriched rows, can reach accept with aioli
    # and no egg. Accept is the one door every staged dish goes through,
    # so the implication is enforced here.
    context "when the staged dish carries a compound sauce without its allergen" do
      let!(:aioli)   { create(:ingredient, slug: "condiment-aioli", path: "condiment.aioli") }
      let!(:egg)     { create(:ingredient, slug: "egg", path: "egg") }
      let!(:egg_tag) { create(:tag, slug: "contains-egg", family: "allergen") }

      before do
        item.update!(ingredients_payload: [ { "slug" => "condiment-aioli", "confidence" => 0.9, "source" => "ai" } ],
                     tags_payload: [])
      end

      it "adds the implied ingredient and its allergen tag to the live dish" do
        promoted = item.promote!

        expect(promoted.ingredients).to include(egg)
        expect(promoted.item_ingredients.find_by!(ingredient: egg).source).to eq("derived")
        expect(promoted.tags).to include(egg_tag)
      end

      it "leaves the staged row as it was scanned, so undo and the audit trail see no egg" do
        item.promote!

        expect(item.reload.ingredients_payload.map { |r| r["slug"] }).to eq([ "condiment-aioli" ])
      end

      it "still honours a vegan name claim" do
        item.update!(name: "Vegan Aioli Fries")

        expect(item.promote!.ingredients).not_to include(egg)
      end

      # `edited` is also set by fixing a typo in the description; nothing
      # records that the person meant to remove the egg.
      it "still applies to a dish a person edited" do
        item.update!(decision: "edited", description: "Fixed a typo")

        expect(item.promote!.ingredients).to include(egg)
      end
    end

    # A scan resolved before egg-noodle / beer allergen links kept the
    # old tags_payload. Promote must re-derive so accepting that row
    # cannot publish a dish missing contains-egg / contains-gluten.
    context "when the staged payload predates an allergen derivation link" do
      let!(:egg_noodle) do
        create(:ingredient, slug: "grain-wheat-noodle-egg", path: "grain.wheat.noodle.egg")
      end
      let!(:beer) { create(:ingredient, slug: "alcohol-beer", path: "alcohol.beer") }
      let!(:egg_tag) { create(:tag, slug: "contains-egg", family: "allergen") }
      let!(:gluten_tag) { create(:tag, slug: "contains-gluten", family: "allergen") }

      it "adds contains-egg for egg noodles without rewriting the staged payload" do
        item.update!(
          ingredients_payload: [ { "slug" => "grain-wheat-noodle-egg", "confidence" => 0.95, "source" => "match" } ],
          tags_payload: [ { "slug" => "contains-gluten", "confidence" => 0.95,
                            "source" => "ingredient_derived", "from_source" => "match" } ]
        )

        promoted = item.promote!

        expect(promoted.tags).to include(egg_tag, gluten_tag)
        expect(item.reload.tags_payload.map { |row| row["slug"] }).to eq([ "contains-gluten" ])
      end

      it "adds contains-gluten for beer when the payload listed none" do
        item.update!(
          ingredients_payload: [ { "slug" => "alcohol-beer", "confidence" => 0.95, "source" => "match" } ],
          tags_payload: []
        )

        expect(item.promote!.tags).to include(gluten_tag)
      end

      it "still derives contains-egg after undo restores the stale payload" do
        item.update!(
          ingredients_payload: [ { "slug" => "grain-wheat-noodle-egg", "confidence" => 0.95, "source" => "match" } ],
          tags_payload: [ { "slug" => "contains-gluten", "confidence" => 0.95,
                            "source" => "ingredient_derived", "from_source" => "match" } ]
        )

        item.promote!
        item.reload.undo!

        expect(item.reload.tags_payload.map { |row| row["slug"] }).to eq([ "contains-gluten" ])
        expect(item.promote!.tags).to include(egg_tag)
      end
    end

    # Codex on #925: accepted/rejected payloads can still name the alcohol
    # root after the join rewrite. undo then promote! must not recreate
    # that join even if the stored payload was never rewritten.
    context "when a hard soda's payload still names the alcohol root" do
      let!(:alcohol) { create(:ingredient, slug: "alcohol", path: "alcohol") }
      let!(:beer) { create(:ingredient, slug: "alcohol-beer", path: "alcohol.beer") }
      let!(:celiac) { create(:dietary_profile, slug: "celiac") }

      before do
        celiac.dietary_profile_ingredients.create!(ingredient: beer, rule: "avoid")
        item.update!(
          name: "Hard Ginger Beer",
          description: "",
          ingredients_payload: [ { "slug" => "alcohol", "confidence" => 0.95, "source" => "match" } ],
          tags_payload: []
        )
      end

      it "promotes onto beer so a celiac preset hides the dish" do
        promoted = item.promote!

        expect(promoted.item_ingredients.map(&:ingredient_id)).to eq([ beer.id ])
        expect(item.reload.ingredients_payload.map { |r| r["slug"] }).to eq([ "alcohol" ])
        filter = Menus::Filter.build(preset_slug: "celiac")
        reasons = filter.reasons_for(promoted.reload, Menus::Labels.for_filter([ promoted ], filter))
        expect(reasons).not_to be_empty
      end

      it "does not remap a wine whose payload is the alcohol root" do
        item.update!(name: "House Cabernet")

        expect(item.promote!.item_ingredients.map(&:ingredient_id)).to eq([ alcohol.id ])
      end
    end

    it "sets menu_section from section_name when present" do
      item.update!(section_name: "Tacos")

      promoted = item.promote!

      expect(promoted.menu_section).to be_present
      expect(promoted.menu_section.name).to eq("Tacos")
      expect(promoted.menu_section.menu.restaurant).to eq(restaurant)
    end

    it "creates Menu for restaurant if missing" do
      expect { item.update!(section_name: "Appetizers") && item.promote! }
        .to change { restaurant.reload.menus.count }.by(1)
    end

    it "reuses existing Menu and MenuSection on subsequent promotes" do
      item.update!(section_name: "Entrees")
      first = item.promote!

      other_item = create(:ingestion_item, ingestion_run: run, name: "Second Dish", section_name: "Entrees")
      second = other_item.promote!

      expect(second.menu_section).to eq(first.menu_section)
      expect(restaurant.reload.menus.count).to eq(1)
    end

    it "leaves menu_section nil when section_name is blank" do
      item.update!(section_name: nil)

      promoted = item.promote!

      expect(promoted.menu_section).to be_nil
    end

    it "creates ItemIngredient rows for every resolvable slug in ingredients_payload" do
      promoted = item.promote!

      expect(promoted.ingredients).to contain_exactly(beef, onion, cilantro)
      expect(promoted.item_ingredients.pluck(:confidence).uniq).to eq(["confirmed"])
      expect(promoted.item_ingredients.pluck(:source).uniq).to eq(["human"])
    end

    it "creates ItemTag rows from tags_payload" do
      promoted = item.promote!

      expect(promoted.tags).to contain_exactly(mexican_tag)
      expect(promoted.item_tags.first.source).to eq("human")
    end

    it "skips payload entries whose slug doesn't match the catalog (no-op)" do
      item.update!(
        ingredients_payload: [
          { "slug" => "meat-beef",       "confidence" => 0.97 },
          { "slug" => "vegetable-bigfoot", "confidence" => 0.01 } # not in catalog
        ]
      )

      promoted = item.promote!

      expect(promoted.ingredients).to contain_exactly(beef)
    end

    it "marks the IngestionItem accepted + records decided_at + links to item" do
      promoted = item.promote!

      item.reload
      expect(item.decision).to    eq("accepted")
      expect(item.item).to        eq(promoted)
      expect(item.decided_at).to  be_within(5.seconds).of(Time.current)
    end

    it "is idempotent — re-calling returns the existing Item without dup join rows" do
      first  = item.promote!
      second = item.promote!

      expect(second).to eq(first)
      expect(first.item_ingredients.count).to eq(3)
      expect(first.item_tags.count).to        eq(1)
    end

    it "raises if the IngestionRun has no restaurant" do
      orphan_run  = create(:ingestion_run, restaurant: nil)
      orphan_item = create(:ingestion_item, ingestion_run: orphan_run)

      expect { orphan_item.promote! }.to raise_error(/no restaurant/)
    end

    # Add-on guard — upsell lines nested at extraction become ItemModifier
    # rows on the live Item instead of publishing as their own dishes.
    describe "addons_payload" do
      it "creates an ItemModifier (kind: addition) per addon row" do
        item.update!(addons_payload: [
          { "name" => "guajillo-tomatillo salsa", "price_cents" => 400, "source" => "extract" },
          { "name" => "chicken", "price_cents" => nil, "source" => "guard" }
        ])

        promoted = item.promote!

        expect(promoted.item_modifiers.pluck(:name, :kind, :price_cents)).to contain_exactly(
          ["guajillo-tomatillo salsa", "addition", 400],
          ["chicken", "addition", nil]
        )
      end

      it "creates no modifiers when addons_payload is empty" do
        promoted = item.promote!
        expect(promoted.item_modifiers).to be_empty
      end

      it "skips addon rows without a name" do
        item.update!(addons_payload: [{ "price_cents" => 400, "source" => "extract" }])

        promoted = item.promote!
        expect(promoted.item_modifiers).to be_empty
      end
    end

    # Extraction captures per-size prices into prices_payload; promote!
    # must land them as ItemVariant rows or the data is silently dropped
    # at the exact moment a human confirmed it.
    describe "prices_payload" do
      it "creates an ItemVariant per priced row, preserving payload order" do
        item.update!(prices_payload: [
          { "size" => "small", "price_cents" => 450 },
          { "size" => "large", "price_cents" => 750 }
        ])

        promoted = item.promote!

        expect(promoted.item_variants.order(:position).pluck(:size, :price_cents, :position))
          .to eq([["small", 450, 0], ["large", 750, 1]])
      end

      it "prices them in the restaurant's local currency" do
        restaurant.city.update!(country: "BR")
        item.update!(prices_payload: [{ "size" => nil, "price_cents" => 2490 }])

        promoted = item.promote!

        expect(promoted.item_variants.pluck(:price_cents, :currency)).to eq([[2490, "BRL"]])
      end

      # A clearly printed symbol beats the city: a euro menu in a US
      # city is still in euros.
      it "keeps a currency the scan read off the menu" do
        item.update!(prices_payload: [{ "size" => nil, "price_cents" => 1290, "currency" => "eur" }])

        promoted = item.promote!

        expect(promoted.item_variants.pluck(:price_cents, :currency)).to eq([[1290, "EUR"]])
      end

      it "falls back to the city's currency when the scan's is not an ISO code" do
        restaurant.city.update!(country: "BR")
        item.update!(prices_payload: [{ "size" => nil, "price_cents" => 2490, "currency" => "R$" }])

        promoted = item.promote!

        expect(promoted.item_variants.pluck(:currency)).to eq(["BRL"])
      end

      it "skips rows without a price — a bare size is noise, not a variant" do
        item.update!(prices_payload: [
          { "size" => "market", "price_cents" => nil },
          { "size" => nil, "price_cents" => 1200 }
        ])

        promoted = item.promote!

        expect(promoted.item_variants.pluck(:size, :price_cents)).to eq([[nil, 1200]])
      end

      it "creates no variants when prices_payload is empty" do
        item.update!(prices_payload: [])

        promoted = item.promote!
        expect(promoted.item_variants).to be_empty
      end

      it "does not duplicate variants on idempotent re-promote" do
        item.update!(prices_payload: [{ "size" => nil, "price_cents" => 450 }])

        first  = item.promote!
        second = item.promote!

        expect(second).to eq(first)
        expect(first.item_variants.count).to eq(1)
      end
    end

    # Phase 4.11.3 — when Anthropic vision marked a per-dish photo on
    # the source page (image_bbox jsonb populated by 4.11.2), promote!
    # crops it out and attaches it to the new Item. Must be best-effort
    # so a single bad bbox doesn't block the whole verify queue.
    describe "dish photo attachment" do
      let(:menu_path) { Rails.root.join("spec/fixtures/menus/sample.jpg") }

      before do
        run.inputs.attach(
          io:           File.open(menu_path, "rb"),
          filename:     "menu.jpg",
          content_type: "image/jpeg"
        )
      end

      it "attaches a cropped photo when image_bbox is present" do
        item.update!(image_bbox: { "x" => 0.4, "y" => 0.4, "w" => 0.2, "h" => 0.2 })

        promoted = item.promote!

        expect(promoted.photo).to be_attached
        expect(promoted.photo.content_type).to eq("image/jpeg")
        expect(promoted.photo.byte_size).to be > 0
      end

      it "leaves photo unattached when image_bbox is nil" do
        promoted = item.promote!
        expect(promoted.photo).not_to be_attached
      end

      it "swallows cropper errors so promotion still succeeds" do
        # Bad bbox (x out of range) makes DishPhotoCropper raise. The
        # rescue must keep promotion succeeding without an attachment.
        item.update!(image_bbox: { "x" => 1.5, "y" => 0.1, "w" => 0.1, "h" => 0.1 })

        expect(Rails.logger).to receive(:warn).with(/InvalidBboxError/)
        expect { item.promote! }.not_to raise_error
        expect(item.reload.item.photo).not_to be_attached
        expect(item.decision).to eq("accepted")
      end

      it "leaves photo unattached when the run has no source blob" do
        # Edge case: bbox set but inputs purged (operator cleanup, etc.).
        # Should silently skip rather than blow up.
        run.inputs.purge
        item.update!(image_bbox: { "x" => 0.4, "y" => 0.4, "w" => 0.2, "h" => 0.2 })

        promoted = item.promote!
        expect(promoted.photo).not_to be_attached
      end
    end
  end

  # The chat filters on the scope and the scan screen reads the method; a
  # dish one calls safe and the other calls unvouched would send people to
  # "fix it in chat" and have chat report nothing to fix.
  describe "needing attention" do
    let(:run) { create(:ingestion_run, :staged) }

    def dish(payload, **attrs)
      create(:ingestion_item, ingestion_run: run, ingredients_payload: payload, **attrs)
    end

    it "agrees between the scope and the method for every kind of dish" do
      stated   = dish([ { "slug" => "a", "source" => "match" } ])
      mixed    = dish([ { "slug" => "a", "source" => "match" }, { "slug" => "b", "source" => "ai" } ])
      inferred = dish([ { "slug" => "a", "source" => "derived" }, { "slug" => "b", "source" => "ai" } ])
      empty    = dish([])
      unmatched = dish([ { "slug" => "a", "source" => "match" } ], unresolved_ingredients: [ "mole" ])

      flagged = described_class.needing_attention.where(ingestion_run: run).to_a
      expect(flagged).to contain_exactly(inferred, empty, unmatched)
      [ stated, mixed, inferred, empty, unmatched ].each do |item|
        expect(item.needs_attention?).to eq(flagged.include?(item)), "disagreement on #{item.ingredients_payload}"
      end
    end
  end
end
