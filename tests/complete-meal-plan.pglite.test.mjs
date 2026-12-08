import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

const {PGlite}=await import(process.env.PGLITE_MODULE
  ? pathToFileURL(process.env.PGLITE_MODULE).href : import.meta.resolve('@electric-sql/pglite'));
const db = new PGlite();
const uuid = n => '10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [owner, other, goalId, foodId] = [1,2,3,4].map(uuid);
await db.exec(`
create role anon; create role authenticated;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
grant usage on schema auth to authenticated,anon;
create table public.goals(id uuid primary key,user_id uuid not null,updated_at timestamptz,
  is_active bool,daily_calories integer not null,protein_g integer not null,carbs_g integer not null,
  fats_g integer not null,fiber_g integer not null);
create table public.meal_plans(id uuid primary key default gen_random_uuid(),user_id uuid not null,name text not null,
 description text,start_date date not null,end_date date not null);
create table public.food_items(id uuid primary key);
create table public.meal_plan_items(id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.meal_plans(id) on delete cascade,date date not null,
  meal_type text not null,food_name text not null,brand text,quantity numeric not null,grams numeric,
  serving_description text,serving_unit text,calories numeric not null,protein numeric not null,
  carbs numeric not null,fats numeric not null,fiber numeric default 0,
  food_item_id uuid references public.food_items(id),dish_description text,recipe_url text,nutrition_snapshot jsonb);
alter table public.meal_plans enable row level security;
alter table public.meal_plan_items enable row level security;
alter table public.goals enable row level security;
create policy plan_owner on public.meal_plans for all using(auth.uid()=user_id) with check(auth.uid()=user_id);
create policy plan_item_owner on public.meal_plan_items for all
  using(exists(select 1 from public.meal_plans p where p.id=plan_id and p.user_id=auth.uid()))
  with check(exists(select 1 from public.meal_plans p where p.id=plan_id and p.user_id=auth.uid()));
create policy goal_owner on public.goals for all using(auth.uid()=user_id) with check(auth.uid()=user_id);
grant select,insert,update,delete on public.meal_plans,public.meal_plan_items,public.goals to authenticated;
insert into public.goals values ('${goalId}','${owner}','2026-12-08T12:00:00Z',true,1800,130,160,60,25);
insert into public.food_items values ('${foodId}');
`);
await db.exec(readFileSync(new URL('../supabase/migrations/20261208173000_save_complete_meal_plan.sql',import.meta.url),'utf8'));
const actor=async (id,role='authenticated') => {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);
  await db.exec('set role '+role);
};
const row={date:'2026-12-08',meal_type:'lunch',food_name:'Rice',quantity:1,grams:100,calories:130,protein:2.5,
  carbs:28,fats:.25,fiber:null,nutrition_snapshot:{_source:'supabase',nutriments:{sodium_100g:0}},food_item_id:foodId};
const snapshot={version:'accepted-goal-v1',id:goalId,updated_at:'2026-12-08T12:00:00Z',daily_calories:1800,protein_g:130,
  carbs_g:160,fats_g:60,fiber_g:25};
const save=async (id,rows=[row],goal=null,user=owner,name='Example')=>(await db.query(
 'select public.save_complete_meal_plan_v1($1,$2,$3,$4,$5,$6,$7,$8) as id',
 [user,id,name,null,row.date,'2026-12-14',JSON.stringify(rows),goal===null?null:JSON.stringify(goal)]
)).rows[0].id;
const count=(table,id,key='id')=>db.query('select count(*)::int as n from '+table+' where '+key+'=$1',[id]).then(x=>x.rows[0].n);

test('authenticated owner saves both rows with exact nutrition; identical replay returns same receipt',async()=>{
  await actor(owner);
  const id=uuid(5);
  const rows=[row,{...row,food_name:'Oil',grams:7,calories:60,fiber:0}];
  assert.equal(await save(id,rows,snapshot),id);
  assert.equal(await save(id,rows,snapshot),id);
  assert.deepEqual((await db.query('select food_name,fiber,nutrition_snapshot from meal_plan_items where plan_id=$1 order by food_name',[id])).rows,
    [{food_name:'Oil',fiber:'0',nutrition_snapshot:row.nutrition_snapshot},{food_name:'Rice',fiber:null,nutrition_snapshot:row.nutrition_snapshot}]);
  assert.equal(await count('meal_plans',id),1);
  assert.equal(await count('meal_plan_items',id,'plan_id'),2);
  await assert.rejects(save(id,[row],snapshot),/plan_request_mismatch/);
  assert.equal(await count('meal_plan_items',id,'plan_id'),2);
});

test('actual child FK failure rolls back parent and permits safe retry with the same attempt id',async()=>{
  await actor(owner);
  const id=uuid(6);
  await assert.rejects(save(id,[row,{...row,food_item_id:uuid(999)}]),/foreign key/);
  assert.equal(await count('meal_plans',id),0);
  assert.equal(await count('meal_plan_items',id,'plan_id'),0);
  assert.equal(await save(id),id);
  assert.equal(await count('meal_plan_items',id,'plan_id'),1);
});

test('invalid/empty plan, stale goal, and account changes cannot create orphan plans',async()=>{
  await actor(owner);
  const id=uuid(7);
  for (const [rows,expected] of [[[],/invalid_plan_items/],[[{...row,calories:null}],/invalid_plan_item_nutrition/],
    [[{...row,date:'2026-12-17'}],/invalid_plan_item_date/]]) {
    await assert.rejects(save(id,rows),expected);
  }
  await assert.rejects(save(id,[row],{...snapshot,daily_calories:1900}),/goal_changed/);
  assert.equal(await count('meal_plans',id),0);
  await actor(other);
  await assert.rejects(save(id),/account_changed/);
  await assert.rejects(save(uuid(5),[row],null,other),/duplicate key/);
  assert.equal(await count('meal_plans',id),0);
  await actor('', 'anon');
  await assert.rejects(save(id),/permission denied/);
});
test.after(async()=>{await db.close();});
