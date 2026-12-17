require "swagger_helper"

RSpec.describe "restaurant photo reads", type: :request do
  def bearer_for(user)
    token, _ = Warden::JWTAuth::UserEncoder.new.call(user, :user, nil)
    "Bearer #{token}"
  end

  let(:account)       { create(:user) }
  let(:Authorization) { bearer_for(account) }
  let(:blob) do
    ActiveStorage::Blob.create_and_upload!(
      io: File.open(Rails.root.join("spec/fixtures/files/clean-photo.jpg"), "rb"),
      filename: "sign.jpg", content_type: "image/jpeg",
      metadata: { "uploaded_by_user_id" => account.id }
    )
  end
  let(:body) { { attachment_ids: [ blob.signed_id ] } }
  let(:reading) do
    { name: "Red Iguana", street: "736 W North Temple", city: "Salt Lake City", region: "UT", country: "US",
      postal_code: "84116", phone: "(801) 322-1489", website: "https://rediguana.com", hours: [],
      photo_kinds: [ "storefront" ] }
  end

  def read_returns(**result)
    allow(Restaurants::ReadPhotos).to receive(:call).and_return(Restaurants::ReadPhotos::Result.new(**result))
  end

  path "/api/v1/restaurant_photo_reads" do
    post("Read which restaurant uploaded photos show") do
      tags "Restaurants"
      description "Reads a restaurant's name and address off photos uploaded through " \
                  "POST /api/v1/attachments, so a person can add a place from a photo of its sign or menu. " \
                  "Signed-in accounts only (not guests). Reads are limited per account per day; photos of " \
                  "something else are flagged, and repeated flags lock the account's contributions."
      consumes "application/json"
      produces "application/json"
      security [ bearerAuth: [] ]
      parameter name: :Authorization, in: :header, type: :string, required: true
      parameter name: :body, in: :body, required: true, schema: {
        type: :object,
        required: %w[attachment_ids],
        properties: {
          attachment_ids: { type: :array, items: { type: :string },
                            description: "Ids of photos (not PDFs) the caller uploaded." }
        }
      }

      response(201, "what the photos say; show it to the person to confirm") do
        schema "$ref" => "#/components/schemas/RestaurantPhotoRead"
        before do
          create(:city, slug: "salt-lake-city", name: "Salt Lake City", region: "Utah")
          read_returns(reading: reading)
        end
        run_test! do |response|
          json = response.parsed_body
          expect(json["restaurant"]).to include("name" => "Red Iguana", "postal_code" => "84116")
          # Plain text for a person, not the fenced form the chat's tool returns.
          expect(response.body).not_to include("untrusted")
          expect(json["city"]).to include("covered" => true)
          expect(json.dig("city", "city", "slug")).to eq("salt-lake-city")
          expect(json["photos"]).to eq([ { "attachment_id" => blob.signed_id, "kind" => "storefront" } ])
        end
      end

      response(422, "no such upload, another account's upload, or photos that do not show a restaurant " \
                    "(code: no_photos, not_a_restaurant, unsupported_file_type, …)") do
        schema "$ref" => "#/components/schemas/ScanError"
        let(:blob) do
          ActiveStorage::Blob.create_and_upload!(
            io: StringIO.new("x"), filename: "theirs.jpg", content_type: "image/jpeg",
            metadata: { "uploaded_by_user_id" => create(:user).id }
          )
        end
        run_test! do |response|
          expect(response.parsed_body["code"]).to eq("no_photos")
        end
      end

      response(403, "the account's contributions are locked, or this read locked them " \
                    "(code: contributions_locked, flagged)") do
        schema "$ref" => "#/components/schemas/ScanError"
        before { read_returns(error: :flagged) }
        run_test! { |response| expect(response.parsed_body["code"]).to eq("flagged") }
      end

      response(429, "daily photo-read limit or the global spend ceiling reached") do
        schema "$ref" => "#/components/schemas/ScanError"
        before { read_returns(error: :quota_exceeded) }
        run_test! { |response| expect(response.parsed_body["code"]).to eq("quota_exceeded") }
      end

      response(503, "the reader failed; nothing was flagged, try again") do
        schema "$ref" => "#/components/schemas/ScanError"
        before { read_returns(error: :read_failed) }
        run_test!
      end

      response(401, "not signed in") do
        let(:Authorization) { "Bearer invalid" }
        run_test!
      end
    end
  end

  describe "POST /api/v1/restaurant_photo_reads" do
    def read!(user)
      post "/api/v1/restaurant_photo_reads", params: body, headers: { "Authorization" => bearer_for(user) }, as: :json
    end

    it "refuses a guest before any photo is read" do
      expect(Restaurants::ReadPhotos).not_to receive(:call)
      read!(create(:user, guest: true))
      expect(response).to have_http_status(:forbidden)
    end

    it "refuses a locked account before any photo is read" do
      expect(Restaurants::ReadPhotos).not_to receive(:call)
      account.lock_contributions!("flagged")
      read!(account)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("contributions_locked")
    end

    it "says the city is not covered and what was printed, so the form can offer to add it" do
      read_returns(reading: reading.merge(city: "Moab"))
      read!(account)
      expect(response.parsed_body["city"]).to eq(
        "covered" => false, "ambiguous" => false, "city" => nil,
        "printed" => { "name" => "Moab", "region" => "UT", "country" => "US" }
      )
    end

    it "has no city at all when none was printed" do
      read_returns(reading: reading.merge(city: nil, region: nil, country: nil))
      read!(account)
      expect(response.parsed_body["city"]).to eq(
        "covered" => false, "ambiguous" => false, "city" => nil, "printed" => nil
      )
    end

    it "calls a name that fits two of our cities ambiguous rather than not covered" do
      create(:city, slug: "springfield", name: "Springfield", region: "Illinois")
      create(:city, slug: "springfield-missouri", name: "Springfield", region: "Missouri")
      read_returns(reading: reading.merge(city: "Springfield", region: nil))
      read!(account)
      expect(response.parsed_body["city"]).to include("covered" => false, "ambiguous" => true, "city" => nil)
    end

    it "does not match a city by name when the printed region is not one we can place" do
      create(:city, slug: "durango", name: "Durango", region: "Colorado")
      read_returns(reading: reading.merge(city: "Durango", region: "Dgo.", country: nil))
      read!(account)
      expect(response.parsed_body["city"]).to include("covered" => false, "ambiguous" => false, "city" => nil)
    end

    it "gives the read one short attempt, so it cannot outlive the proxy in front of it" do
      expect(Restaurants::ReadPhotos).to receive(:call)
        .with(hash_including(interactive: true)).and_return(Restaurants::ReadPhotos::Result.new(reading: reading))
      read!(account)
    end

    it "looks up no more ids than one read can take" do
      ids = Array.new(50) { |i| "junk-#{i}" }
      expect(ActiveStorage::Blob).to receive(:find_signed).at_most(Restaurants::ReadPhotos::MAX_PHOTOS + 1).times
      post "/api/v1/restaurant_photo_reads", params: { attachment_ids: ids },
                                             headers: { "Authorization" => bearer_for(account) }, as: :json
      expect(response).to have_http_status(:unprocessable_entity)
    end
  end
end
