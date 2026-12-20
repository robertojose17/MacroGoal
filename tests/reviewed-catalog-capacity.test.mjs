import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readApprovedDailyCatalog} from '../supabase/functions/generate-meal-plan/onboarding-preview/approved-daily-registry.mjs';
import {selectReviewedDailyPlan} from '../supabase/functions/generate-meal-plan/onboarding-preview/daily-reviewed-selector.mjs';
import {MAX_REVIEWED_DAILY_RECIPES as MAX} from '../supabase/functions/generate-meal-plan/onboarding-preview/reviewed-catalog-limits.mjs';

const slots=['breakfast','lunch','dinner','snack'];
const revision='fixture-catalog-scale-v1';
const ingredient={kind:'usda',ref:'173757',revision,panelGrams:100,grams:125};
const panel={kind:'usda',ref:ingredient.ref,revision,panel_g:100,
 values:{calories:164,protein:8.86,carbs:27.42,fat:2.59,fiber:7.6},extended:{}};
function makeRow(i) {
 const slot=slots[i%slots.length];
 return {recipe_id:'a4b9e101-de12-4182-93e3-'+String(i).padStart(12,'0'),review_revision:revision,
  available:true,reviewed_at:'2026-12-20T17:00:00Z',canonical_source_url:'https://recipes.example/'+i,
  image_url:'https://recipes.example/img/'+i,image_license_reference:'fixture image license statement',
  title_en:'Audited recipe '+i,title_es:'Receta auditada '+i,slots:[slot],styles:i>=251?['air-fryer']:[],
  ingredients:[ingredient],evidence:{daily_review_v1:{
   version:1,recipeRevision:revision,dietKeys:i>=251?['vegetarian','vegan']:[],
   componentKeys:['chickpea'],proteinKeys:['chickpea'],componentCoverageVerified:true,
   publishedServingReferenceG:125,panels:[panel],
   saveEvidence:{measuredServingG:null,releaseReview:'fixture only',retail:[{
    ingredientIndex:0,ingredientRef:ingredient.ref,ingredientKind:ingredient.kind,ingredientRevision:revision,
    productKey:'catalog:chickpea',name:'Chickpea',brand:null,amount:125,unit:'g',amountEvidence:'Fixture only.'}]}
  }}};
}
function db(rows){
 return {from(table){assert.equal(table,'onboarding_recipe_catalog_v1');return {
  select:()=>({eq:(column,value)=>{assert.deepEqual([column,value],['available',true]);return {
   order:(column)=>{assert.equal(column,'recipe_id');return {limit:async max=>{
    assert.equal(max,MAX+1);return {data:rows.slice(0,max),error:null};
   }}}
  }}})
 }}};
}
const rows=Array.from({length:255},(_,i)=>makeRow(i));
const choose=c=>selectReviewedDailyPlan({...c,preferenceRevision:revision,currentPreferenceRevision:revision,
 goal:{calories:820,protein:44.3,carbs:137.1,fat:12.95},policy:{requiredDietKeys:['vegan'],excludedFoodKeys:['soy'],preferredProteinKeys:[],preferredStyleKeys:['air-fryer']}});
test('255 inspected recipes load and the selector can use verified matches beyond row 250',async()=>{
 const c=await readApprovedDailyCatalog(db(rows),'es');
 assert.equal(c.catalog.length,255);
 assert.equal(c.panelRegistry.length,1);
 const plan=choose(c);
 assert.equal(new Set(plan.meals.map(m=>m.recipeId)).size,4);
 assert.ok(plan.meals.every(m=>Number(m.recipeId.slice(-12))>=251));
 assert.ok(plan.meals.every(m=>m.matchedStyleKeys.includes('air-fryer')));
});
test('scale ceiling and bad rows still fail closed, instead of partial publication',async()=>{
 const tooMany=Array.from({length:MAX+1},(_,i)=>makeRow(i));
 await assert.rejects(readApprovedDailyCatalog(db(tooMany)),/verified_plan_unavailable/);
 assert.throws(()=>choose({catalog:new Array(MAX+1)}),/verified_plan_unavailable/);
 const bad=structuredClone(rows);
 bad.at(-1).evidence.daily_review_v1.componentCoverageVerified=false;
 await assert.rejects(readApprovedDailyCatalog(db(bad)),/verified_plan_unavailable/);
});

test('an attested bounded pan cook limits portions without claiming measured cooked grams',async()=>{
 const row=makeRow(7), review=row.evidence.daily_review_v1;
 delete review.publishedServingReferenceG;
 review.closedInputCookingPortionBound={
  kind:'closed-edible-inputs-equal-batch-split-v1',sourceUrl:row.canonical_source_url,
  evidence:'Every ingredient is included in a closed-input pan batch portioned in two equal shares.',
  fixedEdibleInputsOnly:true,allCookingLiquidsAndFatIncluded:true,
  noExternalAbsorptionOrUnlistedAdditions:true,equalSplitOfEntireCookedYield:true,
  sourceBatchServings:2,totalEdibleInputG:250,
 };
 const out=await readApprovedDailyCatalog(db([row]),'es');
 assert.equal(out.catalog[0].saveEvidence.measuredServingG,null);
 assert.equal(out.catalog[0].publishedServingReferenceG,125);
 const invalid=[
  b=>{b.totalEdibleInputG=125},
  b=>{b.sourceBatchServings=0},
  b=>{b.noExternalAbsorptionOrUnlistedAdditions=false},
  b=>{b.allCookingLiquidsAndFatIncluded=false},
  b=>{b.equalSplitOfEntireCookedYield=false},
  b=>{b.sourceUrl='https://example.org/other-recipe'},
 ];
 for(const change of invalid){
   const bad=structuredClone(row);
   change(bad.evidence.daily_review_v1.closedInputCookingPortionBound);
   await assert.rejects(readApprovedDailyCatalog(db([bad])),/verified_plan_unavailable/);
 }
 const dual=structuredClone(row);
 dual.evidence.daily_review_v1.assemblyPortionBound=null;
 await assert.rejects(readApprovedDailyCatalog(db([dual])),/verified_plan_unavailable/);
});
