import {PGlite} from '@electric-sql/pglite';import fs from 'node:fs';import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const ts=require('typescript');
const scoreExports={};new Function('exports',ts.transpileModule(fs.readFileSync(new URL('../../utils/consistencyMath.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(scoreExports);
const db=new PGlite();
await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
create schema auth;create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table public.users(id uuid primary key);
create table public.goals(user_id uuid not null,daily_calories int not null,protein_g int not null,is_active boolean);
create table public.meals(id uuid primary key default gen_random_uuid(),user_id uuid not null,date date not null);
create table public.meal_items(id uuid primary key default gen_random_uuid(),meal_id uuid not null references meals(id),quantity numeric not null,calories numeric not null,protein numeric not null,is_scheduled boolean not null);
grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;`);
await db.exec(fs.readFileSync(new URL('./FOUNDATION.CANDIDATE.sql',import.meta.url),'utf8'));
const ratios=[0,49,50,69,70,84,85,94,95,100,105,106,115,116,130,131,150,151,200];
const vector=(await db.query("select c,p,rewards_private.score(c,100,p,100) score from unnest($1::float8[]) c cross join unnest($1::float8[]) p",[ratios])).rows;
for(const r of vector){const exact=scoreExports.calcDailyScore(true,r.c,100,r.p,100);assert.ok(Math.abs(r.score-exact)<1e-9,JSON.stringify(r));assert.equal(r.score>=85,exact>=85);}
console.log('SQL/TS score threshold parity:',vector.length,'pairs');
const serviceAcl=await db.query("select p.proname,has_function_privilege('anon',p.oid,'EXECUTE') a,has_function_privilege('authenticated',p.oid,'EXECUTE') u,has_function_privilege('service_role',p.oid,'EXECUTE') s from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'rewards_worker_%'");
assert.equal(serviceAcl.rows.length,10);for(const r of serviceAcl.rows){assert.equal(r.a,false);assert.equal(r.u,false);assert.equal(r.s,true);}
const dst=await db.query("select extract(epoch from ('2027-03-15'::date::timestamp at time zone 'America/New_York')-('2027-03-14'::date::timestamp at time zone 'America/New_York'))/3600 spring,extract(epoch from ('2027-11-08'::date::timestamp at time zone 'America/New_York')-('2027-11-07'::date::timestamp at time zone 'America/New_York'))/3600 fall");assert.equal(Number(dst.rows[0].spring),23);assert.equal(Number(dst.rows[0].fall),25);
// Real calendar clock fixtures stay separate from store-native accelerated test receipts.
const calendar=async(a,b,cutoff)=>(await db.query("select count(*) n,count(*) filter(where closes_before_cutoff) immediate,min(day) first,max(day) last from rewards_private.cycle_calendar($1,$2,'America/New_York',$3)",[a,b,cutoff])).rows[0];
const short=await calendar('2027-01-31T20:00Z','2027-02-28T20:00Z','2027-02-27T20:00Z');
assert.equal(Number(short.n),27);assert.equal(Number(short.immediate),26);
const exact=await calendar('2027-02-01T05:00Z','2027-03-01T05:00Z','2027-02-28T05:00Z');
assert.equal(Number(exact.n),28);assert.equal(Number(exact.immediate),26); // equality at cutoff is ineligible
const long=await calendar('2027-01-01T05:00Z','2027-02-01T05:00Z','2027-01-31T05:00Z');
assert.equal(Number(long.n),30);assert.equal(Number(long.immediate),28);
console.log('Calendar edge cases: month-end afternoon, strict cutoff equality, 30-day cap PASS');
const A='00000000-0000-0000-0000-000000000001',B='00000000-0000-0000-0000-000000000002';
const read=async(sql,params=[])=> (await db.query(sql,params)).rows[0];
await db.query('insert into public.users(id) values($1),($2)',[A,B]);
const acl=await read("select has_function_privilege('anon','public.rewards_status_v1(text,text)','execute') anon_read,has_function_privilege('authenticated','public.rewards_status_v1(text,text)','execute') owner_read,has_schema_privilege('authenticated','rewards_private','usage') private_schema,has_function_privilege('authenticated','rewards_private.close_day(uuid,date)','execute') settle");
assert.deepEqual(acl,{anon_read:false,owner_read:true,private_schema:false,settle:false});
await db.query("select set_config('request.jwt.claim.sub',$1,false)",[A]);
let status=(await read("select public.rewards_status_v1('ios','Monthly_MG') value")).value;
assert.equal(status.offerEnabled,false);assert.equal(status.eligible,false);assert.equal(status.claimReady,false);
await db.exec("insert into rewards_private.products values('ios','Monthly_MG',true);update rewards_private.program set capture_enabled=true,enrollment_enabled=true,marketing_enabled=true;");
await db.query('insert into rewards_private.pilot_members(owner,treatment) values($1,true),($2,false)',[A,B]);
status=(await read("select public.rewards_status_v1('ios','Monthly_MG') value")).value;assert.equal(status.offerEnabled,true);assert.equal(status.offerProductId,'Monthly_MG');assert.equal(status.eligible,false);
const id=(await read("insert into rewards_private.cycles(owner,store,product_id,lineage_hash,cycle_start,cycle_end,billing_at,timezone) values($1,'ios','Monthly_MG',repeat('a',64),date_trunc('day',now())-interval '27 days',date_trunc('day',now())+interval '3 days',date_trunc('day',now())+interval '3 days','UTC') returning id",[A])).id;
const date=(await read("select current_date today")).today;
await db.query("insert into rewards_private.days(cycle_id,day,starts_at,ends_at,target_calories,target_protein) select $1,current_date,date_trunc('day',now()),date_trunc('day',now())+interval '1 day',2000,150",[id]);
const meal=(await read("insert into meals(user_id,date) values($1,current_date) returning id",[A])).id;
const oldMeal=(await read("insert into meals(user_id,date) values($1,current_date-1) returning id",[A])).id;
const otherMeal=(await read("insert into meals(user_id,date) values($1,current_date) returning id",[B])).id;
await db.query("insert into meal_items(meal_id,quantity,calories,protein,is_scheduled) values($1,1,2000,150,false),($2,1,2000,150,false)",[oldMeal,otherMeal]);
assert.equal(Number((await read("select count(*) n from rewards_private.entries")).n),0);
const scheduled=(await read("insert into meal_items(meal_id,quantity,calories,protein,is_scheduled) values($1,1,1700,105,true) returning id",[meal])).id;
assert.equal(Number((await read("select count(*) n from rewards_private.entries")).n),0);
await db.query("update meal_items set is_scheduled=false where id=$1",[scheduled]);
assert.equal(Number((await read("select count(*) n from rewards_private.entries where active")).n),1);
await db.query("update meal_items set calories=1800 where id=$1",[scheduled]);
assert.equal((await read("select calories from rewards_private.entries")).calories,1800);
await db.query("delete from meal_items where id=$1",[scheduled]);
assert.equal((await read("select active from rewards_private.entries")).active,false);
assert.equal((await read("select rewards_private.close_day($1,current_date) v",[id])).v,false);
assert.equal((await read("select rewards_private.open_day($1,current_date,2000,150) v",[id])).v,false);
// Synthetic closed-day service fixtures: settle 25 distinct rows; do not award at 24.
for(let i=1;i<=25;i++){
 const day=(await read("select current_date-$1::int d",[i])).d;
 await db.query("insert into rewards_private.days(cycle_id,day,starts_at,ends_at,target_calories,target_protein) values($1,$2,$2::date::timestamp at time zone 'UTC',($2::date+1)::timestamp at time zone 'UTC',2000,150)",[id,day]);
 const m=(await read("insert into meals(user_id,date) values($1,$2) returning id",[A,day])).id;
 const item=(await read("insert into meal_items(meal_id,quantity,calories,protein,is_scheduled) values($1,1,1700,105,false) returning id",[m])).id;
 // Insert trusted server-capture fixture with synthetic historical time; trigger never does this.
 await db.query("insert into rewards_private.entries(cycle_id,day,item_id,meal_id,confirmed_at,calories,protein) values($1,$2,$3,$4,$2::date::timestamp at time zone 'UTC'+interval '10 hours',1700,105)",[id,day,item,m]);
 assert.equal((await read("select rewards_private.close_day($1,$2) v",[id,day])).v,true);
 const count=Number((await read("select count(*) n from rewards_private.earned")).n);assert.equal(count,i===25?1:0);
 assert.equal((await read("select rewards_private.close_day($1,$2) v",[id,day])).v,false);
}
status=(await read("select public.rewards_status_v1('ios','Monthly_MG') value")).value;assert.equal(status.qualifyingDays,25);assert.equal(status.days.length,28);assert.equal(status.days.filter(d=>d.state==='unavailable').length,2);assert.equal(status.rewardState,'earned');assert.equal(status.confirmedNextChargeAt,null);assert.equal(status.claimReady,false);
await db.query("select set_config('request.jwt.claim.sub',$1,false)",[B]);
status=(await read("select public.rewards_status_v1('ios','Monthly_MG') value")).value;assert.equal(status.eligible,false);assert.equal(status.offerEnabled,false);assert.equal(status.qualifyingDays,0);assert.equal(status.rewardState,'tracking');
// Exact once-only Google intent reservation; no actual store request.
await db.exec("insert into rewards_private.products values('android','monthly-fixture',true)");
const google=(await read("insert into rewards_private.cycles(owner,store,product_id,lineage_hash,cycle_start,cycle_end,billing_at,timezone) values($1,'android','monthly-fixture',repeat('b',64),now()-interval '26 days',now()+interval '4 days',now()+interval '4 days','UTC') returning id,billing_at",[B]));
await db.query("insert into rewards_private.earned(cycle_id) values($1)",[google.id]);
const old=google.billing_at,next=new Date(Date.parse(old)+30*86400000).toISOString(),tag='a'.repeat(64),proof='b'.repeat(64);
const reserve=async()=> (await read("select rewards_private.reserve_google_deferral($1,$2,$3,$4) value",[google.id,old,next,tag])).value;
assert.equal(await reserve(),'closed');
await db.exec("update rewards_private.program set billing_enabled=true");
assert.equal(await reserve(),'reserved');assert.equal(await reserve(),'already_reserved');
assert.equal((await read("select rewards_private.confirm_google_deferral($1,$2,$3) value",[google.id,old,proof])).value,false);
assert.equal((await read("select rewards_private.confirm_google_deferral($1,$2,$3) value",[google.id,next,proof])).value,true);
assert.equal((await read("select rewards_private.confirm_google_deferral($1,$2,$3) value",[google.id,next,proof])).value,true);
assert.equal(await reserve(),'review');
await db.exec("update rewards_private.program set billing_enabled=false");
await db.query('delete from public.users where id=$1',[B]);
await db.exec("update rewards_private.program set capture_enabled=false,marketing_enabled=false,enrollment_enabled=false");
status=(await read("select public.rewards_status_v1('ios','Monthly_MG') value")).value;assert.equal(status.offerEnabled,false);
await db.query('delete from public.users where id=$1',[A]);
assert.equal(Number((await read('select count(*) n from rewards_private.cycles')).n),0);
assert.equal(Number((await read('select count(*) n from rewards_private.entries')).n),0);
assert.equal(Number((await read('select count(*) n from rewards_private.earned')).n),0);
console.log('SQL candidate closed-default, ACL, scoped marketing, owner isolation, schedule/retroactivity/delete gates, daily settlement and exactly-once reward PASS (25 settlements plus repeat attempts)');
// Enrollment, transfer resistance, late carry-forward and no-overlap rollover.
const C='00000000-0000-0000-0000-000000000003',D='00000000-0000-0000-0000-000000000004',E='00000000-0000-0000-0000-000000000005';
await db.query('insert into public.users(id) values($1),($2),($3)',[C,D,E]);
await db.query("insert into rewards_private.pilot_members(owner,treatment,assigned_at) values($1,true,now()-interval '90 days'),($2,true,now()-interval '90 days'),($3,true,now()-interval '90 days')",[C,D,E]);
await db.exec('update rewards_private.program set enrollment_enabled=true,capture_enabled=true,billing_enabled=true');
const times=await read("select (now()-interval '2 days')::timestamptz as a,(now()+interval '28 days')::timestamptz as b");
const beg=async(owner,proof,store='android',product='monthly-fixture',lineage='c'.repeat(64),a=times.a,b=times.b,kind='paid',reward=null)=>(await read("select rewards_private.begin_cycle($1,$2,$3,$4,$5,$6,$7,'UTC',$8,$9) v",[owner,store,product,lineage,proof,a,b,kind,reward])).v;
assert.equal(await beg(C,'short-clock','android','monthly-fixture','c'.repeat(64),new Date(Date.now()-60000).toISOString(),new Date(Date.now()+240000).toISOString()),null);
const cycle=await beg(C,'proofC');assert.ok(cycle);assert.equal(await beg(C,'proofC'),cycle);
assert.equal(await beg(D,'proofC'),null);assert.equal(await beg(D,'different-proof'),null);
assert.equal(await beg(C,'overlap-proof'),null);assert.equal(await beg(D,'annual-proof','android','annual'),null);
assert.equal(await beg(C,'unearned-free','android','monthly-fixture','c'.repeat(64),times.a,times.b,'free',cycle),null);
const previous=(await read("insert into rewards_private.cycles(owner,store,product_id,lineage_hash,cycle_start,cycle_end,billing_at,timezone,status) values($1,'android','monthly-fixture',repeat('c',64),$2::timestamptz-interval '30 days',$2,$2,'UTC','closed') returning id",[C,times.a])).id;
await db.query("insert into rewards_private.earned(cycle_id) values($1),($2)",[previous,cycle]);
const nextC=new Date(Date.parse(times.b)+30*86400000).toISOString(),etag='d'.repeat(64),receipt='e'.repeat(64);
const reserveC=async(src)=>(await read("select rewards_private.reserve_google_deferral($1,$2,$3,$4,$5) v",[src,times.b,nextC,etag,cycle])).v;
assert.equal(await reserveC(cycle),'review');assert.equal(await reserveC(previous),'reserved');assert.equal(await reserveC(previous),'already_reserved');assert.equal(await reserveC(cycle),'review');
assert.equal((await read("select rewards_private.confirm_google_deferral($1,$2,$3) v",[previous,nextC,receipt])).v,true);
await db.query("select set_config('request.jwt.claim.sub',$1,false)",[C]);
const carry=(await read("select public.rewards_status_v1('android','monthly-fixture') v")).v;assert.equal(Date.parse(carry.priorConfirmedNextChargeAt),Date.parse(nextC));
// Separate synthetic already-completed boundary for free-cycle entry, paired with confirmed award.
const f=await read("select (now()-interval '1 day')::timestamptz a,(now()+interval '29 days')::timestamptz b");
await db.query("insert into rewards_private.lineages(store,lineage_hash,owner,product_id) values('android',repeat('f',64),$1,'monthly-fixture')",[E]);
const prevE=(await read("insert into rewards_private.cycles(owner,store,product_id,lineage_hash,cycle_start,cycle_end,billing_at,timezone,status) values($1,'android','monthly-fixture',repeat('f',64),$2::timestamptz-interval '30 days',$2,$2,'UTC','active') returning id",[E,f.a])).id;
const freeProof='1'.repeat(64);
await db.query("insert into rewards_private.earned(cycle_id,state,reserved_target_cycle_id,expected_old_expiry,expected_new_expiry,confirmed_next_charge_at,confirmation_ref_hash) values($1,'confirmed',$1,$2,$3,$3,$4)",[prevE,f.a,f.b,freeProof]);
const free=await beg(E,freeProof,'android','monthly-fixture','f'.repeat(64),f.a,f.b,'free',prevE);assert.ok(free);
assert.equal(await beg(E,freeProof,'android','monthly-fixture','f'.repeat(64),f.a,f.b,'free',prevE),free);
assert.equal((await read("select status from rewards_private.cycles where id=$1",[prevE])).status,'closed');
assert.equal((await read("select period_kind from rewards_private.cycles where id=$1",[free])).period_kind,'free');
// Native Apple offer gate: claim nonce must be issued once before trusted confirmation.
const appleCycle=await beg(D,'apple-paid-proof','ios','Monthly_MG','2'.repeat(64));assert.ok(appleCycle);
await db.query("insert into rewards_private.earned(cycle_id) values($1)",[appleCycle]);
const appleNew=new Date(Date.parse(times.b)+30*86400000).toISOString();
const reserveApple=async()=> (await read("select rewards_private.reserve_apple_award($1,$1,$2,$3) v",[appleCycle,times.b,appleNew])).v;
assert.equal(await reserveApple(),'reserved');assert.equal(await reserveApple(),'already_reserved');
assert.equal((await read("select rewards_private.confirm_apple_award($1,$2,$3,$4) v",[appleCycle,times.b,appleNew,'3'.repeat(64)])).v,false);
const lease=(await read("select rewards_private.issue_apple_claim($1) v",[appleCycle])).v;assert.ok(lease.nonce);assert.equal((await read("select rewards_private.issue_apple_claim($1) v",[appleCycle])).v,null);
assert.equal((await read("select rewards_private.reconcile_apple_no_purchase($1,true) v",[lease.attemptId])).v,false);
assert.equal((await read("select rewards_private.confirm_apple_award($1,$2,$3,$4) v",[appleCycle,times.b,times.b,'3'.repeat(64)])).v,false);
assert.equal((await read("select rewards_private.confirm_apple_award($1,$2,$3,$4) v",[appleCycle,times.b,appleNew,'3'.repeat(64)])).v,true);
assert.equal((await read("select state from rewards_private.apple_claim_attempts where id=$1",[lease.attemptId])).state,'consumed');
// Rollover after a normal verified paid Apple renewal: never tapped, and canceled
// or expired old signature. Fixtures deliberately skip real Apple calls.
const rollOwners=['00000000-0000-0000-0000-000000000007','00000000-0000-0000-0000-000000000008'];
for(let i=0;i<rollOwners.length;i++){
 const owner=rollOwners[i],lineage=String(7+i).repeat(64),evidence=String(7+i).repeat(64);
 await db.query('insert into public.users(id) values($1)',[owner]);
 await db.query("insert into rewards_private.pilot_members(owner,treatment,assigned_at) values($1,true,now()-interval '90 days')",[owner]);
 await db.query("insert into rewards_private.lineages(store,lineage_hash,owner,product_id) values('ios',$1,$2,'Monthly_MG')",[lineage,owner]);
 const old=await read("insert into rewards_private.cycles(owner,store,product_id,lineage_hash,cycle_start,cycle_end,billing_at,timezone,status) values($1,'ios','Monthly_MG',$2,now()-interval '31 days',now()-interval '1 day',now()-interval '1 day','UTC','active') returning id,cycle_end",[owner,lineage]);
 const paid=await read("select $1::timestamptz a,$1::timestamptz+interval '30 days' b,$1::timestamptz+interval '60 days' c",[old.cycle_end]);
 await db.query("insert into rewards_private.earned(cycle_id,state,reserved_target_cycle_id,expected_old_expiry,expected_new_expiry) values($1,'awaiting_apple',$1,$2,$3)",[old.id,paid.a,paid.b]);
 let oldAttempt=null;
 if(i===1)oldAttempt=(await read("insert into rewards_private.apple_claim_attempts(cycle_id,target_cycle_id,issued_at,expires_at) values($1,$1,now()-interval '3 days',now()-interval '3 days'+interval '10 minutes') returning id",[old.id])).id;
 const proof='paid-rollover-'+i;
 const current=await beg(owner,proof,'ios','Monthly_MG',lineage,paid.a,paid.b);assert.ok(current);
 await db.query("insert into rewards_private.earned(cycle_id) values($1)",[current]);
 const retarget=async(patch={})=>{const v={source:old.id,old:old.id,target:current,proof,observed:new Date().toISOString(),evidence,noScheduled:true,noApplied:true,newExpiry:paid.c,...patch};return(read("select rewards_private.retarget_apple_award($1,$2,$3,$4,$5,$6,$7,$8,$9) v",Object.values(v))).then(r=>r.v)};
 assert.equal((await read("select rewards_private.issue_apple_claim($1) v",[old.id])).v,null);
 assert.equal(await retarget({noScheduled:false}),'review');
 assert.equal(await retarget({noApplied:false}),'review');
 assert.equal(await retarget({proof:'unknown'}),'review');
 assert.equal(await retarget({observed:new Date(Date.now()-600000).toISOString()}),'review');
 assert.equal(await retarget({target:appleCycle}),'review');
 assert.equal((await read("select rewards_private.reserve_apple_award($1,$1,$2,$3) v",[current,paid.b,paid.c])).v,'review');
 // Use database clock to prevent JS milliseconds from briefly leading SQL clock.
 const obs=(await read("select now() v")).v;
 assert.equal(await retarget({observed:obs}),'retargeted');
 assert.equal(await retarget({observed:obs}),'already_retargeted');
 assert.equal(Number((await read("select count(*) n from rewards_private.apple_rollovers where cycle_id=$1",[old.id])).n),1);
 if(oldAttempt)assert.equal((await read("select state from rewards_private.apple_claim_attempts where id=$1",[oldAttempt])).state,'reconciled_no_purchase');
 assert.equal((await read("select rewards_private.confirm_apple_award($1,$2,$3,$4) v",[old.id,paid.a,paid.b,'9'.repeat(64)])).v,false);
 const fresh=(await read("select rewards_private.issue_apple_claim($1) v",[old.id])).v;assert.ok(fresh.nonce);
 assert.equal((await read("select target_cycle_id from rewards_private.apple_claim_attempts where id=$1",[fresh.attemptId])).target_cycle_id,current);
 assert.equal((await read("select rewards_private.issue_apple_claim($1) v",[old.id])).v,null);
 assert.equal((await read("select rewards_private.reserve_apple_award($1,$1,$2,$3) v",[current,paid.b,paid.c])).v,'review');
}
console.log('Apple reserved-unclaimed rollover: no tap and expired lease, fresh negative proof, FIFO, history, replay and cross-owner rejection PASS');
// Bounded tick settles already-due full local days, without creating a cron job.
const due=(await read("select current_date-1 d")).d;
await db.query("insert into rewards_private.days(cycle_id,day,starts_at,ends_at,target_calories,target_protein) values($1,$2,$2::date::timestamp at time zone 'UTC',($2::date+1)::timestamp at time zone 'UTC',2000,150)",[cycle,due]);
const tick=(await read("select rewards_private.tick(1) v")).v;assert.equal(tick.enabled,true);assert.equal(tick.settled,1);
assert.equal((await read("select score from rewards_private.days where cycle_id=$1 and day=$2",[cycle,due])).score,0);
console.log('Apple one-use claim lease/confirmation and bounded settlement tick passed');
const F='00000000-0000-0000-0000-000000000006';
await db.query('insert into public.users(id) values($1)',[F]);
await db.exec("update rewards_private.program set marketing_enabled=true,pilot_cap=50");
const variant=(await read("select rewards_private.assign_pilot_member($1) v",[F])).v;assert.ok(['control','treatment'].includes(variant));assert.equal((await read("select rewards_private.assign_pilot_member($1) v",[F])).v,variant);
await db.exec("update rewards_private.program set capture_enabled=false,marketing_enabled=false,enrollment_enabled=false");
assert.equal((await read("select rewards_private.tick(100) v")).v.enabled,false);
console.log('Trusted enrollment, account transfer protection, late award priority, next FREE cycle and disabled scheduler checks passed');

await db.close();
