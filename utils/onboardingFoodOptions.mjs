import {checkFoodExclusions,foodKeys} from '../supabase/functions/generate-meal-plan/onboarding-preview/food-exclusions.mjs';

export const maxOnboardingExclusions=12;
// Each row names one exact canonical backend exclusion; a family is used only
// where the backend provides that family. This is not an allergy certification.
/** @type {Array<[[string,string], Array<[string,string,string]>]>} */
const groups=[
 [['Meat, fish and eggs','Carnes, pescado y huevos'],[
  ['chicken','Chicken','Pollo'],['turkey','Turkey','Pavo'],['beef','Beef','Res'],['pork','Pork','Cerdo'],['egg','Eggs','Huevos'],
  ['salmon','Salmon','Salmón'],['tuna','Tuna','Atún'],['cod','Cod','Bacalao'],['tilapia','Tilapia','Tilapia']]],
 [['Shellfish','Mariscos'],[
  ['shellfish','All shellfish','Todos los mariscos'],['crustacean','Crustaceans','Crustáceos'],['mollusk','Mollusks','Moluscos'],
  ['shrimp','Shrimp','Camarones'],['crab','Crab','Cangrejo'],['lobster','Lobster','Langosta'],['crayfish','Crayfish','Cangrejo de río'],
  ['krill','Krill','Krill'],['clam','Clams','Almejas'],['mussel','Mussels','Mejillones'],['oyster','Oysters','Ostras'],
  ['scallop','Scallops','Vieiras'],['squid','Squid','Calamar'],['octopus','Octopus','Pulpo'],['abalone','Abalone','Abulón'],
  ['snail','Snails','Caracoles'],['conch','Conch','Caracol marino'],['cuttlefish','Cuttlefish','Sepia'],['whelk','Whelk','Buccino']]],
 [['Dairy ingredients','Ingredientes lácteos'],[
  ['milk','Milk','Leche'],['yogurt','Yogurt','Yogur'],['greek-yogurt','Greek yogurt','Yogur griego'],
  ['cottage-cheese','Cottage cheese','Queso cottage'],['cheddar','Cheddar','Queso cheddar'],['whey-protein','Whey protein','Proteína de suero']]],
 [['Beans, grains, nuts and seeds','Legumbres, granos, frutos secos y semillas'],[
  ['soy','Soy','Soya'],['tofu','Tofu','Tofu'],['soy-tofu','Soy tofu','Tofu de soya'],['fava-tofu','Fava bean tofu','Tofu de habas'],
  ['tempeh','Tempeh','Tempeh'],['edamame','Edamame','Edamame'],['fava-bean','Fava beans','Habas'],['lentils','Lentils','Lentejas'],
  ['chickpeas','Chickpeas','Garbanzos'],['black-beans','Black beans','Frijoles negros'],['pinto-bean','Pinto beans','Frijoles pintos'],
  ['wheat','Wheat','Trigo'],['quinoa','Quinoa','Quinua'],['sesame','Sesame','Sésamo'],['peanut','Peanuts','Maní'],
  ['tree-nut','Tree nuts','Frutos secos de árbol'],['almond','Almonds','Almendras']]],
 [['Fruit and vegetables','Frutas y verduras'],[
  ['onion','Onion','Cebolla'],['garlic','Garlic','Ajo'],['tomato','Tomato','Tomate'],['broccoli','Broccoli','Brócoli'],
  ['spinach','Spinach','Espinaca'],['scallions','Scallions','Cebollín'],['mushroom','Mushrooms','Champiñones'],['cilantro','Cilantro','Cilantro'],
  ['berries','Berries','Frutos rojos'],['blueberries','Blueberries','Arándanos'],['banana','Banana','Banana'],['apple','Apple','Manzana']]],
];
export const onboardingFoodGroups=groups.map(([label,options])=>({label,options:options.filter(([key])=>foodKeys.has(key))}));

const installedKeys=new Set(onboardingFoodGroups.flatMap(group=>group.options.map(([key])=>key)));

export function readOnboardingFoodSelection(stored) {
 const parsed=checkFoodExclusions(stored);
 return {valid:parsed.ok,keys:parsed.ok?parsed.keys:[]};
}

export function toggleOnboardingFoodSelection(stored,key) {
 if(!installedKeys.has(key))return stored;
 const {valid,keys}=readOnboardingFoodSelection(stored);
 if(!valid||(!keys.includes(key)&&keys.length>=maxOnboardingExclusions))return stored;
 return (keys.includes(key)?keys.filter(item=>item!==key):[...keys,key].sort()).join(', ');
}
