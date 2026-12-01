const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),Module=require('node:module'),ts=require('typescript');
const root=path.resolve(__dirname,'..'),f='supabase/functions/observed-snapshot-release/functions/';
const cache=new Map();
function load(file){
 const full=path.resolve(root,file);
 if(cache.has(full))return cache.get(full).exports;
 const m=new Module(full,module);cache.set(full,m);m.require=id=>id.startsWith('.')?load(path.resolve(path.dirname(full),id)):require(id);
 m._compile(ts.transpileModule(fs.readFileSync(full,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,full);return m.exports;
}
const {estimateDynamicTdee}=load(f+'_shared/dynamic-tdee.ts'),{createObservationHandler}=load(f+'observed-program/handler.ts');
const {parseObservationProgram}=load('utils/dynamicTdeeObservation.ts');
const {dashboardBurnGuidance}=load('utils/dashboardBurnGuidance.ts');
const capturedAt='2026-11-30T16:00:00Z', now=Date.parse(capturedAt), today='2026-11-30',ownerId='fixture-only';
const day=n=>new Date(Date.parse('2026-11-30T00:00:00Z')+n*86400000).toISOString().slice(0,10);
const dates=Array.from({length:28},(_,i)=>day(i-28));
function data(){
 const meals=dates.flatMap((date,i)=>['breakfast','lunch','dinner'].map((meal_type,j)=>({id:'m'+i+'-'+j,date,meal_type})));
 return {timezone:'America/New_York',dateOfBirth:'1990-06-15',journeyStartDate:day(-50),checkIns:dates.map((date,i)=>({id:'w'+i,date,weight:80,created_at:date+'T12:00:00Z',updated_at:null})),trackers:[],trackerWeights:[],meals,items:meals.map(m=>({id:'i'+m.id,meal_id:m.id,calories:800,is_scheduled:false}))};
}
async function invoke(sources,automatic=true,premium=true){
 const context={...(automatic?{analysisMode:'automatic-v1'}:{}),ownerId,premium,enabled:true,today,reviewDay:0,nextReviewDate:today,reviewDue:false,currentGoal:null,proposal:null,safety:{enabled:false,eligibility:'unverified'},fingerprint:'a'.repeat(64)};
 const snapshot={version:'observed-snapshot-v1',ownerId,capturedAt,context,sources,sourceFingerprint:'b'.repeat(64),counts:Object.fromEntries(['checkIns','trackers','trackerWeights','meals','items'].map(k=>[k,sources[k].length]))};
 const handle=createObservationHandler({authenticate:async()=>ownerId,context:async()=>context,snapshot:async()=>snapshot,settings:async()=>{throw Error('write not allowed');}},automatic);
 const kind=automatic?'automatic-program-v1&_='+now:'observed-program-v1';
 const res=await handle(new Request('https://example.invalid/?mode='+kind,{headers:{authorization:'Bearer fixture'}}));
 const json=await res.json();assert.equal(res.status,200,JSON.stringify(json));assert.equal(json.proposal,null);return json;
}
test('automatic handler returns exact missing or flagged diary dates; client preserves count and dates',async()=>{
 const x=data();x.items=x.items.filter(i=>!/^m(2|5)-/.test(i.meal_id));
 const res=await invoke(x);assert.deepEqual(parseObservationProgram(res,now).estimate.dataNeeds,{kind:'diary',action:'complete',dates:[dates[2],dates[5]]});
 const y=data();y.items=y.items.filter(i=>!/^m7-[12]$/.test(i.meal_id));y.items.find(i=>i.meal_id==='m7-0').calories=120;
 assert.deepEqual(parseObservationProgram(await invoke(y),now).estimate.dataNeeds,{kind:'diary',action:'review',dates:[dates[7]]});
 assert.equal((await invoke(y,false)).estimate.dataNeeds,undefined);
});
test('weights show factual minimum and distinct-day span; success and nonpremium do not claim missing data',async()=>{
 const x=data();x.checkIns=x.checkIns.slice(-7);const need=parseObservationProgram(await invoke(x),now).estimate.dataNeeds;
 assert.deepEqual(need,{kind:'weigh_in',minimumNewDates:3,minimumExtraSpanDays:15,distributed:true});
 const est=parseObservationProgram(await invoke(data()),now).estimate;assert.equal(est.kcalPerDay,2400);assert.equal(est.dataNeeds,undefined);
 assert.equal(parseObservationProgram(await invoke(data(),true,false),now).estimate,null);
});
test('client rejects malformed guidance without stripping the original hold result',async()=>{
 const x=data();x.items=x.items.filter(i=>!/^m2-/.test(i.meal_id));const raw=await invoke(x);
 raw.estimate.dataNeeds.dates=[today];const parsed=parseObservationProgram(raw,now);
 assert.equal(parsed.estimate.reason,'missing_intake');assert.equal(parsed.estimate.dataNeeds,undefined);
});

const {dailyBurnLogWindow,summarizeDailyBurnLogs}=load('utils/dailyBurnLoggedProgress.ts');
test('Daily Burn shows server counts and missing diary dates as plain text',async()=>{
 const x=data();x.items=x.items.filter(i=>!/^m(2|5)-/.test(i.meal_id));
 const p=parseObservationProgram(await invoke(x),now);
 assert.deepEqual(p.estimate.trackingProgress,{weightDays:28,spanDays:27,diary:{loggedDays:25,days:27}});
 const en=dashboardBurnGuidance(p,false,null,false);
 assert.match(en,/Food: 25 of 27 days logged/);assert.match(en,/2 missing days: Nov 4, Nov 7/);
 const sp=dashboardBurnGuidance(p,false,null,true);
 assert.match(sp,/Lo que llevas/);assert.match(sp,/Lo que te falta/);assert.match(sp,/2 días sin registro/);
});
test('new user weighs in today, keeps distinct days and only real unscheduled entries',()=>{
 const window=dailyBurnLogWindow('America/New_York',today,new Date(now));
 const entries=[{date:today,weight:81},{date:today,weight:81},{date:day(-1),weight:80}];
 const stats=summarizeDailyBurnLogs(window,entries,[{date:today,meal_items:[{calories:320,is_scheduled:false}]}]);
 assert.equal(stats.weightDays,0);assert.equal(stats.todaySaved,true);assert.equal(stats.foodDays,0);
 const text=dashboardBurnGuidance(null,false,'network',false,null,stats);
 assert.match(text,/Today’s weigh-in is saved/);assert.match(text,/Log 9 more weigh-ins/);assert.doesNotMatch(text,/could not|network|Check my records/i);
});
test('local tracking uses the journey start and local calendar; later check-ins update exact missing counts',()=>{
 const window=dailyBurnLogWindow('America/New_York',day(-24),new Date('2026-12-01T02:00:00Z'));
 assert.equal(window.today,today);
 const weights=[{date:day(-26),weight:80},...[-22,-20,-17,-15,-12,-10,-8,-6,-3,-1].map(n=>({date:day(n),weight:80}))];
 const meals=Array.from({length:21},(_,i)=>({date:day(i-22),meal_items:[{calories:600,is_scheduled:i===1},{calories:i===3?0:100,is_scheduled:true}]}));
 const stats=summarizeDailyBurnLogs(window,weights,meals);
 assert.equal(stats.weightDays,10);assert.equal(stats.spanDays,21);assert.deepEqual(stats.diary,{loggedDays:20,days:21});
 assert.match(dashboardBurnGuidance(null,false,'source_error',false,null,stats),/Food: 20 of 21 days logged/);
 assert.match(dashboardBurnGuidance(null,false,'source_error',false,null,stats),/1 missing diary day/);
});
test('personal counters are never fabricated on read failure or malformed data',async()=>{
 const raw=await invoke(data());
 raw.estimate.weightDays=100;
 assert.throws(()=>parseObservationProgram(raw,now),/invalid_observation/);
 assert.doesNotMatch(dashboardBurnGuidance(null,false,'source_error',false),/source_error|could not|more weigh-ins|0 recorded|Open|Check my records/i);
 assert.match(dashboardBurnGuidance({premium:false},false,null,false),/Premium/);
});
test('Dashboard info is informational only and review still sits below both metrics',()=>{
 const ui=fs.readFileSync(path.join(root,'components/ObservedActivityCard.tsx'),'utf8');
 assert.ok(ui.indexOf('Daily Burn')<ui.indexOf('<TdeeDashboardReviewCard'));
 assert.match(ui,/explanation=\{burnInfo\}/);
 assert.doesNotMatch(ui,/useRouter|reviewDiaryDate|check-in-form|burnActions|Check my records|intake target|couldn’t check/);
 const info=fs.readFileSync(path.join(root,'components/DashboardStatInfo.tsx'),'utf8');
 assert.doesNotMatch(info,/actions\.map/);
});

test('confirmed Free and paused accounts show actual progress only after local logs settle',()=>{
 const logged={weightDays:2,spanDays:3,todaySaved:false,foodDays:2,diary:{loggedDays:2,days:3},diaryMissing:[day(-2)],deficientWeeks:0,longestGap:3};
 for(const [program,en,es] of [[{premium:false,enabled:true},'Daily Burn is a Premium feature.','Daily Burn es una función Premium.'],[{premium:true,enabled:false},'Daily Burn is paused.','Daily Burn está en pausa.']]){
  for(const [spanish,reason] of [[false,en],[true,es]]){
   assert.equal(dashboardBurnGuidance(program,false,null,spanish),reason);
   const settled=dashboardBurnGuidance(program,false,null,spanish,null,logged);
   assert.ok(settled.startsWith(reason));
   assert.match(settled,spanish?/Pesajes: 2 días registrados.*Comida: 2 días recientes registrados/s:/Weigh-ins: 2 recorded days.*Food: 2 recent days logged/s);
   assert.doesNotMatch(settled,/What’s left|Lo que te falta|minimum|mínimo|missing|pendientes/i);
  }
 }
});
test('an unverified service response never claims Free or paused; eligible progress retains real remaining counts',()=>{
 const logged={weightDays:2,spanDays:3,todaySaved:false,foodDays:2,diary:{loggedDays:2,days:3},diaryMissing:[day(-2)],deficientWeeks:0,longestGap:3};
 for(const [program,error] of [[{premium:true,enabled:true},null],[{premium:false,enabled:false},'source_error']]){
  const summary=dashboardBurnGuidance(program,false,error,false,null,logged);
  assert.match(summary,/What’s left.*Log 8 more weigh-ins.*Your first and last weigh-ins need to be at least 21 days apart.*1 missing diary day/s);
  assert.doesNotMatch(summary,/Premium|paused|source_error/);
 }
});
test('first weigh-in credited exactly once; 21 days describe spacing rather than a zero-day count',async()=>{
 const logged=summarizeDailyBurnLogs(dailyBurnLogWindow('America/New_York',today,new Date(now)),[{date:today,weight:81}],[]);
 const empty=data();empty.checkIns=[];
 const server=parseObservationProgram(await invoke(empty),now);
 for(const program of [null,server]){
  const en=dashboardBurnGuidance(program,false,null,false,today,logged),es=dashboardBurnGuidance(program,false,null,true,today,logged);
  assert.match(en,/1 of 10 weigh-ins logged/);assert.match(en,/Log (?:at least )?9 more weigh-ins on different days/);
  assert.match(es,/1 de 10 pesajes registrados/);assert.match(es,/Registra (?:al menos )?9 pesajes más en días distintos/);
  assert.equal((en.match(/21 days apart/g)||[]).length,1);
  assert.equal((es.match(/al menos 21 días/g)||[]).length,1);
  assert.doesNotMatch(en,/0 of 21|Build 21 more days|Log (?:at least )?10 more/);
 }
});
