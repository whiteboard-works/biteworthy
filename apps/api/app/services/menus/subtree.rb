# frozen_string_literal: true

module Menus
  # Avoiding a node means avoiding everything under it.
  #
  # The taxonomy is hierarchical for a reason — `dairy` has 90 descendants,
  # `dairy.cheddar` among them — but the filter compares id arrays, so a
  # person who said "I avoid dairy" was shown a Cheese Quesadilla tagged
  # `dairy-cheddar` as visible. That is the product's entire safety claim
  # failing in the most ordinary case there is: the parent node is
  # `allergen: true`, it is what `search_taxonomy` returns for "dairy", and
  # it is what anyone would pick.
  #
  # Resolution happens here, before the filter runs, rather than inside it:
  #
  #   * **What the person chose stays what they chose.** The stored list is
  #     one id, so the UI shows "dairy" instead of ninety cheeses and
  #     removing it is one operation rather than ninety.
  #   * **The filter algorithm is untouched.** `Menus::Filter#reasons_for`
  #     stays a plain id intersection; expansion is the caller's job, so
  #     every consumer of the avoid set — the menu query and the SQL
  #     count in `Cities::RestaurantRanking` — resolves the same way.
  #
  # Presets are stored pre-expanded (vegan carries 328 ingredient ids) —
  # which is exactly the workaround that proves the filter never did this
  # itself. Re-expanding them is a no-op.
  module Subtree
    class << self
      def ingredient_ids(ids) = expand(Ingredient, ids)
      def tag_ids(ids)        = expand(Tag, ids)

      # The same expansion for several lists at once (one per diner), so
      # each keeps its own subtree and a reason can say whose it is.
      def ingredient_ids_each(lists) = expand_each(Ingredient, lists)
      def tag_ids_each(lists)        = expand_each(Tag, lists)

      # The reverse: the fewest nodes whose subtrees cover the list, i.e.
      # the list without any node that sits under another one in it. Used
      # to save an already-expanded list (a share link's) as what a person
      # would have picked. Expanding the result gives back at least the
      # list it was given.
      def ingredient_roots(ids) = roots(Ingredient, ids)
      def tag_roots(ids)        = roots(Tag, ids)

      private

      def roots(model, ids)
        ids = Array(ids).compact.uniq
        return ids if ids.empty?

        paths = model.where(id: ids).pluck(:id, :path).to_h
        taken = paths.values.compact.to_set
        ids.reject do |id|
          labels = paths[id].to_s.split(".")
          (1...labels.size).any? { |n| taken.include?(labels.first(n).join(".")) }
        end
      end

      # One query per taxonomy. `path <@ ANY(...)` is an indexed ltree
      # containment check, so this stays a single index scan rather than a
      # query per avoided node.
      def expand(model, ids)
        ids = Array(ids).compact.uniq
        return ids if ids.empty?

        paths = model.where(id: ids).pluck(:path).compact
        return ids if paths.empty?

        (ids + model.where("path <@ ANY (ARRAY[:paths]::ltree[])", paths: paths).pluck(:id)).uniq
      end

      # One query for every list: each chosen node joined to its
      # descendants by the same `<@` containment `expand` uses. A node
      # contains itself, and an id naming no node stays as it was given.
      def expand_each(model, lists)
        lists = lists.map { |ids| Array(ids).compact.uniq }
        chosen = lists.flatten.uniq
        return lists if chosen.empty?

        table = model.quoted_table_name
        under = model.joins("JOIN #{table} descendants ON descendants.path <@ #{table}.path")
                     .where(id: chosen)
                     .pluck(:id, Arel.sql("descendants.id"))
                     .group_by(&:first)

        lists.map { |ids| ids.flat_map { |id| [ id ] + under.fetch(id, []).map(&:last) }.uniq }
      end
    end
  end
end
