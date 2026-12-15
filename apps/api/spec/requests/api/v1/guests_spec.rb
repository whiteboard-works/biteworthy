require "rails_helper"

# A guest account lets someone scan a menu before signing up. What must
# hold: the same consent as signup is recorded, a guest can scan and do
# nothing else, and none of the caps can be walked around.
RSpec.describe "Guest accounts", type: :request do
  def make_guest
    post "/api/v1/auth/guest", params: { age_confirmation: true, terms_acceptance: true }, as: :json
  end

  def guest_headers
    make_guest
    { "Authorization" => response.headers["Authorization"] }
  end

  describe "POST /api/v1/auth/guest" do
    it "creates a guest with the signup affirmations recorded and returns its token" do
      expect { make_guest }.to change { User.where(guest: true).count }.by(1)

      expect(response).to have_http_status(:created)
      expect(response.headers["Authorization"]).to start_with("Bearer ")
      guest = User.find_by!(guest: true)
      expect(guest.email).to end_with("@guest.bite-worthy.invalid")
      expect(guest.age_confirmed_at).to be_present
      expect(guest.terms_accepted_at).to be_present
      # Nothing about the account in the body: there is nothing to show.
      expect(response.parsed_body).to eq("guest" => true)
    end

    it "refuses without both affirmations" do
      expect {
        post "/api/v1/auth/guest", params: { age_confirmation: true }, as: :json
      }.not_to change(User, :count)

      expect(response).to have_http_status(:unprocessable_entity)
      expect(response.parsed_body["code"]).to eq("consent_required")
    end

    it "stops at the daily total" do
      stub_const("Api::V1::GuestsController::DAILY_LIMIT_DEFAULT", 1)
      make_guest

      expect { make_guest }.not_to change(User, :count)
      expect(response).to have_http_status(:too_many_requests)
      expect(response.parsed_body["code"]).to eq("guest_limit_reached")
    end
  end

  describe "what a guest may do" do
    let(:restaurant) { create(:restaurant, :published) }
    let(:item)       { create(:item, :published, restaurant: restaurant) }

    it "is refused everywhere that has not opted in, public reads included" do
      headers = guest_headers

      get "/api/v1/profile", headers: headers
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("guest_not_allowed")

      post "/api/v1/items/#{item.id}/reviews", params: { rating: 5 }, headers: headers
      expect(response).to have_http_status(:forbidden)

      post "/api/v1/mcp_tokens", params: { name: "x" }, headers: headers
      expect(response).to have_http_status(:forbidden)

      get "/api/v1/restaurants/#{restaurant.id}/items", headers: headers
      expect(response).to have_http_status(:forbidden)
      expect(Review.count).to eq(0)
    end

    it "cannot delete itself to reset the caps" do
      headers = guest_headers

      expect { delete "/api/v1/auth/signup", headers: headers }.not_to change(User, :count)
      expect(response).to have_http_status(:forbidden)
    end

    it "is refused at the MCP door, where its token would carry every scope" do
      post "/mcp", params: { jsonrpc: "2.0", id: 1, method: "tools/list" }, headers: guest_headers, as: :json

      expect(response).to have_http_status(:unauthorized)
    end

    it "may scan only a restaurant it added, published or not" do
      headers = guest_headers
      guest = User.find_by!(guest: true)

      post "/api/v1/scans", params: { restaurant: restaurant.slug, source_text: "Tacos $3" }, headers: headers, as: :json
      expect(response).to have_http_status(:forbidden)

      own = create(:restaurant, :published, created_by_user: guest)
      post "/api/v1/scans", params: { restaurant: own.slug, source_text: "Tacos $3" }, headers: headers, as: :json
      expect(response).to have_http_status(:created)
    end

    it "may start a scan, and gets the guest quota of three a day" do
      headers = guest_headers
      guest = User.find_by!(guest: true)
      restaurant.update!(created_by_user: guest)
      create_list(:ingestion_run, 2, user: guest, restaurant: restaurant)

      post "/api/v1/scans", params: { restaurant: restaurant.slug, source_text: "Tacos $3" }, headers: headers, as: :json
      expect(response).to have_http_status(:created)

      post "/api/v1/scans", params: { restaurant: restaurant.slug, source_text: "Tacos $3" }, headers: headers, as: :json
      expect(response).to have_http_status(:too_many_requests)
      expect(response.parsed_body["code"]).to eq("quota_exceeded")
    end

    it "is refused once all guests together have used the day's guest scans" do
      stub_const("Ingestion::StartRun::GUEST_DAILY_RUNS_TOTAL_DEFAULT", 2)
      create_list(:ingestion_run, 2, user: create(:user, guest: true), restaurant: restaurant)
      headers = guest_headers
      restaurant.update!(created_by_user: User.where(guest: true).order(:created_at).last)

      post "/api/v1/scans", params: { restaurant: restaurant.slug, source_text: "Tacos $3" }, headers: headers, as: :json

      expect(response).to have_http_status(:too_many_requests)
      expect(response.parsed_body).to include("code" => "guest_quota_exceeded",
                                              "error" => a_string_including("Sign up"))
    end

    it "does not count guests' scans against an account" do
      stub_const("Ingestion::StartRun::GUEST_DAILY_RUNS_TOTAL_DEFAULT", 1)
      create(:ingestion_run, user: create(:user, guest: true), restaurant: restaurant)

      result = Ingestion::StartRun.call(user: create(:user), restaurant: restaurant, source_text: "Tacos $3")

      expect(result.error).to be_nil
    end

    it "may add three restaurants a day and no more" do
      city = create(:city, slug: "durango", name: "Durango")
      headers = guest_headers
      guest = User.find_by!(guest: true)
      create_list(:restaurant, 3, city: city, created_by_user: guest)

      post "/api/v1/restaurants", params: { name: "One More Cafe", city_slug: city.slug }, headers: headers, as: :json

      expect(response).to have_http_status(:too_many_requests)
      expect(response.parsed_body["code"]).to eq("guest_quota_exceeded")
    end

    # Belt and braces: the endpoint that mints a handoff already refuses a
    # guest, and a handoff naming one still resolves to nobody.
    it "cannot be the account behind an app's OAuth grant" do
      origin = "http://www.example.com"
      authorize = "#{origin}/oauth/authorize?client_id=abc&scope=discovery%3Aread"
      resolve = lambda do |user|
        handoff = Oauth::Handoff.mint(user: user, return_to: authorize, origin: origin)
        resumed = Oauth::Handoff.resume_url_for(return_to: authorize, handoff: handoff, origin: origin)
        Oauth::Handoff.resource_owner_for(
          instance_double(ActionDispatch::Request, original_url: resumed,
                                                   params: { Oauth::Handoff::PARAM => handoff })
        )
      end
      account = create(:user)

      expect(resolve.call(account)).to eq(account)
      expect(resolve.call(create(:user, guest: true))).to be_nil
    end
  end
end
