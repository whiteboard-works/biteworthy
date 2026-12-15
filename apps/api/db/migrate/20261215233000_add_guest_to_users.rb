# frozen_string_literal: true

# A guest is an account made silently so someone can scan a menu before
# signing up. It can scan and nothing else (Api::V1::BaseController
# refuses it everywhere that does not opt in), and it has no real email.
class AddGuestToUsers < ActiveRecord::Migration[8.1]
  def change
    add_column :users, :guest, :boolean, null: false, default: false
    add_index :users, :created_at, where: "guest", name: "index_users_on_created_at_where_guest"
  end
end
