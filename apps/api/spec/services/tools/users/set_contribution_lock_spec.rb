require "rails_helper"

# The lock is set by a model's judgement of a photo, so it will sometimes
# be wrong. This is the way back, and it has to stay admin-only: a locked
# account that could unlock itself is not locked.
RSpec.describe Tools::Users::SetContributionLock do
  let(:admin)  { create(:user, :admin) }
  let(:target) { create(:user) }

  def payload(response) = response.to_h[:structuredContent]
  def call(as: admin, **args) = described_class.call(server_context: { user_id: as.id }, **args)

  it "unlocks an account and clears the reason" do
    target.lock_contributions!("3 photo reads in a day showed no restaurant.")

    response = call(user_id: target.id, locked: false)

    expect(payload(response)).to include(contributions_locked: false, contributions_locked_reason: nil)
    expect(target.reload).not_to be_contributions_locked
  end

  it "locks an account with the reason given" do
    call(user_id: target.id, locked: true, reason: "Spam restaurants")

    expect(target.reload).to have_attributes(contributions_locked_reason: "Spam restaurants")
    expect(target).to be_contributions_locked
  end

  it "requires a reason to lock" do
    response = call(user_id: target.id, locked: true)

    expect(response.to_h[:isError]).to be(true)
    expect(target.reload).not_to be_contributions_locked
  end

  it "refuses a non-admin, including the locked account itself" do
    target.lock_contributions!("test")

    response = call(as: target, user_id: target.id, locked: false)

    expect(response.to_h[:isError]).to be(true)
    expect(target.reload).to be_contributions_locked
  end
end
