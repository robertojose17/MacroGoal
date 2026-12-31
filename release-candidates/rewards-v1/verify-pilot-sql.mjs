import {PGlite} from '@electric-sql/pglite';
import fs from 'node:fs';import assert from 'node:assert/strict';
const db=new PGlite();
await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
create schema auth;create table auth.users(id uuid primary key,is_anonymous bool default false,created_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table public.users(id uuid primary key,user_type text default 'free',timezone text default 'UTC');
create table public.goals(user_id uuid not null,daily_calories int not null,protein_g int not null,is_active boolean);
create table public.meals(id uuid primary key default gen_random_uuid(),user_id uuid not null,date date not null);
create table public.meal_items(id uuid primary key default gen_random_uuid(),meal_id uuid not null references meals(id),quantity numeric not null,calories numeric not null,protein numeric not null,is_scheduled boolean not null);
create table public.subscriptions(user_id text,revenuecat_app_user_id text);
create table public.revenuecat_events(id uuid primary key,event_type text,app_user_id text,original_app_user_id text,product_id text,environment text,raw_event jsonb,user_id uuid);
create schema macrogoal_erasure_private;create table macrogoal_erasure_private.requests(user_id uuid);
create function macrogoal_erasure_private.billing_locks(text[]) returns void language sql as $$select$$;
create function public.account_erasure_media_allowed_v1(uuid) returns boolean language sql as $$select not exists(select 1 from macrogoal_erasure_private.requests where user_id=$1)$$;
create table public.qa_fixture(owner uuid primary key);
create function public.common_premium_qa_scope_v1(uuid) returns jsonb language sql as $$select case when exists(select 1 from public.qa_fixture where owner=$1) then '{"qa":true}'::jsonb else null end$$;
create schema entitlement_cache_candidate;create table entitlement_cache_candidate.scopes(owner_id uuid,environment text,version bigint,proof jsonb,primary key(owner_id,environment));
create function public.common_premium_read_scope_v1(uuid,text) returns jsonb language sql as $$select jsonb_build_object('version',coalesce((select version from entitlement_cache_candidate.scopes where owner_id=$1 and environment=$2),0)::text,'evidence',(select proof from entitlement_cache_candidate.scopes where owner_id=$1 and environment=$2))$$;
`);
for(const f of ['FOUNDATION','PILOT','PAID-INGRESS','PAID-WORKER'])await db.exec(fs.readFileSync(new URL('./'+f+'.CANDIDATE.sql',import.meta.url),'utf8'));
let n=0;async function test(name,f){await f();console.log('PASS',name);n++}
const read=async(q,p=[])=> (await db.query(q,p)).rows[0];
// Fixed synthetic IDs; deliberately exercise one control and two treatments
// before capacity. Random first four control IDs could make this regression fail.
const rows=(await db.query("select md5('reward-pilot-fixture:'||n)::uuid id,(hashtextextended((md5('reward-pilot-fixture:'||n)::uuid)::text,741831)&1)=0 treatment from generate_series(1,30) n order by n")).rows;
const first=rows.slice(0,6), rest=rows.slice(6);
const treatedFixtures=rest.filter(x=>x.treatment),controlFixtures=rest.filter(x=>!x.treatment);
assert.ok(treatedFixtures.length>=2&&controlFixtures.length>=1);
const explicit=[treatedFixtures[0],controlFixtures[0],treatedFixtures[1]];
const owners=[...first,...explicit,...rest.filter(x=>!explicit.includes(x))].map(x=>x.id);
for(const a of owners){await db.query('insert into auth.users(id) values($1)',[a]);await db.query('insert into users(id) values($1)',[a]);}
const [A,B,C,D,E,F]=owners, product='macrogoal_premium:01-monthly';
const pre=async(a,store='android',p=product)=>(await read('select public.rewards_pilot_preflight_v1($1,$2,$3) v',[a,store,p])).v;
const assign=async(a,version='0',time=new Date().toISOString(),store='android',p=product)=>(await read('select public.rewards_pilot_assign_verified_v1($1,$2,$3,$4,$5) v',[a,store,p,version,time])).v;
await test('default closed and old worker assignment ACL revoked',async()=>{assert.equal((await pre(A)).decision,'closed');assert.deepEqual(await read("select has_function_privilege('authenticated','public.rewards_pilot_assign_verified_v1(uuid,text,text,text,timestamptz)','execute') a,has_function_privilege('service_role','public.rewards_worker_assign_v1(uuid)','execute') old,has_function_privilege('service_role','public.rewards_pilot_assign_verified_v1(uuid,text,text,text,timestamptz)','execute') s"),{a:false,old:false,s:true})});
await db.exec("update rewards_private.program set enrollment_enabled=true,capture_enabled=true,marketing_enabled=true,billing_enabled=true,pilot_started_at=now()-interval '1 hour';insert into rewards_private.products values('android','macrogoal_premium:01-monthly',true),('ios','Monthly_MG',true)");
await test('eligible exact fresh account and annual denied',async()=>{assert.equal((await pre(A)).decision,'eligible');assert.equal((await pre(A,'android','macrogoal_premium:02-yearly')).decision,'closed')});
await test('former premium, QA, old identity, erasing, authority active excluded',async()=>{
 await db.query("insert into subscriptions values($1,$1)",[B]);assert.equal((await pre(B)).decision,'closed');
 await db.query("insert into qa_fixture values($1)",[C]);assert.equal((await pre(C)).decision,'closed');
 await db.query("update auth.users set created_at=now()-interval '2 hours' where id=$1",[D]);assert.equal((await pre(D)).decision,'closed');
 await db.query("insert into macrogoal_erasure_private.requests values($1)",[E]);assert.equal((await pre(E)).decision,'closed');
 await db.query("insert into entitlement_cache_candidate.scopes values($1,'PRODUCTION',5,'{\"state\":\"active\"}')",[F]);assert.equal((await pre(F)).decision,'closed')
});
await test('stale history and authority version mismatch cannot assign',async()=>{assert.equal(await assign(A,'0',new Date(Date.now()-10000).toISOString()),'closed');await db.query("insert into entitlement_cache_candidate.scopes values($1,'PRODUCTION',1,null)",[A]);assert.equal(await assign(A),'closed')});
const choices=[];
await test('assignment stable, same exact platform, controlled cap',async()=>{
 await db.exec("update rewards_private.program set pilot_cap=2");
 for(const a of owners.slice(6)){const v=await assign(a);choices.push([a,v]);if(v==='treatment'||v==='control'){assert.equal(await assign(a),v);assert.equal(await assign(a,'0',new Date().toISOString(),'ios','Monthly_MG'),'closed');}if(v==='capacity')break;}
 assert.ok(choices.some(x=>x[1]==='treatment'));assert.ok(choices.some(x=>x[1]==='capacity'));assert.ok(Number((await read('select count(*) n from rewards_private.pilot_members where treatment')).n)<=2)
});
const treated=choices.find(x=>x[1]==='treatment')[0];const control=choices.find(x=>x[1]==='control')?.[0]??A;
const eventId='A0000000-0000-4000-8000-000000000001',row='a0000000-0000-4000-8000-000000000002';
const now=Date.now();const start=new Date(now+2000).toISOString(),end=new Date(now+30*86400000+2000).toISOString();
const ev={id:eventId,app_user_id:treated,original_app_user_id:treated,product_id:product,type:'INITIAL_PURCHASE',environment:'PRODUCTION',store:'PLAY_STORE',app_id:'app51c1b3abb7',purchased_at_ms:Date.parse(start),expiration_at_ms:Date.parse(end),price_in_purchased_currency:9.99,transaction_id:'GPA.1234-1234-1234-12345',currency:'USD'};
const capture=async(event)=>(await read('select public.rewards_capture_google_paid_v2($1) v',[event])).v;
const claim=async(id)=>(await read('select public.rewards_claim_google_paid_v1($1) v',[id])).v;
await test('durable authenticated notice before legacy insert; rollback then redelivery',async()=>{
 assert.equal(await capture({...ev,product_id:'annual'}),'ignored');
 await db.exec('begin');assert.equal(await capture(ev),'captured');await db.exec('rollback');
 assert.equal(Number((await read('select count(*) n from rewards_private.paid_ingress')).n),0);
 assert.equal(await capture(ev),'captured');
 // Simulate loss/failure of normal webhook insert: queue persists independently.
 assert.equal(Number((await read('select count(*) n from revenuecat_events')).n),0);
 assert.equal(await capture(ev),'duplicate');
 assert.equal(await capture({...ev,price_in_purchased_currency:19.99}),'conflict');
 assert.equal(Number((await read('select count(*) n from rewards_private.paid_ingress')).n),1);
 assert.equal((await read('select notice from rewards_private.paid_ingress')).notice.price_in_purchased_currency,9.99);
});
await test('paid ingress disallows anonymous roles',async()=>{assert.deepEqual(await read("select has_function_privilege('anon','public.rewards_capture_google_paid_v2(jsonb)','execute') a,has_function_privilege('authenticated','public.rewards_claim_google_paid_v1(text)','execute') u,has_function_privilege('service_role','public.rewards_claim_google_paid_v1(text)','execute') s"),{a:false,u:false,s:true})});
await test('due selector service-only, one pending exact ID and limit',async()=>{assert.deepEqual((await read('select public.rewards_due_google_paid_v1(3) v')).v,[eventId]);assert.equal((await read("select has_function_privilege('authenticated','public.rewards_due_google_paid_v1(integer)','execute') a")).a,false);});
let q;
await test('one active lease; no unproven claimant',async()=>{assert.equal(await claim(eventId.toLowerCase()),null);q=await claim(eventId);assert.equal(q.event.id,eventId);assert.equal(q.owner,treated);assert.equal(q.timezone,'UTC');assert.equal(await claim(eventId),null);assert.equal(await claim('other'),null);assert.deepEqual((await read('select public.rewards_due_google_paid_v1(3) v')).v,[])});
await new Promise(r=>setTimeout(r,2100));
const begin=async(lease,who=treated,proof=eventId)=> (await read('select public.rewards_begin_google_claimed_v1($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,null,true) v',[eventId,lease,who,'android',product,'a'.repeat(64),proof,start,end,'UTC','paid'])).v;
await test('wrong lease, owner, proof denied; exact claimed cycle inserted once',async()=>{assert.equal(await begin('a0000000-0000-4000-8000-000000000003'),null);assert.equal(await begin(q.lease,control),null);assert.equal(await begin(q.lease,treated,'wrong'),null);assert.equal(await begin(q.lease,treated,eventId.toLowerCase()),null);const id=await begin(q.lease);assert.ok(id);assert.equal(await begin(q.lease),id);assert.equal(await capture(ev),'duplicate');assert.equal(await claim(eventId),null);assert.equal(Number((await read('select count(*) n from rewards_private.cycles where owner=$1',[treated])).n),1);assert.equal((await read('select renewal_opted_out_at_enrollment from rewards_private.cycles where owner=$1',[treated])).renewal_opted_out_at_enrollment,true)});
await db.close();console.log('PILOT SQL TOTAL',n);
