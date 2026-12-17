# frozen_string_literal: true

module Ingestion
  # Today's community vision spend against its ceiling. Menu scans and
  # restaurant photo reads draw on the same budget, so both doors ask here.
  module DailySpend
    def self.cents
      today = (Time.current.utc.beginning_of_day..)
      IngestionRun.where(created_at: today).sum(:api_cost_cents) +
        RestaurantPhotoRead.where(created_at: today).sum(:api_cost_cents)
    end

    def self.ceiling_cents
      Integer(ENV.fetch("INGESTION_DAILY_COST_CEILING_CENTS", StartRun::DAILY_COST_CEILING_CENTS_DEFAULT))
    end

    def self.reached? = cents >= ceiling_cents
  end
end
