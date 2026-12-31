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
  billing_enabled boolean NOT NULL DEFAULT false,
  pilot_cap integer NOT NULL DEFAULT 50 CHECK(pilot_cap BETWEEN 1 AND 100)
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
CREATE TABLE rewards_private.lineages (
  store text NOT NULL,
  lineage_hash text NOT NULL CHECK(lineage_hash ~ '^[a-f0-9]{64}$'),
  owner uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  product_id text NOT NULL,
  PRIMARY KEY(store,lineage_hash),
  FOREIGN KEY(store,product_id) REFERENCES rewards_private.products(store,product_id)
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
  proof_id text UNIQUE,
  renewal_opted_out_at_enrollment boolean NOT NULL DEFAULT false,
  period_kind text NOT NULL DEFAULT 'paid' CHECK(period_kind IN ('paid','free')),
  source_reward_cycle_id uuid UNIQUE REFERENCES rewards_private.cycles(id) ON DELETE CASCADE,
  CHECK(period_kind='free' AND source_reward_cycle_id IS NOT NULL OR period_kind='paid' AND source_reward_cycle_id IS NULL),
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
  reserved_target_cycle_id uuid UNIQUE REFERENCES rewards_private.cycles(id) ON DELETE SET NULL,
  expected_old_expiry timestamptz,
  expected_etag_hash text CHECK(expected_etag_hash IS NULL OR length(expected_etag_hash)=64),
  expected_new_expiry timestamptz,
  confirmed_next_charge_at timestamptz,
  google_order_hash text CHECK(google_order_hash IS NULL OR google_order_hash ~ '^[a-f0-9]{64}$'),
  google_response_hash text UNIQUE CHECK(google_response_hash IS NULL OR google_response_hash ~ '^[a-f0-9]{64}$'),
  google_response_at timestamptz,
  CHECK((google_response_hash IS NULL)=(google_response_at IS NULL)),
  -- Store evidence, never a click or a generic extension webhook.
  confirmation_ref_hash text UNIQUE,
  CHECK (state <> 'confirmed' OR (confirmed_next_charge_at IS NOT NULL AND confirmation_ref_hash IS NOT NULL))
);
CREATE TABLE rewards_private.apple_claim_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cycle_id uuid NOT NULL REFERENCES rewards_private.earned(cycle_id) ON DELETE CASCADE,
  target_cycle_id uuid NOT NULL REFERENCES rewards_private.cycles(id) ON DELETE CASCADE,
  nonce uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  issued_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  expires_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'issued' CHECK(state IN ('issued','reconciled_no_purchase','consumed','review'))
);
CREATE UNIQUE INDEX one_live_apple_claim ON rewards_private.apple_claim_attempts(cycle_id) WHERE state IN ('issued','review');
-- Preserve every obsolete reservation and the verified negative evidence that
-- released it. A new target never erases or reuses the original attempt.
CREATE TABLE rewards_private.apple_rollovers (
  cycle_id uuid NOT NULL REFERENCES rewards_private.earned(cycle_id) ON DELETE CASCADE,
  retired_target_id uuid NOT NULL REFERENCES rewards_private.cycles(id) ON DELETE CASCADE,
  new_target_id uuid NOT NULL REFERENCES rewards_private.cycles(id) ON DELETE CASCADE,
  evidence_hash text NOT NULL UNIQUE CHECK(evidence_hash ~ '^[a-f0-9]{64}$'),
  observed_at timestamptz NOT NULL,
  PRIMARY KEY(cycle_id,retired_target_id)
);
ALTER TABLE rewards_private.apple_rollovers ENABLE ROW LEVEL SECURITY;
ALTER TABLE rewards_private.apple_claim_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE rewards_private.program ENABLE ROW LEVEL SECURITY;
ALTER TABLE rewards_private.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE rewards_private.pilot_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE rewards_private.lineages ENABLE ROW LEVEL SECURITY;
ALTER TABLE rewards_private.cycles ENABLE ROW LEVEL SECURITY;
ALTER TABLE rewards_private.days ENABLE ROW LEVEL SECURITY;
ALTER TABLE rewards_private.entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE rewards_private.earned ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA rewards_private FROM PUBLIC, anon, authenticated;

-- Persist one assignment for each eligible, freshly verified account before a
-- paywall advertises treatment. No assignment or marketing while flags are off.
-- Reserve the pilot treatment capacity at assignment time, not after a purchase.
CREATE FUNCTION rewards_private.assign_pilot_member(p_owner uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE existing boolean; choice boolean; n integer; t integer; cap integer;
BEGIN
 IF p_owner IS NULL OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=p_owner) THEN RETURN 'ineligible'; END IF;
 PERFORM pg_advisory_xact_lock(741830::bigint);
 SELECT treatment INTO existing FROM rewards_private.pilot_members WHERE owner=p_owner;
 IF FOUND THEN RETURN CASE WHEN existing THEN 'treatment' ELSE 'control' END; END IF;
 SELECT pilot_cap INTO cap FROM rewards_private.program WHERE singleton AND enrollment_enabled AND marketing_enabled;
 IF NOT FOUND THEN RETURN 'closed'; END IF;
 SELECT count(*),count(*) FILTER(WHERE treatment) INTO n,t FROM rewards_private.pilot_members;
 IF n>=cap*2 OR t>=cap THEN RETURN 'capacity'; END IF;
 choice:=(hashtextextended(p_owner::text,741831)&1)=0;
 INSERT INTO rewards_private.pilot_members(owner,treatment) VALUES(p_owner,choice);
 RETURN CASE WHEN choice THEN 'treatment' ELSE 'control' END;
END $$;

