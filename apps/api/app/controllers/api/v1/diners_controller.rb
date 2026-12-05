module Api
  module V1
    # /api/v1/profile/diners — the people the caller orders for.
    #
    # Each diner has a name, avoid lists, and a strictness. They live on
    # the caller's account only. A menu is filtered for them with
    # `?diners=` on the items endpoints (`Menus::Party`); nothing here
    # filters anything.
    #
    # POST also takes `share_link`: a link a friend sent, whose avoid
    # lists and strictness are saved for the new diner.
    #
    # PATCH takes the avoid lists two ways (`AvoidListDiffing`): wholesale
    # (`avoid_ingredient_ids`), or as `add_avoid_*` / `remove_avoid_*`. The
    # settings form uses the second, so a diner open in two tabs cannot
    # lose an allergen to whichever tab saves last.
    class DinersController < BaseController
      include AvoidListDiffing

      rescue_from ProfileToken::InvalidTokenError do |e|
        render json: { error: "That share link can't be used: #{e.message}" }, status: :unprocessable_entity
      end

      def index
        diners = current_user.diners.order(:created_at, :id).to_a
        render json: { diners: payloads(diners), max: Diner::MAX_PER_USER }
      end

      def create
        diner = nil
        attrs = diner_params.merge(shared_profile)
        # The cap is a count, so two concurrent creates need the same lock.
        current_user.with_lock { diner = current_user.diners.create!(attrs) }
        render json: payloads([ diner ]).first, status: :created
      end

      def update
        diner    = current_user.diners.find(params[:id])
        conflict = conflicting_avoid_lists
        return render_avoid_list_conflict(conflict) if conflict.any?

        diner.with_lock do
          diner.assign_attributes(diner_params)
          apply_avoid_diffs!(diner)
          diner.save!
        end
        render json: payloads([ diner ]).first
      end

      def destroy
        current_user.diners.find(params[:id]).destroy!
        head :no_content
      end

      private

      # A friend's share link carries what they avoid and how strict they
      # are. Pasting it saves those for the new diner, so nobody retypes an
      # allergy list from memory. The link says it all: lists sent alongside
      # are not merged in. Decoded here, by the same code that filters a
      # menu for the link, and refused whole if it is expired or stale.
      def shared_profile
        return {} if params[:share_link].blank?

        shared = Menus::Filter.decode_token(ProfileToken.from_link(params[:share_link]))
        { avoid_ingredient_ids: shared.avoid_ingredient_ids, avoid_tag_ids: shared.avoid_tag_ids,
          strictness: shared.strictness }
      end

      def diner_params
        params.permit(:name, :strictness, avoid_ingredient_ids: [], avoid_tag_ids: [])
      end

      # Raw id arrays plus resolved {id, slug, name} rows, the same shape
      # as GET /profile. Two queries for the whole list.
      def payloads(diners)
        ingredients = Ingredient.where(id: diners.flat_map(&:avoid_ingredient_ids).uniq).index_by(&:id)
        tags        = Tag.where(id: diners.flat_map(&:avoid_tag_ids).uniq).index_by(&:id)

        diners.map do |diner|
          {
            id:                   diner.id,
            name:                 diner.name,
            strictness:           diner.strictness,
            avoid_ingredient_ids: diner.avoid_ingredient_ids,
            avoid_tag_ids:        diner.avoid_tag_ids,
            avoid_ingredients:    diner.avoid_ingredient_ids.filter_map { |id| ingredients[id] }
                                       .map { |i| { id: i.id, slug: i.slug, name: i.name } },
            avoid_tags:           diner.avoid_tag_ids.filter_map { |id| tags[id] }
                                       .map { |t| { id: t.id, slug: t.slug, name: t.name, family: t.family } }
          }
        end
      end
    end
  end
end
