const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');

const read = path => readFileSync(resolve(__dirname, '..', path), 'utf8');
const source = read('features/onboarding/firstMealOffer.ts');
const stripped = require('node:module').stripTypeScriptTypes;
const plain = source.replace(/^import .*\n/gm, '').replace(/\bexport /g, '');
const js = stripped ? stripped(plain) : require('typescript').transpileModule(plain, {
  compilerOptions: { target: require('typescript').ScriptTarget.ES2020 },
}).outputText;
const context = vm.createContext({
  toLocalDateString: date => date.toISOString().slice(0, 10),
  diaryMealTypeForLocalTime: () => 'lunch',
});
const api = vm.runInContext(js + '\n({createFirstMealOffer, firstMealFoodActionRoute})', context);
const route = (action, day) => JSON.parse(JSON.stringify(api.firstMealFoodActionRoute(action, day)));

test('new onboarding offer is account scoped and consumed once', () => {
  const offer = api.createFirstMealOffer();
  assert.equal(offer.available('qa', 1000), false);
  offer.stage('qa', 1000);
  assert.equal(offer.consume('other', 1001), false);
  assert.equal(offer.available('qa', 1001), true);
  assert.equal(offer.consume('qa', 1002), true);
  assert.equal(offer.consume('qa', 1002), false);
});

test('stale or switched session cannot reopen the chooser', () => {
  const offer = api.createFirstMealOffer();
  offer.stage('qa', 1000);
  assert.equal(offer.available('qa', 301000), false);
  offer.stage('qa', 301001);
  offer.clearForDifferentOwner('other');
  assert.equal(offer.consume('qa', 301002), false);
});

test('search opens Add Food with focus and scan opens the normal diary scanner', () => {
  const day = new Date('2026-12-21T17:00:00Z');
  assert.deepEqual(route('search', day), { pathname: '/add-food', params: { date: '2026-12-21', meal: 'lunch', firstMealSearch: '1' } });
  assert.deepEqual(route('scan', day), { pathname: '/barcode-scanner', params: { date: '2026-12-21', meal: 'lunch', mode: 'diary' } });
  assert.equal(route('skip', day), null);
  assert.match(read('app/add-food.tsx'), /autoFocus=\{params\.firstMealSearch === '1'\}/);
});

test('iPhone offers the chooser over Food and waits for the modal to dismiss', () => {
  const tabs = read('app/(tabs)/_layout.ios.tsx');
  const home = read('app/(tabs)/(home)/_layout.tsx');
  const sheet = read('components/FirstMealFoodPrompt.tsx');
  assert.match(tabs, /const showFirstMeal = foodTab && firstMealAutoOpen\.available\(owner\)/);
  assert.match(tabs, /segments\[1\] === '\(home\)'/);
  assert.doesNotMatch(tabs, /<OnboardingFirstMealPrompt/);
  assert.match(tabs, /<VerifiedTabs key=\{owner!\}/);
  assert.match(tabs, /if \(!hasCurrentOwner\.current\) return/);
  assert.match(tabs, /firstMealAutoOpen\.consume\(owner\)/);
  assert.match(tabs, /onDismiss=\{finishFirstMeal\}/);
  assert.match(tabs, /useFirstAppNotificationPrompt\(showFirstMeal \|\| pendingAction\.current !== null\)/);
  assert.match(home, /usesNativeOnboarding\(Platform\.OS\)\) return/);
  assert.match(sheet, /<Modal .*onDismiss=\{onDismiss\}/);
  for (const action of ['search', 'scan', 'skip']) assert.match(sheet, new RegExp("onChoose\\('" + action + "'\\)"));
});
