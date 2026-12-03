-- Reviewed rollout only. Intentionally not in the auto-deployed migrations directory.
begin;
-- A dry rollout must never wait indefinitely behind normal production writes.
set local lock_timeout = '750ms';
set local statement_timeout = '5s';
create schema macrogoal_erasure_private;
revoke all on schema macrogoal_erasure_private from public, anon, authenticated, service_role;
-- Nothing is enabled on install. The operator independently selects a
-- disposable QA account or deliberately enables the public rollout.
create table macrogoal_erasure_private.rollout (
  singleton boolean primary key default true check(singleton),
  mode text not null check(mode in ('qa','live')),
  qa_user_id uuid,
  check ((mode='qa') = (qa_user_id is not null))
);
alter table macrogoal_erasure_private.rollout enable row level security;
revoke all on macrogoal_erasure_private.rollout from public,anon,authenticated,service_role;
create function macrogoal_erasure_private.rollout_actor_allowed(a uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select a is not null and exists(
    select 1 from macrogoal_erasure_private.rollout r
    where r.mode='live' or (r.mode='qa' and r.qa_user_id=a)
  )
$$;
revoke execute on function macrogoal_erasure_private.rollout_actor_allowed(uuid)
  from public,anon,authenticated,service_role;

create table macrogoal_erasure_private.requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique,
  accepted_at timestamptz not null default clock_timestamp(),
  locked_at timestamptz,
  affiliate_review_at timestamptz,
  next_attempt timestamptz not null default clock_timestamp(),
  lease_id uuid,
  leased_until timestamptz,
  failures integer not null default 0,
  last_failure text,
  completed_at timestamptz,
  check ((user_id is null) = (completed_at is not null)),
  check ((lease_id is null) = (leased_until is null)),
  check (affiliate_review_at is null or (locked_at is null and lease_id is null and completed_at is null))
);
alter table macrogoal_erasure_private.requests enable row level security;
revoke all on macrogoal_erasure_private.requests from public, anon, authenticated, service_role;
create index account_erasure_due_idx on macrogoal_erasure_private.requests(next_attempt)
  where completed_at is null and affiliate_review_at is null;

-- Billing fence. Raw customer identities are not retained here after erasure.
create table macrogoal_erasure_private.billing_key (singleton boolean primary key check(singleton), secret bytea not null);
insert into macrogoal_erasure_private.billing_key values(true,extensions.gen_random_bytes(32));
create table macrogoal_erasure_private.billing_tombstones (
  identity_key bytea primary key,
  request_id uuid not null references macrogoal_erasure_private.requests
);
create table macrogoal_erasure_private.billing_receipts (provider_key bytea primary key);
create table macrogoal_erasure_private.billing_reconcile (
  provider_key bytea not null references macrogoal_erasure_private.billing_receipts,
  owner_id uuid not null references auth.users on delete cascade,
  lease_id uuid, leased_until timestamptz,
  attempts integer not null default 0, next_attempt timestamptz not null default clock_timestamp(),
  primary key(provider_key,owner_id)
);
alter table macrogoal_erasure_private.billing_key enable row level security;
alter table macrogoal_erasure_private.billing_tombstones enable row level security;
alter table macrogoal_erasure_private.billing_receipts enable row level security;
alter table macrogoal_erasure_private.billing_reconcile enable row level security;
revoke all on all tables in schema macrogoal_erasure_private from public,anon,authenticated,service_role;

create function macrogoal_erasure_private.billing_normalize(v text) returns text
language sql immutable set search_path='' as $$
  select case when v ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then lower(v) else v end
