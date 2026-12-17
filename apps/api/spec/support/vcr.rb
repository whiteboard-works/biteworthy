require "vcr"
require "webmock/rspec"

VCR.configure do |c|
  c.cassette_library_dir       = Rails.root.join("spec/cassettes").to_s
  c.hook_into                  :webmock
  c.configure_rspec_metadata!
  c.allow_http_connections_when_no_cassette = false

  # Anthropic creds get scrubbed before cassettes are written.
  c.filter_sensitive_data("<ANTHROPIC_API_KEY>") { ENV["ANTHROPIC_API_KEY"] }
  c.filter_sensitive_data("<X_API_KEY_HEADER>") do |interaction|
    interaction.request.headers["X-Api-Key"]&.first
  end
  c.filter_sensitive_data("<ANTHROPIC_ORGANIZATION_ID>") do |interaction|
    interaction.response.headers["Anthropic-Organization-Id"]&.first
  end
  c.filter_sensitive_data("<ANTHROPIC_WORKSPACE_ID>") do |interaction|
    interaction.response.headers["Anthropic-Workspace-Id"]&.first
  end

  # Photos sent to a vision call are not stored in a cassette tagged
  # :drop_photo_bytes; its spec must match requests without them (see
  # spec/services/restaurants/read_photos_spec.rb). Keeps the cassette a
  # few KB instead of the base64 of every photo.
  c.before_record(:drop_photo_bytes) do |interaction|
    body = JSON.parse(interaction.request.body)
    Array(body["messages"]).each do |message|
      Array(message["content"]).each do |block|
        block["source"]["data"] = "<photo bytes not stored>" if block.is_a?(Hash) && block.dig("source", "data")
      end
    end
    interaction.request.body = JSON.generate(body)
  end

  # CI runs replay-only — no live calls allowed even by accident.
  c.default_cassette_options = {
    record: ENV["CI"] ? :none : :once,
    match_requests_on: [:method, :uri, :body]
  }
end
