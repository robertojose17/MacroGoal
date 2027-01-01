const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

const read = (path) => fs.readFileSync(path, 'utf8');
function load(path, deps = {}) {
  const exports = {};
  const { outputText, diagnostics } = ts.transpileModule(read(path), {
    fileName: path,
    reportDiagnostics: true,
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  });
  assert.deepEqual(diagnostics, []);
  new Function('exports', 'require', outputText)(exports, (mod) => {
    assert.ok(mod in deps, 'Unexpected module: ' + mod);
    return deps[mod];
  });
  return exports;
}
const helpers = load('features/onboarding/firstMealOffer.ts', {
  '@/utils/dateUtils': load('utils/dateUtils.ts'),
  '@/utils/diaryMealType': load('utils/diaryMealType.ts'),
});
const gate = load('features/onboarding/entryGate.ts');

test('offer is only for the staged owner, is single-use, and clears on owner changes', () => {
  const offer = helpers.createFirstMealOffer();
  assert.equal(offer.available('old'), false);
  offer.stage('new', 10);
  assert.equal(offer.available('different', 11), false);
  assert.equal(offer.consume('different', 11), false);
  assert.equal(offer.consume('new', 12), true);
  assert.equal(offer.consume('new', 13), false);
  offer.stage('new', 20);
  offer.clearForDifferentOwner(null);
  assert.equal(offer.available('new', 21), false);
  offer.stage('new', 20);
  assert.equal(offer.available('new', 20 + 5 * 60 * 1000), false);
});

test('ordinary Add Food gets the selected local day and time-derived internal slot', () => {
  const fields = [[23, 55, 'snack'], [0, 2, 'snack'], [8, 15, 'breakfast'], [12, 30, 'lunch'], [19, 40, 'dinner']];
  for(const [hour, minute, meal] of fields) {
    const day = hour === 23 ? 9 : 10;
    const route = helpers.firstMealAddFoodRoute(new Date(2026, 11, day, hour, minute));
    assert.deepEqual(route, { pathname: '/add-food', params: { date: '2026-12-' + String(day).padStart(2, '0'), meal } });
  }
});

const node = (type, props) => ({ type, props });
function nested(element, predicate) {
  if (!element || typeof element !== 'object') return null;
  if (predicate(element)) return element;
  for (const child of [element.props?.children].flat(Infinity)) {
    const result = nested(child, predicate);
    if (result) return result;
  }
  return null;
}
function mountTabs({ owner = 'new', state = 'verified', stage = true, segment = 'coach', platform = 'web' } = {}) {
  const paths = [], suspended = [];
  const entry = {};
  const offer = helpers.createFirstMealOffer();
  if (stage) offer.stage('new');
  const tabs = load(platform === 'ios' ? 'app/(tabs)/_layout.ios.tsx' : 'app/(tabs)/_layout.tsx', {
    react: { useCallback: x => x, useContext: () => ({ owner, gate: { owner, state } }), useEffect: fn => fn(), useRef: current => ({ current }), useReducer: () => [0, () => {}] },
    'react/jsx-runtime': { jsx: node, jsxs: node },
    '@/features/onboarding/entryContext': { OnboardingEntry: entry },
    '@/features/onboarding/entryGate': gate,
    '@/features/onboarding/firstMealOffer': { ...helpers, firstMealOffer: offer, firstMealAutoOpen: offer },
    '@/hooks/useFirstMealOfferExpiry': { useFirstMealOfferExpiry: () => {} },
    '@/hooks/useFirstAppNotificationPrompt': { useFirstAppNotificationPrompt: state => suspended.push(state) },
    'react-native': { View: 'View', ActivityIndicator: 'ActivityIndicator', Platform:{OS:platform} },
    'expo-router': { Redirect: 'Redirect', Tabs: { Screen: 'Tab' }, useRouter: () => ({ push: path => paths.push(path) }), useSegments: () => ['(tabs)', segment] },
    'react-i18next': { useTranslation: () => ({ t: x => x }) },
    '@/components/IconSymbol': { IconSymbol: 'Icon' },
    '@/components/AdBannerFooter': { AdBannerFooter: 'Ad' },
    '@/components/OnboardingFirstMealPrompt': { __esModule: true, default: 'Prompt' },
    '@/components/FirstMealFoodPrompt': { __esModule: true, default: 'FoodPrompt' },
    '@/styles/commonStyles': { colors: {} },
    '@/hooks/useColorScheme': { useColorScheme: () => 'light' },
  });
  const render = () => {
    const element = tabs.default();
    return typeof element.type === 'function' ? element.type(element.props) : element;
  };
  return { render, paths, suspended };
}

