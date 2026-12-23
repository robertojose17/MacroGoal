const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const root=path.resolve(__dirname,'..');
function load(name,imports={}){
 const content=fs.readFileSync(path.join(root,name),'utf8');
 const out=ts.transpileModule(content,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const e={}, sandbox={exports:e,require:id=>{assert.ok(id in imports,'Unexpected dependency '+id);return imports[id]},Response,Error,JSON,console};
 vm.runInNewContext(out,sandbox,{filename:name});
 return e;
}
const helper=load('utils/reviewedPlanPreferenceProblem.ts');
const goal={version:'accepted-goal-v1',id:'fixture',daily_calories:1800};
const error=(code,status=409)=>({message:'Edge Function returned a non-2xx status code',context:new Response(JSON.stringify({error:code}),{status})});
const body={reviewed_daily_contract:1,reviewed_style_contract:1,entrypoint:'planning_create'};
const plain=x=>JSON.parse(JSON.stringify(x));
function fixture(err,opts={}){
 let calls=0,auth=0,asserts=0;
 const supabase={auth:{getSession:async()=>({data:{session:{user:{id:++auth>(opts.changeAfter??99)?'other':'owner'}}}})},functions:{invoke:async(_endpoint,o)=>{calls++;assert.deepEqual(plain(o.body.expected_goal),goal);return {error:err,data:opts.data}}}};
 const deps={'./reviewedPlanPreferenceProblem':helper,'@/lib/supabase/client':{supabase},'./activeGoal':{acceptedGoalSnapshot:x=>x,assertActiveGoal:async()=>{asserts++;if(opts.localChanged)throw Error('goal_changed')},sameAcceptedGoal:(a,b)=>JSON.stringify(a)===JSON.stringify(b)}};
 const api=load('utils/acceptedGoalGeneration.ts',deps);
 return {invoke:()=>api.invokeAcceptedGoalGeneration('generate-meal-plan','owner',goal,opts.body??body,()=>true),get calls(){return calls},get asserts(){return asserts}};
}
for(const code of ['goal_changed','preferences_changed','active_goal_unavailable'])test('exact HTTP 409 '+code+' decoded; no replay',async()=>{const e=error(code);assert.equal(await helper.readReviewedPlanningConflict(e),code);assert.equal((await e.context.json()).error,code);const f=fixture(error(code));await assert.rejects(f.invoke(),new RegExp(code));assert.equal(f.calls,1)});
test('unknown, wrong status, malformed and arbitrary message rejected',async()=>{for(const e of [error('other'),error('goal_changed',503),{context:{status:409,clone:()=>({json:()=>Promise.reject(Error())})}},{message:'goal_changed'}])assert.equal(await helper.readReviewedPlanningConflict(e),null)});
test('existing restriction and verified-unavailable behavior preserved',async()=>{for(const [c,target] of [['invalid_saved_food_preferences','unsupported_saved_restriction'],['verified_plan_unavailable','verified_plan_unavailable']]){const f=fixture(error(c));await assert.rejects(f.invoke(),new RegExp(target));assert.equal(f.calls,1)}});
test('owner changes after response; no stale owner conflict',async()=>{const f=fixture(error('goal_changed'),{changeAfter:2});await assert.rejects(f.invoke(),/account_changed/);assert.equal(f.calls,1)});
test('onboarding preview not modified',async()=>{const f=fixture(error('preferences_changed'),{body:{reviewed_daily_contract:1,entrypoint:'onboarding_preview'}});await assert.rejects(f.invoke(),/Edge Function/);assert.equal(f.calls,1)});
test('local goal change never invokes server',async()=>{const f=fixture(null,{localChanged:true});await assert.rejects(f.invoke(),/goal_changed/);assert.equal(f.calls,0)});
test('valid response retains exact snapshot',async()=>{const d={goal_snapshot:goal,preview:'fixture'};const f=fixture(null,{data:d});assert.deepEqual(plain(await f.invoke()),d);assert.equal(f.calls,1);assert.equal(f.asserts,2)});
test('planner JSX compiles; persistent refresh control only re-reads same owner',()=>{const s=fs.readFileSync(path.join(root,'app/ai-meal-planner.tsx'),'utf8');const r=ts.transpileModule(s,{reportDiagnostics:true,compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});assert.equal((r.diagnostics??[]).filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);assert.match(s,/if\(current\(\)&&goalOwner\.current===context\.owner\)void loadUserGoals\(context\.owner\)/);assert.match(s,/expectedOwner && user\.id!==expectedOwner/);assert.match(s,/if\(refreshOwner\)\{\s*if\(goalOwner\.current===refreshOwner\)void loadUserGoals\(refreshOwner\);\s*return;/);assert.match(s,/disabled=\{!userGoals&&!refreshOwner\}/)});
