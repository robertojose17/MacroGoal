import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {approvedPantry,bindUsda,createWeek,pantry,publicPreview} from '../supabase/functions/generate-meal-plan/onboarding-preview/plan.mjs';

import {eligibleRecipes,materializeRecipeWeek,chooseRecipeWeek,hasMinimumRecipeWeek} from '../supabase/functions/generate-meal-plan/onboarding-preview/recipes.mjs';

import {canonicalRecipeUrl} from '../supabase/functions/generate-meal-plan/onboarding-preview/recipe-evidence.mjs';
const read=f=>readFileSync(new URL('../'+f,import.meta.url),'utf8');
const ref=JSON.parse(read('utils/weeklyMenuReferences.json'));
const foods=pantry.filter(f=>ref[f.id]).map(f=>({...f,per100:ref[f.id].per100,snapshot:{nutriments:{}}}));
const prefs={dietary_restrictions:[],protein_preferences:[],recipe_styles:[],disliked_foods:''};
const menus=Array.from({length:7},(_,i)=>[
  {style:'bowl',items:[[170894,260],[172689,65],[i%2?167762:171711,125],[170567,20]]},
  {style:'plate',items:[[171534,180],[i%3?168878:169704,220],[169967,120],[171705,70]]},
  {style:'prep',items:[[175168,150],[168483,240],[170394,150]]},
  {style:'bowl',items:[[170894,145],[173944,105],[170567,20]]},
]);
const target={daily_calories:2000,protein_g:145,carbs_g:220,fats_g:58};

const slots=['breakfast','lunch','dinner','snack'];
const recipeRows=[];
const choiceDays=createWeek({days:menus},foods,target).map(({meals})=>meals.map((meal,i)=>{
  const signature=JSON.stringify([meal,i]);
  let r=recipeRows.find(x=>x.signature===signature);
  if(!r){
    const short=String(recipeRows.length+1).padStart(12,'0');
    const recipe_id='aaaa0000-0000-4000-8000-'+short;
    r={signature,recipe_id,origin:'library',reviewed_at:'2026-12-15',image_license_reference:'fixture only',
      source_url:'https://test.invalid/recipe/'+short,image_url:'https://test.invalid/recipe-image/'+short,
      canonical_source_url:'https://test.invalid/recipe/'+short,
      evidence:{version:1,recipeRights:'commercial-reuse-reviewed',photoRights:'commercial-reuse-reviewed',
        servingMatch:'same-measured-dish',photoUrl:'https://test.invalid/recipe-image/'+short,
        yieldEvidence:'fixture only',includedComponentKeys:meal.ingredients.map((_,j)=>'part-'+j),photoOnlyOrUnmeasuredComponentKeys:[]},
      title_en:i===0?'Greek yogurt example recipe':'Recipe fixture '+short,steps_en:['Follow this reviewed fixture.'],
      slots:[slots[i]],ingredients:meal.ingredients.map(({fdcId,grams},j)=>({fdcId,grams,componentKey:'part-'+j}))};
    recipeRows.push(r);
  }
  return [r.recipe_id,1];
}));
test('whole recipe scales as a unit and only reviewed IDs and original photos are returned',async()=>{
  const pool=eligibleRecipes(recipeRows,foods,prefs,false);
  const week=materializeRecipeWeek({days:choiceDays},pool,target);
  assert.equal(week[0].meals[0].recipeId,choiceDays[0][0][0]);
  assert.equal(week[0].meals[0].photo,recipeRows[0].image_url);
  const ingredient=week[0].meals[0].ingredients[0];
  assert.equal(ingredient.grams,recipeRows[0].ingredients[0].grams);
  assert(Math.abs(ingredient.kcal-ref[ingredient.fdcId].per100.kcal*ingredient.grams/100)<.00501);
  const scaled=structuredClone(choiceDays);scaled[0][0][1]=.99;
  assert.deepEqual(materializeRecipeWeek({days:scaled},pool,target)[0].meals[0].ingredients.map(x=>x.grams),
    recipeRows[0].ingredients.map(x=>Math.round(x.grams*99)/100));
  const changed=structuredClone(choiceDays);changed[0][0][0]='invented';
  assert.throws(()=>materializeRecipeWeek({days:changed},pool,target),/invalid_recipe_choice/);
  const invalid=[{...recipeRows[0],image_license_reference:''},{...recipeRows[0],image_url:'data:image/png;base64,abc'},
    {...recipeRows[0],ingredients:[{fdcId:999999,grams:40}]},{...recipeRows[0],ingredients:[{fdcId:170894,grams:100,required_brand:'Test'}]}];
  assert.deepEqual(eligibleRecipes(invalid,foods,prefs,false),[]);
  const vegan=approvedPantry({...prefs,dietary_restrictions:['vegan']});
  assert(!eligibleRecipes(recipeRows,foods.filter(f=>vegan.some(x=>x.id===f.id)),prefs,false).some(x=>x.slots.includes('breakfast')));
  const web=pool.map(r=>r.id===choiceDays[0][0][0]?{...r,origin:'web'}:r);
  const seen=[];
  const result=await chooseRecipeWeek(web,target,false,async options=>{seen.push(options.map(row=>row[0]));return {days:choiceDays};});
  assert.equal(result[0].meals[0].recipeId,choiceDays[0][0][0]);
  assert.equal(seen.length,3);
  assert(!seen[0].includes(choiceDays[0][0][0]));
  assert(seen.at(-1).includes(choiceDays[0][0][0]));
});

