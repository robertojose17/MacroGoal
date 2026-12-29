-- Candidate only; keep existing private signature, ownership, ACL, profile
-- consent guard, 30-day declared window and enclosing response unchanged.
CREATE OR REPLACE FUNCTION privacy_private.snapshot_consistency_score(p_target uuid, p_as_of date, p_calorie_target double precision, p_protein_target double precision)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
 r record; i integer; z text; target_today date; start_day date:=p_as_of-29;
 calories double precision[]:=array_fill(0::double precision,ARRAY[30]);
 protein double precision[]:=array_fill(0::double precision,ARRAY[30]);
 cal_pct double precision; prot_pct double precision; cal_points double precision; prot_points double precision;
 total double precision:=0; scored integer:=0;
BEGIN
 SELECT timezone INTO STRICT z FROM public.users WHERE id=p_target;
 IF z IS NULL OR z='' THEN RAISE EXCEPTION 'score unavailable'; END IF;
 target_today:=(statement_timestamp() AT TIME ZONE z)::date;
 IF NOT privacy_private.valid_nutrition_amount(p_calorie_target)
 OR NOT privacy_private.valid_nutrition_amount(p_protein_target) THEN RAISE EXCEPTION 'score unavailable'; END IF;

 -- Same one owner, positive actual intake, and strict invalid-source guard
 -- as the existing private Social snapshot. No extra reads of other members.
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

 -- The Dashboard masks legacy in-place adaptive periods whose historical
 -- protein target isn't recoverable. A new accepted TDEE snapshot with the
 -- matching local acceptance day uses the actual prescribed calories.
 FOR r IN
  WITH g AS MATERIALIZED (
   SELECT *,date_trunc('milliseconds',created_at) AS accepted
   FROM public.goals WHERE user_id=p_target AND (created_at<=statement_timestamp() OR created_at IS NULL)
  ), a AS MATERIALIZED (
   SELECT *,date_trunc('milliseconds',created_at) AS accepted
   FROM public.tdee_estimates WHERE user_id=p_target AND adjustment_applied IS TRUE AND (created_at<=statement_timestamp() OR created_at IS NULL)
  ), evidence AS (
   -- Millisecond truncation matches JS Date.parse; ambiguity suppresses
   -- historical targets, not an independently valid active target today.
   SELECT (EXISTS(SELECT 1 FROM g WHERE accepted IS NULL OR NOT isfinite(accepted))
    OR EXISTS(SELECT 1 FROM g GROUP BY accepted HAVING count(*)>1)
    OR EXISTS(SELECT 1 FROM a WHERE accepted IS NULL OR NOT isfinite(accepted) OR prescribed_calories IS NULL
      OR NOT privacy_private.valid_nutrition_amount(prescribed_calories::double precision) OR prescribed_calories<=0
      OR adjustment_amount IS NULL OR adjustment_amount::text IN ('NaN','Infinity','-Infinity'))
    OR EXISTS(SELECT 1 FROM a GROUP BY accepted HAVING count(*)>1)) AS ambiguous,
   (SELECT count(*)=1 AND bool_and((accepted AT TIME ZONE z)::date<=target_today AND
    daily_calories::double precision=p_calorie_target AND protein_g::double precision=p_protein_target)
   FROM g WHERE is_active IS TRUE) AS valid_active
  ), intervals AS (
   SELECT g.*,lead(accepted) OVER(ORDER BY accepted,id) next_at FROM g WHERE accepted IS NOT NULL AND isfinite(accepted)
  ), qualified AS (
   SELECT g.*,f.has_adjustment,
    (g.last_adaptive_update=(g.accepted AT TIME ZONE z)::date AND NOT f.has_adjustment) AS accepted_snapshot
   FROM intervals g CROSS JOIN LATERAL (
    SELECT EXISTS(SELECT 1 FROM a WHERE a.accepted>=g.accepted AND (g.next_at IS NULL OR a.accepted<g.next_at)) has_adjustment
   ) f
  ), timeline AS (
   SELECT accepted,(accepted AT TIME ZONE z)::date effective_date,
    CASE WHEN accepted_snapshot THEN daily_calories::double precision ELSE coalesce(base_daily_calories::double precision,daily_calories::double precision,0) END cal,
    CASE WHEN accepted_snapshot THEN protein_g::double precision
     WHEN has_adjustment OR last_adaptive_update IS NOT NULL OR (base_daily_calories IS NOT NULL AND base_daily_calories IS DISTINCT FROM daily_calories)
     THEN NULL ELSE protein_g::double precision END prot
   FROM qualified CROSS JOIN evidence WHERE NOT evidence.ambiguous
   -- An adjustment attached to such a legacy period always has missing
   -- verified protein, so it cannot score. The masked goal already covers it.
  )
  SELECT d::date AS score_date,
   CASE WHEN d::date=target_today AND evidence.valid_active THEN p_calorie_target ELSE h.cal END cal,
   CASE WHEN d::date=target_today AND evidence.valid_active THEN p_protein_target ELSE h.prot END prot
  FROM generate_series(start_day::timestamp,p_as_of::timestamp,interval '1 day') d
  CROSS JOIN evidence
  LEFT JOIN LATERAL (SELECT t.cal,t.prot FROM timeline t WHERE effective_date<=d::date ORDER BY accepted DESC LIMIT 1) h ON true
  ORDER BY d
 LOOP
  i:=r.score_date-start_day+1;
  IF calories[i]<=0 AND protein[i]<=0 THEN scored:=scored+1; CONTINUE; END IF;
  IF r.cal IS NULL OR r.prot IS NULL OR r.cal<=0 OR r.prot<=0
   OR NOT privacy_private.valid_nutrition_amount(r.cal) OR NOT privacy_private.valid_nutrition_amount(r.prot) THEN CONTINUE; END IF;
  scored:=scored+1;
  cal_pct:=calories[i]/r.cal*100;
  prot_pct:=protein[i]/r.prot*100;
  IF NOT privacy_private.valid_nutrition_amount(cal_pct) OR NOT privacy_private.valid_nutrition_amount(prot_pct) THEN RAISE EXCEPTION 'score unavailable'; END IF;
  cal_pct:=greatest(0::double precision,least(cal_pct,200-cal_pct));
  prot_pct:=greatest(0::double precision,least(prot_pct,200-prot_pct));
  cal_points:=CASE WHEN cal_pct>=95 THEN 30 WHEN cal_pct>=85 THEN 24 WHEN cal_pct>=70 THEN 18 WHEN cal_pct>=50 THEN 12 ELSE least(6,cal_pct/50*6) END;
  prot_points:=CASE WHEN prot_pct>=95 THEN 20 WHEN prot_pct>=85 THEN 16 WHEN prot_pct>=70 THEN 12 WHEN prot_pct>=50 THEN 8 ELSE least(4,prot_pct/50*4) END;
  total:=total+CASE WHEN cal_pct<70 OR prot_pct<70 THEN least(79::double precision,50+cal_points+prot_points) ELSE 50+cal_points+prot_points END;
 END LOOP;
 IF scored=0 THEN RAISE EXCEPTION 'score unavailable'; END IF;
 RETURN floor(total/scored+0.5)::integer;
END
$function$;
