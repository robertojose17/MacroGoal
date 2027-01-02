-- OFFLINE candidate only. Do not apply until fresh provider proof path,
-- complete webhook ordering/erasure integration and ledger audit are approved.
-- Must be installed alongside strict commission writer; no calendar/billing calls.
create table rewards_private.webhook_convergence (
 provider_event_id text primary key check(length(provider_event_id) between 1 and 255),
 raw_event_id uuid not null unique references public.revenuecat_events(id) on delete cascade,
 completed_at timestamptz not null default now()
);
alter table rewards_private.webhook_convergence enable row level security;
revoke all on rewards_private.webhook_convergence from public,anon,authenticated,service_role;

-- The caller must first read the current Google + RevenueCat authority and
-- exact local versions, then call once. Synthetic proof is not authorization.
-- This handles an existing matching monthly subscription only, not first
-- purchase, transfers, cancellation, other stores or stale/ambiguous evidence.
create function public.rewards_converge_existing_google_monthly_v1(
 p_payload jsonb, p_owner uuid, p_verified_expiry timestamptz, p_verified_at timestamptz,
 p_expected_subscription_updated_at timestamptz, p_expected_profile_updated_at timestamptz
) returns text language plpgsql security definer set search_path='' as $function$
declare
 e jsonb:=p_payload->'event'; k text:=e->>'id'; typ text:=e->>'type';
 s public.subscriptions%rowtype; u public.users%rowtype;
 prior jsonb; rawid uuid; expires timestamptz; purchased timestamptz;
 amount numeric:=0; decision text;
begin
 if not exists(select 1 from rewards_private.program where billing_enabled) then return 'closed'; end if;
 if k is null or length(k) not between 1 and 255 or p_owner is null
   or coalesce(typ,'') not in ('RENEWAL','SUBSCRIPTION_EXTENDED')
   or e->>'app_user_id' is distinct from p_owner::text
   or e->>'environment' is distinct from 'PRODUCTION'
   or e->>'store' is distinct from 'PLAY_STORE'
   or e->>'product_id' is distinct from 'macrogoal_premium:01-monthly'
   or jsonb_typeof(e->'expiration_at_ms') is distinct from 'number'
   or jsonb_typeof(e->'purchased_at_ms') is distinct from 'number'
 then return 'unverified'; end if;
 -- Acquire the same erasure identity locks via the real fence RPC; this
 -- holds them until the entire database transaction commits.
 decision:=public.account_erasure_billing_event_v1(p_payload);
 if decision in ('blocked','duplicate') then return 'erased'; end if;
 if decision is distinct from 'pass' then return 'unverified'; end if;
 if not public.account_erasure_media_allowed_v1(p_owner) then return 'unverified'; end if;
 if not exists(select 1 from auth.users where id=p_owner and not is_anonymous) then return 'unverified'; end if;
 -- Global provider-ID serialization, in addition to the identity locks.
 perform pg_advisory_xact_lock(hashtextextended(k,19270102));
 select r.raw_event into prior from rewards_private.webhook_convergence c join public.revenuecat_events r on r.id=c.raw_event_id where c.provider_event_id=k;
 if found then
   if prior is distinct from p_payload then return 'conflict'; end if;
   return 'complete';
 end if;
 -- Never infer completion of a legacy raw event. Reconcile separately.
 if exists(select 1 from public.revenuecat_events where raw_event#>>'{event,id}'=k) then return 'legacy_unverified'; end if;
 expires:=to_timestamp((e->>'expiration_at_ms')::numeric/1000);
 purchased:=to_timestamp((e->>'purchased_at_ms')::numeric/1000);
 if p_verified_at is null or p_verified_at not between clock_timestamp()-interval '60 seconds' and clock_timestamp()+interval '5 seconds'
   or p_verified_expiry is distinct from expires or expires<=clock_timestamp() or purchased>=expires
 then return 'unverified'; end if;
 if typ='RENEWAL' then
   if e->>'period_type' not in ('NORMAL','INTRO') or coalesce(e->>'period_type','')=''
     or jsonb_typeof(e->'price') is distinct from 'number'
     or jsonb_typeof(e->'price_in_purchased_currency') is distinct from 'number'
   then return 'unverified'; end if;
   if (e->>'price')::numeric<=0 or (e->>'price_in_purchased_currency')::numeric<=0 then return 'unverified'; end if;
   amount:=(e->>'price')::numeric;
 end if;
 -- A late event can never reduce access previously saved by a newer event.
 select * into s from public.subscriptions where user_id=p_owner::text for update;
 if not found or s.status is distinct from 'active'
   or s.product_id is distinct from 'macrogoal_premium:01-monthly'
   or s.store is distinct from 'PLAY_STORE' or s.environment is distinct from 'PRODUCTION'
   or s.revenuecat_app_user_id is distinct from p_owner::text
   or s.expiration_at is null or s.expiration_at>expires
   or s.current_period_end>expires or s.purchased_at>purchased
   or s.updated_at is distinct from p_expected_subscription_updated_at
 then return 'reconcile'; end if;
 select * into u from public.users where id=p_owner for update;
 if not found or u.updated_at is distinct from p_expected_profile_updated_at then return 'reconcile'; end if;
 -- All three writes and the completion marker commit or roll back together.
 insert into public.revenuecat_events(event_type,app_user_id,original_app_user_id,product_id,period_type,purchased_at,expiration_at,store,environment,price_in_purchased_currency,currency,amount_usd,raw_event,event_data)
 values(typ,p_owner::text,e->>'original_app_user_id',s.product_id,e->>'period_type',purchased,expires,s.store,'PRODUCTION',
  case when typ='RENEWAL' then (e->>'price_in_purchased_currency')::numeric else 0 end,e->>'currency',amount,p_payload,p_payload)
 returning id into rawid;
 if rawid is null then raise exception 'raw insert blocked'; end if;
 update public.subscriptions set expiration_at=expires,current_period_end=expires,
  purchased_at=case when typ='RENEWAL' then purchased else s.purchased_at end,
  current_period_start=case when typ='RENEWAL' then purchased else s.current_period_start end,
  updated_at=clock_timestamp()
 where user_id=p_owner::text and updated_at is not distinct from p_expected_subscription_updated_at;
 if not found then raise exception 'mirror update blocked'; end if;
 update public.users set user_type='premium',updated_at=clock_timestamp()
 where id=p_owner and updated_at is not distinct from p_expected_profile_updated_at;
 if not found then raise exception 'profile update blocked'; end if;
 -- Strict trigger helper only; no commission for extension. This also
 -- handles paid renewal when the profile was already Premium.
 if typ='RENEWAL' then perform macrogoal_authority_private.record_verified_legacy_referral_v2(p_owner); end if;
 insert into rewards_private.webhook_convergence(provider_event_id,raw_event_id) values(k,rawid);
 return 'complete';
end
$function$;
revoke all on function public.rewards_converge_existing_google_monthly_v1(jsonb,uuid,timestamptz,timestamptz,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.rewards_converge_existing_google_monthly_v1(jsonb,uuid,timestamptz,timestamptz,timestamptz,timestamptz) to service_role;
