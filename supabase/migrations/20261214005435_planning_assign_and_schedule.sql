-- Keep existing clients' two-step API intact. The new client commits the
-- exact calendar assignment and the pending Food entries in one transaction.
create or replace function public.planning_assign_and_schedule_v1(
  p_owner uuid,p_date date,p_plan_id uuid,p_expected_plan_id uuid
)
returns jsonb
language plpgsql security invoker set search_path=''
as $$
declare
  assignment_receipt jsonb;
  schedule_receipt jsonb;
  inserted integer;
  updated integer;
  removed integer;
begin
  -- Each call uses the same owner lock, invoker/RLS and provenance rules.
  -- Do not catch errors: scheduling failure must roll back the assignment.
  assignment_receipt:=public.planning_apply_day_v1(p_owner,p_date,p_plan_id,p_expected_plan_id,'assign');
  schedule_receipt:=public.planning_apply_day_v1(p_owner,p_date,p_plan_id,p_plan_id,'schedule');
  inserted:=(assignment_receipt->>'inserted')::int+(schedule_receipt->>'inserted')::int;
  updated:=(assignment_receipt->>'updated')::int+(schedule_receipt->>'updated')::int;
  removed:=(assignment_receipt->>'removed')::int+(schedule_receipt->>'removed')::int;
  return jsonb_build_object('status',case when inserted+updated+removed>0 then 'scheduled' else 'unchanged' end,
    'inserted',inserted,'updated',updated,'removed',removed);
end;
$$;

revoke all on function public.planning_assign_and_schedule_v1(uuid,date,uuid,uuid) from public,anon;
grant execute on function public.planning_assign_and_schedule_v1(uuid,date,uuid,uuid) to authenticated;
