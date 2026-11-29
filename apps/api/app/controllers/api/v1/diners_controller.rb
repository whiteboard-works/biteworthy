module Api
  module V1
    # /api/v1/profile/diners — the people the caller orders for.
    #
    # Each diner has a name, avoid lists, and a strictness. They live on
    # the caller's account only. A menu is filtered for them with
    # `?diners=` on the items endpoints (`Menus::Party`); nothing here
    # filters anything.
    #
    # PATCH replaces `avoid_ingredient_ids` / `avoid_tag_ids` wholesale.
    # Unlike the caller's own profile, a diner has one editor (this form),
    # so there is no concurrent writer to lose an allergen to.
    class DinersController < BaseController
      def index
        diners = current_user.diners.order(:created_at, :id).to_a
        render json: { diners: payloads(diners), max: Diner::MAX_PER_USER }
      end

      def create
        diner = nil
        # The cap is a count, so two concurrent creates need the same lock.
        current_user.with_lock { diner = current_user.diners.create!(diner_params) }
        render json: payloads([ diner ]).first, status: :created
      end

      def update
        diner = current_user.diners.find(params[:id])
        diner.update!(diner_params)
        render json: payloads([ diner ]).first
      end

      def destroy
        current_user.diners.find(params[:id]).destroy!
        head :no_content
      end

      private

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
