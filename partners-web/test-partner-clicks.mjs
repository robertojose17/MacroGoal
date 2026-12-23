import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const db=await PGlite.create();
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const q=async(sql)=> (await db.query(sql)).rows;
let passed=0;
async function check(label,fn){await fn(); console.log('PASS',label);passed++}
async function as(role,n,fn){await db.exec(`set role ${role}; select set_config('test.user_id','${n?id(n):''}',false);`);try{return await fn()}finally{await db.exec('reset role')}}
const rpc=(n,args='')=>q(`select public.${n}(${args}) result`).then(x=>x[0].result);
try {
await db.exec(`create role anon; create role authenticated; create schema auth; create table auth.users(id uuid primary key,email_confirmed_at timestamptz,created_at timestamptz default now()); create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.user_id',true),'')::uuid$$; grant usage on schema auth to authenticated,anon;
create table public.users(id uuid primary key,is_admin boolean);
create table public.affiliate_profiles(id uuid primary key,user_id uuid,status text);
create table public.affiliate_applications(id uuid primary key);
create table public.affiliate_attributions(customer_user_id uuid);
create table public.affiliate_commissions(affiliate_profile_id uuid);
create table public.affiliate_payouts(affiliate_profile_id uuid,status text,total_amount numeric);
create table public.referrals(referred_id uuid);
create table public.revenuecat_events(app_user_id text,environment text,event_type text,amount_usd numeric,revenue_usd numeric,raw_event jsonb);
insert into auth.users(id,email_confirmed_at) values('${id(1)}',now()),('${id(2)}',now()),('${id(3)}',now()),('${id(4)}',null),('${id(5)}',now()),('${id(6)}',now()),('${id(7)}',now());
insert into public.users values('${id(1)}',true),('${id(2)}',false),('${id(3)}',false);
insert into public.affiliate_profiles values('${id(100)}','${id(2)}','active'),('${id(200)}','${id(3)}','approved');
insert into public.affiliate_commissions values('${id(100)}'),('${id(200)}'),('${id(200)}');
insert into public.affiliate_payouts values('${id(100)}','paid',12),('${id(200)}','paid',98),('${id(100)}','pending',20);`);
await db.exec(readFileSync(new URL('./partners-foundation.sql',import.meta.url),'utf8'));

await db.exec(readFileSync(new URL('./partners-operations.sql',import.meta.url),'utf8'));
const apply=(name,handle,email,terms='v2')=>rpc('partners_apply_v2',["'"+name+"'","'"+handle+"'","'"+email+"'","'"+terms+"'"].join(','));
const partner=id(5); const partner2=id(6);
const schema='macrogoal_partners_private';
const balance=n=>as('authenticated',n,()=>rpc('partners_dashboard_v2'));
const payout=(n,amount,email,confirmation)=>rpc('partners_record_paid_v2', "'" + id(n) + "'," + amount + ",'" + email + "','" + confirmation + "'");
await db.exec(readFileSync(new URL('./partners-payout-intents.sql',import.meta.url),'utf8'));
await db.exec(readFileSync(new URL('./partners-clicks.sql',import.meta.url),'utf8'));
const click=(slug,id,platform='APP_STORE')=>rpc('partners_click_v1',"'"+slug+"','"+id+"','"+platform+"'");
const anon=fn=>as('anon',null,fn);
const admin=fn=>as('authenticated',1,fn);
await check('closed program records no clicks',()=>anon(async()=>assert.equal(await click('a'.repeat(32),id(1000)),false)));
await db.exec("update "+schema+".control set enrollment_open=true,attribution_open=true,terms_version='v2',terms_en='Fixture terms EN',terms_es='Fixture terms ES'");
await as('authenticated',5,()=>apply('Partner A','@a','test@example.test'));
await as('authenticated',6,()=>apply('Partner B','@b','other@example.test'));
await admin(()=>rpc('partners_review_v2',"'"+partner+"','approved'"));
await admin(()=>rpc('partners_review_v2',"'"+partner2+"','approved'"));
const a=(await balance(5)).link_slug;
await check('valid approved partner link click logged with random ID and dedup',()=>anon(async()=>{assert.equal(await click(a,id(1000)),true);assert.equal(await click(a,id(1000)),true);assert.equal(await click(a,id(1001),'PLAY_STORE'),true);assert.equal(await click('a'.repeat(17),id(1002)),false);assert.equal(await click(a,id(1002),'wrong'),false)}));
const d=n=>as('authenticated',n,()=>rpc('partners_dashboard_v4'));
await check('owner gets only own aggregate counts, not buyer identifiers or raw clicks',async()=>{assert.deepEqual((await d(5)).store_clicks,{apple_store_clicks:1,google_store_clicks:1,window_days:90});assert.deepEqual((await d(6)).store_clicks,{apple_store_clicks:0,google_store_clicks:0,window_days:90});await as('authenticated',6,async()=>await assert.rejects(q('select * from '+schema+'.link_clicks')));await anon(async()=>await assert.rejects(rpc('partners_dashboard_v4')))});
await check('admin report includes aggregate clicks, no false revenue or account attribution',()=>admin(async()=>{const report=await rpc('partners_admin_v4');assert.equal(report.applications.find(a=>a.partner_id===partner).store_clicks.apple_store_clicks,1);assert.equal(report.pilot_attributions,0);assert.equal(report.payout_history.length,0)}));
await db.exec("update "+schema+".control set attribution_open=false");
await check('closing attribution also closes new click recording',()=>anon(async()=>assert.equal(await click(a,id(9999)),false)));
console.log(passed+' click tracking fixture tests passed');
}finally{await db.close()}
