const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),ts=require('typescript');
const root=path.resolve(__dirname,'..'),loaded=new Map();
function load(p){const filename=path.resolve(root,p);if(loaded.has(filename))return loaded.get(filename).exports;const m=new Module(filename,module);loaded.set(filename,m);m.require=id=>id.startsWith('@/')?load(id.slice(2)+'.ts'):id.startsWith('.')?load(path.resolve(path.dirname(filename),id+(path.extname(id)?'':'.ts'))):require(id);m._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,filename);return m.exports;}
const {deriveDashboardJourney}=load('release-candidates/tdee-adaptive-review/dashboardJourney.ts'),{goalWeightCardMetrics,bindSavedJourneyProfile,savedJourneySetup}=load('utils/canonicalGoalWeight.ts'),{dashboardGoalArrival}=load('utils/dashboardArrivalEstimate.ts');
const {readJourneyCalculationWeight}=load('utils/readJourneyCalculationWeight.ts');
const {readShareGoalWeight}=load('utils/shareCanonicalGoalWeight.ts');
const {estimateFromSources}=load('supabase/functions/observed-snapshot-release/functions/dynamic-tdee/data.ts');
const profile={id:'fixture-owned',timezone:'America/New_York',journey_start_date:'2026-07-15',journey_start_weight:92,journey_restart_count:1,current_weight:77,goal_weight:78};
const day=n=>new Date(Date.parse('2026-07-15')+n*864e5).toISOString().slice(0,10);
const old=[{date:day(-4),weight:77},{date:day(-1),weight:76}],actual=[{date:day(1),weight:90},{date:day(5),weight:88}];
const derive=(today,rows)=>deriveDashboardJourney({today,journeyStartDate:profile.journey_start_date,startingWeightKg:profile.journey_start_weight,goalWeightKg:profile.goal_weight,checkIns:rows});
test('restart with an explicit different weight shows zero day one and uses the same baseline after the first new check-ins',()=>{
 const first=derive(day(0),old), start=goalWeightCardMetrics(first);
 assert.deepEqual(first.points,[]);assert.deepEqual([start.start.kg,start.currentKg,start.percent,start.remainingKg],[92,null,0,14]);
 const withChecks=derive(day(6),[...old,...actual]);
 assert.equal(bindSavedJourneyProfile(withChecks,profile.id,profile).startWeightKg,92);
 assert.equal(bindSavedJourneyProfile({...withChecks,startWeightKg:90},profile.id,profile).startWeightKg,92);
 assert.equal(bindSavedJourneyProfile(withChecks,'other',profile),null);
 assert.equal(bindSavedJourneyProfile(withChecks,profile.id,{...profile,journey_start_date:day(-1)}),null);
 const seen=goalWeightCardMetrics(withChecks);
 assert.deepEqual(withChecks.points,actual.map(x=>({date:x.date,kg:x.weight})));
 assert.deepEqual([seen.start.kg,seen.currentKg,seen.percent,seen.remainingKg],[92,88,29,10]);
 assert.equal(goalWeightCardMetrics(withChecks).start.kg,92);
 const plan={user_id:profile.id,is_active:true,goal_type:'lose',target_weight:78,start_journey_date:day(0),loss_rate_lbs_per_week:1};
 assert.equal(dashboardGoalArrival(first,day(0),profile.id,plan).status,'planned');
 assert.notEqual(dashboardGoalArrival(first,day(0),profile.id,{...plan,start_journey_date:day(-1)}).status,'planned');
 assert.equal(dashboardGoalArrival(derive(day(6),[...old,{date:day(5),weight:77}]),day(6),profile.id,plan).status,'reached');
});
test('Share follows the restarted baseline and reports zero without substituting old weigh-ins',async()=>{
 function mock(rows){const q={select:()=>q,eq:()=>q,not:()=>q,lte:()=>q,order:()=>q,limit:async()=>({error:null,data:rows})};return {from:()=>q};}
 assert.equal((await readShareGoalWeight(mock(old),profile.id,profile,new Date(day(0)+'T16:00Z'))).weightGoalProgress,0);
 assert.equal((await readShareGoalWeight(mock([...old,...actual]),profile.id,profile,new Date(day(6)+'T16:00Z'))).weightGoalProgress,29);
});
test('explicit macro review reads only current-journey check-ins, falling back to entered baseline instead of legacy current_weight',async()=>{
 const now=new Date(day(6)+'T02:00Z'), calls=[];
 function mock(row=null,error=null){
  const q={select:()=>q,eq:(...v)=>(calls.push(v),q),not:()=>q,lte:(...v)=>(calls.push(v),q),gte:(...v)=>(calls.push(v),q),order:()=>q,limit:()=>q,maybeSingle:async()=>({data:row,error})};
  return {auth:{getUser:async()=>({data:{user:{id:profile.id}}})},from:n=>(assert.equal(n,'check_ins'),q)};
 }
 assert.equal(await readJourneyCalculationWeight(mock(),profile,()=>true,now),92);
 assert.deepEqual(calls,[['user_id',profile.id],['date',day(5)],['date',day(0)]]);
 assert.equal(await readJourneyCalculationWeight(mock(actual[1]),profile,()=>true,now),88);
 await assert.rejects(readJourneyCalculationWeight(mock(old[1]),profile,()=>true,now),/not changed/);
 await assert.rejects(readJourneyCalculationWeight(mock(null,Error('offline')),profile,()=>true,now),/not changed/);
});
test('Daily Burn ignores old diary and weights and can estimate from the rebuilt journey window',()=>{
 function sample(days){
  const checkIns=days.map((n,i)=>({id:'w'+n,date:day(n),weight:n<0?70:92,created_at:day(n)+'T12:00:00Z',updated_at:null}));
  const meals=days.flatMap(n=>['breakfast','lunch','dinner'].map(meal_type=>({id:'m'+n+meal_type,date:day(n),meal_type})));
  return {timezone:profile.timezone,dateOfBirth:'1990-06-15',journeyStartDate:day(0),checkIns,trackers:[],trackerWeights:[],meals,items:meals.map(m=>({id:m.id,meal_id:m.id,calories:m.date<day(0)?500:800,is_scheduled:false}))};
 }
 const earlier=Array.from({length:23},(_,n)=>n-23), fresh=estimateFromSources(sample(earlier),new Date(day(0)+'T16:00Z'));
 assert.equal(fresh.kcalPerDay,null);assert.equal(fresh.reason,'insufficient_weights');
 const updated=estimateFromSources(sample([...earlier,...Array.from({length:26},(_,n)=>n)]),new Date(day(26)+'T16:00Z'));
 assert.equal(updated.kcalPerDay,2400);assert.equal(updated.reason,'ready');
});
test('all three Settings routes confirm new starting weight and date with one atomic, no-check-in write',()=>{
 for(const ext of ['','.ios','.android']){
  const src=fs.readFileSync(path.join(root,'app','settings'+ext+'.tsx'),'utf8');
  const handler=src.slice(src.indexOf('const saveStartDate ='),src.indexOf('const openStartDatePicker'));
  assert.match(handler,/parseJourneyWeight\(enteredWeight, unit, snapshot.profile.journey_start_weight\)/);
  assert.match(handler,/startDate === today \? weight : snapshot.profile.current_weight/);
  assert.match(handler,/await editor.run\('restart'/);
  assert.doesNotMatch(handler,/from\(|\.update\(/);
  assert.match(src,/<JourneyRestartDialog[\s\S]+?onConfirm=\{saveStartDate\}/s);
 }
});

test('verified same-owner Profile baseline can display during an observation read without inventing measurements',()=>{
 const date=day(0),setup=savedJourneySetup(profile.id,profile,date);
 assert.deepEqual(setup,{baseline:{date,kg:92},goalKg:78});
 assert.deepEqual(savedJourneySetup('other',profile,date),{baseline:null,goalKg:null});
 assert.equal(savedJourneySetup(profile.id,{...profile,journey_start_weight:null},date).baseline,null);
 const d=derive(date,[{date,weight:90}]);
 const bound=bindSavedJourneyProfile(d,profile.id,{...profile,journey_start_weight:null});
 const metrics=goalWeightCardMetrics(bound);
 assert.equal(metrics.currentKg,90);
 assert.equal(metrics.start,null);
 assert.equal(metrics.percent,null);
});
