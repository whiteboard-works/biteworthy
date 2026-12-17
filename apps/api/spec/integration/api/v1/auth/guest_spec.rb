require "swagger_helper"

RSpec.describe "auth/guest", type: :request do
  path "/api/v1/auth/guest" do
    post("Make a guest account, to scan a menu before signing up") do
      tags "Auth"
      description "No email or password. The JWT comes back in the Authorization header. " \
                  "A guest can start and review scans, upload files for them and add a restaurant; " \
                  "every other endpoint answers 403 `guest_not_allowed`. Capped per IP and per day."
      consumes "application/json"
      produces "application/json"
      parameter name: :body, in: :body, required: true, schema: {
        type: :object,
        required: %w[age_confirmation terms_acceptance],
        properties: {
          age_confirmation: { type: :boolean, description: "Must be true: the person is 13 or older." },
          terms_acceptance: { type: :boolean, description: "Must be true: agreement to the Terms and Privacy Policy." }
        }
      }

      response(201, "guest created — JWT in Authorization header") do
        schema type: :object, required: %w[guest], properties: { guest: { type: :boolean } }
        let(:body) { { age_confirmation: true, terms_acceptance: true } }
        run_test! do |response|
          expect(response.headers["Authorization"]).to start_with("Bearer ")
        end
      end

      response(422, "an affirmation is missing") do
        schema "$ref" => "#/components/schemas/ScanError"
        let(:body) { { age_confirmation: true } }
        run_test!
      end

      response(429, "the day's guest accounts are used up") do
        schema "$ref" => "#/components/schemas/ScanError"
        let(:body) { { age_confirmation: true, terms_acceptance: true } }
        before { stub_const("Api::V1::GuestsController::DAILY_LIMIT_DEFAULT", 0) }
        run_test!
      end
    end
  end
end
