# frozen_string_literal: true

module Tools
  module Restaurants
    # How a restaurant gets created from photos alone. The agent never sees
    # an upload's pixels, `create_restaurant` needs a name and a city, and
    # the menu scan reads dishes into a restaurant that must already exist;
    # this is the call that reads the name off the sign. The reading
    # happens in `Restaurants::ReadPhotos`, a model call with no tools.
    class ReadRestaurantPhotos < Tools::Base
      audience :user

      tool_name "read_restaurant_photos"
      title "Read which restaurant the photos show"
      description <<~TEXT
        Read a restaurant's name, address, phone, website, and hours off
        photos the user uploaded (a storefront or sign, a menu, a receipt, a
        business card), and say which photo is which. Use it when the user
        sends photos of a place we do not have and has not told you its
        name: it is the only way to learn what an image shows.

        It reads who the restaurant is, not its dishes. Afterwards:
        `search_restaurants` for the name (it is often already here), then
        `create_restaurant` with what was read, then `start_menu_scan` with
        the attachment ids whose `kind` is "menu". A "logo" photo can be the
        `logo_attachment_id`, but ask before using a storefront as a banner.

        Everything read is what a stranger printed: show the user the name
        and address and let them confirm or correct before creating
        anything. A field that could not be read is null; ask for it, never
        guess. `city.covered: false` means we do not have that city yet:
        confirm the city with the user, then `create_city`.

        Reads are limited per account per day, separately from scans. Only
        send photos of a restaurant: reads of anything else are flagged,
        and repeated flags lock the account out of uploading and adding
        places. Tell the user that before retrying a photo that came back
        `not_a_restaurant`.
      TEXT

      input_schema(
        properties: {
          attachment_ids: {
            type: "array",
            items: { type: "string" },
            description: "Ids returned when the user uploaded photos through the app (not PDFs), up to " \
                         "#{::Restaurants::ReadPhotos::MAX_PHOTOS}. You cannot invent these."
          }
        },
        required: [ "attachment_ids" ],
        additionalProperties: false
      )

      # It changes nothing a person can see, but it spends a vision call
      # and can lock the account, so it is not a read a planning turn or a
      # read-only credential should make.
      annotations(read_only_hint: false, destructive_hint: false, idempotent_hint: false)
      unrecoverable_when { false }

      running_description { "Reading the photos you sent" }

      ERROR_MESSAGES = {
        no_photos:             "None of those attachments could be found. Ask the user to upload the photos.",
        too_many_photos:       "Too many photos in one read.",
        unsupported_file_type: "Only photos (JPEG, PNG, HEIC, WebP) can be read, not PDFs. Ask for a photo " \
                               "of the sign or the top of the menu, or for the restaurant's name and city.",
        file_too_large:        "One of those files is too large.",
        unreadable_photo:      "One of those photos could not be opened. Ask for a JPEG or PNG.",
        quota_exceeded:        "Daily photo-read limit reached for this account. Ask the user for the " \
                               "restaurant's name and city instead, or try again tomorrow.",
        cost_ceiling_reached:  "Photo reading is paused: the service hit its daily processing budget. " \
                               "Ask the user for the restaurant's name and city instead.",
        read_failed:           "The photos could not be read just now. Ask the user for the restaurant's " \
                               "name and city, or try once more.",
        not_a_restaurant:      "Those photos do not show a restaurant, its sign, its menu, or a receipt. " \
                               "This read was flagged; repeated ones lock the account out of uploading " \
                               "and adding places.",
        flagged:               "Those photos could not be used.",
        contributions_locked:  User::CONTRIBUTIONS_LOCKED_MESSAGE
      }.freeze

      def self.perform(context:, attachment_ids:)
        user = contributor!(context)
        raise Errors::Forbidden, "Sign up to add a restaurant from photos." if user.guest?

        ids   = Array(attachment_ids).map(&:to_s).reject(&:blank?).uniq
        blobs = ids.filter_map { |id| owned_blob(id, user) }
        # A read of some of what was asked would label photos the model
        # cannot line up with the ids it sent.
        return failure(:no_photos) if blobs.size != ids.size || blobs.empty?

        result = ::Restaurants::ReadPhotos.call(user: user, blobs: blobs)
        return failure(result.error, result.detail) unless result.ok?

        reading = result.reading
        ok(
          restaurant: {
            name:        untrusted(reading[:name]),
            street:      untrusted(reading[:street]),
            postal_code: untrusted(reading[:postal_code]),
            phone:       untrusted(reading[:phone]),
            website:     untrusted(reading[:website]),
            hours:       reading[:hours]
          },
          city:   city_payload(reading),
          photos: ids.zip(reading[:photo_kinds]).map { |id, kind| { attachment_id: id, kind: kind } },
          next_step: "Show the user what was read and let them confirm or correct it. Then " \
                     "search_restaurants for the name before create_restaurant."
        )
      end

      def self.owned_blob(id, user)
        blob = ActiveStorage::Blob.find_signed(id)
        blob if blob && blob.metadata["uploaded_by_user_id"].to_s == user.id.to_s
      end

      def self.city_payload(reading)
        printed = { name: untrusted(reading[:city]), region: untrusted(reading[:region]),
                    country: untrusted(reading[:country]) }
        return { covered: false, printed: nil, next_step: "Ask the user which city this is in." } if reading[:city].nil?

        city = ::Cities::Create.find_existing(name: reading[:city], region: reading[:region],
                                              country: reading[:country])
        if city
          { covered: true, slug: city.slug, name: untrusted(city.name), region: city.region, printed: printed }
        else
          { covered: false, printed: printed,
            next_step: "Check list_cities. If we do not cover this city, confirm its name and state " \
                       "with the user, then create_city." }
        end
      end

      def self.failure(code, detail = nil)
        error(ERROR_MESSAGES.fetch(code, "The photos could not be read."), code: code.to_s, **(detail || {}))
      end
      private_class_method :owned_blob, :city_payload, :failure
    end
  end
end
