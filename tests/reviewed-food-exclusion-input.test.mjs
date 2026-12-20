import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {checkFoodExclusions} from '../supabase/functions/generate-meal-plan/onboarding-preview/food-exclusions.mjs';
import {matchesRecipeExclusions,readDailyPolicy} from '../supabase/functions/generate-meal-plan/onboarding-preview/owner-daily-policy.mjs';
import {reviewedDailyRoute} from '../supabase/functions/generate-meal-plan/onboarding-preview/reviewed-daily-route.mjs';

test('Spanish variants normalize without merging peanuts and tree nuts',()=>{
 const es=readDailyPolicy({disliked_foods:'Cebollas; ajo, maní'});
 const en=readDailyPolicy({disliked_foods:'peanuts, onions, garlic'});
 assert.deepEqual(es,en);
 assert.deepEqual(es.policy.excludedFoodKeys,['garlic','onion','peanut']);
 assert.equal(matchesRecipeExclusions(['almond'],['peanut']),false);
 assert.equal(matchesRecipeExclusions(['peanut-butter'],['tree-nut']),false);
 assert.equal(matchesRecipeExclusions(['peanut-butter','apple'],['peanut']),true);
 assert.equal(matchesRecipeExclusions(['garlic-powder'],['garlic']),true);
 assert.equal(matchesRecipeExclusions(['red-onion'],['onion']),true);
});
test('mixed unknown input is never partly accepted, and limits agree including 12 vs 13',()=>{
 const list='pollo,pavo,huevo,leche,pinto-bean,cebolla,ajo,tomate,banana,maní,salmón,trigo';
 assert.equal(checkFoodExclusions(list).ok,true);
 assert.deepEqual(checkFoodExclusions(list+',espinaca'),{ok:false,reason:'count'});
 assert.deepEqual(checkFoodExclusions('cebolla, comida inventada; ajo'),{ok:false,reason:'unknown',unknown:['comida inventada']});
 assert.deepEqual(checkFoodExclusions('x'.repeat(61)),{ok:false,reason:'term-length'});
 assert.deepEqual(checkFoodExclusions('x'.repeat(601)),{ok:false,reason:'length'});
 assert.deepEqual(checkFoodExclusions(';,\n'),{ok:true,text:';,',keys:[]});
 assert.throws(()=>readDailyPolicy({disliked_foods:list+',espinaca'}),/invalid_saved_food_preferences/);
});
const id=n=>'12345678-1234-4234-8234-'+String(n).padStart(12,'0');
const owner=id(90);
const rev='fixture-v1';
const ingredient={kind:'usda',ref:'1234',revision:rev,panelGrams:100,grams:100};
const recipe=(slot,i,components)=>({recipeId:id(i),recipeRevision:rev,reviewState:'verified',imageUrl:'https://example.test/meal',
 slots:[slot],styleKeys:[],ingredients:[ingredient],dietKeys:['vegetarian'],componentKeys:components,
 proteinKeys:[],componentCoverageVerified:true,publishedServingReferenceG:100,allowedMultipliers:[1],
 saveEvidence:{displayName:slot+' candidate '+i,measuredServingG:null,releaseReview:rev,retail:[{ingredientIndex:0,ingredientRef:'1234',
  ingredientKind:'usda',ingredientRevision:rev,productKey:'catalog:fixture',name:'Fixture',brand:null,unit:'g',amount:100,amountEvidence:'Synthetic exact portion'}]}
});
const catalog={reviewRegistryVersion:1,
 panelRegistry:[{kind:'usda',ref:'1234',revision:rev,panel_g:100,values:{calories:500,protein:25,carbs:60,fat:18,fiber:1},extended:{}}],
 catalog:[recipe('breakfast',1,['garlic-powder']),recipe('breakfast',2,['apple']),recipe('lunch',3,['spinach']),
  recipe('dinner',4,['pinto-bean']),recipe('snack',5,['berries'])]
};
function fixtures(catalog){
 const rows=[];
 const serviceDb={from(){const where={};return {select(){return this;},eq(k,v){where[k]=v;return this;},
  async maybeSingle(){return {data:rows.find(r=>Object.entries(where).every(([k,v])=>r[k]===v))??null};},
  async upsert(row){rows.push(row);return {};}};}};
 const run=(entrypoint,disliked_foods,recipe_styles=[])=>reviewedDailyRoute({owner,body:{entrypoint,reviewed_daily_contract:1,expected_goal:{},language:'es'},
  goal:{daily_calories:2000,protein_g:100,carbs_g:240,fats_g:72},readProfile:async()=>({disliked_foods,recipe_styles}),
  reply:(body,status=200)=>({body,status}),recheckGoal:async()=>{},readCatalog:async()=>catalog,
  hasVerifiedEntitlement:async()=>true,serviceDb});
 return {run,rows};
}
test('the actual onboarding and Planning routes generate the same compatible menu after correction',async()=>{
 const {run,rows}=fixtures(catalog);
 for(const route of ['onboarding_preview','planning_create']){
  assert.deepEqual(await run(route,'ajo, imposiblexyz'),{status:409,body:{error:'unsupported_saved_restriction'}});
  assert.equal((await run(route,'ajo, cebollas')).status,200);
 }
 const es=await run('onboarding_preview','ajo; cebolla');
 const en=await run('onboarding_preview','garlic, onion');
 assert.deepEqual(es,en);
 assert.equal(rows.length,1);
 assert.equal(rows[0].plan.meals[0].recipeId,id(2));
});
test('soy in either language excludes verified soy ingredients before style ranking in both routes',async()=>{
 const edamame={...recipe('dinner',6,['edamame']),styleKeys:['meal-prep']};
 const {run,rows}=fixtures({...catalog,catalog:[...catalog.catalog,edamame]});
 for(const route of ['onboarding_preview','planning_create']){
  for(const word of ['soy','soya','soja','edamame','tofu']){
   const response=await run(route,word,['meal-prep']);
   assert.equal(response.status,200);
   const previewId=response.body.preview?.previewId??response.body.previewId;
   assert.equal(rows.find(row=>row.preview_id===previewId)?.plan.meals[2].recipeId,word==='tofu'?id(6):id(4));
  }
 }
 assert.equal(rows.length,3,'soy aliases share one cache context; edamame and tofu remain distinct');
 for(const known of ['soybeans','tofu','tempeh','edamame-spaghetti','soy-sauce','soy-milk'])
  assert.equal(matchesRecipeExclusions([known],['soy']),true);
 for(const separate of ['lentils','pinto-bean','peanut','coconut-aminos'])
  assert.equal(matchesRecipeExclusions([separate],['soy']),false);
 assert.equal(matchesRecipeExclusions(['edamame'],['tofu']),false);
});
test('fava tofu stays distinct from soy but a plain tofu ban includes both in onboarding and Planning', async()=>{
 const soy={...recipe('dinner',6,['soy-tofu']),styleKeys:['meal-prep','easy-recipes']};
 const fava={...recipe('dinner',7,['fava-tofu','fava-bean']),styleKeys:['meal-prep']};
 const {run,rows}=fixtures({...catalog,catalog:[...catalog.catalog,soy,fava]});
 for(const route of ['onboarding_preview','planning_create']){
  for(const [input,expected] of [['',6],['soja',7],['soy',7],['tofu',4],['tofu de habas',6],['habas',6],['tofu de soya',7]]){
   const response=await run(route,input,['meal-prep','easy-recipes']);
   assert.equal(response.status,200,input);
   const previewId=response.body.preview?.previewId??response.body.previewId;
   assert.equal(rows.find(row=>row.preview_id===previewId)?.plan.meals[2].recipeId,id(expected),input);
  }
 }
 assert.equal(matchesRecipeExclusions(['fava-tofu'],['soy']),false);
 assert.equal(matchesRecipeExclusions(['fava-tofu','shoyu'],['soy']),true);
 assert.equal(matchesRecipeExclusions(['tofu'],['soy-tofu']),true);
 assert.equal(matchesRecipeExclusions(['fava-tofu'],['fava-bean']),true);
});
test('style changes the menu and only confirmed visible meals expose matched styles',async()=>{
 const fryer={...recipe('dinner',6,['edamame']),styleKeys:['air-fryer','meal-prep','unknown-style']};
 const {run}=fixtures({...catalog,catalog:[...catalog.catalog,fryer]});
 const ordinary=await run('planning_create','');
 assert.equal(ordinary.body.plan.meals[2].recipeId,id(4));
 assert.equal(Object.hasOwn(ordinary.body.plan.meals[2],'matchedStyleKeys'),false);
 const selected=await run('planning_create','',['air-fryer','unknown-style']);
 assert.equal(selected.body.plan.meals[2].recipeId,id(6));
 assert.deepEqual(selected.body.plan.meals[2].matchedStyleKeys,['air-fryer']);
 const preview=await run('onboarding_preview','',['air-fryer','unknown-style']);
 assert.equal(preview.body.preview.previewId,selected.body.previewId);
 assert.equal(preview.body.preview.lockedCount,3);
 assert.equal(Object.hasOwn(preview.body.preview.firstMeal,'matchedStyleKeys'),false);
 assert.doesNotMatch(JSON.stringify(preview),/air-fryer|unknown-style/);
 const plantWithoutSoy=await run('planning_create','soja',['air-fryer']);
 assert.equal(plantWithoutSoy.body.plan.meals[2].recipeId,id(4));
 assert.doesNotMatch(JSON.stringify(plantWithoutSoy),/matchedStyleKeys/);
 const earlyMatch=fixtures({...catalog,catalog:catalog.catalog.map(r=>r.recipeId===id(2)?{...r,styleKeys:['air-fryer','meal-prep']}:r)});
 const first=await earlyMatch.run('onboarding_preview','ajo',['air-fryer']);
 assert.deepEqual(first.body.preview.firstMeal.matchedStyleKeys,['air-fryer']);
});
test('onboarding and all Settings variants use the same validator; recovery writes only the food list',()=>{
 for(const suffix of ['', '.ios','.android']){
  const screen=readFileSync('app/settings'+suffix+'.tsx','utf8');
  assert.match(screen,/checkFoodExclusions\(foodPrefs\.disliked_foods\)/);
  assert.match(screen,/await saveFoodPreferences\(user.id,foodPrefs\)/);
 }
 const save=readFileSync('utils/saveFoodPreferences.ts','utf8');
 assert.match(save,/checkFoodExclusions\(preferences.disliked_foods\)/);
 assert.match(save,/disliked_foods: exclusions.text/);
 const onboarding=readFileSync('app/onboarding/complete.tsx','utf8');
 assert.equal((onboarding.match(/checkFoodExclusions\(dislikedFoods\)/g)||[]).length,2);
 const recovery=readFileSync('components/OnboardingFoodExclusionRecovery.tsx','utf8');
 assert.match(recovery,/\.update\(\{disliked_foods:checked\.text,updated_at:[^}]+\}\)\.eq\('id',owner\)/);
 assert.match(recovery,/query\.eq\('disliked_foods',original\)/);
 assert.match(recovery,/data\.disliked_foods!==checked\.text/);
 const preview=readFileSync('components/OnboardingReviewedPreview.tsx','utf8');
 assert.match(preview,/restrictionProblem&&owner\?<OnboardingFoodExclusionRecovery[^>]*onSaved=\{onRetry\}/);
});
