-- Reviewed rollout candidate; not in the automatic migrations directory.
-- All gates default closed. Never use client score, claimed product, or diary timestamps
-- as reward/payment authority. No store calls or cron installation here.
BEGIN;
CREATE SCHEMA IF NOT EXISTS rewards_private;
REVOKE ALL ON SCHEMA rewards_private FROM PUBLIC, anon, authenticated;
CREATE TABLE rewards_private.program (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  enrollment_enabled boolean NOT NULL DEFAULT false,
  capture_enabled boolean NOT NULL DEFAULT false,
  marketing_enabled boolean NOT NULL DEFAULT false,
  billing_enabled boolean NOT NULL DEFAULT false
);
INSERT INTO rewards_private.program(singleton) VALUES(true);
CREATE TABLE rewards_private.products (
  store text NOT NULL CHECK(store IN ('ios','android')),
  product_id text NOT NULL,
  -- Exact monthly base plan IDs are verified before being inserted.
  ready boolean NOT NULL DEFAULT false,
  PRIMARY KEY(store,product_id)
);
CREATE TABLE rewards_private.pilot_members (
  owner uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  treatment boolean NOT NULL,
  assigned_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
CREATE TABLE rewards_private.cycles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  store text NOT NULL,
  product_id text NOT NULL,
  lineage_hash text NOT NULL CHECK(length(lineage_hash)=64),
  cycle_start timestamptz NOT NULL,
  cycle_end timestamptz NOT NULL CHECK(cycle_end>cycle_start AND cycle_end<=cycle_start+interval '32 days'),
  billing_at timestamptz NOT NULL,
  timezone text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','closed','cancelled')),
  FOREIGN KEY(store,product_id) REFERENCES rewards_private.products(store,product_id),
  UNIQUE(store,lineage_hash,cycle_start),
  UNIQUE(owner,cycle_start)
);
CREATE UNIQUE INDEX one_open_cycle_per_owner ON rewards_private.cycles(owner) WHERE status='active';
CREATE TABLE rewards_private.days (
  cycle_id uuid NOT NULL REFERENCES rewards_private.cycles(id) ON DELETE CASCADE,
  day date NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK(ends_at>starts_at),
  target_calories double precision NOT NULL CHECK(target_calories>0 AND target_calories<'Infinity'::float8),
  target_protein double precision NOT NULL CHECK(target_protein>0 AND target_protein<'Infinity'::float8),
  captured_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  closed_at timestamptz,
  score double precision CHECK(score>=0 AND score<=100),
  PRIMARY KEY(cycle_id,day)
);
-- The private server ledger contains only eligible confirmed item amounts; no names/photos.
CREATE TABLE rewards_private.entries (
  cycle_id uuid NOT NULL,
  day date NOT NULL,
  item_id uuid NOT NULL,
  meal_id uuid NOT NULL,
  confirmed_at timestamptz NOT NULL,
  calories double precision NOT NULL CHECK(calories>=0 AND calories<'Infinity'::float8),
  protein double precision NOT NULL CHECK(protein>=0 AND protein<'Infinity'::float8),
  active boolean NOT NULL DEFAULT true,
  PRIMARY KEY(cycle_id,day,item_id),
  FOREIGN KEY(cycle_id,day) REFERENCES rewards_private.days(cycle_id,day) ON DELETE CASCADE
);
CREATE INDEX reward_entries_item ON rewards_private.entries(item_id);
CREATE TABLE rewards_private.earned (
  cycle_id uuid PRIMARY KEY REFERENCES rewards_private.cycles(id) ON DELETE CASCADE,
  earned_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  state text NOT NULL DEFAULT 'earned' CHECK(state IN ('earned','awaiting_apple','processing','confirmed','review')),
  expected_old_expiry timestamptz,
  expected_etag_hash text CHECK(expected_etag_hash IS NULL OR length(expected_etag_hash)=64),
  expected_new_expiry timestamptz,
  confirmed_next_charge_at timestamptz,
  -- Store evidence, never a click or a generic extension webhook.
  confirmation_ref_hash text UNIQUE,
  CHECK (state <> 'confirmed' OR (confirmed_next_charge_at IS NOT NULL AND confirmation_ref_hash IS NOT NULL))
);
ALTER TABLE rewards_private.program ENABLE ROW LEVEL SECURITY;
ALTER TABLE rewards_private.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE rewards_private.pilot_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE rewards_private.cycles ENABLE ROW LEVEL SECURITY;
ALTER TABLE rewards_private.days ENABLE ROW LEVEL SECURITY;
ALTER TABLE rewards_private.entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE rewards_private.earned ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA rewards_private FROM PUBLIC, anon, authenticated;

