DO $diary_review_guard$ BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('tdee_rules14_private.evaluate_rules(jsonb,jsonb,jsonb,uuid,timestamptz)')) IS DISTINCT FROM '9e3c31073224fe0412c3633db8acb021' THEN RAISE EXCEPTION 'Unexpected diary review migration baseline: evaluate_rules'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('tdee_rules14_private.read_observed_context_v1(uuid)')) IS DISTINCT FROM '885a06ec52f78e26a2926ea65d4a9100' THEN RAISE EXCEPTION 'Unexpected diary review migration baseline: read_observed_context_v1'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.tdee_read_observed_coverage_v1()')) IS DISTINCT FROM '25fd4d2dbfd7ec15c105655efbcfbd25' THEN RAISE EXCEPTION 'Unexpected diary review migration baseline: tdee_read_observed_coverage_v1'; END IF;
END $diary_review_guard$;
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
CREATE OR REPLACE FUNCTION tdee_rules14_private.evaluate_rules(c jsonb, h jsonb, p jsonb, actor uuid, at_time timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET extra_float_digits TO '3'
AS $function$
DECLARE cov jsonb;g jsonb:=c->'currentGoal';weights jsonb;slopes double precision[];lo double precision;hi double precision;
 logs jsonb;low_delta double precision;high_delta double precision;desired double precision;average_weight double precision;observed double precision;target double precision;edge double precision;raw_delta double precision;magnitude double precision;sgn integer;
 current_kcal double precision;net double precision;now_ms bigint;due double precision;k text;v double precision;
 reason text:='invalid_input';result jsonb;item jsonb;meal jsonb;day jsonb;days jsonb:='{}';meals jsonb:='{}';key text;
 total double precision:=0;average double precision;expenditure double precision;deficit double precision;maximum double precision;deficit_room double precision;
 confirmed integer:=0;valid integer:=0;deficit_evidence jsonb:='null';start_date date;end_date date;
BEGIN
 now_ms:=floor(extract(epoch FROM at_time)*1000)::bigint;
 <<evaluation>> BEGIN
 IF actor IS NULL OR at_time IS NULL OR NOT isfinite(at_time) OR now_ms NOT BETWEEN 0 AND 253401609600000 THEN EXIT evaluation;END IF;
 IF c->>'actor' IS DISTINCT FROM actor::text OR c->>'version' IS DISTINCT FROM 'snapshot-review-context-v1' OR g->>'user_id' IS DISTINCT FROM actor::text THEN EXIT evaluation;END IF;
 IF c#>'{observation,context,premium}' IS DISTINCT FROM 'true'::jsonb OR c#>'{observation,context,enabled}' IS DISTINCT FROM 'true'::jsonb OR (c#>>'{observation,context,accessValidUntil}')::numeric<=now_ms THEN reason:='source_unavailable';EXIT evaluation;END IF;
 IF p->>'engine_version' IS DISTINCT FROM 'rules14-observed-v2' OR p->>'scope' IS DISTINCT FROM 'profile-adult-observed-v1' OR p->'enabled' IS DISTINCT FROM 'true'::jsonb OR
 jsonb_typeof(p->'revision') IS DISTINCT FROM 'number' OR (p->>'revision')::numeric<>trunc((p->>'revision')::numeric) OR (p->>'revision')::numeric<1 OR jsonb_typeof(p->'expires_at') IS DISTINCT FROM 'string' OR coalesce(p->>'digest','') !~ '^[a-f0-9]{64}$' OR coalesce(p->>'version','')='' OR (p->>'expires_at')::timestamptz<=at_time THEN reason:='energy_policy_required';EXIT evaluation;END IF;
 FOREACH k IN ARRAY ARRAY['max_step_kcal','max_cumulative_delta_kcal','increment_kcal','min_days_between_acceptances','min_intake_kcal','max_intake_kcal'] LOOP
 IF jsonb_typeof(p->k) IS DISTINCT FROM 'number' THEN reason:='policy_invalid';EXIT evaluation;END IF;
 v:=(p->>k)::double precision;IF v<>trunc(v) OR v<1 OR v>9007199254740991 THEN reason:='policy_invalid';EXIT evaluation;END IF;END LOOP;
 IF (p->>'max_step_kcal')::numeric>200 OR jsonb_typeof(p->'max_step_fraction') IS DISTINCT FROM 'number' OR (p->>'max_step_fraction')::numeric NOT BETWEEN 0.000000001 AND 1 OR
 (p->>'increment_kcal')::numeric>(p->>'max_step_kcal')::numeric OR (p->>'min_days_between_acceptances')::numeric NOT BETWEEN 14 AND 365 OR (p->>'max_intake_kcal')::numeric>10000 OR (p->>'min_intake_kcal')::numeric>(p->>'max_intake_kcal')::numeric THEN reason:='policy_invalid';EXIT evaluation;END IF;
 IF h->>'version' IS DISTINCT FROM 'rules14-history-v1' OR h->>'authority' IS DISTINCT FROM 'server-rules14-chain-v1' OR h->>'ownerId' IS DISTINCT FROM actor::text OR h->'currentGoal' IS DISTINCT FROM g OR
 h#>>'{anchorReference,ownerId}' IS DISTINCT FROM actor::text OR (h->>'capturedAt')::numeric>now_ms OR now_ms-(h->>'capturedAt')::numeric>30000 OR
 (h->>'baselineIntakeKcal')::numeric+(h->>'acceptedDeltaKcal')::numeric IS DISTINCT FROM (g->>'daily_calories')::numeric THEN reason:='accepted_history_required';EXIT evaluation;END IF;
 FOREACH k IN ARRAY ARRAY['capturedAt','baselineAcceptedAt','baselineIntakeKcal','acceptedCount','acceptedDeltaKcal'] LOOP
 IF jsonb_typeof(h->k) IS DISTINCT FROM 'number' OR (h->>k)::numeric<>trunc((h->>k)::numeric) OR abs((h->>k)::numeric)>9007199254740991 THEN reason:='accepted_history_required';EXIT evaluation;END IF;END LOOP;
 IF (h->>'acceptedCount')::numeric<0 OR (h->>'baselineAcceptedAt')::numeric NOT BETWEEN 0 AND now_ms OR
 ((h->>'acceptedCount')::numeric=0 AND (h->'lastAcceptedAt' IS DISTINCT FROM 'null'::jsonb OR h->'lastReceiptDigest' IS DISTINCT FROM 'null'::jsonb OR h->'acceptedDeltaKcal' IS DISTINCT FROM '0'::jsonb)) OR
 ((h->>'acceptedCount')::numeric>0 AND (jsonb_typeof(h->'lastAcceptedAt') IS DISTINCT FROM 'number' OR (h->>'lastAcceptedAt')::numeric NOT BETWEEN (h->>'baselineAcceptedAt')::numeric AND now_ms OR coalesce(h->>'lastReceiptDigest','') !~ '^[a-f0-9]{64}$')) THEN reason:='accepted_history_required';EXIT evaluation;END IF;
 due:=coalesce((h->>'lastAcceptedAt')::double precision,(h->>'baselineAcceptedAt')::double precision)+(p->>'min_days_between_acceptances')::double precision*86400000;
 IF now_ms<due THEN reason:='review_cooldown';EXIT evaluation;END IF;
 IF NOT tdee_rules14_private.profile_support_current(c,actor,at_time) THEN reason:='profile_support_required';EXIT evaluation;END IF;
 cov:=macrogoal_snapshot_review_private.inspect_observed_rate_coverage_v1(c,actor,at_time);
 IF cov->>'status' IS DISTINCT FROM 'coverage_checked' OR cov->'coverageSufficient' IS DISTINCT FROM 'true'::jsonb THEN reason:=coalesce(cov->>'reason','coverage_unavailable');EXIT evaluation;END IF;
 observed:=(cov->>'observedRateKgPerWeek')::double precision;target:=(cov->>'targetRateKgPerWeek')::double precision;
 IF observed IS NULL OR target IS NULL THEN reason:='target_or_trend_unavailable';EXIT evaluation;END IF;
 IF abs(observed-target)<=0.25*0.45359237 OR (target<>0 AND abs(observed-target)<=abs(target)*0.20) THEN reason:='within_product_tolerance';EXIT evaluation;END IF;
 weights:=cov->'weights';SELECT array_agg(slope ORDER BY slope) INTO slopes FROM(
 SELECT ((b.value->>'weightKg')::double precision-(a.value->>'weightKg')::double precision)/((b.value->>'date')::date-(a.value->>'date')::date)*7 slope FROM jsonb_array_elements(weights)a CROSS JOIN jsonb_array_elements(weights)b WHERE (b.value->>'date')::date-(a.value->>'date')::date>=7)z;
 lo:=slopes[1];hi:=slopes[array_length(slopes,1)];
 IF lo IS NULL OR hi IS NULL OR NOT((lo>target AND lo-target>0.25*0.45359237 AND (target=0 OR lo-target>abs(target)*0.20)) OR (hi<target AND target-hi>0.25*0.45359237 AND (target=0 OR target-hi>abs(target)*0.20))) THEN reason:='rate_sensitivity_uncertain';EXIT evaluation;END IF;
 logs:=tdee_rules14_private.logged_observed_intake_v1(c,actor,(cov->>'startDate')::date,(cov->>'endDateExclusive')::date);
 average:=(logs->>'averageLoggedCaloriesOnObservedDays')::double precision;confirmed:=(logs->>'observedDayCount')::integer;
 IF logs->>'status' IS DISTINCT FROM 'observed_logged_days' OR average IS NULL OR average<=0 OR average>10000 OR confirmed<10 OR logs->'validCalorieDayCount' IS DISTINCT FROM logs->'observedDayCount' OR logs->'unknownCalorieDayCount' IS DISTINCT FROM '0'::jsonb THEN reason:='logged_intake_mean_unavailable';EXIT evaluation;END IF;
 current_kcal:=(g->>'daily_calories')::double precision;net:=(h->>'acceptedDeltaKcal')::double precision;
 IF jsonb_typeof(g->'daily_calories') IS DISTINCT FROM 'number' OR current_kcal<>trunc(current_kcal) OR current_kcal NOT BETWEEN (p->>'min_intake_kcal')::double precision AND (p->>'max_intake_kcal')::double precision OR abs(net)>(p->>'max_cumulative_delta_kcal')::double precision THEN reason:='current_target_outside_policy';EXIT evaluation;END IF;
 -- Same non-scheduled, validated logged days as logged_observed_intake_v1 above.
 -- Do not put daily totals in the persisted decision or its receipt.
 IF (SELECT count(*) * 5 >= confirmed * 3 FROM (
   SELECT m.value->>'date' AS day, sum((i.value->>'calories')::double precision ORDER BY i.ord) AS kcal
   FROM jsonb_array_elements(c#>'{observation,sources,items}') WITH ORDINALITY AS i(value,ord)
   JOIN jsonb_array_elements(c#>'{observation,sources,meals}') AS m(value) ON m.value->>'id'=i.value->>'meal_id'
   WHERE i.value->'is_scheduled'='false'::jsonb AND EXISTS (
     SELECT 1 FROM jsonb_array_elements(c#>'{readiness,days}') AS d(value)
     WHERE d.value->'hasValidLoggedIntake'='true'::jsonb
       AND d.value->>'date'=m.value->>'date'
       AND d.value->>'date'>=cov->>'startDate' AND d.value->>'date'<cov->>'endDateExclusive'
   )
   GROUP BY m.value->>'date'
 ) daily WHERE 4*daily.kcal<=3*current_kcal AND NOT (coalesce(c#>'{readiness,diaryConfirmedDays}','[]'::jsonb) ? daily.day))
 THEN reason:='intake_target_adherence_gap';EXIT evaluation;END IF;
 expenditure:=average-observed*7700/7;desired:=expenditure+target*7700/7;
 low_delta:=average-current_kcal+(target-hi)*7700/7;high_delta:=average-current_kcal+(target-lo)*7700/7;
 IF expenditure<=0 OR expenditure>10000 THEN reason:='energy_estimate_invalid';EXIT evaluation;END IF;
 IF low_delta<=0 AND high_delta>=0 THEN reason:='intake_sensitivity_uncertain';EXIT evaluation;END IF;
 raw_delta:=CASE WHEN abs(low_delta)<abs(high_delta) THEN low_delta ELSE high_delta END;sgn:=sign(raw_delta);
 IF sgn<>sign(target-observed) THEN reason:='intake_target_adherence_gap';EXIT evaluation;END IF;
 edge:=CASE WHEN raw_delta=low_delta THEN hi ELSE lo END;
 deficit_room:='Infinity'::double precision;
 IF sgn<0 THEN
 IF jsonb_typeof(p->'max_total_deficit_kcal') IS DISTINCT FROM 'number' OR (p->>'max_total_deficit_kcal')::numeric<>trunc((p->>'max_total_deficit_kcal')::numeric) OR (p->>'max_total_deficit_kcal')::numeric<=0 OR jsonb_typeof(p->'max_total_deficit_fraction') IS DISTINCT FROM 'number' OR (p->>'max_total_deficit_fraction')::numeric<=0 OR (p->>'max_total_deficit_fraction')::numeric>=1 THEN reason:='deficit_policy_required';EXIT evaluation;END IF;
 maximum:=least((p->>'max_total_deficit_kcal')::double precision,expenditure*(p->>'max_total_deficit_fraction')::double precision);
 deficit_room:=maximum-(expenditure-current_kcal);
 IF deficit_room<=0 THEN reason:='total_deficit_limit';EXIT evaluation;END IF;
 END IF;
 magnitude:=floor((least(deficit_room,abs(raw_delta),200,(p->>'max_step_kcal')::double precision,current_kcal*(p->>'max_step_fraction')::double precision,
 CASE WHEN sgn>0 THEN (p->>'max_cumulative_delta_kcal')::double precision-net ELSE (p->>'max_cumulative_delta_kcal')::double precision+net END,
 CASE WHEN sgn>0 THEN (p->>'max_intake_kcal')::double precision-current_kcal ELSE current_kcal-(p->>'min_intake_kcal')::double precision END)+1e-9)/(p->>'increment_kcal')::double precision)*(p->>'increment_kcal')::double precision;
 IF magnitude<1 THEN reason:='policy_limit_or_subincrement';EXIT evaluation;END IF;
 IF sgn<0 THEN
 IF jsonb_typeof(p->'max_total_deficit_kcal') IS DISTINCT FROM 'number' OR (p->>'max_total_deficit_kcal')::numeric<>trunc((p->>'max_total_deficit_kcal')::numeric) OR (p->>'max_total_deficit_kcal')::numeric<=0 OR jsonb_typeof(p->'max_total_deficit_fraction') IS DISTINCT FROM 'number' OR (p->>'max_total_deficit_fraction')::numeric<=0 OR (p->>'max_total_deficit_fraction')::numeric>=1 THEN reason:='deficit_policy_required';EXIT evaluation;END IF;
 expenditure:=average-observed*7700/7;deficit:=expenditure-(current_kcal-magnitude);
 IF expenditure<=0 OR expenditure>10000 THEN reason:='deficit_estimate_invalid';EXIT evaluation;END IF;
 maximum:=least((p->>'max_total_deficit_kcal')::double precision,expenditure*(p->>'max_total_deficit_fraction')::double precision);
 IF deficit>maximum+1e-9 THEN reason:='total_deficit_limit';EXIT evaluation;END IF;
 deficit_evidence:=jsonb_build_object('version','rules14-deficit-evidence-v2','method','observed-intake-minus-observed-rate-v2','averageLoggedCaloriesOnObservedDays',average,'observedDayCount',confirmed,'observedRateKgPerWeek',observed,'estimatedExpenditureKcal',expenditure,'totalDeficitKcal',deficit,'maxAllowedDeficitKcal',maximum,'approximateKcalPerKg',7700,'measuredExpenditure',false,'clinicalGuarantee',false);
 END IF;
 average_weight:=0;FOR item IN SELECT value FROM jsonb_array_elements(weights) LOOP average_weight:=average_weight+(item->>'weightKg')::double precision;END LOOP;average_weight:=average_weight/jsonb_array_length(weights);
 RETURN jsonb_build_object('averageWeightKg',average_weight,'loggedIntake',logs,'estimatedExpenditureKcal',expenditure,'desiredIntakeKcal',desired,'kind','rules14_candidate','actionable',false,'requiresExplicitAcceptance',true,'version','rules14-decision-v2','deltaKcal',sgn*magnitude,'targetCalories',current_kcal+sgn*magnitude,'netDeltaKcal',net+sgn*magnitude,'deficitEvidence',deficit_evidence,'observedRateKgPerWeek',observed,'targetRateKgPerWeek',target,'edgeKgPerWeek',edge,'unroundedDeltaKcal',raw_delta,'lowerKgPerWeek',lo,'upperKgPerWeek',hi,'windowStart',cov->'startDate','windowEndExclusive',cov->'endDateExclusive');
 END evaluation;
 RETURN jsonb_build_object('kind','hold','reason',reason,'actionable',false,'reevaluateAt',now_ms+7*86400000);
EXCEPTION WHEN OTHERS THEN RETURN jsonb_build_object('kind','hold','reason','invalid_input','actionable',false);
END $function$;

CREATE OR REPLACE FUNCTION tdee_rules14_private.read_observed_context_v1(p_owner uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE result jsonb;n bigint;
BEGIN
 IF p_owner IS NULL THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='authentication_required';END IF;
 WITH observation AS MATERIALIZED (SELECT tdee_scheduler_private.read_observation(p_owner) value),
 coverage AS MATERIALIZED (SELECT macrogoal_diary_review_private.coverage(p_owner,true) value),
 profile AS MATERIALIZED (SELECT u.* FROM public.users u WHERE u.id=p_owner),
 goal_rows AS MATERIALIZED (SELECT g.* FROM public.goals g WHERE g.user_id=p_owner AND g.is_active=true ORDER BY g.id LIMIT 2),
 goals AS MATERIALIZED (SELECT count(*) n,jsonb_agg(to_jsonb(g) ORDER BY g.id)->0 value FROM goal_rows g)
 SELECT g.n,jsonb_build_object('version','snapshot-review-context-v1','actor',p_owner,'capturedAt',o.value->'capturedAt','observation',o.value,
 'profile',jsonb_build_object('id',u.id,'updatedAt',u.updated_at,'sex',u.sex,'dateOfBirth',u.date_of_birth,'timezone',u.timezone,
 'journeyStartDate',u.journey_start_date,'journeyRestartCount',u.journey_restart_count,'heightCm',u.height,'heightUnit','cm'),
 'currentGoal',g.value,'readiness',rd.value,'readinessFingerprint',encode(sha256(convert_to((rd.value-'capturedAt')::text,'UTF8')),'hex'),
 'profileSupport',tdee_rules14_private.profile_support(p_owner,(o.value#>>'{context,today}')::date),'actionable',false,'evidenceStatus','unverified')
 INTO n,result FROM observation o CROSS JOIN coverage rd CROSS JOIN profile u CROSS JOIN goals g;
 IF result IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='profile_unavailable';END IF;
 IF n<>1 THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='active_goal_conflict';END IF;
 IF result#>>'{observation,ownerId}' IS DISTINCT FROM p_owner::text OR result#>>'{readiness,ownerId}' IS DISTINCT FROM p_owner::text THEN
 RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='account_changed';END IF;
 RETURN result;
END $function$;

CREATE OR REPLACE FUNCTION public.tdee_read_observed_coverage_v1()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE actor uuid:=auth.uid();
BEGIN
 IF actor IS NULL OR coalesce((auth.jwt()->>'is_anonymous')::boolean,false) THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='authentication_required';
 END IF;
 RETURN macrogoal_diary_review_private.coverage(actor,false);
END $function$;
NOTIFY pgrst, 'reload schema';
