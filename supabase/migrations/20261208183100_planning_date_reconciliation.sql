-- Date-bound Planning reconciliation. Only authenticated owners can change their own plans/diary.
alter table public.day_plan_assignments add column if not exists last_scheduled_at timestamptz;
comment on column public.day_plan_assignments.last_scheduled_at is
  'Set only by explicit scheduling; later replacement also updates proven pending food.';

create or replace function public.planning_copy_snapshot_v1(raw jsonb, qty numeric, grams numeric)
returns jsonb
language plpgsql immutable security invoker set search_path = ''
as $$
declare
  keys constant text[] := array[
    'energy-kcal','proteins','carbohydrates','fat','fiber','sugars','sugar','added-sugars','added-sugar',
    'sugar-alcohols','starch','salt','sodium','saturated-fat','trans-fat','monounsaturated-fat','polyunsaturated-fat',
    'cholesterol','soluble-fiber','insoluble-fiber','omega-3-fat','omega-6-fat','fructose','glucose','lactose',
    'sucrose','caffeine','water','alcohol','vitamin-a','vitamin-c','vitamin-d','vitamin-e','vitamin-k','vitamin-b1',
    'vitamin-b2','vitamin-pp','vitamin-b3','pantothenic-acid','vitamin-b5','vitamin-b6','biotin','folate',
    'vitamin-b9','vitamin-b12','choline','calcium','iron','potassium','magnesium','phosphorus','zinc',
    'copper','manganese','selenium','chromium','iodine','chloride','molybdenum'];
  snap jsonb := '{}'::jsonb;
  scan jsonb := raw->'_macrogoal_scan_volume_v1';
  portion jsonb := scan->'portion';
  measure jsonb := portion->'measure';
  additional jsonb;
  picked jsonb;
  facts jsonb;
