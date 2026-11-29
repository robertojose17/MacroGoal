-- Additive owner-scoped diary responses; no goal writes or notification jobs.
CREATE SCHEMA macrogoal_diary_review_private;
REVOKE ALL ON SCHEMA macrogoal_diary_review_private FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE macrogoal_diary_review_private.responses (
 owner_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 day date NOT NULL,
 state text NOT NULL CHECK (state IN ('offered','dismissed','incomplete','complete')),
 content_hash text NOT NULL CHECK (content_hash ~ '^[0-9a-f]{64}$'),
 PRIMARY KEY(owner_id,day)
);
ALTER TABLE macrogoal_diary_review_private.responses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE macrogoal_diary_review_private.responses FROM PUBLIC,anon,authenticated,service_role;

-- Extend the existing nutrition/quantity digest with saved display identity,
-- so even an edit that changes only a diary name or brand invalidates consent.
CREATE FUNCTION macrogoal_diary_review_private.entry_hash(p_owner uuid,p_day date,p_base_hash text)
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT encode(sha256(convert_to(jsonb_build_array(p_base_hash,coalesce(jsonb_agg(
  jsonb_build_array(i.id,i.created_at,i.food_name,i.food_brand) ORDER BY i.id),'[]'::jsonb))::text,'UTF8')),'hex')
 FROM public.meals m JOIN public.meal_items i ON i.meal_id=m.id
 WHERE m.user_id=p_owner AND m.date=p_day AND i.is_scheduled IS DISTINCT FROM true
$$;
REVOKE ALL ON FUNCTION macrogoal_diary_review_private.entry_hash(uuid,date,text) FROM PUBLIC,anon,authenticated,service_role;

