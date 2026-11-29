# frozen_string_literal: true

# Add/remove operations on a record's avoid lists, for editors that hold a
# copy loaded earlier.
#
# A settings page that sends the whole list back sends what it loaded at
# mount. If the list changed in between — another tab, another device —
# that write silently removes an allergen. `add_avoid_*` / `remove_avoid_*`
# change only what the person touched, against the row as it is now.
#
# Sending a list both ways (`avoid_ingredient_ids` and its add_/remove_
# form) is refused rather than guessed at.
#
# `ProfilesController` carries its own copy of this for the caller's
# profile; the two should fold together.
module AvoidListDiffing
  extend ActiveSupport::Concern

  AVOID_LISTS = %i[avoid_ingredient_ids avoid_tag_ids].freeze

  private

  # The lists sent both wholesale and as a diff. Empty when the request is
  # unambiguous.
  def conflicting_avoid_lists
    AVOID_LISTS.select do |list|
      params.key?(list) && (params.key?(:"add_#{list}") || params.key?(:"remove_#{list}"))
    end
  end

  def render_avoid_list_conflict(lists)
    render json: { error: "Send either #{lists.join(' or ')} or its add_/remove_ form, not both." },
           status: :unprocessable_entity
  end

  # Call with the row locked: this is a read-modify-write.
  def apply_avoid_diffs!(record)
    # Through `permit`, so a hash where an array belongs is dropped rather
    # than stringified into a `uuid[]` column.
    keys  = AVOID_LISTS.flat_map { |list| [ { "add_#{list}": [] }, { "remove_#{list}": [] } ] }
    diffs = params.permit(*keys)

    AVOID_LISTS.each do |list|
      adds    = id_list(diffs[:"add_#{list}"])
      removes = id_list(diffs[:"remove_#{list}"])
      next if adds.empty? && removes.empty?

      record.public_send(:"#{list}=", ((record.public_send(list) + adds).uniq - removes))
    end
  end

  def id_list(value) = Array(value).map(&:to_s).compact_blank.uniq
end
