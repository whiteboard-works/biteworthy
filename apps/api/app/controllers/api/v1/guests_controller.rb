module Api
  module V1
    # POST /api/v1/auth/guest — a guest account, so someone can scan a
    # menu before signing up. No email or password is asked for; the JWT
    # comes back in the Authorization header, as on signup.
    #
    # A guest can scan and nothing else: BaseController refuses a guest on
    # every action that has not opted in with `allow_guest`. The same two
    # affirmations as signup are required and recorded (13+, and the
    # Terms), because a guest's scan publishes to the shared menu graph.
    #
    # Caps: Rack::Attack limits how many one IP can make a day, and
    # DAILY_LIMIT bounds the total, so a botnet cannot mint its way past
    # the per-guest scan quota in Ingestion::StartRun.
    class GuestsController < BaseController
      include AuthTokenResponse

      skip_before_action :authenticate_user!

      DAILY_LIMIT_DEFAULT = 100

      def create
        unless affirmed?(:age_confirmation) && affirmed?(:terms_acceptance)
          return render json: { error: "Confirm you are 13 or older and agree to the Terms.", code: "consent_required" },
                        status: :unprocessable_entity
        end

        user = create_guest_within_limit
        if user.nil?
          return render json: { error: "Scanning without an account is full for today. Sign up to scan now.",
                                code: "guest_limit_reached" }, status: :too_many_requests
        end

        attach_jwt_header(user)
        render json: { guest: true }, status: :created
      end

      private

      # Count and create under one lock, or parallel requests all read the
      # same count and all create.
      def create_guest_within_limit
        User.transaction do
          User.connection.execute("SELECT pg_advisory_xact_lock(hashtext('guest-accounts'))")
          next nil if User.where(guest: true, created_at: 24.hours.ago..).count >= daily_limit

          User.create!(
            guest:             true,
            # `.invalid` is reserved (RFC 2606): mail to it can never be delivered.
            email:             "guest-#{SecureRandom.hex(12)}@guest.bite-worthy.invalid",
            password:          Devise.friendly_token(32),
            age_confirmed_at:  Time.current,
            terms_accepted_at: Time.current
          )
        end
      end

      def affirmed?(key)
        ActiveModel::Type::Boolean.new.cast(params[key])
      end

      def daily_limit
        Integer(ENV.fetch("GUEST_ACCOUNTS_PER_DAY", DAILY_LIMIT_DEFAULT))
      end
    end
  end
end
