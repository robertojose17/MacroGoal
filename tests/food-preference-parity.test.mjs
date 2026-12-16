import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
 DIETARY_OPTIONS,PROTEIN_OPTIONS,RECIPE_STYLE_OPTIONS,availableProteinOptions,normalizeFoodPreferences,readOwnerFoodPreferences,FOOD_PREFERENCE_FIELDS
} from '../supabase/functions/_shared/profile-food-preferences.mjs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('onboarding and Settings share all option keys; existing capitalized Settings values do not vanish',()=>{
 assert.deepEqual(DIETARY_OPTIONS.map(x=>x.value),['vegetarian','vegan','gluten-free','dairy-free','halal','nut-free']);
 assert.equal(PROTEIN_OPTIONS.length,19);
 assert.equal(RECIPE_STYLE_OPTIONS.length,8);
 assert.deepEqual(normalizeFoodPreferences({dietary_restrictions:['Nut-Free','halal','Nut-Free','unrecognized restriction'],
   protein_preferences:['Greek Yogurt','greek-yogurt','Tofu'],recipe_styles:['Air Fryer'],disliked_foods:'  guineo  '}),{
     dietary_restrictions:['nut-free','halal','unrecognized restriction'],protein_preferences:['greek-yogurt','tofu'],
     recipe_styles:['air-fryer'],disliked_foods:'guineo',
 });
 for(const p of ['app/onboarding/complete.tsx','app/settings.tsx','app/settings.ios.tsx','app/settings.android.tsx']){
   const s=read(p); assert.match(s,/DIETARY_OPTIONS,PROTEIN_OPTIONS,RECIPE_STYLE_OPTIONS/);
   if(p.includes('settings'))assert.match(s,/setFoodPrefs\(normalizeFoodPreferences\(user\)\)/);
 }
 assert.match(read('app/ai-meal-planner.tsx'),/useFocusEffect\(useCallback\(\(\)=>\{ void loadUserGoals/);
});

test('authenticated user sees current edits and clear preferences, never another owner nor missing row',async()=>{
 const rows={one:{dietary_restrictions:['Vegan'],disliked_foods:'camarón'},two:{dietary_restrictions:['Dairy-Free']}};
 const client={from(table){assert.equal(table,'users');return {select(cols){assert.equal(cols,FOOD_PREFERENCE_FIELDS);return {
  eq(key,actor){assert.equal(key,'id');return {async maybeSingle(){return {data:rows[actor]??null,error:null};}}}
 };}};}};
 assert.deepEqual((await readOwnerFoodPreferences(client,'one')).dietary_restrictions,['vegan']);
 rows.one={dietary_restrictions:['Nut-Free'],recipe_styles:['Air Fryer'],disliked_foods:''};
 assert.deepEqual(await readOwnerFoodPreferences(client,'one'),{dietary_restrictions:['nut-free'],protein_preferences:[],recipe_styles:['air-fryer'],disliked_foods:''});
 assert.deepEqual((await readOwnerFoodPreferences(client,'two')).dietary_restrictions,['dairy-free']);
 await assert.rejects(readOwnerFoodPreferences(client,'unknown'),/food_preferences_unavailable/);
});

test('actual Planning AI endpoint ignores stale preferences sent in request and re-reads the latest owner choices',async()=>{
 const ts=(await import('typescript')).default;
 const s=read('supabase/functions/generate-meal-plan/index.ts');
 assert.match(s,/const latest = savedFoodPreferences\(await readOwnerFoodPreferences\(goalDb, user.user.id\)\)/);
 const preview=read('supabase/functions/generate-meal-plan/onboarding-preview/index.ts');
 assert.match(preview,/readOwnerFoodPreferences\(db,owner\)/);
 assert.match(preview,/changedReady=old\?\.state==='ready'&&old.context_hash!==args.hash&&!old.checkout_started_at/);
 let handler, actor='owner', prompt, row={dietary_restrictions:['Halal'],protein_preferences:['Tofu'],disliked_foods:'papaya'};
 const client={auth:{getUser:async()=>({data:{user:{id:actor}}})},from:()=>({select:()=>({eq:(key,id)=>{
  assert.equal(key,'id');assert.equal(id,actor);
  return {maybeSingle:async()=>({data:row})};
 }})})};
 const compiled=ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const goal={daily_calories:2000,protein_g:145,carbs_g:220,fats_g:60,fiber_g:24};
 let previewCalls=0, previewFails=false;
 const imports={"./onboarding-preview/index.ts":{handleOnboardingPreview:async request=>{
  previewCalls++;
  if(previewFails)throw Error('synthetic load failure');
  return Response.json({preview:await request.json()});
 }},"../_shared/menuNutritionVerified.mjs":{ingredientChoicesFor:()=>"",mealReplacementSlot:()=>null,verifyGeneratedMenu:()=>null},
  "../_shared/nutrition-goal-snapshot.ts":{NutritionGoalContextError:class extends Error{},readNutritionGoalSnapshot:async()=>goal,
     requireMatchingGoalSnapshot:()=>{},recheckNutritionGoalSnapshot:async()=>{}},
  'npm:@supabase/supabase-js@2':{createClient:()=>client},
  '../_shared/profile-food-preferences.mjs':{readOwnerFoodPreferences},
  '../ai-coach/saved-food-preferences.ts':{savedFoodPreferences:x=>x},
  'jsr:@supabase/functions-js/edge-runtime.d.ts':{},
 };
 let providerCalls=0,changeInFlight=false;
 const provider=async(_url,init)=>{
  providerCalls++;prompt=JSON.parse(init.body).messages[0].content;
  if(changeInFlight)row={dietary_restrictions:['Dairy-Free']};
  return Response.json({choices:[{message:{content:'{}'}}]});
 };
 new Function('require','exports','Deno','fetch',compiled)(k=>imports[k],{},{
  env:{get:k=>k},serve:f=>{handler=f;},
 },provider);
 const send=()=>handler(new Request('https://example.invalid/generate-meal-plan',{method:'POST',headers:{authorization:'Bearer test'},
 body:JSON.stringify({messages:[{role:'user',content:'Create a plan'}],userPreferences:{dietary_restrictions:['stale-restriction'],disliked_foods:'stale-avoid'}})}));
 await send();
 assert.match(prompt,/halal/);assert.match(prompt,/tofu/);assert.match(prompt,/papaya/);assert.doesNotMatch(prompt,/stale-restriction|stale-avoid/);
 row={dietary_restrictions:['Vegan'],recipe_styles:['Air Fryer'],disliked_foods:'camarón'};
 await send();
 assert.match(prompt,/vegan/);assert.match(prompt,/air-fryer/);assert.match(prompt,/camarón/);assert.doesNotMatch(prompt,/halal|papaya/);
 changeInFlight=true;
 const conflict=await send();assert.equal(conflict.status,409);assert.equal((await conflict.json()).error,'food_preferences_changed');
 row=null;assert.equal((await send()).status,503);
 assert.equal(providerCalls,3);
 assert.equal(previewCalls,0);
 const sendPreview=path=>handler(new Request('https://example.invalid'+path,{method:'POST',
  headers:{authorization:'Bearer test'},body:JSON.stringify({action:'pending'})}));
 for(const path of ['/generate-meal-plan/onboarding-preview','/functions/v1/generate-meal-plan/onboarding-preview']){
  const response=await sendPreview(path);
  assert.deepEqual(await response.json(),{preview:{action:'pending'}});
 }
 previewFails=true;
 const unavailable=await sendPreview('/functions/v1/generate-meal-plan/onboarding-preview');
 assert.equal(unavailable.status,503);
 assert.deepEqual(await unavailable.json(),{error:'preview_unavailable'});
 assert.equal(previewCalls,3);
 assert.equal(providerCalls,3,'preview cannot fall through to the public planner');
 const similarlyNamed=await sendPreview('/generate-meal-plan/onboarding-preview-extra');
 assert.equal(similarlyNamed.status,503);
 assert.equal(previewCalls,3);

 assert.match(s,/const ready=!!checked && \(replacement!==null \|\| checked.validation===true\)/);
});


test('preserves the production USDA verification and rejects an incompatible replacement',async()=>{
 const {verifyGeneratedMenu}=await import('../supabase/functions/_shared/menuNutritionVerified.mjs');
 const {referenceRows}=await import('../supabase/functions/_shared/menuUsdaReference.mjs');
 const chicken=referenceRows.find(f=>f.id==='171534');
 const response={lunch:{items:[{name:chicken.en,usda_fdc_id:chicken.id,serving_size:100,serving_unit:'g',calories:9999}]}};
 assert.equal(verifyGeneratedMenu(response,{}, {replace:'lunch',restrictions:['vegan']}),null);
 const checked=verifyGeneratedMenu(response,{}, {replace:'lunch'});
 assert(checked);
 assert.equal(checked.totals.kcal,chicken.per100.kcal);
 assert.equal(checked.validation,null);
 assert.equal(verifyGeneratedMenu(response,{}, {}),null,'never accept an incomplete full day');
});


test('diet and explicit exclusions hide conflicts without removing unrelated proteins',()=>{
 const ids=(diet,disliked='')=>availableProteinOptions(diet,disliked).map(s=>s.value);
 assert.deepEqual(ids(['vegan']),['tofu','tempeh','edamame','lentils','chickpeas','black-beans']);
 assert.ok(ids(['vegetarian']).includes('eggs'));
 assert.ok(!ids(['vegetarian']).includes('salmon'));
 assert.ok(!ids(['dairy-free']).includes('whey-protein'));
 assert.ok(ids(['halal']).includes('chicken'));
 assert.ok(!ids(['halal']).includes('pork'));
 assert.ok(ids([], 'pollo frito').includes('chicken'));
 assert.ok(!ids([], 'no me gusta el pollo; CAmarón').includes('chicken'));
 assert.ok(!ids([], 'no me gusta el pollo; CAmarón').includes('shrimp'));
 assert.ok(!ids(['vegan'], 'sin soya').includes('tofu'));
 assert.ok(!ids([], 'sin carne').includes('beef'));
 assert.ok(ids([], 'sin carne').includes('salmon'));
 assert.ok(ids(['vegan'], 'sin soya').includes('lentils'));
 assert.equal(ids([], '').length,19);
});

test('legacy and newly saved contradictions are pruned without rewriting the hard choices',()=>{
 const draft={dietary_restrictions:['Vegan','Nut-Free','Other saved restriction'],
   disliked_foods:'lentejas',protein_preferences:['Chicken','Eggs','Lentils','Tofu','Chickpeas']};
 assert.deepEqual(normalizeFoodPreferences(draft),{
   dietary_restrictions:['vegan','nut-free','Other saved restriction'],protein_preferences:['tofu','chickpeas'],
   recipe_styles:[],disliked_foods:'lentejas',
 });
 assert.equal(draft.protein_preferences.length,5);
});

test('both flows ask hard restrictions and dislikes before rendering compatible proteins',()=>{
 const onboard=read('app/onboarding/complete.tsx').split('function Step7(')[1].split('function Step8(')[0];
 assert.ok(onboard.indexOf('dietaryOptions.map')<onboard.indexOf('neverWantInPlan'));
 assert.ok(onboard.indexOf('neverWantInPlan')<onboard.indexOf('proteinOptions.filter'));
 for(const p of ['app/settings.tsx','app/settings.ios.tsx','app/settings.android.tsx']){
   const s=read(p);
   assert.ok(s.indexOf('{/* Dietary Restrictions */}')<s.indexOf('{/* Disliked Foods */}'));
   assert.ok(s.indexOf('{/* Disliked Foods */}')<s.indexOf('{/* Protein Preferences */}'));
   assert.match(s,/availableProteinOptions\(foodPrefs.dietary_restrictions, foodPrefs.disliked_foods\).map/);
   assert.match(s,/\.\.\.normalizeFoodPreferences\(foodPrefs\)/);
 }
});