-- Trusted backend only: input MUST come from independently verified lifecycle
-- observation (see lifecycle.ts), never from owner-writable subscriptions or a client.
-- Atomic lineage binding prevents transfer/reassignment from earning under another owner.
CREATE FUNCTION rewards_private.begin_cycle(p_owner uuid,p_store text,p_product text,p_lineage text,p_proof text,
 p_start timestamptz,p_end timestamptz,p_timezone text,p_kind text,p_source_reward uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE binding rewards_private.lineages%ROWTYPE; previous rewards_private.cycles%ROWTYPE; source rewards_private.cycles%ROWTYPE;
 award rewards_private.earned%ROWTYPE; target rewards_private.cycles%ROWTYPE; result uuid; removed int;
BEGIN
 IF p_owner IS NULL OR p_store NOT IN ('ios','android') OR p_lineage IS NULL OR p_lineage !~ '^[a-f0-9]{64}$'
 OR p_proof IS NULL OR length(p_proof) NOT BETWEEN 1 AND 200 OR p_kind NOT IN ('paid','free') OR
 p_start IS NULL OR p_end IS NULL OR p_start>statement_timestamp() OR p_end<=statement_timestamp() OR
 p_end-p_start<interval '27 days' OR p_end-p_start>interval '32 days' OR
 NOT EXISTS(SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name=p_timezone) THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM rewards_private.program WHERE singleton AND capture_enabled) OR
 NOT EXISTS(SELECT 1 FROM rewards_private.products WHERE store=p_store AND product_id=p_product AND ready) THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_owner::text,741829));
 SELECT * INTO previous FROM rewards_private.cycles WHERE proof_id=p_proof;
 IF FOUND THEN
  IF previous.owner=p_owner AND previous.store=p_store AND previous.product_id=p_product AND previous.lineage_hash=p_lineage
    AND previous.cycle_start=p_start AND previous.cycle_end=p_end AND previous.period_kind=p_kind
    AND previous.source_reward_cycle_id IS NOT DISTINCT FROM p_source_reward THEN RETURN previous.id; END IF;
  RETURN NULL;
 END IF;
 SELECT * INTO binding FROM rewards_private.lineages WHERE store=p_store AND lineage_hash=p_lineage FOR UPDATE;
 IF FOUND THEN
   IF binding.owner<>p_owner OR binding.product_id<>p_product THEN RETURN NULL; END IF;
 ELSE
   IF p_kind<>'paid' OR NOT EXISTS(SELECT 1 FROM rewards_private.program WHERE singleton AND enrollment_enabled) OR
     NOT EXISTS(SELECT 1 FROM rewards_private.pilot_members WHERE owner=p_owner AND treatment AND assigned_at<=p_start) THEN RETURN NULL; END IF;
   -- Global lock only for new pilot lineage bindings; existing monthly cycles
   -- continue without enlarging the pilot. Keep DB load bounded on Free.
   PERFORM pg_advisory_xact_lock(741830::bigint);
   IF (SELECT count(DISTINCT owner) FROM rewards_private.lineages) >=
      (SELECT pilot_cap FROM rewards_private.program WHERE singleton)
      AND NOT EXISTS(SELECT 1 FROM rewards_private.lineages WHERE owner=p_owner) THEN RETURN NULL; END IF;
 END IF;
 IF p_kind='free' THEN
   IF p_source_reward IS NULL OR binding.owner IS NULL THEN RETURN NULL; END IF;
   SELECT * INTO source FROM rewards_private.cycles WHERE id=p_source_reward;
   SELECT * INTO award FROM rewards_private.earned WHERE cycle_id=p_source_reward;
   IF source.owner IS DISTINCT FROM p_owner OR source.store IS DISTINCT FROM p_store OR source.product_id IS DISTINCT FROM p_product
     OR source.lineage_hash IS DISTINCT FROM p_lineage OR award.state IS DISTINCT FROM 'confirmed' OR
     award.confirmation_ref_hash IS DISTINCT FROM p_proof OR award.expected_old_expiry IS DISTINCT FROM p_start
     OR award.confirmed_next_charge_at IS DISTINCT FROM p_end THEN RETURN NULL; END IF;
   SELECT * INTO target FROM rewards_private.cycles WHERE id=award.reserved_target_cycle_id;
   IF target.owner IS DISTINCT FROM p_owner OR target.store IS DISTINCT FROM p_store OR target.lineage_hash IS DISTINCT FROM p_lineage
      OR target.cycle_end IS DISTINCT FROM p_start THEN RETURN NULL; END IF;
 ELSIF p_source_reward IS NOT NULL THEN RETURN NULL; END IF;
 SELECT * INTO previous FROM rewards_private.cycles WHERE owner=p_owner ORDER BY cycle_start DESC LIMIT 1 FOR UPDATE;
 IF FOUND THEN
   IF previous.cycle_end>p_start THEN RETURN NULL; END IF;
   IF p_kind='free' AND (previous.id IS DISTINCT FROM target.id OR previous.cycle_end<>p_start) THEN RETURN NULL; END IF;
   UPDATE rewards_private.cycles SET status='closed' WHERE id=previous.id AND status='active';
 END IF;
 INSERT INTO rewards_private.lineages(store,lineage_hash,owner,product_id) VALUES(p_store,p_lineage,p_owner,p_product)
   ON CONFLICT DO NOTHING;
 IF NOT EXISTS(SELECT 1 FROM rewards_private.lineages WHERE store=p_store AND lineage_hash=p_lineage AND owner=p_owner AND product_id=p_product) THEN RETURN NULL; END IF;
 INSERT INTO rewards_private.cycles(owner,store,product_id,lineage_hash,cycle_start,cycle_end,billing_at,timezone,proof_id,period_kind,source_reward_cycle_id)
 VALUES(p_owner,p_store,p_product,p_lineage,p_start,p_end,p_end,p_timezone,p_proof,p_kind,p_source_reward) RETURNING id INTO result;
 RETURN result;
EXCEPTION WHEN unique_violation THEN RETURN NULL;
END $$;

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
  SELECT * INTO c FROM rewards_private.cycles WHERE id=p_cycle AND status IN ('active','closed') FOR UPDATE;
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

