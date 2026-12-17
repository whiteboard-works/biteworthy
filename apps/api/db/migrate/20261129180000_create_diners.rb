# frozen_string_literal: true

# People the account holder orders for (a spouse, a child, a friend), each
# with their own avoid lists and strictness. They belong to one account and
# are never shared or linked to another user. `Menus::Filter.build` unions
# the lists of whoever is picked for a menu.
class CreateDiners < ActiveRecord::Migration[8.1]
  def change
    create_table :diners, id: :uuid do |t|
      t.references :user, type: :uuid, null: false, foreign_key: true, index: false
      t.string :name, null: false
      t.uuid   :avoid_ingredient_ids, array: true, null: false, default: []
      t.uuid   :avoid_tag_ids,        array: true, null: false, default: []
      t.string :strictness, null: false, default: "balanced"
      t.timestamps
    end

    add_index :diners, "user_id, lower(name)", unique: true, name: "index_diners_on_user_id_and_lower_name"
    add_check_constraint :diners, "strictness IN ('relaxed', 'balanced', 'strict')",
                         name: "diners_strictness_valid"
  end
end