test('verified Coach entry displays the actual prompt; CTA goes directly to Add Food once', () => {
  const { render, paths, suspended } = mountTabs();
  const view = render();
  const prompt = nested(view, e => e.type === 'Prompt');
  assert.ok(prompt);
  assert.deepEqual(suspended, [true]);
  assert.deepEqual(paths, []);
  prompt.props.onLog();
  prompt.props.onLog();
  assert.equal(paths.length, 1);
  assert.equal(paths[0].pathname, '/add-food');
  assert.ok(!nested(render(), e => e.type === 'Prompt'));
  assert.deepEqual(suspended, [true, false]);
});

test('skip stays in Coach, returning sessions or wrong accounts never receive the CTA', () => {
  const { render, paths } = mountTabs();
  nested(render(), e => e.type === 'Prompt').props.onSkip();
  assert.deepEqual(paths, []);
  assert.ok(!nested(render(), e => e.type === 'Prompt'));
  for(const options of [{ stage: false }, { owner:'other' }, { state:'incomplete' }, { segment:'dashboard' }]) {
    assert.ok(!nested(mountTabs(options).render(), e => e.type === 'Prompt'));
  }
});

test('first-meal buttons render in both languages and have explicit actions', () => {
  for (const [language, logLabel, skipLabel] of [
    ['en-US', 'Log your first meal', 'Not now'], ['es-ES', 'Registra tu primera comida', 'Ahora no'],
  ]) {
    const calls = [];
    const component = load('components/OnboardingFirstMealPrompt.tsx', {
      react: { useEffect() {} },
      'react/jsx-runtime': { jsx: node, jsxs: node },
      'react-native': { StyleSheet: { create: x => x }, BackHandler: {}, Platform: {}, View: 'View', Text: 'Text', TouchableOpacity: 'Button', ScrollView: 'ScrollView' },
      'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
      'react-i18next': { useTranslation: () => ({ i18n: { resolvedLanguage: language } }) },
      '@/components/IconSymbol': { IconSymbol: 'Icon' },
      '@/styles/commonStyles': { colors: {} },
    }).default;
    const tree = component({ onLog: () => calls.push('log'), onSkip: () => calls.push('skip') });
    const log = nested(tree, e => e.props?.testID === 'onboarding-log-first-meal');
    const skip = nested(tree, e => e.props?.testID === 'onboarding-skip-first-meal');
    assert.equal(log.props.children.props.children, logLabel);
    assert.equal(skip.props.children.props.children, skipLabel);
    log.props.onPress();
    skip.props.onPress();
    assert.deepEqual(calls, ['log', 'skip']);
  }
});

