# frozen_string_literal: true

module Tools
  # The catalog. `for(context)` is the only supported way to get a tool
  # list — it filters by audience, so an anonymous caller never sees a
  # tool that would just 401, and a non-admin never learns that the admin
  # tools exist.
  module Registry
    # Grouped by domain. The order within each is roughly the order a
    # conversation uses them, which is also the order they read best in a
    # `tools/list` dump.
    DOMAINS = {
      meta: [
        "Meta::DescribeCapabilities",
        "Meta::AskQuestions"
      ],
      discovery: [
        "Discovery::SearchRestaurants",
        "Discovery::ListCities",
        "Discovery::GetRestaurant",
        "Discovery::GetMenu",
        "Discovery::ExplainItem",
        "Discovery::SearchTaxonomy"
      ],
      profile: [
        "Profile::GetProfile",
        "Profile::UpdateAvoidLists",
        "Profile::SetStrictness",
        "Profile::SetHomeCity",
        "Profile::SaveRestaurant",
        "Profile::SaveItem"
      ],
      ingestion: [
        "Ingestion::DiscoverRestaurantSite",
        "Ingestion::StartMenuScan",
        "Ingestion::GetScanStatus",
        "Ingestion::ListStagedItems",
        "Ingestion::EditStagedItem",
        "Ingestion::AcceptStagedItems",
        "Ingestion::RejectStagedItems",
        "Ingestion::UndoStagedItem"
      ],
      reviews: [
        "Reviews::ListReviews",
        "Reviews::WriteReview",
        "Reviews::EditReview",
        "Reviews::DeleteReview",
        "Reviews::ReportReview"
      ],
      suggestions: [
        "Suggestions::SuggestCorrection",
        "Suggestions::ListSuggestions",
        "Suggestions::ResolveSuggestion"
      ],
      claims: [
        "Claims::ClaimRestaurant",
        "Claims::VerifyClaim"
      ],
      history: [
        "History::ListVisits",
        "History::ListSaved"
      ],
      restaurants: [
        "Restaurants::ReadRestaurantPhotos",
        "Restaurants::CreateCity",
        "Restaurants::CreateRestaurant",
        "Restaurants::CloneMenu",
        "Restaurants::EditRestaurant",
        "Restaurants::ConfirmRestaurantData",
        "Restaurants::SetRestaurantBranding",
        "Restaurants::InspectImage"
      ],
      structure: [
        "Structure::GetMenuStructure",
        "Structure::EditMenuStructure",
        "Structure::EditPlace"
      ],
      items: [
        "Items::EditItem",
        "Items::VerifyItemByHuman",
        "Items::VerifyItemByRestaurant"
      ],
      photos: [
        "Photos::SubmitDishPhoto",
        "Photos::SetItemPhoto"
      ],
      taxonomy: [
        "Taxonomy::CreateTaxonomyNode",
        "Taxonomy::EditTaxonomyNode",
        "Taxonomy::DeleteTaxonomyNode"
      ],
      moderation: [
        "Moderation::ListModerationQueue",
        "Moderation::ModerateReview",
        "Moderation::ListPhotoSubmissions",
        "Moderation::ModeratePhotoSubmission"
      ],
      users: [
        "Users::ListUsers",
        "Users::SetUserRole",
        "Users::SetContributionLock"
      ],
      admin: [
        "Admin::FindRestaurants",
        "Admin::UpdateRestaurant",
        "Admin::SetRestaurantHours",
        "Admin::StartScan",
        "Admin::GetScan",
        "Admin::AcceptItems",
        "Admin::RejectItems",
        "Admin::ListRestaurantItems",
        "Admin::UpdatePublishedItem",
        "Admin::RetagCuisine",
        "Admin::NormalizeItemNames",
        "Admin::SetRestaurantStatus"
      ]
    }.freeze

    class << self
      def all
        @all ||= DOMAINS.values.flatten.map { |name| Tools.const_get(name) }.freeze
      end

      # Memoized, because scope filtering made this hot: `Registry.for`
      # asks it once per tool, `McpController` calls `for` twice on every
      # POST (tools, then workflow prompts), and the map adds more. The
      # linear scan it replaces was 44 tools × 14 domains per call.
      def domain_of(tool)
        domain_index[tool.name.delete_prefix("Tools::")]
      end

      # Both filters, not just audience. A read-only credential that is
      # *shown* the write tools will have a model pick one, fail, and
      # spend a turn learning what the list could have told it — and with
      # deferred loading it pays for the schemas too. `enforce_scope!` in
      # `Tools::Base` is still the boundary; this keeps the catalogue
      # honest about what the caller can actually do.
      #
      # Memoized on the context rather than here, because the context is
      # what the answer depends on and what has the right lifetime: `user`
      # is already memoized on it and `scopes` arrive at construction, so
      # a second walk over 44 tools can only reproduce the first. That
      # matters because callers ask repeatedly — the chat loop wanted this
      # list three times per model round, `McpController` twice per POST.
      def for(context)
        context.cached_tools ||=
          all.select { |tool| visible_to?(tool, context) && permitted_by_scope?(tool, context) }
      end

      def find(name)
        all.find { |tool| tool.name_value == name }
      end

      private

      def domain_index
        @domain_index ||= DOMAINS.each_with_object({}) do |(domain, tools), index|
          tools.each { |name| index[name] = domain }
        end.freeze
      end

      # `Scopes.for_tool` answers nil for an ungated domain and
      # `Scopes.satisfied?` reads nil as "nothing gates this", so the
      # exemption arrives here for free — and, crucially, arrives at
      # `Tools::Base#enforce_scope!` by the same route. Restating it here
      # would let the catalogue and the boundary drift apart.
      def permitted_by_scope?(tool, context)
        Scopes.satisfied?(context.scopes, Scopes.for_tool(tool))
      end

      def visible_to?(tool, context)
        case tool.audience
        when :public then true
        when :user   then context.signed_in?
        when :admin  then context.admin?
        else false
        end
      end
    end
  end
end