-- Bounded private worker tick (scheduler not installed in this candidate).
-- Determine prospective full-day eligibility and the unique accepted active target
-- BEFORE limiting writes. Missing/ambiguous goals never monopolize the batch; a
-- corrected goal is eligible on the next tick before midnight, never after it.
-- Counts are a per-tick gauge of distinct pending cycle-days, not additive events.
CREATE FUNCTION rewards_private.tick(p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r record; opened integer:=0; settled integer:=0; due_days integer:=0;
 missing integer:=0; lim integer; t timestamptz:=statement_timestamp();
BEGIN
 lim:=least(100,greatest(1,coalesce(p_limit,50)));
 IF NOT EXISTS(SELECT 1 FROM rewards_private.program WHERE singleton AND capture_enabled) THEN
   RETURN jsonb_build_object('opened',0,'settled',0,'dueDays',0,'missingTargets',0,'readyRemaining',0,'enabled',false,'busy',false);
 END IF;
 -- Serialize standalone ticks without waiting behind an overlapping scheduler.
 IF NOT pg_try_advisory_xact_lock(741834,1) THEN
   RETURN jsonb_build_object('opened',0,'settled',0,'dueDays',0,'missingTargets',0,'readyRemaining',0,'enabled',true,'busy',true);
 END IF;
 -- Only the capped pilot's active cycles, not generic accounts. Compute the same
 -- local full-day bounds as open_day, including DST and the 30-day cutoff.
 FOR r IN
   WITH pending AS MATERIALIZED (
     SELECT c.id,c.owner,l.next_day
     FROM rewards_private.cycles c
     CROSS JOIN LATERAL (SELECT (t AT TIME ZONE c.timezone)::date+1 AS next_day) l
     CROSS JOIN LATERAL (SELECT l.next_day::timestamp AT TIME ZONE c.timezone AS a,
       (l.next_day+1)::timestamp AT TIME ZONE c.timezone AS b) bounds
     WHERE c.status='active' AND c.cycle_end>t
     AND (t AT TIME ZONE c.timezone)::time>=time '23:55'
     AND t>=bounds.a-interval '5 minutes' AND t<=bounds.a
     AND bounds.a>=c.cycle_start AND bounds.b<=c.cycle_end
     AND l.next_day >= (c.cycle_end AT TIME ZONE c.timezone)::date-30
     AND NOT EXISTS(SELECT 1 FROM rewards_private.days d WHERE d.cycle_id=c.id AND d.day=l.next_day)
   ), targets AS MATERIALIZED (
     SELECT p.id,p.next_day,g.cal,g.prot,
       coalesce(g.n=1 AND g.cal>0 AND g.cal<'Infinity'::float8 AND g.prot>0 AND g.prot<'Infinity'::float8,false) AS valid
     FROM pending p
     CROSS JOIN LATERAL (
       SELECT count(*) n,min(g.daily_calories)::float8 cal,min(g.protein_g)::float8 prot
       FROM public.goals g WHERE g.user_id=p.owner AND g.is_active IS TRUE
     ) g
   )
   SELECT id,next_day,cal,prot,valid,count(*) OVER () AS due_count,
     count(*) FILTER(WHERE NOT valid) OVER () AS missing_count
   FROM targets ORDER BY valid DESC,id LIMIT lim
 LOOP
   due_days:=r.due_count; missing:=r.missing_count;
   IF r.valid AND rewards_private.open_day(r.id,r.next_day,r.cal,r.prot) THEN opened:=opened+1; END IF;
 END LOOP;
 FOR r IN SELECT d.cycle_id,d.day FROM rewards_private.days d JOIN rewards_private.cycles c ON c.id=d.cycle_id
   WHERE c.status IN ('active','closed') AND d.closed_at IS NULL AND d.ends_at<=statement_timestamp()
   ORDER BY d.ends_at,d.cycle_id LIMIT lim
 LOOP
   IF rewards_private.close_day(r.cycle_id,r.day) THEN settled:=settled+1; END IF;
 END LOOP;
 RETURN jsonb_build_object('opened',opened,'settled',settled,'dueDays',due_days,'missingTargets',missing,
   'readyRemaining',greatest(0,due_days-missing-opened),'enabled',true,'busy',false);
END $$;

-- Store mutation reservation. Trusted worker must hold this state before calling
-- Google. Repeated attempts return already_reserved; transport may only act on a
-- newly reserved intent. The direct API's raw ETag is never exposed to the client.
CREATE FUNCTION rewards_private.reserve_google_deferral(p_cycle uuid,p_old timestamptz,p_new timestamptz,p_etag_hash text,p_target uuid,p_lineage text,p_order_hash text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE src rewards_private.cycles%ROWTYPE; c rewards_private.cycles%ROWTYPE; e rewards_private.earned%ROWTYPE; target uuid:=p_target;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM rewards_private.program WHERE singleton AND billing_enabled) THEN RETURN 'closed'; END IF;
 IF p_old IS NULL OR p_new IS NULL OR p_etag_hash IS NULL OR p_etag_hash !~ '^[a-f0-9]{64}$' OR
    p_lineage IS NULL OR p_lineage !~ '^[a-f0-9]{64}$' OR p_order_hash IS NULL OR p_order_hash !~ '^[a-f0-9]{64}$' OR
    p_new-p_old<interval '27 days 22 hours' OR p_new-p_old>interval '31 days 2 hours' THEN RETURN 'review'; END IF;
 SELECT * INTO src FROM rewards_private.cycles WHERE id=p_cycle AND store='android' AND lineage_hash=p_lineage AND status IN ('active','closed');
 IF NOT FOUND THEN RETURN 'review'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(src.owner::text,741829));
 SELECT * INTO c FROM rewards_private.cycles WHERE id=target AND status='active' AND store='android' FOR UPDATE;
 IF NOT FOUND OR c.owner<>src.owner OR c.lineage_hash<>src.lineage_hash OR c.product_id<>src.product_id OR
   c.cycle_start<src.cycle_start OR c.billing_at<>p_old OR p_old<=statement_timestamp() THEN RETURN 'review'; END IF;
 SELECT * INTO e FROM rewards_private.earned WHERE cycle_id=p_cycle FOR UPDATE;
 IF NOT FOUND THEN RETURN 'review'; END IF;
 IF e.state='processing' AND e.reserved_target_cycle_id=target AND e.expected_old_expiry=p_old AND e.expected_new_expiry=p_new AND e.expected_etag_hash=p_etag_hash AND e.google_order_hash=p_order_hash THEN RETURN 'already_reserved'; END IF;
 IF e.state<>'earned' OR EXISTS(SELECT 1 FROM rewards_private.earned other WHERE other.reserved_target_cycle_id=target) THEN RETURN 'review'; END IF;
 -- A previously earned pending award takes priority; no double extension of one renewal.
 IF EXISTS(SELECT 1 FROM rewards_private.earned older JOIN rewards_private.cycles oc ON oc.id=older.cycle_id
   WHERE oc.owner=src.owner AND oc.store=src.store AND oc.product_id=src.product_id AND oc.lineage_hash=src.lineage_hash
    AND oc.cycle_start<src.cycle_start AND older.state IN ('earned','processing','awaiting_apple','review')) THEN RETURN 'review'; END IF;
 UPDATE rewards_private.earned SET state='processing',reserved_target_cycle_id=target,expected_old_expiry=p_old,expected_new_expiry=p_new,expected_etag_hash=p_etag_hash,google_order_hash=p_order_hash WHERE cycle_id=p_cycle;
 RETURN 'reserved';
