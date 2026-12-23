-- Additive operations layer. Keep both enrollment and payout switches closed.
BEGIN;
alter table macrogoal_partners_private.control add column if not exists terms_en text;
alter table macrogoal_partners_private.control add column if not exists terms_es text;
alter table macrogoal_partners_private.control add column if not exists payouts_open boolean not null default false;
alter table macrogoal_partners_private.control add column if not exists reconciliation_live boolean not null default false;
alter table macrogoal_partners_private.control add column if not exists hold_days integer not null default 35 check(hold_days>=35);
alter table macrogoal_partners_private.applications add column if not exists paypal_email text;
alter table macrogoal_partners_private.applications add column if not exists reviewed_at timestamptz;
alter table macrogoal_partners_private.applications add column if not exists reviewed_by uuid references auth.users(id) on delete set null;
alter table macrogoal_partners_private.applications add column if not exists display_name text;
-- Existing agreements stay untouched. New requests must use v2; old v1 cannot bypass required PayPal.
revoke execute on function public.partners_apply_v1(text,text), macrogoal_partners_private.apply(text,text) from authenticated;
create table macrogoal_partners_private.manual_payouts (
 id uuid primary key default gen_random_uuid(),
 partner_user_id uuid references auth.users(id) on delete set null,
 amount_cents bigint not null check(amount_cents>0),
 currency text not null default 'USD' check(currency='USD'),
 paypal_email text not null,
 confirmation text not null unique check(char_length(confirmation) between 6 and 100),
 created_at timestamptz not null default now(),
 recorded_by uuid references auth.users(id) on delete set null
);
-- Only trusted reconciler/service role can insert or change this ledger; no client or admin amount input.
-- An attributed purchase alone is NOT cleared cash. Settlement must be independently verified.
create table macrogoal_partners_private.commission_entries (
 id uuid primary key default gen_random_uuid(),
 partner_user_id uuid references auth.users(id) on delete set null,
 attribution_customer_id uuid references auth.users(id) on delete set null,
 platform text not null check(platform in ('APP_STORE','PLAY_STORE')),
 transaction_id text not null check(char_length(transaction_id)>0),
 original_transaction_id text not null check(char_length(original_transaction_id)>0),
 kind text not null check(kind in ('initial','renewal')),
 earned_at timestamptz not null,
 amount_cents bigint not null check(amount_cents>0),
 settlement_reference text,
 cash_received_at timestamptz,
 reversed_at timestamptz,
 payout_id uuid references macrogoal_partners_private.manual_payouts(id),
 unique(platform,transaction_id),
 check ((settlement_reference is null) = (cash_received_at is null)),
 check (cash_received_at is null or cash_received_at >= earned_at)
);
create index commission_partner_idx on macrogoal_partners_private.commission_entries(partner_user_id,earned_at);
create index payout_partner_idx on macrogoal_partners_private.manual_payouts(partner_user_id,created_at);
alter table macrogoal_partners_private.manual_payouts enable row level security;
alter table macrogoal_partners_private.commission_entries enable row level security;
revoke all on macrogoal_partners_private.manual_payouts, macrogoal_partners_private.commission_entries from public,anon,authenticated;
-- No grant to anonymous clients or to service via public endpoints.
create function macrogoal_partners_private.require_admin_v2() returns uuid
language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=macrogoal_partners_private.verified_user();
begin
 if uid is null or not exists(select 1 from macrogoal_partners_private.admins where user_id=uid) then raise exception 'Admin access denied' using errcode='42501'; end if;
 return uid;
