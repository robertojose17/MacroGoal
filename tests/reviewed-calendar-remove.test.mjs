import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {reviewedCalendarEdge} from '../supabase/functions/generate-meal-plan/onboarding-preview/reviewed-calendar-edge.mjs';
const {parseRemoval}=await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(readFileSync('utils/reviewedSavedCalendar.ts','utf8'))).toString('base64'));
const owner='12345678-1234-4234-8234-123456789abc',preview='12345678-1234-4234-8234-123456789def';
const date='2026-12-21',calendar_context={today:'2026-12-20',timezone:'America/New_York'};
const window={preview_id:preview,mode:'planning',calendar_context,dates:[{date,state:'assigned',version:4}]};
const body={reviewed_daily_contract:1,entrypoint:'reviewed_calendar_remove',preview_id:preview,mode:'planning',calendar_context,confirmed:true,date,expected_version:4};
const setup=(answer)=>{
 const calls=[];
 const db={
   from(table){
     const values={};
     return {select(){return this;},eq(k,v){values[k]=v;return this;},async maybeSingle(){
       if(table==='users'){assert.equal(values.id,owner);return {data:{timezone:calendar_context.timezone}};}
       assert.equal(table,'reviewed_daily_save_receipts_v1');assert.equal(values.owner_id,owner);assert.equal(values.preview_id,preview);
       return {data:{plan_id:owner}};
     }};
   },
   async rpc(n,args){calls.push({n,args});return {data:answer};}
 };
 return {calls,run:(payload=body,premium=true)=>reviewedCalendarEdge({authOwner:owner,body:payload,serviceDb:db,verifiedPremium:async()=>premium,enabled:true,now:new Date('2026-12-20T14:00:00Z')})};
};
test('checked native date is removed via protected RPC with exact owner, preview and expected version',async()=>{
 const x=setup({date,state:'removed',version:5,pending_removed:3});
 const result=await x.run();
 assert.deepEqual(x.calls,[{n:'remove_reviewed_calendar_date_v2',args:{p_owner:owner,p_preview:preview,p_date:date,p_expected:4}}]);
 assert.equal(result.status,200);
 assert.deepEqual(parseRemoval(result.body,window,{date,expected_version:4}),{date,version:5});
 assert.equal(parseRemoval({...result.body,preview_id:owner},window,{date,expected_version:4}),null);
 assert.equal(parseRemoval({...result.body,result:{date,state:'removed',version:6}},window,{date,expected_version:4}),null);
 const src=readFileSync('components/ReviewedSavedCalendar.tsx','utf8');
 assert.match(src,/row\.state==='assigned'&&<TouchableOpacity/);
 assert.match(src,/onPress:\(\)=>void remove\(date,revision\)/);
 assert.match(src,/request\('reviewed_calendar_remove',\{calendar_context:activeWindow\.calendar_context,confirmed:true,date,expected_version\}\)/);
});
test('uncertain or stale receipt does not remove a checked date locally',async()=>{
 const x=setup({date,state:'stale',version:7});
 const result=await x.run();assert.equal(result.status,200);
 assert.equal(parseRemoval(result.body,window,{date,expected_version:4}),null);
 const denied=setup(null);
 assert.equal((await denied.run(body,false)).status,403);
 assert.equal((await denied.run({...body,confirmed:false})).status,400);
 assert.equal((await denied.run({...body,calendar_context:{...calendar_context,today:'2026-12-19'}})).status,409);
 assert.deepEqual(denied.calls,[]);
});