begin
  if raw is null or jsonb_typeof(raw) <> 'object' then return snap; end if;
  if raw ? '_macrogoal_scan_volume_v1' then
    if jsonb_typeof(portion) is distinct from 'object'
        or coalesce(jsonb_typeof(scan->'consumedAmount'),jsonb_typeof(scan->'consumedMl')) is distinct from 'number'
        or jsonb_typeof(portion->'calories') is distinct from 'number'
        or jsonb_typeof(portion->'protein') is distinct from 'number'
        or jsonb_typeof(portion->'carbs') is distinct from 'number'
        or jsonb_typeof(portion->'fat') is distinct from 'number'
        or nullif(btrim(portion->>'name'),'') is null
        or nullif(btrim(portion->>'label'),'') is null
        or (jsonb_typeof(portion->'ml') is distinct from 'number'
          and (jsonb_typeof(measure->'amount') is distinct from 'number'
            or jsonb_typeof(measure->'unit') is distinct from 'string')) then
      raise exception 'planning_invalid_snapshot' using errcode='22023';
    end if;
    select jsonb_object_agg(k,jsonb_build_object('amount',v->'amount','unit',v->'unit')) into additional
    from jsonb_each(case when jsonb_typeof(portion->'additionalNutrients')='object'
      then portion->'additionalNutrients' else '{}'::jsonb end) a(k,v)
    where k=any(keys) and jsonb_typeof(v->'amount')='number' and v->>'unit' in ('g','mg','mcg');
    portion:=jsonb_strip_nulls(jsonb_build_object(
      'name',left(portion->>'name',160),'brand',left(portion->>'brand',100),'label',left(portion->>'label',160),
      'ml',case when jsonb_typeof(portion->'ml')='number' then portion->'ml' end,
      'measure',case when jsonb_typeof(measure->'amount')='number' and jsonb_typeof(measure->'unit')='string'
        then jsonb_build_object('amount',measure->'amount','unit',left(measure->>'unit',40)) end,
      'calories',portion->'calories','protein',portion->'protein','carbs',portion->'carbs','fat',portion->'fat',
      'additionalNutrients',additional
    )) || jsonb_build_object('fiber',case when jsonb_typeof(portion->'fiber')='number' then portion->'fiber' end);
    return jsonb_build_object('_macrogoal_scan_volume_v1',jsonb_strip_nulls(jsonb_build_object(
      'consumedMl',case when jsonb_typeof(scan->'consumedMl')='number' then scan->'consumedMl' end,
      'consumedAmount',case when jsonb_typeof(scan->'consumedAmount')='number' then scan->'consumedAmount' end,
      'selectedAmount',case when jsonb_typeof(scan->'selectedAmount')='number' then scan->'selectedAmount' end,
      'selectedUnit',case when jsonb_typeof(scan->'selectedUnit')='string' then left(scan->>'selectedUnit',40) end
    )) || jsonb_build_object('portion',portion));
  end if;
  if raw->>'_source'='supabase' or raw->>'_macrogoal_catalog_mass_v1'='100g'
      or (raw->>'_source'='usda' and raw->>'_usda_mass_basis_v1'='100g') then
    select jsonb_object_agg(k,v) into facts
    from jsonb_each(case when jsonb_typeof(raw->'nutriments')='object'
      then raw->'nutriments' else '{}'::jsonb end) a(k,v)
    where right(k,5)='_100g' and left(k,-5)=any(keys) and
      case when jsonb_typeof(v)='number' then (v #>> '{}')::numeric>=0 else false end;
    if facts is not null then
      snap := jsonb_build_object('_source','supabase','nutriments',facts);
      if raw->>'_source'='usda' and raw->>'_usda_mass_basis_v1'='100g' then
        snap := snap || '{"_source":"usda","_usda_mass_basis_v1":"100g"}'::jsonb;
      end if;
    end if;
  end if;
  picked:=raw->'_macrogoal_selected_portion_v1';
  if picked->'version'='1'::jsonb and picked->'quantity'=to_jsonb(qty) and picked->'grams'=to_jsonb(grams)
    and qty>0 and grams>0 and nullif(btrim(picked->>'description'),'') is not null then
    snap:=snap || jsonb_build_object('_macrogoal_selected_portion_v1',
      jsonb_build_object('version',1,'description',left(picked->>'description',160),'quantity',qty,'grams',grams));
  end if;
  return snap;
end;
$$;

create or replace function public.planning_apply_day_v1(
  p_owner uuid,p_date date,p_plan_id uuid,p_expected_plan_id uuid,p_action text
)
returns jsonb
language plpgsql security invoker set search_path=''
as $$
declare
  current_plan uuid;
  applied_at timestamptz;
  apply_food boolean := false;
  source_days integer;
  source_date date;
  used_ids uuid[] := '{}'::uuid[];
  desired_ids uuid[] := '{}'::uuid[];
  pending_ids uuid[] := '{}'::uuid[];
  found_item uuid;
  meal_target uuid;
  added integer := 0;
  updated integer := 0;
  removed integer := 0;
  affected integer;
  result_status text;
  snap jsonb;
  r record;
begin
  if p_owner is null or auth.uid() is distinct from p_owner then
    raise exception 'planning_owner_changed' using errcode='42501';
  end if;
  if p_date is null or p_date not between '1900-01-01'::date and '2200-01-01'::date
      or p_action is null or p_action not in ('assign','remove','schedule')
      or (p_action='remove' and p_plan_id is not null)
      or (p_action<>'remove' and p_plan_id is null) then
    raise exception 'planning_bad_request' using errcode='22023';
  end if;
  -- Serialize day changes and whole-menu deletion for this owner, including no-row days.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('macrogoal-planning:'||p_owner::text,0));
  select a.meal_plan_id,a.last_scheduled_at into current_plan,applied_at
  from public.day_plan_assignments a where a.user_id=p_owner and a.date=p_date for update;
  if current_plan is distinct from p_expected_plan_id
      or (p_action='schedule' and p_plan_id is distinct from current_plan) then
    raise exception 'planning_assignment_changed' using errcode='40001';
  end if;
  if p_action='remove' and current_plan is null then
    return jsonb_build_object('status','removed','inserted',0,'updated',0,'removed',0);
  end if;
  if p_plan_id is not null then
    perform 1 from public.meal_plans p where p.user_id=p_owner and p.id=p_plan_id for share;
    if not found then raise exception 'planning_plan_missing' using errcode='22023'; end if;
    select count(distinct i.date),min(i.date) into source_days,source_date
    from public.meal_plan_items i where i.plan_id=p_plan_id;
    if source_days>1 then
      source_date:=p_date;
      if not exists(select 1 from public.meal_plan_items i where i.plan_id=p_plan_id and i.date=source_date) then
        raise exception 'planning_no_source_day' using errcode='22023';
      end if;
    end if;
  end if;

  -- Reconcile automatically only if this date was already applied or owned legacy
  -- provenance is present; assigning otherwise remains a draft calendar operation.
  apply_food := p_action in ('schedule','remove') or applied_at is not null or exists(
    select 1 from public.meal_items d join public.meals m on m.id=d.meal_id
    join public.meal_plan_items pi on pi.id::text=d.off_data->>'_macrogoal_plan_item_v1'
    join public.meal_plans p on p.id=pi.plan_id and p.user_id=p_owner
    where m.user_id=p_owner and m.date=p_date and d.is_scheduled and p.id in (current_plan,p_plan_id)
  );
  if apply_food and p_action<>'remove' and coalesce(source_days,0)=0 then
    raise exception 'planning_empty_plan' using errcode='22023';
  end if;

  if apply_food then
    select coalesce(array_agg(i.id order by i.id),'{}'::uuid[]) into desired_ids
    from public.meal_plan_items i where i.plan_id=p_plan_id and i.date=source_date;

    -- Lock diary rows before computing existing provenance. Never match untagged rows
    -- by name, partial macros or a coerced fiber value. An unsafe retry fails this day.
    for r in
      select d.*, m.meal_type as diary_meal,
        case
          when d.off_data->'_macrogoal_planning_v2'->>'date'=p_date::text
            and d.off_data->'_macrogoal_planning_v2'->>'owner'=p_owner::text
            and d.off_data->'_macrogoal_planning_v2'->>'source_id'=d.off_data->>'_macrogoal_plan_item_v1'
            and (d.off_data->'_macrogoal_planning_v2'->>'plan_id') ~ '^[0-9a-f-]{36}$'
            then d.off_data->'_macrogoal_planning_v2'->>'plan_id'
          else (select pi.plan_id::text from public.meal_plan_items pi
            join public.meal_plans p on p.id=pi.plan_id and p.user_id=p_owner
            where pi.id::text=d.off_data->>'_macrogoal_plan_item_v1')
        end as tagged_plan
      from public.meal_items d join public.meals m on m.id=d.meal_id
      where m.user_id=p_owner and m.date=p_date order by d.id for update of d
    loop
      if r.tagged_plan is not null
         and (r.off_data->>'_macrogoal_plan_item_v1') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        -- Never clean an independently tagged plan on the same date.
        if r.tagged_plan in (current_plan::text,p_plan_id::text) then
          if r.is_scheduled then pending_ids:=array_append(pending_ids,r.id);
          else used_ids:=array_append(used_ids,(r.off_data->>'_macrogoal_plan_item_v1')::uuid);
          end if;
        end if;
      elsif r.is_scheduled then
        raise exception 'planning_legacy_pending' using errcode='22023';
      elsif p_action<>'remove' and exists(
        select 1 from public.meal_plan_items q where q.id=any(desired_ids)
          and (case when q.meal_type='snacks' then 'snack' else q.meal_type end)
             = (case when r.diary_meal='snacks' then 'snack' else r.diary_meal end)
          and lower(btrim(q.food_name))=lower(btrim(r.food_name))
          and q.quantity=r.quantity and q.grams is not distinct from r.grams
          and q.calories=r.calories and q.protein=r.protein and q.carbs=r.carbs and q.fats=r.fats
          and (q.fiber is not distinct from r.fiber or (q.fiber is null and r.fiber=0) or (q.fiber=0 and r.fiber is null))
      ) then
        raise exception 'planning_legacy_match' using errcode='22023';
      end if;
    end loop;

    for r in
      select i.*,case when i.meal_type='snacks' then 'snack' else i.meal_type end as target_slot
      from public.meal_plan_items i where i.id=any(desired_ids)
      order by i.id for share
    loop
      if r.id=any(used_ids) then continue; end if;
      if r.target_slot not in ('breakfast','lunch','dinner','snack') or r.target_slot is null
        or nullif(btrim(r.food_name),'') is null or r.quantity<=0
        or least(r.calories,r.protein,r.carbs,r.fats,coalesce(r.fiber,0),coalesce(r.grams,0))<0
        or greatest(r.quantity,r.calories,r.protein,r.carbs,r.fats,coalesce(r.fiber,0),coalesce(r.grams,0))>='Infinity'::numeric then
        raise exception 'planning_bad_source_row' using errcode='22023';
      end if;
      snap:=public.planning_copy_snapshot_v1(r.nutrition_snapshot,r.quantity,r.grams);
      snap:=snap || jsonb_build_object('_macrogoal_plan_item_v1',r.id,'_macrogoal_planning_v2',
        jsonb_build_object('owner',p_owner,'date',p_date,'plan_id',p_plan_id,'source_id',r.id,
          'revision',encode(sha256(convert_to(jsonb_build_array(r.id,p_date,r.target_slot,r.food_id,
            r.food_item_id,r.food_name,r.brand,r.quantity,r.grams,r.serving_unit,r.serving_description,
            r.calories,r.protein,r.carbs,r.fats,r.fiber,snap)::text,'UTF8')),'hex')));
      insert into public.meals(user_id,date,meal_type) values(p_owner,p_date,r.target_slot)
      on conflict (user_id,date,meal_type) do nothing;
      select m.id into strict meal_target from public.meals m
      where m.user_id=p_owner and m.date=p_date and m.meal_type=r.target_slot;

      select d.id into found_item from public.meal_items d
      where d.id=any(pending_ids) and d.is_scheduled
        and d.off_data->>'_macrogoal_plan_item_v1'=r.id::text order by d.id limit 1;
      if found_item is null then
        insert into public.meal_items(
          meal_id,food_id,food_item_id,food_name,food_brand,quantity,grams,serving_unit,serving_description,
          calories,protein,carbs,fats,fiber,is_scheduled,off_data)
        values(meal_target,r.food_id,r.food_item_id,r.food_name,r.brand,r.quantity,r.grams,r.serving_unit,r.serving_description,
          r.calories,r.protein,r.carbs,r.fats,r.fiber,true,snap);
        added:=added+1;
      else
        update public.meal_items d set meal_id=meal_target,food_id=r.food_id,food_item_id=r.food_item_id,
          food_name=r.food_name,food_brand=r.brand,quantity=r.quantity,grams=r.grams,
          serving_unit=r.serving_unit,serving_description=r.serving_description,
          calories=r.calories,protein=r.protein,carbs=r.carbs,fats=r.fats,fiber=r.fiber,off_data=snap
        where d.id=found_item and d.is_scheduled and
          row(d.meal_id,d.food_id,d.food_item_id,d.food_name,d.food_brand,d.quantity,d.grams,d.serving_unit,d.serving_description,
            d.calories,d.protein,d.carbs,d.fats,d.fiber,d.off_data)
          is distinct from row(meal_target,r.food_id,r.food_item_id,r.food_name,r.brand,r.quantity,r.grams,r.serving_unit,r.serving_description,
            r.calories,r.protein,r.carbs,r.fats,r.fiber,snap);
        get diagnostics affected=row_count;
        updated:=updated+affected;
        pending_ids:=array_remove(pending_ids,found_item);
      end if;
    end loop;

    delete from public.meal_items d using public.meals m where d.meal_id=m.id
      and m.user_id=p_owner and m.date=p_date and d.id=any(pending_ids) and d.is_scheduled;
    get diagnostics removed=row_count;
  end if;

  if p_action='remove' then
    delete from public.day_plan_assignments a where a.user_id=p_owner and a.date=p_date;
    result_status:='removed';
  elsif p_action='assign' then
    insert into public.day_plan_assignments(user_id,date,meal_plan_id,last_scheduled_at)
      values(p_owner,p_date,p_plan_id,case when apply_food then coalesce(applied_at,now()) end)
      on conflict(user_id,date) do update set meal_plan_id=excluded.meal_plan_id,
        last_scheduled_at=excluded.last_scheduled_at;
    result_status:='assigned';
  else
    update public.day_plan_assignments a set last_scheduled_at=coalesce(a.last_scheduled_at,now())
      where a.user_id=p_owner and a.date=p_date and a.meal_plan_id=p_plan_id;
    if not found then raise exception 'planning_assignment_changed' using errcode='40001'; end if;
    result_status:=case when added+updated+removed=0 then 'unchanged' else 'scheduled' end;
  end if;
  return jsonb_build_object('status',result_status,'inserted',added,'updated',updated,'removed',removed);
