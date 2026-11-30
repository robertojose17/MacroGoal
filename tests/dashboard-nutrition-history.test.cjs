const {test}=require('node:test'), assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),ts=require('typescript'),Module=require('node:module');
const root=path.resolve(__dirname,'..');
function load(filename){const m=new Module(filename,module);m.filename=filename;m.require=id=>id.startsWith('.')?load(path.resolve(path.dirname(filename),id)+(path.extname(id)?'':'.ts')):require(id);m._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,filename);return m.exports;}
const {consumedNutrition,consistencyHistory,asCalendarDate}=load(path.join(root,'utils/dashboardNutrition.ts'));
const start='2026-11-19',end='2026-11-22';
const plan=(date,c,p,is_scheduled=false)=>({date,meal_items:[{calories:c,protein:p,is_scheduled}]});
const goal=(id,created_at,daily_calories,protein_g,is_active=false)=>({id,created_at,daily_calories,protein_g,base_daily_calories:daily_calories,is_active});
const goals=[goal('old','2026-11-20T03:00Z',2000,100),goal('new','2026-11-22T03:00Z',2400,120,true)];
const run=(meals,overrides={})=>consistencyHistory({meals,goals,adjustments:[],start,end,today:end,timezone:'America/New_York',...overrides});
test('Dashboard totals exclude every scheduled item, count the item once when logged',()=>{
 assert.deepEqual(consumedNutrition([plan(end,40,20),plan(end,890,76,true)]),{calories:40,protein:20,hasMeals:true});
 assert.deepEqual(consumedNutrition([plan(end,890,76,true)]),{calories:0,protein:0,hasMeals:false});
 assert.equal(consumedNutrition([plan(end,890,76,null)]).calories,890);
});
test('same-day newest accepted nutrition targets use profile timezone without retroactively scoring earlier days',()=>{
 const res=run([plan(start,2000,100),plan('2026-11-20',2000,100),plan('2026-11-21',2400,120),plan(end,2400,120)]);
 assert.deepEqual([res.score,res.totalDays,res.scoredDays,res.calorieOnTargetDays,res.proteinOnTargetDays],[100,4,4,4,4]);
});
test('missing historical targets exclude tracked day and disclose partial coverage; no records stay zero',()=>{
 const res=run([plan(start,2000,100),plan('2026-11-20',2000,100),plan('2026-11-21',1000,100,true),plan(end,2400,120)],{goals:[goal('new','2026-11-20T13:00Z',2000,100),goals[1]]});
 assert.deepEqual([res.score,res.totalDays,res.scoredDays,res.trackedDays,res.trackedWithTargets],[67,4,3,3,2]);
});
test('legacy adjusted period does not assign inferred protein targets',()=>{
 const res=run([plan(start,2000,100),plan('2026-11-20',2000,100),plan('2026-11-21',2400,120),plan(end,2400,120)],{goals:[{...goals[0],last_adaptive_update:'2026-11-20T18:00Z'},goals[1]]});
 assert.deepEqual([res.score,res.scoredDays,res.totalDays],[100,2,4]);
});
test('an accepted TDEE goal snapshot uses the prescribed goal, not its baseline intake anchor',()=>{
 const res=run([plan('2026-11-21',2400,120),plan(end,2400,120)],{goals:[goals[0],{...goals[1],base_daily_calories:1900,last_adaptive_update:'2026-11-21'}]});
 assert.equal(res.calorieOnTargetDays,2);
 assert.equal(res.proteinOnTargetDays,2);
 assert.equal(res.scoredDays,4);
});
test('valid journey date only and actual entry sources select consumption state without default targets',()=>{
 assert.equal(asCalendarDate('2026-02-31'),null);assert.equal(asCalendarDate(start),start);
 const dash=fs.readFileSync(path.join(root,'app/(tabs)/dashboard.tsx'),'utf8'),score=fs.readFileSync(path.join(root,'components/ConsistencyScore.tsx'),'utf8');
 assert.match(dash,/meal_items\(calories, protein, is_scheduled\)/);assert.match(dash,/consumedNutrition\(mealsData/);
 assert.match(score,/select\('journey_start_date,timezone'\)/);assert.doesNotMatch(score,/daily_calories \|\| 2000|protein_g \|\| 150|goalData\?\.start_date/);
});
