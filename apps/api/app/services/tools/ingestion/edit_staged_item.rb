# frozen_string_literal: true

module Tools
  module Ingestion
    # Fix a dish before it reaches the live menu.
    #
    # Fixing data upstream — here, while it is still staged — beats
    # correcting a published dish afterwards, because the correction never
    # has to race a user reading the wrong ingredients.
    class EditStagedItem < Tools::Ingestion::Base
      tool_name "edit_staged_item"
      title "Correct a scanned dish"
      description <<~TEXT
        Correct a staged dish before it is accepted. Editing alone does not
        publish anything; call `accept_items` afterwards (or `accept_staged_items` if not an admin).

        Every field is optional and each list you pass REPLACES that list
        wholesale — send the complete set you want stored, not a delta. Omit
        a field to leave it untouched; pass an empty array to clear it.

        Ingredient and tag slugs must come from `search_taxonomy`. Unknown
        slugs are rejected and nothing is saved.

        Adding a missing allergen ingredient here is the highest-value edit
        you can make: an ingredient we never resolved is one the dietary
        filter cannot hide.

        One asymmetry to know: on a dish that updates an existing menu item
        (`updates_existing_item` in list_staged_items), an empty `prices`
        array does NOT clear the live dish's prices. An empty scanned price
        set means "this scan saw no prices", never "this dish is free".
      TEXT

      input_schema(
        properties: {
          item_id:     { type: "string", description: "The staged dish id from list_staged_items." },
          name:        { type: "string", description: "Corrected dish name." },
          description: { type: "string", description: "Corrected description." },
          ingredient_slugs: {
            type: "array", items: { type: "string" },
            description: "Complete replacement ingredient list, as slugs from search_taxonomy."
          },
          tag_slugs: {
            type: "array", items: { type: "string" },
            description: "Complete replacement tag list, as slugs from search_taxonomy."
          },
          prices: {
            type: "array",
            items: {
              type: "object",
              properties: {
                size:        { type: "string", description: 'Size label, e.g. "Large". Omit for a single price.' },
                price_cents: { type: "integer", description: "Price in minor units. 1250 = $12.50.", minimum: 0 },
                currency:    { type: "string", description: "ISO 4217 code, e.g. BRL. Omit for the restaurant's own currency." }
              },
              required: ["price_cents"],
              additionalProperties: false
            },
            description: "Complete replacement price list."
          },
          addons: {
            type: "array",
            items: {
              type: "object",
              properties: {
                name:        { type: "string" },
                price_cents: { type: "integer", minimum: 0 }
              },
              required: ["name"],
              additionalProperties: false
            },
            description: "Complete replacement add-on list (upsells like 'add guacamole')."
          }
        },
        required: ["item_id"]
      )

      annotations(read_only_hint: false, destructive_hint: false, idempotent_hint: true)

      running_description { "Fixing that dish" }

      def self.perform(context:, item_id:, name: nil, description: nil,
                       ingredient_slugs: nil, tag_slugs: nil, prices: nil, addons: nil)
        item = find_staged_item!(context, item_id)

        if item.item_id.present?
          raise Errors::InvalidArgument,
                "That dish was already accepted and is on the live menu. " \
                "Undo it with undo_staged_item first, or edit the live dish instead."
        end

        attrs = {}
        attrs[:name]        = name        unless name.nil?
        attrs[:description] = description unless description.nil?
        unless ingredient_slugs.nil?
          attrs[:ingredients_payload] =
            human_payload(Ingredient, ingredient_slugs, "ingredient", keep: item.ingredients_payload)
        end
        attrs[:tags_payload] = human_payload(Tag, tag_slugs, "tag", keep: item.tags_payload) unless tag_slugs.nil?
        if attrs.key?(:ingredients_payload) || attrs.key?(:tags_payload)
          attrs[:tags_payload] = rederive_allergen_tags(attrs.fetch(:tags_payload, item.tags_payload),
                                                        attrs.fetch(:ingredients_payload, item.ingredients_payload))
        end
        attrs[:prices_payload]      = normalize_prices(prices)  unless prices.nil?
        attrs[:addons_payload]      = normalize_addons(addons)  unless addons.nil?

        raise Errors::InvalidArgument, "Nothing to change — pass at least one field." if attrs.empty?

        # Clearing the unresolved lists is the point of the edit: whatever we
        # could not match, a human has now spoken to.
        attrs[:unresolved_ingredients] = [] if attrs.key?(:ingredients_payload)
        attrs[:unresolved_tags]        = [] unless tag_slugs.nil?

        item.update!(attrs.merge(decision: "edited", decided_at: Time.current))

        ok(
          scan_id:   item.ingestion_run_id,
          dish:      staged_item_row(item.reload),
          next_step: "Call accept_staged_items to put this on the menu."
        )
      end

      # A human typed these, so a new slug lands at the confidence a human
      # edit earns — the promote path then decides confirmed vs suggested
      # from WHO accepted, which is the existing trust model. Lists replace
      # wholesale, so a reviewer re-sends every slug to add one; a slug the
      # dish already carried keeps its row, or the edit would launder a
      # model guess into a human-verified one.
      MACHINE_SOURCES = GapFillResolveJob::MACHINE_SOURCES

      def self.human_payload(model, slugs, label, keep: [])
        list = Array(slugs).map(&:to_s).reject(&:blank?).uniq
        return [] if list.empty?

        found   = model.where(slug: list).to_a
        missing = list - found.map(&:slug)
        if missing.any?
          raise Errors::InvalidArgument,
                "Unknown #{label} slug(s): #{missing.join(', ')}. Use search_taxonomy to find the right ones."
        end

        kept = Array(keep).select { |row| MACHINE_SOURCES.include?(row["source"]) }.index_by { |row| row["slug"] }
        found.map do |r|
          kept[r.slug] || ::Ingestion::AssociationPayload.dump(slug: r.slug, confidence: 1.0, source: "human")
        end
      end
      private_class_method :human_payload

      # Accept inserts tags_payload as it stands, so the allergen tags must
      # follow the edited ingredients: cheese added means contains-dairy,
      # wheat removed means no contains-gluten. Tags of any other kind
      # (cuisine, diet, a person's own) are left as they are.
      def self.rederive_allergen_tags(tags, ingredients)
        paths = Ingredient.where(slug: ingredients.map { |r| r["slug"] }).pluck(:slug, :path).to_h
        resolved = ingredients.map do |r|
          { slug: r["slug"], path: paths[r["slug"]].to_s, confidence: r["confidence"], source: r["source"] }
        end
        kept = Array(tags).reject { |row| row["source"] == "ingredient_derived" }
        derived = ::Ingestion::TagDeriver::Allergen.call(resolved_ingredients: resolved)
                    .reject { |t| kept.any? { |row| row["slug"] == t[:slug] } }
                    .map { |t| ::Ingestion::AssociationPayload.load(t).dump }
        kept + derived
      end
      private_class_method :rederive_allergen_tags

      def self.normalize_prices(rows)
        Array(rows).filter_map do |row|
          row   = row.with_indifferent_access
          cents = row[:price_cents]
          next if cents.nil?
          raise Errors::InvalidArgument, "price_cents must be a whole number of cents." unless cents.to_s.match?(/\A\d+\z/)

          currency = row[:currency].presence&.upcase
          raise Errors::InvalidArgument, "currency must be an ISO 4217 code, e.g. BRL." if currency && !currency.match?(::Ingestion::Currency::ISO)

          { "size" => row[:size], "price_cents" => cents.to_i, "currency" => currency }.compact
        end
      end
      private_class_method :normalize_prices

      def self.normalize_addons(rows)
        Array(rows).filter_map do |row|
          row        = row.with_indifferent_access
          addon_name = row[:name].to_s.strip
          next if addon_name.blank?

          { "name" => addon_name, "price_cents" => row[:price_cents]&.to_i, "source" => "human" }.compact
        end
      end
      private_class_method :normalize_addons
    end
  end
end
