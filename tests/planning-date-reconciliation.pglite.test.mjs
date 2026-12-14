import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
const {PGlite}=await import(process.env.PGLITE_MODULE?pathToFileURL(process.env.PGLITE_MODULE).href:import.meta.resolve('@electric-sql/pglite'));

const ddl=readFileSync(new URL('../supabase/migrations/20261208183100_planning_date_reconciliation.sql',import.meta.url),'utf8');
const atomicDdl=readFileSync(new URL('../supabase/migrations/20261214005435_planning_assign_and_schedule.sql',import.meta.url),'utf8');
const uid=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
const owner=uid(1),other=uid(2),planA=uid(10),planB=uid(11),full=uid(12),empty=uid(13);
const source1=uid(101),source2=uid(102),source3=uid(103),full1=uid(104),full2=uid(105);
const day='2026-12-14',late='2026-12-21',day2='2026-12-15';
const schema=String.raw`
create role anon; create role authenticated;
create schema auth;
create function auth.uid() returns uuid language sql stable as
  'select nullif(current_setting(''test.owner'',true),'''')::uuid';
create table public.meal_plans(id uuid primary key,user_id uuid not null,unique(id,user_id));
create table public.meal_plan_items(
 id uuid primary key,plan_id uuid references public.meal_plans(id) on delete cascade,date date not null,
 meal_type text not null,food_name text not null,brand text,food_id uuid,food_item_id uuid,quantity numeric not null,
 grams numeric,serving_unit text,serving_description text,calories numeric not null,protein numeric not null,
 carbs numeric not null,fats numeric not null,fiber numeric,nutrition_snapshot jsonb);
create table public.day_plan_assignments(
 id uuid primary key default gen_random_uuid(),user_id uuid not null,date date not null,meal_plan_id uuid not null,
 unique(user_id,date),foreign key (meal_plan_id,user_id) references public.meal_plans(id,user_id) on delete cascade);
create table public.meals(id uuid primary key default gen_random_uuid(),user_id uuid not null,date date not null,
 meal_type text not null,unique(user_id,date,meal_type));
create table public.meal_items(
 id uuid primary key default gen_random_uuid(),meal_id uuid references public.meals(id) on delete cascade,
 food_name text,food_brand text,food_id uuid,food_item_id uuid,quantity numeric not null,grams numeric,
 serving_unit text,serving_description text,calories numeric not null,protein numeric not null,carbs numeric not null,
 fats numeric not null,fiber numeric,is_scheduled boolean not null default false,off_data jsonb);
grant usage on schema auth to authenticated;
grant select,insert,update,delete on all tables in schema public to authenticated;
alter table public.meal_plans enable row level security;
alter table public.meal_plan_items enable row level security;
alter table public.day_plan_assignments enable row level security;
alter table public.meals enable row level security;
alter table public.meal_items enable row level security;
create policy own_plans on public.meal_plans for all to authenticated using (user_id=auth.uid());
create policy own_plan_items on public.meal_plan_items for all to authenticated using (
 exists(select 1 from public.meal_plans p where p.id=plan_id and p.user_id=auth.uid()));
create policy own_assignments on public.day_plan_assignments for all to authenticated using (user_id=auth.uid());
create policy own_meals on public.meals for all to authenticated using (user_id=auth.uid());
create policy own_diary on public.meal_items for all to authenticated using (
 exists(select 1 from public.meals m where m.id=meal_id and m.user_id=auth.uid()));
`;
test('transactional Planning carries exact dates and preserves consumed, manual and unknown legacy rows',async()=>{
  const db=new PGlite();
  try{
    await db.exec(schema);
    await db.exec(ddl);
    await db.exec(atomicDdl);
    for(const p of [planA,planB,full,empty])await db.query('insert into meal_plans values($1,$2)',[p,owner]);
    await db.query('insert into meal_plans values($1,$2)',[uid(31),other]);
    const source=(id,p,date,slot,name,calories,snapshot=null,fiber=null)=>db.query(
      `insert into meal_plan_items(id,plan_id,date,meal_type,food_name,quantity,grams,serving_unit,serving_description,
        calories,protein,carbs,fats,fiber,nutrition_snapshot)
       values($1,$2,$3,$4,$5,1.5,150,'g','150 g',$6,10,25,6,$7,$8)`,[id,p,date,slot,name,calories,fiber,snapshot]);
    await source(source1,planA,'2026-10-29','lunch','Rice',195,
      {_source:'supabase',nutriments:{'sodium_100g':.2,'vitamin-c_100g':0,'unknown_100g':8},private:'drop'});
    await source(source2,planA,'2026-10-29','dinner','Tofu',290);
    await source(source3,planB,'2026-12-01','dinner','Beans',220,null,0);
    await source(full1,full,day,'dinner','Full Monday',195);
    await source(full2,full,day2,'dinner','Full Tuesday',250);
    const switchOwner=async who=>{
      await db.exec('reset role');
      await db.query("select set_config('test.owner',$1,false)",[who]);
      await db.exec('set role authenticated');
    };
    const apply=async (date,p,expected,action,actor=owner)=>(await db.query(
      'select planning_apply_day_v1($1,$2,$3,$4,$5) receipt',[actor,date,p,expected,action])).rows[0].receipt;
    const rows=async date=>(await db.query(`select i.*,m.meal_type from meal_items i join meals m on m.id=i.meal_id
      where m.date=$1 order by i.food_name`,[date])).rows;
    const assignments=async date=>(await db.query('select meal_plan_id,last_scheduled_at from day_plan_assignments where date=$1',[date])).rows;
    const assignAndSchedule=async (date,p,expected,actor=owner)=>(await db.query(
      'select planning_assign_and_schedule_v1($1,$2,$3,$4) receipt',[actor,date,p,expected])).rows[0].receipt;
    await switchOwner(owner);

    assert.equal((await apply(day,planA,null,'assign')).status,'assigned');
    assert.equal((await rows(day)).length,0);
    assert.equal((await assignments(day))[0].last_scheduled_at,null);
    assert.deepEqual(await apply(day,planA,planA,'schedule'),{status:'scheduled',inserted:2,updated:0,removed:0});
    assert.deepEqual(await apply(day,planA,planA,'schedule'),{status:'unchanged',inserted:0,updated:0,removed:0});
    assert.equal((await rows(late)).length,0);
    const [rice,tofu]=await rows(day);
    assert.equal(rice.meal_type,'lunch');
    assert.equal(rice.quantity,'1.5'); // exact numeric from PGlite
    assert.equal(rice.fiber,null);
    assert.equal(rice.is_scheduled,true);
    assert.deepEqual(rice.off_data.nutriments,{'sodium_100g':.2,'vitamin-c_100g':0});
    assert.equal(rice.off_data.private,undefined);
    assert.match(rice.off_data._macrogoal_planning_v2.revision,/^[0-9a-f]{64}$/);
    await db.query("update meal_items set is_scheduled=false where id=$1",[rice.id]);
    await db.query("insert into meal_items(meal_id,food_name,quantity,calories,protein,carbs,fats,is_scheduled) values($1,'Manual',1,5,0,1,0,false)",[rice.meal_id]);
    await db.query("update meal_plan_items set calories=296, fiber=0 where id=$1",[source2]);
    assert.deepEqual(await apply(day,planA,planA,'schedule'),{status:'scheduled',inserted:0,updated:1,removed:0});
    const edited=(await rows(day)).find(row=>row.id===tofu.id);
    assert.equal(edited.calories,'296'); assert.equal(edited.fiber,'0');
    const stale=await db.query("update meal_items set is_scheduled=false where id=$1 and is_scheduled and off_data->'_macrogoal_planning_v2'->>'revision'=$2 returning id",[tofu.id,tofu.off_data._macrogoal_planning_v2.revision]);
    assert.equal(stale.rows.length,0);
    assert.notEqual(edited.off_data._macrogoal_planning_v2.revision,tofu.off_data._macrogoal_planning_v2.revision);
    assert.equal(edited.is_scheduled,true);
    assert.deepEqual(await apply(day,planB,planA,'assign'),{status:'assigned',inserted:1,updated:0,removed:1});
    assert.deepEqual((await rows(day)).map(row=>[row.food_name,row.is_scheduled]),[['Beans',true],['Manual',false],['Rice',false]]);
    await assert.rejects(apply(day,planA,planA,'schedule'),/planning_assignment_changed/);
    assert.equal((await apply(day,null,planB,'remove')).removed,1);
    assert.deepEqual((await rows(day)).map(row=>row.food_name),['Manual','Rice']);
    assert.equal((await assignments(day)).length,0);
    assert.equal((await apply(day,planA,null,'assign')).status,'assigned');
    assert.deepEqual(await apply(day,planA,planA,'schedule'),{status:'scheduled',inserted:1,updated:0,removed:0});
    assert.deepEqual((await rows(day)).map(row=>[row.food_name,row.is_scheduled]),[['Manual',false],['Rice',false],['Tofu',true]]);

    await assert.rejects(apply(late,full,null,'assign'),/planning_no_source_day/);
    assert.equal((await apply(day2,full,null,'assign')).status,'assigned');
    await apply(day2,full,full,'schedule');
    assert.deepEqual((await rows(day2)).map(row=>row.food_name),['Full Tuesday']);

    await apply(late,empty,null,'assign');
    await assert.rejects(apply(late,empty,empty,'schedule'),/planning_empty_plan/);
    await apply(late,planA,empty,'assign');
    const mealId=(await db.query("insert into meals(user_id,date,meal_type) values($1,$2,'lunch') returning id",[owner,late])).rows[0].id;
    const old=(await db.query(`insert into meal_items(meal_id,food_name,quantity,grams,calories,protein,carbs,fats,fiber,is_scheduled)
       values($1,'Rice',1.5,150,195,10,25,6,0,true) returning id`,[mealId])).rows[0].id;
    await assert.rejects(apply(late,planA,planA,'schedule'),/planning_legacy_pending/);
    assert.equal((await rows(late)).length,1);
    assert.equal((await rows(late))[0].fiber,'0');
    await db.query("update meal_items set off_data=jsonb_build_object('_macrogoal_plan_item_v1',$1::uuid) where id=$2",[source1,old]);
    assert.deepEqual(await apply(late,planA,planA,'schedule'),{status:'scheduled',inserted:1,updated:1,removed:0});
    assert.equal((await rows(late)).find(row=>row.id===old).fiber,null);

    const atomic='2026-12-16', unavailable='2026-12-17';
    assert.deepEqual(await assignAndSchedule(atomic,planA,null),{status:'scheduled',inserted:2,updated:0,removed:0});
    assert.equal((await assignments(atomic))[0].meal_plan_id,planA);
    assert.ok((await assignments(atomic))[0].last_scheduled_at);
    const initial=await rows(atomic);
    assert.equal(initial.length,2);
    assert.ok(initial.every(row=>row.is_scheduled));
    const eaten=initial.find(row=>row.food_name==='Rice');
    await db.query("update meal_items set is_scheduled=false where id=$1",[eaten.id]);
    assert.deepEqual(await assignAndSchedule(atomic,planA,planA),{status:'unchanged',inserted:0,updated:0,removed:0});
    await assert.rejects(assignAndSchedule(atomic,planB,null),/planning_assignment_changed/);
    assert.deepEqual(await assignAndSchedule(atomic,planB,planA),{status:'scheduled',inserted:1,updated:0,removed:1});
    assert.deepEqual((await rows(atomic)).map(row=>[row.food_name,row.is_scheduled]),[['Beans',true],['Rice',false]]);
    assert.equal((await rows(atomic)).find(row=>!row.is_scheduled).id,eaten.id);
    await assert.rejects(assignAndSchedule(unavailable,empty,null),/planning_empty_plan/);
    assert.equal((await assignments(unavailable)).length,0,'failure after assign rolls back the whole day');
    assert.equal((await rows(unavailable)).length,0);
    await assert.rejects(assignAndSchedule(unavailable,full,null),/planning_no_source_day/);
    assert.equal((await assignments(unavailable)).length,0);
    await assert.rejects(assignAndSchedule(atomic,empty,planB),/planning_empty_plan/);
    assert.equal((await assignments(atomic))[0].meal_plan_id,planB);
    assert.deepEqual((await rows(atomic)).map(row=>row.food_name),['Beans','Rice']);

    await switchOwner(other);
    await assert.rejects(apply(late,planA,planA,'schedule'),/planning_owner_changed/);
    await assert.rejects(assignAndSchedule(atomic,planA,planB),/planning_owner_changed/);
    await assert.rejects(apply(day,planA,null,'assign',other),/planning_plan_missing/);
    assert.equal((await rows(day)).length,0);
    await db.exec('reset role; set role anon');
    await assert.rejects(apply(day,planA,null,'assign'),/permission denied/);
    await assert.rejects(assignAndSchedule(atomic,planA,planB),/permission denied/);
    await switchOwner(owner);

    // Move a saved item to a new meal slot; the same pending ID is moved, not duplicated.
    await db.query("update meal_plan_items set meal_type='breakfast' where id=$1",[source2]);
    await apply(day,planA,planA,'schedule');
    assert.equal((await rows(day)).find(row=>row.food_name==='Tofu').meal_type,'breakfast');
    await db.query("insert into meal_items(meal_id,food_name,quantity,calories,protein,carbs,fats,is_scheduled,off_data) values($1,'Unrelated',1,20,1,3,0,true,jsonb_build_object('_macrogoal_plan_item_v1',$2::uuid))",[rice.meal_id,full1]);
    await apply(day,planA,planA,'schedule');
    assert.equal((await rows(day)).find(row=>row.food_name==='Unrelated').is_scheduled,true);
    await db.query('select planning_delete_plan_v1($1,$2)',[owner,planA]);
    assert.deepEqual((await rows(day)).map(row=>row.food_name),['Manual','Rice','Unrelated']);
    assert.equal((await rows(late)).length,0);
    assert.deepEqual((await rows(day2)).map(row=>row.food_name),['Full Tuesday']);
  } finally {await db.close();}
});
