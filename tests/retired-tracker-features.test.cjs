const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript'),vm=require('node:vm');
const root='supabase/functions/';
const read=(slug,file='index.ts')=>fs.readFileSync(root+slug+'/'+file,'utf8');
function compile(src,globals,imports){
 const out=ts.transpileModule(src,{reportDiagnostics:true,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});assert.deepEqual(out.diagnostics,[]);
 const exports={};vm.runInNewContext(out.outputText,{exports,require:s=>imports[s],...globals});return exports;
}
const date='2026-11-30';
class FakeDate extends Date {constructor(...a){super(...(a.length?a:[date+'T12:00:00Z']));}}
function make(slug,{user='owner',hasSteps=true,failSteps=false,paid=true}={}){
 const calls=[], prompts=[];let handler;
 const rows=[{user_id:'owner',date:'2026-11-29',steps:0},{user_id:'owner',date,steps:11000},{user_id:'owner',date:'2026-11-28',steps:null},{user_id:'owner',date:'2026-11-17',steps:14000},{user_id:'another',date,steps:50000}];
 const db={auth:{getUser:async()=>({data:{user:{id:user}},error:null})},from(table){
  assert.notEqual(table,'tracker_entries');calls.push(table);
  const filters=[];let columns='',single=false;const q={select:v=>(columns=v,q),eq:(k,v)=>(filters.push(r=>r[k]===v),q),
   gte:(k,v)=>(filters.push(r=>r[k]>=v),q),lte:(k,v)=>(filters.push(r=>r[k]<=v),q),
   not:(k,op,v)=>(assert.equal(op,'is'),filters.push(r=>r[k]!==v),q),
   ilike:(k,v)=>(filters.push(r=>r[k]===v),q),limit:()=>q,order:()=>q,maybeSingle:()=>(single=true,q),
   then:(yes,no)=>{const sample=table==='subscriptions'?[{user_id:user,status:paid?'active':'inactive'}]
    :table==='trackers'?[{user_id:user,name:'steps',goal_value:10000,is_default:true}]
    :table==='check_ins' && columns.includes('steps') && hasSteps?rows:[];
    const data=sample.filter(r=>filters.every(p=>p(r)));
    return Promise.resolve({error:failSteps&&columns.includes('steps')?Error('unavailable'):null,data:single?data[0]??null:data}).then(yes,no);}};
  return q;
 }};
 const globals={Deno:{env:{get:()=> 'test-only'},serve:f=>{handler=f;}},Date:FakeDate,Response,Request,console,
  fetch:async(_url,req)=>{prompts.push(JSON.parse(req.body).messages[0].content);return Response.json({choices:[{message:{content:'Mock review'}}]});}};
 const helpers=compile(read(slug,'canonicalSteps.ts'),{},{});compile(read(slug),globals,{'./canonicalSteps.ts':helpers,'npm:@supabase/supabase-js@2':{createClient:()=>db}});
 return {calls,prompts,run:()=>handler(new Request('https://example.net',{method:'POST',headers:{authorization:'Bearer test'},body:'{}'}))};
}
test('weekly review averages logged zero plus real days only, excludes another owner and older dates',async()=>{
 const h=make('ai-coach-weekly');const r=await h.run();assert.equal(r.status,200);
 assert.equal((await r.json()).avg_steps,5500);assert.match(h.prompts[0],/Days steps goal met: 1\/7/);
 assert.ok(h.calls.includes('check_ins'));
});
test('patterns use canonical daily averages and never treat unknown days as zero',async()=>{
 const h=make('ai-coach-patterns');const r=await h.run();assert.equal(r.status,200);
 const pattern=(await r.json()).alerts.find(a=>a.type==='declining_steps');
 assert.ok(pattern);assert.ok(h.prompts.some(p=>p.includes('5500')&&p.includes('14000')));
 const none=await make('ai-coach-patterns',{hasSteps:false}).run();
 assert.ok(!(await none.json()).alerts.some(a=>a.type==='declining_steps'));
});
test('database failure and non-Premium cannot reach the model with fabricated step data',async()=>{
 for(const slug of ['ai-coach-weekly','ai-coach-patterns']){
  const error=make(slug,{failSteps:true});assert.equal((await error.run()).status,500);assert.deepEqual(error.prompts,[]);
  const free=make(slug,{paid:false});assert.equal((await free.run()).status,403);assert.deepEqual(free.prompts,[]);
 }
});
test('retired endpoints are absent; database retirement is scoped and current friends sharing remains',()=>{
 for(const slug of ['leaderboard-stats','generate-daily-missions','complete-challenge-day']) assert.equal(fs.existsSync(root+slug),false);
 const sql=fs.readFileSync('supabase/migrations/20261130211516_retire_legacy_xp_tracker_routes.sql','utf8');
 assert.equal((sql.match(/^DROP FUNCTION .* RESTRICT;$/gm)||[]).length,5);
 assert.match(sql,/cron\.unschedule\(5::bigint\)/);
 assert.doesNotMatch(sql,/DROP TABLE|CASCADE|user_xp/);
 for(const path of ['components/CommunityLeaderboard.tsx','utils/leaderboardApi.ts','supabase/functions/get-seven-day-challenge/index.ts'])assert.equal(fs.existsSync(path),false);
 assert.match(fs.readFileSync('app/(tabs)/check-ins.tsx','utf8'),/fetchWeeklyConsistency/);
 assert.match(fs.readFileSync('app/share-progress.tsx','utf8'),/get-leaderboard-rank/);
});
