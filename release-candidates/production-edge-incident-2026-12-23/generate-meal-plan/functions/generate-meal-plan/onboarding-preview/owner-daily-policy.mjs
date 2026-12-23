const key=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase().replace(/[\s_]+/g,'-');
const aliases=new Map(Object.entries({
  vegetariano:'vegetarian', vegetariana:'vegetarian', vegano:'vegan', vegana:'vegan',
  'sin-gluten':'gluten-free', 'sin-lacteos':'dairy-free',
  pollo:'chicken', pavo:'turkey', huevo:'egg', huevos:'egg', eggs:'egg', leche:'milk',
  salmon:'salmon', atun:'tuna', camaron:'shrimp', camarones:'shrimp',
  soya:'soy', soja:'soy', sesamo:'sesame', trigo:'wheat',
  'frijol-pinto':'pinto-bean', 'frijoles-pintos':'pinto-bean',
  quinua:'quinoa', espinaca:'spinach', espinacas:'spinach', cebollin:'scallions', cebollines:'scallions',
  almendra:'almond', almendras:'almond', almonds:'almond', manzana:'apple', manzanas:'apple', apples:'apple',
  'frutos-secos':'tree-nut', 'tree-nuts':'tree-nut',
  mushrooms:'mushroom', champinon:'mushroom', champinones:'mushroom', setas:'mushroom',
  'fresh-coriander-leaf':'cilantro', 'coriander-leaves':'cilantro',
  blueberry:'blueberries', arandano:'blueberries', arandanos:'blueberries',
  tomate:'tomato', tomates:'tomato', tomatoes:'tomato',
  mariscos:'shellfish', crustaceos:'crustacean', crustaceans:'crustacean',
  moluscos:'mollusk', mollusks:'mollusk', prawns:'shrimp', prawn:'shrimp',
  cangrejo:'crab', langosta:'lobster', langostino:'shrimp', langostinos:'shrimp',
  almeja:'clam', mejillon:'mussel', ostra:'oyster', vieira:'scallop',
  calamar:'squid', pulpo:'octopus', 'langosta-de-rio':'crayfish',

}));
const dietSet=new Set(['vegetarian','vegan','gluten-free','dairy-free','halal','nut-free']);
const foodKeys=new Set(['chicken','turkey','beef','pork','salmon','tuna','shrimp','cod','tilapia','egg','greek-yogurt',
 'cottage-cheese','whey-protein','tofu','tempeh','edamame','lentils','chickpeas','black-beans',
 'soy','wheat','sesame','pinto-bean','milk','yogurt','cheddar','berries','blueberries',
 'broccoli','onion','tomato','garlic','apple','almond','tree-nut','quinoa','spinach','scallions','mushroom','cilantro','shellfish','crustacean','mollusk',
 'crab','lobster','crayfish','krill','clam','mussel','oyster','scallop','squid','octopus',
 'abalone','snail','conch','cuttlefish','whelk']);
const exclusionFamilies=new Map([
 ['tree-nut',['tree-nut','almond','almond-butter','walnut','cashew','pistachio','pecan','hazelnut','macadamia','brazil-nut']],
 ['berries',['blueberries','raspberry','raspberries','strawberry','strawberries','blackberry','blackberries','berries']],
 ['mushroom',['mushroom','button-mushroom','cremini','portobello','shiitake','oyster-mushroom','enoki','porcini','morel']],
 ['crustacean',['crustacean','shrimp','crab','lobster','crayfish','krill']],
 ['mollusk',['mollusk','clam','mussel','oyster','scallop','squid','octopus','abalone','snail','conch','cuttlefish','whelk']],
]);
exclusionFamilies.set('shellfish',['shellfish',...exclusionFamilies.get('crustacean'),...exclusionFamilies.get('mollusk')]);
const normalizedKey=s=>{const k=key(s);return aliases.get(k)??k;};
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
  const dislikes=row.disliked_foods??'';
  if(typeof dislikes!=='string'||dislikes.length>600)throw Error('invalid_saved_food_preferences');
  const excludedFoodKeys=readArray(dislikes.split(/[,;\n]/).filter(v=>v.trim()),12);
  if(excludedFoodKeys.some(k=>!foodKeys.has(k)))throw Error('unsupported_saved_restriction');
  const preferredProteinKeys=readArray(row.protein_preferences,32).filter(k=>foodKeys.has(k));
  const preferredStyleKeys=readArray(row.recipe_styles,32).filter(k=>/^[a-z0-9][a-z0-9-]{0,59}$/.test(k));
  const policy={requiredDietKeys,excludedFoodKeys,preferredProteinKeys,preferredStyleKeys};
  return {policy,preferenceRevision:JSON.stringify([requiredDietKeys,excludedFoodKeys,preferredProteinKeys,preferredStyleKeys])};
}
