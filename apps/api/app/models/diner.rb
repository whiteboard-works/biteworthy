# frozen_string_literal: true

# Someone the account holder orders for: a spouse, a child, a friend. Held
# on one account only — never shared, searchable, or linked to another
# user. The avoid lists are a safety filter exactly like the holder's own
# (`UserProfile`), and `Menus::Filter.build` is the only reader that turns
# them into a menu.
class Diner < ApplicationRecord
  include AvoidListValidation

  MAX_PER_USER    = 10
  NAME_MAX_LENGTH = 40

  belongs_to :user

  # NUL is dropped because Postgres text cannot store it (a 500, not a 422).
  normalizes :name, with: ->(name) { name.delete("\u0000").squish }
  # Reasons are attributed by name, so a name has to pick out one diner.
  validates :name, presence: true, length: { maximum: NAME_MAX_LENGTH },
                   uniqueness: { scope: :user_id, case_sensitive: false }
  # The caller is "You" wherever diners are listed; a diner called the
  # same would make "whose restriction is this?" unanswerable.
  validates :name, exclusion: { in: ->(diner) { [ diner.name ] }, message: "is reserved for you" },
                   if: -> { %w[you me].include?(name.to_s.downcase) }
  validates :strictness, inclusion: { in: UserProfile::STRICTNESS }
  validate :household_has_room, on: :create

  private

  def household_has_room
    return if user.nil? || user.diners.count < MAX_PER_USER

    errors.add(:base, "You can save up to #{MAX_PER_USER} diners")
  end
end