EXCEPTION WHEN unique_violation THEN RETURN 'review';
END $$;
-- Read exact original attempt before any provider operation.
CREATE FUNCTION rewards_private.google_attempt(p_cycle uuid,p_target uuid,p_old timestamptz,p_new timestamptz,p_etag_hash text,p_lineage text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE src rewards_private.cycles%ROWTYPE; dst rewards_private.cycles%ROWTYPE; e rewards_private.earned%ROWTYPE;
BEGIN
 SELECT * INTO src FROM rewards_private.cycles WHERE id=p_cycle AND store='android' AND status IN ('active','closed') AND lineage_hash=p_lineage;
 IF NOT FOUND THEN RETURN jsonb_build_object('state','review'); END IF;
 SELECT * INTO dst FROM rewards_private.cycles WHERE id=p_target AND store='android' AND status IN ('active','closed');
 IF NOT FOUND OR dst.owner<>src.owner OR dst.lineage_hash<>src.lineage_hash OR dst.product_id<>src.product_id OR dst.cycle_start<src.cycle_start OR dst.billing_at IS DISTINCT FROM p_old
 OR p_new IS NULL OR p_new-p_old<interval '27 days 22 hours' OR p_new-p_old>interval '31 days 2 hours' OR p_etag_hash IS NULL OR p_etag_hash !~ '^[a-f0-9]{64}$' THEN RETURN jsonb_build_object('state','review'); END IF;
 SELECT * INTO e FROM rewards_private.earned WHERE cycle_id=p_cycle;
 IF NOT FOUND THEN RETURN jsonb_build_object('state','review'); END IF;
 IF e.state='earned' AND e.reserved_target_cycle_id IS NULL AND dst.status='active' AND e.google_response_hash IS NULL THEN
  IF NOT EXISTS(SELECT 1 FROM rewards_private.program WHERE singleton AND billing_enabled) THEN RETURN jsonb_build_object('state','closed'); END IF;
  RETURN jsonb_build_object('state','unreserved');
 END IF;
 IF e.reserved_target_cycle_id IS DISTINCT FROM p_target OR e.expected_old_expiry IS DISTINCT FROM p_old OR e.expected_new_expiry IS DISTINCT FROM p_new OR
 e.expected_etag_hash IS DISTINCT FROM p_etag_hash OR e.google_order_hash IS NULL THEN RETURN jsonb_build_object('state','review'); END IF;
 IF e.state='confirmed' AND e.google_response_hash IS NOT NULL AND e.confirmation_ref_hash=e.google_response_hash AND e.confirmed_next_charge_at=p_new THEN RETURN jsonb_build_object('state','confirmed','orderHash',e.google_order_hash,'proofHash',e.google_response_hash); END IF;
 IF e.state<>'processing' THEN RETURN jsonb_build_object('state','review'); END IF;
 IF e.google_response_hash IS NULL THEN RETURN jsonb_build_object('state','unknown'); END IF;
 RETURN jsonb_build_object('state','receipt','orderHash',e.google_order_hash,'proofHash',e.google_response_hash);
END $$;

-- Persist a successful apply response before attempting a second provider GET.
-- Not a confirmed award. No caller may construct a receipt from a webhook/date.
CREATE FUNCTION rewards_private.record_google_deferral(p_cycle uuid,p_target uuid,p_old timestamptz,p_new timestamptz,p_etag_hash text,p_lineage text,p_order_hash text,p_ref_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE src rewards_private.cycles%ROWTYPE; e rewards_private.earned%ROWTYPE; a jsonb;
BEGIN
 IF p_ref_hash IS NULL OR p_ref_hash !~ '^[a-f0-9]{64}$' OR p_order_hash IS NULL OR p_order_hash !~ '^[a-f0-9]{64}$' THEN RETURN false; END IF;
 SELECT * INTO src FROM rewards_private.cycles WHERE id=p_cycle AND store='android' AND lineage_hash=p_lineage AND status IN ('active','closed');
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(src.owner::text,741829));
 SELECT * INTO e FROM rewards_private.earned WHERE cycle_id=p_cycle FOR UPDATE;
 IF NOT FOUND OR e.google_order_hash IS DISTINCT FROM p_order_hash THEN RETURN false; END IF;
 a:=rewards_private.google_attempt(p_cycle,p_target,p_old,p_new,p_etag_hash,p_lineage);
 IF a->>'state' IN ('receipt','confirmed') THEN RETURN e.google_response_hash=p_ref_hash; END IF;
 IF a->>'state'<>'unknown' THEN RETURN false; END IF;
 UPDATE rewards_private.earned SET google_response_hash=p_ref_hash,google_response_at=statement_timestamp() WHERE cycle_id=p_cycle AND state='processing' AND google_response_hash IS NULL;
 RETURN FOUND;
EXCEPTION WHEN unique_violation THEN RETURN false;
END $$;

CREATE FUNCTION rewards_private.confirm_google_deferral(p_cycle uuid,p_expiry timestamptz,p_ref_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE c rewards_private.cycles%ROWTYPE; e rewards_private.earned%ROWTYPE; a jsonb;
BEGIN
 IF p_expiry IS NULL OR p_ref_hash IS NULL OR p_ref_hash !~ '^[a-f0-9]{64}$' THEN RETURN false; END IF;
 SELECT * INTO c FROM rewards_private.cycles WHERE id=p_cycle AND store='android' AND status IN ('active','closed');
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(c.owner::text,741829));
 SELECT * INTO e FROM rewards_private.earned WHERE cycle_id=p_cycle FOR UPDATE;
 IF NOT FOUND OR e.google_response_hash IS DISTINCT FROM p_ref_hash OR e.expected_new_expiry IS DISTINCT FROM p_expiry THEN RETURN false; END IF;
 a:=rewards_private.google_attempt(p_cycle,e.reserved_target_cycle_id,e.expected_old_expiry,e.expected_new_expiry,e.expected_etag_hash,c.lineage_hash);
 IF a->>'state'='confirmed' THEN RETURN e.confirmed_next_charge_at=p_expiry AND e.confirmation_ref_hash=p_ref_hash; END IF;
 IF a->>'state'<>'receipt' THEN RETURN false; END IF;
 UPDATE rewards_private.earned SET state='confirmed',confirmed_next_charge_at=p_expiry,confirmation_ref_hash=p_ref_hash WHERE cycle_id=p_cycle;
 RETURN true;
EXCEPTION WHEN unique_violation THEN RETURN false;
END $$;

-- Apple signed claim reservation only; never expose a signed offer until caller
-- verified exact active monthly entitlement and the configured zero-price offer.
CREATE FUNCTION rewards_private.reserve_apple_award(p_cycle uuid,p_target uuid,p_old timestamptz,p_new timestamptz)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE src rewards_private.cycles%ROWTYPE; dst rewards_private.cycles%ROWTYPE; e rewards_private.earned%ROWTYPE;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM rewards_private.program WHERE singleton AND billing_enabled) THEN RETURN 'closed'; END IF;
 SELECT * INTO src FROM rewards_private.cycles WHERE id=p_cycle AND store='ios' AND status IN ('active','closed');
 IF NOT FOUND THEN RETURN 'review'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(src.owner::text,741829));
 SELECT * INTO dst FROM rewards_private.cycles WHERE id=p_target AND status='active' AND store='ios' FOR UPDATE;
 IF NOT FOUND OR dst.owner<>src.owner OR dst.lineage_hash<>src.lineage_hash OR dst.product_id<>src.product_id OR
    dst.cycle_start<src.cycle_start OR dst.billing_at IS DISTINCT FROM p_old OR p_old<=statement_timestamp()+interval '24 hours'
    OR p_new IS NULL OR p_new-p_old<interval '27 days 22 hours' OR p_new-p_old>interval '31 days 2 hours' THEN RETURN 'review'; END IF;
 SELECT * INTO e FROM rewards_private.earned WHERE cycle_id=p_cycle FOR UPDATE;
 IF NOT FOUND THEN RETURN 'review'; END IF;
 IF e.state='awaiting_apple' AND e.reserved_target_cycle_id=p_target AND e.expected_old_expiry=p_old AND e.expected_new_expiry=p_new THEN RETURN 'already_reserved'; END IF;
 IF e.state<>'earned' OR EXISTS(SELECT 1 FROM rewards_private.earned x WHERE x.reserved_target_cycle_id=p_target) OR
   EXISTS(SELECT 1 FROM rewards_private.earned older JOIN rewards_private.cycles oc ON oc.id=older.cycle_id WHERE oc.owner=src.owner
    AND oc.store=src.store AND oc.product_id=src.product_id AND oc.lineage_hash=src.lineage_hash AND oc.cycle_start<src.cycle_start
    AND older.state IN ('earned','awaiting_apple','processing','review')) THEN RETURN 'review'; END IF;
 UPDATE rewards_private.earned SET state='awaiting_apple',reserved_target_cycle_id=p_target,expected_old_expiry=p_old,expected_new_expiry=p_new WHERE cycle_id=p_cycle;
 RETURN 'reserved';
