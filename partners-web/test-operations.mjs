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
await check('closed and no payout - no public mutations',async()=>{await as('authenticated',5,async()=>{await assert.rejects(apply('Partner A','@a','test@example.test'));await assert.rejects(rpc('partners_apply_v1',"'@a','v1'"))});await as('authenticated',1,async()=>await assert.rejects(payout(5,2500,'test@example.test','REFERENCE1')))});
await check('anon blocked and verified identity required',async()=>{await as('anon',null,async()=>{await assert.rejects(rpc('partners_dashboard_v2'));await assert.rejects(rpc('partners_admin_v2'));await assert.rejects(q('select * from '+schema+'.manual_payouts'))});await as('authenticated',4,async()=>await assert.rejects(rpc('partners_dashboard_v2')))});
await db.exec("update "+schema+".control set enrollment_open=true,attribution_open=true,terms_version='v2',terms_en='Fixture terms EN',terms_es='Fixture terms ES'");
await check('PayPal mandatory, server validation and terms version',()=>as('authenticated',5,async()=>{for(const e of ['', 'not-email','x@','x@abc','x space@example.test'])await assert.rejects(apply('Partner A','@a',e));await assert.rejects(apply('Partner A','@a','test@example.test','wrong'));assert.equal((await apply('Partner A','@a','test@example.test')).state,'pending');assert.equal((await apply('Partner A','@other','changed@example.test')).state,'pending')}));
await check('legacy active contracts cannot enroll anew',()=>as('authenticated',2,async()=>await assert.rejects(apply('Existing','@a','old@example.test'))));
await check('pending applicant has private own payment address, no link',async()=>{const a=await balance(5);assert.equal(a.paypal_email,'test@example.test');assert.equal(a.link_slug,null);assert.equal(a.is_admin,false);const b=await balance(6);assert.equal(b.paypal_email,null);assert.ok(!JSON.stringify(b).includes('test@example.test'));assert.equal(b.available_cents,null)});
await check('other users cannot read admin report or issue link',()=>as('authenticated',6,async()=>{await assert.rejects(rpc('partners_admin_v2'));await assert.rejects(rpc('partners_review_v2',"'"+partner+"','approved'"));await assert.rejects(q('select * from '+schema+'.applications'))}));
await check('admin sees application, approves and issues one opaque link',()=>as('authenticated',1,async()=>{const a=await rpc('partners_admin_v2');assert.equal(a.applications[0].paypal_email,'test@example.test');assert.equal((await rpc('partners_review_v2',"'"+partner+"','approved'")).state,'approved');await assert.rejects(rpc('partners_review_v2',"'"+partner+"','approved'"))}));
const link=(await balance(5)).link_slug;
await check('approved link is resolvable and claim is idempotent, no buyer ID is disclosed',async()=>{assert.match(link,/^[a-f0-9]{32}$/);await as('anon',null,async()=>assert.equal(await rpc('partners_resolve_v1',"'"+link+"'"),true));await as('authenticated',7,async()=>{assert.equal((await rpc('partners_claim_v1',"'"+link+"'")).attributed,true);assert.equal((await rpc('partners_claim_v1',"'"+link+"'")).attributed,true)});const a=await balance(5);assert.equal(a.verified_referred_accounts,1);assert.ok(!JSON.stringify(a).includes(id(7)))});
await check('original and alias old paid identities denied',async()=>{await db.exec("insert into public.revenuecat_events(app_user_id,environment,event_type,amount_usd,raw_event) values ('old-id','PRODUCTION','INITIAL_PURCHASE',9.99,'"+JSON.stringify({event:{original_app_user_id:id(6),aliases:[id(3)]}})+"')");for(const n of [6,3])await as('authenticated',n,async()=>await assert.rejects(rpc('partners_claim_v1',"'"+link+"'")));await as('authenticated',1,async()=>await assert.rejects(rpc('partners_claim_v1',"'"+link+"-invalid'")))});
await check('declined request has no link',async()=>{await as('authenticated',6,()=>apply('Partner B','@b','other@example.test'));await as('authenticated',1,()=>rpc('partners_review_v2',"'"+partner2+"','declined'"));assert.equal((await balance(6)).link_slug,null)});
await check('browser and admin cannot fabricate commission rows',async()=>{for(const n of [1,5])await as('authenticated',n,async()=>{await assert.rejects(q('select * from '+schema+'.commission_entries'));await assert.rejects(q("insert into "+schema+".commission_entries default values"));await assert.rejects(q('update '+schema+'.control set payouts_open=true'))})});
await db.exec("update "+schema+".control set reconciliation_live=true,payouts_open=true");
const entry=(idSuffix,days,cents,settled,kind='initial',reversed=false)=>db.exec("insert into "+schema+".commission_entries(partner_user_id,attribution_customer_id,platform,transaction_id,original_transaction_id,kind,earned_at,amount_cents,settlement_reference,cash_received_at,reversed_at) values ('"+partner+"','"+id(7)+"','APP_STORE','"+idSuffix+"','original-xyz','"+kind+"',now()-interval '"+days+" days',"+cents+","+(settled?"'settlement-test',now()-interval '1 day'":"null,null")+","+(reversed?'now()':'null')+")");
await entry('old-cleared',40,2700,true);await entry('recent',12,500,true,'renewal');await entry('uncleared',80,600,false,'renewal');await entry('refund',50,800,true,'renewal',true);
await check('hold >=35 days AND cleared settlement; refund excluded',async()=>{const a=await balance(5);assert.equal(a.available_cents,2700);assert.equal(a.pending_cents,1100);assert.equal(a.paid_cents,0);assert.equal(a.paid_sales,1);assert.equal(a.renewals,2);assert.equal(a.payout_ready,true)});
await check('only admin can record exact payable amount and PayPal confirmation',async()=>{await as('authenticated',5,async()=>await assert.rejects(payout(5,2700,'test@example.test','PAYPAL1234')));await as('authenticated',1,async()=>{await assert.rejects(payout(5,3800,'test@example.test','PAYPAL1234'));await assert.rejects(payout(5,2700,'wrong@example.test','PAYPAL1234'));await assert.rejects(payout(5,2700,'test@example.test',''));const r=await payout(5,2700,'test@example.test','PAYPAL1234');assert.equal(r.recorded,true);assert.equal(r.amount_cents,2700);await assert.rejects(payout(5,2700,'test@example.test','PAYPAL1234'))})});
await check('payout history reconciles, affiliate sees only own payment',async()=>{const a=await balance(5);assert.equal(a.paid_cents,2700);assert.equal(a.available_cents,0);assert.equal(a.pending_cents,1100);assert.equal(a.payout_history[0].confirmation,'PAYPAL1234');const b=await balance(6);assert.equal(b.payout_history.length,0);assert.equal(b.paid_cents,0);const adm=await as('authenticated',1,()=>rpc('partners_admin_v2'));assert.equal(adm.payout_history.length,1)});
await entry('another-due',39,3000,true,'renewal');
await check('confirmation cannot be reused on a different payout',()=>as('authenticated',1,async()=>{await assert.rejects(payout(5,3000,'test@example.test','paypal1234'));assert.equal((await rpc('partners_admin_v2')).payout_history.length,1)}));
await db.exec("update "+schema+".commission_entries set reversed_at=now() where transaction_id='old-cleared'");
await check('refund after payout freezes additional manual recording for review',async()=>{const a=await balance(5);assert.equal(a.review_required,true);assert.equal(a.payout_ready,false);await as('authenticated',1,async()=>await assert.rejects(payout(5,3000,'test@example.test','PAYPAL3456')))});
await check('deleting account does not block auth; financial receipt retains minimal record',async()=>{await db.exec("delete from auth.users where id='"+partner+"'");const p=await q('select partner_user_id,amount_cents from '+schema+'.manual_payouts');assert.equal(p[0].partner_user_id,null);assert.equal(p[0].amount_cents,2700)});
console.log(passed+' operations tests passed');
}finally{await db.close()}
