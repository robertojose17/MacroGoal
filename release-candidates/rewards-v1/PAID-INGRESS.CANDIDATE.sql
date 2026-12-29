-- Candidate supplement, after PILOT. Does not change live webhook or schedule.
begin;
create table rewards_private.paid_ingress (
 event_id text primary key check(length(event_id) between 1 and 200),
 event_row uuid unique not null references public.revenuecat_events(id) on delete cascade,
 owner uuid not null references public.users(id) on delete cascade,
 captured_at timestamptz not null default statement_timestamp(),
 lease uuid,
 leased_until timestamptz,
 attempts int not null default 0 check(attempts between 0 and 3),
 cycle_id uuid references rewards_private.cycles(id) on delete cascade
);
alter table rewards_private.paid_ingress enable row level security;
revoke all on rewards_private.paid_ingress from public,anon,authenticated,service_role;

-- This RPC is called only on the existing authenticated webhook server after a
-- successful persisted insert. Never backfill arbitrary historical rows.
create function public.rewards_capture_google_paid_v1(p_row uuid,p_event_id text)
returns boolean language plpgsql security definer set search_path=pg_catalog as $$
declare e record; a uuid; member rewards_private.pilot_members%rowtype;
begin
 if p_event_id is null or p_event_id !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' or not exists(select 1 from rewards_private.program where singleton and capture_enabled) then return false;end if;
 select id,event_type,app_user_id,original_app_user_id,product_id,environment,raw_event->'event' as ev into e
  from public.revenuecat_events where id=p_row;
 if not found or e.product_id is distinct from 'macrogoal_premium:01-monthly' or e.environment is distinct from 'PRODUCTION'
  or e.event_type not in ('INITIAL_PURCHASE','RENEWAL') or e.ev->>'type' is distinct from e.event_type
  or e.ev->>'id' is distinct from p_event_id or e.ev->>'app_user_id' is distinct from e.app_user_id
  or e.original_app_user_id is distinct from e.app_user_id or e.ev->>'original_app_user_id' is distinct from e.app_user_id
  or e.ev->>'store' is distinct from 'PLAY_STORE' or e.ev->>'app_id' is distinct from 'app51c1b3abb7'
  or e.ev->>'product_id' is distinct from e.product_id or e.ev->>'environment' is distinct from 'PRODUCTION'
  or coalesce(e.app_user_id,'') !~ '^[0-9a-fA-F-]{36}$' or jsonb_typeof(e.ev->'price_in_purchased_currency') is distinct from 'number'
  or jsonb_typeof(e.ev->'purchased_at_ms') is distinct from 'number' then return false;end if;
 if (e.ev->>'price_in_purchased_currency')::numeric<=0 then return false;end if;
 a:=e.app_user_id::uuid;
 perform 1 from auth.users where id=a and is_anonymous=false for key share;
 if not found then return false;end if;
 perform macrogoal_erasure_private.billing_locks(array[a::text]);
 if not public.account_erasure_media_allowed_v1(a) or exists(select 1 from macrogoal_erasure_private.requests where user_id=a) then return false;end if;
 select * into member from rewards_private.pilot_members where owner=a and treatment;
 if not found or member.initial_store is distinct from 'android' or member.initial_product is distinct from e.product_id
  or member.eligibility_checked_at is null or member.assigned_at>to_timestamp((e.ev->>'purchased_at_ms')::double precision/1000)
  or (e.event_type='RENEWAL' and not exists(select 1 from rewards_private.lineages where owner=a and store='android' and product_id=e.product_id))
 then return false;end if;
 insert into rewards_private.paid_ingress(event_id,event_row,owner) values(p_event_id,p_row,a) on conflict do nothing;
 return exists(select 1 from rewards_private.paid_ingress where event_id=p_event_id and owner=a);
exception when invalid_text_representation or numeric_value_out_of_range or datetime_field_overflow then return false;
end $$;

