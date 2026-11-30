BEGIN;
DO $test$
DECLARE
  ids uuid[];
  owner uuid;
  other_owner uuid;
  tracker uuid;
  prior jsonb;
  next jsonb;
  observed jsonb;
  server_snapshot jsonb;
  canonical_only boolean := true;
BEGIN
  SELECT array_agg(id ORDER BY id) INTO ids FROM auth.users
  WHERE raw_user_meta_data->>'qa_scanner_account_parity'='true' AND email LIKE '%@example.net';
  IF cardinality(ids) IS DISTINCT FROM 2 OR EXISTS (SELECT 1 FROM public.users WHERE id=ANY(ids))
    OR EXISTS (SELECT 1 FROM public.check_ins WHERE user_id=ANY(ids))
    OR EXISTS (SELECT 1 FROM public.tracker_entries WHERE user_id=ANY(ids))
    OR EXISTS (SELECT 1 FROM macrogoal_observed_private.settings WHERE user_id=ANY(ids)) THEN
    RAISE EXCEPTION 'Isolated fixture unavailable';
  END IF;
  owner := ids[1]; other_owner := ids[2];
  INSERT INTO public.users(id,timezone,date_of_birth,journey_start_date) VALUES
    (owner,'UTC','1990-01-01',current_date-60),(other_owner,'UTC','1990-01-01',current_date-60);
  INSERT INTO macrogoal_observed_private.settings(user_id,enabled,review_day,started_on)
    VALUES (owner,true,2,current_date-60);
  INSERT INTO public.trackers(user_id,name,unit,is_default,tracker_type)
    VALUES(owner,'weight','lb',true,'numeric') RETURNING id INTO tracker;
  INSERT INTO public.check_ins (user_id,date,weight) VALUES
    (owner,current_date-6,80),(owner,current_date-1,79.25),(owner,current_date+1,1),(other_owner,current_date-1,300);
  INSERT INTO public.tracker_entries (user_id,tracker_id,date,value)
    VALUES (owner,tracker,current_date-6,100),(owner,tracker,current_date-5,105);
  PERFORM set_config('request.jwt.claim.sub',owner::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',owner,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;
  prior := public.automatic_get_tdee_snapshot_v1();
  observed := public.observed_get_tdee_snapshot_v1();
  IF prior->>'ownerId' IS DISTINCT FROM owner::text OR (prior#>>'{counts,checkIns}')::int IS DISTINCT FROM 2
    OR (prior#>>'{counts,trackerWeights}')::int IS DISTINCT FROM (CASE WHEN canonical_only THEN 0 ELSE 2 END)
    OR NOT (prior#>'{sources,checkIns}' @> '[{"weight":79.25},{"weight":80}]'::jsonb)
    OR prior#>'{context,proposal}' IS DISTINCT FROM 'null'::jsonb
    OR observed#>'{sources}' IS DISTINCT FROM 'null'::jsonb
  THEN RAISE EXCEPTION 'Review, free access or owner/date contract mismatch'; END IF;
  UPDATE public.tracker_entries SET value=110 WHERE tracker_id=tracker AND user_id=owner;
  next := public.automatic_get_tdee_snapshot_v1();
  IF (prior->>'sourceFingerprint'=next->>'sourceFingerprint') IS DISTINCT FROM canonical_only
    THEN RAISE EXCEPTION 'Legacy source digest behavior unexpected'; END IF;
  UPDATE public.check_ins SET weight=82 WHERE user_id=owner AND date=current_date-1;
  IF public.automatic_get_tdee_snapshot_v1()->>'sourceFingerprint'=next->>'sourceFingerprint'
    THEN RAISE EXCEPTION 'Canonical update did not change source digest'; END IF;
  RESET ROLE;
  server_snapshot := tdee_scheduler_private.read_observation(owner);
  IF (server_snapshot#>>'{counts,checkIns}')::int IS DISTINCT FROM 2
    OR (server_snapshot#>>'{counts,trackerWeights}')::int IS DISTINCT FROM (CASE WHEN canonical_only THEN 0 ELSE 2 END)
    OR NOT (server_snapshot#>'{sources,checkIns}' @> '[{"weight":82}]'::jsonb)
    THEN RAISE EXCEPTION 'Scheduler contract mismatch'; END IF;
  RESET ROLE;
END
$test$;
ROLLBACK;
SELECT 'pass' AS owner_date_weight_digest_contract, NOT EXISTS (
  SELECT 1 FROM public.users p JOIN auth.users a USING (id)
  WHERE a.raw_user_meta_data->>'qa_scanner_account_parity'='true' AND a.email LIKE '%@example.net'
) AS profiles_rolled_back;
