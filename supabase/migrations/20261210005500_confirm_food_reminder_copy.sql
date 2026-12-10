-- Reuse the nutrient snapshot projection from the ordinary diary copy. Added separately so
-- existing Copy from Previous continues to support arbitrary dates and pending items.
create function public.confirm_food_reminder_copy_v1(p_target_date date, p_items jsonb)
returns integer
language plpgsql
security invoker
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_owner uuid := auth.uid();
  v_n integer := case when jsonb_typeof(p_items)='array' then jsonb_array_length(p_items) end;
  v_zone text;
  v_ratio numeric;
  v_local timestamp;
  v_timestamp timestamptz;
  v_key text;
  v_description text;
  v_done integer := 0;
  v_meal_id uuid;
  r record;
  snap jsonb;
  scan jsonb;
  portion jsonb;
  additional jsonb;
  rows jsonb;
  measure jsonb;
  v_group text;
  keys constant text[] := array['sugars', 'added-sugars', 'sugar-alcohols', 'starch', 'salt', 'sodium', 'saturated-fat', 'trans-fat', 'monounsaturated-fat', 'polyunsaturated-fat', 'cholesterol', 'soluble-fiber', 'insoluble-fiber', 'omega-3-fat', 'omega-6-fat', 'fructose', 'glucose', 'lactose', 'sucrose', 'caffeine', 'water', 'alcohol', 'vitamin-a', 'vitamin-c', 'vitamin-d', 'vitamin-e', 'vitamin-k', 'vitamin-b1', 'vitamin-b2', 'vitamin-pp', 'pantothenic-acid', 'vitamin-b6', 'biotin', 'folate', 'vitamin-b12', 'choline', 'calcium', 'iron', 'potassium', 'magnesium', 'phosphorus', 'zinc', 'copper', 'manganese', 'selenium', 'chromium', 'iodine', 'chloride', 'molybdenum', 'energy-kcal', 'proteins', 'carbohydrates', 'fat', 'fiber', 'vitamin-b3', 'vitamin-b5', 'vitamin-b9', 'added-sugar', 'sugar'];