test('every visible rounded nutrient comes from exact grams; reject wrong ID, wrong preparation and missing carbs',()=>{
  const rice=pantry.find(a=>a.id===168878);
  const nutrient=(id,unitName,amount)=>({nutrient:{id,unitName},amount});
  const detail={fdcId:rice.id,description:'Rice, white, long-grain, regular, cooked',
    dataType:'SR Legacy',foodNutrients:[nutrient(1008,'kcal',130),nutrient(1003,'g',2.69),nutrient(1004,'g',.28),
      nutrient(1005,'g',28.17),nutrient(1087,'mg',10)]};
  const result=bindUsda(rice,detail,{canonical_candidates:{calcium_mg:{basis:'per_100g',unit:'mg',amount:10}}});
  assert.equal(result.per100.carbs,28.17);
  assert.equal(result.per100.fiber,null);
  assert.equal(result.snapshot.nutriments.calcium_100g,.01);
  for(const input of [{...detail,fdcId:141},{...detail,dataType:'Branded'},
    {...detail,description:'Rice, white, long-grain, raw'},
    {...detail,foodNutrients:detail.foodNutrients.filter(r=>r.nutrient.id!==1005)}]){
    assert.equal(bindUsda(rice,input,null),null);
  }
});

test('apply saved restrictions before providing choices; blank preferences leave a varied pantry',()=>{
  const base=approvedPantry(prefs);
  assert(base.length>20);
  const options=approvedPantry({...prefs,dietary_restrictions:['vegetarian','dairy-free','nut-free','gluten-free']},
    {exclusions:['I do not like bananas','arroz']});
  for(const f of options)assert(!f.tags.some(t=>['meat','fish','shellfish','tree nuts','dairy','wheat'].includes(t)));
  for(const id of [173944,168878,169704,171534,170894])assert(!options.some(o=>o.id===id));
  assert(approvedPantry({...prefs,dietary_restrictions:['vegan']}).some(o=>o.tags.includes('tofu')));
  assert(!approvedPantry({...prefs,dietary_restrictions:['halal']}).some(o=>o.tags.includes('meat')));
  assert.throws(()=>approvedPantry({...prefs,dietary_restrictions:['unknown allergy']}),/preferences_unavailable/);
});

