#!/usr/bin/env node
// Offline QA. Input is an array (or directory) of public reviewed recipe rows.
// Never fetches accounts, writes production, or treats candidate tags as approved.
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {readApprovedDailyCatalog} from '../supabase/functions/generate-meal-plan/onboarding-preview/approved-daily-registry.mjs';
import {selectReviewedDailyPlan} from '../supabase/functions/generate-meal-plan/onboarding-preview/daily-reviewed-selector.mjs';
import {reviewedStyleKeys} from '../supabase/functions/generate-meal-plan/onboarding-preview/reviewed-style-keys.mjs';
import {matchesRecipeExclusions} from '../supabase/functions/generate-meal-plan/onboarding-preview/owner-daily-policy.mjs';

const styles=reviewedStyleKeys(['air-fryer','meal-prep','under-30-minutes','one-pan-meals','slow-cooker','instant-pot','easy-recipes','freezer-friendly']);
const slots=['breakfast','lunch','dinner','snack'];
const diets=['unrestricted','vegetarian','vegan','gluten-free','dairy-free','halal','nut-free'];
const easy=new Map([
 ['0223de88-1876-56cf-a952-97fb1f239d90','macrogoal-apple-almond-butter-v1'],
 ['a8755269-2a28-55bc-ac60-348c8eebc28c','macrogoal-vanilla-blueberries-v1'],
 ['5372d1df-8831-5341-a7d1-cba5358d1415','macrogoal-fat-loss-yogurt-blueberries-v1'],
 ['80404a31-8286-5dfd-a4f4-ff347e5c62e8','macrogoal-high-protein-yogurt-almonds-v1'],
 ['e1ad46ad-349b-5aa2-ac92-b57f4948d17f','macrogoal-turkey-romaine-wrap-v1'],
]);
const goals=[1600,1700,1800,1900,2000,2200].flatMap(calories=>[.25,.30,.35].map(f=>({
 calories,protein:calories*f/4,carbs:calories*(.70-f)/4,fat:calories*.30/9,
})));
const profiles=diets.map(diet=>({key:diet,requiredDietKeys:diet==='unrestricted'?[]:[diet],excludedFoodKeys:[]}));
profiles.push({key:'veg-no-almond',requiredDietKeys:['vegetarian'],excludedFoodKeys:['almond']});
profiles.push({key:'vegetarian-no-soy',requiredDietKeys:['vegetarian'],excludedFoodKeys:['soy']});