-- The trusted enrollment worker must verify paid monthly purchase/owner/lineage and
-- obtain a full daily target snapshot from the accepted goal history before calling
-- open_day. No public/owner-side write endpoint exists in this candidate.
CREATE FUNCTION rewards_private.open_day(p_cycle uuid,p_day date,p_cal double precision,p_prot double precision)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE c rewards_private.cycles%ROWTYPE; a timestamptz; b timestamptz;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM rewards_private.program WHERE singleton AND capture_enabled) THEN RETURN false; END IF;
  SELECT * INTO c FROM rewards_private.cycles WHERE id=p_cycle AND status='active' FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  a:=p_day::timestamp AT TIME ZONE c.timezone; b:=(p_day+1)::timestamp AT TIME ZONE c.timezone;
  -- Prospective only: a server worker must snapshot by the beginning of this local day.
  -- Partial days at the first/last boundary are ineligible; avoid reconstructing targets.
  IF statement_timestamp()>a OR statement_timestamp()<a-interval '5 minutes' OR a<c.cycle_start OR b>c.cycle_end OR
     p_day < (c.cycle_end AT TIME ZONE c.timezone)::date-30 THEN RETURN false; END IF;
  INSERT INTO rewards_private.days(cycle_id,day,starts_at,ends_at,target_calories,target_protein)
  VALUES(p_cycle,p_day,a,b,p_cal,p_prot) ON CONFLICT DO NOTHING;
  RETURN FOUND;
END $$;

CREATE FUNCTION rewards_private.capture_confirmed_entry() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r record; candidate record; genuine boolean;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM rewards_private.program WHERE singleton AND capture_enabled) THEN
    IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP='DELETE' THEN
    UPDATE rewards_private.entries e SET active=false
      FROM rewards_private.days d WHERE e.item_id=OLD.id AND e.cycle_id=d.cycle_id AND e.day=d.day
      AND d.closed_at IS NULL AND statement_timestamp()<d.ends_at AND e.active;
    RETURN OLD;
  END IF;
  -- If the already-captured item moved, was scheduled or is invalid, invalidate it.
  SELECT m.user_id,m.date INTO r FROM public.meals m WHERE m.id=NEW.meal_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' THEN
    UPDATE rewards_private.entries e SET active=false
      FROM rewards_private.days d,rewards_private.cycles c
      WHERE e.item_id=NEW.id AND e.cycle_id=d.cycle_id AND e.day=d.day AND c.id=e.cycle_id
      AND d.closed_at IS NULL AND statement_timestamp()<d.ends_at AND e.active
      AND (NEW.meal_id<>e.meal_id OR r.user_id<>c.owner OR r.date<>e.day OR NEW.is_scheduled IS DISTINCT FROM false
        OR NOT(NEW.quantity>0 AND NEW.quantity<'Infinity'::numeric AND NEW.calories>=0 AND NEW.calories<'Infinity'::numeric AND NEW.protein>=0 AND NEW.protein<'Infinity'::numeric));
  END IF;
  IF NEW.is_scheduled IS DISTINCT FROM false OR NOT(NEW.quantity>0 AND NEW.quantity<'Infinity'::numeric
     AND NEW.calories>=0 AND NEW.calories<'Infinity'::numeric AND NEW.protein>=0 AND NEW.protein<'Infinity'::numeric) THEN RETURN NEW; END IF;
  SELECT d.cycle_id,d.day INTO candidate
    FROM rewards_private.cycles c JOIN rewards_private.days d ON d.cycle_id=c.id
    WHERE c.owner=r.user_id AND c.status='active' AND d.day=r.date AND d.closed_at IS NULL
      AND statement_timestamp()>=d.starts_at AND statement_timestamp()<d.ends_at;
  IF NOT FOUND THEN RETURN NEW; END IF;
  genuine:=TG_OP='INSERT';
  IF TG_OP='UPDATE' THEN
    genuine:=OLD.is_scheduled=true AND NEW.is_scheduled=false AND OLD.meal_id=NEW.meal_id;
  END IF;
  IF genuine THEN
    INSERT INTO rewards_private.entries(cycle_id,day,item_id,meal_id,confirmed_at,calories,protein)
      VALUES(candidate.cycle_id,candidate.day,NEW.id,NEW.meal_id,statement_timestamp(),NEW.calories::float8,NEW.protein::float8)
      ON CONFLICT DO NOTHING;
  ELSE
    -- Only same-day editing of an originally confirmed item refreshes its values.
    UPDATE rewards_private.entries SET calories=NEW.calories::float8,protein=NEW.protein::float8
      WHERE cycle_id=candidate.cycle_id AND day=candidate.day AND item_id=NEW.id AND meal_id=NEW.meal_id AND active;
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Logging food must remain available. An unrecorded reward event fails closed;
  -- a deployment monitor must watch this warning and provide a recovery path.
  RAISE WARNING 'rewards_capture_failed SQLSTATE=%',SQLSTATE;
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;
CREATE TRIGGER rewards_capture_confirmed_entry AFTER INSERT OR UPDATE OR DELETE ON public.meal_items
FOR EACH ROW EXECUTE FUNCTION rewards_private.capture_confirmed_entry();

