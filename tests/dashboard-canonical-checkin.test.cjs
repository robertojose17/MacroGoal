const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs'),ts=require('typescript'),path=require('node:path'),Module=require('node:module');
const root=path.join(__dirname,'..');
const file=path.join(root,'utils/dashboardCheckIn.ts'), m=new Module(file,module);
m._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file);
const {readDashboardCheckIn,saveDashboardCheckIn,mirrorDashboardCheckIn,verifiedDeviceStepTotal}=m.exports;
const owner='test-user',date='2026-11-30';
function service(initial,opts={}){
 let record=initial;const calls=[];
 const db={auth:{getUser:async()=>({data:{user:{id:opts.actor??owner}},error:null})},from:(table)=>{
  calls.push(table);if(!['check_ins','tracker_entries'].includes(table))throw Error('unexpected source');
  return {
   select:()=>({eq:(k,v)=>{assert.deepEqual([k,v],['user_id',owner]);return {eq:(k,v)=>{
    assert.deepEqual([k,v],['date',date]);return {maybeSingle:async()=>({data:record,error:opts.readError})};
   }};}}),
   upsert:(patch,config)=>{
    calls.push({table,patch,config});
    if(table==='tracker_entries')return Promise.resolve({error:opts.mirrorError});
    const previous=record;record={id:'same-row',weight:null,went_to_gym:null,...previous,...patch};
    return {select:()=>({single:async()=>({data:opts.override??record,error:opts.writeError})})};
   },
  };
 }};
 return {db,calls};
}
test('read existing check-in with no tracker dependency, and never substitute a duplicate',async()=>{
 const s=service({id:'row',user_id:owner,date,weight:83,went_to_gym:false});
 assert.equal((await readDashboardCheckIn(s.db,owner,date)).weight,83);
 assert.deepEqual(s.calls,['check_ins']);
 const stale=service({id:'row',user_id:'other',date,weight:90,went_to_gym:true});
 await assert.rejects(readDashboardCheckIn(stale.db,owner,date),/scope_mismatch/);
});
test('field-specific writes share one owner/day row and preserve the other check-in values',async()=>{
 const s=service({id:'row',user_id:owner,date,steps:4567,notes:'keep'});
 const w=await saveDashboardCheckIn(s.db,owner,date,{kind:'weight',kg:80.125});
 const g=await saveDashboardCheckIn(s.db,owner,date,{kind:'gym'});
 assert.equal(w.id,g.id);
 assert.deepEqual([g.weight,g.went_to_gym,g.steps,g.notes],[80.125,true,4567,'keep']);
 for(const c of s.calls.filter(c=>typeof c==='object'))assert.deepEqual(c.config,{onConflict:'user_id,date',defaultToNull:false});
});
test('switched account or rejected/mismatched save cannot mark the check-in complete',async()=>{
 const s=service(null,{actor:'other'});
 await assert.rejects(saveDashboardCheckIn(s.db,owner,date,{kind:'gym'}),/account_changed/);
 assert.deepEqual(s.calls,[]);
 const failed=service(null,{writeError:new Error('db unavailable')});
 await assert.rejects(saveDashboardCheckIn(failed.db,owner,date,{kind:'weight',kg:80}),/db unavailable/);
 const mismatch=service(null,{override:{id:'row',user_id:owner,date,weight:79}});
 await assert.rejects(saveDashboardCheckIn(mismatch.db,owner,date,{kind:'weight',kg:80}),/unconfirmed/);
});
test('compatibility failure cannot undo a confirmed canonical check-in',async()=>{
 const s=service(null,{mirrorError:new Error('tracker unavailable')});
 await saveDashboardCheckIn(s.db,owner,date,{kind:'gym'});
 await assert.rejects(mirrorDashboardCheckIn(s.db,owner,'tracker',date,1),/tracker unavailable/);
 assert.equal((await readDashboardCheckIn(s.db,owner,date)).went_to_gym,true);
});
test('actual Dashboard uses canonical completion and only the just-refreshed steps value',()=>{
 const file=path.join(root,'components/CheckInTilesCard.tsx');const src=fs.readFileSync(file,'utf8');
 for(const key of ['readDashboardCheckIn(supabase,userId,today)','todayConfirmed?.went_to_gym===true','saveDashboardCheckIn(supabase,userId,today,change)','checkInId:saved.id','verifiedDeviceStepTotal(await stepsHook.refresh(date))'])assert.ok(src.includes(key),key);
 assert.doesNotMatch(src,/listEntries\(|currentSteps = stepsHook.steps/);
 for(const path of [file,root+'/utils/checkInPhotoUpload.ts',root+'/utils/dashboardCheckIn.ts']){
  const d=ts.transpileModule(fs.readFileSync(path,'utf8'),{fileName:path,reportDiagnostics:true,compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).diagnostics;
  assert.deepEqual(d,[]);
 }
});


test('sync updates one canonical steps field without changing same-day weight, gym or notes',async()=>{
 const s=service({id:'same-row',user_id:owner,date,weight:82,went_to_gym:true,steps:4567,notes:'keep'});
 await saveDashboardCheckIn(s.db,owner,date,{kind:'steps',total:6000});
 const row=await saveDashboardCheckIn(s.db,owner,date,{kind:'steps',total:6000});
 assert.deepEqual([row.id,row.weight,row.went_to_gym,row.steps,row.notes],['same-row',82,true,6000,'keep']);
 assert.deepEqual(s.calls.filter(x=>typeof x==='string'),['check_ins','check_ins']);
});
test('missing or stale measurements never replace a stored count',()=>{
 for(const steps of [null,0,-1,7.3,50001,NaN])assert.equal(verifiedDeviceStepTotal({available:true,permission:'granted',steps}),null);
 assert.equal(verifiedDeviceStepTotal({available:true,permission:'denied',steps:4000}),null);
 assert.equal(verifiedDeviceStepTotal({available:true,permission:'granted',steps:4000,error:'no provider'}),null);
 assert.equal(verifiedDeviceStepTotal({available:true,permission:'granted',steps:4000}),4000);
});
