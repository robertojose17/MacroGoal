begin;
-- Material revisions require an exact new version and affirmative acceptance.
create function macrogoal_partners_private.current_agreement_accepted_v1(p_partner uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from macrogoal_partners_private.control c
 join macrogoal_partners_private.applications a on a.user_id=p_partner and a.terms_version=c.terms_version
 join macrogoal_partners_private.agreement_receipts r on r.user_id=a.user_id and r.version=c.terms_version
 where c.singleton and a.state in ('pending','approved') and macrogoal_partners_private.agreement_config_matches_v1(c))
$$;
create function macrogoal_partners_private.reaccept_v1(p_terms text,p_accept boolean,p_locale text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=macrogoal_partners_private.verified_user(); c macrogoal_partners_private.control%rowtype; a macrogoal_partners_private.applications%rowtype; v macrogoal_partners_private.agreement_versions%rowtype;
begin
 if uid is null or p_accept is distinct from true or p_locale is null or p_locale not in ('en','es') then raise exception 'Affirmative acceptance required' using errcode='42501'; end if;
 select * into c from macrogoal_partners_private.control where singleton for share;
 if not c.enrollment_open or c.terms_version is distinct from p_terms or not macrogoal_partners_private.agreement_config_matches_v1(c) then raise exception 'Agreement changed or enrollment closed' using errcode='42501'; end if;
 select * into a from macrogoal_partners_private.applications where user_id=uid for update;
 if a.user_id is null or a.state not in ('pending','approved') or not macrogoal_partners_private.valid_paypal_v2(a.paypal_email) then raise exception 'Application not eligible' using errcode='42501'; end if;
 select * into strict v from macrogoal_partners_private.agreement_versions where version=p_terms;
 insert into macrogoal_partners_private.agreement_receipts(user_id,version,locale,terms_en_sha256,terms_es_sha256)
 values(uid,p_terms,p_locale,encode(sha256(convert_to(v.terms_en,'UTF8')),'hex'),encode(sha256(convert_to(v.terms_es,'UTF8')),'hex')) on conflict(user_id,version) do nothing;
 if a.terms_version is distinct from p_terms then
  update macrogoal_partners_private.applications set terms_version=p_terms,auto_approve_at=case when state='pending' then date_bin(interval '5 minutes',now()+interval '24 hours','2000-01-01 00:00:00+00'::timestamptz) else auto_approve_at end where user_id=uid;
 end if;
 return jsonb_build_object('state',a.state,'agreement_version',p_terms);
end $$;
create function macrogoal_partners_private.dashboard_v7() returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=macrogoal_partners_private.verified_user(); d jsonb; a macrogoal_partners_private.applications%rowtype; c macrogoal_partners_private.control%rowtype; needs boolean:=false; n bigint;
begin
 if uid is null then raise exception 'Authenticated account required' using errcode='42501'; end if;
 d:=macrogoal_partners_private.dashboard_v6();
 select * into a from macrogoal_partners_private.applications where user_id=uid;
 select * into c from macrogoal_partners_private.control where singleton;
 select count(*) into n from macrogoal_partners_private.attributions at join macrogoal_partners_private.links l on l.id=at.link_id where l.user_id=uid;
 needs:=coalesce(c.enrollment_open and a.state in ('pending','approved') and not macrogoal_partners_private.current_agreement_accepted_v1(uid),false);
 if a.state in ('pending','approved') and not macrogoal_partners_private.current_agreement_accepted_v1(uid) then d:=d||jsonb_build_object('link_slug',null); end if;
 return d||jsonb_build_object('verified_referred_accounts',n,'agreement_required',needs);
end $$;
create function public.partners_dashboard_v7() returns jsonb language sql security invoker set search_path='' as $$select macrogoal_partners_private.dashboard_v7()$$;
create function public.partners_reaccept_v1(p_terms text,p_accept boolean,p_locale text) returns jsonb language sql security invoker set search_path='' as $$select macrogoal_partners_private.reaccept_v1(p_terms,p_accept,p_locale)$$;
revoke all on function macrogoal_partners_private.current_agreement_accepted_v1(uuid),macrogoal_partners_private.dashboard_v7(),macrogoal_partners_private.reaccept_v1(text,boolean,text),public.partners_dashboard_v7(),public.partners_reaccept_v1(text,boolean,text) from public,anon,authenticated;
grant execute on function macrogoal_partners_private.dashboard_v7(),macrogoal_partners_private.reaccept_v1(text,boolean,text),public.partners_dashboard_v7(),public.partners_reaccept_v1(text,boolean,text) to authenticated;
create or replace function macrogoal_partners_private.claim(slug_input text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=macrogoal_partners_private.verified_user(); link_row macrogoal_partners_private.links%rowtype; cfg macrogoal_partners_private.control%rowtype; linked uuid; new_account boolean;
begin
 if uid is null then raise exception 'Verified account required' using errcode='42501'; end if;
 select * into cfg from macrogoal_partners_private.control where singleton for share;
 if not cfg.attribution_open or cfg.terms_version is null then raise exception 'Attribution closed' using errcode='42501'; end if;
 select l.* into link_row from macrogoal_partners_private.links l join macrogoal_partners_private.applications a on a.user_id=l.user_id where l.slug=slug_input and l.active and a.state='approved' and macrogoal_partners_private.valid_paypal_v2(a.paypal_email) and macrogoal_partners_private.current_agreement_accepted_v1(a.user_id) for share of l,a;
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
 select coalesce((select c.attribution_open and c.terms_version is not null and exists(select 1 from macrogoal_partners_private.links l join macrogoal_partners_private.applications a on a.user_id=l.user_id where l.slug=slug_input and l.active and a.state='approved' and macrogoal_partners_private.valid_paypal_v2(a.paypal_email) and macrogoal_partners_private.current_agreement_accepted_v1(a.user_id)) from macrogoal_partners_private.control c where singleton),false)
$$;
create or replace function macrogoal_partners_private.click_v1(p_slug text,p_click uuid,p_platform text) returns boolean
language plpgsql security definer set search_path='' as $$
declare l uuid; cfg macrogoal_partners_private.control%rowtype;
begin
 if p_click is null or p_platform is null or p_platform not in ('APP_STORE','PLAY_STORE') or p_slug is null or p_slug !~ '^[a-z0-9-]{16,80}$' then return false; end if;
 select * into cfg from macrogoal_partners_private.control where singleton for share;
 if not cfg.attribution_open or cfg.terms_version is null then return false; end if;
 select links.id into l from macrogoal_partners_private.links links join macrogoal_partners_private.applications a on a.user_id=links.user_id where links.slug=p_slug and links.active and a.state='approved' and macrogoal_partners_private.valid_paypal_v2(a.paypal_email) and macrogoal_partners_private.current_agreement_accepted_v1(a.user_id) for share of links,a;
 if l is null then return false; end if;
 -- Per-link/day cap and serialized duplicate check; untrusted, no commission use.
 perform pg_advisory_xact_lock(hashtextextended(l::text, 39214));
 if exists(select 1 from macrogoal_partners_private.link_clicks where link_id=l and click_id=p_click) then return true; end if;
 if (select count(*) from macrogoal_partners_private.link_clicks where link_id=l and clicked_at>=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC')>=5000 then return false; end if;
 insert into macrogoal_partners_private.link_clicks(link_id,click_id,platform) values(l,p_click,p_platform);
 return true;
end $$;

notify pgrst,'reload schema';
commit;
