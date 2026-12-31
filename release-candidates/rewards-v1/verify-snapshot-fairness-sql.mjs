import {PGlite} from '@electric-sql/pglite';
import fs from 'node:fs';
import assert from 'node:assert/strict';

// Isolated PostgreSQL-WASM replay only. Substitute the server clock with a
// fixed fixture clock in a disposable copy of the candidate; production code
// never accepts a timestamp or a caller-provided "today".
const db=new PGlite();
const fixtureClock="current_setting('rewards_fixture.now')::timestamptz";
const setClock=async(t)=>db.query("select set_config('rewards_fixture.now',$1,false)",[t]);
const read=async(q,p=[])=> (await db.query(q,p)).rows[0];
const id=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const tick=async(lim=20)=>(await read('select public.rewards_worker_tick_v1($1) v',[lim])).v;
let n=0;
const test=async(name,fn)=>{await fn();n++;console.log('PASS',name)};
try{
 await setClock('2027-01-15T23:55:00Z');
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create schema auth;create function auth.uid() returns uuid language sql stable as $$select null::uuid$$;
 create table public.users(id uuid primary key);
 create table public.goals(user_id uuid not null,daily_calories int,protein_g int,is_active boolean);
 create table public.meals(id uuid primary key default gen_random_uuid(),user_id uuid not null,date date not null);
 create table public.meal_items(id uuid primary key default gen_random_uuid(),meal_id uuid not null references meals(id),quantity numeric not null,calories numeric not null,protein numeric not null,is_scheduled boolean not null);`);
 const foundation=fs.readFileSync(new URL('./FOUNDATION.CANDIDATE.sql',import.meta.url),'utf8');
 await db.exec(foundation.replaceAll('statement_timestamp()', '('+fixtureClock+')'));
 const count=async()=>Number((await read('select count(*) n from rewards_private.days')).n);
 const goals=async(owner,cal=2000,prot=150)=>db.query('insert into public.goals values($1,$2,$3,true)',[owner,cal,prot]);
 // 60 low-ID missing/ambiguous/invalid target rows, 12 partial or permanently
 // excluded rows, and 28 higher-ID eligible rows, exactly the 100-owner cap.
 await db.exec("update rewards_private.program set pilot_cap=100;insert into rewards_private.products values('android','macrogoal_premium:01-monthly',true)");
 for(let i=1;i<=100;i++){
   const owner=id(i);
   await db.query('insert into public.users values($1)',[owner]);
   let start='2027-01-01T00:00:00Z',end='2027-01-31T00:00:00Z';
   if(i>=61&&i<=64)end='2027-01-16T12:00:00Z'; // partial final day
   if(i>=65&&i<=68){start='2027-01-16T12:00:00Z';end='2027-02-15T12:00:00Z';} // partial first day
   if(i>=69&&i<=72){start='2027-01-15T00:00:00Z';end='2027-02-16T00:00:00Z';} // outside last 30 days
   await db.query(`insert into rewards_private.cycles(id,owner,store,product_id,lineage_hash,cycle_start,cycle_end,billing_at,timezone)
    values($1,$1,'android','macrogoal_premium:01-monthly',md5($1::uuid::text)||md5($1::uuid::text),$2,$3,$3,'UTC')`,[owner,start,end]);
   if(i>60)await goals(owner);
   else if(i<=20){/* no active goal */}
   else if(i<=40){await goals(owner);await goals(owner);}
   else if(i<=50)await goals(owner,0,150);
   else await goals(owner,2000,null);
 }
 await test('capture gate closed; RPC restricted to service role',async()=>{
  assert.equal((await tick()).enabled,false);assert.equal(await count(),0);
  assert.deepEqual(await read("select has_function_privilege('anon','public.rewards_worker_tick_v1(integer)','EXECUTE') a,has_function_privilege('authenticated','public.rewards_worker_tick_v1(integer)','EXECUTE') u,has_function_privilege('service_role','public.rewards_worker_tick_v1(integer)','EXECUTE') s"),{a:false,u:false,s:true});
 });
 await db.exec('update rewards_private.program set capture_enabled=true');
 await db.exec('set role service_role');
 await test('before window no opening',async()=>{await setClock('2027-01-15T23:54:59Z');const r=await tick();assert.equal(r.dueDays,0);assert.equal(await count(),0)});
 await test('20 valid snapshots ahead of 60 invalid and 12 partial rows',async()=>{
  await setClock('2027-01-15T23:55:00Z');const r=await tick();
  assert.deepEqual(r,{opened:20,settled:0,dueDays:88,missingTargets:60,readyRemaining:8,enabled:true,busy:false});
  assert.equal(await count(),20);
 });
 await test('next tick clears remaining valid batch, missing is distinct gauge',async()=>{
  await setClock('2027-01-15T23:56:00Z');const r=await tick();
  assert.deepEqual(r,{opened:8,settled:0,dueDays:68,missingTargets:60,readyRemaining:0,enabled:true,busy:false});
  assert.equal(await count(),28);
 });
 await test('duplicate tick cannot create duplicate days or let invalid rows block a later correction',async()=>{
  const r=await tick();assert.equal(r.opened,0);assert.equal(r.missingTargets,60);assert.equal(await count(),28);
 });
 await db.exec('reset role');
 await goals(id(1));
 await db.exec('set role service_role');
 await test('corrected goal retries and opens before midnight',async()=>{
  await setClock('2027-01-15T23:59:00Z');const r=await tick();assert.equal(r.opened,1);assert.equal(r.missingTargets,59);assert.equal(r.readyRemaining,0);
  assert.equal(await count(),29);
 });
 await db.exec('reset role');
 await goals(id(2));
 await db.exec('set role service_role');
 await test('after cutoff no backfill or false day; direct open rejects late',async()=>{
  await setClock('2027-01-16T00:00:01Z');
  assert.equal((await tick()).opened,0);assert.equal(await count(),29);
  assert.equal((await read("select rewards_private.open_day($1,'2027-01-16',2000,150) v",[id(2)])).v,false);
 });
 await db.exec('reset role');
 await test('ordinary meal writes and genuine snapshots unaffected',async()=>{
  const m=(await read("insert into meals(user_id,date) values($1,'2027-01-16') returning id",[id(73)])).id;
  const m2=(await read("insert into meals(user_id,date) values($1,'2027-01-16') returning id",[id(2)])).id;
  await db.query("insert into meal_items(meal_id,quantity,calories,protein,is_scheduled) values($1,1,2000,150,false),($2,1,1900,150,false)",[m,m2]);
  assert.equal(Number((await read('select count(*) n from meal_items')).n),2);
  assert.equal(Number((await read('select count(*) n from rewards_private.entries')).n),1);
 });
 await test('partial and invalid cycles never received a day; only corrected and valid',async()=>{
  const rows=(await db.query('select cycle_id from rewards_private.days order by cycle_id')).rows.map(r=>r.cycle_id);
  assert.deepEqual(rows,[id(1),...Array.from({length:28},(_,i)=>id(i+73))]);
 });
 console.log('SNAPSHOT SQL TOTAL',n);
}finally{await db.close()}
