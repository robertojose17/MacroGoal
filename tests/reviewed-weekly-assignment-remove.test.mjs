import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {reviewedCalendarEdge} from '../supabase/functions/generate-meal-plan/onboarding-preview/reviewed-calendar-edge.mjs';
const ts=path=>import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(readFileSync(path,'utf8'))).toString('base64'));
const {parseRemoval,parseWindow}=await ts('utils/reviewedSavedCalendar.ts');
const {removeWeeklyPlanningAssignment}=await ts('utils/removeWeeklyPlanningAssignment.ts');
const id=n=>'12345678-1234-4234-8234-'+String(n).padStart(12,'0');
const owner=id(1),plan=id(2),preview=id(3),assignment=id(4),date='2026-12-21',zone='America/New_York';
const guard={code:'42501',message:'planning_reviewed_writer_required'};
function scenario({stale=false,foreignDate=false,foreignOwner=false,premium=true,confirm=true,timezone=zone}={}){
 const calls=[];
 const current={day_plan_assignments:{user_id:owner,meal_plan_id:plan,id:assignment,date},
  reviewed_daily_save_receipts_v1:{owner_id:owner,plan_id:plan,preview_id:preview},users:{id:owner,timezone:zone}};
 const args={parseRemoval,parseWindow,planId:plan,date,legacyRemove:async()=>{calls.push('legacy');throw guard;},
  matchesTimezone:z=>z===timezone,confirm:async()=>{calls.push('confirm');return confirm;},
  reviewedRequest:async body=>{
   calls.push(body.entrypoint);
   const serviceDb={
    from(table){
     const filters={};
     return {select(){return this;},eq(k,v){filters[k]=v;return this;},async maybeSingle(){
      const row=current[table];
      return {data:Object.entries(filters).every(([k,v])=>row[k]===v)?row:null};
     }};
    },
    async rpc(name,params){
     calls.push(name);
     assert.equal(params.p_owner,owner);assert.equal(params.p_preview,preview);
     if(name==='read_reviewed_calendar_dates_v2')return {data:Array.from({length:8},(_,i)=>({
      planned_date:new Date(+new Date('2026-12-20T12:00Z')+86400000*i).toISOString().slice(0,10),
      version:i===1?4:0,state:i===1?'assigned':'available'
     }))};
     assert.equal(name,'remove_reviewed_calendar_date_v2');
     assert.deepEqual(params,{p_owner:owner,p_preview:preview,p_date:date,p_expected:4});
     return {data:{date,version:5,state:stale?'stale':'removed'}};
    }
   };
   const result=await reviewedCalendarEdge({authOwner:foreignOwner?id(99):owner,body:foreignDate?{...body,date:'2026-12-22'}:body,serviceDb,
    verifiedPremium:async()=>premium,enabled:true,now:new Date('2026-12-20T14:00Z')});
   if(result.status!==200)throw Error(result.body.error);
   return result.body;
  }
 };
 return {args,calls};
}
test('weekly reviewed removal scopes lookup and calls protected removal only after confirmation',async()=>{
 const x=scenario();
 await removeWeeklyPlanningAssignment(x.args);
 assert.deepEqual(x.calls,['legacy','reviewed_calendar_read_assignment','read_reviewed_calendar_dates_v2',
  'confirm','reviewed_calendar_remove','remove_reviewed_calendar_date_v2']);
 const hook=readFileSync('hooks/useNativePlanningWeek.ts','utf8');
 assert.match(hook,/newPlan===null\)return removeWeeklyPlanningAssignment/);
 for(const os of ['ios','android'])
  assert.match(readFileSync('app/(tabs)/(home)/index.'+os+'.tsx','utf8'),/await planning\.choose/);
});
test('manual removal and unrelated errors never call reviewed endpoints',async()=>{
 const x=scenario();
 const manual={status:'removed',inserted:0,updated:0,removed:3};
 assert.equal(await removeWeeklyPlanningAssignment({...x.args,legacyRemove:async()=>manual}),manual);
 await assert.rejects(removeWeeklyPlanningAssignment({...x.args,legacyRemove:async()=>{throw Error('unauthorized');}}),/unauthorized/);
 assert.deepEqual(x.calls,[]);
});
test('cancel, changed date, wrong timezone, missing premium and stale receipts fail safely',async()=>{
 for(const opts of [{foreignDate:true},{foreignOwner:true},{premium:false},{timezone:'UTC'},{confirm:false},{stale:true}]){
  const x=scenario(opts);
  if(opts.confirm===false)await removeWeeklyPlanningAssignment(x.args);
  else await assert.rejects(removeWeeklyPlanningAssignment(x.args));
  assert.equal(x.calls.includes('remove_reviewed_calendar_date_v2'),!!opts.stale);
 }
});
