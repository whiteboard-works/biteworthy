# frozen_string_literal: true

module Ingestion
  # A scanned price's currency is a model's read of a printed symbol. Only
  # an ISO 4217 code counts; anything else ("R$", "", nil) means the
  # restaurant's own.
  module Currency
    ISO = /\A[A-Z]{3}\z/

    def self.pick(printed, fallback)
      code = printed.to_s.strip.upcase
      code.match?(ISO) ? code : fallback
    end
  end
end
