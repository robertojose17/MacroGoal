-- Keep the existing snapshot payload version and historical receipt contracts.
-- Deprecated arrays remain empty for old parsers; SQL never reads legacy trackers.
DO $cutover_guard$
BEGIN
  IF EXISTS (SELECT 1 FROM macrogoal_snapshot_review_private.proposals WHERE expires_at > statement_timestamp())
     OR EXISTS (SELECT 1 FROM tdee_rules14_private.proposals p
       WHERE p.expires_at_ms > extract(epoch FROM statement_timestamp()) * 1000
       AND NOT EXISTS (SELECT 1 FROM tdee_rules14_private.receipts r WHERE r.owner_id=p.owner_id AND r.proposal_id=p.id))
  THEN RAISE EXCEPTION 'Unexpired TDEE proposal: retry after the review closes'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc WHERE oid='public.automatic_get_tdee_snapshot_v1()'::regprocedure AND md5(prosrc)='5965262fea28e17360b16ffbe5a97fbf')
  THEN RAISE EXCEPTION 'Unexpected public.automatic_get_tdee_snapshot_v1 source; refuse cutover'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc WHERE oid='tdee_scheduler_private.read_observation(uuid)'::regprocedure AND md5(prosrc)='0fc009823be049ebd7f50f8cbe3844ec')
  THEN RAISE EXCEPTION 'Unexpected tdee_scheduler_private.read_observation source; refuse cutover'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc WHERE oid='public.observed_get_tdee_snapshot_v1()'::regprocedure AND md5(prosrc)='8283ec059aa90f6a7eae74fdd739a303')
  THEN RAISE EXCEPTION 'Unexpected public.observed_get_tdee_snapshot_v1 source; refuse cutover'; END IF;
END;
$cutover_guard$;

CREATE OR REPLACE FUNCTION public.automatic_get_tdee_snapshot_v1()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  actor uuid := auth.uid();
  captured_at timestamptz := statement_timestamp();
  result jsonb;
  profile_ok boolean;
  goal_count bigint;
  tracker_count bigint;
  checkin_count bigint;
  entry_count bigint;
  meal_count bigint;
  item_count bigint;
