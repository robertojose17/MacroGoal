import {checkFoodExclusions,foodKeys,normalizedKey} from './food-exclusions.mjs';
const dietSet=new Set(['vegetarian','vegan','gluten-free','dairy-free','halal','nut-free']);
const exclusionFamilies=new Map([
 // Only canonical ingredient components whose identity establishes soy; not
 // keyword matching and not an allergen/cross-contact certification.
 ['soy',['soy','soybean','soybeans','edamame','edamame-bean-flour','edamame-pasta','edamame-spaghetti',
    'tofu','soy-tofu','tempeh','soy-milk','soy-flour','soy-protein','soy-sauce','shoyu']],
 // Legacy plain 'tofu' in reviewed rows denotes soybean tofu. An explicitly
 // reviewed fava tofu is separately typed, not a substring exception.
 ['tofu',['tofu','soy-tofu','fava-tofu']],
 ['fava-bean',['fava-bean','fava-tofu']],
 ['soy-tofu',['soy-tofu','tofu']],
 ['peanut',['peanut','peanut-butter','peanut-flour','peanut-oil']],
 ['onion',['onion','red-onion','white-onion','yellow-onion','onion-powder']],
 ['garlic',['garlic','garlic-powder','granulated-garlic']],
 ['tree-nut',['tree-nut','almond','almond-butter','walnut','cashew','pistachio','pecan','hazelnut','macadamia','brazil-nut']],
 ['berries',['blueberries','raspberry','raspberries','strawberry','strawberries','blackberry','blackberries','berries']],
 ['mushroom',['mushroom','button-mushroom','cremini','portobello','shiitake','oyster-mushroom','enoki','porcini','morel']],
 ['crustacean',['crustacean','shrimp','crab','lobster','crayfish','krill']],
 ['mollusk',['mollusk','clam','mussel','oyster','scallop','squid','octopus','abalone','snail','conch','cuttlefish','whelk']],
]);
exclusionFamilies.set('shellfish',['shellfish',...exclusionFamilies.get('crustacean'),...exclusionFamilies.get('mollusk')]);
export function matchesRecipeExclusions(componentKeys,excludedFoodKeys){
  const components=new Set(componentKeys.map(normalizedKey));
  return excludedFoodKeys.some(k=>(exclusionFamilies.get(k)??[k]).some(x=>components.has(x)));
}
function readArray(value,max) {
  if(value==null)return [];
  if(!Array.isArray(value)||value.length>max||value.some(v=>typeof v!=='string'||!v.trim()||v.length>60))
    throw Error('invalid_saved_food_preferences');
  return [...new Set(value.map(normalizedKey))].sort();
}
export function readDailyPolicy(row) {
  if(!row || typeof row!=='object')throw Error('invalid_saved_food_preferences');
  const requiredDietKeys=readArray(row.dietary_restrictions,12);
  if(requiredDietKeys.some(k=>!dietSet.has(k)))throw Error('unsupported_saved_restriction');
  const exclusions=checkFoodExclusions(row.disliked_foods??'');
  if(!exclusions.ok)throw Error(exclusions.reason==='unknown'?'unsupported_saved_restriction':'invalid_saved_food_preferences');
  const excludedFoodKeys=exclusions.keys;
  const preferredProteinKeys=readArray(row.protein_preferences,32).filter(k=>foodKeys.has(k));
  const preferredStyleKeys=readArray(row.recipe_styles,32).filter(k=>/^[a-z0-9][a-z0-9-]{0,59}$/.test(k));
  const policy={requiredDietKeys,excludedFoodKeys,preferredProteinKeys,preferredStyleKeys};
  return {policy,preferenceRevision:JSON.stringify([requiredDietKeys,excludedFoodKeys,preferredProteinKeys,preferredStyleKeys])};
}
