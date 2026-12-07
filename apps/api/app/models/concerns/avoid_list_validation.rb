# frozen_string_literal: true

# The avoid lists are the hard safety filter, wherever they are stored:
# on the account holder's `UserProfile` and on each `Diner` they order for.
module AvoidListValidation
  extend ActiveSupport::Concern

  # The hard safety filter. Everything else on a profile ranks; these two hide.
  AVOID_FIELDS = {
    avoid_ingredient_ids: :ingredient,
    avoid_tag_ids:        :tag
  }.freeze

  included do
    validate :avoid_ids_are_real
  end

  private

  # The avoid lists are the hard safety filter, and they were the only id
  # arrays on this record that nothing checked — the *soft* taste arrays
  # rejected an unknown UUID while these took anything at all. An id
  # matching no taxonomy node never matches a dish, so the save succeeds,
  # the account page says the preference is set, and the filter it exists
  # to drive quietly does nothing.
  #
  # Worse than unknown: a value that is not a UUID casts to NULL on the
  # way into a `uuid[]` column, so `avoid_ingredient_ids: ["peanut"]` — a
  # client sending a slug where an id belongs — stored `[nil]` and
  # reported success.
  #
  # **Only ids this save introduces are checked**, which is one step
  # finer than `UserProfile#taste_ids_exist` and deliberately so. A stored
  # id goes stale when an admin removes a taxonomy node, and these arrays
  # are rewritten wholesale by every settings save — so re-checking an id
  # the client merely echoed back would 422 someone out of editing their
  # own safety filter, which is a worse failure than the one being fixed.
  # A newly-introduced id has no such excuse.
  def avoid_ids_are_real
    AVOID_FIELDS.each do |attr, kind|
      next unless will_save_change_to_attribute?(attr)

      added = self[attr] - Array(attribute_in_database(attr))
      # nil is what an uncastable value leaves behind, so it cannot name
      # which value was wrong — the raw text is gone by the time a
      # validation runs.
      next errors.add(attr, "contains a value that is not a #{kind} id") if added.any?(&:nil?)
      next if added.empty?

      klass   = kind == :ingredient ? Ingredient : Tag
      missing = added.uniq - klass.where(id: added).pluck(:id)
      errors.add(attr, "contains unknown #{kind} ids: #{missing.join(', ')}") if missing.any?
    end
  end
end
