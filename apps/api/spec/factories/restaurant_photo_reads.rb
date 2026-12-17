FactoryBot.define do
  factory :restaurant_photo_read do
    user
    outcome { "read" }
  end
end
