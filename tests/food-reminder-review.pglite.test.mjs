import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
const {PGlite}=await import(process.env.PGLITE_MODULE?pathToFileURL(process.env.PGLITE_MODULE).href:import.meta.resolve('@electric-sql/pglite'));
const db=new PGlite();
const owner='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
const bread='00000000-0000-4000-8000-000000000011', pending='00000000-0000-4000-8000-000000000012', another='00000000-0000-4000-8000-000000000013';
const scan='00000000-0000-4000-8000-000000000014';
await db.exec(`
create role anon;
create role authenticated;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
create table public.food_reminder_preferences(user_id uuid primary key, enabled boolean, time_zone text);
create table public.foods(id uuid primary key, name text, brand text);
create table public.food_items(id uuid primary key, name text, brand text);
create table public.meals(id uuid default gen_random_uuid() primary key,user_id uuid,date date,meal_type text,updated_at timestamptz,unique(user_id,date,meal_type));
create table public.meal_items(id uuid default gen_random_uuid() primary key, meal_id uuid references meals,food_id uuid,food_item_id uuid,
 food_name text,food_brand text,quantity numeric,calories numeric,protein numeric,carbs numeric,fats numeric,fiber numeric,grams numeric,
 serving_description text,serving_unit text,is_scheduled boolean not null default false,off_data jsonb,logged_at timestamptz,created_at timestamptz not null default now());
grant usage on schema auth,public to authenticated;
grant select on food_reminder_preferences,food_items,foods to authenticated;
grant select,insert,update on meals,meal_items to authenticated;
alter table food_reminder_preferences enable row level security;
alter table meals enable row level security;
alter table meal_items enable row level security;
create policy own_setting on food_reminder_preferences to authenticated using(auth.uid()=user_id);
create policy own_meals on meals to authenticated using(auth.uid()=user_id) with check(auth.uid()=user_id);
create policy own_items on meal_items to authenticated using(exists(select 1 from meals m where m.id=meal_id and m.user_id=auth.uid()))
  with check(exists(select 1 from meals m where m.id=meal_id and m.user_id=auth.uid()));
insert into food_reminder_preferences values ('${owner}',true,'America/New_York'), ('${other}',true,'America/New_York');
with m as (insert into meals(user_id,date,meal_type) values ('${owner}',(now() at time zone 'America/New_York')::date-1,'breakfast') returning id)
insert into meal_items(id,meal_id,food_name,quantity,calories,protein,carbs,fats,fiber,grams,serving_description,is_scheduled,off_data,logged_at)
select '${bread}'::uuid,id,'Bread',2,150,7,30,1,3,50,'1 slice (25g)',false,
 '{"_source":"usda","_usda_mass_basis_v1":"100g","nutriments":{"sodium_100g":250},"_macrogoal_selected_portion_v1":{"version":1,"description":"1 slice (25g)","quantity":2,"grams":50}}'::jsonb,
 '2026-08-04T13:00:00Z'::timestamptz from m
union all select '${pending}'::uuid,id,'Planned',1,10,1,1,1,1,10,'1 piece',true,null,null from m
union all select '${scan}'::uuid,id,'Milk',1,100,7,10,1,null,null,'1 cup',false,
 '{"_macrogoal_scan_volume_v1":{"portion":{"name":"Milk","label":"cup","ml":240,"fiber":null,"additionalNutrients":{"calcium":{"amount":100,"unit":"mg"}}},"consumedMl":240,"consumedAmount":1,"selectedAmount":1,"selectedUnit":"cup"}}'::jsonb,
 '2026-08-04T13:15:00Z'::timestamptz from m;
update meal_items set serving_unit='cup' where id='${scan}';
with m as (insert into meals(user_id,date,meal_type) values ('${other}',(now() at time zone 'America/New_York')::date-1,'breakfast') returning id)
insert into meal_items(id,meal_id,food_name,quantity,calories,protein,carbs,fats,fiber,grams,serving_description)
select '${another}'::uuid,id,'Other account entry',1,10,1,1,1,1,10,'1 piece' from m;
`);
await db.exec(fs.readFileSync(new URL('../supabase/migrations/20261210005500_confirm_food_reminder_copy.sql',import.meta.url),'utf8'));
const d=(await db.query("select (now() at time zone 'America/New_York')::date::text as date")).rows[0].date;
const setActor=()=>db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${owner}',false);`);
const row=(id,quantity=1,original_quantity=1,source_logged_at=null,local_minute=0)=>({id,quantity,original_quantity,source_logged_at,local_minute});
const breadRow=row(bread,1,2,'2026-08-04T13:00:00Z');
const scanRow=row(scan,0.5,1,'2026-08-04T13:15:00Z');
const copy=(items,date=d)=>db.query('select public.confirm_food_reminder_copy_v1($1,$2) copied',[date,JSON.stringify(items)]);
const copiedRows=async ()=>(await db.query(`select i.*, (i.logged_at at time zone 'America/New_York')::time::text as clock
 from meal_items i join meals m on i.meal_id=m.id where m.user_id=$1 and m.date=$2 order by food_name`,[owner,d])).rows;
test('actual reminder SQL enforces current owner, today and selected confirmed rows atomically',async()=>{
 await setActor();
 await assert.rejects(copy([breadRow,row(pending)]),/Selected diary entries are unavailable/);
 await assert.rejects(copy([breadRow,row(another)]),/Selected diary entries are unavailable/);
 await assert.rejects(copy([{...breadRow,source_logged_at:null}]),/Selected diary entries are unavailable/);
 await assert.rejects(copy([breadRow], '2026-01-01'),/no longer current/);
 assert.equal((await copiedRows()).length,0);
 assert.equal((await copy([breadRow,scanRow])).rows[0].copied,2);
 const [b,m]=await copiedRows();
 assert.equal(Number(b.calories),75);assert.equal(Number(b.fiber),1.5);assert.equal(Number(b.grams),25);
 assert.equal(b.off_data.nutriments.sodium_100g,250);
 assert.equal(b.off_data._macrogoal_selected_portion_v1.quantity,1);
 assert.equal(String(b.clock),'00:00:00');
 assert.equal(b.is_scheduled,false);
 assert.equal(Number(m.calories),50);assert.equal(m.fiber,null);
 assert.equal(m.off_data._macrogoal_scan_volume_v1.consumedMl,120);
 assert.equal(m.serving_description,'0.5 cup');
 assert.equal(m.off_data._macrogoal_scan_volume_v1.portion.additionalNutrients.calcium.amount,100);
 await assert.rejects(copy([breadRow]),/already has a diary entry/);
 assert.equal((await copiedRows()).length,2);
});