-- Scheduler is private, bounded and not installed. Return only a claimed event
-- to service role after current owner, receipt provenance and timezone checks.
create function public.rewards_claim_google_paid_v1(p_event_id text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare q rewards_private.paid_ingress%rowtype; t text; e jsonb;
begin
 if not exists(select 1 from rewards_private.program where singleton and capture_enabled) then return null;end if;
 select * into q from rewards_private.paid_ingress where event_id=p_event_id and cycle_id is null
    and attempts<3 and (leased_until is null or leased_until<statement_timestamp()) for update skip locked;
 if not found then return null;end if;
 if not public.account_erasure_media_allowed_v1(q.owner) or exists(select 1 from macrogoal_erasure_private.requests where user_id=q.owner) then return null;end if;
 select timezone into t from public.users where id=q.owner;
 if t is null or not exists(select 1 from pg_timezone_names where name=t) then return null;end if;
 select raw_event->'event' into e from public.revenuecat_events where id=q.event_row;
 if e->>'id' is distinct from q.event_id or e->>'app_user_id' is distinct from q.owner::text then return null;end if;
 update rewards_private.paid_ingress set lease=gen_random_uuid(),leased_until=statement_timestamp()+interval '5 minutes',attempts=attempts+1
 where event_id=q.event_id returning * into q;
 return jsonb_build_object('event',jsonb_build_object(
  'id',e->'id','type',e->'type','app_user_id',e->'app_user_id','app_id',e->'app_id','product_id',e->'product_id',
  'store',e->'store','environment',e->'environment','transaction_id',e->'transaction_id','purchased_at_ms',e->'purchased_at_ms',
  'expiration_at_ms',e->'expiration_at_ms','price_in_purchased_currency',e->'price_in_purchased_currency','currency',e->'currency'),
  'owner',q.owner,'lease',q.lease,'timezone',t);
end $$;
create function public.rewards_begin_google_claimed_v1(p_event_id text,p_lease uuid,p_owner uuid,p_store text,p_product text,p_lineage text,
 p_proof text,p_start timestamptz,p_end timestamptz,p_timezone text,p_kind text,p_source_reward uuid)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare q rewards_private.paid_ingress%rowtype; e jsonb; actual uuid;
begin
 if p_event_id is distinct from p_proof or p_store is distinct from 'android' or p_product is distinct from 'macrogoal_premium:01-monthly'
    or p_kind is distinct from 'paid' or p_source_reward is not null then return null;end if;
 perform 1 from auth.users where id=p_owner and is_anonymous=false for key share;
 if not found then return null;end if;
 perform macrogoal_erasure_private.billing_locks(array[p_owner::text]);
 if not public.account_erasure_media_allowed_v1(p_owner) or exists(select 1 from macrogoal_erasure_private.requests where user_id=p_owner) then return null;end if;
 select * into q from rewards_private.paid_ingress where event_id=p_event_id and owner=p_owner and lease=p_lease
    and leased_until>statement_timestamp() for update;
 if not found then return null;end if;
 if not exists(select 1 from public.users where id=p_owner and timezone=p_timezone) then return null;end if;
 select raw_event->'event' into e from public.revenuecat_events where id=q.event_row;
 if e->>'id' is distinct from p_proof or e->>'app_user_id' is distinct from p_owner::text or e->>'product_id' is distinct from p_product
  or to_timestamp((e->>'purchased_at_ms')::double precision/1000) is distinct from p_start
  or to_timestamp((e->>'expiration_at_ms')::double precision/1000) is distinct from p_end
  or (e->>'type'='RENEWAL' and not exists(select 1 from rewards_private.lineages where owner=p_owner and store=p_store and product_id=p_product and lineage_hash=p_lineage))
 then return null;end if;
 actual:=rewards_private.begin_cycle(p_owner,p_store,p_product,p_lineage,p_proof,p_start,p_end,p_timezone,p_kind,p_source_reward);
 if actual is not null then update rewards_private.paid_ingress set cycle_id=actual where event_id=p_event_id;end if;
 return actual;
end $$;
revoke all on function public.rewards_capture_google_paid_v1(uuid,text),public.rewards_claim_google_paid_v1(text),public.rewards_begin_google_claimed_v1(text,uuid,uuid,text,text,text,text,timestamptz,timestamptz,text,text,uuid) from public,anon,authenticated;
grant execute on function public.rewards_capture_google_paid_v1(uuid,text),public.rewards_claim_google_paid_v1(text),public.rewards_begin_google_claimed_v1(text,uuid,uuid,text,text,text,text,timestamptz,timestamptz,text,text,uuid) to service_role;
commit;