BEGIN
  IF actor IS NULL OR coalesce((auth.jwt()->>'is_anonymous')::boolean,false) THEN
    RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='authentication_required';
  END IF;

  -- Do not call the old VOLATILE context helper here. All database inputs are
  -- materialized by this single query, under caller RLS and explicit owner scope.
  WITH profile AS MATERIALIZED (
    SELECT u.id,u.timezone,u.date_of_birth,u.journey_start_date,u.updated_at,
      EXISTS(SELECT 1 FROM pg_catalog.pg_timezone_names z WHERE z.name=u.timezone) AS valid_zone
    FROM public.users u WHERE u.id=actor
  ), access_snapshot AS MATERIALIZED (
    SELECT macrogoal_observed_private.finite_access(actor) AS value
  ), context_input AS MATERIALIZED (
    SELECT p.*,a.value AS access_info,
      CASE WHEN p.valid_zone THEN (captured_at AT TIME ZONE p.timezone)::date END AS today,
      true AS enabled, coalesce(s.review_day,0) AS review_day,
      s.started_on, to_jsonb(s) AS settings_record,
      coalesce((a.value->>'allowed')::boolean,false) AS premium
    FROM profile p CROSS JOIN access_snapshot a LEFT JOIN macrogoal_observed_private.settings s ON s.user_id=actor
  ), goal_rows AS MATERIALIZED (
    SELECT g.id,g.daily_calories,g.protein_g,g.carbs_g,g.fats_g,g.fiber_g,
      g.macro_preset,g.goal_type,g.loss_rate_lbs_per_week,g.updated_at
    FROM public.goals g WHERE g.user_id=actor AND g.is_active=true
    ORDER BY g.id LIMIT 2
  ), goal_data AS MATERIALIZED (
    SELECT count(*) AS n,
      CASE WHEN count(*)=1 THEN (jsonb_agg(to_jsonb(g)-'updated_at' ORDER BY g.id))->0 END AS raw_goal,
      CASE WHEN count(*)=1 THEN (jsonb_agg(to_jsonb(g.updated_at) ORDER BY g.id))->0 END AS goal_updated_at
    FROM goal_rows g
  ), goal_checked AS MATERIALIZED (
    SELECT n,goal_updated_at,
      CASE WHEN raw_goal IS NOT NULL
        AND NOT EXISTS(SELECT 1 FROM jsonb_each(raw_goal) kv
          WHERE kv.key IN ('daily_calories','protein_g','carbs_g','fats_g','fiber_g')
          AND (jsonb_typeof(kv.value) IS DISTINCT FROM 'number' OR
            CASE WHEN jsonb_typeof(kv.value)='number' THEN (kv.value::text)::numeric<0 ELSE false END))
        AND (raw_goal->>'daily_calories')::numeric>0
      THEN raw_goal ELSE NULL END AS goal
    FROM goal_data
  ), scoped AS MATERIALIZED (
    SELECT c.*,g.n AS goal_count,g.goal,g.goal_updated_at,
      c.today-29 AS window_start,
      coalesce(c.started_on,c.today)+((c.review_day-extract(dow FROM coalesce(c.started_on,c.today))::integer+7)%7) AS due
    FROM context_input c CROSS JOIN goal_checked g
  ), tracker_rows AS MATERIALIZED (
    SELECT NULL::uuid AS id, NULL::text AS unit WHERE false
  ), checkin_rows AS MATERIALIZED (
    SELECT w.id,w.date,w.weight,w.updated_at,w.created_at
    FROM public.check_ins w CROSS JOIN scoped c
    WHERE c.enabled AND w.user_id=actor AND w.weight IS NOT NULL
      AND w.date>=c.window_start AND w.date<c.today
    ORDER BY w.id LIMIT 5001
  ), entry_rows AS MATERIALIZED (
    SELECT NULL::uuid AS id, NULL::uuid AS tracker_id, NULL::date AS date,
      NULL::numeric AS value, NULL::timestamptz AS created_at WHERE false
  ), meal_rows AS MATERIALIZED (
    SELECT m.id,m.date,m.meal_type FROM public.meals m CROSS JOIN scoped c
    WHERE c.enabled AND m.user_id=actor
      AND m.date>=c.window_start AND m.date<c.today
    ORDER BY m.id LIMIT 501
  ), item_rows AS MATERIALIZED (
    SELECT i.id,i.meal_id,i.calories,i.is_scheduled,i.protein,i.carbs,i.fats,i.fiber,i.nutrition_revision,
      CASE WHEN i.nutrition_revision IS NOT NULL THEN
        public.tdee_read_logged_nutrition_evidence_v1(i.id,NULL)->'evidence'
      ELSE NULL END AS nutrition_evidence
    FROM public.meal_items i JOIN meal_rows m ON m.id=i.meal_id
    WHERE i.is_scheduled=false
    ORDER BY i.id LIMIT 5001
  ), arrays AS MATERIALIZED (
    SELECT
      (SELECT count(*) FROM tracker_rows) AS trackers_n,
      (SELECT count(*) FROM checkin_rows) AS checkins_n,
      (SELECT count(*) FROM entry_rows) AS entries_n,
      (SELECT count(*) FROM meal_rows) AS meals_n,
      (SELECT count(*) FROM item_rows) AS items_n,
      coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM tracker_rows t),'[]'::jsonb) AS trackers,
      coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM checkin_rows t),'[]'::jsonb) AS checkins,
      coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM entry_rows t),'[]'::jsonb) AS entries,
      coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM meal_rows t),'[]'::jsonb) AS meals,
      coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM item_rows t),'[]'::jsonb) AS items
  ), payloads AS MATERIALIZED (
    SELECT c.*,a.*,
      jsonb_build_object('analysisMode','automatic-v1','ownerId',actor,'today',c.today,'timezone',c.timezone,
        'dateOfBirth',c.date_of_birth,'journeyStartDate',c.journey_start_date,
        'currentGoal',c.goal,'premium',c.premium,'settings',c.settings_record) AS context_payload,
      CASE WHEN c.enabled THEN jsonb_build_object(
        'timezone',c.timezone,'dateOfBirth',c.date_of_birth,'journeyStartDate',c.journey_start_date,
        'nutritionFieldsVersion','logged-macros-v1','nutritionEvidenceVersion','user-entered-v1','trackers',a.trackers,'trackerWeights',a.entries,'checkIns',a.checkins,'meals',a.meals,'items',a.items)
      END AS sources,
      CASE WHEN c.enabled THEN jsonb_build_object('trackers',a.trackers_n,
        'trackerWeights',a.entries_n,'checkIns',a.checkins_n,'meals',a.meals_n,'items',a.items_n)
      END AS counts
    FROM scoped c CROSS JOIN arrays a
  ), fingerprinted AS MATERIALIZED (
    SELECT p.*,encode(sha256(convert_to(p.context_payload::text,'UTF8')),'hex') AS context_fingerprint
    FROM payloads p
  )
  SELECT p.valid_zone,p.goal_count,p.trackers_n,p.checkins_n,p.entries_n,p.meals_n,p.items_n,
    jsonb_build_object('version','observed-snapshot-v1','ownerId',actor,'capturedAt',captured_at,
      'context',jsonb_build_object('analysisMode','automatic-v1','ownerId',actor,'premium',p.premium,'enabled',p.enabled,
        'reviewDay',p.review_day,'today',p.today,'nextReviewDate',p.due,'reviewDue',false,
        'currentGoal',p.goal,'proposal',NULL,'profile',jsonb_build_object('journey_start_date',p.journey_start_date),
        'fingerprint',p.context_fingerprint,'safety',jsonb_build_object('enabled',false,'eligibility','unverified')) || CASE WHEN p.premium THEN jsonb_build_object('accessValidUntil',p.access_info->'validUntil') ELSE '{}'::jsonb END,
      'sourceFingerprint',encode(sha256(convert_to(jsonb_build_object(
        'context',p.context_payload,'profileUpdatedAt',p.updated_at,'goalUpdatedAt',p.goal_updated_at,
        'sources',p.sources,'counts',p.counts)::text,'UTF8')),'hex'),
      'counts',p.counts,'sources',p.sources)
  INTO profile_ok,goal_count,tracker_count,checkin_count,entry_count,meal_count,item_count,result
  FROM fingerprinted p;

  IF NOT FOUND OR profile_ok IS DISTINCT FROM true THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='profile_unavailable';
  END IF;
  IF goal_count>1 THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='active_goal_conflict'; END IF;
  IF tracker_count>1 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='tracker_unavailable'; END IF;
  IF meal_count>500 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='meal_limit'; END IF;
  IF checkin_count>5000 OR entry_count>5000 OR item_count>5000 THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='source_limit';
  END IF;
  RETURN result;
