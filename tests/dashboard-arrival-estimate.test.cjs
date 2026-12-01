const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),ts=require('typescript');
const root=path.resolve(__dirname,'..');function load(relative){const file=path.resolve(root,relative),m=new Module(file,module);m.require=id=>id.startsWith('.')?load(path.relative(root,path.resolve(path.dirname(file),id))+'.ts'):require(id);m._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file);return m.exports;}
const {deriveDashboardJourney:derive}=load('release-candidates/tdee-adaptive-review/dashboardJourney.ts'),{dashboardArrivalEstimate:eta,dashboardGoalArrival:cardEta,localCalendarDate}=load('utils/dashboardArrivalEstimate.ts'),{dashboardBurnStatus:burn}=load('utils/dashboardBurnStatus.ts');
const day=(n)=>new Date(Date.UTC(2024,1,13+n)).toISOString().slice(0,10);
function fixture(rate=-.7,goal=77,today=day(16)){return derive({journeyStartDate:null,today,goalWeightKg:goal,checkIns:Array.from({length:9},(_,i)=>({date:day(i*2),weight:80+rate/7*i*2}))});}
test('observed loss and gain yield conditional dates without journey-start substitution',()=>{const d=fixture();assert.equal(d.startWeightKg,null);assert.deepEqual(eta(d,day(16)),{status:'estimated',date:'2024-03-14',daysFromLatest:14});const gain=fixture(.7,83);assert.equal(eta(gain,day(16)).date,'2024-03-14');});
test('calendar leap-day/UTC arithmetic and display kg/lb invariance',()=>{const d=fixture(-.7,78.3);assert.equal(eta(d,'2024-02-29').date,'2024-03-01');const kgPerLb=.45359237,roundtrip=structuredClone(d);roundtrip.currentWeightKg=roundtrip.currentWeightKg/kgPerLb*kgPerLb;roundtrip.points=roundtrip.points.map(p=>({...p,kg:p.kg/kgPerLb*kgPerLb}));roundtrip.goalWeightKg=roundtrip.goalWeightKg/kgPerLb*kgPerLb;assert.equal(eta(roundtrip,'2024-02-29').date,eta(d,'2024-02-29').date);assert.equal(localCalendarDate(new Date(2024,1,29,23)), '2024-02-29');});
test('zero/opposite/near-zero trends never divide by zero or invent useful dates',()=>{assert.equal(eta(fixture(0,77),day(16)).reason,'direction');assert.equal(eta(fixture(.7,77),day(16)).reason,'direction');assert.equal(eta(fixture(-.000001,77),day(16)).reason,'horizon');});
test('fresh exact goal is reached without start; stale does not assert current arrival',()=>{const d=fixture(-.7,78.4);assert.equal(eta(d,day(16)).status,'reached');assert.equal(eta(d,day(24)).status,'unavailable');});
test('insufficient/invalid/stale/future and past extrapolation fail closed',()=>{const d=fixture();assert.equal(eta({...d,points:d.points.slice(-3)},day(16)).status,'unavailable');for(const bad of [null,{...d,currentWeightKg:Infinity},{...d,goalWeightKg:0},{...d,currentWeightDate:'2024-02-28'}])assert.equal(eta(bad,day(16)).status,'unavailable');assert.equal(eta(d,'2024-02-30').status,'unavailable');assert.equal(eta(d,day(15)).status,'unavailable');assert.equal(eta(d,day(24)).status,'unavailable');assert.equal(eta(fixture(-.7,78.3),day(18)).reason,'past');});
test('Burn paused missing-intake is actionable data state, never overrides authority',()=>{const program={premium:true,enabled:true,estimate:{status:'paused',reason:'missing_intake'}};assert.equal(burn({program,loading:false,error:null},false),'More food records needed');assert.equal(burn({program,loading:false,error:null},true),'Faltan registros de comida');for(const p of [null,{...program,premium:false},{...program,enabled:false}])assert.equal(burn({program:p,loading:false,error:null},false),'Unavailable');assert.equal(burn({program,loading:false,error:'failure'},false),'Unavailable');assert.equal(burn({program,loading:true,error:null},false),'Loading…');});
test('Burn short states require exact status/reason pairing and reject unknown holds',()=>{for(const [status,reason,expected] of [['collecting','insufficient_weights','More weigh-ins needed'],['collecting','insufficient_history','More weigh-ins needed'],['stale','stale_weight','Recent weigh-in needed'],['estimated','ready',null],['paused','unstable_weight','Unavailable'],['paused','private_reason','Unavailable'],['estimated','missing_intake','Unavailable']])assert.equal(burn({program:{premium:true,enabled:true,estimate:{status,reason}},loading:false,error:null},false),expected);});

