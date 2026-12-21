import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {onboardingFoodGroups,readOnboardingFoodSelection,toggleOnboardingFoodSelection,maxOnboardingExclusions} from '../utils/onboardingFoodOptions.mjs';
import {checkFoodExclusions,foodKeys} from '../supabase/functions/generate-meal-plan/onboarding-preview/food-exclusions.mjs';
const options=onboardingFoodGroups.flatMap(group=>group.options);
test('each visible label has a unique canonical supported wire value; supported older values remain selectable',()=>{
 assert.equal(options.length,new Set(options.map(([key])=>key)).size);
 assert.deepEqual(new Set(options.map(([key])=>key)),foodKeys);
 for(const [key,en,es] of options){
  assert.ok(en&&es);
  assert.deepEqual(checkFoodExclusions(toggleOnboardingFoodSelection('',key)).keys,[key]);
 }
});
test('decoding and toggling preserve other existing exclusions; None is explicitly empty',()=>{
 assert.deepEqual(readOnboardingFoodSelection('aji raro'),{valid:false,keys:[]});
 assert.deepEqual(readOnboardingFoodSelection('cebollas; maní'),{valid:true,keys:['onion','peanut']});
 assert.deepEqual(readOnboardingFoodSelection(toggleOnboardingFoodSelection('cebollas; maní','egg')).keys,['egg','onion','peanut']);
 assert.deepEqual(readOnboardingFoodSelection(toggleOnboardingFoodSelection('cebollas; maní','onion')).keys,['peanut']);
 assert.equal(toggleOnboardingFoodSelection('invalid stored value','egg'),'invalid stored value');
 assert.equal(toggleOnboardingFoodSelection('egg','egg,garlic'),'egg');
 assert.deepEqual(readOnboardingFoodSelection(''),{valid:true,keys:[]});
});
test('planner never emits selections beyond the supported 12 limit',()=>{
 let text='';
 for(const [key] of options.slice(0,maxOnboardingExclusions))text=toggleOnboardingFoodSelection(text,key);
 assert.equal(readOnboardingFoodSelection(text).keys.length,maxOnboardingExclusions);
 assert.equal(toggleOnboardingFoodSelection(text,options[maxOnboardingExclusions][0]),text);
 assert.equal(readOnboardingFoodSelection(toggleOnboardingFoodSelection(text,options[0][0])).keys.length,maxOnboardingExclusions-1);
});
test('iOS Step 8 uses chips only, with explicit empty option and allergy scope copy',()=>{
 const src=readFileSync('app/onboarding/complete.tsx','utf8');
 const section=src.slice(src.indexOf('function Step8('),src.indexOf('function Step9('));
 const choose=readFileSync('components/OnboardingFoodExclusionChoices.tsx','utf8');
 assert.match(section,/Platform.OS==='ios' \? <OnboardingFoodExclusionChoices [^>]*\/> : <TextInput/);
 assert.doesNotMatch(choose,/TextInput|onChangeText/);
 assert.match(choose,/No exclusions/);
 assert.match(choose,/onChange\(''\)/);
 assert.match(choose,/does not guarantee allergy safety or rule out cross-contact/);
});
