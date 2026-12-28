-- Additive, admin-only manual payment recovery; no payout is initiated and gates unchanged.
begin;
alter table macrogoal_partners_private.payout_intents
  add column cancelled_at timestamptz,
  add column cancelled_by uuid references auth.users(id) on delete set null,
  add column cancellation_reason text;
alter table macrogoal_partners_private.payout_intents drop constraint payout_intents_state_check;
alter table macrogoal_partners_private.payout_intents
  add constraint payout_intents_state_check check(state in ('prepared','recorded','cancelled')),
  add constraint payout_intents_cancel_evidence_v11 check (
    (state='cancelled' and cancelled_at is not null and cancellation_reason is not null and char_length(trim(cancellation_reason)) between 3 and 300)
    or (state<>'cancelled' and cancelled_at is null and cancelled_by is null and cancellation_reason is null)
  );
create table macrogoal_partners_private.paypal_change_history (
 id uuid primary key default gen_random_uuid(),
 partner_user_id uuid not null references macrogoal_partners_private.applications(user_id) on delete cascade,
 old_email text not null,
 new_email text not null,
 reason text not null check(char_length(trim(reason)) between 3 and 300),
 changed_by uuid references auth.users(id) on delete set null,
 changed_at timestamptz not null default now(),
 check(old_email<>new_email)
);
create index paypal_change_partner_time_v11 on macrogoal_partners_private.paypal_change_history(partner_user_id,changed_at desc);
alter table macrogoal_partners_private.paypal_change_history enable row level security;
revoke all on macrogoal_partners_private.paypal_change_history from public,anon,authenticated;

