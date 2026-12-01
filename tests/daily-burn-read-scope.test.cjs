const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');
const compile=file=>ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const model={};new Function('exports',compile('utils/dailyBurnLoggedProgress.ts'))(model);
const flush=()=>new Promise(setImmediate);
function fixture({hold=false,failed=false}={}){
 let owner='owner-a',index=0,focus,auth,stored,resolveMeals; const cells=[],calls=[];
 const app={currentState:'active',addEventListener:()=>({remove(){}})};
 const now=new Date(),window=model.dailyBurnLogWindow('UTC',null,now);
 const year=Number(window.today.slice(0,4));
 const supabase={
  auth:{getSession:async()=>({data:{session:owner?{user:{id:owner}}:null},error:null}),onAuthStateChange(fn){auth=fn;return {data:{subscription:{unsubscribe(){}}}};}},
  from(table){
   const call={table,filters:[],signal:null};calls.push(call);
   const done=()=>({data:table==='users'?{id:call.filters[0][2],timezone:'UTC',journey_start_date:year+'-01-01'}:table==='check_ins'?[{date:window.today,weight:81}]:[],error:table==='meals'&&failed?Error('offline'):null});
   const q={select(){return q},eq(...x){call.filters.push(['eq',...x]);return q},gt(...x){call.filters.push(['gt',...x]);return q},gte(){return q},lt(){return q},lte(){return q},not(){return q},limit(){return q},abortSignal(signal){call.signal=signal;return q;},single:async()=>done(),then(cb){if(table==='meals'&&hold){return new Promise(r=>{resolveMeals=()=>r(done());}).then(cb);}return Promise.resolve(done()).then(cb);}};
   return q;
  }
 };
 const mod={};const imports={react:{useRef(v){return cells[index++]??=( {current:v} );},useState(initial){if(stored===undefined)stored=initial;return [stored,v=>{stored=v;}];},useEffect(){},useCallback:f=>f},'expo-router':{useFocusEffect:f=>{focus=f;}},'react-native':{AppState:app},'@/lib/supabase/client':{supabase},'@/utils/goalChangeEvents':{subscribeGoalChanged:()=>()=>{},subscribeJourneyWeightChanged:()=>()=>{}},'@/utils/dailyBurnLoggedProgress':model};
 new Function('exports','require',compile('hooks/useDailyBurnLoggedProgress.ts'))(mod,id=>{assert.ok(id in imports,id);return imports[id];});
 const render=(id='owner-a')=>{index=0;return mod.useDailyBurnLoggedProgress(id,true);};
 render();const cleanup=focus();
 return {render,cleanup,calls,switchOwner(){owner='owner-b';auth('SIGNED_IN',{user:{id:owner}});},finishMeals(){resolveMeals();}};
}
test('actual fallback hook reads only signed-in owner rows and supplies same-day observed progress',async()=>{
 const h=fixture();await flush();
 assert.equal(h.render().todaySaved,true);assert.equal(h.render().weightDays,0);
 for(const c of h.calls){assert.ok(c.filters.some(f=>f[0]==='eq'&&f[1]===(c.table==='users'?'id':'user_id')&&f[2]==='owner-a'));assert.ok(c.signal);}
 assert.equal(h.render('owner-b'),null);
 h.cleanup();
});
test('late read after account switch or RLS/network failure never displays fabricated zero counts',async()=>{
 const h=fixture({hold:true});await flush();assert.ok(h.calls.some(c=>c.table==='meals'));
 h.switchOwner();h.finishMeals();await flush();
 assert.equal(h.render('owner-b'),null);assert.equal(h.render('owner-a'),null);
 assert.ok(h.calls.every(c=>c.signal.aborted));h.cleanup();
 const failure=fixture({failed:true});await flush();assert.equal(failure.render(),null);failure.cleanup();
});
