# frozen_string_literal: true

# One vision call that read a restaurant's identity off uploaded photos
# (`Restaurants::ReadPhotos`). Holds no photo and nothing that was read:
# it is the daily counter, the spend ledger, and the record of a flag.
class RestaurantPhotoRead < ApplicationRecord
  OUTCOMES = %w[pending read off_topic hostile failed].freeze

  belongs_to :user, optional: true

  validates :outcome, inclusion: { in: OUTCOMES }

  scope :last_24h, -> { where(created_at: 24.hours.ago..) }
  # A read that errored gave the person nothing, so it does not use up
  # their day. Its cost still counts toward the spend ceiling.
  scope :counted,  -> { where.not(outcome: "failed") }

  def record_api_usage!(usage, model:)
    return self if usage.blank?

    update!(model: model, api_cost_cents: api_cost_cents + Ingestion::UsageCost.cents(usage, model: model))
    self
  end
end
