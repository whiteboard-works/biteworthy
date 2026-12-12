# frozen_string_literal: true

module Tools
  module Restaurants
    class CreateCity < Tools::AdminBase
      tool_name "create_city"
      title "Add a city we cover"
      description <<~TEXT
        Add a city so restaurants can be created in it. Call `list_cities`
        first — a second spelling of a city we already have ("SLC" next to
        "Salt Lake City") splits its restaurants across two pages.

        Use the city's full name as people write it ("Salt Lake City", not
        "SLC"), its `country` ("US" or "BR" for Brazil; always say which,
        since codes like "PA" and "SC" are states in both), and
        its state as `region` ("Utah" or "UT"; "São Paulo" or "SP"; stored
        as the full name). The slug is derived from the name and is
        permanent: it is part of every restaurant URL in the city.

        Adding a city publishes nothing on its own. Follow up with
        `create_restaurant` and a menu scan.
      TEXT

      input_schema(
        properties: {
          name:   { type: "string", description: "City name, e.g. 'Salt Lake City'." },
          region:  { type: "string", description: "State, e.g. 'Utah' or 'UT'; in Brazil 'São Paulo' or 'SP'." },
          country: { type: "string", description: "'US' or 'BR' (Brazil)." }
        },
        required: %w[name region country],
        additionalProperties: false
      )

      annotations(read_only_hint: false, destructive_hint: false, idempotent_hint: false)

      running_description { |args| args[:name].to_s.strip.present? ? "Adding #{args[:name].to_s.strip.truncate(30)}" : "Adding the city" }

      def self.perform(context:, name:, region:, country:)
        context.admin!
        city = ::Cities::Create.call(name: name, region: region, country: country)
        ok(
          created: true,
          city: city.summary,
          next_step: "Add restaurants with create_restaurant using city_slug '#{city.slug}'."
        )
      rescue ::Cities::Create::Duplicate => e
        ok(created: false, reason: "already_exists", city: e.city.summary)
      rescue ArgumentError => e
        raise Errors::InvalidArgument, e.message
      end
    end
  end
end
