import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reviewedGenerationRegistry,strictReviewedGenerationRegistry} from '../supabase/functions/generate-meal-plan/onboarding-preview/reviewed-daily-route.mjs';
import {publicPreview,publicFull} from '../supabase/functions/generate-meal-plan/onboarding-preview/public-reviewed-plan.mjs';
import {createDailyReservations} from '../supabase/functions/generate-meal-plan/onboarding-preview/daily-reservations.mjs';

const id=n=>'12345678-1234-4321-8888-'+String(n).padStart(12,'0');
const owner=id(77);
const make=(generation)=>({saveSnapshotSchema:2,meals:['breakfast','lunch','dinner','snack'].map((slot,i)=>({
 slot,recipeId:id(i),displayName:slot+' '+generation,recipeRevision:'recipe-r1',imageUrl:'https://example.test/food',
 multiplier:1,measuredServingG:null,ingredients:[{}],grocery:{schema:1,basis:'base_serving',items:[{}]},
 extendedNutrition:{fiber:{unit:'g',value:null}},nutrition:{fiber:null,calories:500,protein:25,carbs:60,fat:18},
}))});
test('metadata is canonical; irrelevant styles and no-style callers keep their existing key',()=>{
 const first={recipeId:id(1),recipeRevision:'r1',styleKeys:['air-fryer','meal-prep']};
 const second={recipeId:id(2),recipeRevision:'r1',styleKeys:['air-fryer']};
 assert.deepEqual(reviewedGenerationRegistry([first,second],['air-fryer']),
   reviewedGenerationRegistry([second,{...first,styleKeys:['slow-cooker','air-fryer','air-fryer']}],['air-fryer']));
 assert.deepEqual(reviewedGenerationRegistry([first,second],[]),[[id(1),'r1'],[id(2),'r1']]);
});
test('tagging a selected style generates a new menu while issued previews still resume and unlock by ID',async()=>{
 const rows=[];
 let recipes=[{recipeId:id(1),recipeRevision:'r1',styleKeys:[]}],made=0;
 const app=createDailyReservations({
   readByContext:async(u,h)=>rows.find(x=>x.user_id===u&&x.context_hash===h),
   readById:async(u,p)=>rows.find(x=>x.user_id===u&&x.preview_id===p),
   insert:async row=>rows.push(row),getContext:async()=>({owner,goal:2000,preference:'air-fryer',
    registry:reviewedGenerationRegistry(recipes,['air-fryer'])}),
   generate:async()=>{
    const plan=make(++made);
    if(recipes[0].styleKeys.length)plan.meals[2].matchedStyleKeys=['air-fryer'];
    return plan;
   },makeId:()=>id(200+made),mayUnlock:async()=>true,
 });
 const first=await app.reserve(owner);
 assert.equal((await app.reserve(owner)).previewId,first.previewId);
 recipes=[{...recipes[0],styleKeys:['air-fryer']}];
 const second=await app.reserve(owner);
 assert.notEqual(second.previewId,first.previewId);
 assert.equal(made,2);
 const secondVisible=publicPreview(await app.resume(owner,second.previewId));
 assert.equal(secondVisible.lockedCount,3);
 assert.doesNotMatch(JSON.stringify(secondVisible),/matchedStyleKeys|air-fryer/);
 const secondUnlocked=publicFull(await app.unlock(owner,second.previewId));
 assert.deepEqual(secondUnlocked.plan.meals[2].matchedStyleKeys,['air-fryer']);
 assert.equal(secondUnlocked.previewId,second.previewId);
 assert.doesNotMatch(JSON.stringify(publicFull(await app.unlock(owner,first.previewId))),/matchedStyleKeys/);
 assert.equal((await app.resume(owner,first.previewId)).firstMeal.displayName,'breakfast 1');
 assert.equal((await app.unlock(owner,first.previewId)).plan.meals[0].recipeRevision,'recipe-r1');
 await assert.rejects(app.resume(id(78),first.previewId),/preview_not_found/);
});
test('a new strict reservation key changes when an eligible recipe loses style or hard-diet evidence',()=>{
 const row={recipeId:id(1),recipeRevision:'r1',reviewState:'verified',slots:['breakfast'],styleKeys:['easy-recipes'],
  allowedMultipliers:[1],dietKeys:['vegan'],componentKeys:['apple'],componentCoverageVerified:true};
 const policy={preferredStyleKeys:['easy-recipes'],requiredDietKeys:['vegan'],excludedFoodKeys:['soy']};
 const key=strictReviewedGenerationRegistry([row],policy);
 assert.notDeepEqual(strictReviewedGenerationRegistry([{...row,styleKeys:[]}],policy),key);
 assert.notDeepEqual(strictReviewedGenerationRegistry([{...row,dietKeys:[]}],policy),key);
 assert.notDeepEqual(strictReviewedGenerationRegistry([{...row,componentKeys:['apple','soy']}],policy),key);
 assert.notDeepEqual(strictReviewedGenerationRegistry([{...row,slots:['lunch']}],policy),key);
});
