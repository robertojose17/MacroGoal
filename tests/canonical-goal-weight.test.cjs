const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),ts=require('typescript');
const root=path.resolve(__dirname,'..');
function load(p){const file=path.resolve(root,p),m=new Module(file,module);m.require=id=>id.startsWith('.')?load(path.relative(root,path.resolve(path.dirname(file),id))+'.ts'):require(id);m._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file);return m.exports;}
const {deriveDashboardJourney}=load('release-candidates/tdee-adaptive-review/dashboardJourney.ts');
const {canonicalGoalWeight}=load('utils/canonicalGoalWeight.ts');
const {readShareGoalWeight}=load('utils/shareCanonicalGoalWeight.ts');
const profile={id:'owner',timezone:'America/New_York',journey_start_date:'2026-11-12',goal_weight:77,current_weight:94,journey_start_weight:100};
const today='2026-11-30',now=new Date('2026-12-01T03:00:00Z'); // still Nov 30 in New York
const checkIns=[{date:'2026-11-10',weight:90},{date:'2026-11-13',weight:80},{date:'2026-11-14',weight:0},{date:'2026-11-30',weight:78},{date:'2026-12-01',weight:70}];
const metrics=(checkIns,goalWeightKg=77)=>canonicalGoalWeight(deriveDashboardJourney({journeyStartDate:profile.journey_start_date,startingWeightKg:100,today,goalWeightKg,checkIns}));
test('Goal card starts at saved Profile weight and check-ins only change current weight',()=>{
 const d=metrics(checkIns);
 assert.deepEqual(d.start,{date:'2026-11-12',kg:100});
 assert.deepEqual([d.currentKg,d.goalKg,d.percent,d.remainingKg,d.reached,d.weightLostKg],[78,77,96,1,false,22]);
 assert.deepEqual(metrics([...checkIns,{date:'2026-11-12',weight:81}]).start,{date:'2026-11-12',kg:100});
 assert.equal(metrics([{date:'2026-11-10',weight:90}]).currentKg,null);
 assert.equal(metrics([{date:'2026-11-10',weight:90}]).start.kg,100);
});
test('moves away from loss and gain goals cannot count as forward progress',()=>{
 assert.equal(metrics([{date:today,weight:101}]).percent,0);
 assert.equal(metrics(checkIns,110).percent,0);
 assert.equal(metrics(checkIns,110).weightLostKg,null);
 assert.equal(metrics([{date:today,weight:75}]).reached,true);
 assert.equal(metrics([{date:today,weight:111}],110).reached,true);
 assert.equal(metrics([{date:today,weight:102}],110).percent,20);
});
test('actual Share data reader owner/date-scopes canonical check-ins and matches Dashboard engine',async()=>{
 const calls=[];
 function fakeDb(rows=checkIns) {
  const db={from:(table)=>{
   calls.push(['from',table]);
   const q={select:x=>(calls.push(['select',x]),q),eq:(k,v)=>(calls.push(['eq',k,v]),q),not:()=>q,lte:(k,v)=>(calls.push(['lte',k,v]),q),order:()=>q,limit:async()=>({error:null,data:rows.filter(x=>x.date<=today)})};
   return q;
  }};return db;
 }
 const share=await readShareGoalWeight(fakeDb(),'owner',profile,now);
 assert.deepEqual(share,{weightGoalProgress:metrics(checkIns).percent,weightLost:48.5});
 assert.deepEqual(calls.filter(x=>['from','eq','lte'].includes(x[0])),[['from','check_ins'],['eq','user_id','owner'],['lte','date',today]]);
 await assert.rejects(readShareGoalWeight(fakeDb(),'other',profile,now),/profile_unavailable/);
 const dash=fs.readFileSync(path.join(root,'components/GoalWeightCard.tsx'),'utf8');
 const card=fs.readFileSync(path.join(root,'app/share-progress.tsx'),'utf8');
 assert.match(dash,/goalWeightCardMetrics\(d\)/);
 assert.match(card,/readShareGoalWeight\(supabase, authUser.id, userData\)/);
 assert.doesNotMatch(card,/tracker_entries|userData\?\.current_weight/);
});

test('Share walks more than 500 check-ins with a stable date cursor',async()=>{
 const first='2024-03-01',t=Date.parse(first+'T00:00:00Z');
 const rows=Array.from({length:501},(_,i)=>({date:new Date(t+i*864e5).toISOString().slice(0,10),weight:i<500?80:78}));
 let cursor=null,pages=0;
 const db={from:name=>{assert.equal(name,'check_ins');const q={select:()=>q,eq:()=>q,not:()=>q,lte:()=>q,order:()=>q,gt:(field,value)=>{assert.equal(field,'date');cursor=value;return q;},limit:async size=>{pages++;return {data:rows.filter(x=>cursor===null||x.date>cursor).slice(0,size),error:null};}};return q;}};
 const r=await readShareGoalWeight(db,'owner',{...profile,journey_start_date:first},now);
 assert.equal(r.weightGoalProgress,96);assert.equal(pages,2);assert.equal(cursor,rows[499].date);
});

const {goalWeightCardMetrics}=load('utils/canonicalGoalWeight.ts');
test('Day 1 renders the saved baseline without mistaking older or missing check-ins for a current measurement',()=>{
 const journey=deriveDashboardJourney({journeyStartDate:profile.journey_start_date,startingWeightKg:100,today,goalWeightKg:77,checkIns:[checkIns[0]]});
 const d=goalWeightCardMetrics(journey);
 assert.deepEqual(d.baseline,{date:'2026-11-12',kg:100});
 assert.deepEqual([d.currentKg,d.goalKg,d.percent,d.remainingKg,d.reached,d.weightLostKg],[null,77,0,23,false,null]);
 assert.deepEqual(journey.points,[]);
 assert.equal(goalWeightCardMetrics({...journey,startWeightKg:null}).percent,null);
 assert.equal(goalWeightCardMetrics({...journey,goalWeightKg:100}).reached,false);
 assert.equal(goalWeightCardMetrics({...journey,goalWeightKg:null}).percent,null);
});
test('180 lb saved start stays separate from a same-day 179 lb check-in and 175 lb goal',()=>{
 const lb=.45359237, start=today, checkIns=[{date:start,weight:179*lb}];
 const d=deriveDashboardJourney({journeyStartDate:start,startingWeightKg:180*lb,today,goalWeightKg:175*lb,checkIns});
 const card=goalWeightCardMetrics(d);
 assert.deepEqual(card.baseline,{date:start,kg:180*lb});
 assert.equal(card.start.kg/lb,180);assert.equal(card.currentKg/lb,179);
 assert.equal(card.percent,20);assert.ok(Math.abs(card.remainingKg/lb-4)<1e-8);
 assert.equal(d.trend.count,1);assert.deepEqual(d.points,[{date:start,kg:179*lb}]);
 const noSetup=deriveDashboardJourney({journeyStartDate:start,today,goalWeightKg:175*lb,checkIns});
 assert.equal(noSetup.startWeightKg,null);
 const missing=goalWeightCardMetrics(noSetup);
 assert.equal(missing.start,null);assert.equal(missing.baseline,null);assert.equal(missing.percent,null);assert.equal(missing.currentKg/lb,179);
});