create function macrogoal_partners_private.cancel_intent_v1(p_intent uuid,p_not_sent boolean,p_reason text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=macrogoal_partners_private.require_admin_v2(); owner_id uuid; i macrogoal_partners_private.payout_intents%rowtype; why text:=trim(p_reason);
begin
 if p_not_sent is distinct from true or why is null or char_length(why) not between 3 and 300 then raise exception 'Verify payment was not sent and provide a reason' using errcode='22023'; end if;
 perform 1 from macrogoal_partners_private.control where singleton for share;
 select partner_user_id into owner_id from macrogoal_partners_private.payout_intents where id=p_intent;
 if owner_id is null then raise exception 'Intent unavailable' using errcode='22023'; end if;
 perform 1 from macrogoal_partners_private.applications where user_id=owner_id for update;
 select * into i from macrogoal_partners_private.payout_intents where id=p_intent and partner_user_id=owner_id for update;
 if i.id is null or i.state='recorded' then raise exception 'A recorded payment cannot be cancelled' using errcode='22023'; end if;
 if i.state='cancelled' then return jsonb_build_object('cancelled',true,'existing',true); end if;
 if i.state<>'prepared' or i.payout_id is not null then raise exception 'Intent unavailable' using errcode='22023'; end if;
 perform 1 from macrogoal_partners_private.commission_entries where id=any(i.entry_ids) for update;
 if exists(select 1 from macrogoal_partners_private.commission_entries where id=any(i.entry_ids) and (payout_id is not null or partner_user_id is distinct from owner_id)) then raise exception 'Reserved ledger changed; manual review required' using errcode='22023'; end if;
 update macrogoal_partners_private.payout_intents set state='cancelled',cancelled_at=now(),cancelled_by=uid,cancellation_reason=why where id=i.id;
 return jsonb_build_object('cancelled',true,'existing',false);
end $$;
create function macrogoal_partners_private.correct_paypal_v1(p_partner uuid,p_expected_email text,p_new_email text,p_reason text,p_verified_request boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=macrogoal_partners_private.require_admin_v2(); a macrogoal_partners_private.applications%rowtype; new_mail text:=trim(p_new_email); why text:=trim(p_reason);
begin
 if p_verified_request is distinct from true or not macrogoal_partners_private.valid_paypal_v2(new_mail) or why is null or char_length(why) not between 3 and 300 then raise exception 'Verified request, valid PayPal and reason required' using errcode='22023'; end if;
 perform 1 from macrogoal_partners_private.control where singleton for share;
 select * into a from macrogoal_partners_private.applications where user_id=p_partner for update;
 if a.user_id is null or a.state not in ('pending','approved') or a.paypal_email is null then raise exception 'Application unavailable' using errcode='22023'; end if;
 if exists(select 1 from macrogoal_partners_private.payout_intents where partner_user_id=p_partner and state='prepared') then raise exception 'Resolve the prepared payout first' using errcode='42501'; end if;
 if a.paypal_email is distinct from p_expected_email then raise exception 'Payee changed; refresh before retry' using errcode='22023'; end if;
 if a.paypal_email=new_mail then return jsonb_build_object('updated',false,'paypal_email',new_mail); end if;
 insert into macrogoal_partners_private.paypal_change_history(partner_user_id,old_email,new_email,reason,changed_by) values(p_partner,a.paypal_email,new_mail,why,uid);
 update macrogoal_partners_private.applications set paypal_email=new_mail where user_id=p_partner;
 return jsonb_build_object('updated',true,'paypal_email',new_mail);
end $$;
create function macrogoal_partners_private.paypal_history_v1(p_partner uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 perform macrogoal_partners_private.require_admin_v2();
 return (select coalesce(jsonb_agg(jsonb_build_object('old_email',old_email,'new_email',new_email,'reason',reason,'changed_at',changed_at) order by changed_at desc,id desc),'[]'::jsonb) from
 (select * from macrogoal_partners_private.paypal_change_history where partner_user_id=p_partner order by changed_at desc,id desc limit 25) h);
end $$;
create function macrogoal_partners_private.record_intent_v4(p_intent uuid,p_confirmation text,p_sent boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=macrogoal_partners_private.require_admin_v2(); c macrogoal_partners_private.control%rowtype; a macrogoal_partners_private.applications%rowtype; i macrogoal_partners_private.payout_intents%rowtype; p macrogoal_partners_private.manual_payouts%rowtype; owner_id uuid; cents bigint; n bigint; all_unpaid boolean; ref text:=upper(trim(p_confirmation));
begin
 if p_sent is distinct from true then raise exception 'Confirm the exact payment was already sent' using errcode='22023'; end if;
 if ref is null or ref !~ '^[A-Z0-9][A-Z0-9._-]{5,99}$' then raise exception 'Confirmation required' using errcode='22023'; end if;
 select * into c from macrogoal_partners_private.control where singleton for share;
 -- Only a previously prepared exact payment can be recorded, even after pausing. Preparation remains gated.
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
 if i.state<>'prepared' then raise exception 'Cancelled intent cannot be recorded; manual review required' using errcode='22023'; end if;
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

-- Existing cached clients retain their old gates, and can never record cancelled intents.
create or replace function macrogoal_partners_private.record_intent_v3(p_intent uuid,p_confirmation text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c macrogoal_partners_private.control%rowtype;
begin
 perform macrogoal_partners_private.require_admin_v2();
 select * into c from macrogoal_partners_private.control where singleton for share;
 if not c.payouts_open or not c.reconciliation_live or c.terms_version is null then raise exception 'Recording closed; refresh to record an already completed payment' using errcode='42501'; end if;
 return macrogoal_partners_private.record_intent_v4(p_intent,p_confirmation,true);
end $$;
create function public.partners_cancel_intent_v1(p_intent uuid,p_not_sent boolean,p_reason text) returns jsonb language sql security invoker set search_path='' as $$select macrogoal_partners_private.cancel_intent_v1(p_intent,p_not_sent,p_reason)$$;
create function public.partners_correct_paypal_v1(p_partner uuid,p_expected_email text,p_new_email text,p_reason text,p_verified_request boolean) returns jsonb language sql security invoker set search_path='' as $$select macrogoal_partners_private.correct_paypal_v1(p_partner,p_expected_email,p_new_email,p_reason,p_verified_request)$$;
create function public.partners_paypal_history_v1(p_partner uuid) returns jsonb language sql stable security invoker set search_path='' as $$select macrogoal_partners_private.paypal_history_v1(p_partner)$$;
create function public.partners_record_intent_v4(p_intent uuid,p_confirmation text,p_sent boolean) returns jsonb language sql security invoker set search_path='' as $$select macrogoal_partners_private.record_intent_v4(p_intent,p_confirmation,p_sent)$$;
revoke all on function macrogoal_partners_private.cancel_intent_v1(uuid,boolean,text),macrogoal_partners_private.correct_paypal_v1(uuid,text,text,text,boolean),macrogoal_partners_private.paypal_history_v1(uuid),macrogoal_partners_private.record_intent_v4(uuid,text,boolean),public.partners_cancel_intent_v1(uuid,boolean,text),public.partners_correct_paypal_v1(uuid,text,text,text,boolean),public.partners_paypal_history_v1(uuid),public.partners_record_intent_v4(uuid,text,boolean) from public,anon,authenticated;
grant execute on function macrogoal_partners_private.cancel_intent_v1(uuid,boolean,text),macrogoal_partners_private.correct_paypal_v1(uuid,text,text,text,boolean),macrogoal_partners_private.paypal_history_v1(uuid),macrogoal_partners_private.record_intent_v4(uuid,text,boolean),public.partners_cancel_intent_v1(uuid,boolean,text),public.partners_correct_paypal_v1(uuid,text,text,text,boolean),public.partners_paypal_history_v1(uuid),public.partners_record_intent_v4(uuid,text,boolean) to authenticated;
notify pgrst,'reload schema';
commit;
