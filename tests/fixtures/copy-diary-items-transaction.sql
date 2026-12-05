begin;
create temp table meals(id uuid primary key default gen_random_uuid(),user_id uuid not null,date date not null,meal_type text not null,updated_at timestamptz,unique(user_id,date,meal_type));
create temp table food_items(id uuid primary key,name text,brand text);
create temp table foods(id uuid primary key,name text,brand text);
create temp table meal_items(id uuid primary key default gen_random_uuid(),meal_id uuid not null,food_id uuid,food_item_id uuid,food_name text,food_brand text,
 quantity numeric not null,calories numeric not null,protein numeric not null,carbs numeric not null,fats numeric not null,fiber numeric,grams numeric,
 serving_description text,serving_unit text,is_scheduled boolean not null default false,off_data jsonb);
-- The source and the destination are owned by the current session.
-- No existing RPC or table contents are altered by this migration.
-- INSERT_SQL_FIXTURE_FUNCTION --
do $fixtures$
declare owner1 constant uuid:='30000000-0000-4000-8000-000000000001';
 owner2 constant uuid:='30000000-0000-4000-8000-000000000002';
 measured constant uuid:='30000000-0000-4000-8000-000000000011';
 usda constant uuid:='30000000-0000-4000-8000-000000000012';
 outsider constant uuid:='30000000-0000-4000-8000-000000000013';
 planned constant uuid:='30000000-0000-4000-8000-000000000014';
 source1 uuid; source2 uuid; dest uuid; c integer; j jsonb;
begin
 perform set_config('macrogoal.fixture_owner',owner1::text,true);
 insert into pg_temp.meals(user_id,date,meal_type) values(owner1,'2026-12-01','breakfast') returning id into source1;
 insert into pg_temp.meals(user_id,date,meal_type) values(owner2,'2026-12-01','breakfast') returning id into source2;
 insert into pg_temp.meal_items(id,meal_id,food_name,quantity,calories,protein,carbs,fats,fiber,grams,serving_description,serving_unit,is_scheduled,off_data) values
 (measured,source1,'Fixture almond milk',.25,25,1,2,3,null,null,'60 mL','mL',false,'{"private":"never copied","_macrogoal_scan_volume_v1":{"portion":{"name":"Fixture almond milk","label":"1 cup (240 mL)","measure":{"amount":240,"unit":"mL","private":true},"calories":100,"protein":4,"carbs":8,"fat":12,"fiber":null,"additionalNutrients":{"sodium":{"amount":180,"unit":"mg","private":true},"sugars":{"amount":0,"unit":"g"},"private":{"amount":1,"unit":"mg"}}},"consumedMl":60}}'),
 (usda,source1,'Fixture apple',1,50,1,2,3,0,100,'100 g','g',false,'{"_source":"usda","_usda_mass_basis_v1":"100g","nutriments":{"vitamin-c_100g":0.01,"energy-kcal_100g":50,"private_100g":4},"_macrogoal_selected_portion_v1":{"version":1,"description":"piece","quantity":1,"grams":100,"private":"drop"},"coach_private_details":"never copied"}'),
 (planned,source1,'Fixture planned',1,50,1,2,3,0,100,'100 g','g',true,'{"_source":"usda","_usda_mass_basis_v1":"100g","nutriments":{"vitamin-c_100g":0.01}}'),
 (outsider,source2,'Fixture another owner',1,50,1,2,3,0,100,'100 g','g',false,null);
 begin
   perform pg_temp.copy_diary_items_v1(owner1,'2026-12-01','2026-12-02',array[measured,outsider]);
   raise exception 'foreign id was accepted';
 exception when insufficient_privilege then null;
 end;
 if exists(select from pg_temp.meals where date='2026-12-02') then raise exception 'atomic rollback failed';end if;
 begin
   perform pg_temp.copy_diary_items_v1(owner2,'2026-12-01','2026-12-02',array[outsider]);
   raise exception 'foreign owner was accepted';
 exception when insufficient_privilege then null;
 end;
 c:=pg_temp.copy_diary_items_v1(owner1,'2026-12-01','2026-12-02',array[measured,usda,planned]);
 if c<>3 then raise exception 'wrong copy count'; end if;
 select id into dest from pg_temp.meals where user_id=owner1 and date='2026-12-02';
 select off_data into j from pg_temp.meal_items where meal_id=dest and food_name='Fixture almond milk' and grams is null and serving_unit='mL';
 if j is null or (j#>>'{_macrogoal_scan_volume_v1,consumedMl}')::numeric is distinct from 60 or
   (j#>>'{_macrogoal_scan_volume_v1,portion,additionalNutrients,sodium,amount}')::numeric is distinct from 180 or
   (j#>>'{_macrogoal_scan_volume_v1,portion,additionalNutrients,sugars,amount}')::numeric is distinct from 0 or
   j#>'{_macrogoal_scan_volume_v1,portion,fiber}' is distinct from 'null'::jsonb or
   j::text like '%private%' then raise exception 'measured snapshot mismatch';end if;
 select off_data into j from pg_temp.meal_items where meal_id=dest and food_name='Fixture apple' and fiber=0;
 if j is null or j->>'_usda_mass_basis_v1' is distinct from '100g' or (j#>>'{nutriments,vitamin-c_100g}')::numeric is distinct from .01 or
   j#>>'{_macrogoal_selected_portion_v1,description}' is distinct from 'piece' or
   j::text like '%private%' then raise exception 'USDA snapshot mismatch';end if;
 if not exists(select from pg_temp.meal_items where meal_id=dest and food_name='Fixture planned' and is_scheduled) then raise exception 'planned semantics changed';end if;
end $fixtures$;
rollback;
select 'owner, atomicity, measured unknown fiber, printed zero, USDA, scheduling and privacy tests passed; transaction rolled back' as result;