# frozen_string_literal: true

module Ingestion
  # Creates an IngestionRun and kicks off extraction.
  #
  # This is where the community-scanning policy lives: who may scan what,
  # the per-user rolling-24h run quota, the global daily spend ceiling, and
  # the input size caps. It moved out of Api::V1::IngestionRunsController
  # when the chat replaced the upload form — the policy is the valuable
  # part and it must not evaporate with the controller.
  #
  # Returns a Result. Callers translate `error` into their own vocabulary
  # (an HTTP status, or an MCP tool error the model can act on).
  class StartRun
    Result = Struct.new(:run, :error, :detail, keyword_init: true) do
      def ok? = error.nil?
    end

    PER_USER_DAILY_RUNS_DEFAULT      = 5
    PER_GUEST_DAILY_RUNS_DEFAULT     = 3
    GUEST_DAILY_RUNS_TOTAL_DEFAULT   = 30
    DAILY_COST_CEILING_CENTS_DEFAULT = 2_000 # $20/day across all non-admin spend
    MAX_INPUT_FILES_DEFAULT          = 10
    MAX_INPUT_FILE_BYTES_DEFAULT     = 10 * 1024 * 1024 # match UrlFetcher's 10 MB cap
    MAX_SOURCE_TEXT_CHARS_DEFAULT    = 50_000           # a very long menu is well under this
    # Headroom for the super tier — see `validate_files` for why these are
    # multiplied rather than dropped. 5× is well past any real menu.
    #
    # Note the per-file 5× is clamped by the aggregate ceiling below: a
    # single file cannot exceed the whole batch's allowance, so the
    # nominal 50 MB is really 20 MB. It still buys the 10 → 20 MB of
    # per-file headroom that a high-resolution multi-page PDF needs; it
    # just does not buy 50.
    SUPER_ADMIN_INPUT_MULTIPLIER     = 5

    # The cap that actually bounds the extraction request, and the only
    # one that is **not multiplied per-user**. (It is still operator-
    # tunable through `INGESTION_MAX_TOTAL_INPUT_BYTES`, like every other
    # limit here — what it does not do is scale with who is asking.)
    #
    # Multiplying the file count and the per-file size independently
    # multiplies their product: 5× × 5× is 25× in aggregate, which turned
    # a 100 MB ceiling into 2.5 GB. `ExtractMenuPrompt.user_messages`
    # base64-encodes every blob into one in-memory request, so that is
    # gigabytes of string built in the worker before Anthropic rejects it
    # for being over the 32 MB request limit — the "fails after it has
    # been paid for" shape the content-type check exists to avoid.
    #
    # The ceiling here is not about who is paying, it is about what the
    # API will accept: base64 inflates by ~4/3, so 20 MB of input is
    # ~27 MB on the wire before the prompt. It applies to everyone for
    # the same reason the content-type check does. Chunking (which would
    # let this rise, because the aggregate would no longer be one
    # request) is a separate change.
    MAX_TOTAL_INPUT_BYTES_DEFAULT    = 20 * 1024 * 1024

    ALLOWED_INPUT_CONTENT_TYPES = %w[
      image/jpeg image/png image/heic image/heif image/webp application/pdf
    ].freeze

    def self.call(...) = new(...).call

    # The per-file ceiling for a given caller, shared with
    # `AttachmentsController` so the upload door and the scan door cannot
    # disagree. They did: the controller read the raw env value and knew
    # nothing about the super tier, so the 5× per-file headroom was
    # unreachable through the only door the chat actually uses.
    #
    # Clamped by the aggregate ceiling, because a single file cannot be
    # larger than the whole batch is allowed to be — without the clamp
    # the upload door would accept a 50 MB file that the scan door then
    # refuses, which is the discovered-after-the-upload failure this
    # whole area exists to avoid.
    # Public so the duplicate prompt on "add a restaurant" can say which
    # candidates the caller could actually scan, by the same rule.
    def self.can_target?(restaurant, user)
      return true if user&.is_admin?
      # A guest scans the place they added and nothing else: accepting a
      # scan of someone else's restaurant edits live dishes, and a guest
      # is nobody anyone can hold to that.
      return restaurant.created_by_user_id == user.id if user&.guest?
      return true if restaurant.status == "published"

      restaurant.draft_created_by?(user)
    end

    def self.per_file_byte_limit(user)
      base  = Integer(ENV.fetch("INGESTION_MAX_INPUT_FILE_BYTES", MAX_INPUT_FILE_BYTES_DEFAULT))
      total = Integer(ENV.fetch("INGESTION_MAX_TOTAL_INPUT_BYTES", MAX_TOTAL_INPUT_BYTES_DEFAULT))
      mult  = user&.is_super_admin? ? SUPER_ADMIN_INPUT_MULTIPLIER : 1

      [ base * mult, total ].min
    end

    # Exactly one input source is used, in this precedence: files, then
    # source_url, then source_text.
    def initialize(user:, restaurant:, files: [], source_url: nil, source_text: nil)
      @user        = user
      @restaurant  = restaurant
      @files       = Array(files).reject(&:blank?)
      @source_url  = source_url.to_s.presence
      @source_text = source_text.to_s.presence
    end

    def call
      guard = check_preconditions
      return guard if guard

      # The URL fetch happens BEFORE the per-user lock — an upstream
      # server's slowness must not extend how long we hold a DB
      # transaction and advisory lock.
      fetched = nil
      if @source_url
        begin
          fetched = UrlFetcher.fetch(@source_url)
        rescue UrlFetcher::FetchError => e
          # A redirect hop can land on a ToS-forbidden host after the
          # pre-check above passed. Same refusal as the direct case.
          if e.reason == "forbidden_host"
            return failure(:forbidden_host, message: HostPolicy::MESSAGE, next_step: HostPolicy::NEXT_STEP)
          end

          # Add helpful guidance for common fetch failures
          message = case e.status
                    when 403
                      "URL blocked (403 Forbidden). Upload the menu as a PDF or photos, or paste the menu text."
                    when 404
                      "URL not found (404)."
                    else
                      e.reason.to_s
                    end
          return failure(:url_fetch_failed, reason: e.reason, status: e.status, message: message)
        end
      end

      result = nil
      with_per_user_serialization do
        # Re-checked under the lock: the pre-check above is advisory, and
        # parallel requests just under the quota would otherwise all pass
        # the read and all insert.
        result = enforce_limits || create_run(fetched)
      end
      result
    end

    private

    def check_preconditions
      return failure(:forbidden_restaurant) unless can_target_restaurant?
      return failure(:no_inputs) if @files.empty? && @source_url.nil? && @source_text.nil?
      if @source_url && HostPolicy.forbidden?(@source_url)
        return failure(:forbidden_host, message: HostPolicy::MESSAGE, next_step: HostPolicy::NEXT_STEP)
      end

      validate_files || validate_source_text ||
        # Cheap unlocked pre-check so an over-quota caller can't make us do
        # an outbound URL fetch before being turned away.
        enforce_limits
    end

    # Non-admins may scan drafts they created (the new-restaurant flow) or
    # published restaurants (re-scans). Another user's draft is off limits —
    # drafts are invisible work-in-progress until their creator publishes.
    def can_target_restaurant?
      self.class.can_target?(@restaurant, @user)
    end

    # Applies to admins too — extraction base64-encodes every byte into the
    # prompt, so oversized inputs cost real money regardless of who sent them.
    # A super admin is the person whose money that is, so the tier above
    # admin gets `SUPER_ADMIN_INPUT_MULTIPLIER`× the headroom.
    #
    # **Raised, not removed**, and the reason is the same one the
    # content-type check gives below: these caps bound what
    # `ExtractMenuJob` base64-encodes into a single request, not just what
    # it costs. Dropping them entirely would let 40 × 30 MB of photos be
    # accepted, uploaded, and then die on an Anthropic request-size 400
    # (or take the box's memory with it) — a failure discovered after the
    # upload rather than at the door, which is exactly what the caps
    # exist to prevent.
    #
    # The content-type check is not a limit and is never skipped: a file
    # the extractor cannot read fails inside the vision call, after it has
    # been paid for, with an error about the model rather than the file.
    def validate_files
      return nil if @files.empty?

      return failure(:too_many_files, limit: file_count_limit) if @files.size > file_count_limit

      if @files.any? { |f| byte_size_of(f) > file_bytes_limit }
        return failure(:file_too_large, limit_bytes: file_bytes_limit)
      end

      # Checked after the per-file limits so the message names the
      # specific problem where there is one, and last among the size
      # checks because it is the one that binds for everybody.
      if @files.sum { |f| byte_size_of(f) } > max_total_input_bytes
        return failure(:payload_too_large, limit_bytes: max_total_input_bytes)
      end

      if @files.any? { |f| ALLOWED_INPUT_CONTENT_TYPES.exclude?(f.content_type.to_s) }
        return failure(:unsupported_file_type, allowed: ALLOWED_INPUT_CONTENT_TYPES)
      end

      nil
    end

    def file_count_limit = max_input_files * input_multiplier
    def file_bytes_limit = self.class.per_file_byte_limit(@user)
    def text_chars_limit = max_source_text_chars * input_multiplier

    def input_multiplier = super_admin? ? SUPER_ADMIN_INPUT_MULTIPLIER : 1

    # Two shapes arrive here: an uploaded file (`size`) from a multipart
    # request, and an ActiveStorage::Blob (`byte_size`) when the caller
    # uploaded first and referred to it by id, which is how the chat and
    # every MCP client do it.
    def byte_size_of(file)
      (file.respond_to?(:byte_size) ? file.byte_size : file.size).to_i
    end

    def validate_source_text
      return nil if @source_text.nil?
      return nil if @source_text.length <= text_chars_limit

      failure(:text_too_large, limit_chars: text_chars_limit)
    end

    def super_admin? = !!@user&.is_super_admin?

    def enforce_limits
      return nil if @user&.is_admin?

      return failure(:quota_exceeded, limit: per_user_daily_limit) if runs_in_last_24h >= per_user_daily_limit
      return failure(:guest_quota_exceeded) if @user.guest? && guest_runs_in_last_24h >= guest_daily_total
      return failure(:cost_ceiling_reached) if todays_spend_cents >= daily_cost_ceiling_cents

      nil
    end

    def with_per_user_serialization(&block)
      return yield if @user&.is_admin?

      ActiveRecord::Base.transaction do
        # Guests share one lock, because they share one daily total.
        ActiveRecord::Base.connection.execute(
          ActiveRecord::Base.sanitize_sql_array(
            ["SELECT pg_advisory_xact_lock(hashtext(?))", @user.guest? ? "guest-scans" : @user.id]
          )
        )
        block.call
      end
    end

    def create_run(fetched)
      run = if fetched
              build_from_fetched(fetched)
            elsif @source_text
              build_from_text
            else
              build_from_files
            end

      run.transition_to!(:extracting)
      ExtractMenuJob.perform_later(run.id)

      Result.new(run: run)
    end

    def build_from_files
      run = IngestionRun.create!(user: @user, restaurant: @restaurant,
                                 input_kind: detect_input_kind(@files.first))
      run.inputs.attach(@files)
      run
    end

    def build_from_fetched(fetched)
      run = IngestionRun.create!(
        user:       @user,
        restaurant: @restaurant,
        input_kind: fetched.content_type.include?("pdf") ? "pdf" : "url",
        source_url: @source_url
      )
      run.inputs.attach(io: fetched.io, filename: fetched.filename, content_type: fetched.content_type)
      run
    end

    # Pasted text is stored as a text/plain blob so it flows through the
    # same pipeline; ExtractMenuPrompt sends text blobs as a text content
    # block rather than an image.
    def build_from_text
      run = IngestionRun.create!(user: @user, restaurant: @restaurant, input_kind: "text")
      run.inputs.attach(io: StringIO.new(@source_text), filename: "pasted-menu.txt",
                        content_type: "text/plain")
      run
    end

    def detect_input_kind(file)
      ct = file.respond_to?(:content_type) ? file.content_type.to_s : ""
      ct.include?("pdf") ? "pdf" : "photo"
    end

    # Failed runs don't count against the per-user quota — a scan that
    # errored produced no value and the user must be able to retry. Spend is
    # still guarded separately by the ceiling, which sums EVERY run's billed
    # cost including failures, so a burst of failing calls can't leak past
    # the budget.
    def runs_in_last_24h
      IngestionRun.where(user_id: @user.id)
                  .where(created_at: 24.hours.ago..)
                  .where.not(status: "failed")
                  .count
    end

    def todays_spend_cents
      IngestionRun.where(created_at: Time.current.utc.beginning_of_day..).sum(:api_cost_cents)
    end

    def failure(error, **detail)
      Result.new(error: error, detail: detail)
    end

    def per_user_daily_limit
      return Integer(ENV.fetch("INGESTION_RUNS_PER_GUEST_PER_DAY", PER_GUEST_DAILY_RUNS_DEFAULT)) if @user.guest?

      Integer(ENV.fetch("INGESTION_RUNS_PER_USER_PER_DAY", PER_USER_DAILY_RUNS_DEFAULT))
    end

    # Every guest's scans together: the per-guest quota alone would let a
    # crowd of fresh guests spend up to the whole day's ceiling.
    def guest_daily_total
      Integer(ENV.fetch("INGESTION_GUEST_RUNS_PER_DAY", GUEST_DAILY_RUNS_TOTAL_DEFAULT))
    end

    def guest_runs_in_last_24h
      IngestionRun.joins(:user).where(users: { guest: true })
                  .where(created_at: 24.hours.ago..)
                  .where.not(status: "failed")
                  .count
    end

    def daily_cost_ceiling_cents
      Integer(ENV.fetch("INGESTION_DAILY_COST_CEILING_CENTS", DAILY_COST_CEILING_CENTS_DEFAULT))
    end

    def max_input_files
      Integer(ENV.fetch("INGESTION_MAX_INPUT_FILES", MAX_INPUT_FILES_DEFAULT))
    end

    def max_input_file_bytes
      Integer(ENV.fetch("INGESTION_MAX_INPUT_FILE_BYTES", MAX_INPUT_FILE_BYTES_DEFAULT))
    end

    def max_source_text_chars
      Integer(ENV.fetch("INGESTION_MAX_SOURCE_TEXT_CHARS", MAX_SOURCE_TEXT_CHARS_DEFAULT))
    end

    def max_total_input_bytes
      Integer(ENV.fetch("INGESTION_MAX_TOTAL_INPUT_BYTES", MAX_TOTAL_INPUT_BYTES_DEFAULT))
    end
  end
end
