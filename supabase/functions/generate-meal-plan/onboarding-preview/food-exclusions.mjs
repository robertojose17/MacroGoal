const key=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase().replace(/[\s_]+/g,'-');
const aliases=new Map(Object.entries({
  vegetariano:'vegetarian', vegetariana:'vegetarian', vegano:'vegan', vegana:'vegan',
  'sin-gluten':'gluten-free', 'sin-lacteos':'dairy-free',
  cebolla:'onion', cebollas:'onion', onions:'onion', ajo:'garlic', ajos:'garlic',
  peanut:'peanut', peanuts:'peanut', cacahuate:'peanut', cacahuates:'peanut',
  cacahuete:'peanut', cacahuetes:'peanut', mani:'peanut', manies:'peanut',
  bananas:'banana', banano:'banana', bananos:'banana',
  pollo:'chicken', pavo:'turkey', huevo:'egg', huevos:'egg', eggs:'egg', leche:'milk',
  salmon:'salmon', atun:'tuna', camaron:'shrimp', camarones:'shrimp',
  soya:'soy', soja:'soy', sesamo:'sesame', trigo:'wheat',
  fava:'fava-bean', 'fava-beans':'fava-bean', 'broad-bean':'fava-bean', 'broad-beans':'fava-bean', haba:'fava-bean', habas:'fava-bean',
  'fava-bean-tofu':'fava-tofu', 'tofu-de-habas':'fava-tofu', 'tofu-de-haba':'fava-tofu',
  'soybean-tofu':'soy-tofu', 'tofu-de-soya':'soy-tofu', 'tofu-de-soja':'soy-tofu',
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
export const foodKeys=new Set(['chicken','turkey','beef','pork','salmon','tuna','shrimp','cod','tilapia','egg','greek-yogurt',
 'cottage-cheese','whey-protein','tofu','fava-tofu','fava-bean','soy-tofu','tempeh','edamame','lentils','chickpeas','black-beans',
 'soy','wheat','sesame','pinto-bean','milk','yogurt','cheddar','berries','blueberries',
 'broccoli','peanut','banana','onion','tomato','garlic','apple','almond','tree-nut','quinoa','spinach','scallions','mushroom','cilantro','shellfish','crustacean','mollusk',
 'crab','lobster','crayfish','krill','clam','mussel','oyster','scallop','squid','octopus',
 'abalone','snail','conch','cuttlefish','whelk']);
export const normalizedKey=s=>{const k=key(s);return aliases.get(k)??k;};

/** Same hard-exclusion vocabulary and limits on the client and on the server.
 * Keep the user's original terms in storage; never silently omit an unknown food.
 * @param {unknown} value
 * @returns {{ok:true,keys:string[],text:string}|{ok:false,reason:'length'|'count'|'term-length'}|{ok:false,reason:'unknown',unknown:string[]}}
 */
export function checkFoodExclusions(value) {
 if(typeof value!=='string'||value.length>600)return {ok:false,reason:'length'};
 const terms=value.split(/[,;\n]/).map(s=>s.trim()).filter(Boolean);
 if(terms.length>12)return {ok:false,reason:'count'};
 const long=terms.find(s=>s.length>60);
 if(long)return {ok:false,reason:'term-length'};
 const pairs=terms.map(term=>[term,normalizedKey(term)]);
 const unknown=pairs.filter(([,k])=>!foodKeys.has(k)).map(([term])=>term);
 if(unknown.length)return {ok:false,reason:'unknown',unknown};
 return {ok:true,keys:[...new Set(pairs.map(([,k])=>k))].sort(),text:value.trim()};
}