EXCEPTION WHEN unique_violation THEN RETURN 'review';
END $$;
-- A durable one-use nonce is issued only for a locked eligible Apple award.
-- A timeout/expired nonce does not automatically permit another signature.
CREATE FUNCTION rewards_private.issue_apple_claim(p_cycle uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE e rewards_private.earned%ROWTYPE; a rewards_private.apple_claim_attempts%ROWTYPE; target rewards_private.cycles%ROWTYPE; deadline timestamptz;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM rewards_private.program WHERE singleton AND billing_enabled) THEN RETURN NULL; END IF;
 SELECT * INTO e FROM rewards_private.earned WHERE cycle_id=p_cycle AND state='awaiting_apple' FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO target FROM rewards_private.cycles WHERE id=e.reserved_target_cycle_id AND store='ios' AND status='active';
 IF NOT FOUND OR e.expected_old_expiry IS NULL OR e.expected_old_expiry<=statement_timestamp()+interval '24 hours' THEN RETURN NULL; END IF;
 IF EXISTS(SELECT 1 FROM rewards_private.apple_claim_attempts WHERE cycle_id=p_cycle AND target_cycle_id=target.id AND state IN ('issued','review','consumed')) THEN RETURN NULL; END IF;
 deadline:=least(statement_timestamp()+interval '10 minutes',e.expected_old_expiry-interval '24 hours');
 IF deadline<=statement_timestamp() THEN RETURN NULL; END IF;
 INSERT INTO rewards_private.apple_claim_attempts(cycle_id,target_cycle_id,expires_at) VALUES(p_cycle,target.id,deadline) RETURNING * INTO a;
 RETURN jsonb_build_object('attemptId',a.id,'nonce',a.nonce,'issuedAtMs',floor(extract(epoch from a.issued_at)*1000)::bigint,'expiresAt',a.expires_at);
