const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const app = readFileSync('app/onboarding/complete.tsx','utf8');
const offer = readFileSync('components/OnboardingPlanOffer.tsx','utf8');
const preview = readFileSync('components/OnboardingReviewedPreview.tsx','utf8');
const breakfast = readFileSync('components/OnboardingBreakfastTeaser.tsx','utf8');
test('the timeline is a separate screen and its CTA opens only the next step', () => {
  const timeline = app.slice(app.indexOf('function Step10('),app.indexOf('// ─── STYLES'));
  assert.doesNotMatch(timeline,/OnboardingReviewedPreview|Unlock my plan/);
  assert.match(timeline,/onPress=\{onViewPlan\}/);
  assert.match(app,/onViewPlan=\{(?:reviewedOnboarding|onboardingReviewedEnabled) \? goNext : undefined\}/);
  assert.match(app,/step === 11 && <OnboardingPlanOffer/);
});
test('one thumbnail, three fixed locked rows and no locked recipe content', () => {
  assert.equal([...preview.matchAll(/<Image\s/g)].length,1);
  assert.match(preview,/<Image[\s\S]{0,170}width:60,height:60/);
  assert.match(preview,/\['Lunch','Dinner','Snack'\]/);
  assert.doesNotMatch(preview,/preview\.(meals|lockedMeals)|width:'100%'/);
  assert.doesNotMatch(preview+breakfast,/Illustrative image|Imagen ilustrativa|See my breakfast|Ver mi desayuno/);
});
test('preview remains the same on back and the full plan CTA uses its id', () => {
  assert.match(app,/onboarding\.saved\s*&&\s*step\s*>=\s*10/);
  assert.match(app,/onBack=\{\(\) => goToStep\(10\)\}/);
  assert.match(app,/reviewedPlanningRoute\(preview\.id\)/);
  assert.match(app,/reviewedPreview:\s*preview\.id/);
  assert.match(offer,/Unlock my plan/);
  assert.match(offer,/reviewed.preview.owner === owner/);
});
const ts = require('typescript');
function load(file, mocks) {
  const compiled = ts.transpileModule(readFileSync(file,'utf8'), {
    compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022},
    reportDiagnostics:true,
  });
  assert.deepEqual(compiled.diagnostics, []);
  const exports={};
  new Function('require','exports',compiled.outputText)(name => {
    if (!(name in mocks)) throw Error('Unexpected import: '+name);
    return mocks[name];
  },exports);
  return exports;
}
test('rendered offer exposes only the real breakfast and gates all actions', () => {
  const r={jsx:(tag, props)=>({tag,props}),jsxs:(tag,props)=>({tag,props})};
  const rn={View:'View', Image:'Image', Text:'Text', TouchableOpacity:'Button', ActivityIndicator:'Spinner',
    Pressable:'Button',StyleSheet:{create:s=>s},Platform:{OS:'web'},useColorScheme:()=> 'light'};
  let breakfastKey=null;
  const base={'react':{useState:()=>[breakfastKey,value=>{breakfastKey=value;}]},'react/jsx-runtime':r,'react-native':rn};
  const renderPreview=load('components/OnboardingReviewedPreview.tsx', {...base,
    '@/components/OnboardingFoodExclusionRecovery':{},'react-i18next':{useTranslation:()=>({t:s=>s})},
    '@/utils/mealPreferenceCompatibility':{recipeStyleOptions:[]},'@/lib/supabase/client':{},
    '@/utils/activeGoal':{},'@/utils/reviewedPlanCalendar':{},'@/utils/reviewedPlanPreferenceProblem':{},
    '@/utils/onboardingPlanNutrition':{},
  }).OnboardingReviewedPreview;
  const planningTheme={planningSurfacePalette:()=>({background:'web-bg'})};
  const nativeTheme=load('utils/onboardingSurfaceTheme.ts',{'./planningSurfaceTheme':planningTheme});
  const {OnboardingPlanOffer}=load('components/OnboardingPlanOffer.tsx',{...base,
    'react-native-safe-area-context':{SafeAreaView:'Screen'},
    '@/components/OnboardingReviewedPreview':{OnboardingReviewedPreview:renderPreview},
    '@/components/PremiumCheckpointInline':{PremiumCheckpointInline: p=>p.children('flow')},
    '@/components/PremiumCheckpointViewport':{PremiumCheckpointScrollView:'Scroll'},
    '@/components/OnboardingBreakfastTeaser':{OnboardingBreakfastTeaser:'BreakfastTeaser'},
    '@/utils/planningSurfaceTheme':planningTheme,'@/utils/onboardingSurfaceTheme':nativeTheme,
  });
  const plan={id:'preview-id',owner:'test-only',firstMeal:{displayName:'Greek Yogurt Parfait',imageUrl:'https://example.com/photo.jpg',
    nutrition:{calories:441,protein:32.5,carbs:47.4,fat:15.1},imageIllustrative:true,multiplier:1},
    goal:{calories:1800,protein:150,carbs:165,fat:55},dayTotals:{calories:1840,protein:154,carbs:160,fat:58}};
  const calls=[];
  const props={reviewed:{preview:plan,loading:false},owner:'test-only',es:true,premiumReady:true,canChooseDays:false,
    palette:nativeTheme.onboardingSurfacePalette('ios',false),manualLabel:'Manual',onBack:()=>calls.push('back'),onManual:()=>calls.push('manual'),onChooseDays:()=>calls.push('days'),onPlan:flow=>calls.push(flow)};
  const nodes=(e)=>!e||typeof e==='boolean'?[]:Array.isArray(e)?e.flatMap(nodes):typeof e==='string'? [e]
    : typeof e.tag==='function'?nodes(e.tag(e.props)):[e,...nodes(e.props?.children)];
  const out=nodes(OnboardingPlanOffer(props));
  assert.equal(out.filter(n=>n.tag==='Image').length,1);
  assert.deepEqual(out.filter(n=>n.props?.accessibilityLabel?.includes('bloqueado')).map(n=>n.props.accessibilityLabel),
    ['Almuerzo, bloqueado','Cena, bloqueado','Merienda, bloqueado']);
  assert.ok(out.includes('Greek Yogurt Parfait'));
  assert.ok(out.includes('Desbloquear mi plan'));
  assert.ok(nodes(OnboardingPlanOffer({...props,canChooseDays:true})).includes('Elegir mis días'));
  assert.ok(!nodes(OnboardingPlanOffer({...props,premiumReady:false})).includes('Desbloquear mi plan'));
  assert.ok(!nodes(OnboardingPlanOffer({...props,owner:'another-owner'})).includes('Desbloquear mi plan'));
  out.filter(n=>n.tag==='Button').forEach(n=>n.props.onPress());
  assert.deepEqual(calls,['back','flow','manual']);
  calls.length=0;
  nodes(OnboardingPlanOffer({...props,canChooseDays:true})).filter(n=>n.tag==='Button').forEach(n=>n.props.onPress());
  assert.deepEqual(calls,['back','days','manual']);

  for (const platform of ['ios','android']) {
    rn.Platform.OS=platform;
    breakfastKey=null;
    const native=nodes(OnboardingPlanOffer({...props,es:false}));
    assert.equal(native.find(n=>n.tag==='Screen').props.style[1].backgroundColor,'#0A0A0A');
    assert.ok(native.includes('Your goal'));
    assert.ok(native.includes('This plan'));
    assert.ok(native.includes('1,800 kcal'));
    assert.ok(native.includes('1,840 kcal'));
    const copy=native.filter(n=>typeof n==='string');
    const start=copy.indexOf('Calories');
    assert.deepEqual(copy.slice(start,start+14),
      ['Calories','Protein','Carbs','Fat','Your goal','1,800 kcal','150 g','165 g','55 g','This plan','1,840 kcal','154 g','160 g','58 g']);
    assert.ok(!copy.includes('Illustrative image')&&!copy.includes('See my breakfast'));
    const open=native.find(n=>n.tag==='Button'&&n.props.accessibilityLabel?.startsWith('Breakfast: Greek Yogurt Parfait'));
    assert.equal(open.props.style({pressed:false})[0].flexDirection,'row');
    assert.ok(nodes(open.props.children).some(n=>n.tag==='Image'));
    assert.ok(open);
    open.props.onPress();
    const teaser=nodes(OnboardingPlanOffer({...props,es:false}));
    assert.equal(teaser.find(n=>n.tag==='BreakfastTeaser').props.meal,plan.firstMeal);
    assert.ok(teaser.includes('Unlock my plan'));
    assert.ok(!teaser.includes('Manual'));
    assert.ok(!nodes(OnboardingPlanOffer({...props,owner:'different'})).some(n=>n.tag==='BreakfastTeaser'));
    const back=teaser.find(n=>n.tag==='Button'&&nodes(n.props.children).some(child=>child.props?.children==='Back'));
    back.props.onPress();
    assert.ok(!nodes(OnboardingPlanOffer(props)).some(n=>n.tag==='BreakfastTeaser'));
  }
});
