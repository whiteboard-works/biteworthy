module Api
  module V1
    # GET /api/v1/cities — every city we cover, including ones with no
    # published restaurants yet. The "add a restaurant" form picks its
    # city from this; the restaurant list can't supply a brand-new city.
    #
    # POST /api/v1/cities — a signed-in person adds the city they are in,
    # so a restaurant somewhere we do not cover yet is not a dead end.
    # Guests are refused, and each account is capped per day
    # (::Cities::Create); admins use the uncapped admin door.
    class CitiesController < BaseController
      skip_before_action :authenticate_user!, only: [ :index ]
      before_action :reject_locked_contributor!, only: :create

      def index
        render json: { cities: City.order(:name).map(&:summary) }
      end

      def create
        city = ::Cities::Create.call(
          name: params.require(:name), region: params.require(:region), country: params[:country],
          creator: current_user
        )
        render json: city.summary, status: :created
      rescue ::Cities::Create::Duplicate => e
        render json: { error: "city_exists", city: e.city.summary }, status: :conflict
      rescue ::Cities::Create::LimitReached => e
        render json: { error: e.message, code: "quota_exceeded" }, status: :too_many_requests
      rescue ArgumentError => e
        render json: { error: e.message, code: "invalid_argument" }, status: :unprocessable_entity
      end
    end
  end
end
