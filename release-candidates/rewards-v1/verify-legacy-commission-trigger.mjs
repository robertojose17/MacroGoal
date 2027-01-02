import {PGlite} from '@electric-sql/pglite';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite();
await db.exec(`
create table public.users(id uuid primary key,user_type text);
create table public.subscriptions(user_id text primary key,status text,product_id text,updated_at timestamptz default now(),purchased_at timestamptz,expiration_at timestamptz,store text,environment text);
create table public.referrals(id uuid primary key,referrer_id uuid,referred_id uuid,converted_to_premium boolean default false,premium_converted_at timestamptz);
create table public.referral_commissions(referrer_id uuid,referred_id uuid,referral_id uuid,revenuecat_event_id text unique,product_id text,purchase_amount numeric,commission_amount numeric,status text,available_at timestamptz);
create table public.revenuecat_events(id uuid primary key default gen_random_uuid(),user_id uuid,app_user_id text,event_type text,product_id text,amount_usd numeric,created_at timestamptz default now(),raw_event jsonb,purchased_at timestamptz,expiration_at timestamptz,environment text,store text);
`);
await db.exec(fs.readFileSync(new URL('./live-legacy-commission-triggers.sql',import.meta.url),'utf8'));
await db.exec(`create trigger on_subscription_activated after insert or update of status on subscriptions for each row execute function handle_subscription_activated(); create trigger on_user_becomes_premium after update of user_type on users for each row execute function handle_user_becomes_premium();`);
const id='11111111-1111-4111-8111-111111111111',ref='22222222-2222-4222-8222-222222222222',rid='33333333-3333-4333-8333-333333333333';
const product='macrogoal_premium:01-monthly';
async function setup(){await db.exec('truncate users,subscriptions,referrals,referral_commissions,revenuecat_events');await db.query('insert into users values($1,$2)',[id,'free']);await db.query('insert into referrals(id,referrer_id,referred_id) values($1,$2,$3)',[rid,ref,id]);}
async function charge(){return (await db.query('select purchase_amount::float8 amount,commission_amount::float8 commission from referral_commissions')).rows;}
await setup();await db.query('insert into subscriptions(user_id,status,product_id) values($1,$2,$3)',[id,'active',product]);assert.deepEqual(await charge(),[{amount:9.99,commission:3.5}]);console.log('Exact live subscription trigger: no paid event still creates $3.50.');
await setup();await db.query('update users set user_type=$1 where id=$2',['premium',id]);assert.deepEqual(await charge(),[{amount:9.99,commission:3.5}]);console.log('Exact live profile trigger: no paid event still creates $3.50.');
await setup();await db.query('insert into revenuecat_events(app_user_id,event_type,product_id,amount_usd,raw_event) values($1,$2,$3,$4,$5)',[id,'RENEWAL',product,0,{event:{price:0}}]);await db.query('insert into subscriptions(user_id,status,product_id) values($1,$2,$3)',[id,'active',product]);assert.deepEqual(await charge(),[{amount:9.99,commission:3.5}]);console.log('Exact live subscription trigger: zero-price renewal still creates $3.50.');
await db.exec(fs.readFileSync(new URL('./verified-referral-trigger.CANDIDATE.sql',import.meta.url),'utf8'));
const purchase=new Date(Date.now()-86400000);const expiry=new Date(Date.now()+30*86400000);
const raw={event:{id:'fixture-paid-A',type:'RENEWAL',app_user_id:id,product_id:product,environment:'PRODUCTION',store:'PLAY_STORE',period_type:'NORMAL',purchased_at_ms:purchase.getTime(),expiration_at_ms:expiry.getTime(),price:9.99,price_in_purchased_currency:9.99}};
async function mirror(){await db.query('insert into subscriptions(user_id,status,product_id,purchased_at,expiration_at,environment,store) values($1,$2,$3,$4,$5,$6,$7)',[id,'active',product,purchase.toISOString(),expiry.toISOString(),'PRODUCTION','PLAY_STORE']);}
async function evt(payload,kind='RENEWAL'){await db.query('insert into revenuecat_events(app_user_id,event_type,product_id,amount_usd,raw_event,purchased_at,expiration_at,environment,store) values($1,$2,$3,$4,$5,$6,$7,$8,$9)',[id,kind,product,999,payload,purchase.toISOString(),expiry.toISOString(),'PRODUCTION','PLAY_STORE']);}
await setup();await mirror();assert.deepEqual(await charge(),[]);await db.query('update users set user_type=$1 where id=$2',['premium',id]);assert.deepEqual(await charge(),[]);
await setup();await evt({...raw,event:{...raw.event,price:0,price_in_purchased_currency:0}});await mirror();assert.deepEqual(await charge(),[]);
await setup();await evt(raw);await mirror();await db.query('update users set user_type=$1 where id=$2',['premium',id]);assert.deepEqual(await charge(),[{amount:9.99,commission:3.5}]);
await setup();await evt(raw);await new Promise(r=>setTimeout(r,10));await evt({...raw,event:{...raw.event,type:'SUBSCRIPTION_EXTENDED',id:'free-extension'}},'SUBSCRIPTION_EXTENDED');await mirror();assert.deepEqual(await charge(),[]);
for(const patch of [{price:null},{price_in_purchased_currency:null},{environment:'SANDBOX'},{store:'PROMOTIONAL'},{period_type:'TRIAL'},{app_user_id:ref},{purchased_at_ms:purchase.getTime()-1},{expiration_at_ms:expiry.getTime()+1},{id:null}]){
 await setup();await evt({...raw,event:{...raw.event,...patch}});await mirror();assert.deepEqual(await charge(),[]);
}
console.log('13 strict candidate DB paths passed: no inferred price, exact positive event, no duplicate trigger, extension and mismatches rejected.');
await db.close();
