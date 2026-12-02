import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash, timingSafeEqual } from 'node:crypto';

const checkedInSource=await readFile(new URL('../supabase/functions/revenuecat-webhook/index.ts',import.meta.url),'utf8');
// Strip only the environment imports and one preexisting TypeScript annotation.
// Run the exact handler against an injected, recording Supabase client.
const runnable=checkedInSource.replace(/^import .*;\r?\n/gm,'').replace(/: any =/g,' =')
  .replace('let newUserType: string | null','let newUserType')
  .replace("await import('node:crypto')",'cryptoFunctions');
const load = new Function('serve','createClient','Deno','console','cryptoFunctions',runnable);
const secret='Bearer synthetic-fixture';
const id='00000000-0000-4000-8000-000000000002';

function fixture({boundary='pass',inserted=true,error=false}={}) {
  const calls=[];
  const db={
    rpc:async(name,args)=>{calls.push(['rpc',name]);assert.ok(args.p_payload.event.id);return {data:boundary,error:error?{}:null};},
    from(name){
      calls.push(['table',name]);
      return {
        insert(){return {select(){return {maybeSingle:async()=>({data:inserted?{id}:null,error:null})};}};},
        upsert:async row=>{calls.push(['subscription',row.user_id,row.status]);return {error:null};},
        update(val){return {eq:async()=>{calls.push(['profile',val.user_type]);return {error:null};}};},
      };
    },
  };
  let run;
  load(f=>{run=f;},()=>db,{env:{get:()=>secret}},{log(){},error(){},warn(){}},{createHash,timingSafeEqual});
  const input=(type,auth=secret)=>new Request('https://example.invalid/webhook',{
    method:'POST',headers:{Authorization:auth},body:JSON.stringify({event:{id:'fixture-event',type,app_user_id:id}}),
  });
  return {calls,run,input};
}
test('authenticated fenced, replayed and database-race-blocked deliveries never mutate subscriptions',async()=>{
  for(const scenario of [{boundary:'blocked'},{boundary:'duplicate'},{boundary:'pass',inserted:false}]){
    const f=fixture(scenario);
    assert.equal((await f.run(f.input('CANCELLATION'))).status,200);
    assert.deepEqual(f.calls,[
      ['rpc','account_erasure_billing_event_v1'],...(scenario.inserted===false?[['table','revenuecat_events']]:[]),
    ]);
  }
});
test('unavailable billing boundary retries; authentication and diagnostic TEST still run before the database',async()=>{
  const f=fixture({error:true});
  assert.equal((await f.run(f.input('CANCELLATION','invalid'))).status,401);
  assert.equal((await f.run(f.input('TEST'))).status,200);
  assert.deepEqual(f.calls,[]);
  assert.equal((await f.run(f.input('CANCELLATION'))).status,503);
  assert.deepEqual(f.calls,[['rpc','account_erasure_billing_event_v1']]);
});
test('ordinary cancellation still keeps the surviving subscription active until expiration',async()=>{
  const f=fixture();
  assert.equal((await f.run(f.input('CANCELLATION'))).status,200);
  assert.deepEqual(f.calls,[
    ['rpc','account_erasure_billing_event_v1'],['table','revenuecat_events'],['table','subscriptions'],
    ['subscription',id,'active'],['table','users'],['profile','premium'],
  ]);
});
