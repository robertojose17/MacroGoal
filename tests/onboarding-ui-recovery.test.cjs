const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const flush = () => new Promise(resolve => setImmediate(resolve));
function harness({ absent = false, completed = false, slowSave = false } = {}) {
  const states = [], refs = [], effects = [];
  let si = 0, ri = 0, ei = 0, focus, cleanFocus, authEvent, actor = absent ? null : 'owner', profileReads = 0, resolveSave;
  let profile = { id: 'owner', updated_at: '2026-11-12T01:02:03.123456+00:00', onboarding_completed: completed, timezone:'America/New_York' };
  const calls = [], controllers = []; const sessions = new Map();
  const React = {
    useState(v) { const i = si++; if (!(i in states)) states[i] = typeof v === 'function' ? v() : v; return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next; }]; },
    useRef(v) { const i = ri++; return refs[i] ??= { current: v }; },
    useCallback(f) { return f; },
    useEffect(f) { const i = ei++; if (!(i in effects)) effects[i] = f(); },
  };
  const client = { auth: { getUser: async () => ({ data: { user: actor ? { id: actor } : null }, error: null }), onAuthStateChange(f) { authEvent = f; return { data: { subscription: { unsubscribe() {} } } }; } }, from(table) { const q = { select: () => q, eq: () => q, maybeSingle: async () => { if (table === 'users') profileReads++; return { data: table === 'users' ? { ...profile } : null, error: null }; } }; return q; } };
  const makeController = () => {
    let pending = null, busy = false, definitive = false;
    async function execute(guard) { busy = true; try { if (slowSave && calls.length === 1) await new Promise(resolve => { resolveSave = resolve; }); if (!guard()) throw new Error('request_cancelled'); const result = { id: 'new' }; pending = null; return result; } finally { busy = false; } }
    const c = { save: async input => { if (pending || busy) throw Error('pending'); pending = input; calls.push(input); return execute(input.isCurrent); }, retry: async guard => { if (!pending || definitive) throw Error('review'); calls.push(pending); return execute(guard); }, recover: async () => pending ? (definitive ? 'review' : 'pending') : 'empty', ownsPending: () => !!pending, pendingScope: () => pending?.operation ?? null, pendingData:()=>pending, hasPending: () => !!pending, isBusy: () => busy, canRetry: () => !!pending && !busy && !definitive, discard() { if (busy || (pending && !definitive)) return false; pending = null; return true; }, async discardAsync() { return c.discard(); }, rejectDefinitively() { definitive = true; } };
    controllers.push(c); return c;
  };
  const exports = {};
  const src = fs.readFileSync('hooks/useInitialOnboarding.ts', 'utf8');
  new Function('require', 'exports', ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(name => ({ react: React, '@/utils/authEntryDeadline':{authEntryDeadline:p=>p}, '@/utils/profileTimezoneSync':{syncProfileTimezone:async()=>{}}, '@/features/onboarding/entryGate':{establishOnboardingProfile:async(id,read)=>(await read()).data}, 'expo-router': { useFocusEffect(f) { focus = f; } }, '@/lib/supabase/client': { supabase: client }, '@/utils/saveNutritionGoal': { createNutritionGoalSaveController: makeController }, '@/utils/nutritionGoalRequest': { validGoal: () => true }, '@/utils/acceptedGoalSession': { acceptedGoalSessionFor(id) { if (!sessions.has(id)) { const save=makeController(); const restart={isBusy:()=>false,ownsPending:()=>false}; sessions.set(id,{save,restart,recover:async()=>{}}); } return sessions.get(id); } } })[name], exports);
  const render = () => { si = 0; ri = 0; ei = 0; return exports.useInitialOnboarding(); };
  let hook = render(); cleanFocus = focus();
  return { render, calls, controllers, profileReads: () => profileReads, setProfile: next => { profile = { ...profile, ...next }; }, changeActor(next) { actor = next; authEvent('SIGNED_OUT', next ? { user: { id: next } } : null); }, blur() { cleanFocus(); }, focus() { cleanFocus = focus(); }, resolve() { resolveSave(); }, hook };
}
test('initial load is read-only and no automatic goal write occurs', async () => { const h = harness(); await flush(); const s = h.render(); assert.equal(s.loading, false); assert.equal(s.snapshot.profile.id, 'owner'); assert.equal(h.calls.length, 0); });
test('missing owner never leaves saving spinner or sends a request', async () => { const h = harness({ absent: true }); await flush(); assert.equal(await h.render().run({ goal: {}, profile: {} }), false); const s = h.render(); assert.equal(s.saving, false); assert.match(s.error, /account/i); assert.equal(h.calls.length, 0); });
test('focus refresh keeps original microsecond CAS for the open form', async () => { const h = harness(); await flush(); const original = h.render().snapshot.profile.updated_at; h.blur(); h.setProfile({ updated_at: '2026-11-12T02:00:00Z' }); h.focus(); await flush(); assert.equal(h.profileReads(), 2); await h.render().run({ goal: { daily_calories: 2000 }, profile: {} }); assert.equal(h.calls[0].expectedProfileUpdatedAt, original); assert.equal(h.calls[0].operation, 'initial_onboarding'); });
test('completed account is blocked, never reset to initial onboarding', async () => { const h = harness({ completed: true }); await flush(); const s = h.render(); assert.equal(s.blocked, true); assert.equal(s.priorComplete,true); assert.equal(h.calls.length, 0); });
test('signout clears snapshot and blocks a stale submit callback', async () => { const h = harness(); await flush(); const old = h.render(); h.changeActor(null); assert.equal(await old.run({ goal: {}, profile: {} }), false); const s = h.render(); assert.equal(s.snapshot, null); assert.equal(s.blocked, true); assert.equal(s.saving, false); assert.equal(h.calls.length, 0); });
test('blurred submitted request remains pending; focus never retries, explicit retry uses same payload', async () => { const h = harness({ slowSave: true }); await flush(); const saving = h.render().run({ goal: { daily_calories: 2000 }, profile: { current_weight: 80 } }); await flush(); h.blur(); h.focus(); await flush(); h.resolve(); assert.equal(await saving, false); let s = h.render(); assert.equal(s.saving, false); assert.equal(s.pending, true); assert.equal(h.calls.length, 1); assert.equal(await s.run(), true); assert.strictEqual(h.calls[0], h.calls[1]); assert.equal(h.render().saved, true); });
test('UI contains no legacy writes/backfill and requires explicit acceptance', () => { const src = fs.readFileSync('app/onboarding/complete.tsx', 'utf8'); assert.doesNotMatch(src, /backfill-tdee-estimates|is_active:\s*false|from\('goals'\)\.insert|birthYear|\$\{.*\}-01-01/); assert.match(src, /onNext=\{acceptPreparedGoal\}/); assert.match(src, /dateOfBirth=\{dateOfBirth\}/); assert.match(src, /disabled=\{onboarding.saving \|\| onboarding.pending \|\| onboarding.saved\}/); assert.match(src, /Retry original request/); });

