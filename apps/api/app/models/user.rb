class User < ApplicationRecord
  include Devise::JWT::RevocationStrategies::JTIMatcher

  # :confirmable + :trackable + :lockable land in Phase 4 (with the
  # mailer + privacy-respecting tracking). The schema's `current_sign_in_ip`
  # / `last_sign_in_ip` were intentionally omitted for privacy, which
  # makes :trackable crash on every login. JWT auth doesn't need email
  # confirmation, so :confirmable is also out for now.
  devise :database_authenticatable, :registerable,
         :recoverable, :rememberable, :validatable,
         :jwt_authenticatable, :omniauthable,
         jwt_revocation_strategy: self,
         omniauth_providers: [:google_oauth2, :apple]

  has_one  :profile, class_name: "UserProfile", dependent: :destroy
  # People this account orders for; see Diner.
  has_many :diners, dependent: :destroy
  has_many :reviews, dependent: :destroy
  has_many :dish_photo_submissions, dependent: :nullify
  has_many :reviewed_photo_submissions, class_name: "DishPhotoSubmission",
           foreign_key: :reviewed_by_id, inverse_of: :reviewed_by, dependent: :nullify
  # Must run before `dependent: :nullify` clears user_id. Uncredited
  # submissions (and their blobs) die with the account; a photo that
  # became the dish photo stays, with an anonymized byline.
  before_destroy :discard_uncredited_photo_submissions, prepend: true
  has_many :mcp_tokens, dependent: :destroy
  # Doorkeeper's tables reference `users` by `resource_owner_id` and
  # ship no association of their own, so deleting a member who had
  # connected an OAuth app raised InvalidForeignKey. Destroying them is
  # also the only correct answer: a live grant for a deleted account is
  # a credential with no owner.
  has_many :oauth_access_grants, class_name: "Doorkeeper::AccessGrant",
           foreign_key: :resource_owner_id, inverse_of: false, dependent: :destroy
  has_many :oauth_access_tokens, class_name: "Doorkeeper::AccessToken",
           foreign_key: :resource_owner_id, inverse_of: false, dependent: :destroy
  has_many :suggestions, dependent: :nullify
  has_many :user_item_overrides, dependent: :destroy
  has_many :overridden_items, through: :user_item_overrides, source: :item
  has_many :restaurant_visits, dependent: :destroy
  has_many :favorite_restaurants, dependent: :destroy
  has_many :favorited_restaurants, through: :favorite_restaurants, source: :restaurant
  has_many :favorite_items, dependent: :destroy
  has_many :favorited_items, through: :favorite_items, source: :item
  # A chat transcript is personal — it goes with the account, unlike the
  # menu data a conversation may have contributed.
  has_many :conversations, dependent: :destroy

  # The counter and spend ledger for restaurant photo reads; the row
  # outlives the account (the daily cost ceiling sums it).
  has_many :restaurant_photo_reads, dependent: :nullify
  has_many :created_cities, class_name: "City", foreign_key: :created_by_user_id,
           inverse_of: :created_by_user, dependent: :nullify

  # Legal remediation E2 — back-references with no ON DELETE rule at the
  # DB level. Account deletion would hit a foreign-key violation unless
  # these are nullified in Ruby first. The rows are part of the shared,
  # crowd-built menu graph (see docs/vision.md) — it shouldn't vanish
  # when one contributor leaves — so we drop the attribution, not the
  # row. The user's own personal records (reviews, profile, overrides,
  # visits) are destroyed above.
  has_many :ingestion_runs, inverse_of: :user, dependent: :nullify
  has_many :created_items, class_name: "Item", foreign_key: :created_by_user_id,
           inverse_of: :created_by_user, dependent: :nullify
  has_many :created_restaurants, class_name: "Restaurant", foreign_key: :created_by_user_id,
           inverse_of: :created_by_user, dependent: :nullify
  has_many :claimed_restaurants, class_name: "Restaurant", foreign_key: :claimed_by_user_id,
           inverse_of: :claimed_by_user, dependent: :nullify
  has_many :resolved_suggestions, class_name: "Suggestion", foreign_key: :resolved_by_user_id,
           inverse_of: :resolved_by_user, dependent: :nullify
  has_many :human_verified_items, class_name: "Item", foreign_key: :human_verified_by_user_id,
           inverse_of: :human_verified_by_user, dependent: :nullify
  has_many :restaurant_verified_items, class_name: "Item", foreign_key: :restaurant_verified_by_user_id,
           inverse_of: :restaurant_verified_by_user, dependent: :nullify

  # Handles are stored lowercase: they're public identity (/u/:handle,
  # review bylines), so "Alice" and "alice" coexisting would be an
  # impersonation surface. `normalizes` downcases on assignment AND in
  # finders (find_by(handle:)), which is what makes /users/:handle
  # lookups case-insensitive without touching the query. The
  # case-insensitive uniqueness check is belt-and-braces for any write
  # path that predates normalization.
  normalizes :handle, with: ->(handle) { handle.downcase }
  validates :handle, presence: true, uniqueness: { case_sensitive: false },
                     format: { with: /\A[a-z0-9_]{3,30}\z/i }

  # The public bio on /u/:handle. Plain text, capped so it stays a line
  # or two under the name; a blank one is stored as NULL so "no bio"
  # has one spelling.
  BIO_MAX_LENGTH = 300
  # NUL is dropped because Postgres text cannot store it (a 500, not a 422).
  normalizes :bio, with: ->(bio) { bio.delete("\u0000").strip.presence }
  validates :bio, length: { maximum: BIO_MAX_LENGTH }

  # Mirrors the `super_admin_implies_admin` CHECK constraint so the
  # invariant surfaces as a 422 rather than a PG::CheckViolation 500.
  # The database is still the enforcement; this is the error message.
  validate :super_admin_must_be_admin

  before_validation :ensure_jti, on: :create
  before_validation :assign_default_handle, on: :create
  after_create_commit :ensure_profile

  # Find or create a user from an OmniAuth auth hash. Used by both the
  # google_oauth2 and apple callbacks. New users get an empty
  # UserProfile (via the after_create_commit callback) and are marked
  # confirmed — the OAuth provider has already verified the email.
  #
  # Apple's callback only returns the user's name on the very first
  # sign-in, so display_name is best-effort: filled when present, kept
  # otherwise.
  def self.from_omniauth(auth)
    user = find_or_initialize_by(provider: auth.provider, uid: auth.uid)
    # Use `blank?` rather than `||=` because the users.email column has
    # `default: ""` from Devise's migration generator — fresh records
    # come back with an empty string, which is truthy and would block
    # ||= from filling in the OAuth-provided email.
    user.email          = auth.info.email if user.email.blank?
    user.display_name   = auth.info.name  if user.display_name.blank?
    user.confirmed_at ||= Time.current

    # Devise needs *some* password for :database_authenticatable's
    # encrypted_password column to be set. Generate a random one on
    # first sign-in only — never rotate it on subsequent logins (the
    # `password` virtual is always nil on re-loaded records, so `||=`
    # would otherwise re-assign forever).
    if user.new_record?
      user.password              = Devise.friendly_token[0, 20]
      user.password_confirmation = user.password
    end

    user.save
    user
  end

  # Contributing (uploading, scanning, reading photos, adding a restaurant
  # or a city) can be taken away from one account without touching what it
  # reads: someone filtering for an allergy keeps their menus through a
  # false flag. Set by `Restaurants::ReadPhotos` when reads are flagged,
  # cleared by an admin (`set_contribution_lock`).
  CONTRIBUTIONS_LOCKED_MESSAGE =
    "This account can no longer upload, scan, or add places, because something it sent was flagged. " \
    "Menus and filters still work. Contact support to have it reviewed."

  def contributions_locked? = contributions_locked_at.present?

  def lock_contributions!(reason)
    return self if contributions_locked?

    update!(contributions_locked_at: Time.current, contributions_locked_reason: reason.to_s.truncate(200))
    Rails.logger.warn("[contributions] locked user #{id}: #{reason}")
    self
  end

  def unlock_contributions!
    # The flags behind the lock stay on file; counting starts over from
    # here, or the next single flag would lock the account again.
    update!(contributions_locked_at: nil, contributions_locked_reason: nil,
            contributions_unlocked_at: Time.current)
    self
  end

  # OAuth-created users have a `provider` set; only ask Devise to
  # validate their password when they're plain email/password users
  # OR when they've explicitly set one.
  def password_required?
    return false if provider.present? && !encrypted_password_changed?
    super
  end

  private

  # `is_super_admin` is the tier above `is_admin`: no spend ceilings, no
  # tool-round cap, no request throttle — and no extra tools, because the
  # constraint below means a super admin is already an admin. It is
  # granted only by Biteworthy::AdminRoster (rake / console), never by
  # `set_user_role` or PATCH /admin/users/:id; see the migration for why
  # that boundary is the whole point of having a second bit.
  #
  # No `super_admin?` / `skip_confirmations?` wrappers here on purpose:
  # ActiveRecord already generates both, and the codebase reads the
  # columns directly (`is_admin?`) rather than through aliases.
  def super_admin_must_be_admin
    return unless is_super_admin && !is_admin

    errors.add(:is_super_admin, "requires is_admin")
  end

  # Devise mails (reset instructions) ride the queue like every other
  # mailer: a synchronous SMTP call would leak account existence through
  # response latency on the uniform-202 endpoint, park a Puma thread on
  # an external service, and lose the mail on a transient failure.
  def send_devise_notification(notification, *args)
    devise_mailer.send(notification, self, *args).deliver_later
  end

  def ensure_jti
    self.jti ||= SecureRandom.uuid
  end

  # Legal remediation E9 — give accounts that didn't choose a handle a
  # NEUTRAL default. The handle is shown publicly (on reviews and at
  # /u/:handle), so it must not leak the email local-part the way the
  # old `default_handle_from_email` did ("jane.doe@…" → "jane_doe").
  # `diner_<random>` carries no PII; a user can still set a custom
  # handle at signup.
  def assign_default_handle
    return if handle.present?
    self.handle = loop do
      candidate = "diner_#{SecureRandom.hex(4)}"
      break candidate unless User.exists?(handle: candidate)
    end
  end

  def ensure_profile
    create_profile! unless profile
  end

  def discard_uncredited_photo_submissions
    dish_photo_submissions.find_each do |submission|
      if submission.credited?
        submission.update_columns(
          user_id: nil,
          credit_name: DishPhotoSubmission::ANONYMOUS_CREDIT,
          updated_at: Time.current
        )
      else
        submission.photo.purge if submission.photo.attached?
        submission.destroy!
      end
    end
  end
end
