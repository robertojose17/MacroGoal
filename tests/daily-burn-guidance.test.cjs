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
const {dailyBurnRequirements,dashboardBurnGuidance}=load('utils/dashboardBurnGuidance.ts');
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
test('the UI places review in the combined card, does not show generic availability warning, and date links use the existing diary',()=>{
 const ui=fs.readFileSync(path.join(root,'components/ObservedActivityCard.tsx'),'utf8'),review=fs.readFileSync(path.join(root,'components/TdeeDashboardReviewCard.tsx'),'utf8');
 assert.ok(ui.indexOf('Daily Burn')<ui.indexOf('<TdeeDashboardReviewCard'));
 assert.match(ui,/reviewDiaryDate:day/);
 assert.match(ui,/explanation=\{burnInfo\}[^>]*actions=\{burnActions\}/);
 assert.match(ui,/router.push\('\/check-in-form'\)/);
 assert.match(review,/No adjustment needed/);assert.match(review,/Adjustment recommended/);assert.doesNotMatch(review,/Review pending/);assert.match(review,/Your calorie and macro targets stay the same for now/);
 assert.doesNotMatch(review,/Analysis availability could not be verified/);
 for(const variant of ['','.ios','.android','.web']){
  const home=fs.readFileSync(path.join(root,'app/(tabs)/(home)/index'+variant+'.tsx'),'utf8');assert.match(home,/useDiaryReviewDate/);
 }
});

test('the information popup gets precise signed-in data actions including first-day, weight gap and diary dates',async()=>{
 const fresh=data();fresh.checkIns=[];
 const p=parseObservationProgram(await invoke(fresh),now);
 assert.match(dashboardBurnGuidance(p,false,null,false).lines[0],/10 more weigh-ins/);
 assert.match(dashboardBurnGuidance(p,false,null,true).lines[2],/21 días/);
 assert.deepEqual(dashboardBurnGuidance(p,false,null,false).actions,[{kind:'weight',label:'Log weight'}]);
 const x=data();x.items=x.items.filter(i=>!/^m(2|5)-/.test(i.meal_id));
 const d=parseObservationProgram(await invoke(x),now),presented=dashboardBurnGuidance(d,false,null,true);
 assert.match(presented.lines[0],/Completa 2 días/);
 assert.deepEqual(presented.actions.map(a=>a.day),[dates[2],dates[5]]);
 assert.match(presented.actions[0].label,new RegExp(dates[2]));
 assert.deepEqual(dashboardBurnGuidance(d,true,null,false).actions,[]);
 assert.deepEqual(dashboardBurnGuidance(d,false,'query failed',false).actions,[]);
 assert.deepEqual(dashboardBurnGuidance(parseObservationProgram(await invoke(x,true,false),now),false,null,false).actions,[]);
});

test('confirmed account-local same-day weights are acknowledged without prompting another weigh-in',async()=>{
 const fresh=data();fresh.checkIns=[];
 const p=parseObservationProgram(await invoke(fresh),now);
 const recorded=dashboardBurnGuidance(p,false,null,false,p.today);
 assert.match(recorded.lines[0],/Today.s weigh-in is saved/);
 assert.match(recorded.lines[2],/21 more days/);
 assert.deepEqual(recorded.actions,[]);
 const stale=data();stale.checkIns=stale.checkIns.slice(0,-4);
 const held=parseObservationProgram(await invoke(stale),now);
 assert.deepEqual(held.estimate.dataNeeds,{kind:'weigh_in',minimumNewDates:1,minimumExtraSpanDays:0,distributed:false});
 const seen=dashboardBurnGuidance(held,false,null,true,held.today);
 assert.match(seen.lines[1],/Consulta Daily Burn mañana/);
 assert.deepEqual(seen.actions,[]);
 assert.equal(dashboardBurnGuidance(held,false,null,false,day(-1)).actions[0].kind,'weight');
});


test('general instructions match the estimate rules and do not invent account-specific missing totals',()=>{
 let needed;
 estimateDynamicTdee({today,weights:[],intake:[]},need=>needed=need);
 assert.equal(needed.distributed,true);
 const en=dailyBurnRequirements(false),es=dailyBurnRequirements(true);
 assert.match(en[0],new RegExp('at least '+needed.minimumNewDates+' weigh-ins'));
 assert.match(en[0],new RegExp('at least '+needed.minimumExtraSpanDays+' days'));
 assert.match(es[0],/2 pesajes por semana y sin pasar más de 7 días/);
 assert.match(en[1],/each day from your first weigh-in through the day before your last weigh-in/);
 assert.match(es[1],/cada día desde el primer pesaje hasta el día anterior al último/);
 const ui=fs.readFileSync(path.join(root,'components/ObservedActivityCard.tsx'),'utf8');
 assert.match(ui,/burn===null\?dailyBurnRequirements\(es\):\[\]/);
 assert.match(ui,/Check my records/);
 assert.match(ui,/Open food diary/);
});
