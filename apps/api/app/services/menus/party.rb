# frozen_string_literal: true

module Menus
  # Who the menu is being read for: the caller ("me") and/or the diners
  # saved on their account. `Filter.build` unions their avoid lists and
  # takes the strictest setting among them, so a dish is visible only when
  # it is visible for everyone picked.
  #
  # Nothing here decides visibility — it only resolves a selection into the
  # lists `Filter#reasons_for` reads, and remembers whose each one is so a
  # reason can say "peanut — Max".
  module Party
    ME   = "me"
    UUID = ActiveRecord::ConnectionAdapters::PostgreSQL::OID::Uuid.new

    # `diners=` on an anonymous request. Refused rather than ignored: a
    # session that expired mid-meal would otherwise turn a menu filtered
    # for a child into an unfiltered one.
    class SignInRequired < StandardError
      def message = "Sign in to filter a menu for your saved diners."
    end

    Member = Struct.new(:id, :name, :avoid_ingredient_ids, :avoid_tag_ids, :strictness, keyword_init: true) do
      def label = { id: id, name: name }
    end

    class << self
      # `selection` is the raw `diners` value: comma-separated diner ids,
      # with "me" for the caller. Returns nil when nothing was picked (the
      # filter then behaves as it always has), otherwise the members in
      # the order asked for.
      #
      # Raises ActiveRecord::RecordNotFound for any id that is not one of
      # this user's diners. Dropping it instead would serve a menu that
      # forgot someone the client still shows as picked.
      def resolve(user:, selection:)
        asked = selection.to_s.split(",").map(&:strip).compact_blank
        return nil if asked.empty?
        raise SignInRequired if user.nil?

        # Cast the way the column does, so one diner has one spelling:
        # Postgres would match an uppercase or unhyphenated id anyway.
        ids    = asked.map { |id| id == ME ? ME : (UUID.cast(id) || not_found!(id)) }.uniq
        diners = user.diners.where(id: ids - [ ME ]).index_by(&:id)
        ids.map { |id| id == ME ? me(user) : from_diner(diners[id] || not_found!(id)) }
      end

      def strictest(strictnesses)
        strictnesses.compact.max_by { |s| UserProfile::STRICTNESS.index(s) }
      end

      private

      def not_found!(id) = raise(ActiveRecord::RecordNotFound, "Couldn't find Diner #{id}")

      def me(user)
        profile = user.profile
        Member.new(
          id:                   ME,
          name:                 "You",
          avoid_ingredient_ids: Array(profile&.avoid_ingredient_ids),
          avoid_tag_ids:        Array(profile&.avoid_tag_ids),
          strictness:           profile&.strictness
        )
      end

      def from_diner(diner)
        Member.new(
          id:                   diner.id,
          name:                 diner.name,
          avoid_ingredient_ids: diner.avoid_ingredient_ids,
          avoid_tag_ids:        diner.avoid_tag_ids,
          strictness:           diner.strictness
        )
      end
    end
  end
end
