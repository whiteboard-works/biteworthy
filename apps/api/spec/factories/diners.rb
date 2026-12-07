FactoryBot.define do
  factory :diner do
    user
    sequence(:name) { |n| "Diner #{n}" }
    strictness { "balanced" }
  end
end
