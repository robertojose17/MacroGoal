CREATE OR REPLACE FUNCTION public.account_erasure_receipt_status_v1(p_receipt uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when completed_at is not null then 'processed'
    else 'pending'
  end
  from macrogoal_erasure_private.requests
  where id = p_receipt
    and (completed_at is null or completed_at > now()-interval '90 days')
$function$
;
CREATE OR REPLACE FUNCTION public.account_erasure_request_v1(p_actor uuid, p_verified_aliases text[] DEFAULT '{}'::text[])
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id uuid; v_affiliate_review_at timestamptz; v_commission_link boolean;
begin
  if not macrogoal_erasure_private.rollout_actor_allowed(p_actor) then
    raise exception 'Account erasure is not enabled for this account';
  end if;
  -- Serialize intake with identity removal; no record for an absent or anonymous user.
  perform 1 from auth.users where id=p_actor and not is_anonymous for key share;
  if not found then raise exception 'Account required'; end if;
  if p_verified_aliases is null or cardinality(p_verified_aliases)>100
    or exists(select 1 from unnest(p_verified_aliases) v
      where v is null or v !~ '^[$]RCAnonymousID:[0-9A-Za-z_-]{1,120}$') then
    raise exception 'Unverified billing alias';
  end if;
  perform macrogoal_erasure_private.billing_locks(array[p_actor::text]||p_verified_aliases);
  -- Never retire an alias still in use by a different live application account.
  if exists(select 1 from public.subscriptions s
      where macrogoal_erasure_private.billing_normalize(s.user_id)<>p_actor::text
        and (s.revenuecat_app_user_id=any(p_verified_aliases) or
             s.revenuecat_original_app_user_id=any(p_verified_aliases))) then
    raise exception 'Unverified shared billing alias';
  end if;
  -- Either actor in a legacy commission or the buyer in a current one can
  -- submit a receipt without freezing billing or uploads while under review.
  v_commission_link := macrogoal_erasure_private.affiliate_commission_link(p_actor);
  insert into macrogoal_erasure_private.requests(user_id,affiliate_review_at)
    values(p_actor,case when v_commission_link then clock_timestamp() else null end)
    on conflict(user_id) do update set user_id=excluded.user_id
    returning id,affiliate_review_at into v_id,v_affiliate_review_at;
  if v_affiliate_review_at is not null and v_commission_link then return v_id; end if;
  insert into macrogoal_erasure_private.billing_tombstones(identity_key,request_id)
    select macrogoal_erasure_private.billing_key_id(v),v_id
    from unnest(array[p_actor::text]||p_verified_aliases) v on conflict do nothing;
  if exists(select 1 from unnest(p_verified_aliases) v
      where not macrogoal_erasure_private.billing_owns(p_actor,v)) then
    raise exception 'Unverified shared billing alias';
  end if;
  perform macrogoal_erasure_private.assert_supported_scope(p_actor);
  -- Re-entry after a separately verified resolution reuses the receipt and
  -- passes the full guard above. No timer or staff action bypasses the guard.
  if v_affiliate_review_at is not null then
    update macrogoal_erasure_private.requests
      set affiliate_review_at=null,next_attempt=clock_timestamp() where id=v_id;
  end if;
  return v_id;
end $function$
;
CREATE OR REPLACE FUNCTION macrogoal_erasure_private.rollout_actor_allowed(a uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select a is not null and exists(
    select 1 from macrogoal_erasure_private.rollout r
    where r.mode='live' or (r.mode='qa' and r.qa_user_id=a)
  )
$function$
;