function exactInput(path) {
 return statSync(path).isDirectory()
   ?readdirSync(path).filter(p=>p.endsWith('.json')).sort().map(p=>JSON.parse(readFileSync(join(path,p),'utf8')))
   :JSON.parse(readFileSync(path,'utf8'));
}
async function registry(rows,lang) {
 const stub={from:(table)=>{
  assert.equal(table,'onboarding_recipe_catalog_v1');
  return {select:()=>({eq:(column,value)=>{
   assert.equal(column,'available');assert.equal(value,true);
   return {order:()=>({limit:async()=>({data:rows.filter(r=>r.available)})})};
  }})};
 }};
 return readApprovedDailyCatalog(stub,lang);
}
function signature(plan){
 return JSON.stringify(plan.meals.map(x=>[x.recipeId,x.recipeRevision,x.multiplier]));
}
function one(context,profile,goal,style){
 const policy={requiredDietKeys:profile.requiredDietKeys,excludedFoodKeys:profile.excludedFoodKeys,preferredProteinKeys:[],preferredStyleKeys:style?[style]:[]};
 const rev=JSON.stringify(policy);
 try {
  const plan=selectReviewedDailyPlan({...context,preferenceRevision:rev,currentPreferenceRevision:rev,goal,policy});
  assert.equal(plan.saveSnapshotSchema,2);
  assert.deepEqual(plan.meals.map(x=>x.slot),slots);
  assert.equal(new Set(plan.meals.map(x=>x.recipeId)).size,4);
  for(const meal of plan.meals){
   const r=context.catalog.find(x=>x.recipeId===meal.recipeId);
   assert.equal(meal.recipeRevision,r.recipeRevision);
   assert.equal(meal.imageUrl,r.imageUrl);
   assert.ok(policy.requiredDietKeys.every(x=>r.dietKeys.includes(x)));
   assert.ok(!matchesRecipeExclusions(r.componentKeys,policy.excludedFoodKeys));
   assert.deepEqual(meal.matchedStyleKeys??[],style&&r.styleKeys.includes(style)?[style]:[]);
  }
  for(const key of ['calories','protein','carbs','fat'])
   assert.ok(Math.abs(plan.totals[key]-goal[key])<=goal[key]*(key==='calories'?.10:.15)+1e-10);
  return plan;
 } catch(error) {
  if(error.message!=='verified_plan_unavailable')throw error;
  return null;
 }
}
async function run(rows,tagMode){
 const byLanguage={};
 for(const lang of ['en','es']){
  const ctx=await registry(rows,lang);
  assert.ok(ctx.catalog.length>0);
  const coverage=Object.fromEntries(styles.map(style=>[style,{
   recipes:ctx.catalog.filter(r=>r.styleKeys.includes(style)).length,
   slots:slots.filter(slot=>ctx.catalog.some(r=>r.slots.includes(slot)&&r.styleKeys.includes(style))),
  }]));
  const byProfile={};
  const checkedZeroTagStyles=new Set();
  for(const profile of profiles){
   const eligible=ctx.catalog.filter(r=>profile.requiredDietKeys.every(d=>r.dietKeys.includes(d))&&
    !matchesRecipeExclusions(r.componentKeys,profile.excludedFoodKeys));
   const slotCatalog=Object.fromEntries(slots.map(slot=>[slot,eligible.filter(r=>r.slots.includes(slot)).length]));
   const distinctMains=eligible.filter(r=>r.slots.includes('lunch')||r.slots.includes('dinner')).length;
   const result={slotCatalog,distinctMains,ready:0,noMenu:[],styles:Object.fromEntries(styles.map(s=>[s,{matches:0,changes:0}]))};
   for(const goal of goals){
    const baseline=one(ctx,profile,goal,null);
    if(!baseline)result.noMenu.push([goal.calories,Math.round(goal.protein*400/goal.calories)]);
    else result.ready++;
    for(const style of styles){
     // Zero tags means the selector's bonus is identically zero for this
     // style. Confirm that equality on one viable case per style/language.
     if(coverage[style].recipes===0){
      if(!baseline||checkedZeroTagStyles.has(style))continue;
      checkedZeroTagStyles.add(style);
     }
     const plan=one(ctx,profile,goal,style);
     assert.equal(Boolean(plan),Boolean(baseline),'a soft preference changed menu availability');
     if(!plan)continue;
     if(signature(plan)!==signature(baseline))result.styles[style].changes++;
     if(plan.meals.some(x=>x.matchedStyleKeys?.includes(style)))result.styles[style].matches++;
     if(coverage[style].recipes===0)assert.equal(signature(plan),signature(baseline),'unsupported style changed a menu');
    }
   }
   byProfile[profile.key]=result;
  }
  byLanguage[lang]={coverage,checkedZeroTagStyles:[...checkedZeroTagStyles].sort(),profiles:byProfile};
 }
 assert.deepEqual(byLanguage.en,byLanguage.es,'language-specific feasibility or style drift');
 return {tagMode,goalProfiles:goals.length,...byLanguage.en};
}
const path=process.argv[2], mode=process.argv[3]??'live-snapshot';
if(!path||!['live-snapshot','compare-easy-candidates'].includes(mode)||process.argv[4])throw Error('Usage: node scripts/qa-reviewed-style-coverage.mjs CATALOG_JSON_OR_DIRECTORY [live-snapshot|compare-easy-candidates]');
const rows=exactInput(path);
assert.ok(Array.isArray(rows)&&rows.length>0&&rows.length<=100);
const baseline=await run(rows,'production snapshot; no edits');
if(mode==='live-snapshot')console.log(JSON.stringify({baseline},null,2));
else {
 for(const [id,rev] of easy){
  const row=rows.find(r=>r.recipe_id===id);
  assert.equal(row?.review_revision,rev,'candidate revision changed; re-review methods');
 }
 const candidate=await run(rows.map(r=>easy.has(r.recipe_id)
  ?{...r,styles:reviewedStyleKeys([...r.styles,'easy-recipes'])}:r),'offline candidate only; not published');
 console.log(JSON.stringify({baseline,candidate},null,2));
}