test('explicit presentation horizon includes365days and excludes366 without changing trend gates',()=>{assert.equal(eta(fixture(-.7,41.9),day(16)).daysFromLatest,365);assert.equal(eta(fixture(-.7,41.8),day(16)).reason,'horizon');const d=fixture();assert.equal(eta({...d,points:d.points.slice(1)},day(16)).status,'estimated');assert.equal(eta({...d,points:d.points.slice(2)},day(16)).status,'unavailable');});

test('overshoot reached uses fresh data and the first canonical check-in on or after the journey date',()=>{
 for(const [rate,goal] of [[-.7,79],[.7,81]]){const d=fixture(rate,goal);d.journeyStartDate=d.points[0].date;d.startWeightKg=d.points[0].kg;assert.equal(eta(d,day(16)).status,'reached');assert.equal(eta(d,day(24)).status,'unavailable');assert.equal(eta({...d,startWeightKg:null,journeyStartDate:null},day(16)).status,'unavailable');assert.equal(eta({...d,startWeightKg:goal},day(16)).status,'reached');assert.equal(eta({...d,journeyStartDate:day(-1)},day(16)).status,'reached');}
});

const newJourney={journeyStartDate:'2026-12-01',startingWeightKg:80,today:'2026-12-01',goalWeightKg:75,checkIns:[]};
const plan={user_id:'a',is_active:true,goal_type:'lose',start_journey_date:newJourney.journeyStartDate,target_weight:75,loss_rate_lbs_per_week:1};
test('saved owner- and journey-matched loss pace yields a labeled plan even with no recorded weigh-ins',()=>{
 const d=derive(newJourney);assert.equal(eta(d,newJourney.today).status,'unavailable');
 assert.deepEqual(cardEta(d,newJourney.today,'a',plan),{status:'planned',date:'2027-02-17'});
 assert.deepEqual(d.points,[]);
 for(const invalid of [{user_id:'b'},{start_journey_date:'2026-11-30'},{target_weight:74},{target_weight:NaN},{goal_type:'gain'},{goal_type:'maintain'},{is_active:false},{loss_rate_lbs_per_week:0},{loss_rate_lbs_per_week:NaN},{loss_rate_lbs_per_week:3}])
   assert.equal(cardEta(d,newJourney.today,'a',{...plan,...invalid}).status,'unavailable');
 assert.equal(cardEta(d,'2027-02-18','a',plan).status,'unavailable');
});
test('qualified observed progress wins over plan; a sufficiently measured opposite trend is not disguised as a plan date',()=>{
 const day=new Date(Date.UTC(2026,11,17)).toISOString().slice(0,10);
 for(const signed of [-1,1]){
  const checked=derive({...newJourney,today:day,checkIns:Array.from({length:9},(_,i)=>({date:new Date(Date.UTC(2026,11,1+i*2)).toISOString().slice(0,10),weight:80+signed*i*.2}))});
  const output=cardEta(checked,day,'a',plan);
  if(signed===-1)assert.equal(output.status,'estimated');
  else assert.deepEqual(output,{status:'unavailable',reason:'direction'});
 }
});