EXCEPTION WHEN unique_violation THEN RETURN NULL;
END $$;
-- Atomic rollover for a reserved but unclaimed award. The trusted, independent
-- Apple verifier must establish a real PAID renewal of the exact old lineage,
-- complete history excluding an applied reward, and no active scheduled offer.
-- The caller cannot use a client cancellation, expired lease or missing webhook.
CREATE FUNCTION rewards_private.retarget_apple_award(p_cycle uuid,p_retired uuid,p_target uuid,
 p_paid_proof text,p_observed timestamptz,p_evidence_hash text,p_no_scheduled boolean,p_no_applied boolean,p_new timestamptz)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE src rewards_private.cycles%ROWTYPE; oldc rewards_private.cycles%ROWTYPE; dst rewards_private.cycles%ROWTYPE; e rewards_private.earned%ROWTYPE;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM rewards_private.program WHERE singleton AND billing_enabled) THEN RETURN 'closed'; END IF;
 IF p_no_scheduled IS DISTINCT FROM true OR p_no_applied IS DISTINCT FROM true OR
    p_observed IS NULL OR p_observed<statement_timestamp()-interval '5 minutes' OR p_observed>statement_timestamp() OR
    p_evidence_hash IS NULL OR p_evidence_hash !~ '^[a-f0-9]{64}$' OR p_paid_proof IS NULL OR
    p_retired IS NULL OR p_target IS NULL OR p_retired=p_target THEN RETURN 'review'; END IF;
 SELECT * INTO src FROM rewards_private.cycles WHERE id=p_cycle AND store='ios' AND status IN ('active','closed');
 IF NOT FOUND THEN RETURN 'review'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(src.owner::text,741829));
 SELECT * INTO oldc FROM rewards_private.cycles WHERE id=p_retired AND store='ios' AND status='closed';
 SELECT * INTO dst FROM rewards_private.cycles WHERE id=p_target AND store='ios' AND status='active' FOR UPDATE;
 IF NOT FOUND OR oldc.id IS NULL OR oldc.owner<>src.owner OR dst.owner<>src.owner OR oldc.lineage_hash<>src.lineage_hash OR
    dst.lineage_hash<>src.lineage_hash OR oldc.product_id<>src.product_id OR dst.product_id<>src.product_id OR
    oldc.cycle_start<src.cycle_start OR dst.period_kind<>'paid' OR dst.cycle_start<>oldc.cycle_end OR
    dst.proof_id IS DISTINCT FROM p_paid_proof OR p_observed<dst.cycle_start OR
    dst.billing_at<=statement_timestamp()+interval '24 hours' OR p_new IS NULL OR
    p_new-dst.billing_at<interval '27 days 22 hours' OR p_new-dst.billing_at>interval '31 days 2 hours' THEN RETURN 'review'; END IF;
 SELECT * INTO e FROM rewards_private.earned WHERE cycle_id=p_cycle FOR UPDATE;
 IF NOT FOUND THEN RETURN 'review'; END IF;
 IF e.state='awaiting_apple' AND e.reserved_target_cycle_id=p_target AND e.expected_new_expiry=p_new AND
    EXISTS(SELECT 1 FROM rewards_private.apple_rollovers WHERE cycle_id=p_cycle AND retired_target_id=p_retired AND new_target_id=p_target AND evidence_hash=p_evidence_hash)
 THEN RETURN 'already_retargeted'; END IF;
 IF e.state<>'awaiting_apple' OR e.reserved_target_cycle_id IS DISTINCT FROM p_retired OR e.expected_old_expiry IS DISTINCT FROM oldc.cycle_end OR
    EXISTS(SELECT 1 FROM rewards_private.earned x WHERE x.reserved_target_cycle_id=p_target) OR
    EXISTS(SELECT 1 FROM rewards_private.apple_claim_attempts a WHERE a.cycle_id=p_cycle AND a.target_cycle_id=p_retired AND
       (a.state='consumed' OR a.expires_at>p_observed OR a.issued_at+interval '24 hours'>p_observed))
 THEN RETURN 'review'; END IF;
 INSERT INTO rewards_private.apple_rollovers(cycle_id,retired_target_id,new_target_id,evidence_hash,observed_at)
 VALUES(p_cycle,p_retired,p_target,p_evidence_hash,p_observed);
 UPDATE rewards_private.apple_claim_attempts SET state='reconciled_no_purchase'
 WHERE cycle_id=p_cycle AND target_cycle_id=p_retired AND state IN ('issued','review');
 UPDATE rewards_private.earned SET reserved_target_cycle_id=p_target,expected_old_expiry=dst.billing_at,
   expected_new_expiry=p_new,expected_etag_hash=NULL WHERE cycle_id=p_cycle;
 RETURN 'retargeted';
