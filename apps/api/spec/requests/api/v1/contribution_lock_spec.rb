require "rails_helper"

# An account whose photo reads were flagged loses every door that takes a
# contribution, and none that it reads through: someone filtering a menu
# for an allergy must not lose that to a false flag.
RSpec.describe "A contribution-locked account", type: :request do
  let(:user)       { create(:user) }
  let(:headers)    { auth_headers_for(user) }
  let!(:city)      { create(:city, slug: "durango", name: "Durango", region: "Colorado") }
  let(:restaurant) { create(:restaurant, :published, city: city) }

  before { user.lock_contributions!("3 photo reads in a day showed no restaurant.") }

  def locked_response
    expect(response).to have_http_status(:forbidden)
    expect(response.parsed_body).to include("code" => "contributions_locked")
  end

  it "cannot upload" do
    file = fixture_file_upload(Rails.root.join("spec/fixtures/menus/sample.jpg"), "image/jpeg")

    expect { post "/api/v1/attachments", params: { file: file }, headers: headers }
      .not_to change(ActiveStorage::Blob, :count)
    locked_response
  end

  # The browser uploads with a ticket instead of its session, and that
  # door has to be shut by the same lock.
  it "cannot get or use an upload ticket" do
    ticket = Attachments::UploadTicket.issue(user)
    file   = fixture_file_upload(Rails.root.join("spec/fixtures/menus/sample.jpg"), "image/jpeg")

    post "/api/v1/attachments/ticket", headers: headers
    locked_response

    expect { post "/api/v1/attachments", params: { file: file }, headers: { "X-Upload-Ticket" => ticket } }
      .not_to change(ActiveStorage::Blob, :count)
    locked_response
  end

  it "cannot add a restaurant" do
    expect { post "/api/v1/restaurants", params: { name: "Ninis", city_slug: "durango" }, headers: headers }
      .not_to change(Restaurant, :count)
    locked_response
  end

  it "cannot start a scan" do
    expect { post "/api/v1/scans", params: { restaurant: restaurant.slug, source_text: "Taco 4.50" }, headers: headers }
      .not_to change(IngestionRun, :count)
    locked_response
  end

  it "cannot submit a dish photo" do
    item = create(:item, :published, restaurant: restaurant)
    file = fixture_file_upload(Rails.root.join("spec/fixtures/files/clean-photo.jpg"), "image/jpeg")

    expect { post "/api/v1/items/#{item.id}/photo_submissions", params: { photo: file, attested: true }, headers: headers }
      .not_to change(DishPhotoSubmission, :count)
    locked_response
  end

  # Words are not what was flagged; a photo riding along with them is an upload.
  it "can still review a dish, but not with a photo" do
    item = create(:item, :published, restaurant: restaurant)
    file = fixture_file_upload(Rails.root.join("spec/fixtures/files/clean-photo.jpg"), "image/jpeg")

    post "/api/v1/items/#{item.id}/reviews", params: { rating: 4, body: "Good", photo: file }, headers: headers
    locked_response
    expect(Review.count).to eq(0)

    post "/api/v1/items/#{item.id}/reviews", params: { rating: 4, body: "Good" }, headers: headers
    expect(response).to have_http_status(:created)
  end

  it "cannot use the tools that take an upload or copy a menu" do
    # Two of these stop for a confirmation first; that is not what is
    # being checked here.
    user.update!(skip_confirmations: true)
    context = { user_id: user.id }
    calls = {
      Tools::Photos::SubmitDishPhoto            => { item_id: "x", attachment_id: "x" },
      Tools::Photos::SetItemPhoto               => { item_id: "x", attachment_id: "x" },
      Tools::Restaurants::SetRestaurantBranding => { restaurant: restaurant.slug, logo_attachment_id: "x" },
      Tools::Restaurants::CloneMenu             => { source_restaurant: restaurant.slug, target_restaurant: restaurant.slug },
      Tools::Ingestion::DiscoverRestaurantSite  => { url: "https://example.com" },
      Tools::Reviews::WriteReview               => { item_id: "x", rating: 4, attachment_id: "x" }
    }

    calls.each do |tool, args|
      result = tool.call(server_context: context, **args).to_h[:structuredContent]
      expect(result[:error]).to eq("contributions_locked"), "#{tool.name_value} answered #{result[:error]}"
    end
  end

  it "still reads restaurants and menus" do
    get "/api/v1/restaurants/#{restaurant.slug}", headers: headers
    expect(response).to have_http_status(:ok)

    get "/api/v1/restaurants/#{restaurant.slug}/items", headers: headers
    expect(response).to have_http_status(:ok)
  end
end
