import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reviewedStyleEligibility,reviewedStyleSelection} from '../supabase/functions/generate-meal-plan/onboarding-preview/reviewed-style-eligibility.mjs';
import {createReviewedDailyEntrypoints} from '../supabase/functions/generate-meal-plan/onboarding-preview/reviewed-daily-entrypoints.mjs';
import {readDailyPolicy} from '../supabase/functions/generate-meal-plan/onboarding-preview/owner-daily-policy.mjs';

const goal={calories:2000,protein:100,carbs:200,fat:60};
const slots=['breakfast','lunch','dinner','snack'];
const id=n=>'0c34b009-1301-4c26-8111-'+String(n).padStart(12,'0');
const owner=id(1000);
function recipeFixture(options={}){
 const catalog=[],panelRegistry=[];
 for(let i=0;i<16;i++){
   const ref=String(332100+i);
   panelRegistry.push({kind:'usda',ref,revision:'review-v1',panel_g:100,extended:{},
    values:{calories:500,protein:25,carbs:50,fat:15,fiber:3}});
   catalog.push({recipeId:id(i),recipeRevision:'review-v1',reviewState:'verified',
     publishedServingReferenceG:100,slots:[slots[i%4]],imageUrl:'https://fixture.invalid/food/'+i,
     ingredients:[{kind:'usda',ref,revision:'review-v1',panelGrams:100,grams:100}],allowedMultipliers:[1],
     dietKeys:i===15?[]:['vegetarian','vegan'],componentKeys:[i===14?'soy':'chickpea'],componentCoverageVerified:true,
     proteinKeys:['chickpea'],styleKeys:[...(i<15?['easy-recipes']:[]),...(i<14?['meal-prep']:[]),'air-fryer',
       ...(i%4!==3?['under-30-minutes']:[])]});
 }
 for(const [i,r] of catalog.entries()){
  r.saveEvidence={displayName:'Fixture '+i,measuredServingG:null,releaseReview:'review-v1',retail:[{
    ingredientIndex:0,ingredientRef:r.ingredients[0].ref,ingredientKind:'usda',ingredientRevision:'review-v1',
    productKey:'catalog:fixture-'+i,name:'Fixture ingredient',brand:null,unit:'g',amount:100,amountEvidence:'Synthetic exact portion',
  }]};
 }
 if(options.noStyledSnack)catalog.forEach(x=>{if(x.slots[0]==='snack')x.styleKeys=[];});
 return {reviewRegistryVersion:1,catalog,panelRegistry};
}
const draft=(changes={})=>({dietary_restrictions:[],protein_preferences:[],disliked_foods:'',...changes});
const probe=async (changes={},exactGoal=goal,data=recipeFixture())=>reviewedStyleEligibility({
 body:{entrypoint:'reviewed_style_eligibility',language:'es',goal:exactGoal,draft_preferences:draft(changes)},
 readCatalog:async()=>data,reply:(body,status=200)=>({body,status}),
});
test('probes exact nutrient targets, an eligible style requires fifteen distinct recipes and a four-meal fit',async()=>{
 assert.deepEqual((await probe()).body,{available_styles:['easy-recipes'],standard_plan_available:true});
 assert.deepEqual((await probe({}, {...goal,protein:200})).body,{available_styles:[],standard_plan_available:false});
 assert.deepEqual((await probe({},{...goal,calories:2201})).body,{available_styles:['easy-recipes'],standard_plan_available:true});
 assert.deepEqual((await probe({},{...goal,calories:2250})).body,{available_styles:[],standard_plan_available:false});
 const incomplete=recipeFixture({noStyledSnack:true});
 const extra=recipeFixture().catalog[0];
 for(let i=0;i<3;i++)incomplete.catalog.push({...extra,recipeId:id(50+i),slots:['lunch']});
 assert.equal(incomplete.catalog.filter(x=>x.styleKeys.includes('easy-recipes')).length,15);
 assert.deepEqual((await probe({},goal,incomplete)).body,{available_styles:[],standard_plan_available:true});
});
test('diet and exclusion filters are AND, unknown input fails closed and extra identity input is rejected',async()=>{
 assert.deepEqual((await probe({dietary_restrictions:['vegan'],disliked_foods:'soy'})).body,
   {available_styles:[],standard_plan_available:true});
 assert.deepEqual((await probe({dietary_restrictions:['halal']})).body,{available_styles:[],standard_plan_available:false});
 assert.equal((await probe({dietary_restrictions:['unknown']})).status,400);
 assert.equal((await probe({user_id:owner})).status,400);
 assert.equal((await probe({}, {...goal,fat:0})).status,400);
 assert.equal((await probe({},goal,null)).status,503);
});
test('both real generator entry points enforce the advertised style, preserve hard constraints and reject subthreshold',async()=>{
 const data=recipeFixture();
 const make=(changes,style)=>createReviewedDailyEntrypoints({
   readOwnerContext:async()=>({owner,goal,...readDailyPolicy({...draft(changes),recipe_styles:style})}),
   readApprovedCatalog:async()=>data,readEntitlement:async()=> 'active',enforceReviewedStyle:true,
 });
 const full=await make({},['easy-recipes']).planningCreateForAuthenticatedOwner(owner);
 assert.equal(full.meals.length,4);
 assert.ok(full.meals.every(m=>m.matchedStyleKeys.includes('easy-recipes')));
 assert.equal(new Set(full.meals.map(m=>m.recipeId)).size,4);
 const first=await make({},['easy-recipes']).onboardingPreviewForAuthenticatedOwner(owner);
 assert.equal(first.lockedCount,3);
 assert.ok(first.firstMeal.matchedStyleKeys.includes('easy-recipes'));
 await assert.rejects(make({},['meal-prep']).planningCreateForAuthenticatedOwner(owner),/verified_plan_unavailable/);
 await assert.rejects(make({dietary_restrictions:['vegan'],disliked_foods:'soy'},['easy-recipes'])
   .onboardingPreviewForAuthenticatedOwner(owner),/verified_plan_unavailable/);
 assert.equal(reviewedStyleSelection({preferredStyleKeys:['easy-recipes','meal-prep']}),null);
 assert.equal(reviewedStyleSelection({preferredStyleKeys:['air-fryer']}),null);
 const noPreference=await make({},[]).planningCreateForAuthenticatedOwner(owner);
 assert.equal(noPreference.meals.length,4);
});
