-- Candidate only; link clicks are approximate engagement, never purchases/downloads.
begin;
create table macrogoal_partners_private.link_clicks (
 link_id uuid not null references macrogoal_partners_private.links(id) on delete cascade,
 click_id uuid not null,
 platform text not null check(platform in ('APP_STORE','PLAY_STORE')),
 clicked_at timestamptz not null default now(),
 primary key(link_id,click_id)
);
create index partner_click_day on macrogoal_partners_private.link_clicks(link_id,clicked_at);
alter table macrogoal_partners_private.link_clicks enable row level security;
revoke all on macrogoal_partners_private.link_clicks from public,anon,authenticated;
create function macrogoal_partners_private.click_v1(p_slug text,p_click uuid,p_platform text) returns boolean
language plpgsql security definer set search_path='' as $$
declare l uuid; cfg macrogoal_partners_private.control%rowtype;
begin
 if p_click is null or p_platform is null or p_platform not in ('APP_STORE','PLAY_STORE') or p_slug is null or p_slug !~ '^[a-z0-9-]{16,80}$' then return false; end if;
 select * into cfg from macrogoal_partners_private.control where singleton for share;
 if not cfg.attribution_open or cfg.terms_version is null then return false; end if;
 select links.id into l from macrogoal_partners_private.links links join macrogoal_partners_private.applications a on a.user_id=links.user_id where links.slug=p_slug and links.active and a.state='approved' and macrogoal_partners_private.valid_paypal_v2(a.paypal_email) for share of links,a;
 if l is null then return false; end if;
 -- Per-link/day cap and serialized duplicate check; untrusted, no commission use.
 perform pg_advisory_xact_lock(hashtextextended(l::text, 39214));
 if exists(select 1 from macrogoal_partners_private.link_clicks where link_id=l and click_id=p_click) then return true; end if;
 if (select count(*) from macrogoal_partners_private.link_clicks where link_id=l and clicked_at>=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC')>=5000 then return false; end if;
 insert into macrogoal_partners_private.link_clicks(link_id,click_id,platform) values(l,p_click,p_platform);
 return true;
end $$;
create function macrogoal_partners_private.click_stats(p_partner uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('apple_store_clicks',count(*) filter(where c.platform='APP_STORE'),'google_store_clicks',count(*) filter(where c.platform='PLAY_STORE'),'window_days',90)
 from macrogoal_partners_private.link_clicks c join macrogoal_partners_private.links l on l.id=c.link_id where l.user_id=p_partner and c.clicked_at>=now()-interval '90 days'
$$;
create function macrogoal_partners_private.dashboard_v4() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=macrogoal_partners_private.verified_user();
begin
 if uid is null then raise exception 'Verified account required' using errcode='42501'; end if;
 return macrogoal_partners_private.dashboard_v3() || jsonb_build_object('store_clicks',macrogoal_partners_private.click_stats(uid));
end $$;
create function macrogoal_partners_private.admin_v4() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare base jsonb; rows jsonb;
begin
 perform macrogoal_partners_private.require_admin_v2();
 base:=macrogoal_partners_private.admin_v3();
 select coalesce(jsonb_agg(a||jsonb_build_object('store_clicks',macrogoal_partners_private.click_stats((a->>'partner_id')::uuid))),'[]'::jsonb) into rows from jsonb_array_elements(base->'applications') a;
 return base || jsonb_build_object('applications',rows);
end $$;
create function public.partners_click_v1(p_slug text,p_click uuid,p_platform text) returns boolean language sql security invoker set search_path='' as $$select macrogoal_partners_private.click_v1(p_slug,p_click,p_platform)$$;
create function public.partners_dashboard_v4() returns jsonb language sql stable security invoker set search_path='' as $$select macrogoal_partners_private.dashboard_v4()$$;
create function public.partners_admin_v4() returns jsonb language sql stable security invoker set search_path='' as $$select macrogoal_partners_private.admin_v4()$$;
revoke all on function macrogoal_partners_private.click_v1(text,uuid,text),macrogoal_partners_private.click_stats(uuid),macrogoal_partners_private.dashboard_v4(),macrogoal_partners_private.admin_v4(),public.partners_click_v1(text,uuid,text),public.partners_dashboard_v4(),public.partners_admin_v4() from public,anon,authenticated;
grant execute on function macrogoal_partners_private.click_v1(text,uuid,text),public.partners_click_v1(text,uuid,text) to anon,authenticated;
grant execute on function macrogoal_partners_private.dashboard_v4(),macrogoal_partners_private.admin_v4(),public.partners_dashboard_v4(),public.partners_admin_v4() to authenticated;
notify pgrst,'reload schema';
commit;
