-- Candidate supplement to FOUNDATION. No live migration. Keep all gates closed.
begin;
alter table rewards_private.program add column pilot_started_at timestamptz;
alter table rewards_private.pilot_members add column initial_store text check(initial_store in ('ios','android'));
alter table rewards_private.pilot_members add column initial_product text;
alter table rewards_private.pilot_members add column eligibility_checked_at timestamptz;
-- Read authoritative identity and existing entitlement authority version, rather
-- than trusting owner-writable subscription records for positive eligibility.
-- Rows in local subscription/history are conservative exclusion hints only.
create function rewards_private.pilot_preflight(p_owner uuid,p_store text,p_product text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare started timestamptz; v_version text; scope jsonb; m rewards_private.pilot_members%rowtype;
begin
 select pilot_started_at into started from rewards_private.program
 where singleton and enrollment_enabled and marketing_enabled and capture_enabled and billing_enabled;
 if started is null or started>statement_timestamp() or
    not exists(select 1 from rewards_private.products where store=p_store and product_id=p_product and ready)
    or not ((p_store='ios' and p_product='Monthly_MG') or (p_store='android' and p_product='macrogoal_premium:01-monthly'))
    or not exists(select 1 from auth.users where id=p_owner and is_anonymous=false and created_at>=started)
    or not exists(select 1 from public.users where id=p_owner and user_type='free')
    or not public.account_erasure_media_allowed_v1(p_owner)
    or exists(select 1 from macrogoal_erasure_private.requests where user_id=p_owner)
    or public.common_premium_qa_scope_v1(p_owner) is not null
    or exists(select 1 from public.subscriptions where user_id=p_owner::text or revenuecat_app_user_id=p_owner::text)
    or exists(select 1 from public.revenuecat_events where user_id=p_owner and event_type in ('INITIAL_PURCHASE','RENEWAL','TRANSFER','NON_RENEWING_PURCHASE','PRODUCT_CHANGE','UNCANCELLATION'))
 then return jsonb_build_object('decision','closed','version','0'); end if;
 scope:=public.common_premium_read_scope_v1(p_owner,'PRODUCTION');
 if scope#>>'{evidence,state}'='active' then return jsonb_build_object('decision','closed','version','0'); end if;
 v_version:=scope->>'version';
 if v_version is null or v_version !~ '^[0-9]+$' then return jsonb_build_object('decision','closed','version','0'); end if;
 select * into m from rewards_private.pilot_members where owner=p_owner;
 if found then
   if m.initial_store is distinct from p_store or m.initial_product is distinct from p_product or m.eligibility_checked_at is null then
      return jsonb_build_object('decision','closed','version',v_version);
   end if;
   return jsonb_build_object('decision',case when m.treatment then 'treatment' else 'control' end,'version',v_version);
 end if;
 return jsonb_build_object('decision','eligible','version',v_version);
end $$;

create function public.rewards_pilot_preflight_v1(p_owner uuid,p_store text,p_product text)
returns jsonb language sql set search_path=pg_catalog as $$ select rewards_private.pilot_preflight(p_owner,p_store,p_product) $$;
create function public.rewards_pilot_assign_verified_v1(p_owner uuid,p_store text,p_product text,p_version text,p_observed_at timestamptz)
returns text language plpgsql security definer set search_path=pg_catalog as $$
declare p jsonb; decision text; version text;
begin
 if p_observed_at is null or p_observed_at>statement_timestamp() or p_observed_at<statement_timestamp()-interval '5 seconds' then return 'closed'; end if;
 -- The erasure lock and Auth key-share fence match the existing billing intake.
 perform 1 from auth.users where id=p_owner and is_anonymous=false for key share;
 if not found then return 'closed';end if;
 perform macrogoal_erasure_private.billing_locks(array[p_owner::text]);
 -- Match existing authority scope revision under row lock when present.
 perform 1 from entitlement_cache_candidate.scopes where owner_id=p_owner and environment='PRODUCTION' for update;
 perform pg_advisory_xact_lock(741830::bigint);
 p:=rewards_private.pilot_preflight(p_owner,p_store,p_product);
 decision:=p->>'decision';version:=p->>'version';
 if version is distinct from p_version or decision not in ('eligible','treatment','control') then return 'closed';end if;
 if decision in ('treatment','control') then return decision;end if;
 decision:=rewards_private.assign_pilot_member(p_owner);
 if decision in ('treatment','control') then
  update rewards_private.pilot_members set initial_store=p_store,initial_product=p_product,eligibility_checked_at=p_observed_at
   where owner=p_owner and eligibility_checked_at is null;
 end if;
 return decision;
end $$;
revoke all on function rewards_private.pilot_preflight(uuid,text,text) from public,anon,authenticated;
grant execute on function rewards_private.pilot_preflight(uuid,text,text) to service_role;
revoke all on function public.rewards_pilot_preflight_v1(uuid,text,text),public.rewards_pilot_assign_verified_v1(uuid,text,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.rewards_pilot_preflight_v1(uuid,text,text),public.rewards_pilot_assign_verified_v1(uuid,text,text,text,timestamptz) to service_role;
-- Old unverified worker assignment path must not remain available after rollout.
revoke execute on function public.rewards_worker_assign_v1(uuid),rewards_private.assign_pilot_member(uuid) from service_role;
commit;
