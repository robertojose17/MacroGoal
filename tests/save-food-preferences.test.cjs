const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const ts=require('typescript');
const load=(file,resolve)=>{
 const mod={exports:{}};
 const result=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}});
 new Function('require','module','exports',result.outputText)(resolve,mod,mod.exports);
 return mod.exports;
};
const sample={dietary_restrictions:['Vegetarian'],protein_preferences:['Chicken','Salmon','Eggs','Tofu'],
 recipe_styles:['easy-recipes'],disliked_foods:' cebolla '};
const compatibility=load('utils/mealPreferenceCompatibility.ts',()=>assert.fail());
function harness({before='me',after='me',receipt={data:{id:'me'}},allow=true}={}){
 const calls=[];
 const supabase={
  auth:{getUser:async()=>{
   const owner=calls.includes('before')?after:before;
   calls.push(calls.includes('before')?'after':'before');
   return {data:{user:owner?{id:owner}:null}};
  }},
  from(table){
   assert.equal(table,'users');
   return {update(value){
    calls.push({value});
    return {eq(column,id){
     assert.equal(column,'id');assert.equal(id,'me');return {select(columns){
      assert.equal(columns,'id');return {maybeSingle:async()=>receipt};
     }};
    }};
   }};
  }
 };
 const {saveFoodPreferences}=load('utils/saveFoodPreferences.ts',name=>{
  if(name==='@/lib/supabase/client')return {supabase};
  if(name==='./foodExclusionInput')return {checkFoodExclusions:value=>({ok:allow,text:value.trim(),keys:value.trim()==='soya'?['soy']:['onion']})};
  assert.equal(name,'./mealPreferenceCompatibility');return compatibility;
 });
 return {calls,saveFoodPreferences};
}

test('Settings prunes incompatible stale options and preserves valid style IDs in an owner-confirmed save',async()=>{
 const h=harness();
 await h.saveFoodPreferences('me',sample);
 assert.equal(h.calls[0],'before');assert.equal(h.calls[2],'after');
 assert.deepEqual(h.calls[1].value.protein_preferences,['Eggs','Tofu']);
 assert.deepEqual(h.calls[1].value.recipe_styles,sample.recipe_styles);
 assert.equal(h.calls[1].value.disliked_foods,'cebolla');
 assert.notStrictEqual(h.calls[1].value.recipe_styles,sample.recipe_styles);
 const changed=harness();
 await changed.saveFoodPreferences('me',{...sample,recipe_styles:['air-fryer','one-pan-meals'],disliked_foods:'soya'});
 assert.deepEqual(changed.calls[1].value.recipe_styles,[]);
 assert.deepEqual(changed.calls[1].value.protein_preferences,['Eggs']);
});

test('no write on invalid/changed owner, no success on a missing or wrong receipt',async()=>{
 const invalid=harness({allow:false});
 await assert.rejects(invalid.saveFoodPreferences('me',sample),/invalid_food_exclusions/);
 assert.deepEqual(invalid.calls,[]);
 for(const owner of [null,'other']){
  const changed=harness({before:owner});
  await assert.rejects(changed.saveFoodPreferences('me',sample),/food_preferences_owner_changed/);
  assert.deepEqual(changed.calls,['before']);
 }
 for(const receipt of [{data:null},{data:{id:'other'}},{data:{id:'me'},error:{}}]){
  const missing=harness({receipt});
  await assert.rejects(missing.saveFoodPreferences('me',sample),/food_preferences_save_unverified/);
  assert.equal(missing.calls.length,2);
 }
 const switched=harness({after:'other'});
 await assert.rejects(switched.saveFoodPreferences('me',sample),/food_preferences_owner_changed/);
});

test('all Settings entries keep the modal open until the confirmed save and serialize rapid retry',()=>{
 for(const file of ['app/settings.tsx','app/settings.ios.tsx','app/settings.android.tsx']){
  const src=fs.readFileSync(file,'utf8');
  const block=src.slice(src.indexOf('  const saveFoodPrefs ='),src.indexOf('  const toggleDietaryRestriction'));
  assert.match(block,/if \([^\n]+foodPrefsWriteInFlight.current\) return;/,file);
  assert.match(block,/foodPrefsWriteInFlight.current = true;[\s\S]+await saveFoodPreferences\(user.id,\{\.\.\.foodPrefs,recipe_styles:styleToSave\}\);\s+setShowFoodPrefsModal\(false\);/,file);
  assert.match(block,/finally \{\s+foodPrefsWriteInFlight.current = false;/,file);
  assert.doesNotMatch(block,/console\.(?:log|error)/,file);
 }
});

test('healthy Settings save omits selected style on unknown or ineligible; explicit clear still writes',async()=>{
 const kept=['meal-prep'];
 for (const check of [null, {availableStyles:[]}, {availableStyles:['easy-recipes']}]) {
  const h=harness();
  const style=compatibility.recipeStyleForSave(kept,check?.availableStyles??[]);
  assert.equal(style,undefined);
  await h.saveFoodPreferences('me',{...sample,recipe_styles:style});
  assert.equal(Object.hasOwn(h.calls[1].value,'recipe_styles'),false);
  assert.deepEqual(h.calls[1].value.protein_preferences,['Eggs','Tofu']);
 }
 for(const choice of [[],kept]){
  const h=harness();
  await h.saveFoodPreferences('me',{...sample,recipe_styles:compatibility.recipeStyleForSave(choice,kept)});
  assert.deepEqual(h.calls[1].value.recipe_styles,choice);
 }
});
test('Onboarding neither clears nor saves a draft style on a failed probe; offers explicit clear or retry',()=>{
 const src=fs.readFileSync('app/onboarding/complete.tsx','utf8');
 assert.match(src,/const styleToSave=recipeStyleForSave\(recipeStyles,styleEligibility.availableStyles\)/);
 assert.match(src,/if \(styleToSave===undefined\) return;[\s\S]+recipe_styles:styleToSave/);
 assert.match(src,/if\(styleToSave!==undefined\) goNext\(\)/);
 assert.match(src,/onPress=\{\(\)=>setRecipeStyle\(null\)\}/);
 assert.match(src,/styleEligibility.retry:undefined/);
});
