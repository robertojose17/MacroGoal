-- Macro Goal Partners: isolated, closed pilot. Existing affiliate and referral rows are NOT mutated.
BEGIN;
create schema if not exists macrogoal_partners_private;
revoke all on schema macrogoal_partners_private from public, anon, authenticated;
grant usage on schema macrogoal_partners_private to authenticated, anon;
create table macrogoal_partners_private.control (
 singleton boolean primary key default true check (singleton),
 enrollment_open boolean not null default false,
 attribution_open boolean not null default false,
 terms_version text,
 rate numeric(5,4) not null default 0.25 check(rate between 0 and 1),
 months integer not null default 12 check(months between 1 and 36),
 minimum_payout numeric(12,2) not null default 25 check(minimum_payout>=0)
);
insert into macrogoal_partners_private.control(singleton) values(true);
create table macrogoal_partners_private.admins(user_id uuid primary key references auth.users(id) on delete cascade);
-- Capture the existing, designated server-controlled admin (not mutable JWT metadata).
insert into macrogoal_partners_private.admins(user_id)
 select u.id from public.users u join auth.users a on a.id=u.id where u.is_admin is true and a.email_confirmed_at is not null;
DO $$ BEGIN IF (SELECT count(*) FROM macrogoal_partners_private.admins) <> 1 THEN RAISE EXCEPTION 'Expected one verified existing admin; no changes made'; END IF; END $$;
create table macrogoal_partners_private.applications (
 user_id uuid primary key references auth.users(id) on delete cascade,
 handle text not null check (char_length(handle) between 1 and 160),
 terms_version text not null,
 state text not null default 'pending' check(state in ('pending','approved','declined','withdrawn')),
 created_at timestamptz not null default now()
);
create table macrogoal_partners_private.links (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null unique references auth.users(id) on delete cascade,
 slug text not null unique check (slug ~ '^[a-z0-9-]{16,80}$'),
 active boolean not null default false,
 created_at timestamptz not null default now()
);
create table macrogoal_partners_private.attributions (
 customer_user_id uuid primary key references auth.users(id) on delete cascade,
 link_id uuid not null references macrogoal_partners_private.links(id) on delete cascade,
 attributed_at timestamptz not null default now()
);
create index on macrogoal_partners_private.attributions(link_id,attributed_at);
-- No browser role can select or mutate any table directly.
revoke all on all tables in schema macrogoal_partners_private from public, anon, authenticated;
alter table macrogoal_partners_private.control enable row level security;
alter table macrogoal_partners_private.admins enable row level security;
alter table macrogoal_partners_private.applications enable row level security;
alter table macrogoal_partners_private.links enable row level security;
alter table macrogoal_partners_private.attributions enable row level security;
create function macrogoal_partners_private.verified_user() returns uuid
language sql stable security definer set search_path='' as $$
 select id from auth.users where id=auth.uid() and email_confirmed_at is not null
$$;
create function macrogoal_partners_private.program() returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('enrollment_open',enrollment_open and terms_version is not null,'attribution_open',attribution_open and terms_version is not null,'terms_version',case when enrollment_open then terms_version end)
 from macrogoal_partners_private.control where singleton
$$;
create function macrogoal_partners_private.dashboard() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=macrogoal_partners_private.verified_user(); profile_id uuid; profile_status text; link_row macrogoal_partners_private.links%rowtype; application_state text; hist_count bigint; hist_paid numeric; hist_payout_count bigint; attributed_count bigint; open_attr boolean;
begin
 if uid is null then raise exception 'Verified account required' using errcode='42501'; end if;
 select p.id,p.status into profile_id,profile_status from public.affiliate_profiles p where p.user_id=uid limit 1;
 if profile_id is not null and profile_status in ('approved','active') then
   select count(*) into hist_count from public.affiliate_commissions c where c.affiliate_profile_id=profile_id;
   select count(*),coalesce(sum(p.total_amount) filter(where p.status='paid'),0) into hist_payout_count,hist_paid from public.affiliate_payouts p where p.affiliate_profile_id=profile_id;
 end if;
 select state into application_state from macrogoal_partners_private.applications where user_id=uid;
 select * into link_row from macrogoal_partners_private.links where user_id=uid;
 select attribution_open and terms_version is not null into open_attr from macrogoal_partners_private.control where singleton;
 if link_row.id is not null then select count(*) into attributed_count from macrogoal_partners_private.attributions where link_id=link_row.id; end if;
 return jsonb_build_object('legacy_status',profile_status,'legacy_commission_records',hist_count,'legacy_payout_records',hist_payout_count,'legacy_recorded_paid',hist_paid,'application_state',application_state,'link_slug',case when open_attr and link_row.active then link_row.slug end,'verified_referred_accounts',attributed_count,'store_ios_downloads',null,'store_android_acquisitions',null,'paid_sales',null,'renewals',null,'available_commission',null);
end $$;
create function macrogoal_partners_private.admin_dashboard() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=macrogoal_partners_private.verified_user();
begin
 if uid is null or not exists(select 1 from macrogoal_partners_private.admins where user_id=uid) then raise exception 'Admin access denied' using errcode='42501'; end if;
 return jsonb_build_object('legacy_applications',(select count(*) from public.affiliate_applications),'legacy_profiles',(select count(*) from public.affiliate_profiles),'legacy_commission_records',(select count(*) from public.affiliate_commissions),'legacy_payout_records',(select count(*) from public.affiliate_payouts),'pilot_applications',(select count(*) from macrogoal_partners_private.applications),'pilot_links',(select count(*) from macrogoal_partners_private.links where active),'pilot_attributions',(select count(*) from macrogoal_partners_private.attributions),'program',macrogoal_partners_private.program());
