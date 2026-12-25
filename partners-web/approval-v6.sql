-- Partners registration lifecycle, isolated from the production app and legacy affiliate ledgers.
-- Run after immutable agreement acceptance v5. All program switches remain closed.
begin;
alter table macrogoal_partners_private.applications
 add column auto_approve_at timestamptz not null default (date_bin(interval '5 minutes',now()+interval '24 hours','2000-01-01 00:00:00+00'::timestamptz)),
 add column revoked_at timestamptz,
 add column revoked_by uuid references auth.users(id) on delete set null,
 add column revocation_reason text;
alter table macrogoal_partners_private.applications drop constraint applications_state_check;
alter table macrogoal_partners_private.applications add constraint applications_state_check check(state in ('pending','approved','declined','withdrawn','revoked'));
alter table macrogoal_partners_private.applications add constraint applications_revocation_check check((state='revoked')=(revoked_at is not null and revocation_reason is not null));
create index applications_due_auto_idx on macrogoal_partners_private.applications(auto_approve_at,user_id) where state='pending';

-- Owner/scheduler-only, authenticated callers cannot execute this internal worker.
-- No application created or state advanced unless current terms and all required fields match.
create function macrogoal_partners_private.approve_due_v1(p_only uuid default null) returns integer
language plpgsql security definer set search_path='' as $$
declare c macrogoal_partners_private.control%rowtype; a macrogoal_partners_private.applications%rowtype; n integer:=0;
begin
 select * into c from macrogoal_partners_private.control where singleton for share;
 if not c.enrollment_open or not macrogoal_partners_private.agreement_config_matches_v1(c) then return 0; end if;
 for a in
  select ap.* from macrogoal_partners_private.applications ap
  where ap.state='pending' and ap.auto_approve_at<=now() and (p_only is null or ap.user_id=p_only)
  and ap.terms_version=c.terms_version and macrogoal_partners_private.valid_paypal_v2(ap.paypal_email)
  and char_length(trim(ap.display_name)) between 2 and 100 and char_length(trim(ap.handle)) between 1 and 160
  and exists(select 1 from macrogoal_partners_private.agreement_receipts r where r.user_id=ap.user_id and r.version=c.terms_version)
  and exists(select 1 from auth.users u where u.id=ap.user_id and u.email_confirmed_at is not null)
  and not exists(select 1 from public.affiliate_profiles p where p.user_id=ap.user_id and p.status in ('approved','active'))
  order by ap.auto_approve_at,ap.user_id limit 100 for update of ap skip locked
 loop
  insert into macrogoal_partners_private.links(user_id,slug,active) values(a.user_id,replace(gen_random_uuid()::text,'-',''),true);
  update macrogoal_partners_private.applications set state='approved',reviewed_at=now(),reviewed_by=null where user_id=a.user_id and state='pending';
  n:=n+1;
 end loop;
 return n;
