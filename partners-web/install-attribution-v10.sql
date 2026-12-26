-- Additive: verified install-link claims; all launch/payment switches unchanged.
begin;
alter table macrogoal_partners_private.attributions
 add column install_click_id uuid,
 add column install_platform text,
 add constraint partner_install_source_v1 check ((install_click_id is null and install_platform is null) or
   (install_click_id is not null and install_platform is not null and install_platform in ('APP_STORE','PLAY_STORE')));
create unique index partner_install_nonce_once_v1
 on macrogoal_partners_private.attributions(link_id,install_click_id) where install_click_id is not null;
create function macrogoal_partners_private.claim_install_v1(p_slug text,p_click uuid,p_platform text,p_expected_owner uuid)
 returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=macrogoal_partners_private.verified_user(); cfg macrogoal_partners_private.control%rowtype;
 l macrogoal_partners_private.links%rowtype; c macrogoal_partners_private.link_clicks%rowtype;
 owner_created timestamptz; existing macrogoal_partners_private.attributions%rowtype;
begin
 if uid is null then return jsonb_build_object('status','unverified'); end if;
 if p_expected_owner is distinct from uid then return jsonb_build_object('status','wrong_owner'); end if;
 if p_slug is null or p_slug !~ '^[a-z0-9-]{16,80}$' or p_click is null or p_platform is null or p_platform not in ('APP_STORE','PLAY_STORE') then return jsonb_build_object('status','invalid'); end if;
 select * into cfg from macrogoal_partners_private.control where singleton for share;
 if not coalesce(cfg.attribution_open,false) or cfg.terms_version is null then return jsonb_build_object('status','closed'); end if;
 select links.* into l from macrogoal_partners_private.links links
 join macrogoal_partners_private.applications a on a.user_id=links.user_id
 where links.slug=p_slug and links.active and a.state='approved' and macrogoal_partners_private.valid_paypal_v2(a.paypal_email)
 and macrogoal_partners_private.current_agreement_accepted_v1(a.user_id) for share of links,a;
 if l.id is null or l.user_id=uid then return jsonb_build_object('status','ineligible'); end if;
 select * into c from macrogoal_partners_private.link_clicks where link_id=l.id and click_id=p_click for update;
 if c.click_id is null or c.platform<>p_platform then return jsonb_build_object('status','invalid'); end if;
 select * into existing from macrogoal_partners_private.attributions where customer_user_id=uid;
 if existing.customer_user_id is not null then
   return jsonb_build_object('status',case when existing.link_id=l.id and existing.install_click_id=p_click and existing.install_platform=p_platform then 'claimed' else 'ineligible' end);
 end if;
 select created_at into owner_created from auth.users where id=uid;
 if owner_created is null or owner_created<now()-interval '7 days' or c.clicked_at<now()-interval '7 days'
 or c.clicked_at>owner_created or exists(select 1 from public.referrals where referred_id=uid)
 or exists(select 1 from public.affiliate_attributions where customer_user_id=uid)
 or macrogoal_partners_private.prior_paid_v2(uid) then return jsonb_build_object('status','ineligible'); end if;
 insert into macrogoal_partners_private.attributions(customer_user_id,link_id,install_click_id,install_platform)
 values(uid,l.id,p_click,p_platform) on conflict do nothing;
 select * into existing from macrogoal_partners_private.attributions where customer_user_id=uid;
 return jsonb_build_object('status',case when existing.link_id=l.id and existing.install_click_id=p_click and existing.install_platform=p_platform then 'claimed' else 'ineligible' end);
end $$;
create function public.partners_claim_install_v1(p_slug text,p_click uuid,p_platform text,p_expected_owner uuid)
 returns jsonb language sql security invoker set search_path='' as $$
 select macrogoal_partners_private.claim_install_v1(p_slug,p_click,p_platform,p_expected_owner) $$;
revoke all on function macrogoal_partners_private.claim_install_v1(text,uuid,text,uuid), public.partners_claim_install_v1(text,uuid,text,uuid) from public,anon,authenticated;
grant execute on function macrogoal_partners_private.claim_install_v1(text,uuid,text,uuid), public.partners_claim_install_v1(text,uuid,text,uuid) to authenticated;
-- Tiny public read for the native signup UI: no customer data or agreement body.
create function macrogoal_partners_private.install_enabled_v1() returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce((select attribution_open and terms_version is not null from macrogoal_partners_private.control where singleton),false)
$$;
create function public.partners_install_enabled_v1() returns boolean
language sql stable security invoker set search_path='' as $$select macrogoal_partners_private.install_enabled_v1()$$;
revoke all on function macrogoal_partners_private.install_enabled_v1(),public.partners_install_enabled_v1() from public,anon,authenticated;
grant execute on function macrogoal_partners_private.install_enabled_v1(),public.partners_install_enabled_v1() to anon,authenticated;
-- Disable obsolete slug-only web claim before the new attribution route is activated.
revoke execute on function public.partners_claim_v1(text), macrogoal_partners_private.claim(text) from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