END;
$function$;

CREATE OR REPLACE FUNCTION tdee_scheduler_private.read_observation(p_owner uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  actor uuid := p_owner;
  captured_at timestamptz := statement_timestamp();
  result jsonb;
  profile_ok boolean;
  goal_count bigint;
  tracker_count bigint;
  checkin_count bigint;
  entry_count bigint;
  meal_count bigint;
  item_count bigint;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='authentication_required';
  END IF;

  -- Do not call the old VOLATILE context helper here. All database inputs are
  -- materialized by this single query, under server-only explicit owner scope.
  WITH profile AS MATERIALIZED (
    SELECT u.id,u.timezone,u.date_of_birth,u.journey_start_date,u.updated_at,
      EXISTS(SELECT 1 FROM pg_catalog.pg_timezone_names z WHERE z.name=u.timezone) AS valid_zone
    FROM public.users u WHERE u.id=actor
  ), access_snapshot AS MATERIALIZED (
    -- Read the genuine entitlement decision once. Premium and its validity
    -- marker must describe the same proof; never manufacture a replacement TTL.
    SELECT tdee_scheduler_private.read_access(actor) AS value
  ), context_input AS MATERIALIZED (
    SELECT p.*,a.value AS access_info,
      CASE WHEN p.valid_zone THEN (captured_at AT TIME ZONE p.timezone)::date END AS today,
      true AS enabled, coalesce(s.review_day,0) AS review_day,
      s.started_on, to_jsonb(s) AS settings_record,
      coalesce((a.value->>'allowed')::boolean,false) AS premium
    FROM profile p CROSS JOIN access_snapshot a LEFT JOIN macrogoal_observed_private.settings s ON s.user_id=actor
  ), goal_rows AS MATERIALIZED (
    SELECT g.id,g.daily_calories,g.protein_g,g.carbs_g,g.fats_g,g.fiber_g,
      g.macro_preset,g.goal_type,g.loss_rate_lbs_per_week,g.updated_at
    FROM public.goals g WHERE g.user_id=actor AND g.is_active=true
    ORDER BY g.id LIMIT 2
  ), goal_data AS MATERIALIZED (
    SELECT count(*) AS n,
      CASE WHEN count(*)=1 THEN (jsonb_agg(to_jsonb(g)-'updated_at' ORDER BY g.id))->0 END AS raw_goal,
      CASE WHEN count(*)=1 THEN (jsonb_agg(to_jsonb(g.updated_at) ORDER BY g.id))->0 END AS goal_updated_at
    FROM goal_rows g
  ), goal_checked AS MATERIALIZED (
    SELECT n,goal_updated_at,
      CASE WHEN raw_goal IS NOT NULL
        AND NOT EXISTS(SELECT 1 FROM jsonb_each(raw_goal) kv
          WHERE kv.key IN ('daily_calories','protein_g','carbs_g','fats_g','fiber_g')
          AND (jsonb_typeof(kv.value) IS DISTINCT FROM 'number' OR
            CASE WHEN jsonb_typeof(kv.value)='number' THEN (kv.value::text)::numeric<0 ELSE false END))
        AND (raw_goal->>'daily_calories')::numeric>0
      THEN raw_goal ELSE NULL END AS goal
    FROM goal_data
  ), scoped AS MATERIALIZED (
    SELECT c.*,g.n AS goal_count,g.goal,g.goal_updated_at,
      c.today-29 AS window_start,
      coalesce(c.started_on,c.today)+((c.review_day-extract(dow FROM coalesce(c.started_on,c.today))::integer+7)%7) AS due
    FROM context_input c CROSS JOIN goal_checked g
  ), tracker_rows AS MATERIALIZED (
    SELECT NULL::uuid AS id, NULL::text AS unit WHERE false
  ), checkin_rows AS MATERIALIZED (
    SELECT w.id,w.date,w.weight,w.updated_at,w.created_at
    FROM public.check_ins w CROSS JOIN scoped c
    WHERE c.enabled AND w.user_id=actor AND w.weight IS NOT NULL
      AND w.date>=c.window_start AND w.date<c.today
    ORDER BY w.id LIMIT 5001
  ), entry_rows AS MATERIALIZED (
    SELECT NULL::uuid AS id, NULL::uuid AS tracker_id, NULL::date AS date,
      NULL::numeric AS value, NULL::timestamptz AS created_at WHERE false
  ), meal_rows AS MATERIALIZED (
    SELECT m.id,m.date,m.meal_type FROM public.meals m CROSS JOIN scoped c
    WHERE c.enabled AND m.user_id=actor
      AND m.date>=c.window_start AND m.date<c.today
    ORDER BY m.id LIMIT 501
  ), item_rows AS MATERIALIZED (
    SELECT i.id,i.meal_id,i.calories,i.is_scheduled,i.protein,i.carbs,i.fats,i.fiber,i.nutrition_revision,
      CASE WHEN i.nutrition_revision IS NOT NULL THEN
        tdee_scheduler_private.read_item_evidence(actor,i.id)->'evidence'
      ELSE NULL END AS nutrition_evidence
    FROM public.meal_items i JOIN meal_rows m ON m.id=i.meal_id
    WHERE i.is_scheduled=false
    ORDER BY i.id LIMIT 5001
  ), arrays AS MATERIALIZED (
    SELECT
      (SELECT count(*) FROM tracker_rows) AS trackers_n,
      (SELECT count(*) FROM checkin_rows) AS checkins_n,
      (SELECT count(*) FROM entry_rows) AS entries_n,
      (SELECT count(*) FROM meal_rows) AS meals_n,
      (SELECT count(*) FROM item_rows) AS items_n,
      coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM tracker_rows t),'[]'::jsonb) AS trackers,
      coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM checkin_rows t),'[]'::jsonb) AS checkins,
      coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM entry_rows t),'[]'::jsonb) AS entries,
      coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM meal_rows t),'[]'::jsonb) AS meals,
      coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM item_rows t),'[]'::jsonb) AS items
  ), payloads AS MATERIALIZED (
    SELECT c.*,a.*,
      jsonb_build_object('analysisMode','automatic-v1','ownerId',actor,'today',c.today,'timezone',c.timezone,
        'dateOfBirth',c.date_of_birth,'journeyStartDate',c.journey_start_date,
        'currentGoal',c.goal,'premium',c.premium,'settings',c.settings_record) AS context_payload,
      CASE WHEN c.enabled THEN jsonb_build_object(
        'timezone',c.timezone,'dateOfBirth',c.date_of_birth,'journeyStartDate',c.journey_start_date,
        'nutritionFieldsVersion','logged-macros-v1','nutritionEvidenceVersion','user-entered-v1','trackers',a.trackers,'trackerWeights',a.entries,'checkIns',a.checkins,'meals',a.meals,'items',a.items)
      END AS sources,
      CASE WHEN c.enabled THEN jsonb_build_object('trackers',a.trackers_n,
        'trackerWeights',a.entries_n,'checkIns',a.checkins_n,'meals',a.meals_n,'items',a.items_n)
      END AS counts
    FROM scoped c CROSS JOIN arrays a
  ), fingerprinted AS MATERIALIZED (
    SELECT p.*,encode(sha256(convert_to(p.context_payload::text,'UTF8')),'hex') AS context_fingerprint
    FROM payloads p
  )
  SELECT p.valid_zone,p.goal_count,p.trackers_n,p.checkins_n,p.entries_n,p.meals_n,p.items_n,
    jsonb_build_object('version','observed-snapshot-v1','ownerId',actor,'capturedAt',captured_at,
      'context',jsonb_build_object('analysisMode','automatic-v1','ownerId',actor,'premium',p.premium,'enabled',p.enabled,
        'reviewDay',p.review_day,'today',p.today,'nextReviewDate',p.due,'reviewDue',false,
        'currentGoal',p.goal,'proposal',NULL,'profile',jsonb_build_object('journey_start_date',p.journey_start_date),
        'fingerprint',p.context_fingerprint,'safety',jsonb_build_object('enabled',false,'eligibility','unverified')) ||
        CASE WHEN p.premium
          THEN jsonb_build_object('accessValidUntil',p.access_info->'validUntil')
          ELSE '{}'::jsonb END,
      'sourceFingerprint',encode(sha256(convert_to(jsonb_build_object(
        'context',p.context_payload,'profileUpdatedAt',p.updated_at,'goalUpdatedAt',p.goal_updated_at,
        'sources',p.sources,'counts',p.counts)::text,'UTF8')),'hex'),
      'counts',p.counts,'sources',p.sources)
  INTO profile_ok,goal_count,tracker_count,checkin_count,entry_count,meal_count,item_count,result
  FROM fingerprinted p;

  IF NOT FOUND OR profile_ok IS DISTINCT FROM true THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='profile_unavailable';
  END IF;
  IF goal_count>1 THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='active_goal_conflict'; END IF;
  IF tracker_count>1 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='tracker_unavailable'; END IF;
  IF meal_count>500 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='meal_limit'; END IF;
  IF checkin_count>5000 OR entry_count>5000 OR item_count>5000 THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='source_limit';
  END IF;
  RETURN result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.observed_get_tdee_snapshot_v1()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  actor uuid := auth.uid();
  captured_at timestamptz := statement_timestamp();
  result jsonb;
  profile_ok boolean;
  goal_count bigint;
  tracker_count bigint;
  checkin_count bigint;
  entry_count bigint;
  meal_count bigint;
  item_count bigint;
