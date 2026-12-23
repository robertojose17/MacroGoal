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
create table public.revenuecat_events(app_user_id text,environment text,event_type text,amount_usd numeric,revenue_usd numeric);
insert into auth.users(id,email_confirmed_at) values('${id(1)}',now()),('${id(2)}',now()),('${id(3)}',now()),('${id(4)}',null),('${id(5)}',now()),('${id(6)}',now()),('${id(7)}',now());
insert into public.users values('${id(1)}',true),('${id(2)}',false),('${id(3)}',false);
insert into public.affiliate_profiles values('${id(100)}','${id(2)}','active'),('${id(200)}','${id(3)}','approved');
insert into public.affiliate_commissions values('${id(100)}'),('${id(200)}'),('${id(200)}');
insert into public.affiliate_payouts values('${id(100)}','paid',12),('${id(200)}','paid',98),('${id(100)}','pending',20);`);
await db.exec(readFileSync(new URL('./partners-foundation.sql',import.meta.url),'utf8'));
await check('closed program publicly readable',()=>as('anon',null,async()=>{assert.equal((await rpc('partners_program_v1')).enrollment_open,false);assert.equal(await rpc('partners_resolve_v1',"'random-slug'"),false)}));
await check('anon cannot read dashboard or private data',()=>as('anon',null,async()=>{await assert.rejects(rpc('partners_dashboard_v1'));await assert.rejects(q('select * from macrogoal_partners_private.links'))}));
await check('own data only and no payable fabrication',()=>as('authenticated',2,async()=>{const a=await rpc('partners_dashboard_v1');assert.equal(a.legacy_commission_records,1);assert.equal(a.legacy_recorded_paid,12);assert.equal(a.available_commission,null);assert.equal(a.paid_sales,null);assert.equal(a.link_slug,null)}));
await check('second partner isolated',()=>as('authenticated',3,async()=>{const a=await rpc('partners_dashboard_v1');assert.equal(a.legacy_commission_records,2);assert.equal(a.legacy_recorded_paid,98)}));
await check('admin existing counts only',()=>as('authenticated',1,async()=>{const a=await rpc('partners_admin_v1');assert.equal(a.legacy_profiles,2);assert.equal(a.pilot_attributions,0)}));
await check('nonadmin denied and direct private table writes denied',()=>as('authenticated',2,async()=>{await assert.rejects(rpc('partners_admin_v1'));await assert.rejects(q('update macrogoal_partners_private.control set enrollment_open=true'));await assert.rejects(q('select * from macrogoal_partners_private.admins'))}));
await check('unverified email denied',()=>as('authenticated',4,async()=>{await assert.rejects(rpc('partners_dashboard_v1'));await assert.rejects(rpc('partners_apply_v1',"'handle','v1'"))}));
await check('closed enrollment and attribution deny writes',()=>as('authenticated',3,async()=>{await assert.rejects(rpc('partners_apply_v1',"'handle','v1'"));await assert.rejects(rpc('partners_claim_v1',"'fake-test-slug-0000000'"))}));
await db.exec(`update macrogoal_partners_private.control set enrollment_open=true,attribution_open=true,terms_version='v1'; insert into macrogoal_partners_private.links(user_id,slug,active) values('${id(2)}','valid-test-slug-0001',true),('${id(3)}','valid-test-slug-0002',true);`);
await check('verified enrolled account idempotent',()=>as('authenticated',5,async()=>{assert.equal((await rpc('partners_apply_v1',"'@example','v1'")).state,'pending');assert.equal((await rpc('partners_apply_v1',"'@other','v1'")).state,'pending');await assert.rejects(rpc('partners_apply_v1',"'@example','invalid'"))}));
await check('active link public resolve, no identity leakage',()=>as('anon',null,async()=>{assert.equal(await rpc('partners_resolve_v1',"'valid-test-slug-0001'"),true)}));
await check('claim once, cannot steal by another link',()=>as('authenticated',5,async()=>{assert.equal((await rpc('partners_claim_v1',"'valid-test-slug-0001'")).attributed,true);assert.equal((await rpc('partners_claim_v1',"'valid-test-slug-0002'")).attributed,false)}));
await check('self-referral denied',()=>as('authenticated',2,async()=>await assert.rejects(rpc('partners_claim_v1',"'valid-test-slug-0001'"))));
await db.exec(`insert into public.referrals values('${id(6)}'); insert into public.revenuecat_events values('${id(7)}','PRODUCTION','INITIAL_PURCHASE',9.99,null);`);
await check('legacy referral and existing paid customer denied',async()=>{for(const n of [6,7])await as('authenticated',n,async()=>await assert.rejects(rpc('partners_claim_v1',"'valid-test-slug-0001'")))});
await check('partner sees aggregate referral count only',()=>as('authenticated',2,async()=>{const d=await rpc('partners_dashboard_v1');assert.equal(d.verified_referred_accounts,1);assert.ok(!JSON.stringify(d).includes(id(5)))}));
await check('account deletion not blocked by pilot link',async()=>{await db.exec(`delete from auth.users where id='${id(2)}'`);assert.equal((await q('select count(*) n from macrogoal_partners_private.attributions'))[0].n,0)});
console.log(`${passed} PostgreSQL fixture tests passed`);
}finally{await db.close()}
