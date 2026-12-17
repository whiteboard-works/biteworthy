# frozen_string_literal: true

# One vision call that read a restaurant's identity off uploaded photos
# (`Restaurants::ReadPhotos`). Holds no photo and nothing that was read:
# it is the daily counter, the spend ledger, and the record of a flag.
class RestaurantPhotoRead < ApplicationRecord
  OUTCOMES = %w[pending read off_topic hostile failed].freeze

  belongs_to :user, optional: true

  validates :outcome, inclusion: { in: OUTCOMES }

  scope :last_24h, -> { where(created_at: 24.hours.ago..) }
  # A read that errored before anything was billed gave the person
  # nothing and cost nothing, so it does not use up their day. One that
  # was billed does: otherwise an input that always fails after the call
  # would be an uncapped way to spend the shared budget.
  scope :counted,  -> { where.not(outcome: "failed").or(where(api_cost_cents: 1..)) }

  def record_api_usage!(usage, model:)
    return self if usage.blank?

    update!(model: model, api_cost_cents: api_cost_cents + Ingestion::UsageCost.cents(usage, model: model))
    self
  end
end
