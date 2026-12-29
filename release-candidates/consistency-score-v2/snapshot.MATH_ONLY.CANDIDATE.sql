CREATE OR REPLACE FUNCTION privacy_private.snapshot_consistency_score(p_target uuid, p_as_of date, p_calorie_target double precision, p_protein_target double precision)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
 r record; i integer;
 calories double precision[]:=array_fill(0::double precision,ARRAY[30]);
 protein double precision[]:=array_fill(0::double precision,ARRAY[30]);
 cal_pct double precision; protein_pct double precision; cal_points double precision;
 protein_points double precision; total double precision:=0; start_day date:=p_as_of-29;
BEGIN
 IF NOT privacy_private.valid_nutrition_amount(p_calorie_target)
 OR NOT privacy_private.valid_nutrition_amount(p_protein_target) THEN RAISE EXCEPTION 'score unavailable'; END IF;
 FOR r IN SELECT m.date,i.id IS NOT NULL AS has_item,i.is_scheduled,i.calories,i.protein
  FROM public.meals m LEFT JOIN public.meal_items i ON i.meal_id=m.id
  WHERE m.user_id=p_target AND m.date>=start_day AND m.date<=p_as_of ORDER BY m.date,m.id,i.id LOOP
  i:=r.date-start_day+1;
  IF NOT r.has_item THEN CONTINUE; END IF;
  IF r.is_scheduled IS NULL THEN RAISE EXCEPTION 'score unavailable'; END IF;
  IF r.is_scheduled THEN CONTINUE; END IF;
  IF NOT privacy_private.valid_nutrition_amount(r.calories::double precision)
   OR NOT privacy_private.valid_nutrition_amount(r.protein::double precision) THEN RAISE EXCEPTION 'score unavailable'; END IF;
  calories[i]:=calories[i]+r.calories::double precision;
  protein[i]:=protein[i]+r.protein::double precision;
  IF NOT privacy_private.valid_nutrition_amount(calories[i]) OR NOT privacy_private.valid_nutrition_amount(protein[i]) THEN
   RAISE EXCEPTION 'score unavailable';
  END IF;
 END LOOP;
 FOR i IN 1..30 LOOP
  IF calories[i]<=0 AND protein[i]<=0 THEN CONTINUE; END IF;
  cal_pct:=CASE WHEN p_calorie_target>0 THEN calories[i]/p_calorie_target*100 ELSE 0 END;
  protein_pct:=CASE WHEN p_protein_target>0 THEN protein[i]/p_protein_target*100 ELSE 0 END;
  IF NOT privacy_private.valid_nutrition_amount(cal_pct) OR NOT privacy_private.valid_nutrition_amount(protein_pct) THEN RAISE EXCEPTION 'score unavailable'; END IF;
  -- Mirror deviations above 100% around the target, preserving existing bands.
  cal_pct:=greatest(0::double precision,least(cal_pct,200-cal_pct));
  protein_pct:=greatest(0::double precision,least(protein_pct,200-protein_pct));
  cal_points:=CASE WHEN cal_pct>=95 THEN 30 WHEN cal_pct>=85 THEN 24
   WHEN cal_pct>=70 THEN 18 WHEN cal_pct>=50 THEN 12 ELSE least(6,cal_pct/50*6) END;
  protein_points:=CASE WHEN protein_pct>=95 THEN 20 WHEN protein_pct>=85 THEN 16
   WHEN protein_pct>=70 THEN 12 WHEN protein_pct>=50 THEN 8 ELSE least(4,protein_pct/50*4) END;
  total:=total+CASE WHEN cal_pct<70 OR protein_pct<70
   THEN least(79::double precision,50+cal_points+protein_points)
   ELSE 50+cal_points+protein_points END;
 END LOOP;
 -- Scores are nonnegative; floor(x+0.5) is JavaScript Math.round parity.
 RETURN floor(total/30+0.5)::integer;
END
$function$
