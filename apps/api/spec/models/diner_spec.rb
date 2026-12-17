require "rails_helper"

# A diner is someone the account holder orders for — a spouse, a child, a
# friend. Their avoid list is as much a safety filter as the holder's own,
# so it gets the same checks: an id that names nothing must not save as if
# it were a restriction.
RSpec.describe Diner, type: :model do
  let(:user)   { create(:user) }
  let(:peanut) { create(:ingredient, name: "Peanut", slug: "nut-peanut", path: "nut.peanut") }

  it "saves a named diner with an avoid list" do
    diner = user.diners.create!(name: "  Max ", avoid_ingredient_ids: [ peanut.id ], strictness: "strict")

    expect(diner.reload).to have_attributes(name: "Max", avoid_ingredient_ids: [ peanut.id ], strictness: "strict")
  end

  it "requires a name" do
    expect(user.diners.build(name: " ")).not_to be_valid
  end

  # Reasons are attributed by name ("peanut — Max"); two diners called Max
  # would make that line ambiguous.
  it "refuses a second diner with the same name, whatever the case" do
    user.diners.create!(name: "Max")

    expect(user.diners.build(name: "max")).not_to be_valid
    expect(create(:user).diners.build(name: "Max")).to be_valid
  end

  # The caller is listed as "You" beside their diners.
  it "refuses the caller's own label as a diner name" do
    expect(user.diners.build(name: "you")).not_to be_valid
    expect(user.diners.build(name: "Yousef")).to be_valid
  end

  it "refuses an unknown strictness" do
    expect(user.diners.build(name: "Max", strictness: "lax")).not_to be_valid
  end

  # An id matching no taxonomy node never matches a dish: the diner would
  # look protected and the filter would quietly do nothing.
  it "refuses an avoid id that names no ingredient" do
    diner = user.diners.build(name: "Max", avoid_ingredient_ids: [ SecureRandom.uuid ])

    expect(diner).not_to be_valid
    expect(diner.errors[:avoid_ingredient_ids].first).to include("unknown ingredient ids")
  end

  it "refuses a slug sent where an id belongs" do
    diner = user.diners.build(name: "Max", avoid_tag_ids: [ "allergen-contains-nuts" ])

    expect(diner).not_to be_valid
  end

  it "caps a household at #{Diner::MAX_PER_USER}" do
    create_list(:diner, Diner::MAX_PER_USER, user: user)

    extra = user.diners.build(name: "One too many")

    expect(extra).not_to be_valid
    expect(extra.errors[:base].first).to include(Diner::MAX_PER_USER.to_s)
  end

  it "goes with the account when it is deleted" do
    diner = create(:diner, user: user)

    user.destroy!

    expect(described_class.exists?(diner.id)).to be(false)
  end
end