test('real onboarding preference parser excludes common Puerto Rican and bilingual ingredient names',async()=>{
  const ts=(await import('typescript')).default;
  const dir='supabase/functions/ai-coach/';
  const compile=(name,replacements={})=>{
    let source=read(dir+name);
    for(const [relative,url] of Object.entries(replacements))source=source.replace(relative,url);
    const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
    return 'data:text/javascript;base64,'+Buffer.from(js).toString('base64');
  };
  const ingredients=compile('ingredient-constraints.ts');
  const constraints=compile('dietary-constraints.ts',{'./ingredient-constraints.ts':ingredients});
  const {savedFoodPreferences,savedMealConstraints}=await import(compile('saved-food-preferences.ts',{'./dietary-constraints.ts':constraints}));
  for(const disliked_foods of ['guineo, camarón','guineos; camarones','banana, shrimp','banano, gambas']){
    const saved=savedFoodPreferences({...prefs,disliked_foods,protein_preferences:['salmon']});
    const allowed=approvedPantry(saved,savedMealConstraints(saved));
    assert(!allowed.some(({id})=>id===173944||id===175180),disliked_foods);
    assert(allowed.some(({id})=>id===175168),'do not block all seafood for a shrimp dislike');
    assert(allowed.some(({id})=>id===171688),'do not block other fruits');
  }
  assert(approvedPantry(prefs).some(({id})=>id===173944));
  assert(approvedPantry(prefs).some(({id})=>id===175180));
});

test('all seven days pass calorie and P/C/F checks, ignore model calorie claims and sum from grams',()=>{
  const input=structuredClone(menus);input[0][0].calories=99999;
  const week=createWeek({days:input},foods,target);
  assert.equal(week.length,7);
  for(const day of week){
    assert(Math.abs(day.totals.kcal-2000)<150.1);
    assert(Math.abs(day.totals.protein-145)<17.5);
    assert(Math.abs(day.totals.carbs-220)<26.5);
    assert(Math.abs(day.totals.fat-58)<9.1);
    for(const meal of day.meals)for(const ingredient of meal.ingredients){
      const found=ref[ingredient.fdcId].per100;
      for(const k of ['kcal','protein','carbs','fat'])
        assert(Math.abs(ingredient[k]-found[k]*ingredient.grams/100)<=.00501);
    }
  }
  assert.throws(()=>createWeek({days:menus},foods,{...target,carbs_g:50}),/targets_not_matched/);
  const bad=structuredClone(menus);bad[0][0].items[0][0]=999999;
  assert.throws(()=>createWeek({days:bad},foods,target),/invalid_item/);
  assert.throws(()=>createWeek({days:menus.slice(0,6)},foods,target),/incomplete_week/);
});

test('locked week is never included in the free response; paid uses the same stored first meal and image',()=>{
  const row={preview_id:'id',plan:createWeek({days:menus},foods,target),photo:'photo-from-first-dish',
    started_at:'2026-12-15T00:00:00Z',goal_snapshot:target};
  const preview=publicPreview(row,false),paid=publicPreview(row,true);
  assert.deepEqual(Object.keys(preview).sort(),['id','lockedCount','meal','photo','unlocked']);
  assert.equal(preview.lockedCount,3);
  assert.deepEqual(preview.meal,paid.meal);
  assert.equal(preview.photo,paid.photo);
  assert.equal(paid.days.length,7);
});

test('onboarding can continue for free without generation or a purchase; paid resumes the same preview',()=>{
  const app=read('app/onboarding/complete.tsx'), screen=read('components/OnboardingWeeklyPlan.tsx'), edge=read('supabase/functions/generate-meal-plan/onboarding-preview/index.ts');
  const subs=read('app/subscription.tsx'),sql=read('supabase/migrations/20261215050416_onboarding_plan_previews.sql');
  assert.match(app,/step===10&&viewWeeklyPlan&&entry.owner&&onboarding.saved&&weeklyPreviewEnabled/);
  assert.match(app,/onFree=\{\(\)=>void handleSkipTrial\(\)\}/);
  assert.match(screen,/await unlock|void unlock\(current.current.id\)/);
  assert.match(screen,/p_request_id:preview.id/);
  assert.match(subs,/source==='onboarding_complete'&&params.fromWeeklyPlan==='1'/);
  assert.equal((subs.match(/returnToWeeklyPlan&&router.canGoBack\(\)/g)??[]).length,2);
  const unlock=edge.slice(edge.indexOf("if(action==='unlock'||"),edge.indexOf('const args=await readInputs'));
  assert.match(unlock,/eq\('user_id',owner\).eq\('preview_id',input.id\)/);
  assert(unlock.indexOf("if(access!=='active')")<unlock.indexOf('publicPreview(row,true)'));
  assert.doesNotMatch(unlock,/generateWeek|generatePhoto/);
  assert.match(edge,/if\(!photo\)throw Error\('photo_unavailable'\)/);
  assert.doesNotMatch(edge,/generatePhoto|flash-image/);
  assert.match(sql,/enable row level security/);
  assert.match(sql,/revoke all .* from public, anon, authenticated/);
  assert.match(sql,/references auth.users\(id\) on delete cascade/);
});

