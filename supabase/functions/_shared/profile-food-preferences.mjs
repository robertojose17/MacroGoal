export const DIETARY_OPTIONS = [
  { label: 'Vegetarian', value: 'vegetarian' },
  { label: 'Vegan', value: 'vegan' },
  { label: 'Gluten-Free', value: 'gluten-free' },
  { label: 'Dairy-Free', value: 'dairy-free' },
  { label: 'Halal', value: 'halal' },
  { label: 'Nut-Free', value: 'nut-free' },
];

export const PROTEIN_OPTIONS = [
  { label: 'Chicken', value: 'chicken' },
  { label: 'Turkey', value: 'turkey' },
  { label: 'Beef', value: 'beef' },
  { label: 'Pork', value: 'pork' },
  { label: 'Salmon', value: 'salmon' },
  { label: 'Tuna', value: 'tuna' },
  { label: 'Shrimp', value: 'shrimp' },
  { label: 'Cod', value: 'cod' },
  { label: 'Tilapia', value: 'tilapia' },
  { label: 'Eggs', value: 'eggs' },
  { label: 'Greek Yogurt', value: 'greek-yogurt' },
  { label: 'Cottage Cheese', value: 'cottage-cheese' },
  { label: 'Whey Protein', value: 'whey-protein' },
  { label: 'Tofu', value: 'tofu' },
  { label: 'Tempeh', value: 'tempeh' },
  { label: 'Edamame', value: 'edamame' },
  { label: 'Lentils', value: 'lentils' },
  { label: 'Chickpeas', value: 'chickpeas' },
  { label: 'Black Beans', value: 'black-beans' },
];

export const RECIPE_STYLE_OPTIONS = [
  { label: 'Air Fryer', value: 'air-fryer' },
  { label: 'Meal Prep', value: 'meal-prep' },
  { label: 'Under 30 Minutes', value: 'under-30-minutes' },
  { label: 'One Pan Meals', value: 'one-pan-meals' },
  { label: 'Slow Cooker', value: 'slow-cooker' },
  { label: 'Instant Pot', value: 'instant-pot' },
  { label: 'Easy Recipes', value: 'easy-recipes' },
  { label: 'Freezer Friendly', value: 'freezer-friendly' },
];

export const FOOD_PREFERENCE_FIELDS='dietary_restrictions,protein_preferences,recipe_styles,disliked_foods';
const normalize=s=>s.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const keysByField={
 dietary_restrictions:DIETARY_OPTIONS,
 protein_preferences:PROTEIN_OPTIONS,
 recipe_styles:RECIPE_STYLE_OPTIONS,
};
export function normalizeFoodPreferences(row) {
 const out={dietary_restrictions:[],protein_preferences:[],recipe_styles:[],disliked_foods:''};
 for(const [key,options] of Object.entries(keysByField)){
  const byKey=new Map(options.flatMap(({label,value})=>[[normalize(label),value],[value,value]]));
  out[key]=[...new Set((row[key]??[]).map(value=>{
   const trimmed=value.trim();
   return byKey.get(normalize(trimmed))??trimmed; // Do not erase a legacy restriction.
  }))];
 }
 out.disliked_foods=(row.disliked_foods??'').trim();
 return out;
}
export async function readOwnerFoodPreferences(client,owner) {
 const {data,error}=await client.from('users').select(FOOD_PREFERENCE_FIELDS).eq('id',owner).maybeSingle();
 if(error||!data)throw Error('food_preferences_unavailable');
 return normalizeFoodPreferences(data);
}
