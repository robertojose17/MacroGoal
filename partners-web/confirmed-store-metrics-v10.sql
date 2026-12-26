-- Engagement counts, independent of cash settlement. No balance/commission writes.
begin;
create function macrogoal_partners_private.confirmed_store_activity_v1(p_partner uuid)
 returns jsonb language sql stable security definer set search_path='' as $$
 with candidates as materialized (
   select a.customer_user_id,a.attributed_at,l.user_id partner_id,ap.revoked_at
   from macrogoal_partners_private.attributions a
   join macrogoal_partners_private.links l on l.id=a.link_id
   join macrogoal_partners_private.applications ap on ap.user_id=l.user_id
   where a.install_click_id is not null
 ), events as materialized (
   select c.partner_id,c.customer_user_id,r.store,r.event_type,r.purchased_at,
          r.raw_event#>>'{event,transaction_id}' tx,r.raw_event#>>'{event,original_transaction_id}' lineage
   from candidates c join public.revenuecat_events r on r.app_user_id=c.customer_user_id::text
   where r.environment='PRODUCTION' and r.raw_event#>>'{event,environment}'='PRODUCTION'
     and r.store in ('APP_STORE','PLAY_STORE') and r.raw_event#>>'{event,store}'=r.store
     and r.event_type in ('INITIAL_PURCHASE','RENEWAL') and r.raw_event#>>'{event,type}'=r.event_type
     and r.raw_event#>>'{event,app_user_id}'=r.app_user_id
     and r.amount_usd>0 and r.period_type in ('NORMAL','INTRO')
     and 'Macrogoal Pro'=any(r.entitlement_ids)
     and r.purchased_at>=c.attributed_at and r.purchased_at<=now() and r.created_at>=c.attributed_at
     and (c.revoked_at is null or r.purchased_at<c.revoked_at)
     and nullif(r.raw_event#>>'{event,transaction_id}','') is not null
     and nullif(r.raw_event#>>'{event,original_transaction_id}','') is not null
 ), distinct_charges as (
   -- conflicting transaction/identity evidence is excluded, never assigned by guess.
   select store,tx,min(partner_id::text)::uuid partner_id,min(customer_user_id::text)::uuid customer_user_id,
     min(lineage) lineage,min(event_type) event_type,min(purchased_at) purchased_at
   from events group by store,tx
   having count(distinct partner_id)=1 and count(distinct customer_user_id)=1
      and count(distinct lineage)=1 and count(distinct purchased_at)=1 and count(distinct event_type)=1
 ), not_refunded as (
   select d.* from distinct_charges d
   where not exists(
     select 1 from public.revenuecat_events r
     where r.environment='PRODUCTION' and r.store=d.store and r.raw_event#>>'{event,transaction_id}'=d.tx
       and (coalesce(r.amount_usd,r.revenue_usd,0)<0 or
            (r.event_type='CANCELLATION' and r.raw_event#>>'{event,cancel_reason}'='CUSTOMER_SUPPORT'))
   )
 ), ranked as (
   select n.*,row_number() over(partition by customer_user_id order by purchased_at,store,tx) seq,
      first_value(store) over(partition by customer_user_id order by purchased_at,store,tx) first_store,
      first_value(lineage) over(partition by customer_user_id order by purchased_at,store,tx) first_lineage,
      min(purchased_at) over(partition by customer_user_id) first_charge_at
   from not_refunded n
 )
 select jsonb_build_object('store_paid_accounts',count(*) filter(where seq=1),
   'store_paid_renewals',count(*) filter(where seq>1 and event_type='RENEWAL'
       and store=first_store and lineage=first_lineage and purchased_at<first_charge_at+interval '12 months'))
 from ranked where p_partner is null or partner_id=p_partner
$$;
revoke all on function macrogoal_partners_private.confirmed_store_activity_v1(uuid) from public,anon,authenticated;
create function macrogoal_partners_private.dashboard_v8() returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=macrogoal_partners_private.verified_user();d jsonb;
begin
 if uid is null then raise exception 'Authenticated account required' using errcode='42501'; end if;
 d:=macrogoal_partners_private.dashboard_v7();
 return d||macrogoal_partners_private.confirmed_store_activity_v1(uid);
end $$;
create function macrogoal_partners_private.admin_v7() returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform macrogoal_partners_private.require_admin_v2();
 return macrogoal_partners_private.admin_v6()||macrogoal_partners_private.confirmed_store_activity_v1(null);
end $$;
create function public.partners_dashboard_v8() returns jsonb language sql security invoker set search_path='' as $$select macrogoal_partners_private.dashboard_v8()$$;
create function public.partners_admin_v7() returns jsonb language sql security invoker set search_path='' as $$select macrogoal_partners_private.admin_v7()$$;
revoke all on function macrogoal_partners_private.dashboard_v8(),macrogoal_partners_private.admin_v7(),public.partners_dashboard_v8(),public.partners_admin_v7() from public,anon,authenticated;
grant execute on function macrogoal_partners_private.dashboard_v8(),macrogoal_partners_private.admin_v7(),public.partners_dashboard_v8(),public.partners_admin_v7() to authenticated;
notify pgrst,'reload schema';
commit;
