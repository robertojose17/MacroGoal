const fs=require('fs'),path=require('path'),Module=require('module'),assert=require('node:assert/strict'),ts=require('typescript');
process.chdir(path.resolve(__dirname,'..'));
const f='supabase/functions/observed-snapshot-release/functions/';
const cache=new Map();
function load(p){const filename=path.resolve(p);if(cache.has(filename))return cache.get(filename).exports;const m=new Module(filename,module);cache.set(filename,m);m.filename=filename;m.require=id=>id.startsWith('.')?load(path.resolve(path.dirname(filename),id)):require(id);m._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,filename);return m.exports;}
const {createObservationHandler}=load(f+'observed-program/handler.ts'),{deriveDashboardJourney:derive}=load('release-candidates/tdee-adaptive-review/dashboardJourney.ts');
const today='2026-11-30',now=new Date(today+'T16:00:00Z'),snapshot={capturedAt:now.toISOString()};
function day(n){return new Date(Date.parse(today+'T12:00:00Z')+n*86400000).toISOString().slice(0,10)}
const base={today,journeyStartDate:day(-40)};
const sql=fs.readFileSync('supabase/migrations/20261130131339_daily_burn_canonical_dashboard_checkins.sql','utf8');
assert.match(sql,/FROM public\.check_ins w/);
assert.match(sql,/w\.user_id=actor AND w\.weight IS NOT NULL/);
assert.match(sql,/FROM public\.meals m/);
assert.match(sql,/FROM public\.meal_items i/);
assert.doesNotMatch(sql,/public\.(trackers|tracker_entries)|SECURITY DEFINER|public\.automatic_get_tdee_snapshot_v1/);
assert.match(sql,/'trackers','\[\]'::jsonb,'trackerWeights','\[\]'::jsonb/);
const runtime=fs.readFileSync(f+'observed-program/runtime.ts','utf8');
assert.match(runtime,/handleAutomaticObservation[\s\S]+rpc\('automatic_get_daily_burn_checkin_snapshot_v1'\)/);
assert.match(runtime,/handleObservation[\s\S]+rpc\('observed_get_tdee_snapshot_v1'\)/);
function seed(cal, slope=0) {
 const dates=Array.from({length:28},(_,i)=>day(i-28)),checkIns=dates.map((date,i)=>({id:'w'+i,date,weight:80+slope*i,created_at:date+'T12:00:00Z',updated_at:null}));
 const meals=dates.flatMap((date,i)=>['breakfast','lunch','dinner'].map((meal_type,j)=>({id:'m'+i+'-'+j,date,meal_type})));
 return {timezone:'America/New_York',dateOfBirth:'1990-06-15',journeyStartDate:day(-40),checkIns,trackers:[],trackerWeights:[],meals,items:meals.map(m=>({id:'i'+m.id,meal_id:m.id,calories:cal/3,is_scheduled:false}))};
}
async function via(sources,premium=true) {
 const ownerId='synthetic-private-owner';
 const context={ownerId,analysisMode:'automatic-v1',premium,enabled:true,today,reviewDay:0,nextReviewDate:today,reviewDue:false,currentGoal:null,proposal:null,safety:{enabled:false,eligibility:'unverified'},fingerprint:'a'.repeat(64)};
 const x={version:'observed-snapshot-v1',ownerId,capturedAt:snapshot.capturedAt,context,sources,sourceFingerprint:'b'.repeat(64),counts:Object.fromEntries(['checkIns','trackers','trackerWeights','meals','items'].map(k=>[k,sources[k].length]))};
 const run=createObservationHandler({authenticate:async()=>ownerId,context:async()=>context,snapshot:async()=>x,settings:async()=>{throw new Error('unexpected mutation');}},true);
 const ret=await run(new Request('https://example.invalid/?mode=automatic-program-v1&_='+now.getTime(),{headers:{authorization:'Bearer fixture'}}));
 const j=await ret.json();assert.equal(ret.status,200,JSON.stringify(j));assert.equal(j.proposal,null);assert.equal(j.currentGoal,null);return j.estimate;
}
(async()=>{
 const cases=[
 ['maintenance, 2400 kcal',seed(2400),'ready',2400],
 ['changed meals, 2700 kcal',seed(2700),'ready',2700],
 ['loss',seed(2400,-.06),'ready',2850],
 ['gain',seed(2400,.06),'ready',1950],
 ['missing day',(()=>{const x=seed(2400);x.items=x.items.filter(i=>!i.meal_id.startsWith('m3-'));return x})(),'missing_intake',null],
 ['incomplete day',(()=>{const x=seed(2400);x.items=x.items.filter(i=>!/^m3-[12]$/.test(i.meal_id));return x})(),'possible_partial_logging',null],
 ['stale weigh-in',(()=>{const x=seed(2400);x.checkIns=x.checkIns.slice(0,-3);return x})(),'stale_weight',null],
 ];
 for(const [name,src,reason,kcal] of cases){const a=await via(src);assert.equal(a.reason,reason,name);assert.equal(a.kcalPerDay,kcal,name);console.log('PASS Burn:',name,a.kcalPerDay??a.reason);}
 assert.equal(await via(seed(2400),false),null);
 for(const slope of [-.06,0,.06]){
 const weights=seed(2400,slope).checkIns;
 const actual=derive({...base,journeyStartDate:day(-40),checkIns:[{date:day(-100),weight:190},...weights,{date:day(1),weight:50}],currentWeight:500});
 assert.equal(actual.trend.status,'estimated');assert.ok(Math.abs(actual.trend.kgPerWeek-slope*7)<1e-9);assert.equal(actual.currentWeightDate,day(-1));
 console.log('PASS trend:',actual.trend.kgPerWeek.toFixed(2),'kg/week');}
 assert.equal(derive({...base,journeyStartDate:day(-40),checkIns:seed(2400).checkIns.slice(0,5)}).trend.status,'insufficient');
 const first=seed(2400,-.06).checkIns;const latest=first.at(-1);
 assert.equal(derive({...base,journeyStartDate:day(-40),checkIns:[...first.slice(0,-1),{...latest,weight:79}]}).currentWeightKg,79);
 console.log('PASS trend: stale hidden; latest changed check-in visible; future/profile ignored');
})().catch(e=>{console.error(e);process.exitCode=1;});
