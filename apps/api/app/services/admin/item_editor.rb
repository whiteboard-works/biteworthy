# frozen_string_literal: true

# Applies an admin's edits to a live Item. Everything an admin can
# reach through the web /admin item panel lands here so the safety
# rules live in one place:
#
#   - Ingredient/tag joins are synced from slug lists. New rows default
#     to `confidence: "confirmed", source: "human"` (an admin IS the
#     trusted source — same convention SuggestionResolver#apply! uses).
#     Pass `added_confidence: "suggested"` or `"inferred"` to mark only
#     the rows ADDED in that request as a cautionary guess. Those land
#     `source: "derived"` so ConfidenceMapper's TRUSTED_SOURCES
#     (match/human/owner) will never remap them to confirmed — `derived`
#     is the existing check-constraint value for name/keyword inference,
#     and map_confidence always keeps it at suggested. Kept rows are
#     left untouched. Removals go row-by-row so ItemIngredient/ItemTag's
#     after_destroy callbacks keep the denormalized items.ingredient_ids/
#     tag_ids arrays honest (rebuilt once for the whole edit, not once
#     per row — see Item.defer_denormalization). Never delete_all.
#   - After a name, description, or ingredient-slug change, allergen
#     tags are re-derived the same way staged edits are: drop only
#     `ingredient_derived` rows, recompute from the current ingredients,
#     and leave every other tag (cuisine, diet, a curator's own
#     contains-*) in place. Beer always contributes contains-gluten.
#   - `confidence` on the Item itself is NOT settable here. After a join
#     sync it is re-derived from the weakest current join row (ingredients
#     AND tags, only ever downgraded) so a suggested contains-gluten tag
#     pulls a confirmed dish down to suggested. Graduation still belongs
#     to promote! / confirm_community_associations!.
#   - Variants and modifiers are replaced wholesale from the payload
#     (array order becomes position); they carry no callbacks, so a
#     destroy + recreate inside the transaction is safe.
#
# Raises UnknownSlug (→ 422 with the offenders) rather than silently
# skipping like the ingestion promote path: an admin who typed a bad
# slug deserves to hear about it, whereas the extractor's noise gets
# filtered on purpose.
module Admin
  class ItemEditor
    class UnknownSlug < StandardError
      attr_reader :kind, :slugs

      def initialize(kind, slugs)
        @kind  = kind
        @slugs = slugs
        super("unknown #{kind} slugs: #{slugs.join(', ')}")
      end
    end

    class ForeignSection < StandardError; end

    class InvalidAddedConfidence < StandardError
      attr_reader :value

      def initialize(value)
        @value = value
        super("invalid added_confidence: #{value}")
      end
    end

    # Unverified admin adds use `derived`, not `human`. TRUSTED_SOURCES
    # is match/human/owner — a later remap of a human row would confirm
    # it. `derived` is already on the join check constraints and is the
    # PR 793 source for a name/keyword guess (pizza → wheat).
    UNVERIFIED_SOURCE = "derived"

    # TagDeriver ranks by numeric confidence; live joins store the enum.
    # Keep the enum on the derived tag so a community-accepted
    # suggested/human egg row does not mint a confirmed contains-egg.
    JOIN_CONFIDENCE_NUMERIC = {
      "confirmed" => 1.0,
      "suggested" => 0.9,
      "inferred"  => 0.5
    }.freeze

    def initialize(item)
      @item = item
    end

    # `attrs` keys are all optional — an absent key leaves that facet
    # untouched (a PATCH must be able to rename without restating the
    # whole menu row).
    def call(attrs)
      added_confidence = resolve_added_confidence(attrs[:added_confidence])
      prepared_blob = prepare_photo_blob(attrs)

      begin
        @item.with_lock do
          assign_scalars(attrs)
          assign_section(attrs[:menu_section_id]) if attrs.key?(:menu_section_id)
          handle_photo(attrs, prepared_blob)
          @item.save!

          synced = false
          rederive_allergens = attrs.key?(:name) || attrs.key?(:description)
          Item.defer_denormalization do
            if attrs.key?(:ingredient_slugs)
              sync_ingredients(attrs[:ingredient_slugs], added_confidence)
              synced = true
              rederive_allergens = true
            end
            if attrs.key?(:tag_slugs)
              sync_tags(attrs[:tag_slugs], added_confidence)
              synced = true
            end
            rederive_allergen_tags!(keep_slugs: attrs[:tag_slugs]) if rederive_allergens
          end
          rederive_item_confidence! if synced
          replace_variants(attrs[:variants])         if attrs.key?(:variants)
          replace_modifiers(attrs[:modifiers])       if attrs.key?(:modifiers)
        end
        preprocess_photo_variant if prepared_blob
      ensure
        prepared_blob&.purge unless blob_still_attached?(prepared_blob)
      end
      @item.reload
    end

    private

    def assign_scalars(attrs)
      %i[name description status position].each do |field|
        next unless attrs.key?(field)
        value = attrs[field]
        # position is an integer; others are strings
        if field == :position
          @item[field] = value.to_i if value.present?
        else
          @item[field] = value if value.nil? || value.is_a?(String)
        end
      end
    end

    # A section from another restaurant would make the item unreachable
    # from its own menu.
    def assign_section(section_id)
      if section_id.blank?
        @item.menu_section_id = nil
        return
      end

      section = MenuSection.joins(:menu).find_by(id: section_id, menus: { restaurant_id: @item.restaurant_id })
      raise ForeignSection, "menu_section #{section_id} belongs to another restaurant" if section.nil?

      @item.menu_section_id = section.id
    end

    # Photo can be attached via direct upload (multipart file), signed blob
    # id (from POST /attachments), or removed with a flag. Direct uploads are
    # stored as a blob *before* the item lock so attach inside with_lock is
    # a DB row, not an after_commit tempfile upload. Attach before save! so
    # validation errors surface as 422 instead of silently failing.
    def handle_photo(attrs, prepared_blob)
      if attrs[:remove_photo].to_s == "true"
        @item.photo.purge_later if @item.photo.attached?
        @item.photo_submission_id = nil
        return
      end

      if prepared_blob
        attach_photo_exclusively!(prepared_blob)
        @item.photo_submission_id = nil
      elsif attrs[:photo_signed_id].present?
        attach_photo_exclusively!(attrs[:photo_signed_id])
        @item.photo_submission_id = nil
      end
    end

    def prepare_photo_blob(attrs)
      file = attrs[:photo]
      return unless file.respond_to?(:tempfile)

      bytes = file.tempfile.binmode.read
      file.tempfile.rewind
      ActiveStorage::Blob.create_and_upload!(
        io:           StringIO.new(bytes),
        filename:     file.original_filename.presence || "dish.jpg",
        content_type: file.content_type.presence
      )
    end

    def attach_photo_exclusively!(attachable)
      old_blob_ids = ActiveStorage::Attachment.where(record: @item, name: "photo").pluck(:blob_id)
      @item.photo.attach(attachable)
      keeper_id = @item.photo.blob&.id
      return unless keeper_id

      ActiveStorage::Attachment.where(record: @item, name: "photo")
                               .where.not(blob_id: keeper_id)
                               .delete_all
      ActiveStorage::Blob.where(id: old_blob_ids - [ keeper_id ]).find_each(&:purge_later)
    end

    def blob_still_attached?(blob)
      blob && ActiveStorage::Attachment.exists?(blob_id: blob.id)
    end

    def preprocess_photo_variant
      return unless @item.photo.attached?

      @item.photo.variant(:card).processed
    rescue StandardError => e
      Rails.logger.warn("Variant preprocessing failed: #{e.class} #{e.message}")
    end

    def sync_ingredients(slugs, added_confidence)
      wanted = Ingredient.where(slug: Array(slugs).map(&:to_s).uniq)
      assert_all_found!(:ingredient, slugs, wanted)

      current = @item.item_ingredients.includes(:ingredient).index_by { |row| row.ingredient.slug }
      (current.keys - wanted.map(&:slug)).each { |slug| current.fetch(slug).destroy! }
      (wanted.map(&:slug) - current.keys).each do |slug|
        ItemIngredient.create!(
          item: @item, ingredient: wanted.find { |i| i.slug == slug },
          **added_join_attrs(added_confidence)
        )
      end
    end

    # Mirror EditStagedItem.rederive_allergen_tags on live join rows:
    # strip only ingredient_derived tags, recompute from current
    # ingredients, skip a slug a person already attached by hand.
    # Confidence copies the parent ingredient join — ConfidenceMapper
    # with an admin accept cap would confirm a suggested/human row.
    def rederive_allergen_tags!(keep_slugs: nil)
      keep = Array(keep_slugs).map(&:to_s).to_set
      ItemTag.where(item_id: @item.id, source: "ingredient_derived").includes(:tag).find_each do |row|
        next if keep.include?(row.tag.slug)

        row.destroy!
      end

      resolved = ItemIngredient.where(item_id: @item.id).includes(:ingredient).filter_map do |join|
        ingredient = join.ingredient
        next unless ingredient

        { slug: ingredient.slug, path: ingredient.path.to_s,
          confidence: JOIN_CONFIDENCE_NUMERIC.fetch(join.confidence, 0.0),
          source: join.source,
          join_confidence: join.confidence }
      end
      kept_slugs = ItemTag.where(item_id: @item.id).includes(:tag).map { |row| row.tag.slug }.to_set

      Ingestion::TagDeriver::Allergen.call({ resolved_ingredients: resolved }).each do |row|
        next if kept_slugs.include?(row[:slug])

        tag = Tag.find_by(slug: row[:slug])
        next unless tag

        ItemTag.create!(item: @item, tag: tag,
                        confidence: parent_join_confidence(row[:slug], resolved),
                        source: "ingredient_derived")
      end
    end

    def parent_join_confidence(tag_slug, resolved)
      parent = resolved
               .select { |ing| Ingestion::TagDeriver::Allergen.tag_slugs_for(ing).include?(tag_slug) }
               .max_by { |ing| ing[:confidence].to_f }
      parent&.fetch(:join_confidence, "suggested") || "suggested"
    end

    def sync_tags(slugs, added_confidence)
      wanted = Tag.where(slug: Array(slugs).map(&:to_s).uniq)
      assert_all_found!(:tag, slugs, wanted)

      current = @item.item_tags.includes(:tag).index_by { |row| row.tag.slug }
      (current.keys - wanted.map(&:slug)).each { |slug| current.fetch(slug).destroy! }
      (wanted.map(&:slug) - current.keys).each do |slug|
        ItemTag.create!(
          item: @item, tag: wanted.find { |t| t.slug == slug },
          **added_join_attrs(added_confidence)
        )
      end
    end

    def resolve_added_confidence(value)
      return "confirmed" if value.nil? || value.to_s.strip.empty?

      confidence = value.to_s
      raise InvalidAddedConfidence, confidence unless Item::CONFIDENCE.include?(confidence)

      confidence
    end

    def added_join_attrs(added_confidence)
      if added_confidence == "confirmed"
        { confidence: "confirmed", source: "human" }
      else
        { confidence: added_confidence, source: UNVERIFIED_SOURCE }
      end
    end

    # Weakest current join row, ingredients AND tags. Empty lists stay
    # suggested. Only ever lowers — graduation is confirm_community.
    # Tags count here (unlike promote's ingredient-only dish score)
    # because an admin-added cautionary allergen tag is why this path
    # exists: a suggested contains-gluten must unconfirm the dish.
    def rederive_item_confidence!
      rows = @item.item_ingredients.reload.pluck(:confidence) +
             @item.item_tags.reload.pluck(:confidence)
      weakest = if rows.empty?
        "suggested"
      else
        rows.max_by { |c| Item::CONFIDENCE.index(c) || -1 }
      end

      current_idx = Item::CONFIDENCE.index(@item.confidence) || 1
      weakest_idx = Item::CONFIDENCE.index(weakest) || 1
      @item.update!(confidence: weakest) if weakest_idx > current_idx
    end

    def assert_all_found!(kind, requested, found)
      missing = Array(requested).map(&:to_s).uniq - found.map(&:slug)
      raise UnknownSlug.new(kind, missing) if missing.any?
    end

    def replace_variants(rows)
      @item.item_variants.destroy_all
      local = @item.restaurant.currency
      Array(rows).each_with_index do |row, index|
        price = (row[:price_cents] || row["price_cents"]).presence
        size  = (row[:size] || row["size"]).presence
        # A size with no amount is a real menu row ("Large — market
        # price"), and re-scan writes them. Only a wholly empty row is
        # noise worth dropping.
        next if price.nil? && size.nil?

        @item.item_variants.create!(
          size: size,
          price_cents: price,
          currency: (row[:currency] || row["currency"]).presence || local,
          position: index
        )
      end
    end

    def replace_modifiers(rows)
      @item.item_modifiers.destroy_all
      Array(rows).each do |row|
        name = (row[:name] || row["name"]).to_s.strip
        next if name.empty?

        @item.item_modifiers.create!(
          name: name,
          kind: (row[:kind] || row["kind"]).presence || "addition",
          price_cents: (row[:price_cents] || row["price_cents"]).presence
        )
      end
    end
  end
end