function screenActions({saved=true,confirmed=true,premium=false,previewOwner='owner',actor='owner'}={}){
  const vm=require('node:vm');
  const src=fs.readFileSync('app/onboarding/complete.tsx','utf8');
  const section=(start,end)=>{
    const i=src.indexOf(start),j=src.indexOf(end,i+1);
    assert.ok(i>=0&&j>i,'screen action source must exist');
    return src.slice(i,j);
  };
  const code=section('  const entryRetry =','  // Preview is read-only')+
    section('  const handleChoosePlanDays =','  // ─── Helpers')+
    '\n;globalThis.actions={handleChoosePlanDays,handleStartTrial,handleSkipTrial};';
  const events=[];
  const context={
    entry:{owner:'owner',confirmOnboarding:async owner=>{events.push(['verify',owner]);return confirmed;}},
    onboarding:{saved},exitOwner:{current:'owner'},exitInFlight:{current:false},completedExitOwner:{current:null},authEntryDeadline:p=>p,canChooseDays:premium,reviewed:{preview:previewOwner?{owner:previewOwner,id:'pinned-plan'}:null},
    onboardingReviewedEnabled:true,trackPaywallActionOnce:async action=>{if(action==='trial')events.push(['legacy-trial',action]);},sessionIdRef:{},console:{log(){}},t:key=>key,
    Alert:{alert:()=>events.push(['alert'])},supabase:{auth:{getUser:async()=>({data:{user:{id:actor}}})}},
    AsyncStorage:{setItem:async()=>{}},firstMealAutoOpen:{stage:owner=>events.push(['stage-food',owner])},
    premiumEntry:()=>{events.push(['paywall-entry']);return {pathname:'/subscription',params:{source:'onboarding_complete'}};},
    reviewedPlanningRoute:preview=>({pathname:'/(tabs)/(home)/reviewed-plan',params:{preview}}),
    router:{push:route=>events.push(['push',route]),replace:route=>events.push(['replace',route])},
  };
  vm.runInNewContext(ts.transpileModule(code,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,context);
  return { ...context.actions, result:()=>JSON.parse(JSON.stringify(events)) };
}
test('verified Premium opens the original reviewed plan, while Free opens entitlement flow with the same preview',async()=>{
  const paid=screenActions({premium:true});
  await paid.handleChoosePlanDays();
  assert.deepEqual(paid.result(),[['verify','owner'],['replace',{pathname:'/(tabs)/(home)/reviewed-plan',params:{preview:'pinned-plan'}}]]);
  const forbidden=screenActions({premium:true,previewOwner:'other'});
  await forbidden.handleChoosePlanDays();
  assert.deepEqual(forbidden.result(),[]);
  const free=screenActions();
  await free.handleStartTrial({});
  assert.deepEqual(free.result(),[['verify','owner'],['paywall-entry'],['push',{pathname:'/subscription',params:{source:'onboarding_complete',reviewedPreview:'pinned-plan',reviewedOwner:'owner'}}]]);
});
test('manual exit stages first meal only for the verified signed-in owner; blocked onboarding never opens Planning',async()=>{
  const manual=screenActions({premium:true});
  await manual.handleSkipTrial();
  assert.deepEqual(manual.result(),[['verify','owner'],['stage-food','owner'],['replace','/(tabs)/(home)']]);
  const other=screenActions({actor:'another-owner'});
  await other.handleSkipTrial();
  assert.deepEqual(other.result(),[['alert']]);
  const denied=screenActions({confirmed:false,premium:true});
  await denied.handleStartTrial({});
  assert.deepEqual(denied.result(),[['verify','owner'],['alert']]);
  const source=fs.readFileSync('app/onboarding/complete.tsx','utf8');
  assert.match(source,/onViewPlan=\{onboardingReviewedEnabled \? goNext : undefined\}/);
  assert.match(fs.readFileSync('components/OnboardingPlanOffer.tsx','utf8'),/reviewed\.preview\.owner === owner/);
  assert.match(source,/onSkip=\{handleSkipTrial\}/);
});
test('iOS and Android consume the reviewed-Planning return; normal entry remains Food',()=>{
 const vm=require('node:vm');
 const gate=fs.readFileSync('app/(tabs)/(home)/reviewed-plan.tsx','utf8');
 assert.match(gate,/params:\{tab:'planning'\}/);
 assert.match(gate,/router\.dismissTo\(planning\)/);
 for(const os of ['ios','android']){
  const src=fs.readFileSync('app/(tabs)/(home)/index.'+os+'.tsx','utf8');
  const snippet=src.slice(src.indexOf('  // Reviewed plan exits request'),src.indexOf('  // ── Tracking state'));
  assert.ok(snippet);
  const compiled=ts.transpileModule(snippet,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
  for(const tab of ['planning',undefined,'unrecognized']){
   const events=[];
   const context={useLocalSearchParams:()=>({tab}),Dimensions:{get:()=>({width:375})},
    Animated:{Value:class {constructor(value){events.push(['initial-offset',value]);}setValue(value){events.push(['offset',value]);}}},
    useRef:value=>({current:value}),useState:init=>{const initial=init();events.push(['initial-tab',initial]);return [initial,next=>events.push(['tab',next])];},
    useFocusEffect:fn=>fn(),useCallback:fn=>fn,router:{setParams:params=>events.push(['consume',params.tab])}};
   vm.runInNewContext(compiled,context);
   assert.deepEqual(events,tab==='planning'?
    [['initial-tab','planning'],['initial-offset',-375],['tab','planning'],['offset',-375],['consume',undefined]]:
    [['initial-tab','tracking'],['initial-offset',0]],os);
  }
 }
});
