-- Candidate only. Not deployed. Preserve legacy one-time referral rate and hold;
-- this is NOT the partner affiliate ledger. No inferred list-price fallback.
-- Require the latest provider event, exact mirror cycle, current active profile,
-- and a positive provider-reported USD and local price. Explicit webhook
-- commission writer must also be routed through this same helper before rollout.
create schema if not exists macrogoal_authority_private;
revoke all on schema macrogoal_authority_private from public;
create or replace function macrogoal_authority_private.record_verified_legacy_referral_v2(p_owner uuid)
returns boolean language plpgsql security definer set search_path='' as $function$
declare
  s public.subscriptions%rowtype;
  e public.revenuecat_events%rowtype;
  rr public.referrals%rowtype;
  raw jsonb;
  price numeric;
  event_id text;
begin
  -- Exact current subscription only. Not a grant of entitlement.
  select * into s from public.subscriptions where user_id=p_owner::text;
  if not found or s.status is distinct from 'active' or s.environment is distinct from 'PRODUCTION'
    or coalesce(s.store,'') not in ('PLAY_STORE','APP_STORE') or s.product_id is null
    or s.purchased_at is null or s.expiration_at is null or s.expiration_at<=now()
  then return false; end if;
  -- Latest event of any type; an extension, trial, cancellation or refund
  -- cannot fall through to an older positive purchase.
  select * into e from public.revenuecat_events
  where app_user_id=p_owner::text or user_id=p_owner
  order by created_at desc nulls last, id desc limit 1;
  if not found then return false; end if;
  raw:=e.raw_event->'event';
  event_id:=raw->>'id';
  if raw is null or event_id is null or length(event_id) not between 1 and 255
    or e.event_type not in ('INITIAL_PURCHASE','RENEWAL')
    or raw->>'type' is distinct from e.event_type
    or raw->>'app_user_id' is distinct from p_owner::text
    or raw->>'environment' is distinct from 'PRODUCTION'
    or e.environment is distinct from 'PRODUCTION'
    or raw->>'store' is distinct from s.store or e.store is distinct from s.store
    or raw->>'product_id' is distinct from s.product_id or e.product_id is distinct from s.product_id
    or coalesce(raw->>'period_type','') not in ('NORMAL','INTRO')
    or e.purchased_at is distinct from s.purchased_at or e.expiration_at is distinct from s.expiration_at
    or jsonb_typeof(raw->'purchased_at_ms') is distinct from 'number'
    or jsonb_typeof(raw->'expiration_at_ms') is distinct from 'number'
    or jsonb_typeof(raw->'price') is distinct from 'number'
    or jsonb_typeof(raw->'price_in_purchased_currency') is distinct from 'number'
  then return false; end if;
  if (raw->>'purchased_at_ms')::numeric<>extract(epoch from s.purchased_at)*1000
    or (raw->>'expiration_at_ms')::numeric<>extract(epoch from s.expiration_at)*1000
    or (raw->>'price')::numeric<=0 or (raw->>'price_in_purchased_currency')::numeric<=0
  then return false; end if;
  price:=(raw->>'price')::numeric;
  -- Referrer and conversion are locked together. A prior ledger entry
  -- is never silently duplicated or edited.
  select * into rr from public.referrals
   where referred_id=p_owner and converted_to_premium=false order by id limit 1 for update;
  if not found or exists(select 1 from public.referral_commissions where referred_id=p_owner) then return false; end if;
  insert into public.referral_commissions(referrer_id,referred_id,referral_id,revenuecat_event_id,product_id,purchase_amount,commission_amount,status,available_at)
  values(rr.referrer_id,rr.referred_id,rr.id,'verified_rc:'||event_id,s.product_id,price,round(price*0.35,2),'pending',now()+interval '35 days')
  on conflict(revenuecat_event_id) do nothing;
  if not found then return false; end if;
  update public.referrals set converted_to_premium=true,premium_converted_at=now() where id=rr.id;
  return true;
end
$function$;
revoke all on function macrogoal_authority_private.record_verified_legacy_referral_v2(uuid) from public;
create or replace function public.handle_subscription_activated()
returns trigger language plpgsql security definer set search_path='' as $function$
begin
  if new.status='active' and (tg_op='INSERT' or old.status is distinct from 'active') then
    perform macrogoal_authority_private.record_verified_legacy_referral_v2(new.user_id::uuid);
  end if;
  return new;
end
$function$;
create or replace function public.handle_user_becomes_premium()
returns trigger language plpgsql security definer set search_path='' as $function$
begin
  if new.user_type='premium' and old.user_type is distinct from 'premium' then
    perform macrogoal_authority_private.record_verified_legacy_referral_v2(new.id);
  end if;
  return new;
end
$function$;
