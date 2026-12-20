import {test} from 'node:test';
import assert from 'node:assert/strict';
import {selectReviewedDailyPlan} from '../supabase/functions/generate-meal-plan/onboarding-preview/daily-reviewed-selector.mjs';

// 62 plausible breakfast decoys pass the independent prefix bounds but none
// can form a complete day. The sole feasible breakfast sorts at the far end.
const slots=['breakfast','lunch','dinner','snack'];
const keys=['calories','protein','carbs','fat'];
const rev='synthetic-recipe-catalog-order';
const goal={calories:2000,protein:100,carbs:200,fat:70};
const id=n=>'a4b9e101-de12-4182-93e3-'+String(n).padStart(12,'0');
function witness({valid=true,permutation='last',width=64,filterBad=false}={}){
 let ix=0;
 const catalog=[],panelRegistry=[];
 const validId=permutation==='first'?0:permutation==='mid'?32:999;
 for(const [s,slot] of slots.entries()){
  for(let j=0;j<(s?width:width-1);j++,ix++){
   const good=!s&&j===width-2&&valid;
   const n=good?validId:1000*s+j+1+(s===0&&j>=31?1:0);
   const vector=good?[500,53,50,10]:!s?[900,66,105,24]:j%2?[600,8,75,29.7]:[300,21,30,10.6];
   vector[0]+=ix*.0001;vector[1]+=ix*.0001;
   const ref=String(300000+ix),ingredient={kind:'usda',ref,revision:rev,panelGrams:100,grams:100};
   panelRegistry.push({kind:'usda',ref,revision:rev,panel_g:100,values:{...Object.fromEntries(keys.map((k,i)=>[k,vector[i]])),fiber:0},extended:{}});
   catalog.push({recipeId:id(n),recipeRevision:rev,reviewState:'verified',publishedServingReferenceG:100,
    slots:[slot],imageUrl:'https://fixture.invalid/recipe/'+n,ingredients:[ingredient],allowedMultipliers:[1],
    dietKeys:[good&&filterBad?'vegetarian':'vegan'],componentKeys:[good&&filterBad?'soy':'chickpea'],
    componentCoverageVerified:true,proteinKeys:['chickpea'],styleKeys:[]});
  }
 }
 return {catalog,panelRegistry};
}
function choose(c,policy={}){
 return selectReviewedDailyPlan({...c,preferenceRevision:rev,currentPreferenceRevision:rev,goal,
  policy:{requiredDietKeys:[],excludedFoodKeys:[],preferredProteinKeys:[],preferredStyleKeys:[],...policy}});
}
test('finds the feasible breakfast in a 255-row catalog regardless of its ID position',()=>{
 for(const permutation of ['last','mid','first']){
  const input=witness({permutation});
  assert.equal(input.catalog.length,255);
  const out=choose(input);
  assert.equal(new Set(out.meals.map(m=>m.recipeId)).size,4);
  assert.equal(out.meals[0].recipeId,id({last:999,mid:32,first:0}[permutation]));
  for(const k of keys)assert.ok(Math.abs(out.totals[k]-goal[k])<=goal[k]*(k==='calories'?.10:.15),k);
 }
});
test('bounded recovery does not use recipes excluded by diet or ingredients',()=>{
 const input=witness({filterBad:true});
 assert.doesNotThrow(()=>choose(input));
 assert.throws(()=>choose(input,{requiredDietKeys:['vegan'],excludedFoodKeys:['soy']}),/verified_plan_unavailable/);
});
test('internal diagnostic distinguishes exhausted search from a proved-out small catalog',()=>{
 assert.throws(()=>choose(witness({valid:false})),{
  message:'verified_plan_unavailable',code:'reviewed_search_budget_exhausted',
 });
 assert.throws(()=>choose(witness({valid:false,width:5})),err=>
  err.message==='verified_plan_unavailable'&&err.code===undefined);
});