BEGIN
  IF actor IS NULL OR coalesce((auth.jwt()->>'is_anonymous')::boolean,false) THEN
    RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='authentication_required';
  END IF;

  -- Do not call the old VOLATILE context helper here. All database inputs are
  -- materialized by this single query, under caller RLS and explicit owner scope.
  WITH profile AS MATERIALIZED (
    SELECT u.id,u.timezone,u.date_of_birth,u.journey_start_date,u.updated_at,
      EXISTS(SELECT 1 FROM pg_catalog.pg_timezone_names z WHERE z.name=u.timezone) AS valid_zone
    FROM public.users u WHERE u.id=actor
  ), access_snapshot AS MATERIALIZED (
    SELECT macrogoal_observed_private.finite_access(actor) AS value
  ), context_input AS MATERIALIZED (
    SELECT p.*,a.value AS access_info,
      CASE WHEN p.valid_zone THEN (captured_at AT TIME ZONE p.timezone)::date END AS today,
      coalesce(s.enabled,false) AS enabled, coalesce(s.review_day,0) AS review_day,
      s.started_on, to_jsonb(s) AS settings_record,
      coalesce((a.value->>'allowed')::boolean,false) AS premium
    FROM profile p CROSS JOIN access_snapshot a LEFT JOIN macrogoal_observed_private.settings s ON s.user_id=actor
  ), goal_rows AS MATERIALIZED (
    SELECT g.id,g.daily_calories,g.protein_g,g.carbs_g,g.fats_g,g.fiber_g,
      g.macro_preset,g.goal_type,g.loss_rate_lbs_per_week,g.updated_at
    FROM public.goals g WHERE g.user_id=actor AND g.is_active=true
    ORDER BY g.id LIMIT 2
  ), goal_data AS MATERIALIZED (
    SELECT count(*) AS n,
      CASE WHEN count(*)=1 THEN (jsonb_agg(to_jsonb(g)-'updated_at' ORDER BY g.id))->0 END AS raw_goal,
      CASE WHEN count(*)=1 THEN (jsonb_agg(to_jsonb(g.updated_at) ORDER BY g.id))->0 END AS goal_updated_at
    FROM goal_rows g
  ), goal_checked AS MATERIALIZED (
    SELECT n,goal_updated_at,
      CASE WHEN raw_goal IS NOT NULL
        AND NOT EXISTS(SELECT 1 FROM jsonb_each(raw_goal) kv
          WHERE kv.key IN ('daily_calories','protein_g','carbs_g','fats_g','fiber_g')
          AND (jsonb_typeof(kv.value) IS DISTINCT FROM 'number' OR
            CASE WHEN jsonb_typeof(kv.value)='number' THEN (kv.value::text)::numeric<0 ELSE false END))
        AND (raw_goal->>'daily_calories')::numeric>0
      THEN raw_goal ELSE NULL END AS goal
    FROM goal_data
  ), scoped AS MATERIALIZED (
    SELECT c.*,g.n AS goal_count,g.goal,g.goal_updated_at,
      c.today-29 AS window_start,
      coalesce(c.started_on,c.today)+((c.review_day-extract(dow FROM coalesce(c.started_on,c.today))::integer+7)%7) AS due
    FROM context_input c CROSS JOIN goal_checked g
  ), tracker_rows AS MATERIALIZED (
    SELECT NULL::uuid AS id, NULL::text AS unit WHERE false
  ), checkin_rows AS MATERIALIZED (
    SELECT w.id,w.date,w.weight,w.updated_at,w.created_at
    FROM public.check_ins w CROSS JOIN scoped c
    WHERE c.premium AND c.enabled AND w.user_id=actor AND w.weight IS NOT NULL
      AND w.date>=c.window_start AND w.date<c.today
    ORDER BY w.id LIMIT 5001
  ), entry_rows AS MATERIALIZED (
    SELECT NULL::uuid AS id, NULL::uuid AS tracker_id, NULL::date AS date,
      NULL::numeric AS value, NULL::timestamptz AS created_at WHERE false
  ), meal_rows AS MATERIALIZED (
    SELECT m.id,m.date,m.meal_type FROM public.meals m CROSS JOIN scoped c
    WHERE c.premium AND c.enabled AND m.user_id=actor
      AND m.date>=c.window_start AND m.date<c.today
    ORDER BY m.id LIMIT 501
  ), item_rows AS MATERIALIZED (
    SELECT i.id,i.meal_id,i.calories,i.is_scheduled,i.protein,i.carbs,i.fats,i.fiber,i.nutrition_revision,
      CASE WHEN i.nutrition_revision IS NOT NULL THEN
        public.tdee_read_logged_nutrition_evidence_v1(i.id,NULL)->'evidence'
      ELSE NULL END AS nutrition_evidence
    FROM public.meal_items i JOIN meal_rows m ON m.id=i.meal_id
    WHERE i.is_scheduled=false
    ORDER BY i.id LIMIT 5001
  ), arrays AS MATERIALIZED (
    SELECT
      (SELECT count(*) FROM tracker_rows) AS trackers_n,
      (SELECT count(*) FROM checkin_rows) AS checkins_n,
      (SELECT count(*) FROM entry_rows) AS entries_n,
      (SELECT count(*) FROM meal_rows) AS meals_n,
      (SELECT count(*) FROM item_rows) AS items_n,
      coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM tracker_rows t),'[]'::jsonb) AS trackers,
      coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM checkin_rows t),'[]'::jsonb) AS checkins,
      coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM entry_rows t),'[]'::jsonb) AS entries,
      coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM meal_rows t),'[]'::jsonb) AS meals,
      coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM item_rows t),'[]'::jsonb) AS items
  ), payloads AS MATERIALIZED (
    SELECT c.*,a.*,
      jsonb_build_object('ownerId',actor,'today',c.today,'timezone',c.timezone,
        'dateOfBirth',c.date_of_birth,'journeyStartDate',c.journey_start_date,
        'currentGoal',c.goal,'premium',c.premium,'settings',c.settings_record) AS context_payload,
      CASE WHEN c.premium AND c.enabled THEN jsonb_build_object(
        'timezone',c.timezone,'dateOfBirth',c.date_of_birth,'journeyStartDate',c.journey_start_date,
        'nutritionFieldsVersion','logged-macros-v1','nutritionEvidenceVersion','user-entered-v1','trackers',a.trackers,'trackerWeights',a.entries,'checkIns',a.checkins,'meals',a.meals,'items',a.items)
      END AS sources,
      CASE WHEN c.premium AND c.enabled THEN jsonb_build_object('trackers',a.trackers_n,
        'trackerWeights',a.entries_n,'checkIns',a.checkins_n,'meals',a.meals_n,'items',a.items_n)
      END AS counts
    FROM scoped c CROSS JOIN arrays a
  ), fingerprinted AS MATERIALIZED (
    SELECT p.*,encode(sha256(convert_to(p.context_payload::text,'UTF8')),'hex') AS context_fingerprint
    FROM payloads p
  )
  SELECT p.valid_zone,p.goal_count,p.trackers_n,p.checkins_n,p.entries_n,p.meals_n,p.items_n,
    jsonb_build_object('version','observed-snapshot-v1','ownerId',actor,'capturedAt',captured_at,
      'context',jsonb_build_object('ownerId',actor,'premium',p.premium,'enabled',p.enabled,
        'reviewDay',p.review_day,'today',p.today,'nextReviewDate',p.due,'reviewDue',false,
        'currentGoal',p.goal,'proposal',NULL,'profile',jsonb_build_object('journey_start_date',p.journey_start_date),
        'fingerprint',p.context_fingerprint,'safety',jsonb_build_object('enabled',false,'eligibility','unverified')) || CASE WHEN p.premium THEN jsonb_build_object('accessValidUntil',p.access_info->'validUntil') ELSE '{}'::jsonb END,
      'sourceFingerprint',encode(sha256(convert_to(jsonb_build_object(
        'context',p.context_payload,'profileUpdatedAt',p.updated_at,'goalUpdatedAt',p.goal_updated_at,
        'sources',p.sources,'counts',p.counts)::text,'UTF8')),'hex'),
      'counts',p.counts,'sources',p.sources)
  INTO profile_ok,goal_count,tracker_count,checkin_count,entry_count,meal_count,item_count,result
  FROM fingerprinted p;

  IF NOT FOUND OR profile_ok IS DISTINCT FROM true THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='profile_unavailable';
  END IF;
  IF goal_count>1 THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='active_goal_conflict'; END IF;
  IF tracker_count>1 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='tracker_unavailable'; END IF;
  IF meal_count>500 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='meal_limit'; END IF;
  IF checkin_count>5000 OR entry_count>5000 OR item_count>5000 THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='source_limit';
  END IF;
  RETURN result;
END;
$function$;