end $$;
-- Revocation disables new referrals and payouts. Existing money records stay retained;
-- unsettled/contested amounts are held for review, not falsely marked refunded or erased.
create function macrogoal_partners_private.revoke_v1(p_partner uuid,p_reason text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=macrogoal_partners_private.require_admin_v2(); a macrogoal_partners_private.applications%rowtype;
begin
 if p_reason is null or char_length(trim(p_reason)) not between 3 and 300 then raise exception 'A reason is required' using errcode='22023'; end if;
 -- same lock order as claims, approvals, preparation
 perform 1 from macrogoal_partners_private.control where singleton for share;
 select * into a from macrogoal_partners_private.applications where user_id=p_partner for update;
 if a.user_id is null or a.state<>'approved' then raise exception 'Only an approved partner can be revoked' using errcode='22023'; end if;
 update macrogoal_partners_private.links set active=false where user_id=p_partner;
 update macrogoal_partners_private.applications set state='revoked',revoked_at=now(),revoked_by=uid,revocation_reason=trim(p_reason) where user_id=p_partner;
 return jsonb_build_object('state','revoked','revoked_at',now());
end $$;
-- Reject post-revocation earnings at the ledger boundary; earlier legitimate claims can be reconciled.
create function macrogoal_partners_private.no_post_revocation_earning_v1() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 perform 1 from macrogoal_partners_private.applications a where a.user_id=new.partner_user_id for share;
 if exists(select 1 from macrogoal_partners_private.applications a where a.user_id=new.partner_user_id and a.state='revoked' and new.earned_at>=a.revoked_at) then
  raise exception 'Partner revoked before earning' using errcode='42501';
 end if;
 return new;
end $$;
create trigger no_post_revocation_earning before insert on macrogoal_partners_private.commission_entries for each row execute function macrogoal_partners_private.no_post_revocation_earning_v1();

-- New dashboards omit legacy data entirely. Zero is shown only for a verifiably empty new ledger;
-- a nonempty unreconciled ledger remains unavailable. No historical row is modified.
create function macrogoal_partners_private.dashboard_v6() returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=macrogoal_partners_private.verified_user(); a macrogoal_partners_private.applications%rowtype; b jsonb; ledger_empty boolean;
begin
 if uid is null then raise exception 'Authenticated account required' using errcode='42501'; end if;
 perform macrogoal_partners_private.approve_due_v1(uid);
 select * into a from macrogoal_partners_private.applications where user_id=uid;
 b:=macrogoal_partners_private.dashboard_v4();
 select not exists(select 1 from macrogoal_partners_private.commission_entries where partner_user_id=uid) into ledger_empty;
 if ledger_empty then b:=b || jsonb_build_object('pending_cents',0,'available_cents',0,'paid_sales',0,'renewals',0); end if;
 if not exists(select 1 from macrogoal_partners_private.payout_intents where partner_user_id=uid and state='prepared') then b:=b||jsonb_build_object('prepared_cents',0); end if;
 return b || jsonb_build_object('auto_approve_at',case when a.state='pending' then a.auto_approve_at end,'reviewed_at',a.reviewed_at,'approval_mode',case when a.reviewed_at is not null and a.state='approved' then case when a.reviewed_by is null then 'automatic' else 'manual' end end,'revoked_at',a.revoked_at,'review_required',coalesce((b->>'review_required')::boolean,false) or (a.state='revoked' and not ledger_empty)) - array['legacy_commission_records','legacy_payout_records','legacy_recorded_paid'];
end $$;
create function macrogoal_partners_private.admin_v6() returns jsonb
language plpgsql security definer set search_path='' as $$
declare b jsonb; rows jsonb; ledger_empty boolean; prepared_empty boolean; c macrogoal_partners_private.control%rowtype; due_cents bigint; pending_cents bigint; held_cents bigint;
begin
 perform macrogoal_partners_private.require_admin_v2();
 perform macrogoal_partners_private.approve_due_v1(null);
 b:=macrogoal_partners_private.admin_v4();
 select * into c from macrogoal_partners_private.control where singleton;
 select not exists(select 1 from macrogoal_partners_private.commission_entries) into ledger_empty;
 select not exists(select 1 from macrogoal_partners_private.payout_intents where state='prepared') into prepared_empty;
 select coalesce(sum(e.amount_cents) filter(where a.state='approved' and (e.cash_received_at is null or e.cash_received_at>now() or e.earned_at+make_interval(days=>c.hold_days)>now())),0),
 coalesce(sum(e.amount_cents) filter(where a.state='approved' and e.cash_received_at<=now() and e.earned_at+make_interval(days=>c.hold_days)<=now() and not exists(select 1 from macrogoal_partners_private.payout_intents i where i.state='prepared' and e.id=any(i.entry_ids))),0),
 coalesce(sum(e.amount_cents) filter(where a.state='revoked'),0)
 into pending_cents,due_cents,held_cents from macrogoal_partners_private.commission_entries e join macrogoal_partners_private.applications a on a.user_id=e.partner_user_id where e.reversed_at is null and e.payout_id is null;
 select coalesce(jsonb_agg(x||jsonb_build_object('auto_approve_at',a.auto_approve_at,'reviewed_at',a.reviewed_at,'approval_mode',case when a.state='approved' then case when a.reviewed_by is null then 'automatic' else 'manual' end end,'revoked_at',a.revoked_at,'revocation_reason',a.revocation_reason) order by a.created_at desc),'[]'::jsonb)
 into rows from jsonb_array_elements(b->'applications') x join macrogoal_partners_private.applications a on a.user_id=(x->>'partner_id')::uuid;
 return (b - array['legacy_applications','legacy_profiles','legacy_commission_records','legacy_payout_records']) || jsonb_build_object(
 'applications',rows,'pending_applications',(select count(*) from macrogoal_partners_private.applications where state='pending'),
 'approved_applications',(select count(*) from macrogoal_partners_private.applications where state='approved'),
 'revoked_applications',(select count(*) from macrogoal_partners_private.applications where state='revoked'),
 'ledger_empty',ledger_empty,'prepared_empty',prepared_empty,'pending_cents_total',case when c.reconciliation_live or ledger_empty then pending_cents end,'available_cents_total',case when c.reconciliation_live or ledger_empty then due_cents end,'held_cents_total',case when c.reconciliation_live or ledger_empty then held_cents end,'prepared_cents_total',case when c.reconciliation_live or prepared_empty then (select coalesce(sum(amount_cents),0) from macrogoal_partners_private.payout_intents where state='prepared') end,'paid_cents_total',(select coalesce(sum(amount_cents),0) from macrogoal_partners_private.manual_payouts),
 'paid_sales_total',case when c.reconciliation_live or ledger_empty then (select count(*) from macrogoal_partners_private.commission_entries where kind='initial' and reversed_at is null) end,
 'renewals_total',case when c.reconciliation_live or ledger_empty then (select count(*) from macrogoal_partners_private.commission_entries where kind='renewal' and reversed_at is null) end);
end $$;
create function public.partners_dashboard_v6() returns jsonb language sql security invoker set search_path='' as $$select macrogoal_partners_private.dashboard_v6()$$;
create function public.partners_admin_v6() returns jsonb language sql security invoker set search_path='' as $$select macrogoal_partners_private.admin_v6()$$;
create function public.partners_revoke_v1(p_partner uuid,p_reason text) returns jsonb language sql security invoker set search_path='' as $$select macrogoal_partners_private.revoke_v1(p_partner,p_reason)$$;
revoke all on function macrogoal_partners_private.approve_due_v1(uuid),macrogoal_partners_private.no_post_revocation_earning_v1(),macrogoal_partners_private.revoke_v1(uuid,text),macrogoal_partners_private.dashboard_v6(),macrogoal_partners_private.admin_v6(),public.partners_dashboard_v6(),public.partners_admin_v6(),public.partners_revoke_v1(uuid,text) from public,anon,authenticated;
grant execute on function macrogoal_partners_private.revoke_v1(uuid,text),macrogoal_partners_private.dashboard_v6(),macrogoal_partners_private.admin_v6(),public.partners_dashboard_v6(),public.partners_admin_v6(),public.partners_revoke_v1(uuid,text) to authenticated;
notify pgrst,'reload schema';
commit;