begin
  if v_owner is null then
    raise exception 'Sign in to register food' using errcode='42501';
  end if;
  if v_n is null or v_n not between 1 and 200 or p_target_date is null or not isfinite(p_target_date)
     or (select count(distinct i.id) from jsonb_to_recordset(p_items) as i(id uuid)) <> v_n then
    raise exception 'Invalid reminder selection' using errcode='22023';
  end if;
  select p.time_zone into v_zone from public.food_reminder_preferences p where p.user_id=v_owner and p.enabled;
  if v_zone is null or p_target_date <> (statement_timestamp() at time zone v_zone)::date then
    raise exception 'This reminder is no longer current' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('food_reminder_copy:'||v_owner::text||':'||p_target_date::text,0));
  if exists (select 1 from public.meals m join public.meal_items i on i.meal_id=m.id
      where m.user_id=v_owner and m.date=p_target_date and not i.is_scheduled) then
    raise exception 'Today already has a diary entry' using errcode='23505';
  end if;

  for r in select i.*, m.meal_type, coalesce(nullif(btrim(i.food_name),''), c.name, f.name) as copy_name,
                 coalesce(nullif(btrim(i.food_brand),''), c.brand, f.brand) as copy_brand,
                 chosen.quantity as new_quantity, chosen.local_minute
      from jsonb_to_recordset(p_items) as chosen(id uuid, original_quantity numeric, source_logged_at timestamptz, quantity numeric, local_minute integer)
      join public.meal_items i on chosen.id=i.id and chosen.original_quantity=i.quantity
        and chosen.source_logged_at is not distinct from i.logged_at
      join public.meals m on m.id=i.meal_id
      left join public.food_items c on c.id=i.food_item_id
      left join public.foods f on f.id=i.food_id
      where m.user_id=v_owner and m.date=p_target_date-1 and not i.is_scheduled
      order by m.meal_type,i.id for update of i
  loop
    if r.meal_type not in ('breakfast','lunch','dinner','snack','snacks') or r.quantity <= 0 or
       least(r.calories,r.protein,r.carbs,r.fats,coalesce(r.fiber,0)) < 0 or
       greatest(r.quantity,r.calories,r.protein,r.carbs,r.fats,coalesce(r.fiber,0)) >= 'Infinity'::numeric then
      raise exception 'Invalid original diary entry' using errcode = '22023';
    end if;
    if r.new_quantity is null or r.local_minute is null or r.local_minute not between 0 and 1439
       or r.new_quantity/r.quantity not between 0.01 and 10 then
      raise exception 'Invalid portion or time' using errcode='22023';
    end if;
    v_ratio:=r.new_quantity/r.quantity;
    v_local:=p_target_date+make_interval(mins=>r.local_minute);
    v_timestamp:=v_local at time zone v_zone;
    if (v_timestamp at time zone v_zone) <> v_local or v_timestamp > statement_timestamp() then
      raise exception 'Choose a time already reached today' using errcode='22023';
    end if;
    snap := null;
    scan := r.off_data->'_macrogoal_scan_volume_v1';
    portion := scan->'portion';
    if jsonb_typeof(portion)='object' then
      measure := portion->'measure';
      -- Only typed nutrient facts and serving values from the existing owner row.
      select jsonb_object_agg(k,jsonb_build_object('amount',v->'amount','unit',v->'unit')) into additional
      from jsonb_each(case when jsonb_typeof(portion->'additionalNutrients')='object'
        then portion->'additionalNutrients' else '{}'::jsonb end) a(k,v)
      where k=any(keys) and jsonb_typeof(v->'amount')='number' and v->>'unit' in ('g','mg','mcg');
      portion := jsonb_strip_nulls(jsonb_build_object(
        'name',case when jsonb_typeof(portion->'name')='string' then left(portion->>'name',160) end,
        'brand',case when jsonb_typeof(portion->'brand')='string' then left(portion->>'brand',100) end,
        'label',case when jsonb_typeof(portion->'label')='string' then left(portion->>'label',160) end,
        'ml',case when jsonb_typeof(portion->'ml')='number' then portion->'ml' end,
        'measure',case when jsonb_typeof(measure->'amount')='number' and jsonb_typeof(measure->'unit')='string'
          then jsonb_build_object('amount',measure->'amount','unit',left(measure->>'unit',40)) end,
        'calories',case when jsonb_typeof(portion->'calories')='number' then portion->'calories' end,
        'protein',case when jsonb_typeof(portion->'protein')='number' then portion->'protein' end,
        'carbs',case when jsonb_typeof(portion->'carbs')='number' then portion->'carbs' end,
        'fat',case when jsonb_typeof(portion->'fat')='number' then portion->'fat' end,
        'fiber',case when jsonb_typeof(portion->'fiber')='number' then portion->'fiber' end,
        'additionalNutrients',additional));
      -- Keep unknown fiber distinct from a printed zero, despite the legacy scalar default.
      if not (portion ? 'fiber') then portion := portion || '{"fiber":null}'::jsonb; end if;
      snap := jsonb_build_object('_macrogoal_scan_volume_v1',jsonb_strip_nulls(jsonb_build_object(
        'portion',portion,'consumedMl',case when jsonb_typeof(scan->'consumedMl')='number' then scan->'consumedMl' end,
        'consumedAmount',case when jsonb_typeof(scan->'consumedAmount')='number' then scan->'consumedAmount' end,
        'selectedAmount',case when jsonb_typeof(scan->'selectedAmount')='number' then scan->'selectedAmount' end,
        'selectedUnit',case when jsonb_typeof(scan->'selectedUnit')='string' then left(scan->>'selectedUnit',40) end)));
      if portion->'fiber' = 'null'::jsonb then snap:=jsonb_set(snap,'{_macrogoal_scan_volume_v1,portion,fiber}','null'::jsonb,true); end if;
    elsif r.off_data->>'_source'='supabase' or
          (r.off_data->>'_source'='usda' and r.off_data->>'_usda_mass_basis_v1'='100g') then
      select jsonb_object_agg(k,v) into rows
      from jsonb_each(case when jsonb_typeof(r.off_data->'nutriments')='object'
        then r.off_data->'nutriments' else '{}'::jsonb end) a(k,v)
      where right(k,5)='_100g' and left(k,-5)=any(keys) and jsonb_typeof(v)='number';
      if rows is not null then
        snap:=jsonb_strip_nulls(jsonb_build_object('_source',r.off_data->>'_source',
          '_usda_mass_basis_v1',case when r.off_data->>'_source'='usda' then '100g' end,
          'nutriments',rows));
      end if;
    end if;

    if snap->'_macrogoal_scan_volume_v1' is null and r.grams>0 then
      portion:=r.off_data->'_macrogoal_selected_portion_v1';
      if portion->'version'='1'::jsonb and jsonb_typeof(portion->'description')='string' and
         char_length(btrim(portion->>'description')) between 1 and 160 and
         portion->'quantity'=to_jsonb(r.quantity) and portion->'grams'=to_jsonb(r.grams) then
        snap:=coalesce(snap,'{}'::jsonb)||jsonb_build_object('_macrogoal_selected_portion_v1',
          jsonb_build_object('version',1,'description',portion->>'description','quantity',r.quantity,'grams',r.grams));
      end if;
    end if;

    -- Base label and per-100g / per-portion nutrition stay fixed. Only the selected
    -- amount and consumed amounts are scaled alongside the scalar nutrition totals.
    if v_ratio<>1 and snap?'_macrogoal_scan_volume_v1' then
      foreach v_key in array array['consumedMl','consumedAmount','selectedAmount'] loop
        if jsonb_typeof(snap->'_macrogoal_scan_volume_v1'->v_key)='number' then
          snap:=jsonb_set(snap,array['_macrogoal_scan_volume_v1',v_key],
            to_jsonb((snap->'_macrogoal_scan_volume_v1'->>v_key)::numeric*v_ratio),false);
        end if;
      end loop;
    end if;
    if v_ratio<>1 and snap?'_macrogoal_selected_portion_v1' then
      snap:=jsonb_set(snap,'{_macrogoal_selected_portion_v1,quantity}',to_jsonb(r.new_quantity),false);
      snap:=jsonb_set(snap,'{_macrogoal_selected_portion_v1,grams}',to_jsonb(r.grams*v_ratio),false);
    end if;

    v_description:=r.serving_description;
    if v_ratio<>1 and snap?'_macrogoal_scan_volume_v1' and r.serving_unit is not null then
      scan:=snap->'_macrogoal_scan_volume_v1';
      if scan->>'selectedUnit'=r.serving_unit and jsonb_typeof(scan->'selectedAmount')='number' then
        v_description:=trim_scale(round((scan->>'selectedAmount')::numeric,8))::text||' '||r.serving_unit;
      elsif jsonb_typeof(scan->'consumedAmount')='number' then
        v_description:=trim_scale(round((scan->>'consumedAmount')::numeric,8))::text||' '||r.serving_unit;
      end if;
    end if;

    -- Serialize destinations in a stable order; keep a snack group compatible with the old UI.
    if v_group is distinct from r.meal_type then
      insert into public.meals(user_id,date,meal_type,updated_at)
      values (v_owner,p_target_date,case when r.meal_type='snacks' then 'snack' else r.meal_type end,now())
      on conflict (user_id,date,meal_type) do update set updated_at=excluded.updated_at
      returning id into v_meal_id;
      v_group := r.meal_type;
    end if;
    insert into public.meal_items(meal_id, food_id, food_item_id, food_name, food_brand,
      quantity, calories, protein, carbs, fats, fiber, grams, serving_description, serving_unit, is_scheduled, off_data, logged_at)
    values (v_meal_id,r.food_id,r.food_item_id,r.copy_name,r.copy_brand,r.new_quantity,r.calories*v_ratio,
      r.protein*v_ratio,r.carbs*v_ratio,r.fats*v_ratio,r.fiber*v_ratio,r.grams*v_ratio,v_description,r.serving_unit,false,snap,v_timestamp);
    v_done := v_done+1;
  end loop;
  if v_done <> v_n then
    raise exception 'Selected diary entries are unavailable' using errcode = '42501';
  end if;
  return v_done;
end
$$;
revoke all on function public.confirm_food_reminder_copy_v1(date,jsonb) from public, anon;
grant execute on function public.confirm_food_reminder_copy_v1(date,jsonb) to authenticated;
