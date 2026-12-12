export const GROCERY_CATEGORIES = [
  { key: 'Proteins', emoji: '🥩', en: 'Proteins', es: 'Proteínas' },
  { key: 'Vegetables', emoji: '🥦', en: 'Vegetables', es: 'Vegetales' },
  { key: 'Fruits', emoji: '🍎', en: 'Fruits', es: 'Frutas' },
  { key: 'Dairy', emoji: '🥛', en: 'Dairy', es: 'Lácteos' },
  { key: 'Grains', emoji: '🌾', en: 'Grains', es: 'Granos' },
  { key: 'Other', emoji: '🛒', en: 'Other', es: 'Otros' },
] as const;
export type GroceryCategoryKey = typeof GROCERY_CATEGORIES[number]['key'];
type KnownCategory = Exclude<GroceryCategoryKey, 'Other'>;

const VOCABULARY: Record<KnownCategory, string> = {
  Proteins: 'chicken chickens beef pork fish salmon tuna turkey egg eggs shrimp shrimps prawn prawns tofu meat steak steaks lamb cod tilapia sardine sardines lentil lentils pollo pollos res bistec bistecs cerdo pescado pescados salmon atun pavo huevo huevos camaron camarones gamba gambas carne cordero bacalao sardina sardinas lenteja lentejas',
  Vegetables: 'broccoli spinach carrot carrots lettuce tomato tomatoes cucumber cucumbers pepper peppers onion onions garlic kale zucchini celery asparagus eggplant eggplants aubergine aubergines potato potatoes cabbage cauliflower mushroom mushrooms brocoli espinaca espinacas zanahoria zanahorias lechuga lechugas tomate tomates pepino pepinos pimiento pimientos cebolla cebollas ajo ajos calabacin calabacines apio esparrago esparragos berenjena berenjenas papa papas patata patatas repollo coliflor hongo hongos champinon champinones',
  Fruits: 'apple apples banana bananas orange oranges berry berries strawberry strawberries mango mangoes mangos grape grapes peach peaches pear pears melon melons blueberry blueberries raspberry raspberries pineapple pineapples lime limes lemon lemons avocado avocados manzana manzanas platano platanos guineo guineos naranja naranjas fresa fresas uva uvas melocoton melocotones durazno duraznos pera peras arandano arandanos frambuesa frambuesas pina pinas limon limones lima limas aguacate aguacates',
  Dairy: 'milk cheese cheeses yogurt yogurts yoghurt yoghurts butter cream whey leche queso quesos yogur yogures mantequilla nata',
  Grains: 'rice oat oats bread breads pasta quinoa wheat flour cereal cereals tortilla tortillas bagel bagels wrap wraps noodle noodles arroz avena pan panes quinua trigo harina cereales fideo fideos',
};

const WORDS = Object.entries(VOCABULARY).map(([category, terms]) => (
  [category as KnownCategory, new Set(terms.split(' '))] as const
));

// Explicit exceptions for compounds whose grocery aisle differs from their
// component words. Unknown brands or mixed dishes otherwise stay in Other.
const COMPOUNDS: readonly (readonly [GroceryCategoryKey, readonly string[]])[] = [
  ['Other', [
    'peanut butter', 'almond butter', 'cashew butter', 'sunflower butter', 'cocoa butter',
    'mantequilla de mani', 'mantequilla de cacahuate', 'mantequilla de cacahuete', 'mantequilla de almendra',
    'mantequilla de almendras', 'crema de cacahuate', 'crema de mani',
    'milk chocolate', 'chocolate con leche', 'cream of tartar', 'cremor tartaro',
    'almond milk', 'oat milk', 'soy milk', 'soya milk', 'coconut milk', 'rice milk',
    'leche de almendra', 'leche de almendras', 'leche de avena', 'leche de soya', 'leche de soja',
    'leche de coco', 'leche de arroz', 'black pepper', 'white pepper', 'pimienta negra', 'pimienta blanca',
  ]],
  ['Vegetables', ['orange bell pepper', 'orange bell peppers', 'orange pepper', 'orange peppers']],
  ['Dairy', ['cream cheese', 'cottage cheese', 'queso crema', 'crema de leche', 'crema agria']],
  ['Grains', ['egg noodle', 'egg noodles', 'fideos al huevo', 'fideos de huevo']],
];

export function classifyGroceryName(name: string): GroceryCategoryKey {
  const tokens = name.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '').match(/\p{L}+/gu) ?? [];
  const phrase = ' ' + tokens.join(' ') + ' ';
  for (const [category, compounds] of COMPOUNDS) {
    if (compounds.some(value => phrase.includes(' ' + value + ' '))) return category;
  }
  const found = WORDS.filter(([, words]) => tokens.some(token => words.has(token)));
  return found.length === 1 ? found[0][0] : 'Other';
}

export function formatGroceryCategory(category: GroceryCategoryKey, locale: string): string {
  const entry = GROCERY_CATEGORIES.find(item => item.key === category);
  return entry?.[locale.toLowerCase().startsWith('es') ? 'es' : 'en'] ?? category;
}
