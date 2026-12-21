const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const ts = require('typescript');
function compile(path, req = require) {
  const mod = { exports: {} };
  const js = ts.transpileModule(readFileSync(path,'utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  }).outputText;
  Function('require','exports','module',js)(req,mod.exports,mod);
  return mod.exports;
}
const options=compile('utils/mealPreferenceCompatibility.ts');
const { readReviewedDay }=compile('utils/reviewedPlanCalendar.ts',
  name=>name==='./mealPreferenceCompatibility'?options:require(name));
const id=n=>'12345678-1234-4234-8234-'+String(n).padStart(12,'0');
const previewId=id(9);
const validPlan=()=>({reviewed_daily_contract:1,previewId,plan:{meals:['breakfast','lunch','dinner','snack'].map((slot,i)=>({
 slot,recipeId:id(i),recipeRevision:'reviewed-1',imageUrl:'https://example.test/meal',displayName:slot,multiplier:1,
 nutrition:{calories:300,protein:20,carbs:30,fat:10,fiber:null},
}))}});
test('only confirmed styles from the same unlocked plan enter the client UI',()=>{
 const body=validPlan();
 body.plan.meals[2].matchedStyleKeys=['air-fryer','internal','air-fryer'];
 const result=readReviewedDay(body,previewId);
 assert.deepEqual(result[2].matchedStyleKeys,['air-fryer']);
 assert.equal(Object.hasOwn(result[0],'matchedStyleKeys'),false);
 assert.equal(readReviewedDay(body,id(10)),null);
 body.plan.meals[2].matchedStyleKeys=Array(9).fill('air-fryer');
 assert.equal(Object.hasOwn(readReviewedDay(body,previewId)[2],'matchedStyleKeys'),false);
 const screen=readFileSync('components/ReviewedPlanSetupGate.tsx','utf8');
 assert.match(screen,/meal\.matchedStyleKeys\?\.length \?/);
 assert.match(screen,/t\(`onboarding\.\$\{label\}`\)/);
 assert.doesNotMatch(screen,/no feasible style/i);
});

test('Planning refreshes saved preferences after editing without labeling them applied',()=>{
 const screen=readFileSync('app/ai-meal-planner.tsx','utf8');
 const snippet=screen.slice(screen.indexOf('  const openFoodPreferences ='),screen.indexOf('  // ── Generate plan'));
 assert.ok(snippet);
 const events=[];
 let focus;
 const edit=Function('useCallback','useFocusEffect','reloadAfterPreferences','loadUserGoals','router',
   snippet+'\nreturn openFoodPreferences;')(
   fn=>fn, fn=>{focus=fn;}, {current:false},
   ()=>events.push('refresh'),
   {push:route=>events.push(route)},
 );
 focus();
 assert.deepEqual(events,[]);
 edit();
 focus();
 focus();
 assert.deepEqual(events,['/(tabs)/profile','refresh']);
 assert.match(screen,/onGoToProfile=\{openFoodPreferences\}/);
 assert.match(screen,/aiMealPlanner\.savedFoodPreferences/);
 assert.doesNotMatch(screen,/aiMealPlanner\.yourPreferencesApplied/);
 assert.match(screen,/recipeStyleOptions\.find/);
 for(const locale of ['en','es'])assert.ok(JSON.parse(readFileSync('locales/'+locale+'.json','utf8')).aiMealPlanner.savedFoodPreferences);
});