end $$;
create function macrogoal_partners_private.apply(handle_input text,terms_input text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=macrogoal_partners_private.verified_user(); cfg macrogoal_partners_private.control%rowtype;
begin
 if uid is null then raise exception 'Verified account required' using errcode='42501'; end if;
 select * into cfg from macrogoal_partners_private.control where singleton for share;
 if not cfg.enrollment_open or cfg.terms_version is null or terms_input is distinct from cfg.terms_version then raise exception 'Enrollment closed or terms changed' using errcode='42501'; end if;
 if handle_input is null or char_length(trim(handle_input)) not between 1 and 160 then raise exception 'Invalid social handle' using errcode='22023'; end if;
 insert into macrogoal_partners_private.applications(user_id,handle,terms_version) values(uid,trim(handle_input),terms_input) on conflict(user_id) do nothing;
 return jsonb_build_object('state',(select state from macrogoal_partners_private.applications where user_id=uid));
end $$;
create function macrogoal_partners_private.resolve_link(slug_input text) returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce((select c.attribution_open and c.terms_version is not null and exists(select 1 from macrogoal_partners_private.links where slug=slug_input and active) from macrogoal_partners_private.control c where singleton),false)
$$;
create function macrogoal_partners_private.claim(slug_input text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=macrogoal_partners_private.verified_user(); link_row macrogoal_partners_private.links%rowtype; cfg macrogoal_partners_private.control%rowtype; linked uuid; new_account boolean;
begin
 if uid is null then raise exception 'Verified account required' using errcode='42501'; end if;
 select * into cfg from macrogoal_partners_private.control where singleton for share;
 if not cfg.attribution_open or cfg.terms_version is null then raise exception 'Attribution closed' using errcode='42501'; end if;
 select * into link_row from macrogoal_partners_private.links where slug=slug_input and active for share;
 if link_row.id is null or link_row.user_id=uid then raise exception 'Referral unavailable' using errcode='22023'; end if;
 select link_id into linked from macrogoal_partners_private.attributions where customer_user_id=uid;
 if linked is not null then return jsonb_build_object('attributed',linked=link_row.id); end if;
 select created_at >= now()-interval '7 days' into new_account from auth.users where id=uid;
 if not coalesce(new_account,false) or exists(select 1 from public.referrals where referred_id=uid) or exists(select 1 from public.affiliate_attributions where customer_user_id=uid) or exists(select 1 from public.revenuecat_events where app_user_id=uid::text and environment='PRODUCTION' and event_type in ('INITIAL_PURCHASE','RENEWAL') and coalesce(amount_usd,revenue_usd,0)>0) then raise exception 'Account not eligible' using errcode='42501'; end if;
 insert into macrogoal_partners_private.attributions(customer_user_id,link_id) values(uid,link_row.id) on conflict(customer_user_id) do nothing;
 return jsonb_build_object('attributed',(select link_id=link_row.id from macrogoal_partners_private.attributions where customer_user_id=uid));
end $$;
revoke all on all functions in schema macrogoal_partners_private from public, anon, authenticated;
grant execute on function macrogoal_partners_private.program(), macrogoal_partners_private.resolve_link(text) to anon, authenticated;
grant execute on function macrogoal_partners_private.dashboard(),macrogoal_partners_private.admin_dashboard(),macrogoal_partners_private.apply(text,text),macrogoal_partners_private.claim(text) to authenticated;
-- PostgREST only exposes these invoker wrappers, not the private schema or tables.
create function public.partners_program_v1() returns jsonb language sql stable security invoker set search_path='' as $$select macrogoal_partners_private.program()$$;
create function public.partners_dashboard_v1() returns jsonb language sql stable security invoker set search_path='' as $$select macrogoal_partners_private.dashboard()$$;
create function public.partners_admin_v1() returns jsonb language sql stable security invoker set search_path='' as $$select macrogoal_partners_private.admin_dashboard()$$;
create function public.partners_apply_v1(handle_input text,terms_input text) returns jsonb language sql security invoker set search_path='' as $$select macrogoal_partners_private.apply(handle_input,terms_input)$$;
create function public.partners_resolve_v1(slug_input text) returns boolean language sql stable security invoker set search_path='' as $$select macrogoal_partners_private.resolve_link(slug_input)$$;
create function public.partners_claim_v1(slug_input text) returns jsonb language sql security invoker set search_path='' as $$select macrogoal_partners_private.claim(slug_input)$$;
revoke all on function public.partners_program_v1(), public.partners_dashboard_v1(), public.partners_admin_v1(), public.partners_apply_v1(text,text), public.partners_resolve_v1(text), public.partners_claim_v1(text) from public,anon,authenticated;
grant execute on function public.partners_program_v1(),public.partners_resolve_v1(text) to anon,authenticated;
grant execute on function public.partners_dashboard_v1(),public.partners_admin_v1(),public.partners_apply_v1(text,text),public.partners_claim_v1(text) to authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
