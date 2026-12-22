const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const ts=require('typescript');
const read=file=>fs.readFileSync(file,'utf8');
function loadTs(path,resolve){
  const source=ts.transpileModule(read(path),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
  const out={};
  new Function('exports','require',source)(out,resolve);
  return out;
}
const colorModule=loadTs('styles/commonStyles.ts',name=>{
  assert.equal(name,'react-native');return {StyleSheet:{create:styles=>styles}};
});
const {planningSurfacePalette}=loadTs('utils/planningSurfaceTheme.ts',name=>{
  assert.equal(name,'@/styles/commonStyles');return colorModule;
});
const {onboardingSurfacePalette,usesNativeOnboarding}=loadTs('utils/onboardingSurfaceTheme.ts',name=>{
  assert.equal(name,'./planningSurfaceTheme');return {planningSurfacePalette};
});
test('Android and iOS share the black/green onboarding palette and web keeps its existing themes',()=>{
  for(const dark of [false,true]){
    assert.equal(usesNativeOnboarding('android'),true);
    assert.equal(usesNativeOnboarding('ios'),true);
    assert.equal(usesNativeOnboarding('web'),false);
    assert.deepEqual(onboardingSurfacePalette('android',dark),onboardingSurfacePalette('ios',dark));
    assert.equal(onboardingSurfacePalette('android',dark).background,'#0A0A0A');
    assert.deepEqual(onboardingSurfacePalette('web',dark),planningSurfacePalette(dark));
  }
});
function luminance(hex){
  assert.match(hex,/^#[a-f0-9]{6}$/i);
  const rgb=hex.slice(1).match(/../g).map(x=>parseInt(x,16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);
  return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;
}
function contrast(a,b){
  const A=luminance(a),B=luminance(b);
  return (Math.max(A,B)+.05)/(Math.min(A,B)+.05);
}
test('Planning surface text, button text and action links meet 4.5:1 on both palette variants',()=>{
  for(const dark of [false,true]){
    const p=planningSurfacePalette(dark);
    assert.equal(p.background,dark?colorModule.colors.backgroundDark:colorModule.colors.background);
    assert.equal(p.card,dark?colorModule.colors.cardDark:colorModule.colors.card);
    for(const surface of [p.background,p.card]){
      for(const label of [p.text,p.secondaryText,p.action])assert.ok(contrast(label,surface)>=4.5);
    }
    assert.ok(contrast(p.onAction,p.action)>=4.5);
  }
});
test('final native onboarding and the plan share one palette and accept the first tap with keyboard open',()=>{
  const src=read('app/onboarding/complete.tsx');
  const step=src.slice(src.indexOf('function Step10('),src.indexOf('// ─── STYLES'));
  assert.match(src,/const \{palette:finalPalette,styles\} = useOnboardingTheme\(\)/);
  const offer=read('components/OnboardingPlanOffer.tsx');
  assert.match(src,/<OnboardingPlanOffer[\s\S]*?palette=\{finalPalette\}/);
  assert.match(offer,/nativeOnboarding \? onboardingPalette : legacyPalette/);
  assert.match(step,/!\(usesNativeOnboarding\(Platform.OS\) && onViewPlan\)/);
  assert.match(offer,/<PremiumCheckpointScrollView[^>]*keyboardShouldPersistTaps="handled"/);
  assert.match(offer,/<OnboardingReviewedPreview [^>]*palette=\{palette\}/);
  assert.match(offer,/reviewed.preview.owner === owner/);
  assert.match(offer,/onPress=\{onManual\}/);
  for(const name of ['OnboardingReviewedPreview','OnboardingFoodExclusionRecovery','ReviewedPlanSetupGate']){
    const file=read('components/'+name+'.tsx');
    assert.match(file,/palette\.(?:text|action)/);
    assert.doesNotMatch(file,/color:\s*['"]#[0-9a-f]{3,6}['"]/i);
  }
  const recovery=read('components/OnboardingFoodExclusionRecovery.tsx');
  assert.match(recovery,/accessibilityRole="button" disabled=\{busy\}[^>]*onPress=\{save\}/);
  assert.match(recovery,/minHeight:44/);
});
test('all questionnaire steps and the shared date picker use onboarding tokens and preserve the photo-overlay copy',()=>{
  const src=read('app/onboarding/complete.tsx');
  for(let n=0;n<=10;n++){
    const start=src.indexOf(`function Step${n}(`);
    const end=src.indexOf('\n}',src.indexOf('useOnboardingTheme()',start));
    assert.ok(start>=0&&end>start&&src.slice(start,end).includes('useOnboardingTheme()'));
  }
  assert.match(src,/root: \{\s*flex: 1,\s*backgroundColor: palette.background/);
  assert.match(src,/primaryBtnText: \{\s*color: palette.onAction/);
  assert.match(src,/step0Headline: \{[\s\S]*?color: '#FFFFFF'/);
  assert.doesNotMatch(src,/#4CAF50|#0A0A0A|placeholderTextColor="rgba/);
  const birth=read('components/OnboardingBirthCalendar.tsx');
  assert.match(birth,/calendarBackground:palette.background/);
  assert.match(birth,/dayTextColor:palette.text/);
  assert.match(birth,/selectedDayTextColor:palette.onAction/);
  for(const dark of [false,true]){
    const p=planningSurfacePalette(dark);
    for(const surface of [p.background,p.card,p.selected]){
      for(const text of [p.text,p.secondaryText,p.action,p.error])
        assert.ok(contrast(text,surface)>=4.5,`Unreadable ${text} on ${surface}`);
    }
  }
});