EXCEPTION WHEN unique_violation THEN RETURN 'review';
END $$;
-- Only trusted store reconciliation (not client error/timeout) may release a claim.
CREATE FUNCTION rewards_private.reconcile_apple_no_purchase(p_attempt uuid,p_verified_no_purchase boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF p_verified_no_purchase IS DISTINCT FROM true THEN RETURN false; END IF;
 UPDATE rewards_private.apple_claim_attempts SET state='reconciled_no_purchase' WHERE id=p_attempt
  AND state IN ('issued','review') AND expires_at<=statement_timestamp() AND issued_at+interval '24 hours'<=statement_timestamp();
 RETURN FOUND;
END $$;
CREATE FUNCTION rewards_private.confirm_apple_award(p_cycle uuid,p_start timestamptz,p_expiry timestamptz,p_ref_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE c rewards_private.cycles%ROWTYPE; e rewards_private.earned%ROWTYPE;
BEGIN
 IF p_start IS NULL OR p_expiry IS NULL OR p_ref_hash IS NULL OR length(p_ref_hash)<>64 THEN RETURN false; END IF;
 SELECT * INTO c FROM rewards_private.cycles WHERE id=p_cycle AND store='ios' FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO e FROM rewards_private.earned WHERE cycle_id=p_cycle FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF e.state='confirmed' THEN RETURN e.expected_old_expiry=p_start AND e.confirmed_next_charge_at=p_expiry AND e.confirmation_ref_hash=p_ref_hash; END IF;
 IF e.state<>'awaiting_apple' OR e.expected_old_expiry IS DISTINCT FROM p_start OR e.expected_new_expiry IS DISTINCT FROM p_expiry OR NOT EXISTS(SELECT 1 FROM rewards_private.apple_claim_attempts WHERE cycle_id=p_cycle AND target_cycle_id=e.reserved_target_cycle_id AND state IN ('issued','review')) THEN RETURN false; END IF;
 UPDATE rewards_private.apple_claim_attempts SET state='consumed' WHERE cycle_id=p_cycle AND target_cycle_id=e.reserved_target_cycle_id AND state IN ('issued','review');
 UPDATE rewards_private.earned SET state='confirmed',confirmed_next_charge_at=p_expiry,confirmation_ref_hash=p_ref_hash WHERE cycle_id=p_cycle;
 RETURN true;
EXCEPTION WHEN unique_violation THEN RETURN false;
END $$;

-- Shared calendar for the visible challenge and strict current-bill deadline.
-- Only full local days in the last (at most) 30 dates are eligible.
CREATE FUNCTION rewards_private.cycle_calendar(p_start timestamptz,p_end timestamptz,p_zone text,p_cutoff timestamptz)
RETURNS TABLE(day date,starts_at timestamptz,ends_at timestamptz,closes_before_cutoff boolean)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT x.day,x.day::timestamp AT TIME ZONE p_zone,(x.day+1)::timestamp AT TIME ZONE p_zone,
   p_cutoff IS NULL OR ((x.day+1)::timestamp AT TIME ZONE p_zone)<p_cutoff
 FROM (SELECT generate_series(
   greatest((p_end AT TIME ZONE p_zone)::date-30,
     (p_start AT TIME ZONE p_zone)::date+CASE WHEN (p_start AT TIME ZONE p_zone)::time=time '00:00' THEN 0 ELSE 1 END),
   (p_end AT TIME ZONE p_zone)::date-1,interval '1 day')::date AS day) x
 WHERE x.day::timestamp AT TIME ZONE p_zone>=p_start AND (x.day+1)::timestamp AT TIME ZONE p_zone<=p_end;
$$;

-- Authenticated read only. Signed-in owners cannot forge cycle state or awards.
-- Product selector is only used to decide whether to advertise a verified SKU.
CREATE FUNCTION public.rewards_status_v1(p_store text,p_product_id text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid:=auth.uid(); c rewards_private.cycles%ROWTYPE; n integer:=0; e rewards_private.earned%ROWTYPE; offer boolean:=false; history jsonb:='[]'::jsonb; carry_count integer:=0; applied rewards_private.earned%ROWTYPE; full_days integer; immediate_days integer; cutoff_at timestamptz;
BEGIN
 IF actor IS NULL OR p_store IS NULL OR p_store NOT IN ('ios','android') THEN RETURN NULL; END IF;
 SELECT EXISTS(SELECT 1 FROM rewards_private.program g JOIN rewards_private.products p ON p.ready
 WHERE g.singleton AND g.enrollment_enabled AND g.marketing_enabled AND p.store=p_store AND p.product_id=p_product_id AND EXISTS(SELECT 1 FROM rewards_private.pilot_members pm WHERE pm.owner=actor AND pm.treatment)) INTO offer;
 SELECT cy.* INTO c FROM rewards_private.cycles cy JOIN rewards_private.products p USING(store,product_id)
 WHERE cy.owner=actor AND cy.store=p_store AND cy.status='active' AND cy.cycle_end>statement_timestamp() AND p.ready;
 IF FOUND THEN
  SELECT count(*) INTO n FROM rewards_private.days WHERE cycle_id=c.id AND closed_at IS NOT NULL AND score>=85;
  SELECT * INTO e FROM rewards_private.earned WHERE cycle_id=c.id;
  SELECT count(*) INTO carry_count FROM rewards_private.earned old JOIN rewards_private.cycles oc ON oc.id=old.cycle_id
    WHERE oc.owner=actor AND oc.store=c.store AND oc.product_id=c.product_id AND oc.lineage_hash=c.lineage_hash
      AND oc.cycle_start<c.cycle_start AND old.state IN ('earned','awaiting_apple','processing','review');
  SELECT * INTO applied FROM rewards_private.earned WHERE reserved_target_cycle_id=c.id AND state='confirmed';
  -- The Apple claim must arrive strictly before the 24-hour reservation gate;
  -- actual store acceptance is still required, and late rewards carry forward.
  cutoff_at:=CASE WHEN p_store='ios' THEN c.billing_at-interval '24 hours' ELSE c.billing_at END;
  SELECT count(*),count(*) FILTER(WHERE closes_before_cutoff) INTO full_days,immediate_days
    FROM rewards_private.cycle_calendar(c.cycle_start,c.cycle_end,c.timezone,cutoff_at);
  SELECT COALESCE(jsonb_agg(jsonb_build_object('day',x.day,'score',d.score,'state',
     CASE WHEN d.closed_at IS NOT NULL THEN 'closed' WHEN d.day IS NOT NULL OR x.day=(statement_timestamp() AT TIME ZONE c.timezone)::date THEN 'provisional' ELSE 'unavailable' END) ORDER BY x.day),'[]'::jsonb)
    INTO history FROM rewards_private.cycle_calendar(c.cycle_start,c.cycle_end,c.timezone,cutoff_at) x
    LEFT JOIN rewards_private.days d ON d.cycle_id=c.id AND d.day=x.day
    WHERE x.day<=(statement_timestamp() AT TIME ZONE c.timezone)::date;
 END IF;
 RETURN jsonb_build_object('owner',actor,'store',p_store,'offerEnabled',offer,'offerProductId',CASE WHEN offer THEN p_product_id ELSE NULL END,
  'eligible',c.id IS NOT NULL,'cycleId',c.id,'qualifyingDays',n,'windowDays',30,'threshold',85,'renewalAt',c.billing_at,'cycleEndsAt',c.cycle_end,'claimCutoffAt',cutoff_at,'fullDays',full_days,'immediateDays',immediate_days,
  'renewalOptedOutAtEnrollment',coalesce(c.renewal_opted_out_at_enrollment,false),'rewardState',coalesce(e.state,'tracking'),'confirmedNextChargeAt',e.confirmed_next_charge_at,
  'claimReady',false,'days',history,'priorPendingRewards',carry_count,'priorConfirmedNextChargeAt',CASE WHEN applied.cycle_id IS DISTINCT FROM c.id THEN applied.confirmed_next_charge_at ELSE NULL END);
END $$;
REVOKE ALL ON FUNCTION public.rewards_status_v1(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.rewards_status_v1(text,text) TO authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA rewards_private FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA rewards_private TO service_role;
GRANT SELECT ON ALL TABLES IN SCHEMA rewards_private TO service_role;
GRANT INSERT,UPDATE ON rewards_private.program,rewards_private.products TO service_role;
GRANT EXECUTE ON FUNCTION rewards_private.assign_pilot_member(uuid),rewards_private.tick(integer),rewards_private.open_day(uuid,date,double precision,double precision),rewards_private.close_day(uuid,date),rewards_private.reserve_google_deferral(uuid,timestamptz,timestamptz,text,uuid,text,text),rewards_private.google_attempt(uuid,uuid,timestamptz,timestamptz,text,text),rewards_private.record_google_deferral(uuid,uuid,timestamptz,timestamptz,text,text,text,text),rewards_private.confirm_google_deferral(uuid,timestamptz,text),rewards_private.begin_cycle(uuid,text,text,text,text,timestamptz,timestamptz,text,text,uuid),rewards_private.reserve_apple_award(uuid,uuid,timestamptz,timestamptz),rewards_private.confirm_apple_award(uuid,timestamptz,timestamptz,text),rewards_private.issue_apple_claim(uuid),rewards_private.reconcile_apple_no_purchase(uuid,boolean),rewards_private.retarget_apple_award(uuid,uuid,uuid,text,timestamptz,text,boolean,boolean,timestamptz) TO service_role;
-- PostgREST-compatible server-only wrappers. These are denied to both anon and
-- authenticated owners. Authenticated clients only use rewards_status_v1.
CREATE FUNCTION public.rewards_worker_assign_v1(p_owner uuid) RETURNS text
LANGUAGE sql SET search_path=pg_catalog AS $$SELECT rewards_private.assign_pilot_member(p_owner)$$;
CREATE FUNCTION public.rewards_worker_tick_v1(p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE sql SET search_path=pg_catalog AS $$SELECT rewards_private.tick(p_limit)$$;
CREATE FUNCTION public.rewards_worker_begin_v1(p_owner uuid,p_store text,p_product text,p_lineage text,p_proof text,p_start timestamptz,p_end timestamptz,p_timezone text,p_kind text,p_source_reward uuid DEFAULT NULL) RETURNS uuid
LANGUAGE sql SET search_path=pg_catalog AS $$SELECT rewards_private.begin_cycle(p_owner,p_store,p_product,p_lineage,p_proof,p_start,p_end,p_timezone,p_kind,p_source_reward)$$;
CREATE FUNCTION public.rewards_worker_reserve_google_v1(p_cycle uuid,p_old timestamptz,p_new timestamptz,p_etag_hash text,p_target uuid,p_lineage text,p_order_hash text) RETURNS text
LANGUAGE sql SET search_path=pg_catalog AS $$SELECT rewards_private.reserve_google_deferral(p_cycle,p_old,p_new,p_etag_hash,p_target,p_lineage,p_order_hash)$$;
CREATE FUNCTION public.rewards_worker_google_attempt_v1(p_cycle uuid,p_target uuid,p_old timestamptz,p_new timestamptz,p_etag_hash text,p_lineage text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$SELECT rewards_private.google_attempt(p_cycle,p_target,p_old,p_new,p_etag_hash,p_lineage)$$;
CREATE FUNCTION public.rewards_worker_record_google_v1(p_cycle uuid,p_target uuid,p_old timestamptz,p_new timestamptz,p_etag_hash text,p_lineage text,p_order_hash text,p_ref_hash text) RETURNS boolean
LANGUAGE sql SET search_path=pg_catalog AS $$SELECT rewards_private.record_google_deferral(p_cycle,p_target,p_old,p_new,p_etag_hash,p_lineage,p_order_hash,p_ref_hash)$$;
CREATE FUNCTION public.rewards_worker_confirm_google_v1(p_cycle uuid,p_expiry timestamptz,p_ref_hash text) RETURNS boolean
LANGUAGE sql SET search_path=pg_catalog AS $$SELECT rewards_private.confirm_google_deferral(p_cycle,p_expiry,p_ref_hash)$$;
CREATE FUNCTION public.rewards_worker_reserve_apple_v1(p_cycle uuid,p_target uuid,p_old timestamptz,p_new timestamptz) RETURNS text
LANGUAGE sql SET search_path=pg_catalog AS $$SELECT rewards_private.reserve_apple_award(p_cycle,p_target,p_old,p_new)$$;
CREATE FUNCTION public.rewards_worker_issue_apple_v1(p_cycle uuid) RETURNS jsonb
LANGUAGE sql SET search_path=pg_catalog AS $$SELECT rewards_private.issue_apple_claim(p_cycle)$$;
CREATE FUNCTION public.rewards_worker_confirm_apple_v1(p_cycle uuid,p_start timestamptz,p_expiry timestamptz,p_ref_hash text) RETURNS boolean
LANGUAGE sql SET search_path=pg_catalog AS $$SELECT rewards_private.confirm_apple_award(p_cycle,p_start,p_expiry,p_ref_hash)$$;
CREATE FUNCTION public.rewards_worker_reconcile_apple_v1(p_attempt uuid,p_verified_no_purchase boolean) RETURNS boolean
LANGUAGE sql SET search_path=pg_catalog AS $$SELECT rewards_private.reconcile_apple_no_purchase(p_attempt,p_verified_no_purchase)$$;
REVOKE ALL ON FUNCTION public.rewards_worker_assign_v1(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.rewards_worker_assign_v1(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.rewards_worker_tick_v1(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.rewards_worker_tick_v1(integer) TO service_role;
REVOKE ALL ON FUNCTION public.rewards_worker_begin_v1(uuid,text,text,text,text,timestamptz,timestamptz,text,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.rewards_worker_begin_v1(uuid,text,text,text,text,timestamptz,timestamptz,text,text,uuid) TO service_role;
REVOKE ALL ON FUNCTION public.rewards_worker_reserve_google_v1(uuid,timestamptz,timestamptz,text,uuid,text,text),public.rewards_worker_google_attempt_v1(uuid,uuid,timestamptz,timestamptz,text,text),public.rewards_worker_record_google_v1(uuid,uuid,timestamptz,timestamptz,text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.rewards_worker_reserve_google_v1(uuid,timestamptz,timestamptz,text,uuid,text,text),public.rewards_worker_google_attempt_v1(uuid,uuid,timestamptz,timestamptz,text,text),public.rewards_worker_record_google_v1(uuid,uuid,timestamptz,timestamptz,text,text,text,text) TO service_role;
REVOKE ALL ON FUNCTION public.rewards_worker_confirm_google_v1(uuid,timestamptz,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.rewards_worker_confirm_google_v1(uuid,timestamptz,text) TO service_role;
REVOKE ALL ON FUNCTION public.rewards_worker_reserve_apple_v1(uuid,uuid,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.rewards_worker_reserve_apple_v1(uuid,uuid,timestamptz,timestamptz) TO service_role;
REVOKE ALL ON FUNCTION public.rewards_worker_issue_apple_v1(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.rewards_worker_issue_apple_v1(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.rewards_worker_confirm_apple_v1(uuid,timestamptz,timestamptz,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.rewards_worker_confirm_apple_v1(uuid,timestamptz,timestamptz,text) TO service_role;
REVOKE ALL ON FUNCTION public.rewards_worker_reconcile_apple_v1(uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.rewards_worker_reconcile_apple_v1(uuid,boolean) TO service_role;
CREATE FUNCTION public.rewards_worker_retarget_apple_v1(p_cycle uuid,p_retired uuid,p_target uuid,p_paid_proof text,p_observed timestamptz,p_evidence_hash text,p_no_scheduled boolean,p_no_applied boolean,p_new timestamptz) RETURNS text
LANGUAGE sql SET search_path=pg_catalog AS $$SELECT rewards_private.retarget_apple_award(p_cycle,p_retired,p_target,p_paid_proof,p_observed,p_evidence_hash,p_no_scheduled,p_no_applied,p_new)$$;
REVOKE ALL ON FUNCTION public.rewards_worker_retarget_apple_v1(uuid,uuid,uuid,text,timestamptz,text,boolean,boolean,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.rewards_worker_retarget_apple_v1(uuid,uuid,uuid,text,timestamptz,text,boolean,boolean,timestamptz) TO service_role;
COMMIT;
