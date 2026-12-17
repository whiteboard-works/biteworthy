Rails.application.routes.draw do
  # OAuth 2.1 (M8). Only the endpoints a public MCP client needs:
  # authorize (browser), token, and revoke. Application management is
  # deliberately absent — clients are registered out of band.
  use_doorkeeper do
    skip_controllers :applications, :authorized_applications
  end
  # Health check for uptime monitors and load balancers.
  get "up" => "rails/health#show", as: :rails_health_check

  # Devise lives at /api/v1/auth/* with the standard `:user` resource
  # scope so request bodies use { user: { ... } } — not the auto-
  # generated `:api_v1_user` you'd get from a Rails namespace block.
  devise_for :users,
             path: "api/v1/auth",
             path_names: { sign_in: "login", sign_out: "logout", registration: "signup" },
             controllers: {
               sessions:            "api/v1/auth/sessions",
               registrations:       "api/v1/auth/registrations",
               omniauth_callbacks:  "api/v1/auth/omniauth_callbacks"
             },
             # devise_for would mount omniauth at /api/v1/auth/auth/:provider,
             # which doubles up the /auth segment. We skip it and define our
             # own clean routes below so the public URL is /api/v1/auth/:provider.
             # Passwords are skipped too: the stock module also mounts GET
             # new/edit, which render HTML views an API-only app doesn't have —
             # the JSON create/update pair is defined in the devise_scope below.
             skip: [:omniauth_callbacks, :passwords],
             defaults: { format: :json }

  # Custom Devise route — needs the devise_scope wrapper so the
  # SessionsController inherits the right Devise mapping.
  # A guest account for scanning before signup (Api::V1::GuestsController).
  post "/api/v1/auth/guest", to: "api/v1/guests#create", defaults: { format: :json }

  devise_scope :user do
    post "/api/v1/auth/refresh", to: "api/v1/auth/sessions#refresh", as: :api_v1_auth_refresh

    # Password reset (Devise :recoverable, JSON only). POST requests the
    # email; PUT/PATCH consumes the token. The emailed link lands on the
    # web app's /reset-password page, not these endpoints.
    post  "/api/v1/auth/password", to: "api/v1/auth/passwords#create",
          as: :user_password, defaults: { format: :json }
    put   "/api/v1/auth/password", to: "api/v1/auth/passwords#update",
          defaults: { format: :json }

    # OmniAuth start + callback. Routes match what OmniAuth.config.path_prefix
    # tells the OmniAuth middleware to intercept; the start path passes through
    # the middleware (passthru), the callback path lands on our action that
    # mints a JWT. Constraints lock the :provider param to known strategies.
    provider_constraint = { provider: /google_oauth2|apple/ }
    match "/api/v1/auth/:provider",
          to: "api/v1/auth/omniauth_callbacks#passthru",
          via: [:get, :post], constraints: provider_constraint, as: :user_omniauth_authorize
    get   "/api/v1/auth/google_oauth2/callback",
          to: "api/v1/auth/omniauth_callbacks#google_oauth2",
          as: :user_google_oauth2_omniauth_callback
    get   "/api/v1/auth/apple/callback",
          to: "api/v1/auth/omniauth_callbacks#apple",
          as: :user_apple_omniauth_callback
    match "/api/v1/auth/failure",
          to: "api/v1/auth/omniauth_callbacks#failure",
          via: [:get, :post]
  end

  namespace :api do
    namespace :v1 do
      # Service availability status (assistant configured, etc).
      get :health, to: "health#show"
      resource :profile, only: [:show, :update] do
        # Phase 4.8 — "My filtered menus" history (recent restaurant
        # visits with the visible/hidden item counts at view time).
        get :history, to: "profile_history#index"
        # The caller's own reviews for the account page — includes their
        # hidden reviews (unlike the public by-handle feed), newest first.
        get :reviews, to: "profile_reviews#index"
        # The caller's saved restaurants + dishes for the account page.
        get :favorites, to: "profile_favorites#index"
        # People the caller orders for (family, a friend), each with
        # their own avoid lists; picked per menu with ?diners=.
        resources :diners, only: [:index, :create, :update, :destroy]
      end
      # Legal remediation E3 — JSON archive of the caller's personal
      # data (Privacy Policy "Access / export your data").
      get "/account/export", to: "account_exports#show"
      # Phase 5.6 — backs the SSR /durango/[diet] SEO pages. Flat
      # route (not nested) so the `:city_slug` param name is explicit.
      get "/cities/:city_slug/restaurants",
          to: "city_restaurants#index",
          as: :city_restaurants_ranking
      # :create is a signed-in person adding the city they are in; the
      # admin namespace keeps its own uncapped door.
      resources :cities, only: [:index, :create]
      # Reads who a restaurant is off uploaded photos, so the "add a
      # restaurant" form can start from a photo of the sign or the menu.
      resources :restaurant_photo_reads, only: [:create]
      # Phase 6.2 — :create is the community "scan a new restaurant"
      # entrypoint (authenticated; pg_trgm dedup guard inside).
      resources :restaurants, only: [:index, :show, :create] do
        resources :items, only: [:index, :show]
        # Phase 4.9 — restaurant claim flow.
        post   "claim",        to: "restaurant_claims#create"
        get    "claim/verify", to: "restaurant_claims#verify"
        # Logo + banner, set by the verified owner or an admin.
        patch  "branding",     to: "restaurant_brandings#update"
        # Save/unsave a restaurant (authed).
        post   "favorite", to: "favorite_restaurants#create"
        delete "favorite", to: "favorite_restaurants#destroy"
        # Phase 4.10 — owner's pending-suggestion queue.
        resources :suggestions, only: [:index]
      end
      resources :ingredients, only: [:index]
      resources :tags, only: [:index]
      resources :dietary_profiles, only: [:index]
      resources :items, only: [] do
        member do
          post   :never_hide, to: "item_overrides#create"
          delete :never_hide, to: "item_overrides#destroy"
          # Save/unsave a dish (authed).
          post   :favorite, to: "favorite_items#create"
          delete :favorite, to: "favorite_items#destroy"
        end
        resources :reviews, only: [:index, :create]
        resources :photo_submissions, only: [:create]
        # Phase 4.10 — anyone can suggest a fix.
        resources :suggestions, only: [:create]
      end
      resources :photo_submissions, only: [:index, :destroy]
      resources :reviews, only: [:update, :destroy] do
        # Legal remediation E8 — readers report a review into the
        # moderation queue.
        member { post :report }
      end
      # Phase 5.10 — soft-launch waitlist; public + unauthenticated.
      resources :waitlist_signups, only: [:create]
      # Legal remediation E10 — DMCA takedown intake; public.
      resources :dmca_notices, only: [:create]
      # Phase 4.10 — owner accepts/rejects a suggestion.
      resources :suggestions, only: [:update]
      # Phase 4.7 — public profile by handle. Constraint allows
      # underscores + digits + ASCII letters (matches User#handle
      # validation).
      get "/users/:handle", to: "users#show", as: :user, constraints: { handle: /[A-Za-z0-9_]{3,30}/ }
      # M4b — the first-party chat. Reads and lifecycle are plain JSON;
      # a turn streams, so it lands on its own controller (including
      # ActionController::Live changes the response for every action in
      # a controller).
      resources :conversations, only: [:index, :create, :show, :update, :destroy] do
        member do
          post :messages, to: "conversation_turns#create"
          post :confirm,  to: "conversation_turns#confirm"
          # Answering a parked `ask_questions`. Its own path rather than a
          # flag on /confirm: the two park for different reasons and the
          # bodies have nothing in common — one is a yes/no, the other is
          # the id of an option the server wrote down.
          post :answer,   to: "conversation_turns#answer"
          # The narration. Separate from the request that starts a turn,
          # because the turn now runs in a job and outlives any one
          # connection.
          get  :stream,   to: "conversation_turns#stream"
          # Stop. Plain JSON, so it stays off the Live controller — and
          # it has to be a separate request from the one it stops, which
          # is the whole point.
          delete :run, to: "conversations#stop"
          # The narration as JSON, for clients that cannot hold a stream
          # open (React Native's fetch has no readable body).
          get    :events, to: "conversations#events"
        end
      end
      # Menu photos/PDFs the chat refers to by id, so bytes never enter
      # the agent's context.
      resources :attachments, only: [:create] do
        post :ticket, on: :collection
      end
      # The same scan tools the chat drives, for a scan screen that polls
      # a row instead of paying a model round per status check.
      resources :scans, only: [:create, :show] do
        post :accept, on: :member
        post :reject, on: :member
      end
      # Least-privilege credentials for MCP clients, so connecting Claude
      # Code does not require a shell on the box.
      resources :mcp_tokens, only: [:index, :create, :destroy]
      # The API half of the OAuth consent screen — the screen renders in
      # apps/web, which is the only origin where a browser is signed in.
      get  "/oauth/consent", to: "oauth_consents#show"
      post "/oauth/consent", to: "oauth_consents#create"
      # The other end of that screen: what a person has approved, and the
      # only supported way to take it back. `use_doorkeeper` skips the
      # gem's own :authorized_applications UI, which assumes a browser
      # session this API does not have.
      resources :connected_apps, only: [:index, :destroy]
      # The caller's own identity incl. `is_admin` — the web /admin
      # guard's probe. GET stays a pure read on purpose: auth/refresh
      # also returns the user payload but rotates the jti, killing other
      # sessions. PATCH is self-service account editing (handle).
      get "/me", to: "me#show"
      patch "/me", to: "me#update"
      # Web-admin backoffice JSON namespace. Admin-only; non-admins get
      # 404 (see Api::V1::Admin::BaseController). Replaces Avo + the
      # ERB /admin/dashboard capability by capability.
      namespace :admin do
        get :dashboard, to: "dashboards#show"
        resources :cities, only: [:create]
        # DELETE archives; DELETE ?hard=true destroys and is super-admin
        # only (Api::V1::Admin::Deletable). Items, reviews and
        # suggestions accept only the hard form — each already has a
        # soft path of its own.
        resources :ingestion_runs, only: [:index, :destroy] do
          member do
            post :re_extract
            post :restore
          end
        end
        resources :restaurants, only: [:index, :show, :update, :destroy] do
          member do
            post :confirm_community
            post :restore
            post :backfill_structure
            post :backfill_confidence
          end
          resources :items, only: [:index]
          resources :menus, only: [:index, :create]
          # Address + hours are edited as a whole, never row-by-row —
          # a half-applied week would advertise the wrong open time.
          member do
            get :place,   to: "places#show"
            put :address, to: "places#update_address"
            put :hours,   to: "places#update_hours"
          end
        end
        resources :items, only: [:update, :destroy]
        resources :menus, only: [:update, :destroy] do
          resources :menu_sections, only: [:create]
        end
        resources :menu_sections, only: [:update, :destroy]
        resources :users, only: [:index, :update, :destroy]
        resources :reviews, only: [:index, :destroy] do
          member do
            post :hide
            post :unhide
          end
        end
        resources :photo_submissions, only: [:index] do
          member do
            post :approve
            post :reject
          end
        end
        resources :suggestions, only: [:index, :destroy]
        resources :ingredients, only: [:index, :create, :update, :destroy]
        resources :tags, only: [:index, :create, :update, :destroy]
      end
    end
  end

  # MCP (Streamable HTTP). One endpoint handles the whole protocol:
  # POST carries JSON-RPC, GET/DELETE are session verbs the transport
  # answers itself (405 in our stateless mode). Auth is the same Devise
  # JWT the REST API issues — see McpController.
  match "/mcp", to: "mcp#handle", via: [:post, :get, :delete]

  # OAuth discovery. A client reads these *before* it has a credential,
  # which is why they sit outside /api/v1 and outside authentication.
  # The `/mcp`-suffixed form is what RFC 9728 prescribes for a resource
  # served at a path; the bare form is what clients that ignore the path
  # ask for. Both describe the same resource.
  get "/.well-known/oauth-protected-resource",      to: "oauth_metadata#protected_resource"
  get "/.well-known/oauth-protected-resource/mcp",  to: "oauth_metadata#protected_resource"
  get "/.well-known/oauth-authorization-server",    to: "oauth_metadata#authorization_server"
  get "/.well-known/oauth-authorization-server/mcp", to: "oauth_metadata#authorization_server"

  # RFC 7591. A connector-directory client has no one to email for a
  # client id, so it registers itself. Rate limited in rack_attack.rb.
  post "/oauth/register", to: "oauth_registrations#create"

  # OpenAPI spec served via rswag (wired up in Phase 1.6).
  mount Rswag::Ui::Engine => "/api-docs"
  mount Rswag::Api::Engine => "/api-docs"
end
