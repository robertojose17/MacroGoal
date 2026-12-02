-- Reviewed rollout only. Intentionally not in the auto-deployed migrations directory.
begin;
create schema macrogoal_erasure_private;
revoke all on schema macrogoal_erasure_private from public, anon, authenticated, service_role;
create table macrogoal_erasure_private.requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique,
  accepted_at timestamptz not null default clock_timestamp(),
  locked_at timestamptz,
  next_attempt timestamptz not null default clock_timestamp(),
  lease_id uuid,
  leased_until timestamptz,
  failures integer not null default 0,
  last_failure text,
  completed_at timestamptz,
  check ((user_id is null) = (completed_at is not null)),
  check ((lease_id is null) = (leased_until is null))
);
alter table macrogoal_erasure_private.requests enable row level security;
revoke all on macrogoal_erasure_private.requests from public, anon, authenticated, service_role;
create index account_erasure_due_idx on macrogoal_erasure_private.requests(next_attempt) where completed_at is null;

create function public.account_erasure_request_v1(p_actor uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if p_actor is null then raise exception 'Account required'; end if;
  -- Serialize intake with identity removal; no record for an absent or anonymous user.
  perform 1 from auth.users where id=p_actor and not is_anonymous for key share;
  if not found then raise exception 'Account required'; end if;
  insert into macrogoal_erasure_private.requests(user_id) values(p_actor)
    on conflict(user_id) do update set user_id=excluded.user_id returning id into v_id;
  return v_id;
end $$;

-- Service-side media issuers call this after validating the caller's token.
create function public.account_erasure_media_allowed_v1(p_actor uuid)
returns boolean language sql security definer set search_path = '' as $$
  select p_actor is not null and not exists(
    select 1 from macrogoal_erasure_private.requests where user_id=p_actor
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

create function public.account_erasure_claim_v1(p_allowed uuid[])
returns table(request_id uuid,user_id uuid,lease_id uuid,locked boolean)
language sql security definer set search_path = '' as $$
  with next_job as (
    select q.id from macrogoal_erasure_private.requests q where q.completed_at is null
      and q.next_attempt <= clock_timestamp() and (q.leased_until is null or q.leased_until <= clock_timestamp())
      and (p_allowed is null or q.user_id=any(p_allowed))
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
      and q.completed_at is null and
      (not p_drained or q.locked_at+interval '3 hours'<=clock_timestamp())
    for update;
  return v_target;
end $$;
revoke execute on function macrogoal_erasure_private.target(uuid,uuid,boolean) from public,anon,authenticated,service_role;

create function public.account_erasure_guard_v1(p_request uuid,p_lease uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare a uuid:=macrogoal_erasure_private.target(p_request,p_lease,false);
begin
  -- Financial, referral/administrative, shared catalog and entitlement cases cannot be guessed.
  -- Detect them before any irreversible operation; the queue retries visibly rather than silently skipping.
  if exists(select 1 from public.users where id=a and is_admin)
     or exists(select 1 from public.affiliate_profiles where user_id=a)
     or exists(select 1 from public.affiliate_commissions where customer_user_id=a)
     or exists(select 1 from public.affiliate_applications where reviewed_by=a)
     or exists(select 1 from public.affiliate_payouts where created_by=a)
     or exists(select 1 from public.affiliate_settings where updated_by=a)
     or exists(select 1 from public.referral_codes where affiliate_approved_by=a)
     or exists(select 1 from public.referral_commissions where referrer_id=a or referred_id=a)
     or exists(select 1 from entitlement_cache_candidate.observation_bindings where approved_actor=a)
     or exists(select 1 from entitlement_cache_candidate.tester_bindings where approved_actor=a)
     or exists(select 1 from entitlement_cache_candidate.scopes where owner_id=a)
     or exists(select 1 from entitlement_cache_candidate.provider_events where owner_id=a or secondary_owner_id=a)
     or exists(select 1 from public.revenuecat_events where (app_user_id=a::text or original_app_user_id=a::text) and user_id is distinct from a)
     or exists(select 1 from public.subscriptions where user_id=a::text or revenuecat_app_user_id=a::text or revenuecat_original_app_user_id=a::text)
     or exists(select 1 from public.foods where created_by=a)
     or exists(select 1 from public.meal_recipes where created_by=a)
     or exists(select 1 from public.food_submissions where submitted_by_user_id=a)
     or exists(select 1 from storage.objects
        where (owner_id=a::text or owner=a)
          and (bucket_id not in ('progress-photos','check-in-photos','check-ins','community-progress-media','avatars','bug-reports')
               or (owner_id is not null and owner is not null and owner_id<>owner::text)
               or is_versioned or archived_at is not null)) then
    raise exception 'Account has unresolved retention dependencies';
  end if;
  return true;
end $$;

-- Inventory only. Bytes are deleted through the Storage API, not by deleting storage.objects.
create function public.account_erasure_objects_v1(p_request uuid,p_lease uuid)
returns table(bucket text,name text) language plpgsql security definer set search_path = '' as $$
declare a uuid:=macrogoal_erasure_private.target(p_request,p_lease,true);
begin
  return query select o.bucket_id, o.name from storage.objects o
    where o.bucket_id in ('progress-photos','check-in-photos','check-ins','community-progress-media','avatars','bug-reports')
      and not coalesce(o.is_versioned,false) and o.archived_at is null
      and (o.owner_id=a::text or (o.owner_id is null and o.owner=a) or
      (o.owner_id is null and o.owner is null
       and split_part(o.name,'/',1)=a::text))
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

revoke execute on function public.account_erasure_request_v1(uuid),public.account_erasure_media_allowed_v1(uuid),public.account_erasure_claim_v1(uuid[]),
public.account_erasure_guard_v1(uuid,uuid),public.account_erasure_objects_v1(uuid,uuid),
public.account_erasure_clean_v1(uuid,uuid),public.account_erasure_finish_v1(uuid,uuid,text,text)
from public,anon,authenticated,service_role;
grant execute on function public.account_erasure_request_v1(uuid),public.account_erasure_media_allowed_v1(uuid),public.account_erasure_claim_v1(uuid[]),
public.account_erasure_guard_v1(uuid,uuid),public.account_erasure_objects_v1(uuid,uuid),
public.account_erasure_clean_v1(uuid,uuid),public.account_erasure_finish_v1(uuid,uuid,text,text) to service_role;
commit;