end;
$$;

create or replace function public.planning_delete_plan_v1(p_owner uuid,p_plan_id uuid)
returns void language plpgsql security invoker set search_path=''
as $$
declare d record;
begin
  if p_owner is null or auth.uid() is distinct from p_owner then
    raise exception 'planning_owner_changed' using errcode='42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('macrogoal-planning:'||p_owner::text,0));
  perform 1 from public.meal_plans p where p.user_id=p_owner and p.id=p_plan_id for update;
  if not found then raise exception 'planning_plan_missing' using errcode='22023'; end if;
  for d in
    select a.date from public.day_plan_assignments a where a.user_id=p_owner and a.meal_plan_id=p_plan_id order by a.date
  loop
    perform public.planning_apply_day_v1(p_owner,d.date,null,p_plan_id,'remove');
  end loop;
  -- A legacy copied row can outlive the assignment. Delete only recognized pending
  -- rows owned by this user and this exact source plan; never touch eaten rows.
  delete from public.meal_items i using public.meals m
    where i.meal_id=m.id and m.user_id=p_owner and i.is_scheduled and (
      (i.off_data->'_macrogoal_planning_v2'->>'owner'=p_owner::text
        and i.off_data->'_macrogoal_planning_v2'->>'date'=m.date::text
        and i.off_data->'_macrogoal_planning_v2'->>'plan_id'=p_plan_id::text
        and i.off_data->'_macrogoal_planning_v2'->>'source_id'=i.off_data->>'_macrogoal_plan_item_v1')
      or exists(select 1 from public.meal_plan_items p where p.plan_id=p_plan_id
        and p.id::text=i.off_data->>'_macrogoal_plan_item_v1')
    );
  delete from public.meal_plans p where p.user_id=p_owner and p.id=p_plan_id;
end;
$$;

revoke all on function public.planning_copy_snapshot_v1(jsonb,numeric,numeric) from public,anon;
revoke all on function public.planning_apply_day_v1(uuid,date,uuid,uuid,text) from public,anon;
revoke all on function public.planning_delete_plan_v1(uuid,uuid) from public,anon;
grant execute on function public.planning_copy_snapshot_v1(jsonb,numeric,numeric) to authenticated;
grant execute on function public.planning_apply_day_v1(uuid,date,uuid,uuid,text) to authenticated;
grant execute on function public.planning_delete_plan_v1(uuid,uuid) to authenticated;
