class Restaurant < ApplicationRecord
  include HasPhotoValidation

  STATUSES = %w[draft published closed].freeze

  belongs_to :city
  delegate :currency, to: :city
  belongs_to :claimed_by_user, class_name: "User", optional: true
  # Phase 6.2 — community-created restaurants record their creator;
  # admin/seed-created rows leave this nil.
  belongs_to :created_by_user, class_name: "User", optional: true

  # Nullify, not delete: the spend and the missed-wheat count were real
  # and the dashboard's history must not shrink when a run is cleaned up.
  has_many :jev_observations, as: :subject, dependent: :nullify
  has_many :addresses,     dependent: :destroy
  has_many :hours,         dependent: :destroy
  has_many :menus,         dependent: :destroy
  has_many :menu_sections, through: :menus
  has_many :items,         dependent: :destroy
  has_many :favorite_restaurants, dependent: :destroy
  has_many :restaurant_visits,    dependent: :destroy
  # `suggestions.subject` is polymorphic, so there is no foreign key to
  # stop this and no association to cascade it — a hard delete left the
  # suggestion behind, and `belongs_to :subject` is required, so the
  # orphan could never even be rejected ("Subject must exist") while
  # still counting in the dashboard's pending queue. Restaurant claims
  # are suggestions with a Restaurant subject, which is how a claimed
  # restaurant could strand its own claim forever.
  has_many :suggestions, as: :subject, dependent: :destroy
  # Nullify, not destroy: a run is the spend record for a scan, and
  # Ingestion::CostMetrics reports by date rather than by restaurant.
  # Destroying it with the restaurant would quietly reduce a historical
  # total. Every FK into `restaurants` is a plain REFERENCES with no
  # ON DELETE, so an association missing here is a 500, not a leak —
  # spec/models/hard_delete_cascade_spec.rb is where that gets caught.
  has_many :ingestion_runs,       dependent: :nullify

  # Owner-supplied branding (Restaurants::Branding is the only writer).
  # Only the WebP variants are ever served: the logo rides on every
  # restaurant card, the banner sits across the restaurant page header.
  has_one_attached :logo do |attachable|
    attachable.variant :thumb, resize_to_limit: [ 400, 400 ], format: :webp
  end
  has_one_attached :banner do |attachable|
    attachable.variant :card, resize_to_limit: [ 1600, 600 ], format: :webp
  end
  validates_image_attachments :logo, :banner

  validates :slug, :name, presence: true
  validates :slug, uniqueness: true
  validates :status, inclusion: { in: STATUSES }

  # `published` is the chokepoint every public read already goes
  # through — the list and detail endpoints, the item and review and
  # suggestion loaders, the chat discovery tools, and
  # Cities::RestaurantRanking. Folding the archive check in here is what
  # makes an admin archive actually hide a restaurant, in one place
  # instead of thirty. The two readers that deliberately bypass it are
  # the saved-restaurant lists, which show unpublished rows on purpose;
  # they filter on `kept` themselves.
  scope :kept,      -> { where(archived_at: nil) }
  scope :archived,  -> { where.not(archived_at: nil) }
  scope :published, -> { kept.where(status: "published") }

  # A community member's say over the restaurant they added, while it is
  # still a draft. The scan door (`Ingestion::StartRun.can_target?`) and
  # the branding gate (`Restaurants::Branding.authorize!`) both ask this,
  # so the rule has one spelling; publishing ends it.
  def draft_created_by?(user)
    status == "draft" && created_by_user_id.present? && created_by_user_id == user&.id
  end
  # Phase 6.4 — the moderation lens. Two ways a restaurant enters it:
  # a community member created it (created_by_user_id present), OR a
  # community member re-scanned an existing/seeded restaurant, which
  # leaves `suggested` items behind (6.4.1 — codex caught that
  # rescans escaped the creator-only version of this scope).
  # Split from `community_published` so the admin list can ask for
  # "community, and archived" — chaining the published version there
  # produced `archived_at IS NOT NULL AND archived_at IS NULL`, a lens
  # that could never return a row.
  scope :community, -> {
    where(
      "restaurants.created_by_user_id IS NOT NULL OR EXISTS (
         SELECT 1 FROM items
         WHERE items.restaurant_id = restaurants.id
           AND items.confidence = 'suggested'
       )"
    )
  }
  scope :community_published, -> { published.community }

  # Phase 6.4 — graduate a community-verified menu to strict-mode
  # visibility: flip every `suggested` association a HUMAN vouched for
  # to `confirmed`, plus the items' own confidence. Deliberately does
  # NOT touch `source: ai` rows — the admin is endorsing the human
  # verifier's judgment, not the model's unreviewed guesses.
  #
  # update_all is safe here: the join callbacks only sync the
  # denormalized id arrays, and no ids change.
  #
  # Returns counts for the admin-facing confirmation message.
  def confirm_community_associations!
    transaction do
      ingredients_n = ItemIngredient.joins(:item)
                                    .where(items: { restaurant_id: id },
                                           confidence: "suggested", source: "human")
                                    .update_all(confidence: "confirmed")
      tags_n        = ItemTag.joins(:item)
                             .where(items: { restaurant_id: id },
                                    confidence: "suggested", source: "human")
                             .update_all(confidence: "confirmed")

      # Only items whose EVERY association is now confirmed graduate —
      # an item still carrying a non-confirmed join (suggested or inferred)
      # must stay at its weakest link, or strict mode would show it while
      # an unverified association remains (6.4.1 — codex).
      # Zero-ingredient dishes stay suggested regardless of tags.
      items_n = items.where(confidence: %w[suggested inferred])
                     .where("EXISTS (SELECT 1 FROM item_ingredients WHERE item_ingredients.item_id = items.id)")
                     .where.not(id: ItemIngredient.where(confidence: %w[suggested inferred]).select(:item_id))
                     .where.not(id: ItemTag.where(confidence: %w[suggested inferred]).select(:item_id))
                     .update_all(confidence: "confirmed")

      { items: items_n, ingredients: ingredients_n, tags: tags_n }
    end
  end

  # SEO-friendly URLs (`/restaurants/ninis-1`) need lookup-by-slug;
  # mobile/api consumers still pass UUIDs. Single endpoint accepts
  # either by sniffing the value.
  UUID_FORMAT = /\A[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\z/i

  def self.find_by_id_or_slug!(value)
    if value.to_s.match?(UUID_FORMAT)
      find(value)
    else
      find_by!(slug: value)
    end
  end

  # Single source of truth for the public web path
  # (`/restaurants/<country>/<region>/<city>/<slug>`). Country/region/city
  # are for humans + SEO; lookup is always by the trailing slug, so a
  # stale or mismatched location segment never breaks the link — the web
  # page just redirects to whatever this returns. Callers must
  # `includes(:city)` to avoid an N+1.
  #
  # The location segments are parameterized (they only have to read well);
  # the slug is percent-encoded, since it is the lookup key and must
  # survive the round trip exactly.
  def web_path
    country_seg = Cities::Create.country_segment(city.country)
    # Older rows may hold a state code ("CO", from the Durango seed task).
    region      = Cities::Create.state_name(city.region, city.country) || city.region
    region_seg  = region.to_s.parameterize.presence || "na"
    city_seg    = city.slug.to_s.parameterize.presence || "na"
    "/restaurants/#{country_seg}/#{region_seg}/#{city_seg}/#{ERB::Util.url_encode(slug)}"
  end
end
