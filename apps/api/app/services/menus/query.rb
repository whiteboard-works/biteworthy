# frozen_string_literal: true

module Menus
  # The filtered menu for one restaurant.
  #
  # The filter runs in Ruby and NEVER removes rows: an item the caller
  # can't eat comes back with `status: "hidden"` and a populated
  # `reasons[]`. That is the honest-disclosure contract — a hidden item
  # must always be able to say why — so it has to survive the query.
  #
  # Ranking is separate. With taste signals the response is re-sorted by
  # `taste_score`, ties keeping menu order; otherwise the order is section
  # position (nulls last), then item position, then name. Score never hides anything; it only
  # reorders and highlights.
  #
  # The order used to read `popularity DESC, name ASC`, which was `name
  # ASC` wearing a hat: nothing ever wrote `items.popularity`, so every
  # row tied on the first key. The column is gone.
  #
  # Callers: Api::V1::ItemsController and Tools::Discovery::GetMenu.
  class Query
    # `user` is the signed-in caller (nil when anonymous) and only drives
    # the per-user extras — taste scores, "never hide" overrides, and the
    # saved flag. It does not build the filter; pass that in.
    def initialize(restaurant:, filter:, user: nil, public_host: nil)
      @restaurant  = restaurant
      @filter      = filter
      @user        = user
      @public_host = public_host
    end

    def call
      items = load_items
      {
        restaurant_id: @restaurant.id,
        filter:        @filter.summary,
        items:         serialize_all(items)
      }
    end

    # Single-item payload for the dish detail route. No taste scoring —
    # the detail page never reorders, so paying for the scoring query
    # would buy nothing.
    #
    # Unlike the menu payload (bare denormalized UUID arrays), the detail
    # payload carries the join rows themselves — name plus the
    # honest-disclosure columns (`confidence`, `source`) the strict-mode
    # promise rests on, same shape as the `explain_item` tool. Only here:
    # the 36-item menu path must never join per item.
    def serialize_one(item)
      serialize(
        item,
        labels:        Labels.for_filter([item], @filter),
        override_ids:  override_item_ids([item]),
        review_counts: review_counts_for([item])
      ).merge(
        # Allergens first, then A–Z — a stable order across requests, and
        # the rows a strict-mode user cares about lead the panel.
        detected_ingredients: item.item_ingredients.map do |ii|
          association_row(ii, ii.ingredient).merge(allergen: ii.ingredient&.allergen || false)
        end.sort_by { |row| [row[:allergen] ? 0 : 1, row[:name].to_s] },
        detected_tags: item.item_tags.map { |it| association_row(it, it.tag) }
                           .sort_by { |row| row[:name].to_s },
        # Only on the detail payload. A diner-sourced photo is attributed
        # on the dish page; the menu list does not carry the byline.
        photo_credit: photo_credit_for(item)
      )
    end

    private

    def load_items
      @restaurant.items.published
                 .includes(:menu_section, :item_variants, photo_attachment: :blob)
                 .to_a
                 .sort_by { |item| menu_order_key(item) }
    end

    # Unsectioned dishes sort after every numbered section. Within a
    # section (or among the unsectioned), `items.position` then name.
    def menu_order_key(item)
      section_position = item.menu_section&.position
      [
        section_position.nil? ? 1 : 0,
        section_position || 0,
        item.position,
        item.name.to_s
      ]
    end

    def serialize_all(items)
      labels        = Labels.for_filter(items, @filter)
      override_ids  = override_item_ids(items)
      review_counts = review_counts_for(items)

      signals      = @filter.taste_signals_for(@user)
      scores       = signals&.any? ? TasteScoring.scores_for(restaurant_id: @restaurant.id, signals: signals) : nil
      taste_labels = Labels.for_taste(scores)

      rendered = items.map do |item|
        serialize(item, labels: labels, override_ids: override_ids, review_counts: review_counts,
                        scores: scores, taste_labels: taste_labels)
      end

      # Ties keep the menu's own order: most dishes match nothing in a
      # taste of two or three things, and those should still read as the
      # menu does rather than A to Z.
      rendered = rendered.each_with_index.sort_by { |i, at| [-(i[:taste_score] || 0.0), at] }.map(&:first) if scores
      rendered
    end

    # Keep these keys stable — mobile + web bind to them via generated TS
    # types, and docs/openapi.json should match.
    def serialize(item, labels:, override_ids: Set.new, review_counts: {}, scores: nil, taste_labels: nil)
      reasons   = @filter.reasons_for(item, labels)
      section   = item.menu_section
      score_row = scores&.fetch(item.id, nil)

      {
        id:                 item.id,
        restaurant_id:      item.restaurant_id,
        name:               item.name,
        description:        item.description,
        confidence:         item.confidence,
        ingredient_ids:     item.denormalized_ingredient_ids,
        tag_ids:            item.denormalized_tag_ids,
        menu_section_id:    section&.id,
        menu_section_name:  section&.name,
        menu_section_position: section&.position,
        position:           item.position,
        variants:           item.item_variants.sort_by(&:position).map do |v|
          { size: v.size, price_cents: v.price_cents, currency: v.currency }
        end,
        status:             reasons.empty? ? "visible" : "hidden",
        reasons:            reasons,
        overridden_by_user: override_ids.include?(item.id),
        reviews_count:      review_counts.fetch(item.id, 0),
        photo_url:          photo_url_for(item),
        photo_urls:         photo_urls_for(item),
        # null / [] whenever the caller has no taste signals.
        taste_score:        score_row&.fetch(:score),
        taste_reasons:      taste_reasons_for(score_row, taste_labels),
        # A separate key, not more `taste_reasons` kinds: clients render
        # every taste reason as "because you like…".
        taste_dislikes:     taste_dislikes_for(score_row, taste_labels),
        human_verified:     item.human_verified?,
        human_verified_at:  item.human_verified_at,
        restaurant_verified: item.restaurant_verified?,
        restaurant_verified_at: item.restaurant_verified_at
      }
    end

    # Same row shape as Tools::Discovery::ExplainItem#association_row —
    # the web panel and the MCP tool must tell the same provenance story.
    def association_row(join, record)
      {
        slug:       record&.slug,
        name:       record&.name,
        confidence: join.confidence,
        source:     join.source
      }
    end

    # Tags first, then ingredients, both in the SQL's sorted-uuid order,
    # so the reason chips render in a stable sequence across requests.
    def taste_reasons_for(score_row, taste_labels)
      return [] if score_row.nil?

      labels = taste_labels || Labels::EMPTY
      score_row[:matched_liked_tag_ids].map do |tag_id|
        { kind: "liked_tag", tag_id: tag_id, tag_name: labels[:tags][tag_id]&.dig(:name) }
      end +
        score_row[:matched_liked_ingredient_ids].map do |ing_id|
          { kind: "liked_ingredient", ingredient_id: ing_id,
            ingredient_name: labels[:ingredients][ing_id]&.dig(:name) }
        end
    end

    # What the dish has that the caller said they do not like. It sinks
    # the dish and is named on it; it never hides it.
    def taste_dislikes_for(score_row, taste_labels)
      return [] if score_row.nil?

      labels = taste_labels || Labels::EMPTY
      score_row[:matched_disliked_tag_ids].map do |tag_id|
        { kind: "disliked_tag", tag_id: tag_id, tag_name: labels[:tags][tag_id]&.dig(:name) }
      end +
        score_row[:matched_disliked_ingredient_ids].map do |ing_id|
          { kind: "disliked_ingredient", ingredient_id: ing_id,
            ingredient_name: labels[:ingredients][ing_id]&.dig(:name) }
        end
    end

    # One grouped query so the restaurant page can badge "X reviews" per
    # item without an N+1. Counts only `.visible` reviews — hidden ones
    # must not inflate the public number.
    def review_counts_for(items)
      ids = items.map(&:id)
      return {} if ids.empty?
      Review.visible.where(item_id: ids).group(:item_id).count
    end

    # The caller's "never hide" overrides. Empty Set when anonymous, so
    # `overridden_by_user` stays accurate rather than absent.
    #
    # Also empty when anyone else is at the table: "never hide" was the
    # caller's call about their own restrictions, and the client promotes
    # an overridden dish back into the visible list — which would show a
    # diner's allergen as fine to eat.
    def override_item_ids(items)
      return Set.new unless @user && @filter.caller_only?
      ids = items.map(&:id)
      return Set.new if ids.empty?

      Set.new(UserItemOverride.where(user_id: @user.id, item_id: ids, never_hide: true).pluck(:item_id))
    end

    def photo_credit_for(item)
      submission = item.photo_submission
      return nil unless submission

      { display_name: submission.credit_name }
    end

    def photo_url_for(item)
      return nil unless @public_host
      return nil unless item.photo.attached?

      Rails.application.routes.url_helpers.rails_blob_url(item.photo, host: @public_host)
    end

    def photo_urls_for(item)
      return nil unless @public_host
      return nil unless item.photo.attached?

      {
        thumb: Rails.application.routes.url_helpers.rails_representation_url(
          item.photo.variant(:thumb), host: @public_host
        ),
        card: Rails.application.routes.url_helpers.rails_representation_url(
          item.photo.variant(:card), host: @public_host
        ),
        full: Rails.application.routes.url_helpers.rails_representation_url(
          item.photo.variant(:full), host: @public_host
        )
      }
    end
  end
end
