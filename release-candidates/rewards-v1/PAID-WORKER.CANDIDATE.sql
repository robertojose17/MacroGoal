-- Apply only after other Rewards candidates and real verification.
begin;
create index rewards_paid_ingress_due on rewards_private.paid_ingress(captured_at,event_id)
  where cycle_id is null and attempts<3;
create function public.rewards_due_google_paid_v1(p_limit integer default 3)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare ids jsonb;
begin
 if not exists(select 1 from rewards_private.program where singleton and capture_enabled) then return '[]'::jsonb;end if;
 select coalesce(jsonb_agg(x.event_id order by x.captured_at,x.event_id),'[]'::jsonb) into ids
 from(select event_id,captured_at from rewards_private.paid_ingress
      where cycle_id is null and attempts<3 and (leased_until is null or leased_until<statement_timestamp())
      order by captured_at,event_id limit greatest(1,least(5,coalesce(p_limit,3)))) x;
 return ids;
end $$;
revoke all on function public.rewards_due_google_paid_v1(integer) from public,anon,authenticated;
grant execute on function public.rewards_due_google_paid_v1(integer) to service_role;
commit;
