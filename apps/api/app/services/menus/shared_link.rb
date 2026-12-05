# frozen_string_literal: true

module Menus
  # What a pasted share link says its sender avoids, for saving as a diner.
  #
  # The Share button makes three kinds of link: `/r/<slug>?p=<token>` (a
  # filter), `/r/<slug>?profile=<preset>` (a diet), and the bare
  # `/r/<slug>` when nothing was filtered. The first two can be read; the
  # third has nothing in it, and says so.
  #
  # A token carries the filter as it was applied: every avoided node with
  # its whole subtree already expanded ("dairy" and its ninety cheeses).
  # Saved like that, the diner would show ninety chips, and removing
  # "dairy" would leave the cheeses hiding dishes. So the lists are folded
  # back to the nodes that cover them. `Subtree` expands those again on
  # every menu, so the diner hides exactly what the link hides today.
  class SharedLink
    TOKEN = /[?&](?:p|profile_token)=([A-Za-z0-9_-]+)/
    PRESET = /[?&]profile=([A-Za-z0-9_-]+)/
    FIRST_TOKEN_RUN = /[A-Za-z0-9_-]+/
    # Longer than any link the app makes; nothing past this is read.
    MAX_LENGTH = 16_384

    # `message` is written for the person who pasted the link.
    class Unusable < StandardError; end

    Profile = Struct.new(:avoid_ingredient_ids, :avoid_tag_ids, :strictness, keyword_init: true) do
      def to_diner_attributes = to_h
    end

    class << self
      def read(text)
        text = text.to_s.strip
        raise Unusable, not_a_link if text.length > MAX_LENGTH

        if (token = text[TOKEN, 1])
          from_token(token)
        elsif (slug = text[PRESET, 1])
          from_preset(slug)
        elsif text.match?(%r{\Ahttps?://}i)
          raise Unusable, text.include?("/r/") ? no_filter : not_a_link
        else
          # A token on its own, perhaps with the quote marks or full stop
          # it was sent with.
          from_token(text[FIRST_TOKEN_RUN].to_s)
        end
      end

      private

      def from_token(token)
        decoded = Filter.decode_token(token)
        folded(decoded.avoid_ingredient_ids, decoded.avoid_tag_ids, decoded.strictness)
      rescue ProfileToken::InvalidTokenError => e
        raise Unusable, case e.message
        when /expired/         then "That link has expired. Ask them to share a new one."
        when /no longer exists/ then "That link is out of date. Ask them to share a new one."
        else not_a_link
        end
      end

      def from_preset(slug)
        preset = DietaryProfile.includes(:dietary_profile_ingredients, :dietary_profile_tags).find_by(slug: slug)
        raise Unusable, not_a_link unless preset

        folded(preset.avoid_ingredient_ids, preset.avoid_tag_ids, Filter::DEFAULT_STRICTNESS)
      end

      def folded(ingredient_ids, tag_ids, strictness)
        Profile.new(avoid_ingredient_ids: Subtree.ingredient_roots(ingredient_ids),
                    avoid_tag_ids:        Subtree.tag_roots(tag_ids),
                    strictness:           strictness)
      end

      def no_filter
        "That link has no filter in it. Ask them to share it from a menu with their filter on."
      end

      def not_a_link = "That doesn't look like a BiteWorthy filter link."
    end
  end
end
