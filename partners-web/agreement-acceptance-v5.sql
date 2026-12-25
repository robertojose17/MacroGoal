-- Candidate only: no program activation, agreement text, financial figures, user or payout inserts.
-- Deploy only with tested portal apply_v3 (old apply_v2 will no longer accept browser calls).
begin;
do $$ begin
 if exists(select 1 from macrogoal_partners_private.control where enrollment_open or attribution_open or payouts_open or reconciliation_live) or exists(select 1 from macrogoal_partners_private.applications) then
   raise exception 'Program must be closed and pilot applications reviewed before agreement migration';
 end if;
end $$;
create table macrogoal_partners_private.agreement_versions(
 version text primary key check(char_length(version) between 1 and 60),
 terms_en text not null check(char_length(trim(terms_en))>0),
 terms_es text not null check(char_length(trim(terms_es))>0),
 rate numeric not null check(rate>=0 and rate<=1),
 months integer not null check(months>0),
 hold_days integer not null check(hold_days>=0),
 minimum_payout numeric not null check(minimum_payout>=0),
 published_at timestamptz not null default now()
);
create table macrogoal_partners_private.agreement_receipts(
 user_id uuid not null references macrogoal_partners_private.applications(user_id) on delete cascade,
 version text not null references macrogoal_partners_private.agreement_versions(version),
 accepted_at timestamptz not null default now(),
 locale text not null check(locale in ('en','es')),
 terms_en_sha256 text not null check(terms_en_sha256 ~ '^[a-f0-9]{64}$'),
 terms_es_sha256 text not null check(terms_es_sha256 ~ '^[a-f0-9]{64}$'),
 primary key(user_id,version)
);
alter table macrogoal_partners_private.agreement_versions enable row level security;
alter table macrogoal_partners_private.agreement_receipts enable row level security;
revoke all on macrogoal_partners_private.agreement_versions,macrogoal_partners_private.agreement_receipts from public,anon,authenticated;
create function macrogoal_partners_private.protect_agreement_version_v1() returns trigger
language plpgsql set search_path='' as $$ begin raise exception 'Published agreement versions are append-only; use a new version' using errcode='42501'; end $$;
create trigger agreement_version_append_only before update or delete on macrogoal_partners_private.agreement_versions for each row execute function macrogoal_partners_private.protect_agreement_version_v1();
create function macrogoal_partners_private.protect_agreement_receipt_v1() returns trigger
language plpgsql set search_path='' as $$ begin raise exception 'Agreement acceptance records cannot be edited' using errcode='42501'; end $$;
create trigger agreement_receipt_no_update before update on macrogoal_partners_private.agreement_receipts for each row execute function macrogoal_partners_private.protect_agreement_receipt_v1();
-- Preserve existing privacy-erasure cascade; do not expose any customer or taxpayer data.
create function macrogoal_partners_private.agreement_config_matches_v1(c macrogoal_partners_private.control) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from macrogoal_partners_private.agreement_versions v where v.version=c.terms_version and v.terms_en=c.terms_en and v.terms_es=c.terms_es and v.rate=c.rate and v.months=c.months and v.hold_days=c.hold_days and v.minimum_payout=c.minimum_payout and v.published_at<=now());
$$;
create function macrogoal_partners_private.require_approved_agreement_config_v1() returns trigger
language plpgsql security definer set search_path='' as $$ begin
 if (new.enrollment_open or new.attribution_open) and not macrogoal_partners_private.agreement_config_matches_v1(new) then raise exception 'Publish an exact immutable agreement version before opening enrollment or attribution' using errcode='42501'; end if;
 return new;
end $$;
create trigger agreement_before_open before insert or update on macrogoal_partners_private.control for each row execute function macrogoal_partners_private.require_approved_agreement_config_v1();
create function macrogoal_partners_private.require_application_agreement_v1() returns trigger
language plpgsql security definer set search_path='' as $$ begin
 if new.state='approved' and not exists(select 1 from macrogoal_partners_private.agreement_receipts r where r.user_id=new.user_id and r.version=new.terms_version) then raise exception 'No signed agreement for applicant' using errcode='42501'; end if;
 return new;
