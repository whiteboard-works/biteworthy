# frozen_string_literal: true

module Menus
  # Who the caller is avoiding, and how strict they want us to be.
  #
  # This used to live inside Api::V1::ItemsController. It moved here when
  # the MCP tool layer landed: `get_menu` and `GET /restaurants/:id/items`
  # must answer "why is this hidden?" identically, and two copies of
  # `reasons_for` would drift. `reasons_for` below is now the ONLY
  # implementation of the rule — web and mobile render the `status` /
  # `reasons` they receive and never recompute them.
  #
  # Precedence when building: an explicit share token beats a named preset,
  # which beats the signed-in user's saved profile, which beats no filter
  # at all. `strictness` is separately overridable at every level so the
  # strict-mode toggle still works on a shared link.
  #
  # A token or preset never *drops* a signed-in user's own avoids: they are
  # added on top. "Celiac restaurants" still means celiac-safe, but someone
  # with a peanut allergy who follows that link — or a friend's share link —
  # must not be shown a menu that forgot their peanuts.
  #
  # `diners:` picks who the menu is for (`Party`): the caller and/or the
  # diners saved on their account. Their lists are unioned and the
  # strictest setting among them applies. It is the one way the caller's
  # own avoids can be left out — by not picking "me" — because ordering for
  # the kids alone is what the switcher is for.
  Filter = Struct.new(
    :avoid_ingredient_ids,
    :avoid_tag_ids,
    :strictness,
    :source,
    :preset_slug,
    :party,
    :guest_taste,
    keyword_init: true
  )

  class Filter
    DEFAULT_STRICTNESS = "balanced"
    TASTE_PARAMS = %i[liked_ingredient_ids liked_tag_ids disliked_ingredient_ids disliked_tag_ids].freeze
    MAX_GUEST_TASTE_IDS = 50

    class << self
      # Raises ProfileToken::InvalidTokenError for a malformed token and
      # ActiveRecord::RecordNotFound for an unknown preset slug or diner,
      # and Party::SignInRequired for `diners:` without a user — callers
      # decide how to surface each.
      #
      # `taste:` is an anonymous caller's likes and dislikes, as the four
      # `TASTE_PARAMS` of comma-separated ids. It only ranks, and a
      # signed-in caller's saved profile is used instead.
      def build(user: nil, profile_token: nil, preset_slug: nil, strictness: nil, diners: nil, taste: nil)
        override = normalize_strictness(strictness)
        party    = Party.resolve(user: user, selection: diners)

        filter =
          if profile_token.present?
            # With a party, the token keeps its own strictness and `seat`
            # weighs the override against it.
            from_token(profile_token, strictness: (override unless party))
          elsif preset_slug.present?
            # A preset link sets the avoid lists (that is what clicking
            # "celiac restaurants" means) — plus the user's own, below — and
            # must not quietly relax a signed-in user's caution level
            # either: their saved strictness rides along unless overridden.
            from_preset(preset_slug, strictness: (override || user&.profile&.strictness unless party))
          elsif party
            from_party
          elsif user&.profile
            from_user_profile(user.profile, strictness: override)
          else
            none(strictness: override)
          end

        if party
          filter = seat(filter, party, override: override, preset_default: preset_slug.present? && profile_token.blank?)
        elsif filter.source.in?(%w[profile_token preset])
          filter = with_own_avoids(filter, user&.profile)
        end
        filter.guest_taste = guest_taste(taste) if user.nil?
        resolve_subtrees(filter)
      end

      # Ids arrive straight off a query string and end up in a `uuid[]`
      # cast, so anything that is not a UUID is dropped here, and the
      # lists are capped: nobody likes more than fifty things by hand.
      def guest_taste(taste)
        return nil if taste.blank?

        TasteScoring::Signals.new(**TASTE_PARAMS.index_with do |key|
          taste[key].to_s.downcase.split(",").grep(ProfileToken::UUID).first(MAX_GUEST_TASTE_IDS)
        end)
      end
      private :guest_taste

      # Everyone picked adds their avoids; nobody's are dropped. Strictness
      # is the strictest at the table, and never below what a share token
      # asked for. A preset's own "balanced" is only a fallback, so it does
      # not outrank a relaxed table (the same as a preset viewed alone).
      #
      # `?strictness=` can raise that but not lower it. On the caller's own
      # menu the toggle is theirs to relax; here it would be one person's
      # toggle relaxing a strict setting saved for someone else.
      def seat(filter, party, override:, preset_default:)
        filter.avoid_ingredient_ids = Array(filter.avoid_ingredient_ids) | party.flat_map(&:avoid_ingredient_ids)
        filter.avoid_tag_ids        = Array(filter.avoid_tag_ids)        | party.flat_map(&:avoid_tag_ids)
        base                        = preset_default ? nil : filter.strictness
        filter.strictness           = Party.strictest([ override, base, *party.map(&:strictness) ]) ||
                                      DEFAULT_STRICTNESS
        filter.party                = party
        filter
      end
      private :seat

      def with_own_avoids(filter, profile)
        return filter if profile.nil?

        filter.avoid_ingredient_ids = (Array(filter.avoid_ingredient_ids) | Array(profile.avoid_ingredient_ids))
        filter.avoid_tag_ids        = (Array(filter.avoid_tag_ids) | Array(profile.avoid_tag_ids))
        filter
      end
      private :with_own_avoids

      # Avoiding a node means avoiding everything under it — "I avoid
      # dairy" has to hide the dish tagged `dairy-cheddar`. Applied once
      # here rather than in each `from_*` so no source can be added that
      # quietly skips it. Public because `Cities::RestaurantRanking`
      # counts the same dishes in SQL and has to expand the same way, or
      # its `visible_count` outruns the menu it links to.
      def resolve_subtrees(filter)
        filter.avoid_ingredient_ids = Subtree.ingredient_ids(filter.avoid_ingredient_ids)
        filter.avoid_tag_ids        = Subtree.tag_ids(filter.avoid_tag_ids)
        resolve_party_subtrees(filter.party) if filter.party
        filter
      end

      # Each member's own list, expanded the same way, so "whose
      # restriction is this?" is answered against the same subtree that
      # hid the dish.
      def resolve_party_subtrees(party)
        ingredients = Subtree.ingredient_ids_each(party.map(&:avoid_ingredient_ids))
        tags        = Subtree.tag_ids_each(party.map(&:avoid_tag_ids))
        party.each_with_index do |member, i|
          member.avoid_ingredient_ids = ingredients[i]
          member.avoid_tag_ids        = tags[i]
        end
      end
      private :resolve_party_subtrees

      # What a share token says, once it is known to name real
      # ingredients and tags. Raises ProfileToken::InvalidTokenError.
      def decode_token(token)
        ProfileToken.decode(token).tap { |decoded| verify_token_ids!(decoded) }
      end

      def from_token(token, strictness: nil)
        decoded = decode_token(token)
        new(
          avoid_ingredient_ids: decoded.avoid_ingredient_ids,
          avoid_tag_ids:        decoded.avoid_tag_ids,
          strictness:           strictness || decoded.strictness,
          source:               "profile_token",
          preset_slug:          nil
        )
      end

      # A shared link is a claim: *this menu is filtered to my profile*.
      # `ProfileToken.decode` can only check the shape of what it was
      # handed, and a well-formed UUID naming nothing expands to no
      # subtree and matches no dish — so the claim would be made over a
      # menu that is not filtered at all. Shape alone therefore does not
      # close the hole it looks like it closes; membership does, and it
      # is checked here because this is the layer that already has the
      # database. Caught by Codex on #605.
      #
      # **Refusing the whole token is the point.** These ids can go stale
      # when an admin removes a taxonomy node, which is exactly when the
      # link stops meaning what it says — and "this link is no longer
      # valid" (`ItemsController` turns it into a 422) is a far better
      # answer to someone with an allergy than a menu quietly missing one
      # of its reasons. That is the opposite of the call in
      # `UserProfile#avoid_ids_are_real`, deliberately: there, refusing a
      # stale id would lock a person out of editing their own filter, so
      # only newly-added ids are checked. The person can fix a profile.
      # Nobody can fix a link.
      def verify_token_ids!(decoded)
        missing = unresolved(decoded.avoid_ingredient_ids, Ingredient) +
                  unresolved(decoded.avoid_tag_ids, Tag)
        return if missing.empty?

        raise ProfileToken::InvalidTokenError,
              "refers to #{missing.size} ingredient or tag that no longer exists"
      end

      # **Compared case-insensitively, because only one side is canonical.**
      # Postgres matches a `uuid` by value, so `where(id:)` finds the row
      # whatever case the token used — but `pluck` hands back the
      # canonical lowercase, so a plain `ids - found` would report an
      # uppercase id as missing and refuse a link that has always worked.
      # These strings never went through the `uuid[]` attribute cast that
      # normalizes them everywhere else (`UserProfile` gets that for
      # free); they came straight out of a base64 payload. Caught by
      # Codex on #605.
      def unresolved(ids, klass)
        return [] if ids.empty?

        found = klass.where(id: ids).pluck(:id).map(&:downcase)
        ids.reject { |id| found.include?(id.downcase) }
      end

      def from_preset(slug, strictness: nil)
        preset = DietaryProfile.includes(:dietary_profile_ingredients, :dietary_profile_tags)
                               .find_by!(slug: slug)
        new(
          avoid_ingredient_ids: preset.avoid_ingredient_ids,
          avoid_tag_ids:        preset.avoid_tag_ids,
          strictness:           strictness || DEFAULT_STRICTNESS,
          source:               "preset",
          preset_slug:          preset.slug
        )
      end

      def from_user_profile(profile, strictness: nil)
        new(
          avoid_ingredient_ids: profile.avoid_ingredient_ids,
          avoid_tag_ids:        profile.avoid_tag_ids,
          strictness:           strictness || profile.strictness,
          source:               "user_profile",
          preset_slug:          nil
        )
      end

      # The table's own lists are added by `seat`.
      def from_party
        new(avoid_ingredient_ids: [], avoid_tag_ids: [], strictness: nil, source: "diners", preset_slug: nil)
      end

      def none(strictness: nil)
        new(
          avoid_ingredient_ids: [],
          avoid_tag_ids:        [],
          strictness:           strictness || DEFAULT_STRICTNESS,
          source:               "none",
          preset_slug:          nil
        )
      end

      # Unknown values fall through to nil so the caller's own default
      # wins — an unrecognized ?strictness= must not silently relax a
      # strict profile.
      def normalize_strictness(value)
        return nil if value.blank?
        UserProfile::STRICTNESS.include?(value) ? value : nil
      end
    end

    # Compute reasons WHY this item would be hidden under this filter.
    # An empty array means the item passes. Each reason carries display
    # strings (`*_name`, `*_family`) so the client's HiddenReasonChip is
    # a pure render with no second roundtrip. When diners were picked,
    # each reason also names whose restriction it is (`diners`); an empty
    # list means it came from the preset, share link, or `?strictness=`.
    def reasons_for(item, labels)
      reasons = []

      (item.denormalized_ingredient_ids & avoid_ingredient_ids).each do |ing_id|
        ing = labels[:ingredients][ing_id]
        reasons << attributed({
          kind:              "avoid_ingredient",
          ingredient_id:     ing_id,
          ingredient_name:   ing&.dig(:name),
          ingredient_family: ing&.dig(:family)
        }) { |member| member.avoid_ingredient_ids.include?(ing_id) }
      end
      (item.denormalized_tag_ids & avoid_tag_ids).each do |tag_id|
        tag = labels[:tags][tag_id]
        reasons << attributed({
          kind:       "avoid_tag",
          tag_id:     tag_id,
          tag_name:   tag&.dig(:name),
          tag_family: tag&.dig(:family)
        }) { |member| member.avoid_tag_ids.include?(tag_id) }
      end
      if strictness == "strict" && item.confidence != "confirmed"
        reasons << attributed({ kind: "unconfirmed_strict", confidence: item.confidence }) do |member|
          member.strictness == "strict"
        end
      end

      reasons
    end

    # Taste signals come from the signed-in user's saved profile, topped
    # up with implicit signals (favorited dishes, and dishes they rated)
    # so Top Picks show before anyone has taken the taste quiz. Presets
    # and share tokens carry no taste of their own, but a signed-in viewer
    # on one still gets picks from *their* taste — the same way their own
    # avoids ride along (`build`). Ids that also sit in an avoid list are
    # subtracted here: filter wins, and an avoided id never scores (Phase
    # 8.1 contract).
    #
    # No taste at all when diners were picked and the caller is not one of
    # them: their likes say nothing about a menu read for someone else.
    #
    # An anonymous caller's come from the request instead (`guest_taste`).
    #
    # Liking or disliking a node covers everything under it, the same as
    # avoiding one: "I don't like olives" has to find the kalamata.
    def taste_signals_for(user)
      return scoreable(guest_taste) if user.nil?
      return nil unless user.profile
      return nil if party && party.none? { |member| member.id == Party::ME }

      p        = user.profile
      implicit = ImplicitTasteSignals.for_user(user)

      # Explicit wins per id: an id the profile calls out, in either
      # direction, overrides whatever the implicit signal said. Only an
      # id the profile is silent on falls back to the implicit read.
      liked_ingredient_ids    = p.liked_ingredient_ids | (implicit.liked_ingredient_ids - p.disliked_ingredient_ids)
      liked_tag_ids           = p.liked_tag_ids           | (implicit.liked_tag_ids - p.disliked_tag_ids)
      disliked_ingredient_ids = p.disliked_ingredient_ids | (implicit.disliked_ingredient_ids - p.liked_ingredient_ids)
      disliked_tag_ids        = p.disliked_tag_ids        | (implicit.disliked_tag_ids - p.liked_tag_ids)

      scoreable(TasteScoring::Signals.new(
        liked_ingredient_ids:    liked_ingredient_ids,
        liked_tag_ids:           liked_tag_ids,
        disliked_ingredient_ids: disliked_ingredient_ids,
        disliked_tag_ids:        disliked_tag_ids
      ))
    end

    def scoreable(signals)
      return nil if signals.nil?

      liked_ingredients, disliked_ingredients =
        taste_subtrees(Ingredient, signals.liked_ingredient_ids, signals.disliked_ingredient_ids)
      liked_tags, disliked_tags = taste_subtrees(Tag, signals.liked_tag_ids, signals.disliked_tag_ids)

      TasteScoring::Signals.new(
        liked_ingredient_ids:    liked_ingredients    - avoid_ingredient_ids,
        liked_tag_ids:           liked_tags           - avoid_tag_ids,
        disliked_ingredient_ids: disliked_ingredients - avoid_ingredient_ids,
        disliked_tag_ids:        disliked_tags        - avoid_tag_ids
      )
    end

    # Both lists widened to their subtrees, each node following the
    # nearest pick above it: dislike dairy, like cheese, dislike blue
    # cheese leaves brie liked and blue cheese disliked, rather than the
    # overlaps cancelling out. An id on both lists says nothing either way.
    def taste_subtrees(model, liked, disliked)
      both  = liked & disliked
      picks = (liked - both).map { |id| [ id, :liked ] } + (disliked - both).map { |id| [ id, :disliked ] }
      lists = picks.map { |id, _| [ id ] }
      under = model == Ingredient ? Subtree.ingredient_ids_each(lists) : Subtree.tag_ids_each(lists)

      # A pick under another has the smaller subtree, so widest first
      # lets the nearer pick overwrite the farther one.
      side_of = {}
      picks.zip(under).sort_by { |_, ids| -ids.size }.each do |(_, side), ids|
        ids.each { |id| side_of[id] = side }
      end
      side_of.keys.partition { |id| side_of[id] == :liked }
    end

    # False once a saved diner is at the table.
    def caller_only?
      party.nil? || party.all? { |member| member.id == Party::ME }
    end

    def summary
      {
        source:               source,
        preset_slug:          preset_slug,
        strictness:           strictness,
        avoid_ingredient_ids: avoid_ingredient_ids,
        avoid_tag_ids:        avoid_tag_ids,
        # Who the menu was filtered for; empty unless diners were picked.
        diners:               Array(party).map(&:label)
      }
    end

    private

    def attributed(reason)
      return reason if party.nil?

      reason.merge(diners: party.select { |member| yield member }.map(&:label))
    end
  end
end