test('edge contract end to end: creates once, redacts meals, isolates users, unlocks same week after verified purchase',async()=>{
  const ts=(await import('typescript')).default;
  const planner=await import('../supabase/functions/generate-meal-plan/onboarding-preview/plan.mjs');
  const descriptions={
    167762:'Strawberries, raw',168483:'Sweet potato, cooked, baked',168878:'Rice, white, cooked',
    169704:'Rice, brown, cooked',169967:'Broccoli, cooked, boiled',170394:'Carrots, cooked, boiled',
    170567:'Nuts, almonds',170894:'Yogurt, Greek, plain, nonfat',171534:'Chicken, breast, grilled',
    171705:'Avocados, raw',171711:'Blueberries, raw',172689:'Bread, whole-wheat, toasted',
    173944:'Bananas, raw',175168:'Fish, salmon, Atlantic, farmed, cooked',
  };
  const usda=Object.entries(descriptions).map(([foodId,description])=>({
    fdcId:Number(foodId),description,dataType:'SR Legacy',
    foodNutrients:[[1008,'kcal','kcal'],[1003,'g','protein'],[1005,'g','carbs'],[1004,'g','fat'],[1079,'g','fiber']].map(([id,unitName,key])=>({nutrient:{id,unitName},amount:ref[Number(foodId)].per100[key]})),
  }));
  const rows=new Map();let premium=false,model=0,handler,modelInput;const receipts=new Map();
  let qaOnly='0', qaRecord=null, sandboxPaid=false;
  const entitlementCalls=[];
  const db={rpc:async()=>({data:qaRecord,error:null}),from(table){
    let write,insert=false; const filters=[];
    const eq=(k,v)=>{filters.push([k,v]);return q;};
    const q={eq,is:eq,select:()=>q,order:()=>q,limit:()=>q,update:v=>{write=v;return q;},insert:v=>{write=v;insert=true;return q;},
      async maybeSingle(){
        if(table==='onboarding_recipe_catalog_v1')return {data:recipeRows,error:null};
        if(table==='meal_plans')return {data:[...receipts.values()].find(r=>filters.every(([k,v])=>r[k]===v))??null,error:null};
        if(table==='users')return {data:{...prefs,onboarding_completed:true,disliked_foods:'do not use mango',protein_preferences:['chicken']},error:null};
        if(insert){
          if(rows.has(write.user_id))return {data:null,error:{code:'23505'}};
          rows.set(write.user_id,{...write});return {data:{...write},error:null};
        }
        const hit=[...rows.values()].find(r=>filters.every(([k,v])=>r[k]===v));
        if(hit&&write)Object.assign(hit,write);
        return {data:hit?{...hit}:null,error:null};
      },
      then(resolve,reject){return q.maybeSingle().then(resolve,reject);},
    };
    return q;
  }};
  const identity={auth:{getUser:async token=>({data:{user:token==='bad'?null:{id:token}}})}};
  const providers=async (url,init)=>{
    if(url.startsWith('https://api.nal.usda.gov')){
      const request=JSON.parse(init.body);
      assert(request.fdcIds.length<=15);
      return Response.json(usda.filter(f=>request.fdcIds.includes(f.fdcId)));
    }
    const body=JSON.parse(init.body);
    assert(!body.model.includes('image'));
    model++;modelInput=body;
    return Response.json({choices:[{message:{content:JSON.stringify({days:choiceDays})}}]});
  };
  const imports={
    'npm:@supabase/supabase-js@2.83.0':{createClient:(_url,key)=>key==='SUPABASE_ANON_KEY'?identity:db},
    '../../_shared/nutritionProvider.mjs':await import('../supabase/functions/_shared/nutritionProvider.mjs'),
    '../../_shared/nutrition-goal-snapshot.ts':{readNutritionGoalSnapshot:async()=>target},
    '../../ai-coach/saved-food-preferences.ts':{savedFoodPreferences:x=>x,savedMealConstraints:()=>({})},
    '../../common-premium-authority/rc-v2-adapter.mjs':{createRCV2Reader:()=>async({environment})=>{
      entitlementCalls.push(environment);
      return (environment==='SANDBOX'?sandboxPaid:premium)?
        {state:'active',providerValidUntil:Date.now()+100000}:{state:'inactive'};
    }},
    './plan.mjs':planner,
    '../../_shared/profile-food-preferences.mjs':await import('../supabase/functions/_shared/profile-food-preferences.mjs'),
    './recipes.mjs':await import('../supabase/functions/generate-meal-plan/onboarding-preview/recipes.mjs'),
  };
  const src=ts.transpileModule(read('supabase/functions/generate-meal-plan/onboarding-preview/index.ts'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const previewModule={};
  new Function('require','exports','Deno','fetch',src)(name=>imports[name],previewModule,{
    env:{get:x=>x==='ONBOARDING_PLAN_PREVIEW_ENABLED'?'1':x==='ONBOARDING_PLAN_PREVIEW_QA_ONLY'?qaOnly:x},
  },providers);
  handler=previewModule.handleOnboardingPreview;
  const send=async (actor,body)=>{
    const r=await handler(new Request('https://example.test/functions/v1/generate-meal-plan/onboarding-preview',{
      method:'POST',headers:{authorization:'Bearer '+actor},body:JSON.stringify(body)}));
    return {status:r.status,body:await r.json()};
  };
  assert.equal((await send('bad',{action:'preview',language:'en'})).status,401);
  assert.equal((await send('anna',{action:'preview',language:'en',owner:'mike'})).status,400);
  const first=await send('anna',{action:'preview',language:'en'});
  assert.equal(first.status,200);
  assert(!first.body.days);
  assert.match(first.body.meal.title,/Greek yogurt/);
  assert.match(modelInput.messages[1].content,/"catalog"/);
  assert.doesNotMatch(JSON.stringify(modelInput),/mango|anna/);
  // Missing production release configuration is sandbox-only, not public.
  qaOnly=undefined;
  assert.equal((await send('anna',{action:'unlock',id:first.body.id})).status,403);
  const qa={kind:'server_verified_test_account_registry',policyContext:'test_account',environment:'SANDBOX',actor:'anna',expiresAt:Date.now()+60_000};
  qaRecord={...qa,actor:'other'};
  assert.equal((await send('anna',{action:'unlock',id:first.body.id})).status,403);
  qaRecord=qa;
  premium=true;
  assert.equal((await send('anna',{action:'unlock',id:first.body.id})).status,403,'a production purchase is not a sandbox success');
  assert.deepEqual(entitlementCalls,['SANDBOX']);
  sandboxPaid=true;
  const permitted=await send('anna',{action:'unlock',id:first.body.id});
  assert.equal(permitted.status,200);
  assert.equal(permitted.body.id,first.body.id);
  qaOnly='0';qaRecord=null;premium=false;sandboxPaid=false;

  assert.equal((await send('anna',{action:'preview',language:'en'})).body.id,first.body.id);
  const body={action:'unlock',id:first.body.id};
  assert.equal((await send('mike',body)).status,404);
  assert.equal((await send('anna',body)).status,403);
  assert.deepEqual((await send('anna',{action:'pending'})).body,{id:null});
  assert.equal((await send('mike',{action:'reserve',id:first.body.id})).status,404);
  assert.equal((await send('anna',{action:'reserve',id:first.body.id})).body.id,first.body.id);
  assert.equal((await send('anna',{action:'pending'})).body.id,first.body.id);
  assert.deepEqual((await send('mike',{action:'pending'})).body,{id:null});
  assert.equal((await send('anna',{action:'resume'})).status,403);
  assert.equal((await send('anna',{action:'preview',language:'es'})).status,409);
  premium=true;
  assert.equal((await send('anna',{action:'resume'})).body.id,first.body.id);
  assert.equal((await send('mike',{action:'resume'})).status,404);
  const full=await send('anna',body);
  assert.equal(full.status,200);assert.equal(full.body.days.length,7);
  assert.deepEqual(full.body.meal,first.body.meal);
  assert.equal(full.body.photo,first.body.photo);
  assert.equal(model,1);assert.equal(first.body.photo,recipeRows[0].image_url);
  receipts.set(first.body.id,{id:first.body.id,user_id:'anna'});
  assert.deepEqual((await send('anna',{action:'pending'})).body,{id:null});
  assert.equal((await send('anna',{action:'resume'})).body.error,'preview_saved');
});


test('unavailable preview keeps Free and uses ordinary Premium checkout, never an unseen plan unlock',()=>{
  const app=read('app/onboarding/complete.tsx'), screen=read('components/OnboardingWeeklyPlan.tsx');
  assert.match(app,/onGenericUpgrade=\{flow=>handleStartTrial\(flow\)\}/);
  assert.match(app,/onUpgrade=\{flow=>handleStartTrial\(flow,true\)\}/);
  assert.match(screen,/offerGeneric=.*!preview\?\.unlocked&&\(problem\|\|photoFailed\)/);
  assert.match(screen,/if\(!preview\|\|!onUpgrade\|\|photoFailed/);
  assert.match(screen,/onLoad=\{\(\)=>markPhotoLoaded\(preview.id\)\}/);
  assert.match(screen,/onboarding_plan_unlock_clicked',preview.id,flow.flowId/);
});


test('both Planning tabs can recover after a cold start without offering another purchase',()=>{
  const entry=read('components/ResumeOnboardingPlanCard.tsx');
  const preview=read('components/OnboardingWeeklyPlan.tsx');
  for(const os of ['ios','android']){
    const tab=read('app/(tabs)/(home)/index.'+os+'.tsx');
    assert.match(tab,/ResumeOnboardingPlanCard owner=\{planning.owner\}/);
  }
  assert.match(entry,/body:\{action:'pending'\}/);
  assert.match(entry,/onFree=\{close\} resumeOnly/);
  assert.doesNotMatch(entry,/onUpgrade|onGenericUpgrade/);
  assert(preview.indexOf("action:'reserve'")<preview.indexOf('await onUpgrade(flow)'));
  assert.match(preview,/resumeOnly\?\{action:'resume'\}/);
});


test('reject patty-only measurements and deduplicate web variants without rewriting a recipe',()=>{
 const r=recipeRows[0];
 const mismatched={...r,evidence:{...r.evidence,photoOnlyOrUnmeasuredComponentKeys:['bun','pepper-spread']}};
 assert.deepEqual(eligibleRecipes([mismatched],foods,prefs,false),[]);
 const inconsistent={...r,evidence:{...r.evidence,includedComponentKeys:[...r.evidence.includedComponentKeys,'bun']}};
 assert.deepEqual(eligibleRecipes([inconsistent],foods,prefs,false),[]);
 const wrongImage={...r,image_url:'https://test.invalid/other.jpg'};
 assert.deepEqual(eligibleRecipes([wrongImage],foods,prefs,false),[]);
 const dup={...r,recipe_id:'aaaa0000-0000-4000-8000-999999999999',origin:'web',source_url:r.source_url+'/?utm_source=noise#notes'};
 assert.equal(canonicalRecipeUrl(dup.source_url),r.canonical_source_url);
 assert.deepEqual(eligibleRecipes([dup,r],foods,prefs,false).map(a=>a.id),[r.recipe_id]);
 assert.equal(canonicalRecipeUrl('https://test.invalid/recipes?id=42&fbclid=xyz'),'https://test.invalid/recipes?id=42');
});


test('a measured peanut butter recipe qualifies before applying Nut-Free or a saved Spanish exclusion',()=>{
  const cinnamon=pantry.find(x=>x.id===171320);
  const peanut=pantry.find(x=>x.id===172470);
  const nc=(nutrient,unitName,amount)=>({nutrient:{id:nutrient,unitName},amount});
  const verified=(entry,description,[k,p,c,f])=>bindUsda(entry,{
    fdcId:entry.id,dataType:'SR Legacy',description,
    foodNutrients:[nc(1008,'kcal',k),nc(1003,'g',p),nc(1005,'g',c),nc(1004,'g',f)]
  },null);
  const photoTest=structuredClone(recipeRows[0]);
  photoTest.ingredients=[
    {fdcId:172182,grams:113,componentKey:'cheese'},
    {fdcId:171688,grams:91,componentKey:'apple'},
    {fdcId:172470,grams:16,componentKey:'peanut-butter'},
    {fdcId:171320,grams:0.325,componentKey:'cinnamon'}
  ];
  photoTest.evidence.includedComponentKeys=photoTest.ingredients.map(i=>i.componentKey);
  const butter=verified(peanut,'Peanut butter, smooth style, without salt',[598,22.2,22.3,51.4]);
  const spice=verified(cinnamon,'Spices, cinnamon, ground',[247,3.99,80.6,1.24]);
  assert(butter && spice);
  assert.equal(verified(peanut,'Peanut butter, smooth style, with salt',[598,22.2,22.3,51.4]),null);
  const cottage=verified(pantry.find(x=>x.id===172182),'Cheese, cottage, lowfat, 2% milkfat',[81,10.45,4.76,2.27]);
  assert(cottage);
  const detail=[...foods,cottage,butter,spice];
  const candidates=(saved,constraints={})=>{
    const ids=new Set(approvedPantry(saved,constraints).map(food=>food.id));
    return eligibleRecipes([photoTest],detail.filter(x=>ids.has(x.id)),saved,false);
  };
  assert.equal(candidates(prefs).length,1);
  assert.equal(candidates({...prefs,dietary_restrictions:['nut-free']}).length,0);
  for(const name of ['cacahuate','maní','peanuts']){
    assert.equal(candidates(prefs,{exclusions:[name]}).length,0);
  }
});

test('canonical sources dedupe link noise but keep different cookbook recipe pages',()=>{
  assert.equal(canonicalRecipeUrl('https://example.com/recipes.pdf?utm_source=copy#PAGE=065&zoom=80'),'https://example.com/recipes.pdf#page=65');
  assert.notEqual(canonicalRecipeUrl('https://example.com/recipes.pdf#page=65'),canonicalRecipeUrl('https://example.com/recipes.pdf#page=66'));
  assert.equal(canonicalRecipeUrl('https://example.com/recipes.pdf#zoom=80'),'https://example.com/recipes.pdf');
  assert.equal(canonicalRecipeUrl('https://example.com/recipe#page=65'),'https://example.com/recipe');
});

test('the dry quinoa amount uses dry USDA data and refuses cooked or unlabelled bindings',()=>{
  const mockUsda=(id,description,values)=>bindUsda(pantry.find(x=>x.id===id),{
    fdcId:id,description,dataType:'SR Legacy',foodNutrients:values.map((amount,i)=>({
      nutrient:{id:[1008,1003,1005,1004][i],unitName:i?'g':'kcal'},amount,
    })),
  },null);
  const dry=mockUsda(168874,'Quinoa, uncooked',[368,14.1,64.2,6.07]);
  const cooked=mockUsda(168917,'Quinoa, cooked',[120,4.4,21.3,1.92]);
  assert(dry && cooked);
  assert.equal(mockUsda(168917,'Quinoa, uncooked',[368,14.1,64.2,6.07]),null);
  const row=structuredClone(recipeRows[0]);
  row.evidence.includedComponentKeys=['quinoa'];
  const candidate=(fdcId,amountBasis)=>eligibleRecipes([{
    ...row,ingredients:[{fdcId,grams:80,componentKey:'quinoa',amountBasis}],
  }],[dry,cooked],prefs,false);
  assert.equal(candidate(168874,'dry')[0].perServing.kcal,294.4);
  assert.equal(candidate(168917,'cooked')[0].perServing.kcal,96);
  assert.equal(candidate(168917,'dry').length,0);
  assert.equal(candidate(168874,'cooked').length,0);
  assert.equal(candidate(168874,undefined).length,0);
});


test('a structurally impossible week cannot make a model request',async()=>{
 const withSlots=(id,...slots)=>({id,slots,origin:'library'});
 const shared=[
  withSlots('breakfast','breakfast'),withSlots('one-main','lunch','dinner'),withSlots('snack','snack'),
 ];
 assert.equal(hasMinimumRecipeWeek(shared),false);
 let calls=0;
 await assert.rejects(chooseRecipeWeek(shared,{},false,async()=>{calls++;}),/verified_plan_unavailable/);
 assert.equal(calls,0);
 const unique=[...shared,withSlots('dinner','dinner')];
 assert.equal(hasMinimumRecipeWeek(unique),false);
 assert.equal(hasMinimumRecipeWeek([...unique,withSlots('b2','breakfast'),withSlots('b3','breakfast')]),true);
});

test('measured roasted breast is distinct from grilled and requires cooked grams',()=>{
 const roasted=pantry.find(x=>x.id===171477);
 assert.equal(roasted.requiredAmountBasis,'cooked');
 assert.ok(roasted.pattern.test('chicken, broilers or fryers, breast, meat only, cooked, roasted'));
 assert.equal(roasted.pattern.test('chicken, broilers or fryers, breast, meat only, cooked, grilled'),false);
 assert.equal(approvedPantry({dietary_restrictions:['Vegetarian']}).some(x=>x.id===171477),false);
});


test('porridge ingredients only bind their measured form; table salt and water keep real zero and sodium',()=>{
 const asDetail=(fdcId,description,list)=>({fdcId,description,dataType:'SR Legacy',
   foodNutrients:list.map(([id,unitName,amount])=>({nutrient:{id,unitName},amount}))});
 const item=id=>pantry.find(x=>x.id===id);
 const dry=asDetail(173904,'Cereals, oats, regular and quick, not fortified, dry',[[1008,'kcal',379],[1003,'g',13.15],[1004,'g',6.52],[1005,'g',67.7],[1079,'g',10.1]]);
 const berries=asDetail(173950,'Blueberries, frozen, unsweetened (Includes foods for USDA’s Food Distribution Program)',
   [[1008,'kcal',51],[1003,'g',.42],[1004,'g',.64],[1005,'g',12.17],[1079,'g',2.7]]);
 assert.equal(bindUsda(item(173904),dry).requiredAmountBasis,'dry');
 assert.equal(bindUsda(item(173950),berries).requiredAmountBasis,'frozen');
 assert.equal(bindUsda(item(173950),{...berries,description:'Blueberries, frozen, sweetened'}),null);
 assert.equal(approvedPantry({...prefs,dietary_restrictions:['gluten-free']}).some(x=>x.id===173904),false);
 const zero=[[1008,'kcal',0],[1003,'g',0],[1004,'g',0],[1005,'g',0],[1079,'g',0]];
 const salt=asDetail(173468,'Salt, table',[...zero,[1093,'mg',38758]]);
 const water=asDetail(173647,'Beverages, water, tap, drinking',[...zero,[1093,'mg',4]]);
 assert.equal(bindUsda(item(173468),salt).snapshot.nutriments.sodium_100g,38.758);
 assert.equal(bindUsda(item(173647),water).snapshot.nutriments.sodium_100g,.004);
 assert.equal(bindUsda(item(173468),{...salt,foodNutrients:salt.foodNutrients.slice(1)}),null);
 assert.equal(bindUsda(item(173468),{...salt,foodNutrients:salt.foodNutrients.slice(0,-1)}),null);
 assert.equal(bindUsda(item(173904),{...dry,foodNutrients:salt.foodNutrients}),null);
});
