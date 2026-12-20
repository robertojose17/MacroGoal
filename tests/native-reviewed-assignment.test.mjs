import {test} from 'node:test';
import assert from 'node:assert/strict';
import {assignWeeklyPlanningDay} from '../utils/assignWeeklyPlanningDay.ts';
import {parseWindow,beginAssignment,parseAssignment} from '../utils/reviewedSavedCalendar.ts';
import {reviewedCalendarEdge} from '../supabase/functions/generate-meal-plan/onboarding-preview/reviewed-calendar-edge.mjs';

const date='2026-12-21', zone='America/New_York';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const planId=id(1), preview=id(2), owner=id(3), operation=id(4);
const context={today:date,timezone:zone}, guard={code:'42501',message:'planning_reviewed_writer_required'};
const windowFixture=state=>({reviewed_daily_contract:1,plan_id:planId,date,preview_id:preview,mode:'planning',calendar_context:context,
 dates:Array.from({length:14},(_,i)=>({date:new Date(Date.parse(date+'T12:00Z')+i*864e5).toISOString().slice(0,10),state:i===0?state:'available',version:7}))});
const fixture=(state='available',receiptVersion=8)=>{
 const calls=[];
 return {calls,args:{legacyAssign:async()=>{throw guard},reviewedRequest:async req=>{
  calls.push(req);
  return req.entrypoint==='reviewed_calendar_read_plan'?windowFixture(state):{
    reviewed_daily_contract:1,preview_id:preview,mode:'planning',calendar_context:context,
    results:[{date,operation_id:operation,state:'assigned',version:receiptVersion}]};
 },parseWindow,beginAssignment,parseAssignment,planId,priorPlanId:null,date,allowReviewed:true,matchesTimezone:value=>value===zone,newOperationId:()=>operation}};
};

test('native picker binds a removed reviewed day to its fresh version and sends one operation',async()=>{
 const {args,calls}=fixture('removed');
 assert.deepEqual(await assignWeeklyPlanningDay(args),{date,version:8});
 assert.deepEqual(calls[1],{entrypoint:'reviewed_calendar_assign',reviewed_daily_contract:1,
  preview_id:preview,mode:'planning',calendar_context:context,confirmed:true,
  operations:[{date,operation_id:operation,expected_version:7}]});
});

test('native picker leaves Free, existing assignment, unrelated errors, and legacy success on legacy path',async()=>{
 for(const extra of [{allowReviewed:false},{priorPlanId:id(5)},
  {legacyAssign:async()=>{throw {code:'42501',message:'unrelated'}}}]){
  const {args,calls}=fixture();await assert.rejects(assignWeeklyPlanningDay({...args,...extra}));
  assert.deepEqual(calls,[]);
 }
 const {args,calls}=fixture();assert.equal(await assignWeeklyPlanningDay({...args,legacyAssign:async()=>12}),12);
 assert.deepEqual(calls,[]);
});

test('native picker stops if occupied, timezone differs or version is unconfirmed',async()=>{
 for(const state of ['occupied','assigned']){
  const {args,calls}=fixture(state);await assert.rejects(assignWeeklyPlanningDay(args));
  assert.equal(calls.length,1);
 }
 const zoneMismatch=fixture();
 await assert.rejects(assignWeeklyPlanningDay({...zoneMismatch.args,matchesTimezone:()=>false}));
 assert.equal(zoneMismatch.calls.length,1);
 const stale=fixture('available',7);
 await assert.rejects(assignWeeklyPlanningDay(stale.args));assert.equal(stale.calls.length,2);
});

test('edge resolves exact owner/plan before showing available/removed date, never writes during read',async()=>{
 for(const state of ['available','removed','occupied','assigned']){
  const calls=[];
  const db={from:table=>({select:()=>({eq(k,v){calls.push([table,k,v]);return this},
   async maybeSingle(){return {data:table==='users'?{timezone:zone}:{preview_id:preview,plan_id:planId}}}})}),
   rpc:async(name,args)=>{calls.push([name,args]);return {data:windowFixture(state).dates.map(row=>({...row,planned_date:row.date}))}}};
  const out=await reviewedCalendarEdge({authOwner:owner,body:{entrypoint:'reviewed_calendar_read_plan',
   reviewed_daily_contract:1,plan_id:planId,date},serviceDb:db,verifiedPremium:async()=>true,enabled:true,now:new Date(date+'T13:00Z')});
  assert.equal(out.status,['available','removed'].includes(state)?200:409);
  assert.ok(calls.some(row=>row[0]==='reviewed_daily_save_receipts_v1'&&row[1]==='owner_id'&&row[2]===owner));
  assert.deepEqual(calls.filter(row=>typeof row[1]==='object').map(row=>row[0]),['read_reviewed_calendar_dates_v2']);
 }
});
