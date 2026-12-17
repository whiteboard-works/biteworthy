class City < ApplicationRecord
  # No zero-decimal currencies (JPY, CLP) yet: scans and admin input read amounts as hundredths.
  EUROZONE = %w[AT BE CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK].freeze
  CURRENCY_BY_COUNTRY = {
    "US" => "USD", "CA" => "CAD", "MX" => "MXN", "BR" => "BRL", "AR" => "ARS",
    "CO" => "COP", "PE" => "PEN", "GB" => "GBP", "CH" => "CHF",
    "AU" => "AUD", "NZ" => "NZD"
  }.merge(EUROZONE.index_with("EUR")).freeze

  has_many :restaurants, dependent: :destroy
  # Who added it, when that was not an admin's seed: signed-in users may
  # add a city, and a daily cap counts their rows.
  belongs_to :created_by_user, class_name: "User", optional: true, inverse_of: :created_cities
  validates :slug, :name, presence: true
  validates :slug, uniqueness: true
  validates :name, length: { minimum: 2, message: "must be at least 2 characters" }

  # Menus print a symbol, not an ISO code, so the city decides what a price means.
  def currency
    CURRENCY_BY_COUNTRY.fetch(country.to_s.upcase, "USD")
  end

  # What a tool hands a model. A city a signed-in user added carries a
  # name a stranger chose, so it is fenced like any other untrusted text.
  def summary_for_tools
    return summary if created_by_user_id.nil?

    summary.merge(name: Tools::Untrusted.fence(name))
  end

  # The wire shape every city list shares: REST, admin, and the tools.
  def summary
    { id: id, slug: slug, name: name, region: region, country: country }
  end
end
