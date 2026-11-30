-- Production-safe smoke test: reserved synthetic accounts only, all rows rolled back.
BEGIN;
DO $$
DECLARE
  ids uuid[];
  actor uuid;
  other_actor uuid;
  source_id uuid;
  target_id uuid;
  created_id uuid;
  d1 date := '2097-05-01';
  d2 date := '2097-05-02';
  d3 date := '2097-05-03';
BEGIN
  SELECT array_agg(id ORDER BY id) INTO ids FROM auth.users
    WHERE raw_user_meta_data->>'qa_scanner_account_parity'='true' AND email LIKE '%@example.net';
  IF array_length(ids,1) IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'Expected two isolated QA accounts';
  END IF;
  actor := ids[1];
  other_actor := ids[2];
  IF EXISTS (SELECT 1 FROM public.check_ins WHERE user_id=ANY(ids) AND date IN (d1,d2,d3)) THEN
    RAISE EXCEPTION 'QA dates occupied; refusing test';
  END IF;

  INSERT INTO public.check_ins (user_id,date,weight,steps,went_to_gym,notes,photo_url,measurements,steps_goal)
    VALUES (actor,d1,77.125,0,TRUE,'synthetic source','test-photo', '{"waist":1}',8000) RETURNING id INTO source_id;
  INSERT INTO public.check_ins (user_id,date,steps,went_to_gym,notes,steps_goal)
    VALUES (actor,d2,12,FALSE,'synthetic destination',12000) RETURNING id INTO target_id;

  PERFORM set_config('request.jwt.claim.sub',other_actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',other_actor,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.move_checkin_metric_v1(actor,source_id,d1,d2,'weight');
    RAISE EXCEPTION 'Switched account was not rejected';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.move_checkin_metric_v1(other_actor,source_id,d1,d2,'weight');
    RAISE EXCEPTION 'Foreign row was not rejected';
  EXCEPTION WHEN no_data_found THEN NULL;
  END;

  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  IF public.move_checkin_metric_v1(actor,source_id,d1,d2,'weight') IS DISTINCT FROM target_id THEN
    RAISE EXCEPTION 'Weight did not merge into destination day';
  END IF;
  BEGIN
    PERFORM public.move_checkin_metric_v1(actor,source_id,d1,d2,'steps');
    RAISE EXCEPTION 'Occupied destination accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  IF NOT EXISTS (SELECT 1 FROM public.check_ins WHERE id=source_id AND weight IS NULL AND steps=0
     AND went_to_gym AND notes='synthetic source' AND photo_url='test-photo' AND measurements='{"waist":1}' AND steps_goal=8000)
     OR NOT EXISTS (SELECT 1 FROM public.check_ins WHERE id=target_id AND weight=77.125 AND steps=12
     AND NOT went_to_gym AND notes='synthetic destination' AND steps_goal=12000) THEN
    RAISE EXCEPTION 'Move did not preserve independent fields';
  END IF;
  IF public.move_checkin_metric_v1(actor,source_id,d1,d2,'gym') IS DISTINCT FROM target_id THEN
    RAISE EXCEPTION 'Workout did not move';
  END IF;
  created_id := public.move_checkin_metric_v1(actor,source_id,d1,d3,'steps');
  IF NOT EXISTS (SELECT 1 FROM public.check_ins WHERE id=created_id AND date=d3 AND steps=0)
     OR NOT EXISTS (SELECT 1 FROM public.check_ins WHERE id=source_id AND NOT went_to_gym AND steps IS NULL)
     OR NOT EXISTS (SELECT 1 FROM public.check_ins WHERE id=target_id AND went_to_gym AND steps=12) THEN
    RAISE EXCEPTION 'Workout/zero or source clearing incorrect';
  END IF;
  RESET ROLE;
END;
$$;
ROLLBACK;
SELECT 'pass' AS authenticated_move_and_account_isolation,
       NOT EXISTS (SELECT 1 FROM public.check_ins WHERE date IN ('2097-05-01','2097-05-02','2097-05-03')
          AND user_id IN (SELECT id FROM auth.users WHERE raw_user_meta_data->>'qa_scanner_account_parity'='true' AND email LIKE '%@example.net'))
          AS fixtures_rolled_back;