-- Retain the established coverage contract and private snapshot digest for legacy
-- clients. Only existing review responses are layered onto the original data.
CREATE FUNCTION macrogoal_diary_review_private.coverage(p_owner uuid,p_include_confirmations boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE base jsonb:=tdee_scheduler_private.read_observed_coverage_v1(p_owner); days jsonb; confirmations jsonb;
BEGIN
 SELECT coalesce(jsonb_agg(CASE WHEN r.state='incomplete' THEN jsonb_set(d.value,'{hasValidLoggedIntake}','false'::jsonb) ELSE d.value END ORDER BY d.ord),'[]'::jsonb),
        coalesce(jsonb_agg(d.value->'date' ORDER BY d.ord) FILTER (WHERE r.state='complete' AND r.content_hash=macrogoal_diary_review_private.entry_hash(p_owner,r.day,d.value->>'contentHash') AND d.value->'hasValidLoggedIntake'='true'::jsonb),'[]'::jsonb)
 INTO days,confirmations
 FROM jsonb_array_elements(base->'days') WITH ORDINALITY AS d(value,ord)
 LEFT JOIN macrogoal_diary_review_private.responses r ON r.owner_id=p_owner AND r.day=(d.value->>'date')::date;
 base:=jsonb_set(base,'{days}',days);
 IF p_include_confirmations AND jsonb_array_length(confirmations)>0 THEN
  base:=base||jsonb_build_object('diaryConfirmedDays',confirmations);
 END IF;
 RETURN base;
END $$;
REVOKE ALL ON FUNCTION macrogoal_diary_review_private.coverage(uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;

-- Once-per-date claim and separate explicit confirmation. A full date is
-- computed in the account timezone, never by subtracting 24 hours from a clock.
CREATE FUNCTION public.diary_day_review_v1(p_expected_owner uuid,p_action text,p_day date DEFAULT NULL,p_content_hash text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE a uuid:=auth.uid(); base jsonb; d date; today date; entry jsonb; hash text; can_confirm boolean; st text; saved_hash text;
 typical double precision; yesterday double precision; history_days bigint; item_count bigint; zone text;
BEGIN
 IF a IS NULL OR a IS DISTINCT FROM p_expected_owner OR auth.jwt()->>'is_anonymous'='true' THEN
  RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='authentication_required';
 END IF;
 IF p_action IS NULL OR p_action NOT IN ('claim','read','complete','complete_diary','incomplete','dismiss') THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_diary_action';
 END IF;
 SELECT (statement_timestamp() AT TIME ZONE u.timezone)::date,u.timezone INTO today,zone
 FROM public.users u WHERE u.id=a AND u.onboarding_completed IS TRUE AND EXISTS(SELECT 1 FROM pg_timezone_names t WHERE t.name=u.timezone);
 IF today IS NULL THEN RETURN NULL; END IF;
 d:=CASE WHEN p_action='claim' THEN today-1 ELSE p_day END;
 IF d IS NULL OR d<today-14 OR d>=today THEN RETURN NULL; END IF;
 SELECT r.state,r.content_hash INTO st,saved_hash FROM macrogoal_diary_review_private.responses r WHERE r.owner_id=a AND r.day=d;
 IF (p_action='claim' AND st IS NOT NULL)
 OR (p_action IN ('complete','incomplete','dismiss') AND (st IS DISTINCT FROM 'offered' OR d<>today-1))
 THEN RETURN NULL; END IF;
 IF p_action='dismiss' THEN
  UPDATE macrogoal_diary_review_private.responses SET state='dismissed' WHERE owner_id=a AND day=d AND state='offered';
  RETURN NULL;
 END IF;
 base:=tdee_scheduler_private.read_observed_coverage_v1(a);
 SELECT value INTO entry FROM jsonb_array_elements(base->'days') WHERE value->>'date'=d::text;
 hash:=entry->>'contentHash'; can_confirm:=coalesce(entry->'hasValidLoggedIntake'='true'::jsonb,false);
 IF hash IS NULL THEN RETURN NULL; END IF;
 hash:=macrogoal_diary_review_private.entry_hash(a,d,hash);

 IF p_action='claim' THEN
  IF NOT can_confirm THEN RETURN NULL; END IF;
  SELECT count(*) INTO item_count
  FROM (SELECT 1 FROM public.meals m JOIN public.meal_items i ON i.meal_id=m.id
  WHERE m.user_id=a AND m.date BETWEEN today-15 AND today-1 LIMIT 5501) bounded;
  IF item_count>5500 THEN RETURN NULL; END IF;
  WITH totals AS (
   SELECT m.date,sum(i.calories)::double precision AS kcal
   FROM public.meals m JOIN public.meal_items i ON i.meal_id=m.id
   WHERE m.user_id=a AND m.date BETWEEN today-15 AND today-1
   AND i.is_scheduled IS DISTINCT FROM true
   AND NOT EXISTS (SELECT 1 FROM macrogoal_diary_review_private.responses r WHERE r.owner_id=a AND r.day=m.date AND r.state='incomplete')
   GROUP BY m.date HAVING bool_and(i.is_scheduled IS FALSE AND i.calories IS NOT NULL AND i.calories::text NOT IN ('NaN','Infinity','-Infinity') AND i.calories>=0)
   AND sum(i.calories)>0
  )
  SELECT count(*) FILTER(WHERE date<d),percentile_cont(0.5) WITHIN GROUP(ORDER BY kcal) FILTER(WHERE date<d),
   max(kcal) FILTER(WHERE date=d) INTO history_days,typical,yesterday FROM totals;
  IF history_days<7 OR yesterday IS NULL OR typical IS NULL OR yesterday*10>typical*7 THEN RETURN NULL; END IF;
  INSERT INTO macrogoal_diary_review_private.responses(owner_id,day,state,content_hash) VALUES(a,d,'offered',hash)
  ON CONFLICT(owner_id,day) DO NOTHING;
  IF NOT FOUND THEN RETURN NULL; END IF;
  st:='offered';
 ELSIF p_action='read' THEN
  IF st='complete' AND saved_hash=hash AND can_confirm THEN RETURN NULL; END IF;
  IF st IN ('incomplete','complete') THEN st:='pending';
  ELSIF can_confirm THEN st:='available'; ELSE RETURN NULL; END IF;
 ELSIF p_action='incomplete' THEN
  UPDATE macrogoal_diary_review_private.responses SET state='incomplete',content_hash=hash WHERE owner_id=a AND day=d AND state='offered';
  IF NOT FOUND THEN RETURN NULL; END IF;
  st:='pending';
 ELSE
  IF NOT can_confirm OR p_content_hash IS DISTINCT FROM hash THEN RETURN NULL; END IF;
  IF p_action='complete' THEN
   UPDATE macrogoal_diary_review_private.responses SET state='complete',content_hash=hash
   WHERE owner_id=a AND day=d AND state='offered';
   IF NOT FOUND THEN RETURN NULL; END IF;
  ELSE
   -- Explicit action inside the selected diary also supports stable low
   -- intake without forcing a sequence of automatic prompts.
   INSERT INTO macrogoal_diary_review_private.responses(owner_id,day,state,content_hash)
   VALUES(a,d,'complete',hash) ON CONFLICT(owner_id,day) DO UPDATE
   SET state='complete',content_hash=excluded.content_hash;
  END IF;
  st:='complete';
 END IF;
 RETURN jsonb_build_object('ownerId',a,'date',d,'status',st,'contentHash',hash,'canConfirm',can_confirm,
  'expiresAt',CASE WHEN st='offered' THEN floor(extract(epoch FROM ((today+1)::timestamp AT TIME ZONE zone))*1000)::bigint ELSE NULL END);
END $$;
REVOKE ALL ON FUNCTION public.diary_day_review_v1(uuid,text,date,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.diary_day_review_v1(uuid,text,date,text) TO authenticated;