test('verified new Free exit and onboarding purchase success stage the same offer; recovery does not', () => {
  const complete = read('app/onboarding/complete.tsx');
  const subscription = read('app/subscription.tsx');
  const hook = read('hooks/useFirstAppNotificationPrompt.ts');
  assert.match(complete, /const enterSavedAccount = async \(offerFirstMeal = false\) => runVerifiedExit\(/);
  assert.match(complete, /await entry\.confirmOnboarding\(owner\)[\s\S]+if \(offerFirstMeal\) firstMealAutoOpen\.stage\(owner\)/);
  assert.match(complete, /const handleSkipTrial = async \(\) => \{\s*await enterSavedAccount\(true\)/);
  assert.match(complete, /onboarding\.priorComplete \? void enterSavedAccount\(\)/);
  assert.match(subscription, /const finishOnboardingWithoutPlan = async[\s\S]+owner !== entry\.owner \|\| !mayOpenTabs\(owner, entry\.gate\)[\s\S]+firstMealAutoOpen\.stage\(owner\)/);
  assert.match(hook, /firstMealPromptShowing \|\| !eligible \|\| loading/);
});

test('the iOS Food chooser opens search once after dismissal, never from Coach', () => {
  const {render,paths}=mountTabs({platform:'ios', segment:'(home)'});
  const props = nested(render(), e=>e.type==='FoodPrompt').props;
  assert.equal(props.visible,true);
  props.onChoose('search');
  props.onChoose('scan');
  assert.deepEqual(paths,[]);
  props.onDismiss();
  props.onDismiss();
  assert.equal(paths.length,1);
  assert.equal(paths[0].pathname,'/add-food');
  assert.equal(paths[0].params.firstMealSearch,'1');
  assert.equal(nested(mountTabs({platform:'ios'}).render(), e=>e.type==='FoodPrompt').props.visible,false);
  assert.ok(!nested(mountTabs({platform:'ios',state:'checking',segment:'(home)'}).render(),e=>e.type==='FoodPrompt'));
});

test('Android Food chooser uses the native overlay and routes Search/Scan once; dismissal stays in Food', () => {
  for(const [action,destination] of [['search','/add-food'],['scan','/barcode-scanner'],['skip',null]]){
    const {render,paths,suspended}=mountTabs({platform:'android', segment:'(home)'});
    const prompt=nested(render(),e=>e.type==='FoodPrompt');
    assert.ok(prompt);
    assert.equal(prompt.props.overlay,true);
    assert.equal(prompt.props.visible,true);
    assert.deepEqual(suspended,[true]);
    prompt.props.onChoose(action);
    prompt.props.onChoose('scan');
    if(destination){
      assert.equal(paths.length,1);
      assert.equal(paths[0].pathname,destination);
      if(action==='search')assert.equal(paths[0].params.firstMealSearch,'1');
      if(action==='scan')assert.equal(paths[0].params.mode,'diary');
    } else assert.deepEqual(paths,[]);
    assert.ok(!nested(render(),e=>e.type==='FoodPrompt'));
  }
  for(const options of [{segment:'coach'},{state:'checking'},{owner:'other'},{stage:false}]){
    const {render}=mountTabs({platform:'android',segment:'(home)',...options});
    assert.ok(!nested(render(),e=>e.type==='FoodPrompt'||e.type==='Prompt'));
  }
  assert.match(read('app/(tabs)/(home)/_layout.tsx'),/if \(usesNativeOnboarding\(Platform.OS\)\) return;/);
});

test('Android overlay handles system Back without a native iOS dismissal dependency', () => {
  const choices=[],subscriptions=[],cleanup=[];
  const component=load('components/FirstMealFoodPrompt.tsx',{
    react:{useEffect:fn=>cleanup.push(fn())},
    'react/jsx-runtime':{jsx:node,jsxs:node},
    'react-native':{
      Platform:{OS:'android'},
      BackHandler:{addEventListener:(event,fn)=>{subscriptions.push([event,fn]);return {remove:()=>choices.push('removed')};}},
      Modal:'Modal', ScrollView:'ScrollView', StyleSheet:{create:x=>x}, Text:'Text', TouchableOpacity:'Button', View:'View',
    },
    'react-i18next':{useTranslation:()=>({i18n:{resolvedLanguage:'es'}})},
    '@/styles/commonStyles':{colors:{}},
  }).default;
  const tree=component({visible:true,overlay:true,onChoose:a=>choices.push(a)});
  assert.equal(tree.type,'View');
  assert.ok(!nested(tree,e=>e.type==='Modal'));
  assert.equal(nested(tree,e=>e.props?.testID==='first-meal-scan').props.children.props.children,'Escanear código de barras');
  assert.equal(subscriptions.length,1);
  assert.equal(subscriptions[0][0],'hardwareBackPress');
  assert.equal(subscriptions[0][1](),true);
  cleanup[0]();
  assert.deepEqual(choices,['skip','removed']);
});
