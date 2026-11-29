require "rails_helper"

# "Who's eating": the menu is filtered for everyone picked, so a dish shows
# as safe only when it is safe for all of them. This is still the one
# filter — the party only decides which avoid lists go into it.
RSpec.describe "Menus::Filter with diners" do
  let(:restaurant) { create(:restaurant, :published) }
  let!(:dairy)     { create(:ingredient, name: "Dairy",   slug: "dairy",         path: "dairy") }
  let!(:cheddar)   { create(:ingredient, name: "Cheddar", slug: "dairy-cheddar", path: "dairy.cheddar") }
  let!(:peanut)    { create(:ingredient, name: "Peanut",  slug: "nut-peanut",    path: "nut.peanut") }
  let!(:salmon)    { create(:ingredient, name: "Salmon",  slug: "fish-salmon",   path: "fish.salmon") }
  let(:user)       { create(:user) }
  let!(:max)       { create(:diner, user: user, name: "Max", avoid_ingredient_ids: [ peanut.id ]) }
  let!(:ana)       { create(:diner, user: user, name: "Ana", avoid_ingredient_ids: [ dairy.id ]) }

  before { user.profile.update!(avoid_ingredient_ids: [ salmon.id ]) }

  def build(**) = Menus::Filter.build(user: user, **)

  def reasons(item, filter)
    item = item.reload
    filter.reasons_for(item, Menus::Labels.for_filter([ item ], filter))
  end

  it "leaves the filter exactly as it was when nobody is picked" do
    filter = build

    expect(filter.source).to eq("user_profile")
    expect(filter.avoid_ingredient_ids).to eq([ salmon.id ])
    expect(filter.summary[:diners]).to eq([])
  end

  it "unions the avoid lists of everyone at the table" do
    filter = build(diners: "me,#{max.id},#{ana.id}")

    expect(filter.source).to eq("diners")
    expect(filter.avoid_ingredient_ids).to include(salmon.id, peanut.id, dairy.id)
    expect(filter.summary[:diners]).to eq([
      { id: "me", name: "You" }, { id: max.id, name: "Max" }, { id: ana.id, name: "Ana" }
    ])
  end

  # Ordering for the kids only is the point of the switcher, and the one
  # place the caller's own avoids are left out — because they asked.
  it "filters for the picked diners only when the caller leaves themselves out" do
    filter = build(diners: max.id)

    expect(filter.avoid_ingredient_ids).to eq([ peanut.id ])
  end

  # The parent-hides-descendants rule has to hold for a diner's list the
  # same as for the caller's own.
  it "hides a dish under a descendant of what a diner avoids, and says whose it is" do
    item = create(:item, :published, restaurant: restaurant, ingredients: [ cheddar, peanut ])

    result = reasons(item, build(diners: "me,#{max.id},#{ana.id}"))

    expect(result).to contain_exactly(
      { kind: "avoid_ingredient", ingredient_id: cheddar.id, ingredient_name: "Cheddar",
        ingredient_family: "dairy", diners: [ { id: ana.id, name: "Ana" } ] },
      { kind: "avoid_ingredient", ingredient_id: peanut.id, ingredient_name: "Peanut",
        ingredient_family: "nut", diners: [ { id: max.id, name: "Max" } ] }
    )
  end

  it "names everyone who shares a restriction" do
    ana.update!(avoid_ingredient_ids: [ dairy.id, peanut.id ])
    item = create(:item, :published, restaurant: restaurant, ingredients: [ peanut ])

    result = reasons(item, build(diners: "#{max.id},#{ana.id}"))

    expect(result.sole[:diners].map { |d| d[:name] }).to eq(%w[Max Ana])
  end

  describe "strictness" do
    let(:unconfirmed) { create(:item, :published, restaurant: restaurant, confidence: "suggested") }

    # One strict diner means an unconfirmed dish is not safe for the table.
    it "takes the strictest setting at the table" do
      user.profile.update!(strictness: "relaxed")
      max.update!(strictness: "strict")

      filter = build(diners: "me,#{max.id}")

      expect(filter.strictness).to eq("strict")
      expect(reasons(unconfirmed, filter)).to eq([
        { kind: "unconfirmed_strict", confidence: "suggested", diners: [ { id: max.id, name: "Max" } ] }
      ])
    end

    it "does not inherit the caller's strict setting when they are not eating" do
      user.profile.update!(strictness: "strict")

      expect(build(diners: max.id).strictness).to eq("balanced")
    end

    # The menu's strict toggle belongs to whoever is holding the phone.
    # It may tighten the table; it must not loosen what was saved for Max.
    it "lets ?strictness= raise the table's setting but never lower it" do
      expect(build(diners: max.id, strictness: "strict").strictness).to eq("strict")

      max.update!(strictness: "strict")

      expect(build(diners: max.id, strictness: "relaxed").strictness).to eq("strict")
    end

    it "lets ?strictness=relaxed apply when nobody at the table asked for more" do
      user.profile.update!(strictness: "relaxed")
      max.update!(strictness: "relaxed")

      expect(build(diners: "me,#{max.id}", strictness: "relaxed").strictness).to eq("relaxed")
    end

    it "does not let ?strictness= relax a strict share link either" do
      token = ProfileToken.encode(avoid_ingredient_ids: [], avoid_tag_ids: [], strictness: "strict")

      expect(build(profile_token: token, diners: max.id, strictness: "relaxed").strictness).to eq("strict")
    end
  end

  describe "with a preset or share link" do
    before { create(:dietary_profile, slug: "vegan") }

    it "adds the table's avoids on top of a preset" do
      filter = build(preset_slug: "vegan", diners: "me,#{max.id}")

      expect(filter.source).to eq("preset")
      expect(filter.avoid_ingredient_ids).to include(salmon.id, peanut.id)
    end

    it "adds the table's avoids on top of a share token, never below its strictness" do
      token = ProfileToken.encode(avoid_ingredient_ids: [ cheddar.id ], avoid_tag_ids: [], strictness: "strict")

      filter = build(profile_token: token, diners: max.id)

      expect(filter.avoid_ingredient_ids).to include(cheddar.id, peanut.id)
      expect(filter.strictness).to eq("strict")
    end
  end

  describe "taste" do
    before { user.profile.update!(liked_ingredient_ids: [ cheddar.id ]) }

    it "keeps the caller's picks while they are at the table" do
      expect(build(diners: "me,#{max.id}").taste_signals_for(user)).to be_any
    end

    # Their likes say nothing about a menu read for someone else.
    it "ranks nothing by the caller's taste when they are not eating" do
      expect(build(diners: max.id).taste_signals_for(user)).to be_nil
    end
  end

  # Postgres matches a uuid in any spelling, so the lookup has to as well.
  it "seats a diner once however their id is spelled" do
    filter = build(diners: "#{max.id.upcase},#{max.id.delete('-')}")

    expect(filter.summary[:diners]).to eq([ { id: max.id, name: "Max" } ])
  end

  describe "a selection that cannot be honoured" do
    # A menu that silently forgot a picked diner would show their allergen
    # as safe under a switcher that still has their name lit.
    it "refuses a diner that does not exist" do
      expect { build(diners: "me,#{SecureRandom.uuid}") }.to raise_error(ActiveRecord::RecordNotFound)
    end

    it "refuses someone else's diner" do
      theirs = create(:diner, user: create(:user))

      expect { build(diners: theirs.id) }.to raise_error(ActiveRecord::RecordNotFound)
    end

    it "refuses a value that is not an id" do
      expect { build(diners: "max") }.to raise_error(ActiveRecord::RecordNotFound)
    end

    it "refuses an anonymous caller" do
      expect { Menus::Filter.build(diners: max.id) }.to raise_error(Menus::Party::SignInRequired)
    end
  end
end
