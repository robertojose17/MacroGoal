-- Closed-stage additive candidate. No payment initiator or network calls.
begin;
create table macrogoal_partners_private.payout_intents (
 id uuid primary key default gen_random_uuid(),
 partner_user_id uuid references auth.users(id) on delete set null,
 amount_cents bigint not null check(amount_cents>0),
 currency text not null default 'USD' check(currency='USD'),
 paypal_email text not null,
 entry_ids uuid[] not null check(cardinality(entry_ids)>0),
 state text not null default 'prepared' check(state in ('prepared','recorded')),
 created_at timestamptz not null default now(),
 prepared_by uuid references auth.users(id) on delete set null,
 payout_id uuid unique references macrogoal_partners_private.manual_payouts(id),
 check((state='recorded')=(payout_id is not null))
);
create unique index partner_one_open_payout on macrogoal_partners_private.payout_intents(partner_user_id) where state='prepared';
alter table macrogoal_partners_private.payout_intents enable row level security;
revoke all on macrogoal_partners_private.payout_intents from public,anon,authenticated;
-- Disable the earlier direct-record route: preparation must happen before sending money.
revoke execute on function public.partners_record_paid_v2(uuid,bigint,text,text),macrogoal_partners_private.record_paid_v2(uuid,bigint,text,text) from authenticated;
create function macrogoal_partners_private.prepare_payout_v3(p_partner uuid,p_expected_cents bigint,p_paypal text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=macrogoal_partners_private.require_admin_v2(); c macrogoal_partners_private.control%rowtype; a macrogoal_partners_private.applications%rowtype; i macrogoal_partners_private.payout_intents%rowtype; cents bigint; ids uuid[];
begin
 select * into c from macrogoal_partners_private.control where singleton for share;
 if not c.payouts_open or not c.reconciliation_live or c.terms_version is null then raise exception 'Payout preparation closed' using errcode='42501'; end if;
 select * into a from macrogoal_partners_private.applications where user_id=p_partner for update;
 if a.user_id is null or a.state<>'approved' or not macrogoal_partners_private.valid_paypal_v2(a.paypal_email) then raise exception 'Partner not eligible' using errcode='22023'; end if;
 select * into i from macrogoal_partners_private.payout_intents where partner_user_id=p_partner and state='prepared' for update;
 if i.id is not null then return jsonb_build_object('id',i.id,'amount_cents',i.amount_cents,'paypal_email',i.paypal_email,'currency',i.currency,'existing',true); end if;
 if p_paypal is distinct from a.paypal_email or p_expected_cents is null then raise exception 'Payee changed' using errcode='22023'; end if;
 perform 1 from macrogoal_partners_private.commission_entries where partner_user_id=p_partner for update;
 if exists(select 1 from macrogoal_partners_private.commission_entries where partner_user_id=p_partner and reversed_at is not null and payout_id is not null) then raise exception 'Reversal review required' using errcode='42501'; end if;
 select coalesce(sum(amount_cents),0),array_agg(id order by id) into cents,ids from macrogoal_partners_private.commission_entries
 where partner_user_id=p_partner and payout_id is null and reversed_at is null and cash_received_at is not null and cash_received_at<=now() and earned_at+make_interval(days=>c.hold_days)<=now();
 if cents<>p_expected_cents or cents<greatest(1,round(c.minimum_payout*100)::bigint) then raise exception 'Balance changed' using errcode='22023'; end if;
 insert into macrogoal_partners_private.payout_intents(partner_user_id,amount_cents,paypal_email,entry_ids,prepared_by) values(p_partner,cents,p_paypal,ids,uid) returning * into i;
 return jsonb_build_object('id',i.id,'amount_cents',i.amount_cents,'paypal_email',i.paypal_email,'currency',i.currency,'existing',false);
end $$;
create function macrogoal_partners_private.record_intent_v3(p_intent uuid,p_confirmation text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=macrogoal_partners_private.require_admin_v2(); c macrogoal_partners_private.control%rowtype; a macrogoal_partners_private.applications%rowtype; i macrogoal_partners_private.payout_intents%rowtype; p macrogoal_partners_private.manual_payouts%rowtype; owner_id uuid; cents bigint; n bigint; all_unpaid boolean; ref text:=upper(trim(p_confirmation));
begin
 if ref is null or ref !~ '^[A-Z0-9][A-Z0-9._-]{5,99}$' then raise exception 'Confirmation required' using errcode='22023'; end if;
 select * into c from macrogoal_partners_private.control where singleton for share;
 if not c.payouts_open or not c.reconciliation_live or c.terms_version is null then raise exception 'Recording closed; verify PayPal before retry' using errcode='42501'; end if;
 select partner_user_id into owner_id from macrogoal_partners_private.payout_intents where id=p_intent;
 if owner_id is null then raise exception 'Intent unavailable' using errcode='22023'; end if;
 select * into a from macrogoal_partners_private.applications where user_id=owner_id for update;
 select * into i from macrogoal_partners_private.payout_intents where id=p_intent and partner_user_id=owner_id for update;
 if i.id is null then raise exception 'Intent unavailable' using errcode='22023'; end if;
 if i.state='recorded' then
  select * into p from macrogoal_partners_private.manual_payouts where id=i.payout_id;
  if p.confirmation=ref then return jsonb_build_object('recorded',true,'amount_cents',p.amount_cents,'confirmation',p.confirmation); end if;
  raise exception 'Intent already recorded with a different confirmation' using errcode='22023';
 end if;
 perform 1 from macrogoal_partners_private.commission_entries where id=any(i.entry_ids) for update;
 select count(*),coalesce(sum(amount_cents),0),coalesce(bool_and(payout_id is null and partner_user_id=i.partner_user_id),false) into n,cents,all_unpaid from macrogoal_partners_private.commission_entries where id=any(i.entry_ids);
 if n<>cardinality(i.entry_ids) or cents<>i.amount_cents or not all_unpaid then raise exception 'Reserved ledger changed; manual review required, do not repay' using errcode='22023'; end if;
 -- Record only a payment the admin already sent. Reversals since reservation remain
 -- on their ledger rows and existing balance rules block further payouts for review.
 insert into macrogoal_partners_private.manual_payouts(partner_user_id,amount_cents,paypal_email,confirmation,recorded_by) values(owner_id,i.amount_cents,i.paypal_email,ref,uid) returning * into p;
 update macrogoal_partners_private.commission_entries set payout_id=p.id where id=any(i.entry_ids);
 update macrogoal_partners_private.payout_intents set state='recorded',payout_id=p.id where id=i.id;
 return jsonb_build_object('recorded',true,'amount_cents',p.amount_cents,'confirmation',p.confirmation);
end $$;
create function macrogoal_partners_private.dashboard_v3() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=macrogoal_partners_private.verified_user(); base jsonb; reserved bigint; cleared_reserved bigint; c macrogoal_partners_private.control%rowtype;
begin
 if uid is null then raise exception 'Verified account required' using errcode='42501'; end if;
 base:=macrogoal_partners_private.dashboard_v2();
 select * into c from macrogoal_partners_private.control where singleton;
 select coalesce(sum(amount_cents),0) into reserved from macrogoal_partners_private.payout_intents where partner_user_id=uid and state='prepared';
 select coalesce(sum(e.amount_cents),0) into cleared_reserved from macrogoal_partners_private.payout_intents i join macrogoal_partners_private.commission_entries e on e.id=any(i.entry_ids) where i.partner_user_id=uid and i.state='prepared' and e.payout_id is null and e.reversed_at is null and e.cash_received_at<=now() and e.earned_at+make_interval(days=>c.hold_days)<=now();
 return base || jsonb_build_object('available_cents',case when c.reconciliation_live then greatest(0,coalesce((base->>'available_cents')::bigint,0)-cleared_reserved) end,'prepared_cents',case when c.reconciliation_live then reserved end,'payout_ready',false);
end $$;
create function macrogoal_partners_private.admin_v3() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare base jsonb; active jsonb; c macrogoal_partners_private.control%rowtype;
begin
 perform macrogoal_partners_private.require_admin_v2();
 base:=macrogoal_partners_private.admin_v2();
 select * into c from macrogoal_partners_private.control where singleton;
 select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'partner_id',i.partner_user_id,'amount_cents',i.amount_cents,'paypal_email',i.paypal_email,'currency',i.currency,'created_at',i.created_at,'cleared_reserved_cents',(select coalesce(sum(e.amount_cents),0) from macrogoal_partners_private.commission_entries e where e.id=any(i.entry_ids) and e.payout_id is null and e.reversed_at is null and e.cash_received_at<=now() and e.earned_at+make_interval(days=>c.hold_days)<=now()),'review_required',(
  select count(*)<>cardinality(i.entry_ids) or coalesce(sum(e.amount_cents),0)<>i.amount_cents
      or not coalesce(bool_and(e.partner_user_id=i.partner_user_id and e.payout_id is null and e.reversed_at is null and e.cash_received_at is not null and e.cash_received_at<=now() and e.earned_at+make_interval(days=>c.hold_days)<=now()),false)
  from macrogoal_partners_private.commission_entries e where e.id=any(i.entry_ids)
 ) or not exists(select 1 from macrogoal_partners_private.applications a where a.user_id=i.partner_user_id and a.state='approved' and a.paypal_email=i.paypal_email))), '[]'::jsonb) into active from macrogoal_partners_private.payout_intents i where i.state='prepared' and i.partner_user_id is not null;
 return base || jsonb_build_object('prepared_payouts',active);
