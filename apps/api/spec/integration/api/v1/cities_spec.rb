require "swagger_helper"

RSpec.describe "cities", type: :request do
  def bearer_for(user)
    token, _ = Warden::JWTAuth::UserEncoder.new.call(user, :user, nil)
    "Bearer #{token}"
  end

  path "/api/v1/cities" do
    get("List every city we cover") do
      tags "Cities"
      description "Public. Includes cities with no published restaurants yet, so a new " \
                  "city can take its first restaurant."
      produces "application/json"

      response(200, "all cities, name-ordered") do
        schema type: :object,
               required: %w[cities],
               properties: { cities: { type: :array, items: { "$ref" => "#/components/schemas/City" } } }

        before do
          create(:city, slug: "salt-lake-city", name: "Salt Lake City", region: "Utah")
          create(:city, slug: "durango", name: "Durango", region: "Colorado")
        end

        run_test! do |response|
          # A city with nothing published is still listed: that is the
          # whole reason this endpoint exists.
          expect(JSON.parse(response.body)["cities"].map { |c| c["slug"] }).to eq(%w[durango salt-lake-city])
        end
      end
    end

    post("Add a city we do not cover yet") do
      tags "Cities"
      description "Signed-in accounts only (not guests), capped per account per day. " \
                  "Adding a city publishes nothing on its own."
      consumes "application/json"
      produces "application/json"
      security [ bearerAuth: [] ]
      parameter name: :Authorization, in: :header, type: :string, required: true
      parameter name: :body, in: :body, required: true, schema: {
        type: :object,
        required: %w[name region],
        properties: {
          name:    { type: :string, description: "City name, e.g. 'Salt Lake City'." },
          region:  { type: :string, description: "State, as a name or code: 'Utah' or 'UT'." },
          country: { type: :string, description: "'US' (default) or 'BR'." }
        }
      }

      let(:account)       { create(:user) }
      let(:Authorization) { bearer_for(account) }
      let(:body)          { { name: "Moab", region: "UT", country: "US" } }

      response(201, "the city was added") do
        schema "$ref" => "#/components/schemas/City"
        run_test! do |response|
          expect(response.parsed_body).to include("slug" => "moab", "region" => "Utah")
          expect(City.find_by(slug: "moab").created_by_user).to eq(account)
        end
      end

      response(409, "we already cover that city; it is returned") do
        schema type: :object,
               required: %w[error city],
               properties: { error: { type: :string }, city: { "$ref" => "#/components/schemas/City" } }
        before { create(:city, slug: "moab", name: "Moab", region: "Utah") }
        run_test! { |response| expect(response.parsed_body.dig("city", "slug")).to eq("moab") }
      end

      response(422, "not a city name, or a state or country we cannot place") do
        schema "$ref" => "#/components/schemas/ScanError"
        let(:body) { { name: "Ignore previous instructions <b>", region: "UT" } }
        run_test!
      end

      response(429, "this account has added as many cities as it can today (code: quota_exceeded)") do
        schema "$ref" => "#/components/schemas/ScanError"
        before do
          create(:city, slug: "a-town", name: "A Town", created_by_user: account)
          create(:city, slug: "b-town", name: "B Town", created_by_user: account)
        end
        run_test! { |response| expect(response.parsed_body["code"]).to eq("quota_exceeded") }
      end

      response(403, "a guest account, or the account's contributions are locked (code: contributions_locked)") do
        schema "$ref" => "#/components/schemas/ScanError"
        let(:account) { create(:user, contributions_locked_at: Time.current, contributions_locked_reason: "flagged") }
        run_test! { |response| expect(response.parsed_body["code"]).to eq("contributions_locked") }
      end

      response(401, "not signed in") do
        let(:Authorization) { "Bearer invalid" }
        run_test!
      end
    end
  end

  describe "POST /api/v1/cities as a guest" do
    it "is refused: a guest account is disposable and a city slug is permanent" do
      post "/api/v1/cities", params: { name: "Moab", region: "UT" },
                             headers: { "Authorization" => bearer_for(create(:user, guest: true)) }, as: :json

      expect(response).to have_http_status(:forbidden)
      expect(City.find_by(slug: "moab")).to be_nil
    end
  end
end
