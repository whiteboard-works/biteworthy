/**
 * "What do you usually order?" — a short, fixed list of dishes most
 * people recognise, each standing for the tags and ingredients it says
 * about a person's taste. Tapping one adds those to the likes; nothing
 * about the dish itself is stored.
 *
 * `tags` are tag slugs, `ingredients` are ingredient names, both from the
 * API's taxonomy (apps/api/db/seeds). A name the taxonomy no longer has
 * is skipped, so a rename there costs one signal and breaks nothing.
 *
 * shortcut: a fixed list, not learned from what people order; replace it
 * with the most-rated dishes once there are enough ratings to rank.
 */
export interface UsualOrder {
  slug: string;
  label: string;
  tags: string[];
  ingredients: string[];
}

export const USUAL_ORDERS: UsualOrder[] = [
  {
    slug: 'burger',
    label: 'Cheeseburger',
    tags: ['american'],
    ingredients: ['Ground Beef', 'Cheddar'],
  },
  {
    slug: 'pizza',
    label: 'Pepperoni pizza',
    tags: ['italian'],
    ingredients: ['Mozzarella', 'Pepperoni'],
  },
  {
    slug: 'margherita',
    label: 'Margherita pizza',
    tags: ['italian'],
    ingredients: ['Mozzarella', 'Tomato', 'Basil'],
  },
  {
    slug: 'pasta',
    label: 'Pasta',
    tags: ['italian'],
    ingredients: ['Pasta', 'Parmesan', 'Garlic'],
  },
  {
    slug: 'tacos',
    label: 'Tacos',
    tags: ['mexican'],
    ingredients: ['Corn Tortilla', 'Cilantro', 'Lime'],
  },
  {
    slug: 'burrito',
    label: 'Burrito',
    tags: ['mexican'],
    ingredients: ['Flour Tortilla', 'Rice', 'Avocado'],
  },
  {
    slug: 'fried-chicken',
    label: 'Fried chicken',
    tags: ['southern', 'fried'],
    ingredients: ['Chicken'],
  },
  {
    slug: 'wings',
    label: 'Hot wings',
    tags: ['american', 'spicy', 'fried'],
    ingredients: ['Chicken'],
  },
  { slug: 'steak', label: 'Steak', tags: ['american', 'grilled'], ingredients: ['Beef'] },
  { slug: 'bbq', label: 'Barbecue', tags: ['bbq', 'smoked'], ingredients: ['Pork'] },
  { slug: 'blt', label: 'BLT', tags: ['american'], ingredients: ['Bacon', 'Lettuce', 'Tomato'] },
  {
    slug: 'sushi',
    label: 'Sushi',
    tags: ['japanese', 'raw'],
    ingredients: ['Salmon', 'Tuna', 'Rice'],
  },
  {
    slug: 'ramen',
    label: 'Ramen',
    tags: ['japanese'],
    ingredients: ['Ramen Noodle', 'Pork Belly', 'Egg'],
  },
  {
    slug: 'pad-thai',
    label: 'Pad thai',
    tags: ['thai'],
    ingredients: ['Rice Noodle', 'Peanuts', 'Shrimp'],
  },
  {
    slug: 'curry',
    label: 'Curry',
    tags: ['indian', 'spicy'],
    ingredients: ['Coconut Milk', 'Ginger', 'Rice'],
  },
  {
    slug: 'pho',
    label: 'Pho',
    tags: ['vietnamese'],
    ingredients: ['Rice Noodle', 'Beef', 'Cilantro'],
  },
  {
    slug: 'stir-fry',
    label: 'Stir-fry',
    tags: ['chinese'],
    ingredients: ['Soy Sauce', 'Ginger', 'Broccoli'],
  },
  {
    slug: 'korean-bbq',
    label: 'Korean barbecue',
    tags: ['korean', 'grilled'],
    ingredients: ['Beef', 'Cabbage'],
  },
  { slug: 'gyro', label: 'Gyro', tags: ['greek'], ingredients: ['Lamb', 'Feta'] },
  {
    slug: 'falafel',
    label: 'Falafel and hummus',
    tags: ['middle-eastern'],
    ingredients: ['Chickpeas'],
  },
  { slug: 'salmon', label: 'Grilled salmon', tags: ['grilled'], ingredients: ['Salmon'] },
  {
    slug: 'fish-and-chips',
    label: 'Fish and chips',
    tags: ['fried'],
    ingredients: ['Cod', 'Potato'],
  },
  { slug: 'shrimp', label: 'Shrimp', tags: [], ingredients: ['Shrimp', 'Garlic', 'Butter'] },
  {
    slug: 'salad',
    label: 'A big salad',
    tags: ['mediterranean'],
    ingredients: ['Lettuce', 'Tomato', 'Avocado'],
  },
  {
    slug: 'veggie-bowl',
    label: 'Veggie bowl',
    tags: [],
    ingredients: ['Tofu', 'Rice', 'Broccoli', 'Spinach'],
  },
  { slug: 'mushroom', label: 'Anything with mushrooms', tags: [], ingredients: ['Mushroom'] },
  {
    slug: 'breakfast',
    label: 'Eggs and bacon',
    tags: ['american'],
    ingredients: ['Egg', 'Bacon', 'Potato'],
  },
  { slug: 'pancakes', label: 'Pancakes', tags: ['sweet'], ingredients: ['Maple Syrup', 'Butter'] },
  { slug: 'dessert', label: 'Chocolate dessert', tags: ['sweet'], ingredients: ['Chocolate'] },
  { slug: 'spicy', label: 'Whatever is spiciest', tags: ['spicy'], ingredients: ['Jalapeño'] },
];
