const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript'),vm=require('node:vm');
const root='supabase/functions/observed-snapshot-release/functions/';
function moduleOf(file,imports={},globals={}){
 const src=fs.readFileSync(root+file,'utf8'),exports={};
 const out=ts.transpileModule(src,{fileName:file,reportDiagnostics:true,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});
 assert.deepEqual(out.diagnostics,[]);
 vm.runInNewContext(out.outputText,{exports,require:key=>imports[key],Date,Number,console,...globals});
 return exports;
}
const owner='synthetic',today='2026-11-30',now=new Date(today+'T12:00:00Z');
const row=(id,date,weight,user_id=owner)=>({id,date,weight,updated_at:today,user_id});
const initial=[row('A','2026-11-01',80),row('B','2026-11-26',79),row('C','2026-12-01',150),row('D','2026-11-20',100,'other'),row('E','2026-11-29',null)];
for(const path of ['preview-progress','progress-intelligence'])test(path+' uses only valid dated kg check-ins, and does not claim a legacy fallback',()=>{
 const {resolveWeightSource}=moduleOf(path+'/weightSource.ts');
 const r=resolveWeightSource([row('old','2026-11-24',80),{...row('new','2026-11-24',79),updated_at:'2026-11-30T18:00:00Z'},row('bad','2026-11-25',-1),row('bad2','bad',40),row('odd','2026-11-27',2900),row('ok','2026-11-29',77)]);
 assert.equal(r.usedLegacyFallback,false);
 assert.equal(JSON.stringify(r.points),JSON.stringify([{date:'2026-11-24',weightLbs:79/0.45359237},{date:'2026-11-29',weightLbs:77/0.45359237}]));
});
function db(rows) {
 const calls=[];
 return {calls,from(table){
  assert.ok(['users','goals','check_ins','meals','meal_items','tdee_estimates'].includes(table),table);
  calls.push(table);const predicates=[];let single=false;
  const sample=table==='check_ins'?rows:table==='users'?[{id:owner,timezone:'UTC',journey_start_date:'2026-11-15'}]:[];
  const q={select:()=>q,eq:(k,v)=>(predicates.push(r=>r[k]===v),q),gt:(k,v)=>(predicates.push(r=>r[k]>v),q),
   lte:(k,v)=>(predicates.push(r=>r[k]<=v),q),lt:(k,v)=>(predicates.push(r=>r[k]<v),q),gte:(k,v)=>(predicates.push(r=>r[k]>=v),q),not:(k,op,v)=>(assert.equal(op,'is'),predicates.push(r=>r[k]!==v),q),
   order:()=>q,limit:()=>q,range:()=>q,single:()=>{single=true;return q},maybeSingle:()=>{single=true;return q},
   then:(yes,no)=>{const found=sample.filter(r=>predicates.every(p=>p(r)));return Promise.resolve({count:found.length,data:single?found[0]??null:found,error:null}).then(yes,no);}
  };return q;
 }};
}
test('legacy general progress and current observed/preview runtime fetch only owner check-ins and ignore future weights',async()=>{
 const d=db(initial);
 const legacy=moduleOf('progress-intelligence/queries.ts');
 // fetchAllData uses server time; fixed now makes future/eligible-day behavior deterministic.
 const js=ts.transpileModule(fs.readFileSync(root+'progress-intelligence/queries.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports={}; class FakeDate extends Date{constructor(...v){super(...(v.length?v:[now.getTime()]));}}
 vm.runInNewContext(js,{exports,require:()=>({}),Date:FakeDate});
 assert.equal(typeof legacy.fetchAllData,'function');
 const old=await exports.fetchAllData(d,owner);
 assert.deepEqual(Array.from(old.checkInWeights,x=>x.id),['A','B']);
 const current=moduleOf('preview-progress/queries.ts',{
  '../dynamic-tdee/data.ts':{todayInZone:()=>today},
  '../_shared/dynamic-tdee.ts':{dayNumber:s=>Date.parse(s)/86400000,dateForDay:n=>new Date(n*86400000).toISOString().slice(0,10)},
 });
 const observed=await current.fetchPreviewData(d,owner,now);
 assert.deepEqual(Array.from(observed.journeyCheckIns,x=>x.id),['A','B']);
 assert.deepEqual(Array.from(observed.checkInWeights,x=>x.id),['B']);
 assert.equal('trackerWeights' in observed,false);
 assert.equal('trackerWeights' in old,false);
 assert.equal(d.calls.filter(x=>x==='check_ins').length,2);
});
test('all three route handlers feed check-ins to progress without touching adaptive dispatch',()=>{
 for(const f of ['progress-intelligence/legacy-handler.ts','observed-progress/handler.ts','preview-progress/handler.ts']){
  const s=fs.readFileSync(root+f,'utf8');
  assert.match(s,/resolveWeightSource\(checkInWeights\)/);
  assert.doesNotMatch(s,/trackerWeights|legacy_weight_fallback/);
  moduleOf(f); // Only top-level syntax and imports run here.
 }
});

test('archived program preview retains its contract with only canonical weight data',async()=>{
 const d=db(initial);
 const {readPreviewSources}=moduleOf('preview-program/runtime.ts',{
  'npm:@supabase/supabase-js@2.83.0':{createClient:()=>d},
  './handler.ts':{createPreviewHandler:x=>x},
  '../dynamic-tdee/data.ts':{todayInZone:()=>today},
  '../_shared/dynamic-tdee.ts':{dayNumber:s=>Date.parse(s)/86400000,dateForDay:n=>new Date(n*86400000).toISOString().slice(0,10)},
 },{Deno:{env:{get:()=>''}}});
 const observed=await readPreviewSources(owner,'Bearer synthetic',now);
 assert.deepEqual(Array.from(observed.checkIns,x=>x.id),['A','B']);
 assert.equal(observed.trackers.length,0);assert.equal(observed.trackerWeights.length,0);
 assert.equal(d.calls.filter(x=>x==='check_ins').length,1);
});
test('the five native tab routes and their shared client tree never call the legacy table',()=>{
 for(const f of ['app/(tabs)/_layout.tsx','app/(tabs)/_layout.ios.tsx']) {
  const names=Array.from(fs.readFileSync(f,'utf8').matchAll(/<Tabs\.Screen\s+name="([^"]+)"(?:(?!<Tabs\.Screen)[\s\S])*?>/g),m=>m[1]);
  assert.deepEqual(names.slice(0,5),['dashboard','(home)','coach','check-ins','profile']);
 }
 for(const dir of ['app','components','hooks','utils','contexts']){
  const files=fs.readdirSync(dir,{recursive:true}).filter(x=>/\.tsx?$/.test(x)&&!/\.test\./.test(x));
  for(const f of files) assert.doesNotMatch(fs.readFileSync(dir+'/'+f,'utf8'),/\btracker_entries\b/,dir+'/'+f);
 }
 assert.doesNotMatch(fs.readFileSync('app/(tabs)/dashboard.tsx','utf8'),/currentWeightKg=\{user\.current_weight/);
});
