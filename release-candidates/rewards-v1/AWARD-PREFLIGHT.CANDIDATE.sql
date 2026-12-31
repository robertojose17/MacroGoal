-- Source-only candidate; never deploy automatically. Apply after FOUNDATION, PILOT,
-- and PAID-INGRESS in an isolated test. A bounded selector, not a scheduler.
BEGIN;
CREATE FUNCTION public.rewards_due_google_award_preflight_v1(p_limit integer DEFAULT 3)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE lim integer:=least(3,greatest(1,coalesce(p_limit,3))); rows jsonb; unknown_count integer;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM rewards_private.program WHERE singleton AND capture_enabled AND billing_enabled) THEN
  RETURN jsonb_build_object('state','closed','candidates','[]'::jsonb,'unknown',0);
 END IF;
 SELECT count(*)::int INTO unknown_count FROM rewards_private.earned e
 JOIN rewards_private.cycles s ON s.id=e.cycle_id WHERE s.store='android'
 AND e.state='processing' AND e.google_response_hash IS NULL;
 WITH possible AS (
 SELECT e.cycle_id AS award_id,t.id AS target_id,s.owner,s.lineage_hash,
  t.cycle_start AS target_start,t.billing_at,t.period_kind, e.expected_old_expiry,
  e.expected_new_expiry,e.expected_etag_hash,e.google_order_hash,e.google_response_hash,
  CASE WHEN e.state IN ('processing','confirmed') THEN 'receipt' ELSE 'earned' END AS mode,
 CASE WHEN e.state='confirmed' THEN 'free' WHEN e.state='processing' THEN 'confirm' ELSE 'apply' END AS action,
  row_number() OVER(PARTITION BY s.owner ORDER BY (e.state='confirmed') DESC,(e.state='processing') DESC,s.cycle_start,s.id) AS position
 FROM rewards_private.earned e
 JOIN rewards_private.cycles s ON s.id=e.cycle_id AND s.store='android'
  AND s.product_id='macrogoal_premium:01-monthly' AND s.status IN ('active','closed')
 JOIN rewards_private.cycles t ON t.owner=s.owner AND t.store=s.store AND t.product_id=s.product_id
  AND t.lineage_hash=s.lineage_hash AND t.cycle_start>=s.cycle_start AND
  ((e.state='earned' AND t.status='active') OR
   (e.state IN ('processing','confirmed') AND t.id=e.reserved_target_cycle_id AND t.status IN ('active','closed')))
 JOIN rewards_private.lineages l ON l.store=s.store AND l.product_id=s.product_id
  AND l.lineage_hash=s.lineage_hash AND l.owner=s.owner
 JOIN rewards_private.pilot_members m ON m.owner=s.owner AND m.treatment
  AND m.initial_store=s.store AND m.initial_product=s.product_id AND m.eligibility_checked_at IS NOT NULL
 JOIN auth.users au ON au.id=s.owner AND NOT au.is_anonymous
 WHERE public.account_erasure_media_allowed_v1(s.owner)
 AND NOT EXISTS(SELECT 1 FROM macrogoal_erasure_private.requests r WHERE r.user_id=s.owner)
 AND EXISTS(SELECT 1 FROM rewards_private.products p WHERE p.store=s.store AND p.product_id=s.product_id AND p.ready)
 AND (t.period_kind='paid' OR EXISTS(
   SELECT 1 FROM rewards_private.earned prior WHERE prior.cycle_id=t.source_reward_cycle_id
    AND prior.state='confirmed' AND prior.confirmation_ref_hash=t.proof_id
    AND prior.expected_old_expiry=t.cycle_start AND prior.confirmed_next_charge_at=t.cycle_end
 ))
 AND (
 (e.state='earned' AND e.reserved_target_cycle_id IS NULL AND e.google_response_hash IS NULL
  AND t.billing_at>statement_timestamp() AND NOT EXISTS(
   SELECT 1 FROM rewards_private.earned other WHERE other.reserved_target_cycle_id=t.id)
  AND NOT EXISTS(SELECT 1 FROM rewards_private.earned older JOIN rewards_private.cycles oc ON oc.id=older.cycle_id
   WHERE oc.owner=s.owner AND oc.store=s.store AND oc.product_id=s.product_id AND oc.lineage_hash=s.lineage_hash
   AND oc.cycle_start<s.cycle_start AND older.state IN ('earned','processing','awaiting_apple','review')))
 OR
 (e.state='processing' AND e.google_response_hash IS NOT NULL AND e.google_order_hash IS NOT NULL
  AND e.expected_etag_hash IS NOT NULL AND e.expected_old_expiry=t.billing_at
  AND e.expected_new_expiry>statement_timestamp())
 OR
 (e.state='confirmed' AND e.google_response_hash=e.confirmation_ref_hash AND e.google_order_hash IS NOT NULL
  AND e.expected_etag_hash IS NOT NULL AND e.expected_old_expiry=t.cycle_end AND e.expected_old_expiry=t.billing_at
  AND e.expected_old_expiry<=statement_timestamp() AND e.confirmed_next_charge_at=e.expected_new_expiry
  AND e.expected_new_expiry>statement_timestamp() AND NOT EXISTS(SELECT 1 FROM rewards_private.cycles f WHERE f.source_reward_cycle_id=e.cycle_id))
 )
 ), bound AS (
 SELECT c.*, paid.order_id,paid.paid_start,paid.paid_end
 FROM possible c CROSS JOIN LATERAL (
 SELECT i.notice->>'transaction_id' AS order_id,p.cycle_start AS paid_start,p.cycle_end AS paid_end
 FROM rewards_private.cycles p JOIN rewards_private.paid_ingress i ON i.cycle_id=p.id AND i.event_id=p.proof_id AND i.owner=c.owner
 WHERE p.owner=c.owner AND p.store='android' AND p.product_id='macrogoal_premium:01-monthly'
 AND p.lineage_hash=c.lineage_hash AND p.period_kind='paid' AND p.status IN ('active','closed')
 AND ((c.period_kind='paid' AND p.id=c.target_id) OR (c.period_kind='free' AND p.cycle_end<=c.target_start))
 AND i.notice->>'app_user_id'=c.owner::text AND i.notice->>'product_id'='macrogoal_premium:01-monthly'
 AND i.notice->>'store'='PLAY_STORE' AND i.notice->>'environment'='PRODUCTION'
 AND i.notice->>'type' IN ('INITIAL_PURCHASE','RENEWAL')
 AND i.notice->>'transaction_id' ~ '^GPA[.][0-9]{4}-[0-9]{4}-[0-9]{4}-[0-9]{5}([.][.][0-9]+)?$'
 ORDER BY p.cycle_start DESC,p.id LIMIT 1
 ) paid WHERE c.position=1
 ORDER BY (c.mode='receipt') DESC,c.billing_at,c.award_id LIMIT lim
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object(
  'awardCycleId',award_id,'targetCycleId',target_id,'owner',owner,'lineageHash',lineage_hash,
  'targetStart',target_start,'billingAt',billing_at,'periodKind',period_kind,
  'mode',mode,'action',action,'orderId',order_id,'paidStart',paid_start,'paidEnd',paid_end,
  'oldExpiry',expected_old_expiry,'newExpiry',expected_new_expiry,'originalEtagHash',expected_etag_hash,
  'orderHash',google_order_hash,'proofHash',google_response_hash
 ) ORDER BY (mode='receipt') DESC,billing_at,award_id),'[]'::jsonb) INTO rows FROM bound;
 RETURN jsonb_build_object('state','ready','candidates',rows,'unknown',unknown_count);
END $$;
REVOKE ALL ON FUNCTION public.rewards_due_google_award_preflight_v1(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rewards_due_google_award_preflight_v1(integer) TO service_role;
COMMIT;
