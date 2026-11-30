const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript'),vm=require('node:vm');
const owner='test-account',day='2026-11-25';
function compile(file,imports={}) {
 const exports={};
 const js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(js,{exports,require:(key)=>imports[key],console});
 return exports;
}
const units=compile('utils/weightUnits.ts');
function fixture({name='weight',unit='lb',is_default=true,actor=owner}={}) {
 const calls=[];let rows=[
  {id:'day-1',user_id:owner,date:day,weight:78.375,steps:0,went_to_gym:true,notes:'same day',photo_url:'photo',measurements:{waist:1}},
  {id:'day-2',user_id:owner,date:'2026-11-26',weight:null,steps:3456,went_to_gym:false,notes:'not a workout'},
  {id:'other',user_id:'other',date:day,weight:95,steps:321,went_to_gym:true,notes:'not yours'},
 ];
 const supabase={auth:{getUser:async()=>({data:{user:{id:actor}}})},rpc:async(name,args)=>{
  calls.push({name,args});return {data:'target-row'};
 },from(table){
  calls.push(table);assert.ok(['trackers','check_ins','user_xp'].includes(table));
  let filters=[],patch,upsert;
  const query={select:()=>query,eq:(k,v)=>{filters.push(row=>row[k]===v);return query;},not:(k,_,v)=>{filters.push(row=>row[k]!==v);return query;},
   gt:(k,v)=>{filters.push(row=>row[k]>v);return query;},order:()=>query,limit:()=>query,
   update:(p)=>{patch=p;return query;},upsert:(p,options)=>{upsert=p;assert.equal(options.onConflict,'user_id,date');return query;},
   single:async()=>{const data=evaluate();return {data:data.length===1?data[0]:null,error:data.length===1?null:Error('not_unique')};},
   then:(a,b)=>Promise.resolve({data:evaluate(),error:null}).then(a,b),
  };
  function evaluate(){
   if(table==='trackers')return [{id:'tracker-id',user_id:owner,name,is_default,unit}].filter(r=>filters.every(f=>f(r)));
   if(upsert){const r=rows.find(r=>r.date===upsert.date&&r.user_id===upsert.user_id);
    if(r){Object.assign(r,upsert);return [r];} throw Error('fixture expected existing day');}
   const found=rows.filter(r=>filters.every(f=>f(r)));
   if(patch)found.forEach(r=>Object.assign(r,patch));
   return found;
  }
  return query;
 }};
 return {calls,rows,api:compile('utils/trackersApi.ts',{'@/utils/weightUnits':units,'@/lib/supabase/client':{supabase}})};
}
test('weight history uses canonical UUID and converts kg using stored display unit',async()=>{
 const f=fixture();const records=await f.api.listEntries('tracker-id');
 assert.equal(records.length,1);assert.equal(records[0].id,'day-1');
 assert.equal(records[0].value,units.weightFromKg(78.375,'lb'));
 assert.deepEqual(f.calls,['trackers','check_ins']);
});
test('gym excludes default false; steps retains zero; custom trackers never read legacy',async()=>{
 assert.equal((await fixture({name:'gym'}).api.listEntries('tracker-id')).length,1);
 const steps=await fixture({name:'steps'}).api.listEntries('tracker-id');
 assert.equal(steps.length,2);assert.equal(steps[0].value,0);
 const orphan=fixture({is_default:false});
 await assert.rejects(orphan.api.listEntries('tracker-id'),/not_supported/);assert.deepEqual(orphan.calls,['trackers']);
});
test('edit, delete, and log change only the selected field on the same day',async()=>{
 const f=fixture({unit:'kg'});
 await assert.rejects(f.api.updateEntry('tracker-id','day-1',{date:'2026-11-20',value:82}),/not_unique/);
 await f.api.updateEntry('tracker-id','day-1',{date:day,value:82}); assert.equal(f.rows[0].weight,82);
 await f.api.deleteEntry('tracker-id','day-1',day); assert.equal(f.rows[0].weight,null);
 await f.api.logEntry('tracker-id',day,81.5);
 const {weight,steps,went_to_gym,notes,photo_url,measurements}=f.rows[0];
 assert.deepEqual([weight,steps,went_to_gym,notes,photo_url,measurements],[81.5,0,true,'same day','photo',{waist:1}]);
});
test('a date change is one scoped RPC and rejects a switched login before any write',async()=>{
 const f=fixture();
 assert.equal(await f.api.moveCheckInMetric(owner,'day-1',day,'2026-11-24','weight'),'target-row');
 const call=f.calls[0];assert.equal(call.name,'move_checkin_metric_v1');
 assert.deepEqual({...call.args},{p_owner:owner,p_id:'day-1',p_from:day,p_to:'2026-11-24',p_kind:'weight'});
 const changed=fixture({actor:'other'});
 await assert.rejects(changed.api.moveCheckInMetric(owner,'day-1',day,'2026-11-24','weight'),/account_changed/);
 assert.equal(changed.calls.length,0);
});
test('visible entry points do not use the legacy table and photo actions verify the same canonical row',()=>{
 for(const file of ['app/tracker/[id].tsx','app/tracker/log.tsx','app/check-in-form.tsx','components/CheckInTilesCard.tsx','utils/trackersApi.ts','utils/dashboardCheckIn.ts']){
  const content=fs.readFileSync(file,'utf8');
  assert.doesNotMatch(content,/tracker_entries|mirrorDashboardCheckIn|backfillWeightFromCheckIns/,file);
  assert.deepEqual(ts.transpileModule(content,{fileName:file,reportDiagnostics:true,compilerOptions:{jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).diagnostics,[]);
 }
 const details=fs.readFileSync('app/tracker/[id].tsx','utf8');
 assert.equal((details.match(/eq\('id',entry.id\).eq\('user_id',userId\).eq\('date',entry.date\)/g)||[]).length,2);
 assert.equal((details.match(/await moveCheckInMetric\(entry.user_id,entry.id,entry.date,newDateStr/g)||[]).length,2);
});
