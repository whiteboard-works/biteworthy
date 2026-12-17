class City < ApplicationRecord
  # No zero-decimal currencies (JPY, CLP) yet: scans and admin input read amounts as hundredths.
  EUROZONE = %w[AT BE CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK].freeze
  CURRENCY_BY_COUNTRY = {
    "US" => "USD", "CA" => "CAD", "MX" => "MXN", "BR" => "BRL", "AR" => "ARS",
    "CO" => "COP", "PE" => "PEN", "GB" => "GBP", "CH" => "CHF",
    "AU" => "AUD", "NZ" => "NZD"
  }.merge(EUROZONE.index_with("EUR")).freeze

  has_many :restaurants, dependent: :destroy
  validates :slug, :name, presence: true
  validates :slug, uniqueness: true
  validates :name, length: { minimum: 2, message: "must be at least 2 characters" }

  # Menus print a symbol, not an ISO code, so the city decides what a price means.
  def currency
    CURRENCY_BY_COUNTRY.fetch(country.to_s.upcase, "USD")
  end

  # The wire shape every city list shares: REST, admin, and the tools.
  def summary
    { id: id, slug: slug, name: name, region: region, country: country }
  end
end
