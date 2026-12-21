const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');
const source=fs.readFileSync('utils/mealPreferenceCompatibility.ts','utf8');
const x={};new Function('exports',ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText)(x);
const {dietaryOptions,recipeStyleOptions,selectableRecipeStyleOptions,eligibleRecipeStyle,isProteinCompatible,mealPreferenceMatches,toggleMealPreference}=x;
const proteins=['Chicken','Turkey','Beef','Pork','Salmon','Tuna','Shrimp','Cod','Tilapia','Eggs','Greek Yogurt','Cottage Cheese','Whey Protein','Tofu','Tempeh','Edamame','Lentils','Chickpeas','Black Beans'];
const flesh=proteins.slice(0,9), dairy=proteins.slice(10,13);
const block={Vegetarian:flesh,Vegan:[...flesh,'Eggs',...dairy],'Gluten-Free':[],'Dairy-Free':dairy,Halal:['Pork'],'Nut-Free':[]};
test('six diet filters, all 64 combinations and all 19 proteins agree in both directions',()=>{
 for(let mask=0;mask<64;mask++){
  const selected=dietaryOptions.filter((_,i)=>mask&(1<<i));
  const expected=proteins.filter(p=>!selected.some(d=>block[d].includes(p)));
  assert.deepEqual(proteins.filter(p=>isProteinCompatible(p,selected)),expected);
  for(const order of [selected,[...selected].reverse()]){
   let state={dietary_restrictions:[],protein_preferences:[...proteins]};
   for(const d of order)state=toggleMealPreference(state,'diet',d);
   assert.deepEqual(state.protein_preferences,expected);
   for(const protein of proteins.filter(p=>!expected.includes(p)))
    assert.deepEqual(toggleMealPreference(state,'protein',protein),state);
   for(const d of order)state=toggleMealPreference(state,'diet',d);
   assert.deepEqual(state.protein_preferences,expected,'cleared choices should not return automatically');
  }
 }
 assert.equal(isProteinCompatible('Tofu',[],['soy']),false);
 assert.equal(isProteinCompatible('Eggs',[],['egg']),false);
 assert.equal(isProteinCompatible('Shrimp',[],['shellfish']),false);
 assert.equal(isProteinCompatible('Chickpeas',[],['soy']),true);
 assert.equal(mealPreferenceMatches(['whey-protein'],'Whey Protein'),true);
});
test('only three vetted style IDs are selectable while all eight old IDs remain readable',()=>{
 assert.deepEqual(recipeStyleOptions.map(x=>x[0]),['air-fryer','meal-prep','under-30-minutes','one-pan-meals','slow-cooker','instant-pot','easy-recipes','freezer-friendly']);
 assert.deepEqual(selectableRecipeStyleOptions.map(x=>x[0]),['easy-recipes','meal-prep','under-30-minutes']);
 assert.deepEqual(eligibleRecipeStyle(['easy-recipes'],['easy-recipes']),['easy-recipes']);
 assert.deepEqual(eligibleRecipeStyle(['easy-recipes'],[]),[]);
 assert.deepEqual(eligibleRecipeStyle(['meal-prep','easy-recipes'],['easy-recipes','meal-prep']),[]);
 assert.deepEqual(eligibleRecipeStyle(['air-fryer'],['air-fryer']),[]);
 for(const path of ['app/onboarding/complete.tsx','app/settings.tsx','app/settings.ios.tsx','app/settings.android.tsx']){
  const code=fs.readFileSync(path,'utf8');
  assert.match(code,/selectableRecipeStyleOptions\.filter/);
  assert.match(code,/\.filter\([^\n]*isProteinCompatible/);
  assert.match(code,/toggleMealPreference\(prev,'diet',item\)/);
  assert.match(code,/toggleMealPreference\(prev,'protein',item\)/);
 }
});
test('style match is considered only after applying dietary and ingredient exclusions',()=>{
 const src=fs.readFileSync('supabase/functions/generate-meal-plan/onboarding-preview/daily-reviewed-selector.mjs','utf8');
 assert.match(src,/const eligible = catalog\.filter[\s\S]+?requiredDietKeys\.every[\s\S]+?matchesRecipeExclusions[\s\S]+?styleScore/);
});