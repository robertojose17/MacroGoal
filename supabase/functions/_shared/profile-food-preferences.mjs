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
const animalProteins=['chicken','turkey','beef','pork','salmon','tuna','shrimp','cod','tilapia'];
const dairyProteins=['greek-yogurt','cottage-cheese','whey-protein'];
const blockedByDiet={vegetarian:animalProteins,vegan:[...animalProteins,'eggs',...dairyProteins],
 'dairy-free':dairyProteins,halal:['pork']};
const avoidanceLabels={
 chicken:['pollo'],turkey:['pavo'],beef:['res','carne de res'],pork:['cerdo','puerco'],
 salmon:['salmón'],tuna:['atún'],shrimp:['camarón','camarones','gambas','prawns','prawn'],cod:['bacalao'],
 eggs:['egg','huevo','huevos'],'greek-yogurt':['yogur griego','yogurt griego','yogur','yogurt'],
 'cottage-cheese':['queso cottage','requesón'],'whey-protein':['whey','suero de leche','proteína de suero'],
 edamame:['edamames'],lentils:['lenteja','lentejas'],chickpeas:['garbanzo','garbanzos'],
 'black-beans':['frijoles negros','habichuelas negras'],
};
export function availableProteinOptions(dietary=[],disliked=''){
 const blocked=new Set(dietary.flatMap(d=>blockedByDiet[normalize(d)]??[]));
 // Treat explicit names/groups as exclusions, not substrings. "Fried chicken"
 // is not the same as excluding every dish containing chicken.
 const terms=new Set(disliked.split(/[,;\n]+/).map(s=>normalize(s.trim().replace(
   /^(?:no me gusta(?:n)?\s+(?:(?:el|la|los|las)\s+)?|no\s+|sin\s+|without\s+)/i,''))).filter(Boolean));
 const has=(values)=>values.some(v=>terms.has(normalize(v)));
 if(has(['fish','pescado','pescados','seafood','mariscos','seafood and fish'])){
   ['salmon','tuna','cod','tilapia'].forEach(x=>blocked.add(x));
 }
 if(has(['seafood','mariscos','shellfish','crustáceos']))blocked.add('shrimp');
 if(has(['meat','carne','carnes']))['chicken','turkey','beef','pork'].forEach(x=>blocked.add(x));
 if(has(['poultry','aves']))['chicken','turkey'].forEach(x=>blocked.add(x));
 if(has(['dairy','lácteos','leche','milk']))dairyProteins.forEach(x=>blocked.add(x));
 if(has(['soy','soya','soja']))['tofu','tempeh','edamame'].forEach(x=>blocked.add(x));
 return PROTEIN_OPTIONS.filter(({label,value})=>!blocked.has(value)&&!has([label,value,...(avoidanceLabels[value]??[])]));
}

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
 const allowed=new Set(availableProteinOptions(out.dietary_restrictions,out.disliked_foods).map(o=>o.value));
 const known=new Set(PROTEIN_OPTIONS.map(o=>o.value));
 out.protein_preferences=out.protein_preferences.filter(value=>!known.has(value)||allowed.has(value));
 return out;
}
export async function readOwnerFoodPreferences(client,owner) {
 const {data,error}=await client.from('users').select(FOOD_PREFERENCE_FIELDS).eq('id',owner).maybeSingle();
 if(error||!data)throw Error('food_preferences_unavailable');
 return normalizeFoodPreferences(data);
}
