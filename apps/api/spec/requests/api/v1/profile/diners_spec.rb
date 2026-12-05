require "rails_helper"

RSpec.describe "/api/v1/profile/diners", type: :request do
  let(:user)    { create(:user) }
  let(:headers) { auth_headers_for(user) }
  let(:peanut)  { create(:ingredient, name: "Peanut", slug: "nut-peanut", path: "nut.peanut") }

  it "401s anonymously" do
    get "/api/v1/profile/diners"
    expect(response).to have_http_status(:unauthorized)
  end

  it "lists the caller's diners, oldest first, with resolved names" do
    create(:diner, user: user, name: "Max", avoid_ingredient_ids: [ peanut.id ], created_at: 2.days.ago)
    create(:diner, user: user, name: "Ana")
    create(:diner, user: create(:user), name: "Stranger")

    get "/api/v1/profile/diners", headers: headers

    body = response.parsed_body
    expect(body["max"]).to eq(Diner::MAX_PER_USER)
    expect(body["diners"].map { |d| d["name"] }).to eq(%w[Max Ana])
    expect(body["diners"].first["avoid_ingredients"]).to eq([
      { "id" => peanut.id, "slug" => "nut-peanut", "name" => "Peanut" }
    ])
  end

  it "creates a diner" do
    post "/api/v1/profile/diners", headers: headers, as: :json,
         params: { name: "Max", strictness: "strict", avoid_ingredient_ids: [ peanut.id ] }

    expect(response).to have_http_status(:created)
    expect(user.diners.sole).to have_attributes(name: "Max", strictness: "strict",
                                                avoid_ingredient_ids: [ peanut.id ])
  end

  describe "from a share link" do
    let(:spicy) { create(:tag) }
    let(:token) do
      ProfileToken.encode(avoid_ingredient_ids: [ peanut.id ], avoid_tag_ids: [ spicy.id ], strictness: "strict")
    end

    it "saves the link's avoid lists and strictness under the name given" do
      post "/api/v1/profile/diners", headers: headers, as: :json,
           params: { name: "Sam", share_link: "https://biteworthy.app/r/ninis-1?p=#{token}" }

      expect(response).to have_http_status(:created)
      expect(user.diners.sole).to have_attributes(name: "Sam", strictness: "strict",
                                                  avoid_ingredient_ids: [ peanut.id ],
                                                  avoid_tag_ids: [ spicy.id ])
    end

    it "takes the bare token too" do
      post "/api/v1/profile/diners", headers: headers, as: :json, params: { name: "Sam", share_link: token }

      expect(response).to have_http_status(:created)
      expect(user.diners.sole.avoid_ingredient_ids).to eq([ peanut.id ])
    end

    it "lets the link, not the rest of the body, say what the friend avoids" do
      post "/api/v1/profile/diners", headers: headers, as: :json,
           params: { name: "Sam", share_link: token, strictness: "relaxed", avoid_ingredient_ids: [] }

      expect(user.diners.sole).to have_attributes(strictness: "strict", avoid_ingredient_ids: [ peanut.id ])
    end

    it "422s on an expired link rather than saving a friend with nothing to avoid" do
      expired = ProfileToken.encode(avoid_ingredient_ids: [ peanut.id ], avoid_tag_ids: [], strictness: "strict",
                                    expires_at: 1.day.ago.to_i)

      post "/api/v1/profile/diners", headers: headers, as: :json, params: { name: "Sam", share_link: expired }

      expect(response).to have_http_status(:unprocessable_entity)
      expect(response.parsed_body["error"]).to match(/expired/)
      expect(user.diners).to be_empty
    end

    # A token carries the applied filter: each avoided node plus its whole
    # subtree. Saved as is, removing "nut" later would leave "peanut" hiding dishes.
    it "saves the nodes the friend picked, not every node under them" do
      nut      = create(:ingredient, name: "Nut", slug: "nut", path: "nut")
      expanded = ProfileToken.encode(avoid_ingredient_ids: [ nut.id, peanut.id ], avoid_tag_ids: [],
                                     strictness: "balanced")

      post "/api/v1/profile/diners", headers: headers, as: :json, params: { name: "Sam", share_link: expanded }

      expect(user.diners.sole.avoid_ingredient_ids).to eq([ nut.id ])
    end

    it "reads a diet link" do
      preset = create(:dietary_profile, slug: "nut-free")
      create(:dietary_profile_ingredient, dietary_profile: preset, ingredient: peanut)

      post "/api/v1/profile/diners", headers: headers, as: :json,
           params: { name: "Sam", share_link: "https://biteworthy.app/r/ninis-1?profile=nut-free" }

      expect(response).to have_http_status(:created)
      expect(user.diners.sole).to have_attributes(avoid_ingredient_ids: [ peanut.id ], strictness: "balanced")
    end

    it "says so when the link has no filter in it" do
      post "/api/v1/profile/diners", headers: headers, as: :json,
           params: { name: "Sam", share_link: "https://biteworthy.app/r/ninis-1" }

      expect(response).to have_http_status(:unprocessable_entity)
      expect(response.parsed_body["error"]).to match(/no filter in it/)
    end

    it "takes a token sent with a full stop or quote marks around it" do
      post "/api/v1/profile/diners", headers: headers, as: :json,
           params: { name: "Sam", share_link: "\"#{token}\"." }

      expect(response).to have_http_status(:created)
    end

    it "422s on text that is not a share link" do
      post "/api/v1/profile/diners", headers: headers, as: :json,
           params: { name: "Sam", share_link: "https://example.com/menu" }

      expect(response).to have_http_status(:unprocessable_entity)
      expect(response.parsed_body["error"]).to eq("That doesn't look like a BiteWorthy filter link.")
      expect(user.diners).to be_empty
    end

    it "422s when the link names an ingredient that no longer exists" do
      stale = ProfileToken.encode(avoid_ingredient_ids: [ peanut.id, SecureRandom.uuid ], avoid_tag_ids: [],
                                  strictness: "balanced")

      post "/api/v1/profile/diners", headers: headers, as: :json, params: { name: "Sam", share_link: stale }

      expect(response).to have_http_status(:unprocessable_entity)
      expect(user.diners).to be_empty
    end
  end

  it "422s on an unknown avoid id rather than saving a filter that hides nothing" do
    post "/api/v1/profile/diners", headers: headers, as: :json,
         params: { name: "Max", avoid_ingredient_ids: [ SecureRandom.uuid ] }

    expect(response).to have_http_status(:unprocessable_entity)
    expect(user.diners).to be_empty
  end

  it "422s past the cap" do
    create_list(:diner, Diner::MAX_PER_USER, user: user)

    post "/api/v1/profile/diners", headers: headers, as: :json, params: { name: "Extra" }

    expect(response).to have_http_status(:unprocessable_entity)
  end

  it "replaces a diner's avoid list" do
    diner = create(:diner, user: user, name: "Max", avoid_ingredient_ids: [ peanut.id ])

    patch "/api/v1/profile/diners/#{diner.id}", headers: headers, as: :json,
          params: { name: "Maxine", avoid_ingredient_ids: [] }

    expect(response).to have_http_status(:ok)
    expect(diner.reload).to have_attributes(name: "Maxine", avoid_ingredient_ids: [])
  end

  # The settings form holds a copy loaded earlier. Sent wholesale, a save
  # from a stale tab would erase an allergen added in another one.
  describe "add_/remove_ on the avoid lists" do
    let(:egg)   { create(:ingredient, name: "Egg", slug: "egg", path: "egg") }
    let(:diner) { create(:diner, user: user, name: "Max", avoid_ingredient_ids: [ peanut.id ]) }

    it "adds to the list as it is now, not as the client last saw it" do
      patch "/api/v1/profile/diners/#{diner.id}", headers: headers, as: :json,
            params: { add_avoid_ingredient_ids: [ egg.id ] }

      expect(response).to have_http_status(:ok)
      expect(diner.reload.avoid_ingredient_ids).to contain_exactly(peanut.id, egg.id)
    end

    it "removes only what was named" do
      diner.update!(avoid_ingredient_ids: [ peanut.id, egg.id ])

      patch "/api/v1/profile/diners/#{diner.id}", headers: headers, as: :json,
            params: { remove_avoid_ingredient_ids: [ egg.id ] }

      expect(diner.reload.avoid_ingredient_ids).to eq([ peanut.id ])
    end

    it "still refuses an added id that names nothing" do
      patch "/api/v1/profile/diners/#{diner.id}", headers: headers, as: :json,
            params: { add_avoid_ingredient_ids: [ SecureRandom.uuid ] }

      expect(response).to have_http_status(:unprocessable_entity)
      expect(diner.reload.avoid_ingredient_ids).to eq([ peanut.id ])
    end

    it "422s when a list is sent both ways rather than guess which was meant" do
      patch "/api/v1/profile/diners/#{diner.id}", headers: headers, as: :json,
            params: { avoid_ingredient_ids: [], add_avoid_ingredient_ids: [ egg.id ] }

      expect(response).to have_http_status(:unprocessable_entity)
      expect(diner.reload.avoid_ingredient_ids).to eq([ peanut.id ])
    end
  end

  it "404s on someone else's diner, for update and delete alike" do
    theirs = create(:diner, user: create(:user))

    patch "/api/v1/profile/diners/#{theirs.id}", headers: headers, as: :json, params: { name: "Mine" }
    expect(response).to have_http_status(:not_found)

    delete "/api/v1/profile/diners/#{theirs.id}", headers: headers
    expect(response).to have_http_status(:not_found)
    expect(theirs.reload.name).not_to eq("Mine")
  end

  it "deletes a diner" do
    diner = create(:diner, user: user)

    delete "/api/v1/profile/diners/#{diner.id}", headers: headers

    expect(response).to have_http_status(:no_content)
    expect(Diner.exists?(diner.id)).to be(false)
  end
end
