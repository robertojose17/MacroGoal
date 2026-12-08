-- Save one complete reviewed plan (parent + foods) or none. Keep current owner RLS.
begin;

alter table public.meal_plans
  add column if not exists creation_request_hash bytea;

create or replace function public.save_complete_meal_plan_v1(
  p_owner uuid,
  p_request_id uuid,
  p_name text,
  p_description text,
  p_start_date date,
  p_end_date date,
  p_items jsonb,
  p_goal jsonb default null
) returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  request_hash bytea;
  existing_hash bytea;
  goal_row public.goals%rowtype;
  item jsonb;
  item_date date;
  number_key text;
begin
  if p_owner is null or p_owner is distinct from auth.uid() then
    raise exception 'account_changed' using errcode = '42501';
  end if;
  if p_request_id is null or nullif(btrim(p_name), '') is null or char_length(p_name) > 200
     or char_length(coalesce(p_description,'')) > 20000
     or p_start_date is null or p_end_date is null or not isfinite(p_start_date) or not isfinite(p_end_date)
     or p_end_date < p_start_date or jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'invalid_plan' using errcode='22023';
  end if;
  if jsonb_array_length(p_items) not between 1 and 500 or octet_length(p_items::text) > 1048576 then
    raise exception 'invalid_plan_items' using errcode='22023';
  end if;

  request_hash := sha256(convert_to(jsonb_build_array(btrim(p_name),p_description,p_start_date,p_end_date,p_items,p_goal)::text,'UTF8'));
  perform pg_advisory_xact_lock(hashtextextended('meal_plan_create:' || p_request_id::text, 0));
  select m.creation_request_hash into existing_hash
    from public.meal_plans m where m.id=p_request_id and m.user_id=p_owner;
  if found then
    if existing_hash is distinct from request_hash then
      raise exception 'plan_request_mismatch' using errcode = '22023';
    end if;
    -- Return the original receipt; never rewrite an already created/edited plan.
    return p_request_id;
  end if;

  if p_goal is not null then
    if jsonb_typeof(p_goal) is distinct from 'object'
       or (p_goal->>'version') is distinct from 'accepted-goal-v1'
       or not (p_goal ? 'updated_at') then
      raise exception 'goal_changed' using errcode='40001';
    end if;
    select g.* into goal_row from public.goals g
      where g.id=(p_goal->>'id')::uuid and g.user_id=p_owner and g.is_active is true for share;
    if not found or goal_row.updated_at is distinct from (p_goal->>'updated_at')::timestamptz
       or goal_row.daily_calories is distinct from (p_goal->>'daily_calories')::numeric
       or goal_row.protein_g is distinct from (p_goal->>'protein_g')::numeric
       or goal_row.carbs_g is distinct from (p_goal->>'carbs_g')::numeric
       or goal_row.fats_g is distinct from (p_goal->>'fats_g')::numeric
       or goal_row.fiber_g is distinct from (p_goal->>'fiber_g')::numeric then
      raise exception 'goal_changed' using errcode='40001';
    end if;
  end if;

  for item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(item) is distinct from 'object'
       or jsonb_typeof(item->'food_name') is distinct from 'string'
       or nullif(btrim(item->>'food_name'),'') is null or char_length(item->>'food_name') > 300
       or coalesce(item->>'meal_type','') not in ('breakfast','lunch','dinner','snack')
       or coalesce(item->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
       or coalesce(jsonb_typeof(item->'nutrition_snapshot'),'null') not in ('null','object') then
      raise exception 'invalid_plan_item' using errcode='22023';
    end if;
    item_date := (item->>'date')::date;
    if item_date < p_start_date or item_date > p_end_date then
      raise exception 'invalid_plan_item_date' using errcode='22023';
    end if;
    foreach number_key in array array['quantity','calories','protein','carbs','fats'] loop
      if jsonb_typeof(item->number_key) is distinct from 'number'
         or (item->>number_key)::numeric not between 0 and 1000000 then
        raise exception 'invalid_plan_item_nutrition' using errcode='22023';
      end if;
    end loop;
    if (item->>'quantity')::numeric <= 0 then
      raise exception 'invalid_plan_item_portion' using errcode='22023';
    end if;
    foreach number_key in array array['fiber','grams'] loop
      if item->>number_key is not null and (jsonb_typeof(item->number_key) <> 'number'
           or (item->>number_key)::numeric not between 0 and 1000000) then
        raise exception 'invalid_plan_item_nutrition' using errcode='22023';
      end if;
    end loop;
  end loop;

  insert into public.meal_plans(id,user_id,name,description,start_date,end_date,creation_request_hash)
    values(p_request_id,p_owner,btrim(p_name),p_description,p_start_date,p_end_date,request_hash);
  insert into public.meal_plan_items(plan_id,date,meal_type,food_name,brand,quantity,grams,serving_description,
    serving_unit,calories,protein,carbs,fats,fiber,food_item_id,dish_description,recipe_url,nutrition_snapshot)
  select p_request_id,x.date,x.meal_type,btrim(x.food_name),x.brand,x.quantity,x.grams,x.serving_description,
    x.serving_unit,x.calories,x.protein,x.carbs,x.fats,x.fiber,x.food_item_id,x.dish_description,x.recipe_url,x.nutrition_snapshot
  from jsonb_to_recordset(p_items) as x(date date,meal_type text,food_name text,brand text,quantity numeric,grams numeric,
    serving_description text,serving_unit text,calories numeric,protein numeric,carbs numeric,fats numeric,fiber numeric,
    food_item_id uuid,dish_description text,recipe_url text,nutrition_snapshot jsonb);
  return p_request_id;
end;
$$;

revoke all on function public.save_complete_meal_plan_v1(uuid,uuid,text,text,date,date,jsonb,jsonb) from public, anon;
grant execute on function public.save_complete_meal_plan_v1(uuid,uuid,text,text,date,date,jsonb,jsonb) to authenticated;
commit;
