-- Review and test locally before applying as a tracked migration. No production rollout here.
BEGIN;
CREATE TABLE public.future_self_pilot_members (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE REFERENCES public.users(id) ON DELETE CASCADE
);
CREATE TABLE public.future_self_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE REFERENCES public.users(id) ON DELETE CASCADE,
  requested_at timestamptz NOT NULL DEFAULT now(),
  free_preview boolean NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','success','failed'))
);
CREATE INDEX future_self_attempts_owner ON public.future_self_attempts(user_id, requested_at DESC);
CREATE TABLE public.future_self_budget (
  singleton boolean PRIMARY KEY CHECK(singleton),
  reserved integer NOT NULL DEFAULT 0 CHECK(reserved BETWEEN 0 AND 100)
);
INSERT INTO public.future_self_budget(singleton) VALUES(true);
CREATE TABLE public.future_self_previews (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE REFERENCES public.users(id) ON DELETE CASCADE,
  source_photo_id uuid NOT NULL REFERENCES public.check_in_photos(id) ON DELETE CASCADE,
  source_kg numeric NOT NULL CHECK(source_kg BETWEEN 20 AND 500),
  target_kg numeric NOT NULL CHECK(target_kg BETWEEN 20 AND 500 AND target_kg < source_kg),
  change_pct integer NOT NULL CHECK(change_pct BETWEEN 1 AND 30),
  prompt_revision integer NOT NULL CHECK(prompt_revision>0),
  image text NOT NULL CHECK(octet_length(image) BETWEEN 32 AND 5242880),
  generated_at timestamptz NOT NULL DEFAULT now()
);
-- Private moderation signals only. No user photo, output, weight or free-form payload.
CREATE TABLE public.future_self_reports (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE REFERENCES public.users(id) ON DELETE CASCADE,
  preview_generated_at timestamptz NOT NULL,
  reason text NOT NULL CHECK(reason IN ('inappropriate','inaccurate','other')),
  reported_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id,preview_generated_at)
);
ALTER TABLE public.future_self_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.future_self_reports FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.future_self_reports TO service_role;
ALTER TABLE public.future_self_pilot_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.future_self_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.future_self_budget ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.future_self_previews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.future_self_pilot_members,public.future_self_attempts,public.future_self_budget,public.future_self_previews FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.future_self_pilot_members,public.future_self_attempts,public.future_self_budget,public.future_self_previews TO service_role;
-- All read and write paths use the same paid-access rule. Never trust the client or sandbox.
CREATE FUNCTION public.future_self_has_premium(p_owner uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
  SELECT EXISTS(
    SELECT 1 FROM public.subscriptions
    WHERE user_id=p_owner AND environment='PRODUCTION' AND status='active' AND expiration_at>now()
      AND entitlement_ids && ARRAY['pro','Macrogoal Pro','macrogoal_pro','premium']::text[]
  );
$$;
CREATE FUNCTION public.future_self_access(p_owner uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
  SELECT jsonb_build_object('free_used',used,'requires_premium',used AND NOT public.future_self_has_premium(p_owner))
  FROM (SELECT EXISTS(SELECT 1 FROM public.future_self_attempts WHERE user_id=p_owner AND status='success') AS used) s;
$$;
CREATE FUNCTION public.future_self_reserve(p_owner uuid,p_photo uuid,p_change_pct integer,p_prompt_revision integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE new_id uuid; first_done boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('future-self:'||p_owner::text,0));
  IF NOT EXISTS(SELECT 1 FROM public.future_self_pilot_members WHERE user_id=p_owner) THEN
    RETURN jsonb_build_object('code','disabled');
  END IF;
  IF EXISTS(SELECT 1 FROM public.future_self_attempts WHERE user_id=p_owner AND status='pending' AND requested_at > now()-interval '3 minutes') THEN
    RETURN jsonb_build_object('code','busy');
  END IF;
  -- Reusing the saved result costs nothing and must never open a paywall.
  IF EXISTS(SELECT 1 FROM public.future_self_previews WHERE user_id=p_owner AND source_photo_id=p_photo
            AND change_pct=p_change_pct AND prompt_revision=p_prompt_revision) THEN
    RETURN jsonb_build_object('code','already_current');
  END IF;
  SELECT EXISTS(SELECT 1 FROM public.future_self_attempts WHERE user_id=p_owner AND status='success') INTO first_done;
  IF first_done THEN
    IF NOT public.future_self_has_premium(p_owner) THEN RETURN jsonb_build_object('code','premium'); END IF;
    IF (SELECT count(*) FROM public.future_self_attempts WHERE user_id=p_owner AND status='success' AND NOT free_preview AND requested_at>now()-interval '30 days')>=2 THEN
      RETURN jsonb_build_object('code','monthly_limit');
    END IF;
  END IF;
  IF (SELECT count(*) FROM public.future_self_attempts WHERE user_id=p_owner AND requested_at>now()-interval '24 hours')>=3 THEN
    RETURN jsonb_build_object('code','rate_limit');
  END IF;
  UPDATE public.future_self_budget SET reserved=reserved+1 WHERE singleton AND reserved<100;
  IF NOT FOUND THEN RETURN jsonb_build_object('code','pilot_limit'); END IF;
  INSERT INTO public.future_self_attempts(user_id,free_preview) VALUES(p_owner,NOT first_done) RETURNING id INTO new_id;
  RETURN jsonb_build_object('id',new_id,'free_preview',NOT first_done);
END;
$$;
CREATE FUNCTION public.future_self_finish(p_owner uuid,p_request uuid,p_photo uuid,p_source numeric,p_target numeric,p_image text,p_change_pct integer,p_prompt_revision integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $
DECLARE delivered_at timestamptz;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('future-self:'||p_owner::text,0));
  UPDATE public.future_self_attempts SET status='success'
    WHERE id=p_request AND user_id=p_owner AND status='pending' AND requested_at>now()-interval '3 minutes';
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.check_in_photos p JOIN public.check_ins c ON c.id=p.check_in_id
    JOIN public.users u ON u.id=p_owner
    WHERE p.id=p_photo AND p.user_id=p_owner AND c.user_id=p_owner
    AND c.weight=p_source AND u.goal_weight=p_target
    FOR KEY SHARE OF p;
  IF NOT FOUND THEN RAISE EXCEPTION 'preview_source_changed'; END IF;
  INSERT INTO public.future_self_previews(user_id,source_photo_id,source_kg,target_kg,image,change_pct,prompt_revision)
    VALUES(p_owner,p_photo,p_source,p_target,p_image,p_change_pct,p_prompt_revision)
    ON CONFLICT(user_id) DO UPDATE SET source_photo_id=excluded.source_photo_id,source_kg=excluded.source_kg,
      target_kg=excluded.target_kg,image=excluded.image,change_pct=excluded.change_pct,prompt_revision=excluded.prompt_revision,generated_at=now()
    RETURNING generated_at INTO delivered_at;
  RETURN jsonb_build_object('generated_at',delivered_at,'free_used',true,'requires_premium',NOT public.future_self_has_premium(p_owner));
END;
$$;
CREATE FUNCTION public.future_self_report(p_owner uuid,p_generated_at timestamptz,p_reason text) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $
BEGIN
  IF p_reason IS NULL OR p_reason NOT IN ('inappropriate','inaccurate','other') THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('future-self:'||p_owner::text,0));
  INSERT INTO public.future_self_reports AS existing(user_id,preview_generated_at,reason)
    SELECT user_id, generated_at, p_reason FROM public.future_self_previews
    WHERE user_id=p_owner AND generated_at=p_generated_at
    ON CONFLICT (user_id,preview_generated_at) DO UPDATE SET reason=excluded.reason
    WHERE existing.reason<>'inappropriate' AND excluded.reason='inappropriate';
  RETURN EXISTS(SELECT 1 FROM public.future_self_reports WHERE user_id=p_owner AND preview_generated_at=p_generated_at);
END;
$;
CREATE FUNCTION public.future_self_remove(p_owner uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('future-self:'||p_owner::text,0));
  UPDATE public.future_self_attempts SET status='failed' WHERE user_id=p_owner AND status='pending';
  DELETE FROM public.future_self_previews WHERE user_id=p_owner;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.future_self_has_premium(uuid),public.future_self_access(uuid),public.future_self_reserve(uuid,uuid,integer,integer),public.future_self_finish(uuid,uuid,uuid,numeric,numeric,text,integer,integer),public.future_self_remove(uuid),public.future_self_report(uuid,timestamptz,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.future_self_has_premium(uuid),public.future_self_access(uuid),public.future_self_reserve(uuid,uuid,integer,integer),public.future_self_finish(uuid,uuid,uuid,numeric,numeric,text,integer,integer),public.future_self_remove(uuid),public.future_self_report(uuid,timestamptz,text) TO service_role;
COMMIT;
