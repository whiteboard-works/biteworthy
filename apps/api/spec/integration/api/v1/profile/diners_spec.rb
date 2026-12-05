require "swagger_helper"

RSpec.describe "profile/diners", type: :request do
  def bearer_for(user)
    token, _ = Warden::JWTAuth::UserEncoder.new.call(user, :user, nil)
    "Bearer #{token}"
  end

  let(:user)          { create(:user) }
  let(:Authorization) { bearer_for(user) }
  let(:peanut)        { create(:ingredient, name: "Peanut", slug: "nut-peanut", path: "nut.peanut") }

  diner_schema = {
    type: :object,
    required: %w[id name strictness avoid_ingredient_ids avoid_tag_ids avoid_ingredients avoid_tags],
    properties: {
      id:                   { type: :string, format: :uuid },
      name:                 { type: :string },
      strictness:           { type: :string, enum: %w[relaxed balanced strict] },
      avoid_ingredient_ids: { type: :array, items: { type: :string, format: :uuid } },
      avoid_tag_ids:        { type: :array, items: { type: :string, format: :uuid } },
      avoid_ingredients: {
        type: :array,
        items: {
          type: :object,
          required: %w[id slug name],
          properties: {
            id:   { type: :string, format: :uuid },
            slug: { type: :string },
            name: { type: :string }
          }
        }
      },
      avoid_tags: {
        type: :array,
        items: {
          type: :object,
          required: %w[id slug name family],
          properties: {
            id:     { type: :string, format: :uuid },
            slug:   { type: :string },
            name:   { type: :string },
            family: { type: :string }
          }
        }
      }
    }
  }.freeze

  diner_body = {
    type: :object,
    properties: {
      name:                 { type: :string, maxLength: 40 },
      strictness:           { type: :string, enum: %w[relaxed balanced strict] },
      avoid_ingredient_ids: { type: :array, items: { type: :string, format: :uuid } },
      avoid_tag_ids:        { type: :array, items: { type: :string, format: :uuid } }
    }
  }.freeze

  path "/api/v1/profile/diners" do
    get("The people the caller orders for, oldest first") do
      tags "Profile"
      description "Diners are saved on the caller's account only. Filter a menu for them " \
                  "with `?diners=` on the restaurant items endpoints."
      produces "application/json"
      security [ bearerAuth: [] ]
      parameter name: :Authorization, in: :header, type: :string, required: true

      response(200, "the caller's diners and the per-account cap") do
        schema type: :object,
               required: %w[diners max],
               properties: {
                 diners: { type: :array, items: diner_schema },
                 max:    { type: :integer }
               }

        before { create(:diner, user: user, name: "Max", avoid_ingredient_ids: [ peanut.id ]) }

        run_test! do |response|
          diner = JSON.parse(response.body)["diners"].sole
          expect(diner["avoid_ingredients"].sole["name"]).to eq("Peanut")
        end
      end

      response(401, "not signed in") do
        let(:Authorization) { "Bearer invalid" }
        run_test!
      end
    end

    post("Save a diner") do
      tags "Profile"
      consumes "application/json"
      produces "application/json"
      security [ bearerAuth: [] ]
      parameter name: :Authorization, in: :header, type: :string, required: true
      parameter name: :body, in: :body, schema: {
        type: :object,
        required: %w[name],
        properties: diner_body[:properties].merge(
          share_link: {
            type: :string,
            description: "A BiteWorthy share link the diner sent the caller: a filter link " \
                         "(`?p=`, or the token alone) or a diet link (`?profile=`). What it avoids, " \
                         "folded back to the nodes that cover it, and its strictness are saved for " \
                         "the diner in place of any sent alongside. An expired, out-of-date or " \
                         "filterless link is a 422 whose `error` is written for the person."
          }
        )
      }

      response(201, "the saved diner") do
        schema diner_schema
        let(:body) { { name: "Max", strictness: "strict", avoid_ingredient_ids: [ peanut.id ] } }
        run_test!
      end

      response(422, "blank or duplicate name, unknown avoid id, expired or invalid share link, " \
                    "or the account is at its cap") do
        schema "$ref" => "#/components/schemas/Error"
        let(:body) { { name: "Max", avoid_ingredient_ids: [ SecureRandom.uuid ] } }
        run_test!
      end
    end
  end

  path "/api/v1/profile/diners/{id}" do
    parameter name: :id, in: :path, type: :string, format: :uuid
    parameter name: :Authorization, in: :header, type: :string, required: true

    let(:diner) { create(:diner, user: user, name: "Max", avoid_ingredient_ids: [ peanut.id ]) }
    let(:id)    { diner.id }

    patch("Edit a diner (avoid lists are replaced wholesale)") do
      tags "Profile"
      consumes "application/json"
      produces "application/json"
      security [ bearerAuth: [] ]
      description "Avoid lists can be sent wholesale, or changed with `add_avoid_*` / " \
                  "`remove_avoid_*`, which apply to the list as stored now. An editor holding " \
                  "a copy loaded earlier should use the second. Sending one list both ways is a 422."
      parameter name: :body, in: :body, schema: diner_body.merge(
        properties: diner_body[:properties].merge(
          add_avoid_ingredient_ids:    { type: :array, items: { type: :string, format: :uuid } },
          remove_avoid_ingredient_ids: { type: :array, items: { type: :string, format: :uuid } },
          add_avoid_tag_ids:           { type: :array, items: { type: :string, format: :uuid } },
          remove_avoid_tag_ids:        { type: :array, items: { type: :string, format: :uuid } }
        )
      )

      response(422, "a list sent both wholesale and as add_/remove_, or an unknown id") do
        schema "$ref" => "#/components/schemas/Error"
        let(:body) { { avoid_ingredient_ids: [], add_avoid_ingredient_ids: [ peanut.id ] } }
        run_test!
      end

      response(200, "the updated diner") do
        schema diner_schema
        let(:body) { { name: "Maxine", avoid_ingredient_ids: [] } }
        run_test! do |response|
          expect(JSON.parse(response.body)).to include("name" => "Maxine", "avoid_ingredient_ids" => [])
        end
      end

      response(404, "not one of the caller's diners") do
        schema "$ref" => "#/components/schemas/Error"
        let(:id)   { create(:diner, user: create(:user)).id }
        let(:body) { { name: "Mine" } }
        run_test!
      end
    end

    delete("Remove a diner") do
      tags "Profile"
      security [ bearerAuth: [] ]

      response(204, "removed") do
        run_test!
      end

      response(404, "not one of the caller's diners") do
        let(:id) { create(:diner, user: create(:user)).id }
        run_test!
      end
    end
  end
end