$$;
create function macrogoal_erasure_private.billing_payload_ids(p jsonb) returns text[]
language sql immutable set search_path='' as $$
  select coalesce(array_agg(distinct macrogoal_erasure_private.billing_normalize(v #>> '{}')),array[]::text[])
  from (
    select p#>'{event,app_user_id}' v union all select p#>'{event,original_app_user_id}' union all
    select jsonb_path_query(p,'$.event.aliases[*]') union all
    select jsonb_path_query(p,'$.event.transferred_from[*]') union all
    select jsonb_path_query(p,'$.event.transferred_to[*]')
  ) x where jsonb_typeof(v)='string'
$$;
create function macrogoal_erasure_private.billing_key_id(v text, domain text default 'identity') returns bytea
language sql stable security definer set search_path='' as $$
  select extensions.hmac(convert_to(domain||':'||v,'UTF8'),secret,'sha256')
  from macrogoal_erasure_private.billing_key where singleton
$$;
create function macrogoal_erasure_private.billing_locks(ids text[]) returns void
language plpgsql security definer set search_path='' as $$
declare k bigint;
begin
  for k in
    select distinct hashtextextended(encode(macrogoal_erasure_private.billing_key_id(
      macrogoal_erasure_private.billing_normalize(v)),'hex'),660)
    from unnest(ids) v where v is not null order by 1
  loop perform pg_advisory_xact_lock(k); end loop;
end $$;
create function macrogoal_erasure_private.billing_blocked(v text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from macrogoal_erasure_private.billing_tombstones t
    where t.identity_key=macrogoal_erasure_private.billing_key_id(macrogoal_erasure_private.billing_normalize(v)))
$$;

-- Match only this request's canonical UUID and verified private aliases.
create function macrogoal_erasure_private.billing_owns(a uuid,v text) returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce(macrogoal_erasure_private.billing_normalize(v)=a::text,false) or exists(
    select 1 from macrogoal_erasure_private.billing_tombstones t
    join macrogoal_erasure_private.requests r on r.id=t.request_id
    where r.user_id=a and
      t.identity_key=macrogoal_erasure_private.billing_key_id(macrogoal_erasure_private.billing_normalize(v))
  )
$$;

create function public.account_erasure_billing_needs_aliases_v1(p_actor uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.subscriptions where user_id=p_actor::text)
    or exists(select 1 from public.users where id=p_actor and user_type='premium')
    or exists(select 1 from public.revenuecat_events where user_id=p_actor
      or macrogoal_erasure_private.billing_normalize(app_user_id)=p_actor::text)
$$;
revoke execute on function public.account_erasure_billing_needs_aliases_v1(uuid) from public,anon,authenticated,service_role;
grant execute on function public.account_erasure_billing_needs_aliases_v1(uuid) to service_role;

-- Locks and check run in one write transaction. Dedup/outbox contain only a keyed
-- provider receipt and surviving local identities (cascading on their erasure).
create function public.account_erasure_billing_event_v1(p_payload jsonb) returns text
language plpgsql security definer set search_path='' as $$
declare
  ids text[]:=macrogoal_erasure_private.billing_payload_ids(p_payload);
  rev text:=p_payload#>>'{event,id}';
  key bytea;
  live_ids text[];
begin
  perform macrogoal_erasure_private.billing_locks(ids);
  if not exists(select 1 from unnest(ids) v where macrogoal_erasure_private.billing_blocked(v)) then
    return 'pass';
  end if;
  -- Row-level triggers also enforce the privacy fence if a legacy writer skips this RPC.
  if rev is null or rev='' then return 'blocked'; end if;
  key:=macrogoal_erasure_private.billing_key_id(rev,'receipt');
  insert into macrogoal_erasure_private.billing_receipts values(key) on conflict do nothing;
  if not found then return 'duplicate'; end if;
  if p_payload#>>'{event,type}' = 'TRANSFER' then
    select array_agg(x) into live_ids from (
      select macrogoal_erasure_private.billing_normalize(v #>> '{}') x from (
        select jsonb_path_query(p_payload,'$.event.transferred_from[*]') v union all
        select jsonb_path_query(p_payload,'$.event.transferred_to[*]')
      ) e where jsonb_typeof(v)='string'
    ) y;
  else
    live_ids:=array[macrogoal_erasure_private.billing_normalize(p_payload#>>'{event,app_user_id}')];
  end if;
  insert into macrogoal_erasure_private.billing_reconcile(provider_key,owner_id)
  select key,u.id from auth.users u
    join (
      select v id from unnest(live_ids) v
      union
      -- A local alias is only a hint to schedule a read of a surviving account.
      -- It does not authorize a grant; the worker verifies current provider access.
      select macrogoal_erasure_private.billing_normalize(s.user_id) id from public.subscriptions s
      where s.revenuecat_app_user_id=any(live_ids) or s.revenuecat_original_app_user_id=any(live_ids)
    ) a on a.id=u.id::text
    where not u.is_anonymous and not macrogoal_erasure_private.billing_blocked(u.id::text)
  on conflict do nothing;
  return 'blocked';
end $$;
revoke execute on function public.account_erasure_billing_event_v1(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.account_erasure_billing_event_v1(jsonb) to service_role;

create function macrogoal_erasure_private.billing_event_fence() returns trigger
language plpgsql security definer set search_path='' as $$
declare ids text[]:=macrogoal_erasure_private.billing_payload_ids(new.raw_event) ||
  macrogoal_erasure_private.billing_payload_ids(new.event_data) ||
  array[new.user_id::text,new.app_user_id,new.original_app_user_id];
begin
  perform macrogoal_erasure_private.billing_locks(ids);
  if exists(select 1 from unnest(ids) v where macrogoal_erasure_private.billing_blocked(v)) then
    if tg_op='INSERT' then
      perform public.account_erasure_billing_event_v1(case when new.raw_event#>>'{event,id}' is not null
        then new.raw_event else new.event_data end);
      return null;
    end if;
    return null;
  end if;
  return new;
end $$;
create trigger account_erasure_event_fence before insert or update on public.revenuecat_events
for each row execute function macrogoal_erasure_private.billing_event_fence();

create function macrogoal_erasure_private.billing_subscription_fence() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform macrogoal_erasure_private.billing_locks(array[new.user_id,new.revenuecat_app_user_id,new.revenuecat_original_app_user_id]);
  if macrogoal_erasure_private.billing_blocked(new.user_id) or
    macrogoal_erasure_private.billing_blocked(new.revenuecat_app_user_id) then return null; end if;
  if macrogoal_erasure_private.billing_blocked(new.revenuecat_original_app_user_id) then
    new.revenuecat_original_app_user_id:=null;
  end if;
  return new;
end $$;
create trigger account_erasure_subscription_fence before insert or update on public.subscriptions
for each row execute function macrogoal_erasure_private.billing_subscription_fence();
revoke execute on all functions in schema macrogoal_erasure_private from public,anon,authenticated,service_role;

create function macrogoal_erasure_private.billing_clean(a uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  -- Store subscriptions are not cancelled or refunded here. Store-side purchases
  -- and scoped financial ledgers are distinct from per-app access state.
  delete from public.subscriptions where macrogoal_erasure_private.billing_normalize(user_id)=a::text;
  update public.subscriptions set
    revenuecat_original_app_user_id=case when macrogoal_erasure_private.billing_owns(a,revenuecat_original_app_user_id) then null else revenuecat_original_app_user_id end,
    revenuecat_app_user_id=case when macrogoal_erasure_private.billing_owns(a,revenuecat_app_user_id) then null else revenuecat_app_user_id end
    where macrogoal_erasure_private.billing_normalize(user_id)<>a::text and (
      macrogoal_erasure_private.billing_owns(a,revenuecat_original_app_user_id) or
      macrogoal_erasure_private.billing_owns(a,revenuecat_app_user_id));
  update public.revenuecat_events set
    user_id=case when user_id=a then null else user_id end,
    app_user_id=case when macrogoal_erasure_private.billing_owns(a,app_user_id) then null else app_user_id end,
    original_app_user_id=case when macrogoal_erasure_private.billing_owns(a,original_app_user_id) then null else original_app_user_id end,
    raw_event='{}'::jsonb,event_data='{}'::jsonb
  where user_id=a or exists(select 1 from unnest(macrogoal_erasure_private.billing_payload_ids(raw_event) ||
    macrogoal_erasure_private.billing_payload_ids(event_data) || array[app_user_id,original_app_user_id]) v
    where macrogoal_erasure_private.billing_owns(a,v));
end $$;
revoke execute on function macrogoal_erasure_private.billing_clean(uuid) from public,anon,authenticated,service_role;

create function public.account_erasure_billing_claim_v1(p_allowed uuid[])
returns table(provider_key text,owner_id uuid,lease_id uuid,updated_at timestamptz)
language sql security definer set search_path='' as $$
  with due as (
    select r.provider_key,r.owner_id,u.updated_at from macrogoal_erasure_private.billing_reconcile r
    join public.users u on u.id=r.owner_id
    where r.next_attempt<=clock_timestamp() and (r.leased_until is null or r.leased_until<=clock_timestamp())
      and (p_allowed is null or r.owner_id=any(p_allowed))
      and not macrogoal_erasure_private.billing_blocked(r.owner_id::text)
    order by r.next_attempt,r.owner_id,r.provider_key for update of r skip locked limit 1
  ), leased as (
    update macrogoal_erasure_private.billing_reconcile r
    set lease_id=gen_random_uuid(),leased_until=clock_timestamp()+interval '2 minutes'
    from due d where (r.provider_key,r.owner_id)=(d.provider_key,d.owner_id)
    returning r.provider_key,r.owner_id,r.lease_id,d.updated_at
  ) select encode(provider_key,'hex'),owner_id,lease_id,updated_at from leased
$$;

create function public.account_erasure_billing_apply_v1(
  p_key text,p_owner uuid,p_lease uuid,p_expected_updated_at timestamptz,
  p_active boolean,p_observed_at timestamptz
) returns boolean language plpgsql security definer set search_path='' as $$
declare k bytea:=decode(p_key,'hex'); applied boolean:=false;
begin
  perform macrogoal_erasure_private.billing_locks(array[p_owner::text]);
  perform 1 from macrogoal_erasure_private.billing_reconcile r
  where (r.provider_key,r.owner_id,r.lease_id)=(k,p_owner,p_lease)
    and r.leased_until>clock_timestamp() for update;
  if not found then return false; end if;

  if macrogoal_erasure_private.billing_blocked(p_owner::text) then
    delete from macrogoal_erasure_private.billing_reconcile r where (r.provider_key,r.owner_id)=(k,p_owner);
    return false;
  end if;
  -- Positive-only here: provider outages, incomplete and negative readings
  -- never revoke access based on a transfer. Ordinary subscription sync's
  -- existing independent provider-and-mirror rules still handle expiration.
  if p_active is true and p_observed_at between clock_timestamp()-interval '60 seconds'
    and clock_timestamp()+interval '5 seconds' then
    update public.users set user_type='premium',updated_at=clock_timestamp()
    where id=p_owner and updated_at is not distinct from p_expected_updated_at;
    applied:=found;
  end if;
  if applied then
    delete from macrogoal_erasure_private.billing_reconcile r where (r.provider_key,r.owner_id)=(k,p_owner);
  else
    update macrogoal_erasure_private.billing_reconcile r set
      lease_id=null,leased_until=null,attempts=r.attempts+1,
      next_attempt=clock_timestamp()+make_interval(mins=>least(360,2^least(r.attempts,9))::integer)
    where (r.provider_key,r.owner_id)=(k,p_owner);
  end if;
  return applied;
end $$;
revoke execute on function public.account_erasure_billing_claim_v1(uuid[]),public.account_erasure_billing_apply_v1(text,uuid,uuid,timestamptz,boolean,timestamptz) from public,anon,authenticated,service_role;
grant execute on function public.account_erasure_billing_claim_v1(uuid[]),public.account_erasure_billing_apply_v1(text,uuid,uuid,timestamptz,boolean,timestamptz) to service_role;

-- Match only the exact upload paths used by BarcodeRecoveryScreen. A bucket
-- name or a UUID prefix alone is not proof that a file belongs to this flow.
create function macrogoal_erasure_private.scanner_owner(b text,n text) returns uuid
language sql immutable strict set search_path='' as $$
  select case
    when b='food-photos' and n ~ '^submissions/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9]{13}_(front|label)[.]jpg$'
      then split_part(n,'/',2)::uuid
    when b='package-recovery-private' and n ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}-(front|label)[.]jpg$'
      then split_part(n,'/',1)::uuid
  end
$$;

-- Prevent a concurrent or stale catalog promotion from attaching a photo
-- after its owner asked for erasure. Serialize against the same owner lock
-- used at intake; reject changed references only, never existing catalog rows.
create function macrogoal_erasure_private.scanner_reference_fence() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  changed text;
  keys text[];
begin
  if tg_table_name='food_items' then
    if tg_op='UPDATE' and new.image_url is not distinct from old.image_url then return new; end if;
    changed:=new.image_url;
  else
    if tg_op='UPDATE' then
      changed:=concat_ws(' ',
        case when new.photo_front_url is distinct from old.photo_front_url then new.photo_front_url end,
        case when new.photo_label_url is distinct from old.photo_label_url then new.photo_label_url end,
        case when new.extracted_data is distinct from old.extracted_data then new.extracted_data::text end);
    else
      changed:=concat_ws(' ',new.photo_front_url,new.photo_label_url,new.extracted_data::text);
    end if;
  end if;
  select array_agg(distinct matches[1]) into keys
    from regexp_matches(changed,
      '(?:food-photos/submissions|package-recovery-private)/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})/',
      'gi') as matches;
  if tg_table_name='food_submissions' then
    if new.submitted_by_user_id is not null then
      keys:=coalesce(keys,array[]::text[])||new.submitted_by_user_id::text;
    end if;
  end if;
  if keys is not null then
    perform macrogoal_erasure_private.billing_locks(keys);
    if exists(select 1 from unnest(keys) v where macrogoal_erasure_private.billing_blocked(v)) then
      raise exception 'Scanner photo is no longer available for catalog use';
    end if;
  end if;
  return new;
end $$;
revoke execute on function macrogoal_erasure_private.scanner_owner(text,text),
  macrogoal_erasure_private.scanner_reference_fence() from public,anon,authenticated,service_role;
create trigger account_erasure_food_photo_reference_v1
  before insert or update of image_url on public.food_items
  for each row execute function macrogoal_erasure_private.scanner_reference_fence();
create trigger account_erasure_submission_photo_reference_v1
  before insert or update of photo_front_url,photo_label_url,extracted_data,status,food_item_id,submitted_by_user_id
  on public.food_submissions
  for each row execute function macrogoal_erasure_private.scanner_reference_fence();

create function macrogoal_erasure_private.scanner_storage_scope(a uuid) returns boolean
language sql set search_path='' as $$
  with target as materialized (
    select o.bucket_id,o.name,o.owner_id,o.owner,o.is_versioned,o.archived_at
    from storage.objects o
    where ((o.bucket_id='food-photos' and o.name like 'submissions/'||a::text||'/%')
      or (o.bucket_id='package-recovery-private' and o.name like a::text||'/%'))
      and macrogoal_erasure_private.scanner_owner(o.bucket_id,o.name)=a
  )
  select not exists (
    select 1 from target t where
      (t.owner_id is not null and t.owner_id<>a::text) or (t.owner is not null and t.owner<>a)
      or t.is_versioned or t.archived_at is not null
      or exists(select 1 from public.food_items f where strpos(f.image_url,t.bucket_id||'/'||t.name)>0)
      or exists(select 1 from public.food_submissions f where
        not coalesce(f.submitted_by_user_id=a and f.status='pending' and f.food_item_id is null,false)
        and (strpos(f.photo_front_url,t.bucket_id||'/'||t.name)>0
        or strpos(f.photo_label_url,t.bucket_id||'/'||t.name)>0
        or strpos(f.extracted_data::text,t.bucket_id||'/'||t.name)>0))
  )
$$;
revoke execute on function macrogoal_erasure_private.scanner_storage_scope(uuid) from public,anon,authenticated,service_role;

-- Both current and legacy commissions can retain an account identifier.
-- Share this predicate so intake and worker cannot disagree on those paths.
create function macrogoal_erasure_private.affiliate_commission_link(a uuid)
returns boolean language sql stable set search_path='' as $$
  select exists(select 1 from public.affiliate_commissions where customer_user_id=a)
      or exists(select 1 from public.referral_commissions where referred_id=a or referrer_id=a)
$$;
revoke execute on function macrogoal_erasure_private.affiliate_commission_link(uuid)
  from public,anon,authenticated,service_role;

create function macrogoal_erasure_private.assert_supported_scope(a uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  -- Referral/administrative, shared catalog, and unproven billing aliases cannot be guessed.
  -- Detect them before any irreversible operation; the queue retries visibly rather than silently skipping.
  if exists(select 1 from public.users where id=a and is_admin)
     or exists(select 1 from public.affiliate_profiles where user_id=a)
     or macrogoal_erasure_private.affiliate_commission_link(a)
     or exists(select 1 from public.affiliate_applications where reviewed_by=a)
     or exists(select 1 from public.affiliate_payouts where created_by=a)
     or exists(select 1 from public.affiliate_settings where updated_by=a)
     or exists(select 1 from public.referral_codes where affiliate_approved_by=a)
     or exists(select 1 from entitlement_cache_candidate.observation_bindings where approved_actor=a)
     or exists(select 1 from entitlement_cache_candidate.tester_bindings where approved_actor=a)
     or exists(select 1 from entitlement_cache_candidate.scopes where owner_id=a)
     or exists(select 1 from entitlement_cache_candidate.provider_events where owner_id=a or secondary_owner_id=a)
     -- An unproven provider alias or an independent Stripe obligation is not safe
     -- to erase or transfer based only on the incoming webhook's array.
     or exists(select 1 from public.subscriptions where macrogoal_erasure_private.billing_normalize(user_id)=a::text and
        (stripe_subscription_id is not null or stripe_customer_id is not null
         or (revenuecat_app_user_id is not null and not macrogoal_erasure_private.billing_owns(a,revenuecat_app_user_id))
         or (revenuecat_original_app_user_id is not null and not macrogoal_erasure_private.billing_owns(a,revenuecat_original_app_user_id))))
     or exists(select 1 from public.foods where created_by=a)
     or exists(select 1 from public.meal_recipes where created_by=a)
     or exists(select 1 from public.food_submissions where submitted_by_user_id=a
        and not coalesce(status='pending' and food_item_id is null,false))
     or not macrogoal_erasure_private.scanner_storage_scope(a)
     or exists(select 1 from storage.objects
        where (owner_id=a::text or owner=a)
          and ((bucket_id not in ('progress-photos','check-in-photos','check-ins','community-progress-media','avatars','bug-reports')
               and macrogoal_erasure_private.scanner_owner(bucket_id,name) is distinct from a)
               or (owner_id is not null and owner is not null and owner_id<>owner::text)
               or is_versioned or archived_at is not null)) then
    raise exception 'Account has unresolved retention dependencies';
  end if;
  return true;
end $$;

revoke execute on function macrogoal_erasure_private.assert_supported_scope(uuid) from public,anon,authenticated,service_role;

create function public.account_erasure_request_v1(p_actor uuid,p_verified_aliases text[] default '{}')
returns uuid language plpgsql security definer set search_path = '' as $$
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
end $$;

-- Service-side media issuers call this after validating the caller's token.
create function public.account_erasure_media_allowed_v1(p_actor uuid)
returns boolean language sql security definer set search_path = '' as $$
  select p_actor is not null and not exists(
    select 1 from macrogoal_erasure_private.requests where user_id=p_actor and affiliate_review_at is null
  )
$$;

-- Direct client uploads bypass Edge Functions. Restrict only authenticated writes
-- for the JWT owner; all existing permissive bucket policies remain required.
create function public.account_erasure_own_upload_allowed_v1()
returns boolean language sql security definer set search_path = '' as $$
  select public.account_erasure_media_allowed_v1(auth.uid())
$$;
revoke execute on function public.account_erasure_own_upload_allowed_v1() from public,anon,authenticated,service_role;
grant execute on function public.account_erasure_own_upload_allowed_v1() to authenticated;
create policy account_erasure_pending_upload_v1 on storage.objects as restrictive
  for insert to authenticated with check ((select public.account_erasure_own_upload_allowed_v1()));
create policy account_erasure_pending_upload_update_v1 on storage.objects as restrictive
  for update to authenticated using ((select public.account_erasure_own_upload_allowed_v1()))
  with check ((select public.account_erasure_own_upload_allowed_v1()));

-- Prevent another account from recreating a legacy scanner path after the
-- target's erasure. Other food-photo formats and service-side Storage workflows
-- remain unchanged; separately verify signed-upload drain before activation.
create function public.account_erasure_scanner_upload_owner_v1(b text,n text)
returns boolean language sql stable security definer set search_path='' as $$
  select p.owner_id is null or coalesce(p.owner_id=(select auth.uid()),false)
  from (select macrogoal_erasure_private.scanner_owner(b,n) as owner_id) p
$$;
revoke execute on function public.account_erasure_scanner_upload_owner_v1(text,text) from public,anon,authenticated,service_role;
grant execute on function public.account_erasure_scanner_upload_owner_v1(text,text) to anon,authenticated;
create policy account_erasure_scanner_namespace_insert_v1 on storage.objects as restrictive
  for insert to anon,authenticated with check (public.account_erasure_scanner_upload_owner_v1(bucket_id,name));
create policy account_erasure_scanner_namespace_update_v1 on storage.objects as restrictive
  for update to anon,authenticated using (public.account_erasure_scanner_upload_owner_v1(bucket_id,name))
  with check (public.account_erasure_scanner_upload_owner_v1(bucket_id,name));

create function public.account_erasure_claim_v1(p_allowed uuid[])
returns table(request_id uuid,user_id uuid,lease_id uuid,locked boolean)
language sql security definer set search_path = '' as $$
  with next_job as (
    select q.id from macrogoal_erasure_private.requests q where q.completed_at is null
      and q.affiliate_review_at is null
      and q.next_attempt <= clock_timestamp() and (q.leased_until is null or q.leased_until <= clock_timestamp())
      and ((p_allowed is null and exists (
              select 1 from macrogoal_erasure_private.rollout r where r.mode='live'
           )) or (cardinality(p_allowed)=1 and q.user_id=any(p_allowed)))
      and macrogoal_erasure_private.rollout_actor_allowed(q.user_id)
    order by q.next_attempt, q.id for update skip locked limit 1
  )
  update macrogoal_erasure_private.requests q
  set lease_id=gen_random_uuid(),leased_until=clock_timestamp()+interval '10 minutes'
  from next_job j where q.id=j.id
  returning q.id,q.user_id,q.lease_id,q.locked_at is not null
$$;

create function macrogoal_erasure_private.target(p_request uuid,p_lease uuid,p_drained boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_target uuid;
begin
  select q.user_id into strict v_target from macrogoal_erasure_private.requests q
    where q.id=p_request and q.lease_id=p_lease and q.leased_until>clock_timestamp()
      and q.completed_at is null and q.affiliate_review_at is null
      and macrogoal_erasure_private.rollout_actor_allowed(q.user_id) and
      (not p_drained or q.locked_at+interval '3 hours'<=clock_timestamp())
    for update;
  return v_target;
end $$;
revoke execute on function macrogoal_erasure_private.target(uuid,uuid,boolean) from public,anon,authenticated,service_role;

create function public.account_erasure_guard_v1(p_request uuid,p_lease uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  return macrogoal_erasure_private.assert_supported_scope(macrogoal_erasure_private.target(p_request,p_lease,false));
end $$;

-- Inventory only. Bytes are deleted through the Storage API, not by deleting storage.objects.
create function public.account_erasure_objects_v1(p_request uuid,p_lease uuid)
returns table(bucket text,name text) language plpgsql security definer set search_path = '' as $$
declare a uuid:=macrogoal_erasure_private.target(p_request,p_lease,true);
begin
  perform macrogoal_erasure_private.assert_supported_scope(a);
  return query select o.bucket_id, o.name from storage.objects o
    where not coalesce(o.is_versioned,false) and o.archived_at is null
      and ((o.bucket_id in ('progress-photos','check-in-photos','check-ins','community-progress-media','avatars','bug-reports')
        and (o.owner_id=a::text or (o.owner_id is null and o.owner=a) or
        (o.owner_id is null and o.owner is null and split_part(o.name,'/',1)=a::text)))
      or (macrogoal_erasure_private.scanner_owner(o.bucket_id,o.name)=a
          and (o.owner_id is null or o.owner_id=a::text) and (o.owner is null or o.owner=a)))
    order by o.bucket_id,o.name limit 50;
end $$;

create function public.account_erasure_clean_v1(p_request uuid,p_lease uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare a uuid:=macrogoal_erasure_private.target(p_request,p_lease,true);
begin
  perform public.account_erasure_guard_v1(p_request,p_lease);
  if exists(select 1 from public.account_erasure_objects_v1(p_request,p_lease)) then
    raise exception 'Storage has not drained';
  end if;

  perform macrogoal_erasure_private.billing_clean(a);
  delete from public.coach_chat_messages where user_id=a::text;
  delete from public.coach_experiments where user_id=a::text;
  delete from public.coach_insights where user_id=a::text;
  delete from public.coach_sessions where user_id=a::text;
  delete from public.coach_state where user_id=a::text;
  delete from public.progress_post_media where owner_id=a;
  delete from public.bug_reports where user_id=a;
  delete from public.estimator_corrections where user_id=a;
  delete from public.food_usage_logs where user_id=a;
  delete from public.onboarding_events where user_id=a;
  delete from public.onboarding_funnel where user_id=a;
  delete from coach_action_private.proposals where user_id=a;
  delete from macrogoal_food_private.selected_nutrition_claims_v1 where user_id=a;
  delete from macrogoal_snapshot_review_private.receipts where owner_id=a;
  delete from macrogoal_snapshot_review_private.proposals where owner_id=a;
  delete from macrogoal_snapshot_review_private.eligibility where owner_id=a;
  delete from macrogoal_snapshot_review_private.anchors where owner_id=a;
  delete from tdee_automatic_private.daily where owner_id=a;
  delete from tdee_ui_test_private.demo_runs where owner_id=a;
  delete from tdee_ui_test_private.runs where owner_id=a;
  delete from public.food_submissions where submitted_by_user_id=a and status='pending' and food_item_id is null;
  delete from public.unbound_package_photo_v1 where owner_id=a;
  delete from public.unbound_package_photo_testers_v1 where owner_id=a;
  delete from mg_eval_20261015.attempts where user_id=a;
  return true;
end $$;

create function public.account_erasure_finish_v1(p_request uuid,p_lease uuid,p_result text,p_failure text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare a uuid:=macrogoal_erasure_private.target(p_request,p_lease,p_result in ('continue','complete'));
begin
  if p_result not in ('locked','continue','retry','complete') or p_result is null then
    raise exception 'Invalid result';
  end if;
  if p_result='complete' and (
    exists(select 1 from auth.users where id=a)
    or exists(select 1 from public.users where id=a)
    or exists(select 1 from public.check_ins where user_id=a)
    or exists(select 1 from public.meals where user_id=a)
    or exists(select 1 from public.food_submissions where submitted_by_user_id=a)
    or exists(select 1 from public.subscriptions where macrogoal_erasure_private.billing_normalize(user_id)=a::text)
    or exists(select 1 from public.revenuecat_events where user_id=a or
      exists(select 1 from unnest(macrogoal_erasure_private.billing_payload_ids(raw_event) ||
        macrogoal_erasure_private.billing_payload_ids(event_data) || array[app_user_id,original_app_user_id]) v
        where macrogoal_erasure_private.billing_owns(a,v)))
    or exists(select 1 from macrogoal_diary_review_private.responses where owner_id=a)
    or exists(select 1 from public.account_erasure_objects_v1(p_request,p_lease))
  ) then raise exception 'Erasure is incomplete'; end if;
  if p_result='complete' then
    -- These schedulers store an owner UUID as a keyset bound without a foreign
    -- key. Wait until Auth/cascades are gone, so a later scan cannot reselect
    -- this owner. A matching UPDATE takes the same row lock as the selector.
    -- Under READ COMMITTED PostgreSQL rechecks the equality after any wait;
    -- an already-advanced cursor for another owner is left intact.
    update tdee_scheduler_private.selector_cursor
    set after_owner=(select s.user_id from macrogoal_observed_private.settings s
      where s.enabled=true and s.user_id<a order by s.user_id desc limit 1),
        revision=case when revision<9223372036854775806 then revision+1 else revision end
    where singleton=true and after_owner=a;
    update tdee_automatic_private.selector_cursor
    set after_owner=(select u.id from public.users u where u.id<a order by u.id desc limit 1),
        revision=case when revision<9223372036854775806 then revision+1 else revision end
    where singleton=true and after_owner=a;
    delete from macrogoal_erasure_private.rollout where mode='qa' and qa_user_id=a;
  end if;
  update macrogoal_erasure_private.requests q set
    locked_at=case when p_result='locked' then coalesce(q.locked_at,clock_timestamp()) else q.locked_at end,
    next_attempt=case p_result when 'locked' then clock_timestamp()+interval '3 hours'
      when 'retry' then clock_timestamp()+make_interval(mins=>least(360, 2^least(q.failures,9))::integer)
      else clock_timestamp() end,
    lease_id=null, leased_until=null,
    failures=case when p_result='retry' then q.failures+1 else 0 end,
    last_failure=case when p_result='retry' and p_failure in
      ('scope','lock','storage_inventory','storage_remove','personal_data','auth_delete','verification') then p_failure end,
    completed_at=case when p_result='complete' then clock_timestamp() end,
    user_id=case when p_result='complete' then null else q.user_id end
  where q.id=p_request;
  return found;
end $$;

revoke execute on function public.account_erasure_request_v1(uuid,text[]),public.account_erasure_media_allowed_v1(uuid),public.account_erasure_claim_v1(uuid[]),
public.account_erasure_guard_v1(uuid,uuid),public.account_erasure_objects_v1(uuid,uuid),
public.account_erasure_clean_v1(uuid,uuid),public.account_erasure_finish_v1(uuid,uuid,text,text)
from public,anon,authenticated,service_role;
grant execute on function public.account_erasure_request_v1(uuid,text[]),public.account_erasure_media_allowed_v1(uuid),public.account_erasure_claim_v1(uuid[]),
public.account_erasure_guard_v1(uuid,uuid),public.account_erasure_objects_v1(uuid,uuid),
public.account_erasure_clean_v1(uuid,uuid),public.account_erasure_finish_v1(uuid,uuid,text,text) to service_role;
commit;
