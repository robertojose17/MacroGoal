-- Source-only, no pg_cron creation or provider call. Install only after all reward prerequisites.
BEGIN;
CREATE TABLE rewards_private.android_fulfillment_lease(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 lease uuid,
 until_at timestamptz,
 CHECK((lease IS NULL)=(until_at IS NULL))
);
INSERT INTO rewards_private.android_fulfillment_lease(singleton) VALUES(true);
ALTER TABLE rewards_private.android_fulfillment_lease ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rewards_private.android_fulfillment_lease FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.rewards_android_fulfillment_acquire_v1() RETURNS uuid
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result uuid;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM rewards_private.program WHERE singleton AND capture_enabled AND billing_enabled) THEN RETURN NULL;END IF;
 UPDATE rewards_private.android_fulfillment_lease SET lease=gen_random_uuid(),until_at=statement_timestamp()+interval '3 minutes'
 WHERE singleton AND (lease IS NULL OR until_at<=statement_timestamp()) RETURNING lease INTO result;
 RETURN result;
END $$;
CREATE FUNCTION rewards_private.android_lease_valid(p_lease uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT p_lease IS NOT NULL AND EXISTS(SELECT 1 FROM rewards_private.android_fulfillment_lease WHERE singleton AND lease=p_lease AND until_at>statement_timestamp())
 AND EXISTS(SELECT 1 FROM rewards_private.program WHERE singleton AND capture_enabled AND billing_enabled)
$$;
CREATE FUNCTION public.rewards_android_fulfillment_release_v1(p_lease uuid) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 UPDATE rewards_private.android_fulfillment_lease SET lease=NULL,until_at=NULL WHERE singleton AND lease=p_lease;
 RETURN FOUND;
END $$;
-- Lock the exact owner with the common erasure fence. Provider calls remain
-- outside the database transaction and can never be replayed from uncertain state.
CREATE FUNCTION public.rewards_android_fulfillment_guard_v1(p_lease uuid,p_cycle uuid,p_target uuid,p_action text) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s rewards_private.cycles%ROWTYPE;t rewards_private.cycles%ROWTYPE;e rewards_private.earned%ROWTYPE;
BEGIN
 PERFORM 1 FROM rewards_private.android_fulfillment_lease WHERE singleton AND lease=p_lease AND until_at>statement_timestamp() FOR UPDATE;
 IF NOT FOUND OR NOT rewards_private.android_lease_valid(p_lease) THEN RETURN false; END IF;
 SELECT * INTO s FROM rewards_private.cycles WHERE id=p_cycle AND store='android' AND product_id='macrogoal_premium:01-monthly' AND status IN ('active','closed');
 IF NOT FOUND THEN RETURN false;END IF;
 PERFORM 1 FROM auth.users WHERE id=s.owner AND NOT is_anonymous FOR KEY SHARE;
 IF NOT FOUND THEN RETURN false;END IF;
 PERFORM macrogoal_erasure_private.billing_locks(array[s.owner::text]);
 IF NOT public.account_erasure_media_allowed_v1(s.owner) OR EXISTS(SELECT 1 FROM macrogoal_erasure_private.requests WHERE user_id=s.owner) THEN RETURN false;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(s.owner::text,741829));
 SELECT * INTO t FROM rewards_private.cycles WHERE id=p_target AND owner=s.owner AND store=s.store AND product_id=s.product_id AND lineage_hash=s.lineage_hash AND cycle_start>=s.cycle_start AND status IN ('active','closed') FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO e FROM rewards_private.earned WHERE cycle_id=s.id FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM rewards_private.lineages WHERE owner=s.owner AND store=s.store AND product_id=s.product_id AND lineage_hash=s.lineage_hash)
 OR NOT EXISTS(SELECT 1 FROM rewards_private.pilot_members WHERE owner=s.owner AND treatment AND initial_store=s.store AND initial_product=s.product_id AND eligibility_checked_at IS NOT NULL)
 OR NOT EXISTS(SELECT 1 FROM rewards_private.products WHERE store=s.store AND product_id=s.product_id AND ready) THEN RETURN false; END IF;
 IF p_action='reserve' THEN RETURN e.state='earned' AND e.reserved_target_cycle_id IS NULL AND t.status='active' AND t.billing_at>statement_timestamp();END IF;
 IF p_action='apply' THEN RETURN e.state='processing' AND e.reserved_target_cycle_id=t.id AND e.google_response_hash IS NULL AND e.expected_old_expiry=t.billing_at AND t.billing_at>statement_timestamp(); END IF;
 IF p_action='confirm' THEN RETURN e.state='processing' AND e.reserved_target_cycle_id=t.id AND e.google_response_hash IS NOT NULL AND e.expected_new_expiry>statement_timestamp();END IF;
 IF p_action='free' THEN RETURN e.state='confirmed' AND e.reserved_target_cycle_id=t.id AND e.confirmation_ref_hash=e.google_response_hash AND e.expected_old_expiry=t.cycle_end AND e.expected_old_expiry<=statement_timestamp() AND e.confirmed_next_charge_at>statement_timestamp();END IF;
 RETURN false;
