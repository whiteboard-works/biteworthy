module Api
  module V1
    # POST /api/v1/restaurant_photo_reads — who is this restaurant?
    #
    # The "add a restaurant" form's photo-first door. The chat reaches the
    # same reading through `read_restaurant_photos`, but that tool fences
    # every string for a model to read; a form shows a person plain text
    # (React escapes it) and lets them correct it before anything is
    # created. Quotas, flags and the account lock live in
    # ::Restaurants::ReadPhotos, where both doors share them.
    #
    # Guests are refused (BaseController): a read can lock an account, and
    # a guest account is disposable.
    class RestaurantPhotoReadsController < BaseController
      before_action :reject_locked_contributor!

      MESSAGES = {
        no_photos:             "Those photos could not be found. Upload them again.",
        too_many_photos:       "That is too many photos at once. Send up to #{::Restaurants::ReadPhotos::MAX_PHOTOS}.",
        unsupported_file_type: "Only photos can be read here, not PDFs. Try a photo of the sign or the top of the menu.",
        file_too_large:        "One of those photos is too large.",
        unreadable_photo:      "One of those photos could not be opened. Try a JPEG or PNG.",
        quota_exceeded:        "You have read as many photos as one account can in a day. Type the name instead, or try tomorrow.",
        cost_ceiling_reached:  "Photo reading is paused for today. Type the restaurant's name instead.",
        read_failed:           "The photos could not be read just now. Try once more, or type the name instead.",
        not_a_restaurant:      "Those photos do not look like a restaurant, its sign, its menu, or a receipt. " \
                               "Repeated photos of other things lock an account out of adding places.",
        flagged:               "Those photos could not be used.",
        contributions_locked:  User::CONTRIBUTIONS_LOCKED_MESSAGE
      }.freeze

      ERROR_STATUS = {
        contributions_locked: :forbidden,
        flagged:              :forbidden,
        quota_exceeded:       :too_many_requests,
        cost_ceiling_reached: :too_many_requests,
        read_failed:          :service_unavailable
      }.freeze

      def create
        ids, blobs = ::Restaurants::ReadPhotos.owned_blobs(params[:attachment_ids], current_user)
        return render_read_error(:no_photos) if blobs.nil?

        result = ::Restaurants::ReadPhotos.call(user: current_user, blobs: blobs, interactive: true)
        return render_read_error(result.error) unless result.ok?

        reading = result.reading
        render json: {
          restaurant: reading.slice(:name, :street, :postal_code, :phone, :website),
          city:       city_payload(reading),
          photos:     ids.zip(reading[:photo_kinds]).map { |id, kind| { attachment_id: id, kind: kind } }
        }, status: :created
      end

      private

      # `covered` is whether the printed city is one we already have; when
      # it is not, `printed` is what the form offers to add. `ambiguous`
      # means the printed name fits more than one city we cover, so the
      # person picks from the list rather than adding another.
      def city_payload(reading)
        return { covered: false, ambiguous: false, city: nil, printed: nil } if reading[:city].nil?

        place = { name: reading[:city], region: reading[:region], country: reading[:country] }
        city  = ::Cities::Create.find_existing(**place)
        { covered: city.present?, ambiguous: city.nil? && ::Cities::Create.ambiguous?(**place),
          city: city&.summary, printed: place }
      end

      def render_read_error(code)
        render json: { error: MESSAGES.fetch(code, "The photos could not be read."), code: code.to_s },
               status: ERROR_STATUS.fetch(code, :unprocessable_entity)
      end
    end
  end
end
