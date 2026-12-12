import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { syncAndroidStepsFromAction } from '../utils/androidStepsAction.mjs';
import { readAndroidSteps } from '../utils/healthConnectSteps.mjs';

const sameDay = () => new Date(2026,11,12,12);
const dayKey=(d)=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');

function setup({permission=false,allow=true,total=834,available=true}={}) {
  let granted=permission; const events=[];
  const sdk={SdkAvailabilityStatus:{SDK_AVAILABLE:1,SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED:2},
    getSdkStatus:async()=>available?1:2,initialize:async()=>true,
    getGrantedPermissions:async()=>granted?[{recordType:'Steps',accessType:'read'}]:[],
    aggregateRecord:async (args)=>{events.push(['read',args]);return {COUNT_TOTAL:total};}};
  const input={now:sameDay,dayKey,isCurrent:()=>true,
    read:(date)=>readAndroidSteps(sdk,date),
    ask:async(date)=>{events.push(['request']);granted=allow;return readAndroidSteps(sdk,date);},
    save:async(steps,key)=>{events.push(['saved',steps,key]);}};
  return {events,input};
}
test('initial Android tap invokes the permission prompt once and persists reading on same date',async()=>{
 const {events,input}=setup();
 assert.equal(await syncAndroidStepsFromAction(input),'saved');
 assert.deepEqual(events.map(x=>x[0]),['request','read','saved']);
 assert.deepEqual(events.at(-1),['saved',834,'2026-12-12']);
 assert.equal(events[1][1].recordType,'Steps');
});
test('already-connected Android directly reads and saves without prompting again',async()=>{
 const {events,input}=setup({permission:true,total:2400});
 assert.equal(await syncAndroidStepsFromAction(input),'saved');
 assert.deepEqual(events.map(x=>x[0]),['read','saved']);
});
test('denial and unavailable provider request native recovery and do not write',async()=>{
 for (const opts of [{allow:false},{available:false}]) {
   const {events,input}=setup(opts);
   assert.equal(await syncAndroidStepsFromAction(input),'needsAccess');
   assert.deepEqual(events,[['request']]);
 }
});
test('zero/no samples, invalid and failed results never overwrite a prior Steps entry',async()=>{
 for(const [result,status] of [
   [{available:true,permission:'granted',steps:0},'noData'],
   [{available:true,permission:'granted',steps:-2},'unreadable'],
   [{available:true,permission:'granted',steps:60000},'unreadable'],
   [{available:true,permission:'granted',steps:17,error:'invalid'},'unreadable'],
   [undefined,'unreadable'],
 ]){
   const {events,input}=setup();
   assert.equal(await syncAndroidStepsFromAction({...input,read:async()=>result}),status);
   assert.deepEqual(events,[]);
 }
});
test('grant across midnight refreshes the new day and never carries yesterday as today',async()=>{
 const {events,input}=setup();
 let first=true;
 const old=new Date(2026,11,12,23,59); const next=new Date(2026,11,13,0,1);
 const dates=[];
 input.now=()=>first?(first=false,old):next;
 input.read=async(date)=>{dates.push(dayKey(date));return dates.length===1?{available:true,permission:'not_determined',steps:null}:{available:true,permission:'granted',steps:7};};
 input.ask=async()=>({available:true,permission:'granted',steps:1500});
 assert.equal(await syncAndroidStepsFromAction(input),'saved');
 assert.deepEqual(dates,['2026-12-12','2026-12-13']);
 assert.deepEqual(events,[['saved',7,'2026-12-13']]);
});
test('account change while the OS permission dialog is open cannot persist activity',async()=>{
 const {events,input}=setup();let current=true;
 const result=await syncAndroidStepsFromAction({...input,isCurrent:()=>current,ask:async(date)=>{
   const reading=await input.ask(date);
   current=false;
   return reading;
 }});
 assert.equal(result,'cancelled');
 assert.ok(!events.find(e=>e[0]==='saved'));
});
test('both live Android entrypoints call the consent-and-save helper; iOS keeps its read-only path',()=>{
 for(const path of ['../components/CheckInTilesCard.tsx','../app/tracker/[id].tsx']){
   const code=readFileSync(new URL(path,import.meta.url),'utf8');
   assert.match(code,/if \(Platform\.OS === 'android'\) \{\s*[^}]*syncAndroidStepsFromAction\(/s);
   assert.match(code,/ask:\s*stepsHook\.requestPermission/);
   assert.match(code,/verifiedDeviceStepTotal\(await stepsHook\.refresh\(date\)\)/);
 }
});
