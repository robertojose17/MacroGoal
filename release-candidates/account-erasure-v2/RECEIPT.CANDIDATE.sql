-- Candidate only. Apply atomically with the matching v2 edge before shipping the native client.
begin;
create table macrogoal_erasure_private.client_receipts_v2(
  receipt_hash bytea primary key check(octet_length(receipt_hash)=32),
  request_id uuid not null references macrogoal_erasure_private.requests(id) on delete cascade
);
create index client_receipts_v2_request on macrogoal_erasure_private.client_receipts_v2(request_id);
alter table macrogoal_erasure_private.client_receipts_v2 enable row level security;
revoke all on macrogoal_erasure_private.client_receipts_v2 from public, anon, authenticated, service_role;

create function public.account_erasure_request_v2(p_actor uuid,p_verified_aliases text[],p_receipt uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_existing uuid; v_hash bytea;
begin
  if p_receipt is null or p_receipt::text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    raise exception 'Invalid receipt';
  end if;
  v_hash := pg_catalog.sha256(pg_catalog.convert_to(p_receipt::text,'UTF8'));
  -- Existing v1 is the authoritative intake, including actor, billing and affiliate guards.
  -- All v1 writes and binding are one transaction. Any collision rolls back intake.
  v_id := public.account_erasure_request_v1(p_actor,p_verified_aliases);
  perform 1 from macrogoal_erasure_private.requests where id=v_id and user_id=p_actor for update;
  if not found then raise exception 'Request unavailable'; end if;
  select request_id into v_existing from macrogoal_erasure_private.client_receipts_v2 where receipt_hash=v_hash;
  if found then
    if v_existing<>v_id then raise exception 'Receipt unavailable'; end if;
    return v_id;
  end if;
  if (select count(*) from macrogoal_erasure_private.client_receipts_v2 where request_id=v_id)>=8 then
    raise exception 'Receipt limit';
  end if;
  insert into macrogoal_erasure_private.client_receipts_v2(receipt_hash,request_id) values(v_hash,v_id);
  return v_id;
end $$;
revoke all on function public.account_erasure_request_v2(uuid,text[],uuid) from public, anon, authenticated;
grant execute on function public.account_erasure_request_v2(uuid,text[],uuid) to service_role;

create function public.account_erasure_receipt_status_v2(p_receipt uuid)
returns text language sql stable security definer set search_path='' as $$
  select public.account_erasure_receipt_status_v1(request_id)
  from macrogoal_erasure_private.client_receipts_v2
  where receipt_hash=pg_catalog.sha256(pg_catalog.convert_to(p_receipt::text,'UTF8'))
    and p_receipt::text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
$$;
revoke all on function public.account_erasure_receipt_status_v2(uuid) from public, anon, authenticated;
grant execute on function public.account_erasure_receipt_status_v2(uuid) to service_role;
commit;