CREATE FUNCTION rewards_private.points(p_pct double precision,p_max double precision) RETURNS double precision
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
SELECT CASE WHEN v>=95 THEN p_max WHEN v>=85 THEN p_max*0.8 WHEN v>=70 THEN p_max*0.6
  WHEN v>=50 THEN p_max*0.4 ELSE LEAST(p_max*0.2,v/50*p_max*0.2) END
FROM (SELECT GREATEST(0::float8,LEAST(p_pct,200-p_pct)) AS v) x
$$;
CREATE FUNCTION rewards_private.score(p_cal double precision,p_goal_cal double precision,p_prot double precision,p_goal_prot double precision)
RETURNS double precision LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
SELECT CASE WHEN p_cal<=0 AND p_prot<=0 THEN 0
 WHEN c<70 OR c>130 OR p<70 OR p>130 THEN LEAST(79::float8,50+rewards_private.points(c,30)+rewards_private.points(p,20))
 ELSE 50+rewards_private.points(c,30)+rewards_private.points(p,20) END
FROM (SELECT p_cal/p_goal_cal*100 c,p_prot/p_goal_prot*100 p) v
$$;

CREATE FUNCTION rewards_private.close_day(p_cycle uuid,p_day date) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE c rewards_private.cycles%ROWTYPE; d rewards_private.days%ROWTYPE; ca float8; pr float8; n int;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM rewards_private.program WHERE singleton AND capture_enabled) THEN RETURN false; END IF;
  SELECT * INTO c FROM rewards_private.cycles WHERE id=p_cycle AND status='active' FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO d FROM rewards_private.days WHERE cycle_id=p_cycle AND day=p_day FOR UPDATE;
  IF NOT FOUND OR statement_timestamp()<d.ends_at OR d.closed_at IS NOT NULL THEN RETURN false; END IF;
  SELECT coalesce(sum(e.calories),0),coalesce(sum(e.protein),0) INTO ca,pr
    FROM rewards_private.entries e JOIN public.meal_items i ON i.id=e.item_id AND i.meal_id=e.meal_id
    JOIN public.meals m ON m.id=i.meal_id AND m.user_id=c.owner AND m.date=d.day
    WHERE e.cycle_id=p_cycle AND e.day=p_day AND e.active AND i.is_scheduled=false;
  UPDATE rewards_private.days SET score=rewards_private.score(ca,d.target_calories,pr,d.target_protein),closed_at=statement_timestamp()
    WHERE cycle_id=p_cycle AND day=p_day;
  SELECT count(*) INTO n FROM rewards_private.days WHERE cycle_id=p_cycle AND closed_at IS NOT NULL AND score>=85;
  IF n>=25 THEN INSERT INTO rewards_private.earned(cycle_id) VALUES(p_cycle) ON CONFLICT DO NOTHING; END IF;
  RETURN true;
END $$;

-- Store mutation reservation. Trusted worker must hold this state before calling
-- Google. Repeated attempts return already_reserved; transport may only act on a
-- newly reserved intent. The direct API's raw ETag is never exposed to the client.
CREATE FUNCTION rewards_private.reserve_google_deferral(p_cycle uuid,p_old timestamptz,p_new timestamptz,p_etag_hash text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE c rewards_private.cycles%ROWTYPE; e rewards_private.earned%ROWTYPE;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM rewards_private.program WHERE singleton AND billing_enabled) THEN RETURN 'closed'; END IF;
 IF p_old IS NULL OR p_new IS NULL OR p_etag_hash IS NULL OR length(p_etag_hash)<>64 OR
    p_new-p_old<interval '28 days' OR p_new-p_old>interval '31 days' THEN RETURN 'review'; END IF;
 SELECT * INTO c FROM rewards_private.cycles WHERE id=p_cycle AND status='active' AND store='android' FOR UPDATE;
 IF NOT FOUND OR c.billing_at<>p_old OR p_old<=statement_timestamp() THEN RETURN 'review'; END IF;
 SELECT * INTO e FROM rewards_private.earned WHERE cycle_id=p_cycle FOR UPDATE;
 IF NOT FOUND THEN RETURN 'review'; END IF;
 IF e.state='processing' AND e.expected_old_expiry=p_old AND e.expected_new_expiry=p_new AND e.expected_etag_hash=p_etag_hash THEN RETURN 'already_reserved'; END IF;
 IF e.state<>'earned' THEN RETURN 'review'; END IF;
 UPDATE rewards_private.earned SET state='processing',expected_old_expiry=p_old,expected_new_expiry=p_new,expected_etag_hash=p_etag_hash WHERE cycle_id=p_cycle;
 RETURN 'reserved';
