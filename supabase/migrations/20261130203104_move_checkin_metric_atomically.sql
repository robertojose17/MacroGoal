-- Move just one measurement. Notes, photo links, goals and measurements stay on their original day.
CREATE FUNCTION public.move_checkin_metric_v1(
  p_owner uuid, p_id uuid, p_from date, p_to date, p_kind text, p_value numeric DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  actor uuid := auth.uid();
  source_row public.check_ins%ROWTYPE;
  target_id uuid;
  target_value numeric;
BEGIN
  IF actor IS NULL OR actor IS DISTINCT FROM p_owner THEN
    RAISE EXCEPTION 'checkin_account_changed' USING ERRCODE = '42501';
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('weight','gym','steps') OR p_id IS NULL
      OR p_from IS NULL OR p_to IS NULL OR p_from = p_to THEN
    RAISE EXCEPTION 'checkin_invalid_move' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO source_row FROM public.check_ins
    WHERE id = p_id AND user_id = actor AND date = p_from FOR UPDATE;
  IF NOT FOUND OR
      (p_kind = 'weight' AND (source_row.weight IS NULL OR source_row.weight <= 0)) OR
      (p_kind = 'steps' AND source_row.steps IS NULL) OR
      (p_kind = 'gym' AND source_row.went_to_gym IS DISTINCT FROM TRUE) THEN
    RAISE EXCEPTION 'checkin_source_changed' USING ERRCODE = 'P0002';
  END IF;

  IF p_kind = 'weight' THEN
    target_value := COALESCE(p_value, source_row.weight);
    IF target_value::text IN ('NaN','Infinity','-Infinity') OR target_value <= 0 THEN
      RAISE EXCEPTION 'checkin_invalid_weight' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.check_ins AS destination (user_id, date, weight)
    VALUES (actor, p_to, target_value)
    ON CONFLICT (user_id,date) DO UPDATE SET weight = EXCLUDED.weight, updated_at = now()
      WHERE destination.weight IS NULL
    RETURNING id INTO target_id;
  ELSIF p_kind = 'steps' THEN
    target_value := COALESCE(p_value, source_row.steps);
    IF target_value::text IN ('NaN','Infinity','-Infinity') OR target_value NOT BETWEEN 0 AND 50000
        OR target_value <> trunc(target_value) THEN
      RAISE EXCEPTION 'checkin_invalid_steps' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.check_ins AS destination (user_id, date, steps)
    VALUES (actor, p_to, target_value::integer)
    ON CONFLICT (user_id,date) DO UPDATE SET steps = EXCLUDED.steps, updated_at = now()
      WHERE destination.steps IS NULL
    RETURNING id INTO target_id;
  ELSE
    IF p_value IS NOT NULL AND p_value <> 1 THEN
      RAISE EXCEPTION 'checkin_invalid_gym' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.check_ins AS destination (user_id, date, went_to_gym)
    VALUES (actor, p_to, true)
    ON CONFLICT (user_id,date) DO UPDATE SET went_to_gym = TRUE, updated_at = now()
      WHERE destination.went_to_gym IS DISTINCT FROM TRUE
    RETURNING id INTO target_id;
  END IF;

  IF target_id IS NULL THEN
    RAISE EXCEPTION 'checkin_date_conflict' USING ERRCODE = '23505';
  END IF;

  UPDATE public.check_ins SET
    weight = CASE WHEN p_kind = 'weight' THEN NULL ELSE weight END,
    steps = CASE WHEN p_kind = 'steps' THEN NULL ELSE steps END,
    went_to_gym = CASE WHEN p_kind = 'gym' THEN FALSE ELSE went_to_gym END,
    updated_at = now()
  WHERE id = p_id AND user_id = actor AND date = p_from;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'checkin_source_changed' USING ERRCODE = 'P0002';
  END IF;
  RETURN target_id;
END;
$$;
REVOKE ALL ON FUNCTION public.move_checkin_metric_v1(uuid,uuid,date,date,text,numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.move_checkin_metric_v1(uuid,uuid,date,date,text,numeric) TO authenticated;
