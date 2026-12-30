import fs from 'node:fs';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {PGlite} from '@electric-sql/pglite';
const require=createRequire(import.meta.url),ts=require('typescript');
const cache=new Map();const load=p=>{p=new URL(p,import.meta.url).pathname;if(cache.has(p))return cache.get(p);const e={};cache.set(p,e);const m=ts.transpileModule(fs.readFileSync(p,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});assert.equal(m.diagnostics.length,0);new Function('exports','require',m.outputText)(e,rel=>load(new URL(rel,'file://'+p).pathname));return e};
const {createReceiptManager}=load('../../../utils/erasureReceiptCore.ts');
const {createErasureHandler}=load('../edge/account-erasure-v2/handler.ts');
const {createReceiptStatusHandler}=load('../edge/account-erasure-v2/receiptStatus.ts');
const A='00000000-0000-4000-8000-000000000001',B='00000000-0000-4000-8000-000000000002',C='00000000-0000-4000-8000-000000000003';
const R='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',S='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
let count=0;async function test(name,f){await f();count++;console.log('PASS',name)}
function fixture(options={}){
 let stored=null,owner=A,intakes=0,writes=0,receipts=new Map(),calls=[],i=0;
 const d={read:async()=>stored,write:async x=>{stored=x;writes++},random:()=>[R,S][i++],session:async()=>owner?{owner,token:'token-'+owner}:null,verify:async()=>true,request:async(kind,r,token)=>{calls.push(kind);if(kind==='status')return {status:200,body:{version:'v2',status:receipts.get(r)??null}};assert.ok(stored.includes(r));assert.equal(token,'token-'+owner);intakes++;receipts.set(r,'pending');return {status:202,body:{version:'v2',status:'accepted'}}},...options};
 return {d,manager:()=>createReceiptManager(d),setOwner:o=>owner=o,setStored:s=>stored=s,stored:()=>stored,intakes:()=>intakes,writes:()=>writes,receipts,calls};
}
await test('durable write before first intake; pending not processed',async()=>{const f=fixture();assert.equal(await f.manager().submit(A),'pending');assert.equal(f.intakes(),1);assert.equal(f.writes(),1);assert.deepEqual(f.calls,['status','intake'])});
await test('restart reuses receipt; no second intake',async()=>{const f=fixture();await f.manager().submit(A);assert.equal(await f.manager().submit(A),'pending');assert.equal(f.intakes(),1)});
await test('response lost after server commit; status recovers',async()=>{const f=fixture();const orig=f.d.request;f.d.request=async(...a)=>{const out=await orig(...a);if(a[0]==='intake')throw Error('lost');return out};assert.equal(await f.manager().submit(A),'pending');assert.equal(f.intakes(),1)});
await test('response lost before commit; unknown, no automatic replay',async()=>{const f=fixture();const orig=f.d.request;f.d.request=async(...a)=>{if(a[0]==='intake')throw Error('lost');return orig(...a)};assert.equal(await f.manager().submit(A),'unknown');assert.equal(f.intakes(),0);assert.ok(f.stored().includes(R))});
await test('legacy endpoint response refuses intake',async()=>{const f=fixture({request:async()=>({status:400,body:null})});assert.equal(await f.manager().submit(A),'unavailable');assert.equal(f.intakes(),0)});
await test('legacy pending shape cannot trigger intake',async()=>{const f=fixture({request:async()=>({status:200,body:'pending'})});assert.equal(await f.manager().submit(A),'unavailable')});
await test('verified processed only from status',async()=>{const f=fixture();await f.manager().submit(A);f.receipts.set(R,'processed');assert.deepEqual(await f.manager().check(),['processed'])});
await test('signed-out status survives session loss',async()=>{const f=fixture();await f.manager().submit(A);f.setOwner(null);assert.deepEqual(await f.manager().check(),['pending'])});
await test('owner switch and own-account isolation',async()=>{const f=fixture();await f.manager().submit(A);f.setOwner(B);assert.deepEqual(await f.manager().check(),[]);assert.equal(await f.manager().submit(A),'owner_changed');assert.equal(await f.manager().submit(B),'pending');assert.equal(f.writes(),2);assert.deepEqual(await f.manager().check(),['pending']);f.setOwner(null);assert.deepEqual(await f.manager().check(),['pending','pending'])});
await test('session changes during status before intake',async()=>{const f=fixture();f.d.request=async()=>{f.setOwner(B);return {status:200,body:{version:'v2',status:null}}};assert.equal(await f.manager().submit(A),'owner_changed');assert.equal(f.intakes(),0)});
await test('storage failure fails closed',async()=>{const f=fixture({write:async()=>{throw Error('cannot persist')}});assert.equal(await f.manager().submit(A),'unavailable');assert.equal(f.intakes(),0)});
await test('readback mismatch fails closed',async()=>{const f=fixture({write:async()=>{}});assert.equal(await f.manager().submit(A),'unavailable');assert.equal(f.intakes(),0)});
await test('corrupt storage never overwritten',async()=>{const f=fixture();f.setStored('broken');assert.equal(await f.manager().submit(A),'unavailable');assert.equal(f.writes(),0)});
await test('double tap serialized',async()=>{const f=fixture();const m=f.manager();assert.deepEqual(await Promise.all([m.submit(A),m.submit(A)]),['pending','pending']);assert.equal(f.intakes(),1)});
await test('invalid local auth fails closed',async()=>{const f=fixture({verify:async()=>false});assert.equal(await f.manager().submit(A),'owner_changed');assert.equal(f.writes(),0)});
const ownerN=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const receiptN=n=>'aaaaaaaa-aaaa-4aaa-8aaa-'+String(n).padStart(12,'0');
await test('six unavailable preflights cannot fill store; healthy seventh submits',async()=>{
 const f=fixture();let n=0;f.d.random=()=>receiptN(++n);const orig=f.d.request;
 f.d.request=async()=>({status:503,body:null});const m=f.manager();
 for(let j=1;j<=6;j++){f.setOwner(ownerN(j));assert.equal(await m.submit(ownerN(j)),'unavailable');}
 assert.equal(f.writes(),0);assert.equal(f.stored(),null);assert.equal(f.intakes(),0);
 f.d.request=orig;f.setOwner(ownerN(7));assert.equal(await m.submit(ownerN(7)),'pending');
 assert.equal(f.writes(),1);assert.equal(f.intakes(),1);assert.deepEqual(JSON.parse(f.stored()),[{owner:ownerN(7),receipt:receiptN(7)}]);
});
await test('new receipt with non-null status never persisted or shown as owner proof',async()=>{
 for(const status of ['pending','processed']){const f=fixture({request:async()=>({status:200,body:{version:'v2',status}})});
 assert.equal(await f.manager().submit(A),'unavailable');assert.equal(f.writes(),0);assert.equal(f.intakes(),0);}
});
await test('preflight rejects malformed successful status even with null',async()=>{
 for(const body of [{version:'v1',status:null},{version:'v2',status:null,extra:1},{version:'v2'},{version:'v2',status:'accepted'}]){
 const f=fixture({request:async()=>({status:200,body})});assert.equal(await f.manager().submit(A),'unavailable');
 assert.equal(f.writes(),0);assert.equal(f.intakes(),0);}
});
await test('genuinely full store never overwrites or evicts pending, unknown or processed receipts',async()=>{
 const f=fixture();const existing=Array.from({length:6},(_,i)=>({owner:ownerN(i+1),receipt:receiptN(i+1)}));const fixed=JSON.stringify(existing);
 f.setStored(fixed);f.receipts.set(existing[0].receipt,'pending');f.receipts.set(existing[1].receipt,'processed');f.setOwner(ownerN(7));
 const m=f.manager();assert.equal(await m.submit(ownerN(7)),'device_full');assert.equal(f.stored(),fixed);assert.equal(f.writes(),0);assert.deepEqual(f.calls,[]);
 f.setOwner(null);assert.deepEqual(await m.check(),['pending','processed','unknown','unknown','unknown','unknown']);assert.equal(f.stored(),fixed);
 f.setOwner(existing[0].owner);assert.equal(await m.submit(existing[0].owner),'pending');assert.equal(f.intakes(),0);
 f.setOwner(existing[2].owner);assert.equal(await m.submit(existing[2].owner),'pending');assert.equal(f.intakes(),1);assert.equal(f.stored(),fixed);
});
await test('full queue offline stays intact and distinct device_full state',async()=>{
 const f=fixture({request:async()=>{throw Error('offline')}});const fixed=JSON.stringify(Array.from({length:6},(_,i)=>({owner:ownerN(i+1),receipt:receiptN(i+1)})));
 f.setStored(fixed);f.setOwner(ownerN(7));assert.equal(await f.manager().submit(ownerN(7)),'device_full');assert.equal(f.stored(),fixed);assert.equal(f.writes(),0);
 f.setOwner(null);assert.deepEqual(await f.manager().check(),Array(6).fill('unavailable'));assert.equal(f.stored(),fixed);
});
await test('owner switch during new preflight cannot allocate or intake',async()=>{
 const f=fixture();f.d.request=async()=>{f.setOwner(B);return {status:200,body:{version:'v2',status:null}}};
 assert.equal(await f.manager().submit(A),'owner_changed');assert.equal(f.writes(),0);assert.equal(f.intakes(),0);
});
await test('owner switch during receipt persistence blocks intake and preserves own proof',async()=>{
 const f=fixture(),orig=f.d.write;f.d.write=async x=>{await orig(x);f.setOwner(B)};
 assert.equal(await f.manager().submit(A),'owner_changed');assert.equal(f.intakes(),0);assert.deepEqual(JSON.parse(f.stored()),[{owner:A,receipt:R}]);assert.deepEqual(await f.manager().check(),[]);
});
await test('new preflight and exact durable readback precede intake',async()=>{
 const f=fixture();const trace=[],read=f.d.read,write=f.d.write,request=f.d.request;
 f.d.read=async()=>{trace.push('read');return read()};f.d.write=async x=>{trace.push('write');return write(x)};
 f.d.request=async(...args)=>{trace.push(args[0]);return request(...args)};
 assert.equal(await f.manager().submit(A),'pending');assert.deepEqual(trace,['read','status','write','read','intake']);
});
await test('static native UI has actionable bilingual public help, no data in URL, no automatic open',async()=>{
 const base=new URL('../../../',import.meta.url);
 const component=fs.readFileSync(new URL('components/ErasureReceiptStatus.tsx',base),'utf8');
 const screen=fs.readFileSync(new URL('app/delete-account.tsx',base),'utf8');
 assert.ok(component.includes("Linking.openURL('https://clear-macro-path.lovable.app/help')"));
 assert.ok(component.includes('device_full:es?'));assert.ok(component.includes('onPress:()=>{void openErasureHelp(es);}'));
 assert.ok(component.includes('Account deletion help')&&component.includes('Ayuda para eliminar cuenta'));
 assert.ok(screen.includes("result==='device_full'")&&screen.includes('accessibilityRole="link" onPress={()=>{void openErasureHelp(es);}}'));
 assert.ok(screen.includes('manageSubscription')&&screen.includes('disabled={deleting||status!==null}'));
 for(const [file,source] of [['component.tsx',component],['screen.tsx',screen]]){
  const m=ts.transpileModule(source,{fileName:file,compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});assert.equal(m.diagnostics.length,0);
 }
});
let enqueued=0;
const h=createErasureHandler({allowed:()=>[A],getUser:async t=>t==='token'?{id:A,is_anonymous:false}:t==='other'?{id:B,is_anonymous:false}:t==='anon'?{id:A,is_anonymous:true}:null,enqueue:async(a,r)=>{assert.equal(a,A);assert.equal(r,R);enqueued++;return C},statusV2:createReceiptStatusHandler(async r=>r===R?'pending':null,'v2')});
const req=(headers={},body={receipt:R})=>new Request('https://example.invalid/functions/v1/account-erasure-v2',{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)});
await test('v2 edge no bearer, anonymous or different woman/man account',async()=>{for(const [auth,code] of [['',401],['Bearer anon',401],['Bearer other',503]])assert.equal((await h(req({'x-erasure-intake':'v2',authorization:auth}))).status,code);assert.equal(enqueued,0)});
await test('v2 endpoint refuses legacy and forged actor field',async()=>{assert.equal((await h(req({authorization:'Bearer token'}))).status,400);assert.equal((await h(req({'x-erasure-intake':'v2',authorization:'Bearer token'},{receipt:R,actor:B}))).status,400);assert.equal(enqueued,0)});
await test('v2 bounded body and malformed UUID',async()=>{for(const body of [{receipt:'x'},{receipt:R+'a'.repeat(300)}])assert.equal((await h(req({'x-erasure-intake':'v2',authorization:'Bearer token'},body))).status,400);assert.equal(enqueued,0)});
await test('v2 signed-out receipt status is minimal no-store',async()=>{const r=await h(req({'x-erasure-status':'v2'}));assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');assert.deepEqual(await r.json(),{version:'v2',status:'pending'})});
await test('v2 edge explicit intake returns only acceptance',async()=>{const r=await h(req({'x-erasure-intake':'v2',authorization:'Bearer token'}));assert.equal(r.status,202);assert.deepEqual(await r.json(),{version:'v2',status:'accepted'});assert.equal(enqueued,1)});
await test('v2 rejects mixed status/intake and v1 status',async()=>{assert.equal((await h(req({'x-erasure-status':'v2','x-erasure-intake':'v2'}))).status,400);assert.equal((await h(req({'x-erasure-status':'v1'}))).status,400)});
const db=new PGlite();await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
create schema auth;create table auth.users(id uuid primary key,is_anonymous boolean not null default false);
create schema macrogoal_erasure_private;
create table macrogoal_erasure_private.requests(id uuid primary key default gen_random_uuid(),user_id uuid unique,affiliate_review_at timestamptz,completed_at timestamptz,next_attempt timestamptz default clock_timestamp());
create table macrogoal_erasure_private.rollout(mode text,qa_user_id uuid);
create table macrogoal_erasure_private.billing_tombstones(identity_key text primary key,request_id uuid references macrogoal_erasure_private.requests(id));
create table public.subscriptions(user_id uuid,revenuecat_app_user_id text,revenuecat_original_app_user_id text);
create function macrogoal_erasure_private.billing_locks(text[]) returns void language sql as $$select$$;
create function macrogoal_erasure_private.billing_normalize(uuid) returns text language sql as $$select $1::text$$;
create function macrogoal_erasure_private.billing_key_id(text) returns text language sql as $$select $1$$;
create function macrogoal_erasure_private.billing_owns(uuid,text) returns boolean language sql as $$select exists(select 1 from macrogoal_erasure_private.billing_tombstones t join macrogoal_erasure_private.requests r on r.id=t.request_id where t.identity_key=$2 and r.user_id=$1)$$;
create function macrogoal_erasure_private.assert_supported_scope(uuid) returns void language sql as $$select$$;
create function macrogoal_erasure_private.affiliate_commission_link(uuid) returns boolean language sql as $$select $1='00000000-0000-4000-8000-000000000003'::uuid$$;
`);
await db.exec(fs.readFileSync(new URL('./LIVE-V1.FIXTURE.sql',import.meta.url),'utf8'));await db.exec(fs.readFileSync(new URL('../RECEIPT.CANDIDATE.sql',import.meta.url),'utf8'));
const sql=async(q,p=[])=> (await db.query(q,p)).rows[0];
await db.query("insert into auth.users(id) values($1),($2),($3)",[A,B,C]);
await db.query("insert into macrogoal_erasure_private.rollout values('qa',$1),('qa',$2),('qa',$3)",[A,B,C]);
const intake=async(a,r,aliases=[])=> (await sql("select public.account_erasure_request_v2($1,$2,$3) as id",[a,aliases,r])).id;
const status=async r=>(await sql("select public.account_erasure_receipt_status_v2($1) as status",[r])).status;
let a;
await test('SQL v1 actual intake + atomic v2 mapping; service-only ACL',async()=>{a=await intake(A,R);assert.equal(await status(R),'pending');assert.deepEqual(await sql("select has_function_privilege('anon','public.account_erasure_request_v2(uuid,text[],uuid)','execute') a,has_function_privilege('authenticated','public.account_erasure_receipt_status_v2(uuid)','execute') u,has_function_privilege('service_role','public.account_erasure_request_v2(uuid,text[],uuid)','execute') s,has_table_privilege('authenticated','macrogoal_erasure_private.client_receipts_v2','select') t"),{a:false,u:false,s:true,t:false})});
await test('SQL same owner resubmit idempotent',async()=>assert.equal(await intake(A,R),a));
await test('SQL different owner receipt collision rolls back request and tombstones',async()=>{await assert.rejects(intake(B,R));assert.equal(Number((await sql('select count(*) n from macrogoal_erasure_private.requests where user_id=$1',[B])).n),0);assert.equal(Number((await sql('select count(*) n from macrogoal_erasure_private.billing_tombstones where identity_key=$1',[B])).n),0)});
await test('SQL independent second owner',async()=>{assert.notEqual(await intake(B,S),a);assert.equal(await status(S),'pending')});
await test('SQL affiliate review preserves pending without billing freeze',async()=>{const r='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';await intake(C,r);assert.equal(await status(r),'pending');assert.equal(Number((await sql('select count(*) n from macrogoal_erasure_private.billing_tombstones where identity_key=$1',[C])).n),0)});
await test('SQL shared alias guard blocks whole intake',async()=>{const alias='$RCAnonymousID:other';await db.query('insert into subscriptions values($1,$2,$2)',[B,alias]);await assert.rejects(intake(A,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',[alias]));assert.equal(await status('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4'),null)});
await test('SQL completed state after identity removed; v1 still works; TTL',async()=>{await db.query('update macrogoal_erasure_private.requests set completed_at=now(),user_id=null where id=$1',[a]);assert.equal(await status(R),'processed');assert.equal((await sql('select public.account_erasure_receipt_status_v1($1) status',[a])).status,'processed');await db.query("update macrogoal_erasure_private.requests set completed_at=now()-interval '91 days' where id=$1",[a]);assert.equal(await status(R),null)});
await test('SQL gate rejects non-QA actor and malformed receipt',async()=>{await db.query('delete from macrogoal_erasure_private.rollout where qa_user_id=$1',[B]);await assert.rejects(intake(B,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5'));await assert.rejects(intake(C,'aaaaaaaa-aaaa-1aaa-8aaa-aaaaaaaaaaa6'))});
await test('SQL request deletion cascades mapping',async()=>{await db.query('delete from macrogoal_erasure_private.billing_tombstones where request_id=$1',[a]);await db.query('delete from macrogoal_erasure_private.requests where id=$1',[a]);assert.equal(Number((await sql('select count(*) n from macrogoal_erasure_private.client_receipts_v2 where request_id=$1',[a])).n),0)});
await db.close();
console.log('TOTAL',count);
