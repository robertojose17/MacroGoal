import {PGlite} from '@electric-sql/pglite';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite();
await db.exec(`
create role anon; create role authenticated; create role service_role;
create schema auth; create table auth.users(id uuid primary key,is_anonymous bool default false);
create schema rewards_private; create table rewards_private.program(billing_enabled bool);
insert into rewards_private.program values(false);
create table public.users(id uuid primary key,user_type text,updated_at timestamptz);
create table public.subscriptions(user_id text primary key,status text,product_id text,updated_at timestamptz,purchased_at timestamptz,expiration_at timestamptz,store text,environment text,revenuecat_app_user_id text,current_period_start timestamptz,current_period_end timestamptz);
create table public.referrals(id uuid primary key,referrer_id uuid,referred_id uuid,converted_to_premium boolean default false,premium_converted_at timestamptz);
create table public.referral_commissions(referrer_id uuid,referred_id uuid,referral_id uuid,revenuecat_event_id text unique,product_id text,purchase_amount numeric,commission_amount numeric,status text,available_at timestamptz);
create table public.revenuecat_events(id uuid primary key default gen_random_uuid(),user_id uuid,app_user_id text,event_type text,product_id text,amount_usd numeric,created_at timestamptz default now(),raw_event jsonb,purchased_at timestamptz,expiration_at timestamptz,environment text,store text,event_data jsonb,original_app_user_id text,period_type text,price_in_purchased_currency numeric,currency text);
create schema mock; create table mock.erased(id uuid primary key);
create function public.account_erasure_billing_event_v1(jsonb) returns text language sql as $$select case when exists(select 1 from mock.erased where id::text=$1#>>'{event,app_user_id}') then 'blocked' else 'pass' end$$;
create function public.account_erasure_media_allowed_v1(uuid) returns bool language sql as $$select not exists(select 1 from mock.erased where id=$1)$$;
create function mock.fail_write() returns trigger language plpgsql as $$begin
 if current_setting('mock.fail_table',true)=tg_table_name then raise exception 'fixture injection'; end if; return new; end$$;
create trigger fail_profile before update on users for each row execute function mock.fail_write();
create trigger fail_mirror before update on subscriptions for each row execute function mock.fail_write();
create trigger fail_raw before insert on revenuecat_events for each row execute function mock.fail_write();
`);
for(const p of ['verified-referral-trigger.CANDIDATE.sql','webhook-convergence.CANDIDATE.sql'])await db.exec(fs.readFileSync(new URL('./'+p,import.meta.url),'utf8'));
await db.exec(`create trigger on_subscription_activated after insert or update of status on subscriptions for each row execute function handle_subscription_activated(); create trigger on_user_becomes_premium after update of user_type on users for each row execute function handle_user_becomes_premium();`);
const owner='11111111-1111-4111-8111-111111111111',ref='22222222-2222-4222-8222-222222222222',rid='33333333-3333-4333-8333-333333333333';
const product='macrogoal_premium:01-monthly';
const iso=n=>new Date(n).toISOString();
const now=Date.now();const oldStart=now-29*86400000, oldEnd=now+86400000, purchase=now-1000, expiry=now+31*86400000, snapshot=iso(now-10000);
const base={event:{id:'Exact-ABC-01',type:'RENEWAL',app_user_id:owner,original_app_user_id:owner,product_id:product,environment:'PRODUCTION',store:'PLAY_STORE',period_type:'NORMAL',purchased_at_ms:purchase,expiration_at_ms:expiry,price:9.99,price_in_purchased_currency:9.99,currency:'USD'}};
const extension={event:{...base.event,id:'Exact-Ext-01',type:'SUBSCRIPTION_EXTENDED',purchased_at_ms:oldStart,price:0,price_in_purchased_currency:0}};
async function reset(open=true){await db.exec(`set mock.fail_table=''; truncate rewards_private.webhook_convergence,revenuecat_events,users,subscriptions,referrals,referral_commissions,auth.users,mock.erased; update rewards_private.program set billing_enabled=${open}`);await db.query('insert into auth.users values($1,false)',[owner]);await db.query('insert into users values($1,$2,$3)',[owner,'free',snapshot]);await db.query('insert into subscriptions values($1,$2,$3,$4,$5,$6,$7,$8,$1,$5,$6)',[owner,'active',product,snapshot,iso(oldStart),iso(oldEnd),'PLAY_STORE','PRODUCTION']);await db.query('insert into referrals(id,referrer_id,referred_id) values($1,$2,$3)',[rid,ref,owner]);}
async function run(payload=base, proofExpiry=expiry, proofTime=Date.now(), sVersion=snapshot,uVersion=snapshot){return (await db.query('select public.rewards_converge_existing_google_monthly_v1($1,$2,$3,$4,$5,$6) v',[payload,owner,iso(proofExpiry),iso(proofTime),sVersion,uVersion])).rows[0].v;}
async function state(){return (await db.query(`select (select count(*)::int from revenuecat_events) events,(select count(*)::int from rewards_private.webhook_convergence) receipts,(select count(*)::int from referral_commissions) commissions,(select user_type from users) tier,(select expiration_at from subscriptions) expiry`)).rows[0]}
async function unchanged(){const a=await state();assert.equal(a.events,0);assert.equal(a.receipts,0);assert.equal(a.commissions,0);assert.equal(a.tier,'free');assert.equal(new Date(a.expiry).getTime(),oldEnd);}
await reset(false);assert.equal(await run(),'closed');await unchanged();
for(const [payload,table] of [[extension,'subscriptions'],[base,'users'],[base,'revenuecat_events']]) {
 await reset();await db.exec(`set mock.fail_table='${table}'`);await assert.rejects(run(payload),/fixture injection/);await unchanged();
 await db.exec("set mock.fail_table=''");assert.equal(await run(payload),'complete');const a=await state();assert.equal(a.events,1);assert.equal(a.receipts,1);assert.equal(a.tier,'premium');assert.equal(new Date(a.expiry).getTime(),expiry);assert.equal(a.commissions,payload===extension?0:1);assert.equal(await run(payload),'complete');assert.deepEqual(await state(),a);
}
await reset();assert.equal(await run(base,expiry-1000),'unverified');await unchanged();
await reset();assert.equal(await run(base,expiry,now-61000),'unverified');await unchanged();
await reset();assert.equal(await run(base,expiry,Date.now(),iso(now-9999)),'reconcile');await unchanged();
await reset();assert.equal(await run(base,expiry,Date.now(),snapshot,iso(now-9999)),'reconcile');await unchanged();
await reset();await db.query('update subscriptions set expiration_at=$1 where user_id=$2',[iso(expiry+1000),owner]);assert.equal(await run(),'reconcile');assert.equal(new Date((await state()).expiry).getTime(),expiry+1000);
await reset();await db.query('insert into mock.erased values($1)',[owner]);assert.equal(await run(),'erased');await unchanged();
await reset();assert.equal(await run(),'complete');const a=await state();await db.query('update subscriptions set expiration_at=$1 where user_id=$2',[iso(expiry+1000),owner]);assert.equal(await run(),'complete');assert.equal(new Date((await state()).expiry).getTime(),expiry+1000);assert.equal((await state()).commissions,1);assert.equal(await run({event:{...base.event,price:8.99}}),'conflict');
await reset();await db.query('insert into revenuecat_events(event_type,raw_event,event_data) values($1,$2,$2)',['RENEWAL',base]);assert.equal(await run(),'legacy_unverified');assert.equal((await state()).receipts,0);
await reset();assert.equal(await run(extension),'complete');await db.exec('delete from revenuecat_events');assert.equal((await state()).receipts,0);
await reset();assert.equal(await run({event:{...base.event,price:0}}),'unverified');await unchanged();
let p=await db.query("select has_function_privilege('anon','public.rewards_converge_existing_google_monthly_v1(jsonb,uuid,timestamptz,timestamptz,timestamptz,timestamptz)','execute') a,has_function_privilege('authenticated','public.rewards_converge_existing_google_monthly_v1(jsonb,uuid,timestamptz,timestamptz,timestamptz,timestamptz)','execute') b,has_function_privilege('service_role','public.rewards_converge_existing_google_monthly_v1(jsonb,uuid,timestamptz,timestamptz,timestamptz,timestamptz)','execute') c");assert.deepEqual(p.rows[0],{a:false,b:false,c:true});
console.log('15 isolated transactional paths: rollback+retry (raw, mirror, profile), complete replay, no duplicate/zero-price commission, CAS, stale proof/expiry, erasure, legacy ambiguity, cascade and ACL. Provider and erasure mocked, NOT rollout-ready.');
await db.close();
