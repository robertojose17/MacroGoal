const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const ts=require('typescript');
const React=require('react');

const read=path=>fs.readFileSync(path,'utf8');
function loadTs(file,resolve) {
  const output=ts.transpileModule(read(file),{compilerOptions:{
    module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.React, esModuleInterop:true,
  }}).outputText;
  const mod={exports:{}};
  new Function('require','module','exports',output)(resolve,mod,mod.exports);
  return mod.exports;
}
const rn={Platform:{OS:'web'},StyleSheet:{create:x=>x},Text:'Text',TouchableOpacity:'TouchableOpacity'};
const {colors}=loadTs('styles/commonStyles.ts',name=>{
  assert.equal(name,'react-native');return rn;
});
const {planningSurfacePalette}=loadTs('utils/planningSurfaceTheme.ts',name=>{
  assert.equal(name,'@/styles/commonStyles');return {colors};
});
const {default:Chip}=loadTs('components/FoodPreferenceChip.tsx',name=>{
  if(name==='react')return React;
  assert.equal(name,'react-native');return rn;
});

test('English and Spanish selection is visible and exposes checkbox state without relying on color',()=>{
 for(const label of ['Air Fryer','Freidora de aire']){
  for(const dark of [false,true]){
   let presses=0;
   const palette=planningSurfacePalette(dark);
   const p={label,palette,onPress:()=>presses++};
   const checked=Chip({...p,selected:true}).props;
   assert.equal(checked.accessibilityRole,'checkbox');
   assert.equal(checked.accessibilityLabel,label);
   assert.deepEqual(checked.accessibilityState,{checked:true,disabled:false});
   assert.equal(checked["aria-checked"],true);
   assert.deepEqual(checked.children.props.children,['✓ ',label]);
   assert.equal(checked.children.props.style[1].color,palette.action);
   assert.equal(checked.style[1].backgroundColor,palette.selected);
   assert.equal(checked.style[0].minHeight,44);
   checked.onPress();
   assert.equal(presses,1);
   const clear=Chip({...p,selected:false}).props;
   assert.equal(clear.accessibilityState.checked,false);
   assert.equal(clear.children.props.style[1].color,palette.text);
  }
 }
});
test('incompatible proteins remain readable, unchecked and cannot emit a press',()=>{
 const palette=planningSurfacePalette(false);
 for(const label of ['Chicken','Pollo','Fish','Pescado']){
  const el=Chip({label,selected:true,disabled:true,palette,onPress:()=>assert.fail('blocked press')}).props;
  assert.equal(el.disabled,true);
  assert.deepEqual(el.accessibilityState,{checked:false,disabled:true});
  assert.equal(el["aria-disabled"],true);
  assert.equal(el.onPress,undefined);
  assert.equal(el.children.props.style[1].color,palette.secondaryText);
  assert.equal(el.style[2].borderStyle,'dashed');
 }
});
test('Onboarding and iOS, Android and web Settings use the same component for all three food preference groups',()=>{
 for(const file of ['app/onboarding/complete.tsx','app/settings.tsx','app/settings.ios.tsx','app/settings.android.tsx']){
  const src=read(file);
  const entries=src.match(/<FoodPreferenceChip[^>]+(?=onPress)/g)??[];
  assert.equal(entries.length,3,file);
  assert.equal(entries.filter(x=>x.includes('disabled={disabled}')).length,1,file);
  for(const entry of entries) assert.match(entry,/palette=\{(?:preferencePalette|palette)\}/,file);
  if(file.startsWith('app/settings')){
   assert.match(src,/foodPrefsSaveButton, \{ backgroundColor: preferencePalette.action \}/,file);
   assert.match(src,/foodPrefsSaveButtonText,\{color:preferencePalette.onAction\}/,file);
  }
 }
});

test('Space toggles a web checkbox once without scrolling or enabling a blocked option',()=>{
 const palette=planningSurfacePalette(false);
 let toggles=0,stops=0,defaults=0;
 const attrs={label:'Air Fryer',selected:false,palette,onPress:()=>toggles++};
 const event={key:' ',repeat:false,preventDefault:()=>defaults++,stopPropagation:()=>stops++};
 const {onKeyDownCapture}=Chip(attrs).props;
 onKeyDownCapture(event);
 onKeyDownCapture({...event,repeat:true});
 onKeyDownCapture({...event,key:'Enter'});
 Chip({...attrs,disabled:true}).props.onKeyDownCapture(event);
 assert.equal(toggles,1);
 assert.equal(defaults,3);
 assert.equal(stops,3);
});