end $$;
create function macrogoal_partners_private.valid_paypal_v2(p_email text) returns boolean
language sql immutable set search_path='' as $$
 select coalesce(char_length(trim(p_email)) between 6 and 254 and trim(p_email) ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$',false)
$$;
create function macrogoal_partners_private.apply_v2(p_name text,p_handle text,p_paypal text,p_terms text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=macrogoal_partners_private.verified_user(); cfg macrogoal_partners_private.control%rowtype;
begin
 if uid is null then raise exception 'Verified account required' using errcode='42501'; end if;
 select * into cfg from macrogoal_partners_private.control where singleton for share;
 if not cfg.enrollment_open or cfg.terms_version is null or nullif(trim(cfg.terms_en),'') is null or nullif(trim(cfg.terms_es),'') is null or p_terms is distinct from cfg.terms_version then raise exception 'Enrollment closed or terms changed' using errcode='42501'; end if;
 if p_name is null or char_length(trim(p_name)) not between 2 and 100 or p_handle is null or char_length(trim(p_handle)) not between 1 and 160 or not macrogoal_partners_private.valid_paypal_v2(p_paypal) then raise exception 'Name, social profile and valid PayPal email required' using errcode='22023'; end if;
 if exists(select 1 from public.affiliate_profiles where user_id=uid and status in ('approved','active')) then raise exception 'Existing agreement requires separate review' using errcode='42501'; end if;
 insert into macrogoal_partners_private.applications(user_id,display_name,handle,paypal_email,terms_version)
 values(uid,trim(p_name),trim(p_handle),trim(p_paypal),p_terms) on conflict(user_id) do nothing;
 return jsonb_build_object('state',(select state from macrogoal_partners_private.applications where user_id=uid));
end $$;
create function macrogoal_partners_private.review_v2(p_partner uuid,p_decision text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=macrogoal_partners_private.require_admin_v2(); cfg macrogoal_partners_private.control%rowtype; a macrogoal_partners_private.applications%rowtype;
begin
 select * into cfg from macrogoal_partners_private.control where singleton for share;
 if not cfg.enrollment_open or cfg.terms_version is null or nullif(trim(cfg.terms_en),'') is null or nullif(trim(cfg.terms_es),'') is null then raise exception 'Enrollment closed' using errcode='42501'; end if;
 if p_decision not in ('approved','declined') then raise exception 'Invalid decision' using errcode='22023'; end if;
 select * into a from macrogoal_partners_private.applications where user_id=p_partner for update;
 if a.user_id is null or a.state<>'pending' or a.terms_version<>cfg.terms_version or not macrogoal_partners_private.valid_paypal_v2(a.paypal_email) then raise exception 'Application not eligible' using errcode='22023'; end if;
 if p_decision='approved' then
   insert into macrogoal_partners_private.links(user_id,slug,active)
   values(p_partner,replace(gen_random_uuid()::text,'-',''),true);
 end if;
 update macrogoal_partners_private.applications set state=p_decision,reviewed_at=now(),reviewed_by=uid where user_id=p_partner;
 return jsonb_build_object('state',p_decision);
end $$;
-- Pending/available are computed from immutable earning entries and received funds, never affiliate-submitted amounts.
create function macrogoal_partners_private.balance_v2(p_partner uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare c macrogoal_partners_private.control%rowtype; v_pending bigint; v_available bigint; v_paid bigint; v_sales bigint; v_renew bigint; v_review boolean;
begin
 select * into c from macrogoal_partners_private.control where singleton;
 select coalesce(sum(amount_cents) filter(where payout_id is null and reversed_at is null and (cash_received_at is null or cash_received_at>now() or now()<earned_at+make_interval(days=>c.hold_days))),0),
        coalesce(sum(amount_cents) filter(where payout_id is null and reversed_at is null and cash_received_at is not null and cash_received_at<=now() and now()>=earned_at+make_interval(days=>c.hold_days)),0),
        count(*) filter(where kind='initial' and reversed_at is null),count(*) filter(where kind='renewal' and reversed_at is null),
        coalesce(bool_or(reversed_at is not null and payout_id is not null),false)
 into v_pending,v_available,v_sales,v_renew,v_review from macrogoal_partners_private.commission_entries where partner_user_id=p_partner;
 select coalesce(sum(amount_cents),0) into v_paid from macrogoal_partners_private.manual_payouts where partner_user_id=p_partner;
 return jsonb_build_object('pending_cents',case when c.reconciliation_live then v_pending end,'available_cents',case when c.reconciliation_live then v_available end,'paid_cents',v_paid,'paid_sales',case when c.reconciliation_live then v_sales end,'renewals',case when c.reconciliation_live then v_renew end,'review_required',v_review,'payout_ready',c.payouts_open and c.reconciliation_live and not v_review and v_available>=greatest(1,round(c.minimum_payout*100)::bigint),'hold_days',c.hold_days,'minimum_payout_cents',round(c.minimum_payout*100)::bigint,'reconciliation_live',c.reconciliation_live);
end $$;
create function macrogoal_partners_private.dashboard_v2() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=macrogoal_partners_private.verified_user(); a macrogoal_partners_private.applications%rowtype; v jsonb; p jsonb;
begin
 if uid is null then raise exception 'Verified account required' using errcode='42501'; end if;
 select * into a from macrogoal_partners_private.applications where user_id=uid;
 v:=macrogoal_partners_private.dashboard();
 select coalesce(jsonb_agg(jsonb_build_object('date',created_at,'amount_cents',amount_cents,'confirmation',confirmation) order by created_at desc),'[]'::jsonb) into p from (select * from macrogoal_partners_private.manual_payouts where partner_user_id=uid order by created_at desc limit 100) rows;
 return v || macrogoal_partners_private.balance_v2(uid) || jsonb_build_object('is_admin',exists(select 1 from macrogoal_partners_private.admins where user_id=uid),'paypal_email',a.paypal_email,'application_name',a.display_name,'payout_history',p);
end $$;
create function macrogoal_partners_private.admin_v2() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=macrogoal_partners_private.require_admin_v2(); app_rows jsonb; history jsonb; c macrogoal_partners_private.control%rowtype;
begin
 select * into c from macrogoal_partners_private.control where singleton;
 select coalesce(jsonb_agg(jsonb_build_object('partner_id',a.user_id,'name',a.display_name,'handle',a.handle,'paypal_email',a.paypal_email,'state',a.state,'created_at',a.created_at,'attributed_accounts',(select count(*) from macrogoal_partners_private.attributions at join macrogoal_partners_private.links l on l.id=at.link_id where l.user_id=a.user_id),'balance',macrogoal_partners_private.balance_v2(a.user_id)) order by a.created_at desc),'[]'::jsonb) into app_rows from (select * from macrogoal_partners_private.applications order by created_at desc limit 500) a;
 select coalesce(jsonb_agg(jsonb_build_object('partner_id',partner_user_id,'date',created_at,'amount_cents',amount_cents,'confirmation',confirmation,'paypal_email',paypal_email) order by created_at desc),'[]'::jsonb) into history from (select * from macrogoal_partners_private.manual_payouts order by created_at desc limit 100) p;
 return macrogoal_partners_private.admin_dashboard() || jsonb_build_object('applications',app_rows,'payout_history',history,'payouts_open',c.payouts_open,'reconciliation_live',c.reconciliation_live,'hold_days',c.hold_days,'minimum_payout_cents',round(c.minimum_payout*100)::bigint);
end $$;
create function macrogoal_partners_private.record_paid_v2(p_partner uuid,p_expected_cents bigint,p_paypal text,p_confirmation text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=macrogoal_partners_private.require_admin_v2(); c macrogoal_partners_private.control%rowtype; a macrogoal_partners_private.applications%rowtype; cents bigint; entry_ids uuid[]; payout uuid; ref text:=upper(trim(p_confirmation));
begin
 select * into c from macrogoal_partners_private.control where singleton for share;
 if not c.payouts_open or not c.reconciliation_live or c.terms_version is null then raise exception 'Payout recording closed' using errcode='42501'; end if;
 select * into a from macrogoal_partners_private.applications where user_id=p_partner for update;
 if a.user_id is null or a.state<>'approved' or not macrogoal_partners_private.valid_paypal_v2(a.paypal_email) or p_paypal is distinct from a.paypal_email then raise exception 'Partner or PayPal details changed' using errcode='22023'; end if;
 if p_expected_cents is null or p_expected_cents<=0 or ref is null or ref !~ '^[A-Z0-9][A-Z0-9._-]{5,99}$' then raise exception 'Amount and PayPal confirmation required' using errcode='22023'; end if;
 -- Never pay while an already-paid refund is unresolved. All concurrent ledger rows for this partner are locked.
 perform 1 from macrogoal_partners_private.commission_entries where partner_user_id=p_partner for update;
 if exists(select 1 from macrogoal_partners_private.commission_entries where partner_user_id=p_partner and reversed_at is not null and payout_id is not null) then raise exception 'Reversal review required' using errcode='42501'; end if;
 select coalesce(sum(amount_cents),0),array_agg(id) into cents,entry_ids from macrogoal_partners_private.commission_entries
 where partner_user_id=p_partner and payout_id is null and reversed_at is null and cash_received_at is not null and cash_received_at<=now() and earned_at+make_interval(days=>c.hold_days)<=now();
 if cents<>p_expected_cents or cents<greatest(1,round(c.minimum_payout*100)::bigint) then raise exception 'Payable balance changed or below threshold' using errcode='22023'; end if;
 insert into macrogoal_partners_private.manual_payouts(partner_user_id,amount_cents,paypal_email,confirmation,recorded_by) values(p_partner,cents,a.paypal_email,ref,uid) returning id into payout;
 update macrogoal_partners_private.commission_entries set payout_id=payout where id=any(entry_ids);
 return jsonb_build_object('recorded',true,'amount_cents',cents,'confirmation',ref);
end $$;
create function macrogoal_partners_private.program_v2() returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('enrollment_open',enrollment_open and terms_version is not null and nullif(trim(terms_en),'') is not null and nullif(trim(terms_es),'') is not null,'attribution_open',attribution_open and terms_version is not null,'terms_version',case when enrollment_open then terms_version end,'terms_en',case when enrollment_open then terms_en end,'terms_es',case when enrollment_open then terms_es end,'hold_days',hold_days) from macrogoal_partners_private.control where singleton
$$;
revoke all on function macrogoal_partners_private.program_v2() from public,anon,authenticated;
grant execute on function macrogoal_partners_private.program_v2() to anon,authenticated;
create function public.partners_program_v2() returns jsonb language sql stable security invoker set search_path='' as $$select macrogoal_partners_private.program_v2()$$;
revoke all on function public.partners_program_v2() from public,anon,authenticated;
grant execute on function public.partners_program_v2() to anon,authenticated;
-- Prior paid identity check includes RevenueCat original IDs and aliases; an ambiguous old paying account cannot be claimed.
create function macrogoal_partners_private.prior_paid_v2(p_uid uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists (
  select 1 from public.revenuecat_events r
  cross join lateral (select to_jsonb(r) j) j
  cross join lateral (select coalesce(j.j#>'{raw_event,event}',j.j#>'{event_data,event}',j.j->'raw_event',j.j->'event_data','{}'::jsonb) e) e
  where r.environment='PRODUCTION' and r.event_type in ('INITIAL_PURCHASE','RENEWAL') and coalesce(r.amount_usd,r.revenue_usd,0)>0
    and (r.app_user_id=p_uid::text or j.j->>'original_app_user_id'=p_uid::text
      or e.e->>'app_user_id'=p_uid::text or e.e->>'original_app_user_id'=p_uid::text
      or (case when jsonb_typeof(e.e->'aliases')='array' then e.e->'aliases' else '[]'::jsonb end) ? p_uid::text
      or (case when jsonb_typeof(j.j->'aliases')='array' then j.j->'aliases' else '[]'::jsonb end) ? p_uid::text))
$$;
revoke all on function macrogoal_partners_private.prior_paid_v2(uuid) from public,anon,authenticated;
create or replace function macrogoal_partners_private.claim(slug_input text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=macrogoal_partners_private.verified_user(); link_row macrogoal_partners_private.links%rowtype; cfg macrogoal_partners_private.control%rowtype; linked uuid; new_account boolean;
begin
 if uid is null then raise exception 'Verified account required' using errcode='42501'; end if;
 select * into cfg from macrogoal_partners_private.control where singleton for share;
 if not cfg.attribution_open or cfg.terms_version is null then raise exception 'Attribution closed' using errcode='42501'; end if;
 select l.* into link_row from macrogoal_partners_private.links l join macrogoal_partners_private.applications a on a.user_id=l.user_id where l.slug=slug_input and l.active and a.state='approved' and macrogoal_partners_private.valid_paypal_v2(a.paypal_email) for share of l,a;
 if link_row.id is null or link_row.user_id=uid then raise exception 'Referral unavailable' using errcode='22023'; end if;
 select link_id into linked from macrogoal_partners_private.attributions where customer_user_id=uid;
 if linked is not null then return jsonb_build_object('attributed',linked=link_row.id); end if;
 select created_at>=now()-interval '7 days' into new_account from auth.users where id=uid;
 if not coalesce(new_account,false) or exists(select 1 from public.referrals where referred_id=uid) or exists(select 1 from public.affiliate_attributions where customer_user_id=uid) or macrogoal_partners_private.prior_paid_v2(uid) then raise exception 'Account not eligible' using errcode='42501'; end if;
 insert into macrogoal_partners_private.attributions(customer_user_id,link_id) values(uid,link_row.id) on conflict(customer_user_id) do nothing;
 return jsonb_build_object('attributed',(select link_id=link_row.id from macrogoal_partners_private.attributions where customer_user_id=uid));
end $$;
create or replace function macrogoal_partners_private.resolve_link(slug_input text) returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce((select c.attribution_open and c.terms_version is not null and exists(select 1 from macrogoal_partners_private.links l join macrogoal_partners_private.applications a on a.user_id=l.user_id where l.slug=slug_input and l.active and a.state='approved' and macrogoal_partners_private.valid_paypal_v2(a.paypal_email)) from macrogoal_partners_private.control c where singleton),false)
$$;
-- Service/owner-only internals. Authenticated callers may invoke guarded entry points only.
revoke all on function macrogoal_partners_private.require_admin_v2(),macrogoal_partners_private.valid_paypal_v2(text),macrogoal_partners_private.balance_v2(uuid),macrogoal_partners_private.apply_v2(text,text,text,text),macrogoal_partners_private.review_v2(uuid,text),macrogoal_partners_private.dashboard_v2(),macrogoal_partners_private.admin_v2(),macrogoal_partners_private.record_paid_v2(uuid,bigint,text,text) from public,anon,authenticated;
grant execute on function macrogoal_partners_private.apply_v2(text,text,text,text),macrogoal_partners_private.review_v2(uuid,text),macrogoal_partners_private.dashboard_v2(),macrogoal_partners_private.admin_v2(),macrogoal_partners_private.record_paid_v2(uuid,bigint,text,text) to authenticated;
create function public.partners_apply_v2(p_name text,p_handle text,p_paypal text,p_terms text) returns jsonb language sql security invoker set search_path='' as $$select macrogoal_partners_private.apply_v2(p_name,p_handle,p_paypal,p_terms)$$;
create function public.partners_review_v2(p_partner uuid,p_decision text) returns jsonb language sql security invoker set search_path='' as $$select macrogoal_partners_private.review_v2(p_partner,p_decision)$$;
create function public.partners_dashboard_v2() returns jsonb language sql stable security invoker set search_path='' as $$select macrogoal_partners_private.dashboard_v2()$$;
create function public.partners_admin_v2() returns jsonb language sql stable security invoker set search_path='' as $$select macrogoal_partners_private.admin_v2()$$;
create function public.partners_record_paid_v2(p_partner uuid,p_expected_cents bigint,p_paypal text,p_confirmation text) returns jsonb language sql security invoker set search_path='' as $$select macrogoal_partners_private.record_paid_v2(p_partner,p_expected_cents,p_paypal,p_confirmation)$$;
revoke all on function public.partners_apply_v2(text,text,text,text),public.partners_review_v2(uuid,text),public.partners_dashboard_v2(),public.partners_admin_v2(),public.partners_record_paid_v2(uuid,bigint,text,text) from public,anon,authenticated;
grant execute on function public.partners_apply_v2(text,text,text,text),public.partners_review_v2(uuid,text),public.partners_dashboard_v2(),public.partners_admin_v2(),public.partners_record_paid_v2(uuid,bigint,text,text) to authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
