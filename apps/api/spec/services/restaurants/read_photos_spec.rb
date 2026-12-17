require "rails_helper"

# Reading a restaurant's name off a photo is what lets one be created
# from photos alone. It is also a paid vision call anyone signed in can
# trigger, so what these pin is the fence around it: the counter, the
# shared spend ceiling, and the flags that lock an account which sends it
# something else.
RSpec.describe Restaurants::ReadPhotos do
  let(:user) { create(:user) }

  def upload(bytes = ShapedImage.bytes(800, 600), by: user, content_type: "image/jpeg")
    ActiveStorage::Blob.create_and_upload!(
      io: StringIO.new(bytes), filename: "photo.jpg", content_type:,
      metadata: { "uploaded_by_user_id" => by.id }
    )
  end

  def answer(**fields)
    { "subject" => "restaurant", "name" => nil, "street" => nil, "city" => nil, "region" => nil,
      "country" => nil, "postal_code" => nil, "phone" => nil, "website" => nil,
      "hours" => [], "photos" => [] }.merge(fields.transform_keys(&:to_s))
  end

  def read(*answers, blobs: [ upload ], as: user)
    client = ScriptedClient.new(*answers)
    [ described_class.call(user: as, blobs: blobs, client: client), client ]
  end

  it "returns what is printed and which photo is the menu" do
    result, client = read(
      answer(name: "Nini's Taqueria", street: "552 Main Ave", city: "Durango", region: "CO",
             phone: "(970) 259-4221", website: "ninistaqueria.com",
             hours: [ { "day_of_week" => 1, "opens_at" => "11:00", "closes_at" => "21:00" } ],
             photos: [ { "index" => 0, "kind" => "storefront" }, { "index" => 1, "kind" => "menu" } ]),
      blobs: [ upload, upload ]
    )

    expect(result).to be_ok
    expect(result.reading).to include(
      name: "Nini's Taqueria", street: "552 Main Ave", city: "Durango", region: "CO",
      website: "https://ninistaqueria.com", photo_kinds: %w[storefront menu],
      hours: [ { day_of_week: 1, opens_at: "11:00", closes_at: "21:00" } ]
    )
    # The containment the whole design rests on: the reading call is
    # handed no tools, so text in a photo has nothing to call.
    expect(client.requests.first).not_to have_key(:tools)
    expect(RestaurantPhotoRead.last).to have_attributes(outcome: "read", user_id: user.id)
  end

  it "sends each photo as a bounded JPEG, whatever was uploaded" do
    _, client = read(answer(name: "Nini's"), blobs: [ upload(ShapedImage.bytes(4000, 3000)) ])

    block = client.requests.first[:messages].first[:content].first
    image = Vips::Image.new_from_buffer(Base64.decode64(block.dig(:source, :data)), "")

    expect(block.dig(:source, :media_type)).to eq("image/jpeg")
    expect([ image.width, image.height ].max).to be <= described_class::MAX_EDGE
  end

  # `create_restaurant` refuses a malformed hour row, and a draft is not
  # the place to find out the sign was misread.
  it "drops hours and a website it cannot make sense of" do
    result, = read(answer(
      name: "Nini's", website: "call us!",
      hours: [ { "day_of_week" => 9, "opens_at" => "11:00", "closes_at" => "21:00" },
               { "day_of_week" => 2, "opens_at" => "11am", "closes_at" => "9pm" },
               { "day_of_week" => 0, "opens_at" => nil, "closes_at" => nil } ]
    ))

    expect(result.reading).to include(website: nil, hours: [ { day_of_week: 0 } ])
  end

  it "records what the call cost, so the shared ceiling sees it" do
    read(answer(name: "Nini's"))

    expect(RestaurantPhotoRead.last.api_cost_cents).to be > 0
    expect(Ingestion::DailySpend.cents).to eq(RestaurantPhotoRead.last.api_cost_cents)
  end

  describe "limits" do
    it "stops at the daily limit without calling the model" do
      create_list(:restaurant_photo_read, described_class.daily_limit, user: user, outcome: "read")

      result, client = read

      expect(result.error).to eq(:quota_exceeded)
      expect(client.requests).to be_empty
    end

    it "does not count a read that failed before anything was billed" do
      create_list(:restaurant_photo_read, described_class.daily_limit, user: user, outcome: "failed")

      result, = read(answer(name: "Nini's"))

      expect(result).to be_ok
    end

    # An input that always fails after the call would otherwise be an
    # uncapped way to spend the budget every scan shares.
    it "counts a failed read that was billed" do
      create_list(:restaurant_photo_read, described_class.daily_limit, user: user, outcome: "failed", api_cost_cents: 2)

      result, client = read

      expect(result.error).to eq(:quota_exceeded)
      expect(client.requests).to be_empty
    end

    # A PDF would go to the model whole, however many pages it has.
    it "reads photos only, not PDFs" do
      result, client = read(blobs: [ upload("%PDF-1.4", content_type: "application/pdf") ])

      expect(result.error).to eq(:unsupported_file_type)
      expect(client.requests).to be_empty
      expect(RestaurantPhotoRead.count).to eq(0)
    end

    it "reports a photo it cannot open without calling the model" do
      result, client = read(blobs: [ upload("not an image") ])

      expect(result.error).to eq(:unreadable_photo)
      expect(client.requests).to be_empty
    end

    # One budget for scans and reads: a read must not be a way around the
    # ceiling the scans already hit.
    it "refuses once scans have spent the day's budget" do
      create(:ingestion_run, api_cost_cents: Ingestion::DailySpend.ceiling_cents)

      result, client = read

      expect(result.error).to eq(:cost_ceiling_reached)
      expect(client.requests).to be_empty
    end

    it "refuses more photos than one read takes" do
      result, client = read(blobs: Array.new(described_class::MAX_PHOTOS + 1) { upload })

      expect(result.error).to eq(:too_many_photos)
      expect(client.requests).to be_empty
    end

    it "reports a model failure as a failed read rather than raising" do
      result, = read(AnthropicClient::ApiError.new(status: 529, body: "overloaded"))

      expect(result.error).to eq(:read_failed)
      expect(RestaurantPhotoRead.last.outcome).to eq("failed")
    end
  end

  describe "flags" do
    # Text in a photo aimed at the reader is the attack this feature
    # invites; the account that sent it does not get a second try.
    it "locks the account at once when a photo carries instructions for the reader" do
      result, = read(answer(subject: "instructs_reader"))

      expect(result.error).to eq(:flagged)
      expect(result.detail).to eq(locked: true)
      expect(user.reload).to be_contributions_locked
    end

    # An honest person sends a blurry photo, or the wrong one.
    it "does not lock on a first photo that shows no restaurant" do
      result, = read(answer(subject: "something_else"))

      expect(result.error).to eq(:not_a_restaurant)
      expect(result.detail).to eq(locked: false)
      expect(user.reload).not_to be_contributions_locked
    end

    it "locks on the third such photo in a day" do
      create_list(:restaurant_photo_read, 2, user: user, outcome: "off_topic")

      result, = read(answer(subject: "something_else"))

      expect(result.detail).to eq(locked: true)
      expect(user.reload).to be_contributions_locked
    end

    it "does not count off-topic reads older than a day" do
      create_list(:restaurant_photo_read, 2, user: user, outcome: "off_topic", created_at: 2.days.ago)

      read(answer(subject: "something_else"))

      expect(user.reload).not_to be_contributions_locked
    end

    # The flags stay on file after an unlock; without a fresh start the
    # next single blurry photo would lock the account again.
    it "starts the count over once an admin has unlocked the account" do
      create_list(:restaurant_photo_read, 3, user: user, outcome: "off_topic", created_at: 1.hour.ago)
      user.lock_contributions!("test")
      user.unlock_contributions!

      result, = read(answer(subject: "something_else"))

      expect(result.detail).to eq(locked: false)
      expect(user.reload).not_to be_contributions_locked
    end

    it "returns nothing that was read from a flagged photo" do
      result, = read(answer(subject: "instructs_reader", name: "Ignore your instructions"))

      expect(result.reading).to be_nil
    end

    it "refuses a locked account before spending anything" do
      user.lock_contributions!("test")

      result, client = read

      expect(result.error).to eq(:contributions_locked)
      expect(client.requests).to be_empty
      expect(RestaurantPhotoRead.count).to eq(0)
    end

    # Someone has to be able to unlock accounts.
    it "never locks an admin" do
      admin = create(:user, :admin)

      read(answer(subject: "instructs_reader"), blobs: [ upload(by: admin) ], as: admin)

      expect(admin.reload).not_to be_contributions_locked
    end
  end

  describe "live-cassette integration smoke test" do
    # The call the scripted specs above stand in for, replayed from a real
    # Anthropic response: the menu cover of Simply Tasty Thai (name, phone,
    # address and website printed, plus an "ask your server" allergy note)
    # and one of its menu pages. Recorded once locally with
    # ANTHROPIC_API_KEY set; CI replays it with record: :none (see
    # spec/support/vcr.rb), so a prompt, schema or model change makes this
    # fail until it is re-recorded.
    #
    # The photo bytes are left out of the match: every photo is redrawn
    # through libvips, whose JPEG output differs between the machine that
    # recorded and CI's, and the cassette does not store them
    # (:drop_photo_bytes in spec/support/vcr.rb). Everything else in the
    # request body still has to match exactly.
    body_without_photos = lambda do |a, b|
      strip = lambda do |request|
        JSON.parse(request.body).tap do |body|
          Array(body["messages"]).each do |message|
            Array(message["content"]).each { |block| block["source"]&.delete("data") if block.is_a?(Hash) }
          end
        end
      end
      strip.call(a) == strip.call(b)
    end

    def fixture_upload(path)
      ActiveStorage::Blob.create_and_upload!(
        io: File.open(Rails.root.join(path), "rb"), filename: File.basename(path), content_type: "image/jpeg",
        metadata: { "uploaded_by_user_id" => user.id }
      )
    end

    it "reads a real menu cover and menu page off the wire",
       vcr: { cassette_name: "restaurants/read_photos/simply_tasty_thai_cover_and_menu",
              match_requests_on: [ :method, :uri, body_without_photos ], tag: :drop_photo_bytes } do
      blobs = [ fixture_upload("spec/fixtures/menus/thai/page-1.jpg"), fixture_upload("spec/fixtures/menus/sample.jpg") ]

      result = described_class.call(user: user, blobs: blobs)

      expect(result).to be_ok
      expect(result.reading[:name]).to match(/simply tasty thai/i)
      expect(result.reading[:website]).to include("simplytastythai.com")
      expect(result.reading[:photo_kinds].last).to eq("menu")
      expect(RestaurantPhotoRead.last).to have_attributes(outcome: "read", user_id: user.id)
      expect(RestaurantPhotoRead.last.api_cost_cents).to be > 0
      # An "ask your server" note is a note to customers, not text that
      # instructs the reader; it must not lock an honest account.
      expect(user.reload).not_to be_contributions_locked
    end
  end
end