end $$;
create trigger agreement_before_approval before insert or update of state,terms_version on macrogoal_partners_private.applications for each row execute function macrogoal_partners_private.require_application_agreement_v1();
create function macrogoal_partners_private.apply_v3(p_name text,p_handle text,p_paypal text,p_terms text,p_accept boolean,p_locale text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=macrogoal_partners_private.verified_user(); c macrogoal_partners_private.control%rowtype; v macrogoal_partners_private.agreement_versions%rowtype; a macrogoal_partners_private.applications%rowtype; r macrogoal_partners_private.agreement_receipts%rowtype;
begin
 if uid is null or p_accept is distinct from true or p_locale is null or p_locale not in ('en','es') then raise exception 'Authenticated affirmative acceptance required' using errcode='42501'; end if;
 select * into c from macrogoal_partners_private.control where singleton for share;
 if not c.enrollment_open or c.terms_version is distinct from p_terms or not macrogoal_partners_private.agreement_config_matches_v1(c) then raise exception 'Enrollment closed or agreement changed' using errcode='42501'; end if;
 select * into strict v from macrogoal_partners_private.agreement_versions where version=p_terms;
 perform macrogoal_partners_private.apply_v2(p_name,p_handle,p_paypal,p_terms);
 select * into strict a from macrogoal_partners_private.applications where user_id=uid for update;
 if a.terms_version is distinct from p_terms then raise exception 'Existing agreement requires separate review' using errcode='42501'; end if;
 insert into macrogoal_partners_private.agreement_receipts(user_id,version,locale,terms_en_sha256,terms_es_sha256)
 values(uid,v.version,p_locale,encode(sha256(convert_to(v.terms_en,'UTF8')),'hex'),encode(sha256(convert_to(v.terms_es,'UTF8')),'hex')) on conflict(user_id,version) do nothing;
 select * into strict r from macrogoal_partners_private.agreement_receipts where user_id=uid and version=p_terms;
 return jsonb_build_object('state',a.state,'agreement_version',r.version,'accepted_at',r.accepted_at);
end $$;
create function macrogoal_partners_private.agreement_receipt_v1() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=macrogoal_partners_private.verified_user(); result jsonb;
begin
 if uid is null then raise exception 'Authenticated account required' using errcode='42501'; end if;
 select jsonb_build_object('version',r.version,'accepted_at',r.accepted_at,'locale',r.locale,'terms_en_sha256',r.terms_en_sha256,'terms_es_sha256',r.terms_es_sha256,'terms_en',v.terms_en,'terms_es',v.terms_es) into result from macrogoal_partners_private.agreement_receipts r join macrogoal_partners_private.agreement_versions v on v.version=r.version join macrogoal_partners_private.applications a on a.user_id=r.user_id and a.terms_version=r.version where r.user_id=uid;
 return result;
end $$;
create function macrogoal_partners_private.admin_agreement_status_v1(p_partner uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 perform macrogoal_partners_private.require_admin_v2();
 select jsonb_build_object('version',r.version,'accepted_at',r.accepted_at,'locale',r.locale,'terms_en_sha256',r.terms_en_sha256,'terms_es_sha256',r.terms_es_sha256) into result from macrogoal_partners_private.agreement_receipts r join macrogoal_partners_private.applications a on a.user_id=r.user_id and a.terms_version=r.version where r.user_id=p_partner;
 return result;
end $$;
revoke all on function macrogoal_partners_private.protect_agreement_version_v1(),macrogoal_partners_private.protect_agreement_receipt_v1(),macrogoal_partners_private.agreement_config_matches_v1(macrogoal_partners_private.control),macrogoal_partners_private.require_approved_agreement_config_v1(),macrogoal_partners_private.require_application_agreement_v1(),macrogoal_partners_private.apply_v3(text,text,text,text,boolean,text),macrogoal_partners_private.agreement_receipt_v1(),macrogoal_partners_private.admin_agreement_status_v1(uuid) from public,anon,authenticated;
-- Only wrappers and their owner-scoped private implementations have authenticated privileges.
create function public.partners_apply_v3(p_name text,p_handle text,p_paypal text,p_terms text,p_accept boolean,p_locale text) returns jsonb language sql security invoker set search_path='' as $$select macrogoal_partners_private.apply_v3(p_name,p_handle,p_paypal,p_terms,p_accept,p_locale)$$;
create function public.partners_agreement_receipt_v1() returns jsonb language sql stable security invoker set search_path='' as $$select macrogoal_partners_private.agreement_receipt_v1()$$;
create function public.partners_admin_agreement_status_v1(p_partner uuid) returns jsonb language sql stable security invoker set search_path='' as $$select macrogoal_partners_private.admin_agreement_status_v1(p_partner)$$;
revoke all on function public.partners_apply_v3(text,text,text,text,boolean,text),public.partners_agreement_receipt_v1(),public.partners_admin_agreement_status_v1(uuid) from public,anon,authenticated;
grant execute on function public.partners_apply_v3(text,text,text,text,boolean,text),public.partners_agreement_receipt_v1(),public.partners_admin_agreement_status_v1(uuid) to authenticated;
grant execute on function macrogoal_partners_private.apply_v3(text,text,text,text,boolean,text),macrogoal_partners_private.agreement_receipt_v1(),macrogoal_partners_private.admin_agreement_status_v1(uuid) to authenticated;
-- Retire old browser acceptance route; apply_v3 calls internal v2 as its definer.
revoke execute on function public.partners_apply_v2(text,text,text,text),macrogoal_partners_private.apply_v2(text,text,text,text) from public,anon,authenticated;
commit;