END $$;
CREATE FUNCTION rewards_private.confirm_google_deferral(p_cycle uuid,p_expiry timestamptz,p_ref_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE c rewards_private.cycles%ROWTYPE; e rewards_private.earned%ROWTYPE;
BEGIN
 IF p_expiry IS NULL OR p_ref_hash IS NULL OR length(p_ref_hash)<>64 THEN RETURN false; END IF;
 SELECT * INTO c FROM rewards_private.cycles WHERE id=p_cycle AND store='android' FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO e FROM rewards_private.earned WHERE cycle_id=p_cycle FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF e.state='confirmed' THEN RETURN e.confirmed_next_charge_at=p_expiry AND e.confirmation_ref_hash=p_ref_hash; END IF;
 IF e.state<>'processing' OR e.expected_new_expiry IS DISTINCT FROM p_expiry THEN RETURN false; END IF;
 UPDATE rewards_private.earned SET state='confirmed',confirmed_next_charge_at=p_expiry,confirmation_ref_hash=p_ref_hash WHERE cycle_id=p_cycle;
 RETURN true;
EXCEPTION WHEN unique_violation THEN RETURN false;
END $$;

-- Authenticated read only. Signed-in owners cannot forge cycle state or awards.
-- Product selector is only used to decide whether to advertise a verified SKU.
CREATE FUNCTION public.rewards_status_v1(p_store text,p_product_id text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid:=auth.uid(); c rewards_private.cycles%ROWTYPE; n integer:=0; e rewards_private.earned%ROWTYPE; offer boolean:=false; history jsonb:='[]'::jsonb;
BEGIN
 IF actor IS NULL OR p_store IS NULL OR p_store NOT IN ('ios','android') THEN RETURN NULL; END IF;
 SELECT EXISTS(SELECT 1 FROM rewards_private.program g JOIN rewards_private.products p ON p.ready
 WHERE g.singleton AND g.enrollment_enabled AND g.marketing_enabled AND p.store=p_store AND p.product_id=p_product_id AND EXISTS(SELECT 1 FROM rewards_private.pilot_members pm WHERE pm.owner=actor AND pm.treatment)) INTO offer;
 SELECT cy.* INTO c FROM rewards_private.cycles cy JOIN rewards_private.products p USING(store,product_id)
 WHERE cy.owner=actor AND cy.store=p_store AND cy.status='active' AND cy.cycle_end>statement_timestamp() AND p.ready;
 IF FOUND THEN
  SELECT count(*) INTO n FROM rewards_private.days WHERE cycle_id=c.id AND closed_at IS NOT NULL AND score>=85;
  SELECT * INTO e FROM rewards_private.earned WHERE cycle_id=c.id;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('day',d.day,'score',d.score,'state',CASE WHEN d.closed_at IS NULL THEN 'provisional' ELSE 'closed' END) ORDER BY d.day),'[]'::jsonb)
    INTO history FROM rewards_private.days d WHERE d.cycle_id=c.id AND d.day<=(statement_timestamp() AT TIME ZONE c.timezone)::date;
 END IF;
 RETURN jsonb_build_object('owner',actor,'store',p_store,'offerEnabled',offer,'offerProductId',CASE WHEN offer THEN p_product_id ELSE NULL END,
  'eligible',c.id IS NOT NULL,'cycleId',c.id,'qualifyingDays',n,'windowDays',30,'threshold',85,'renewalAt',c.billing_at,
  'rewardState',coalesce(e.state,'tracking'),'confirmedNextChargeAt',e.confirmed_next_charge_at,
  'claimReady',false,'days',history);
END $$;
REVOKE ALL ON FUNCTION public.rewards_status_v1(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.rewards_status_v1(text,text) TO authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA rewards_private FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA rewards_private TO service_role;
GRANT SELECT,INSERT,UPDATE ON ALL TABLES IN SCHEMA rewards_private TO service_role;
GRANT EXECUTE ON FUNCTION rewards_private.open_day(uuid,date,double precision,double precision),rewards_private.close_day(uuid,date),rewards_private.reserve_google_deferral(uuid,timestamptz,timestamptz,text),rewards_private.confirm_google_deferral(uuid,timestamptz,text) TO service_role;
COMMIT;
