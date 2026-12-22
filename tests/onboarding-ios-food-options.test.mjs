import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import * as optionsModule from '../utils/onboardingFoodOptions.mjs';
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
test('Native Step 8 and recovery use a controlled dropdown; web retains text input',()=>{
 const src=readFileSync('app/onboarding/complete.tsx','utf8');
 const section=src.slice(src.indexOf('function Step8('),src.indexOf('function Step9('));
 const choose=readFileSync('components/OnboardingFoodExclusionChoices.tsx','utf8');
 assert.match(section,/usesNativeOnboarding\(Platform.OS\) \? <OnboardingFoodExclusionChoices [^>]*\/> : <TextInput/);
 const recovery=readFileSync('components/OnboardingFoodExclusionRecovery.tsx','utf8');
 assert.match(recovery,/usesNativeOnboarding\(Platform.OS\)[\s\S]*?\? <OnboardingFoodExclusionChoices [^>]*\/>[\s\S]*?: <TextInput/);
 assert.doesNotMatch(choose,/TextInput|onChangeText/);
 assert.match(choose,/No exclusions/);
 assert.match(choose,/onChange\(''\)/);
 assert.match(choose,/does not guarantee allergy safety or rule out cross-contact/);
});

test('dropdown starts closed, exposes grouped multiselect, keeps selections on Done and supports explicit clearing',()=>{
 const require=createRequire(import.meta.url);
 const ts=require('typescript');
 const path='components/OnboardingFoodExclusionChoices.tsx';
 const compiled=ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{
   module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});
 assert.deepEqual(compiled.diagnostics,[]);
 let cursor=0,value='';
 const hooks=[];
 const set=(prior,next)=>typeof next==='function'?next(prior):next;
 const jsx=(tag,props)=>({tag,props});
 const mocks={'react':{useState:initial=>{
   const index=cursor++;
   if(!(index in hooks))hooks[index]=initial;
   return [hooks[index],next=>{hooks[index]=set(hooks[index],next);}];
 }},'react-native':{Pressable:'Button',View:'View',Text:'Text'},'react/jsx-runtime':{jsx,jsxs:jsx},
 '@/components/FoodPreferenceChip':{default:'Chip'},
 '@/utils/onboardingFoodOptions.mjs':optionsModule};
 const exports={};
 new Function('require','exports',compiled.outputText)(name=>mocks[name],exports);
 const nodes=e=>!e||typeof e==='boolean'?[]:Array.isArray(e)?e.flatMap(nodes):typeof e==='string'?[e]:[e,...nodes(e.props?.children)];
 const output=()=>{cursor=0;return nodes(exports.default({value,onChange:next=>{value=set(value,next);},es:false,palette:{}}));};
 const button=(items,label)=>items.find(n=>n.tag==='Button'&&(n.props.accessibilityLabel?.includes(label)||nodes(n.props.children).includes(label)));
 const chip=(items,label)=>items.find(n=>n.tag==='Chip'&&n.props.label===label);
 let items=output();
 assert.equal(button(items,'No exclusions').props.accessibilityState.expanded,false);
 assert.equal(button(items,'Meat, fish and eggs'),undefined);
 button(items,'No exclusions').props.onPress();
 items=output();
 assert.equal(button(items,'No exclusions').props.accessibilityState.expanded,true);
 button(items,'Meat, fish and eggs').props.onPress();
 chip(output(),'Eggs').props.onPress();
 chip(output(),'Chicken').props.onPress();
 assert.deepEqual(readOnboardingFoodSelection(value).keys,['chicken','egg']);
 assert.equal(chip(output(),'Eggs').props.selected,true);
 button(output(),'Done').props.onPress();
 assert.equal(button(output(),'2 exclusions').props.accessibilityState.expanded,false);
 assert.equal(chip(output(),'Eggs'),undefined);
 button(output(),'2 exclusions').props.onPress();
 chip(output(),'No exclusions').props.onPress();
 assert.equal(value,'');
 value='invalid legacy input';
 assert.equal(chip(output(),'Eggs'),undefined);
 chip(output(),'No exclusions').props.onPress();
 assert.equal(value,'');
});
