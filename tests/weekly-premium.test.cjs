const assert=require('node:assert/strict');
const test=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const {createRequire}=require('node:module');
const cache=new Map();
function source(name){return fs.readFileSync(path.resolve(__dirname,'..',name),'utf8');}
function load(name){
  const real=path.resolve(__dirname,'..',name);
  if(cache.has(real))return cache.get(real);
  const exports={};cache.set(real,exports);
  const local=createRequire(real);
  const requireLocal=(p)=>p.startsWith('.')&&fs.existsSync(path.resolve(path.dirname(real),p+'.ts'))
    ?load(path.relative(path.resolve(__dirname,'..'),path.resolve(path.dirname(real),p+'.ts')))
    :local(p);
  new Function('exports','require',ts.transpileModule(source(name),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText)(exports,requireLocal);
  return exports;
}
const {planningWeekDates,planningDateDisplay,selectPlanningDayItems,commitPlanningDay}=load('utils/planningCalendar.ts');
const policy=load('utils/weeklyPremiumPolicy.ts');
const {buildStarterWeek,starterWeekConflicts}=load('utils/weeklyMenu.ts');
const {buildSelectedGroceryList}=load('utils/planningGroceries.ts');
const week=planningWeekDates(0,planningDateDisplay('2026-12-14'));
test('one distinct date per Monday–Sunday week, not a rolling seven-day timer',()=>{
  assert.equal(policy.exceedsScheduleLimit([week[0]]),false);
  assert.equal(policy.exceedsScheduleLimit([week[0],week[0]]),false);
  assert.equal(policy.exceedsScheduleLimit([week[0],week[6]]),true);
  assert.equal(policy.exceedsScheduleLimit([week[6],'2026-12-21']),false);
  assert.equal(policy.addingAnotherDate(week[1],[week[0]]),true);
  assert.equal(policy.addingAnotherDate(week[0],[week[0],week[2]]),false);
  assert.equal(policy.addingAnotherDate('2026-12-21',[week[6]]),false);
});
test('seven actual menus; deliberate 3/2/2 pattern and English/Spanish numerical parity',()=>{
  const days=buildStarterWeek(week), es=buildStarterWeek(week,true);
  const summary=d=>d.items.map(x=>[x.food_name,x.grams]);
  assert.equal(days.length,7);
  assert.deepEqual(days.map(d=>d.totals),es.map(d=>d.totals));
  assert.notEqual(days[0].items[0].food_name,es[0].items[0].food_name);
  assert.deepEqual(summary(days[0]),summary(days[2]));
  assert.deepEqual(summary(days[3]),summary(days[4]));
  assert.deepEqual(summary(days[5]),summary(days[6]));
  assert.notDeepEqual(summary(days[0]),summary(days[3]));
  assert.notDeepEqual(summary(days[3]),summary(days[5]));
  for(const day of days){
    assert.equal(new Set(day.items.map(x=>x.meal_type)).size,4);
    assert(day.items.every(x=>x.date===day.date&&x.grams>0&&x.quantity===1));
  }
});
test('a missing or duplicated date cannot silently become day one',()=>{
  assert.throws(()=>buildStarterWeek(week.slice(0,6)),/weekly_preview_missing_days/);
  assert.throws(()=>buildStarterWeek([...week.slice(0,6),week[5]]),/weekly_preview_missing_days/);
  assert.throws(()=>buildStarterWeek([...week].reverse()),/weekly_preview_missing_days/);
});
test('grocery and meal scheduling use the exact same portions and source dates',()=>{
  const days=buildStarterWeek(week);
  const rows=days.flatMap(d=>d.items.map((r,i)=>({...r,id:d.date+'-'+i,plan_id:'plan'})));
  const list=buildSelectedGroceryList('Week',rows,week.map(date=>({date,planId:'plan'})));
  assert.deepEqual(list.unresolved_dates,[]);
  for(const date of week) assert.deepEqual(selectPlanningDayItems(rows,date),rows.filter(x=>x.date===date));
  const all=list.categories.flatMap(x=>x.items);
  const grams=(name)=>all.find(x=>x.name.toLowerCase()===name.toLowerCase())?.amount;
  assert.equal(grams('Cooked brown rice'),600);
  assert.equal(grams('Cooked quinoa'),420);
  assert.equal(grams('Cooked whole-wheat pasta'),420);
  assert.equal(grams('Grilled chicken breast'),1000);
});
test('verified portions scale from archived nutrient data, not a calorie target',()=>{
  const chicken=buildStarterWeek(week)[0].items.find(x=>x.food_name==='Grilled chicken breast');
  assert.equal(chicken.calories,chicken.nutrition_snapshot.nutriments['energy-kcal_100g']*1.6);
  assert.equal(chicken.grams,160);
  assert.equal(chicken.fiber,0);
});
test('manual conflicts are preserved, and a known already-started plan can resume',()=>{
  const assignments=[{date:week[0],meal_plan_id:'ours'},{date:week[2],meal_plan_id:'other'}];
  assert.deepEqual(starterWeekConflicts(week,assignments,null),[week[0],week[2]]);
  assert.deepEqual(starterWeekConflicts(week,assignments,'ours'),[week[2]]);
});
test('planner passes explicit dates; retries preserve the existing project conflict lock',async()=>{
  const calls=[];
  const rpc=async (name,args)=>{
    calls.push([name,args]);return {error:null,data:{status:args.p_action==='assign'?'assigned':'unchanged',inserted:0,updated:0,removed:0}};
  };
  await commitPlanningDay('owner',week[0],'plan',null,'assign',rpc);
  await commitPlanningDay('owner',week[0],'plan','plan','schedule',rpc);
  assert.deepEqual(calls.map(([,args])=>[args.p_date,args.p_expected_plan_id,args.p_action]),[[week[0],null,'assign'],[week[0],'plan','schedule']]);
});
test('both native views separate pending rows and reuse the existing Food check',()=>{
  for(const platform of ['ios','android']){
    const s=source('app/(tabs)/(home)/index.'+platform+'.tsx');
    assert.match(s,/allFoodItems\.filter\(item=>item\.is_scheduled===true\)/);
    assert.match(s,/allFoodItems\.filter\(item=>item\.is_scheduled!==true\)/);
    assert.match(s,/onPress=\{\(\)=>void handleMarkEaten\(item\)\}/);
    assert.match(s,/await confirmScheduledFood\(item\.pendingConfirmation\)/);
    assert.match(s,/if\(confirmed && isToday\(\)/);
    assert.match(s,/addingAnotherDate\(date,Object\.keys\(planning\.assignments\)\)/);
    assert.match(s,/createManualMealPlan/);
  }
});
test('Grocery checks entitlement before fetching; preview does not sell on focus',()=>{
  const g=source('app/meal-plan-grocery.tsx'),p=source('app/template-plan-detail.tsx'),w=source('app/weekly-plan-preview.tsx'),s=source('app/subscription.tsx');
  assert(g.indexOf('if(!canLoad)return;')<g.indexOf('await getGroceryList'));
  assert.doesNotMatch(p,/router\.replace\(premiumEntry\('template_plan'\)/);
  assert(w.indexOf("router.push(planningUpgrade('week'))")<w.indexOf('await saveCompleteMealPlan'));
  assert.match(w,/starterWeekConflicts[\s\S]*if\(blocked\.length\)[\s\S]*return;/);
  assert.equal((s.match(/if\(returnToPlanning&&router\.canGoBack\(\)\)\{router\.back\(\);return;\}/g)||[]).length,2);
});
