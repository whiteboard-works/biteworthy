# frozen_string_literal: true

# Creating a restaurant from photos alone. A photo read is a vision call
# with its own daily counter and its own flags; an account whose reads are
# flagged loses the right to contribute (`contributions_locked_at`) until
# an admin gives it back. Signed-in users may now add a city, so a city
# records who added it.
class AddContributionLockAndPhotoReads < ActiveRecord::Migration[8.1]
  def change
    add_column :users, :contributions_locked_at, :datetime
    add_column :users, :contributions_locked_reason, :string
    add_column :users, :contributions_unlocked_at, :datetime

    add_reference :cities, :created_by_user, type: :uuid, null: true,
                                             foreign_key: { to_table: :users, on_delete: :nullify }

    create_table :restaurant_photo_reads, id: :uuid do |t|
      # Nullified, not cascaded: the row is also the spend ledger the daily
      # cost ceiling sums, and that must outlive the account.
      t.references :user, type: :uuid, null: true, foreign_key: { on_delete: :nullify }, index: false
      t.string  :outcome, null: false, default: "pending"
      t.string  :model
      t.integer :api_cost_cents, null: false, default: 0
      t.timestamps
    end

    add_index :restaurant_photo_reads, %i[user_id created_at]
    add_index :restaurant_photo_reads, :created_at
    add_check_constraint :restaurant_photo_reads,
                         "outcome IN ('pending', 'read', 'off_topic', 'hostile', 'failed')",
                         name: "restaurant_photo_reads_outcome_valid"
  end
end
