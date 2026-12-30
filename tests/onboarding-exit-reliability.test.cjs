const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { stripTypeScriptTypes } = require('node:module');
function strip(source) {
  // The repository's pinned TypeScript runs under EAS Node; native stripping
  // is an equivalent fallback for this isolated harness on Node 24.
  let ts;
  try { ts = require('typescript'); } catch {}
  if (!ts) return stripTypeScriptTypes(source);
  const result = ts.transpileModule(source, {compilerOptions:{target:ts.ScriptTarget.ES2020},reportDiagnostics:true});
  assert.deepEqual(result.diagnostics, []);
  return result.outputText;
}
const read = p => fs.readFileSync(p,'utf8');
const complete = read('app/onboarding/complete.tsx');
const section = (start,end) => {
  const a=complete.indexOf(start), b=complete.indexOf(end,a);
  assert.ok(a>=0&&b>a);
  return complete.slice(a,b);
};
const declarations = section('  const entryRetry =','  // Preview is read-only') + section('  const handleChoosePlanDays =','  // ─── Helpers');
const deadlineSource = read('utils/authEntryDeadline.ts').replace('export function','function');
const deferred = () => {let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject};};
function mount(options={}) {
  const calls=[], timers=new Map(); let timerId=0;
  const owner=options.owner??'a';
  const exitOwner={current:owner}, exitInFlight={current:false}, completedExitOwner={current:null};
  const f=new Function('entry','onboarding','exitOwner','exitInFlight','completedExitOwner','supabase','Alert','t','router','firstMealAutoOpen','AsyncStorage','sessionIdRef','trackPaywallActionOnce','reviewed','canChooseDays','onboardingReviewedEnabled','reviewedPlanningRoute','premiumEntry','setTimeout','clearTimeout',
    strip(deadlineSource+declarations)+'\nreturn {handleSkipTrial,handleStartTrial,handleChoosePlanDays,enterSavedAccount};');
  const entry={owner,confirmOnboarding:async id=>{calls.push(['confirm',id]);return options.confirm?options.confirm():true}};
  const api=f(entry,{saved:options.saved!==false},exitOwner,exitInFlight,completedExitOwner,{auth:{getUser:async()=>{calls.push(['auth']);return options.auth?options.auth():{data:{user:{id:owner}},error:null}}}},
    {alert:()=>calls.push(['retry'])},x=>x,{replace:route=>calls.push(['replace',route]),push:route=>calls.push(['push',route])},{stage:id=>calls.push(['stage',id])},
    {setItem:async(...args)=>{calls.push(['storage',...args]);return options.storage?options.storage():undefined}},
    {current:'session'},async (...args)=>{calls.push(['analytics',...args]);return options.analytics?options.analytics():undefined},
    {preview:{owner,id:'plan'}},options.premium===true,options.reviewed===true,id=>({plan:id}),()=>({pathname:'/subscription',params:{}}),
    (fn,ms)=>{assert.equal(ms,7000);const id=++timerId;timers.set(id,fn);return id;},id=>timers.delete(id));
  return {...api,calls,exitOwner,tick:()=>{for(const fn of [...timers.values()])fn();}};
}
const named = (m,name) => m.calls.filter(x=>x[0]===name);
test('manual exit stages and enters once while analytics and storage remain pending',async()=>{
  const pending=deferred(),m=mount({analytics:()=>pending.promise,storage:()=>pending.promise});
  await Promise.all([m.handleSkipTrial(),m.handleSkipTrial()]);
  await m.handleSkipTrial();
  assert.deepEqual(m.calls.map(x=>x[0]),['auth','confirm','stage','replace','analytics','storage']);
  assert.deepEqual(named(m,'analytics'),[['analytics','skip','session','a']]);
  pending.resolve();
  await Promise.resolve();
  assert.equal(named(m,'replace').length,1);
});
test('rejected optional analytics never blocks a verified manual exit',async()=>{
  const m=mount({analytics:()=>Promise.reject(new Error('offline')),storage:()=>Promise.reject(new Error('offline'))});
  await m.handleSkipTrial();
  assert.equal(named(m,'replace').length,1);assert.equal(named(m,'retry').length,0);
});
test('auth timeout is retryable, cannot navigate on a late response',async()=>{
  const d=deferred();let attempts=0;const m=mount({auth:()=>++attempts===1?d.promise:{data:{user:{id:'a'}},error:null}});
  const p=m.handleSkipTrial(); m.tick();await p;
  assert.equal(named(m,'retry').length,1);assert.equal(named(m,'confirm').length,0);assert.equal(named(m,'replace').length,0);
  d.resolve({data:{user:{id:'a'}},error:null});await Promise.resolve();
  assert.equal(named(m,'replace').length,0);
  await m.handleSkipTrial();assert.equal(named(m,'replace').length,1);
});
test('auth mismatch, error and unsaved account do not bypass verification',async()=>{
  for(const opt of [{auth:()=>({data:{user:{id:'b'}}})},{auth:()=>Promise.reject(Error('failed'))},{auth:()=>({data:{user:{id:'a'}},error:Error('bad')})},{saved:false}]){
    const m=mount(opt);await m.handleSkipTrial();assert.equal(named(m,'replace').length,0);assert.equal(named(m,'analytics').length,0);assert.equal(named(m,'retry').length,1);
  }
});
test('changed or unmounted owner during auth or server validation cannot navigate or stage',async()=>{
  for(const phase of ['auth','confirm']) {
    const d=deferred();const m=mount(phase==='auth'?{auth:()=>d.promise}:{confirm:()=>d.promise});
    const p=m.handleSkipTrial();
    await new Promise(r=>setImmediate(r));
    m.exitOwner.current=phase==='auth'?'b':null;
    d.resolve(phase==='auth'?{data:{user:{id:'a'}},error:null}:true);
    await p;assert.equal(named(m,'replace').length,0);assert.equal(named(m,'stage').length,0);assert.equal(named(m,'analytics').length,0);
  }
});
test('remote verification failure is actionable and retry preserves the saved state',async()=>{
  let n=0;const m=mount({confirm:()=>++n===2});
  await m.handleSkipTrial();assert.equal(named(m,'retry').length,1);assert.equal(named(m,'replace').length,0);
  await m.handleSkipTrial();assert.equal(named(m,'replace').length,1);
});
test('legacy trial reaches its existing route without waiting for telemetry, concurrent manual tap is ignored',async()=>{
  const d=deferred(), m=mount({analytics:()=>d.promise});
  await Promise.all([m.handleStartTrial('default'),m.handleSkipTrial()]);
  assert.deepEqual(m.calls.map(x=>x[0]),['confirm','push','analytics']);
  assert.deepEqual(named(m,'analytics'),[['analytics','trial','session','a']]);
  d.resolve();
});
test('reviewed plan and recovery preserve verified-owner behavior and do not invent paywall actions',async()=>{
  const m=mount({reviewed:true});await m.handleStartTrial('default');assert.equal(named(m,'push').length,1);assert.equal(named(m,'analytics').length,0);
  const p=mount({reviewed:true,premium:true});await p.handleChoosePlanDays();assert.equal(named(p,'replace').length,1);
  const r=mount({saved:false});await r.enterSavedAccount();assert.equal(named(r,'replace').length,1);assert.equal(named(r,'stage').length,0);
});

test('captured verified owner avoids re-reading auth after navigation',async()=>{
  const analytics=read('utils/onboardingAnalytics.ts');
  const source=analytics.slice(analytics.indexOf('export async function trackPaywallActionOnce('),analytics.indexOf('export async function trackFirstMealIfNeeded(')).replace('export async function','async function');
  const calls=[];const run=new Function('PAYWALL_ACTION_KEY','getOrCreateSessionId','AsyncStorage','supabase','callEdgeFn','console',
    strip(source)+'\nreturn trackPaywallActionOnce;')('guard',()=>{throw Error('unexpected session lookup')},{getItem:async()=>null,setItem:async()=>{}},{auth:{getUser:async()=>{throw Error('unexpected auth lookup')}}},async body=>calls.push(body),{log(){},warn(){}});
  await run('skip','session-a','owner-a');
  assert.deepEqual(calls,[{action:'track_event',session_id:'session-a',user_id:'owner-a',event:'onboarding_paywall_skip',step:10,properties:{first_action:true}}]);
});