end $$;
create function public.partners_prepare_payout_v3(p_partner uuid,p_expected_cents bigint,p_paypal text) returns jsonb language sql security invoker set search_path='' as $$select macrogoal_partners_private.prepare_payout_v3(p_partner,p_expected_cents,p_paypal)$$;
create function public.partners_record_intent_v3(p_intent uuid,p_confirmation text) returns jsonb language sql security invoker set search_path='' as $$select macrogoal_partners_private.record_intent_v3(p_intent,p_confirmation)$$;
create function public.partners_dashboard_v3() returns jsonb language sql stable security invoker set search_path='' as $$select macrogoal_partners_private.dashboard_v3()$$;
create function public.partners_admin_v3() returns jsonb language sql stable security invoker set search_path='' as $$select macrogoal_partners_private.admin_v3()$$;
revoke all on function macrogoal_partners_private.prepare_payout_v3(uuid,bigint,text),macrogoal_partners_private.record_intent_v3(uuid,text),macrogoal_partners_private.admin_v3(),macrogoal_partners_private.dashboard_v3(),public.partners_dashboard_v3(),public.partners_prepare_payout_v3(uuid,bigint,text),public.partners_record_intent_v3(uuid,text),public.partners_admin_v3() from public,anon,authenticated;
grant execute on function macrogoal_partners_private.prepare_payout_v3(uuid,bigint,text),macrogoal_partners_private.record_intent_v3(uuid,text),macrogoal_partners_private.admin_v3(),macrogoal_partners_private.dashboard_v3(),public.partners_dashboard_v3(),public.partners_prepare_payout_v3(uuid,bigint,text),public.partners_record_intent_v3(uuid,text),public.partners_admin_v3() to authenticated;
notify pgrst,'reload schema';
commit;
