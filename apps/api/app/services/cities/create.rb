# frozen_string_literal: true

# Adding a city Biteworthy covers. Shared by the admin REST endpoint and
# the `create_city` tool so the slug rule and the duplicate check live in
# one place — a second "salt-lake-city" beside "slc" would split a city's
# restaurants across two pages.
module Cities
  class Create
    class Duplicate < StandardError
      attr_reader :city

      def initialize(city)
        @city = city
        super("#{city.name}, #{city.region} already exists as '#{city.slug}'")
      end
    end

    # A signed-in user adds the city they are standing in, not an atlas:
    # a slug is permanent, so a mistake here is too. Admins are not capped.
    class LimitReached < StandardError
      def initialize = super("You have added as many cities as one account can in a day. Try again tomorrow.")
    end

    PER_USER_DAILY_DEFAULT = 2

    # Signed-in users can add a city, and its name is then read by every
    # other caller's agent, so it has to look like a place name. Tools fence
    # it as well (`City#summary_for_tools`); this bounds what can be fenced.
    MAX_NAME_LENGTH = 40
    NAME = /\A[\p{L}\p{M}][\p{L}\p{M} .,'’-]{1,#{MAX_NAME_LENGTH - 1}}\z/

    # Full names are what `cities.region` holds (Durango's is "Colorado")
    # and what the location URLs are built from, so a typo here would be
    # permanent in every restaurant URL in the city. Codes are accepted as
    # input and stored as the name.
    US_STATES = {
      "AL" => "Alabama", "AK" => "Alaska", "AZ" => "Arizona", "AR" => "Arkansas",
      "CA" => "California", "CO" => "Colorado", "CT" => "Connecticut", "DE" => "Delaware",
      "DC" => "District of Columbia", "FL" => "Florida", "GA" => "Georgia", "HI" => "Hawaii",
      "ID" => "Idaho", "IL" => "Illinois", "IN" => "Indiana", "IA" => "Iowa",
      "KS" => "Kansas", "KY" => "Kentucky", "LA" => "Louisiana", "ME" => "Maine",
      "MD" => "Maryland", "MA" => "Massachusetts", "MI" => "Michigan", "MN" => "Minnesota",
      "MS" => "Mississippi", "MO" => "Missouri", "MT" => "Montana", "NE" => "Nebraska",
      "NV" => "Nevada", "NH" => "New Hampshire", "NJ" => "New Jersey", "NM" => "New Mexico",
      "NY" => "New York", "NC" => "North Carolina", "ND" => "North Dakota", "OH" => "Ohio",
      "OK" => "Oklahoma", "OR" => "Oregon", "PA" => "Pennsylvania", "RI" => "Rhode Island",
      "SC" => "South Carolina", "SD" => "South Dakota", "TN" => "Tennessee", "TX" => "Texas",
      "UT" => "Utah", "VT" => "Vermont", "VA" => "Virginia", "WA" => "Washington",
      "WV" => "West Virginia", "WI" => "Wisconsin", "WY" => "Wyoming"
    }.freeze

    # Brazil's 26 states and the Federal District, by their UF codes.
    BR_STATES = {
      "AC" => "Acre", "AL" => "Alagoas", "AP" => "Amapá", "AM" => "Amazonas",
      "BA" => "Bahia", "CE" => "Ceará", "DF" => "Distrito Federal", "ES" => "Espírito Santo",
      "GO" => "Goiás", "MA" => "Maranhão", "MT" => "Mato Grosso", "MS" => "Mato Grosso do Sul",
      "MG" => "Minas Gerais", "PA" => "Pará", "PB" => "Paraíba", "PR" => "Paraná",
      "PE" => "Pernambuco", "PI" => "Piauí", "RJ" => "Rio de Janeiro", "RN" => "Rio Grande do Norte",
      "RS" => "Rio Grande do Sul", "RO" => "Rondônia", "RR" => "Roraima", "SC" => "Santa Catarina",
      "SP" => "São Paulo", "SE" => "Sergipe", "TO" => "Tocantins"
    }.freeze

    # The countries a city can be added in, keyed by the code `cities.country`
    # holds. `segment` is the country part of every restaurant URL there.
    COUNTRIES = {
      "US" => { name: "United States", segment: "usa", states: US_STATES, example: "'Utah' or 'UT'",
                aliases: [ "us", "usa", "united states", "united states of america" ] },
      "BR" => { name: "Brazil", segment: "brazil", states: BR_STATES, example: "'São Paulo' or 'SP'",
                aliases: [ "br", "brazil", "brasil" ] }
    }.freeze

    class << self
      def call(name:, region:, country: nil, creator: nil)
        clean_name = name.to_s.strip
        raise ArgumentError, "name required" if clean_name.parameterize.blank?
        raise ArgumentError, "name must be a city's name: letters, spaces, and . , ' - only, at most #{MAX_NAME_LENGTH} characters" unless clean_name.match?(NAME)

        code = country_code(country)
        raise ArgumentError, "country must be one of #{COUNTRIES.keys.join(', ')}" if code.nil?

        state = state_name(region, code)
        if state.nil?
          info = COUNTRIES.fetch(code)
          raise ArgumentError, "region must be a state of #{info[:name]}, e.g. #{info[:example]}"
        end

        # Check-then-insert, so two overlapping requests could both pass the
        # check; a transaction-scoped advisory lock makes them take turns.
        City.transaction do
          City.connection.execute("SELECT pg_advisory_xact_lock(hashtext('cities_create'))")
          # Cities are few enough to compare in Ruby; see same_name?.
          base = clean_name.parameterize
          # A namesake in another country is a different city.
          same_name = City.order(:created_at).select do |c|
            c.country.to_s.strip.upcase == code && same_name?(c.name, clean_name)
          end
          # Older rows may hold a code ("CO", from the Durango seed task) or
          # stray whitespace, so compare normalized states.
          in_state = same_name.select { |c| state_name(c.region, code) == state }
          # "SC" could be Santa Clara or Santa Cruz; picking one would file
          # restaurants under the wrong city.
          if in_state.size > 1
            raise ArgumentError, "'#{clean_name}' could be #{in_state.map(&:name).join(' or ')}; use the full name"
          end
          raise Duplicate, in_state.first if in_state.any?

          # A same-named row whose state can't be read might be this city or
          # another state's; guessing either way is wrong, so make someone say.
          if (unknown = same_name.find { |c| state_name(c.region, code).nil? })
            raise ArgumentError, "'#{unknown.name}' (#{unknown.slug}) is on file with no state; set its state first"
          end

          # After the duplicate checks: someone at their limit who names a
          # city we already have is still told its slug.
          raise LimitReached if over_daily_limit?(creator)

          City.create!(name: clean_name, slug: unique_slug(base, state), region: state, country: code,
                       created_by_user: creator)
        end
      end

      # The city a name on a sign or receipt refers to, if we cover it. The
      # same comparison `call` uses to refuse a duplicate, so "SLC, UT"
      # finds Salt Lake City. nil when nothing matches or more than one
      # does: guessing would file a restaurant under the wrong city.
      def find_existing(name:, region: nil, country: nil)
        matches = matching(name: name, region: region, country: country)
        matches.one? ? matches.first : nil
      end

      # Whether a printed city names more than one city we cover
      # ("Springfield" with no state). Not the same as not covering it:
      # the person has to say which, and adding another would be wrong.
      def ambiguous?(name:, region: nil, country: nil)
        matching(name: name, region: region, country: country).many?
      end

      def matching(name:, region:, country:)
        return [] if name.to_s.parameterize.blank?

        code = country_code(country)
        return [] if code.nil?

        state = state_name(region, code)
        # A region we cannot place ("Dgo." read as a US state) is not the
        # same as no region: matching on the name alone would file a
        # restaurant in Durango, Mexico under Durango, Colorado.
        return [] if region.to_s.strip.present? && state.nil?

        matches = City.order(:created_at).select do |c|
          c.country.to_s.strip.upcase == code && same_name?(c.name, name.to_s.strip)
        end
        state ? matches.select { |c| state_name(c.region, code) == state } : matches
      end

      def over_daily_limit?(creator)
        return false if creator.nil? || creator.is_admin?

        limit = Integer(ENV.fetch("CITIES_PER_USER_PER_DAY", PER_USER_DAILY_DEFAULT))
        City.where(created_by_user_id: creator.id, created_at: 24.hours.ago..).count >= limit
      end

      # Springfield, IL and Springfield, MO are different cities; the second
      # one to arrive gets its state in the slug, then a number if needed.
      def unique_slug(base, state)
        return base unless City.exists?(slug: base)

        with_state = "#{base}-#{state.parameterize}"
        return with_state unless City.exists?(slug: with_state)

        n = 2
        n += 1 while City.exists?(slug: "#{with_state}-#{n}")
        "#{with_state}-#{n}"
      end

      # Punctuation, civic abbreviations, and initials ("SLC" for Salt
      # Lake City, either way round) all name the same city.
      def same_name?(a, b)
        name_key(a) == name_key(b) || initials(a) == compact(b) || initials(b) == compact(a)
      end

      # "Ft. Worth" and "Fort Worth", "St. Louis" and "Saint Louis": the
      # civic abbreviations people actually type, expanded before comparing.
      WORD_ABBREVIATIONS = { "ft" => "fort", "st" => "saint", "mt" => "mount", "pt" => "point" }.freeze

      # Separators are ignored entirely, so spacing and punctuation can't
      # split a city: "Coeur d'Alene" = "Coeur d Alene", "D.C." = "DC",
      # "Cañon City" = "Canon City".
      def name_key(name)
        ActiveSupport::Inflector.transliterate(name).downcase.split(/[^[:alnum:]]+/).reject(&:empty?)
            .map { |w| WORD_ABBREVIATIONS.fetch(w, w) }.join
      end

      def initials(name) = ActiveSupport::Inflector.transliterate(name).split(/[^[:alnum:]]+/).reject(&:empty?).map { |w| w[0] }.join.downcase
      def compact(name) = ActiveSupport::Inflector.transliterate(name).gsub(/[^[:alnum:]]/, "").downcase

      # Blank means the US, which every city was before Brazil.
      def country_code(country)
        key = fold(country)
        return "US" if key.empty?

        COUNTRIES.find { |_, info| info[:aliases].include?(key) }&.first
      end

      def country_segment(country)
        COUNTRIES.dig(country.to_s.strip.upcase, :segment) || country.to_s.parameterize
      end

      # Accents are optional in input ("Sao Paulo"); the stored name keeps them.
      def state_name(region, country = "US")
        states = COUNTRIES.dig(country.to_s.strip.upcase, :states)
        return if states.nil?

        value = region.to_s.strip
        states[value.upcase] || states.values.find { |n| fold(n) == fold(value) }
      end

      def fold(value) = ActiveSupport::Inflector.transliterate(value.to_s.strip).downcase
    end
  end
end
