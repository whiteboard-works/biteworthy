# frozen_string_literal: true

module Tools
  module Users
    # The way back for an account `Restaurants::ReadPhotos` locked, and a
    # way to lock one by hand. Without it a false flag could only be
    # cleared from a console.
    class SetContributionLock < Tools::AdminBase
      tool_name "set_contribution_lock"
      title "Lock or unlock an account's contributions"
      description <<~TEXT
        Stop an account from uploading, scanning menus, reading photos, and
        adding restaurants or cities, or let it again. A locked account
        still signs in and reads its filtered menus.

        Accounts are locked automatically when the photos they send for
        reading are flagged (see `contributions_locked_reason` in
        list_users). Unlock one only after the person operating you has
        looked at why it was locked. A reason is required when locking.
      TEXT

      input_schema(
        properties: {
          user_id: { type: "string", description: "The account's UUID, from list_users." },
          locked:  { type: "boolean", description: "true to lock, false to unlock." },
          reason:  { type: "string", description: "Why, when locking. Shown to admins, not to the account." }
        },
        required: %w[user_id locked],
        additionalProperties: false
      )

      annotations(read_only_hint: false, destructive_hint: true, idempotent_hint: true)
      unrecoverable_when { false }

      running_description { |args| args[:locked] ? "Locking the account’s contributions" : "Unlocking the account’s contributions" }

      def self.perform(context:, user_id:, locked:, reason: nil)
        context.admin!
        target = User.find(user_id)

        if locked
          raise Errors::InvalidArgument, "Give a reason when locking." if reason.to_s.strip.blank?
          raise Errors::InvalidArgument, "An admin's contributions cannot be locked." if target.is_admin?

          target.lock_contributions!(reason.to_s.strip)
        else
          target.unlock_contributions!
        end

        ok(user_id: target.id, email: target.email, handle: target.handle,
           contributions_locked: target.contributions_locked?,
           contributions_locked_reason: target.contributions_locked_reason)
      end
    end
  end
end
