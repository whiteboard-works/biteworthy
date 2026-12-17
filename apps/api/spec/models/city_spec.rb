require "rails_helper"

# Menus don't print an ISO code, so a city's country decides what a
# scanned "12,50" means. Getting it wrong shows a São Paulo dish in dollars.
RSpec.describe City do
  describe "#currency" do
    it "maps the country to its ISO 4217 currency" do
      expect(build(:city, country: "BR").currency).to eq("BRL")
      expect(build(:city, country: "US").currency).to eq("USD")
      expect(build(:city, country: "DE").currency).to eq("EUR")
    end

    it "accepts a lowercase country code" do
      expect(build(:city, country: "br").currency).to eq("BRL")
    end

    # Extraction and admin input still treat amounts as hundredths, so a
    # yen menu would read 100x too high. Leave those out until they scale.
    it "leaves out currencies with no minor unit" do
      expect(build(:city, country: "JP").currency).to eq("USD")
      expect(build(:city, country: "CL").currency).to eq("USD")
    end

    it "falls back to USD for a country it does not know" do
      expect(build(:city, country: "ZZ").currency).to eq("USD")
    end
  end
end
