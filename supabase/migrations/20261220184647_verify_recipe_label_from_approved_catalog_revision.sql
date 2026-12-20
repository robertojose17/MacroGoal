CREATE OR REPLACE FUNCTION public.guard_recipe_verified_nutrition_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare n integer; complete integer; kcal numeric; p numeric; c numeric; f numeric; b numeric;
  mixed_source_review boolean:=false; approved_ingredients jsonb; approved_panels jsonb;
  slot integer; item jsonb; evidence jsonb; panel jsonb; panel_matches integer; factor numeric; nutrient text;
begin
  if new.nutrition_review_state <> 'verified' then
    if tg_op='INSERT' and coalesce(new.usda_verified,false) then
      raise exception 'Cannot publish a USDA verification claim without nutrition evidence';
    end if;
    return new;
  end if;
  if new.servings is null or new.servings < 1 or jsonb_typeof(new.ingredients) is distinct from 'array'
    or jsonb_typeof(new.verified_nutrition_snapshot) is distinct from 'object' then
    raise exception 'Recipe has no verified portions and ingredients';
  end if;
  -- USDA-only rows preserve the original route. A mixed recipe may use a
  -- retail label only from the same separately approved catalog revision.
  if exists (
    select 1 from jsonb_array_elements(new.ingredients) a
    where jsonb_typeof(a->'usda_fdc_id') is distinct from 'number'
  ) then
    if coalesce(new.usda_verified,false) then raise exception 'Retail labels cannot be represented as a USDA-only verification'; end if;
    if new.servings<>1 or jsonb_array_length(new.ingredients) not between 1 and 50 then
      raise exception 'A verified mixed-source recipe must use a single reviewed serving';
    end if;
    select r.ingredients, r.evidence->'daily_review_v1'->'panels'
      into approved_ingredients, approved_panels
    from public.onboarding_recipe_catalog_v1 r
    where r.recipe_id=new.id and r.available and r.reviewed_at is not null
      and r.review_revision=new.verified_nutrition_snapshot->>'revision'
      and r.review_revision=r.evidence->'daily_review_v1'->>'recipeRevision'
      and r.canonical_source_url=new.verified_nutrition_snapshot->>'sourceUrl'
      and r.canonical_source_url=new.source_url
      and r.evidence->'daily_review_v1'->'version'='1'::jsonb;
    if jsonb_typeof(approved_ingredients) is distinct from 'array'
        or jsonb_typeof(approved_panels) is distinct from 'array' then
      raise exception 'No approved mixed-source catalog revision';
    end if;
    if jsonb_array_length(approved_panels) not between 1 and 50
        or jsonb_array_length(approved_ingredients)<>jsonb_array_length(new.ingredients) then
      raise exception 'Wrong ingredient count in mixed-source recipe';
    end if;
    for slot in 0 .. jsonb_array_length(new.ingredients)-1 loop
      item:=new.ingredients->slot;
      evidence:=approved_ingredients->slot;
      if jsonb_typeof(item->'grams') is distinct from 'number'
          or jsonb_typeof(evidence->'grams') is distinct from 'number' then
        raise exception 'Missing reviewed ingredient weight';
      end if;
      if (item->>'grams')::numeric<=0
          or abs((item->>'grams')::numeric-(evidence->>'grams')::numeric)>.000001
          or (item->>'panel_revision') is distinct from (evidence->>'revision') then
        raise exception 'Mixed-source ingredient differs from reviewed weight or revision';
      end if;
      if jsonb_typeof(item->'usda_fdc_id')='number' then
        if (evidence->>'kind') is distinct from 'usda' or (item->>'usda_fdc_id') is distinct from (evidence->>'ref') then
          raise exception 'Mixed-source USDA identity does not match review';
        end if;
      elsif (evidence->>'kind') is distinct from 'label'
          or not coalesce(item->>'gtin' ~ '^[0-9]{14}$',false)
          or (item->>'gtin') is distinct from (evidence->>'ref')
          or (item->>'nutrition_status') is distinct from 'label_rounded' then
        raise exception 'Unverified retail ingredient in mixed-source recipe';
      end if;
      select count(*) into panel_matches from jsonb_array_elements(approved_panels) a
        where a->>'kind'=evidence->>'kind' and a->>'ref'=evidence->>'ref' and a->>'revision'=evidence->>'revision';
      if panel_matches<>1 then raise exception 'Missing or duplicate reviewed nutrient panel'; end if;
      select a into panel from jsonb_array_elements(approved_panels) a
        where a->>'kind'=evidence->>'kind' and a->>'ref'=evidence->>'ref' and a->>'revision'=evidence->>'revision';
      if jsonb_typeof(panel->'panel_g') is distinct from 'number'
          or jsonb_typeof(evidence->'panelGrams') is distinct from 'number' then
        raise exception 'Missing reviewed panel basis';
      end if;
      if (panel->>'panel_g')::numeric<=0 or (panel->>'panel_g')::numeric<>(evidence->>'panelGrams')::numeric then
        raise exception 'Reviewed panel basis mismatch';
      end if;
      factor:=(item->>'grams')::numeric/(panel->>'panel_g')::numeric;
      foreach nutrient in array array['calories','protein','carbs','fat','fiber'] loop
        if nutrient='fiber' and jsonb_typeof(panel->'values'->nutrient) is distinct from 'number' then
          if jsonb_typeof(item->nutrient) is not null and jsonb_typeof(item->nutrient)<>'null' then
            raise exception 'Unknown fiber cannot be stored as a known value';
          end if;
          continue;
        end if;
        if jsonb_typeof(item->nutrient) is distinct from 'number'
            or jsonb_typeof(panel->'values'->nutrient) is distinct from 'number' then
          raise exception 'Missing reviewed mixed-source nutrient';
        end if;
        if (item->>nutrient)::numeric<0 or abs(factor*(panel->'values'->>nutrient)::numeric-(item->>nutrient)::numeric)>.000001 then
          raise exception 'Mixed-source nutrient differs from reviewed panel';
        end if;
      end loop;
    end loop;
    foreach nutrient in array array['calories','protein','carbs','fat','fiber'] loop
      if nutrient='fiber' and new.fiber_per_serving is null then
        if jsonb_typeof(new.verified_nutrition_snapshot->'nutrition_per_serving'->nutrient) is not null
            and jsonb_typeof(new.verified_nutrition_snapshot->'nutrition_per_serving'->nutrient)<>'null' then
          raise exception 'Unknown fiber cannot be published as known';
        end if;
        continue;
      end if;
      if jsonb_typeof(new.verified_nutrition_snapshot->'nutrition_per_serving'->nutrient) is distinct from 'number' then
        raise exception 'Missing mixed-source recipe nutrition snapshot';
      end if;
      if abs((new.verified_nutrition_snapshot->'nutrition_per_serving'->>nutrient)::numeric-
        case nutrient when 'calories' then new.calories_per_serving when 'protein' then new.protein_per_serving
         when 'carbs' then new.carbs_per_serving when 'fat' then new.fat_per_serving else new.fiber_per_serving end)>.000001 then
        raise exception 'Mixed-source snapshot differs from recipe totals';
      end if;
    end loop;
    mixed_source_review:=true;
  end if;
  select count(*),count(*) filter(where (mixed_source_review or jsonb_typeof(i->'usda_fdc_id')='number')
    and case when jsonb_typeof(i->'grams')='number' then (i->>'grams')::numeric>0 else false end
    and jsonb_typeof(i->'calories')='number' and jsonb_typeof(i->'protein')='number'
    and jsonb_typeof(i->'carbs')='number' and jsonb_typeof(i->'fat')='number'),
    sum(case when jsonb_typeof(i->'calories')='number' then (i->>'calories')::numeric end),
    sum(case when jsonb_typeof(i->'protein')='number' then (i->>'protein')::numeric end),
    sum(case when jsonb_typeof(i->'carbs')='number' then (i->>'carbs')::numeric end),
    sum(case when jsonb_typeof(i->'fat')='number' then (i->>'fat')::numeric end),
    case when bool_and(jsonb_typeof(i->'fiber') is not distinct from 'number')
      then sum(case when jsonb_typeof(i->'fiber')='number' then (i->>'fiber')::numeric end) end
  into n,complete,kcal,p,c,f,b from jsonb_array_elements(new.ingredients) i;
  if n=0 or n<>complete or new.calories_per_serving is null
    or new.protein_per_serving is null or new.carbs_per_serving is null or new.fat_per_serving is null
    or abs(kcal/new.servings-new.calories_per_serving)>.5 or abs(p/new.servings-new.protein_per_serving)>.5
    or abs(c/new.servings-new.carbs_per_serving)>.5 or abs(f/new.servings-new.fat_per_serving)>.5
    or (b is null and new.fiber_per_serving is not null)
    or (b is not null and (new.fiber_per_serving is null or abs(b/new.servings-new.fiber_per_serving)>.5)) then
    raise exception 'Verified recipe nutrition does not reconcile with ingredients';
  end if;
  return new;
end
$function$
;

-- Revalidate label and source assertions when those specific fields are edited.
CREATE OR REPLACE TRIGGER recipe_verified_nutrition_v1
BEFORE INSERT OR UPDATE OF ingredients, servings, nutrition_review_state, verified_nutrition_snapshot,
  calories_per_serving, protein_per_serving, carbs_per_serving, fat_per_serving, fiber_per_serving,
  usda_verified, source_url ON public.recipes
FOR EACH ROW EXECUTE FUNCTION public.guard_recipe_verified_nutrition_v1();