END $$;
CREATE FUNCTION public.rewards_worker_reserve_google_leased_v1(p_lease uuid,p_cycle uuid,p_old timestamptz,p_new timestamptz,p_etag_hash text,p_target uuid,p_lineage text,p_order_hash text) RETURNS text
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT public.rewards_android_fulfillment_guard_v1(p_lease,p_cycle,p_target,'reserve') THEN RETURN 'review';END IF;
 RETURN rewards_private.reserve_google_deferral(p_cycle,p_old,p_new,p_etag_hash,p_target,p_lineage,p_order_hash);
END $$;
CREATE FUNCTION public.rewards_worker_confirm_google_leased_v1(p_lease uuid,p_cycle uuid,p_target uuid,p_expiry timestamptz,p_ref_hash text) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT public.rewards_android_fulfillment_guard_v1(p_lease,p_cycle,p_target,'confirm') THEN RETURN false; END IF;
 RETURN rewards_private.confirm_google_deferral(p_cycle,p_expiry,p_ref_hash);
END $$;
CREATE FUNCTION public.rewards_worker_open_google_free_leased_v1(p_lease uuid,p_cycle uuid,p_target uuid,p_ref_hash text) RETURNS uuid
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t rewards_private.cycles%ROWTYPE;e rewards_private.earned%ROWTYPE;
BEGIN
 IF NOT public.rewards_android_fulfillment_guard_v1(p_lease,p_cycle,p_target,'free') THEN RETURN NULL;END IF;
 SELECT * INTO t FROM rewards_private.cycles WHERE id=p_target;
 SELECT * INTO e FROM rewards_private.earned WHERE cycle_id=p_cycle;
 IF e.confirmation_ref_hash IS DISTINCT FROM p_ref_hash THEN RETURN NULL; END IF;
 -- Free period is linked to the exact receipt, never a transaction or commission.
 RETURN rewards_private.begin_cycle(t.owner,t.store,t.product_id,t.lineage_hash,p_ref_hash,e.expected_old_expiry,e.confirmed_next_charge_at,t.timezone,'free',p_cycle);
END $$;
REVOKE ALL ON FUNCTION public.rewards_android_fulfillment_acquire_v1(),public.rewards_android_fulfillment_release_v1(uuid),public.rewards_android_fulfillment_guard_v1(uuid,uuid,uuid,text),public.rewards_worker_reserve_google_leased_v1(uuid,uuid,timestamptz,timestamptz,text,uuid,text,text),public.rewards_worker_confirm_google_leased_v1(uuid,uuid,uuid,timestamptz,text),public.rewards_worker_open_google_free_leased_v1(uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.rewards_android_fulfillment_acquire_v1(),public.rewards_android_fulfillment_release_v1(uuid),public.rewards_android_fulfillment_guard_v1(uuid,uuid,uuid,text),public.rewards_worker_reserve_google_leased_v1(uuid,uuid,timestamptz,timestamptz,text,uuid,text,text),public.rewards_worker_confirm_google_leased_v1(uuid,uuid,uuid,timestamptz,text),public.rewards_worker_open_google_free_leased_v1(uuid,uuid,uuid,text) TO service_role;
REVOKE ALL ON FUNCTION rewards_private.android_lease_valid(uuid) FROM PUBLIC,anon,authenticated,service_role;
-- Revoke unfenced mutation entrypoints. Linked receipts are still recorded via
-- the original durable service-only record RPC even if a lease expires mid-call.
REVOKE EXECUTE ON FUNCTION public.rewards_worker_reserve_google_v1(uuid,timestamptz,timestamptz,text,uuid,text,text), public.rewards_worker_confirm_google_v1(uuid,timestamptz,text) FROM service_role;
COMMIT;
