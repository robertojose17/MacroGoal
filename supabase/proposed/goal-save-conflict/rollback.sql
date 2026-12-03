-- Use only if the new contract regresses. Reverts to the prior error behavior.
begin;
set local lock_timeout = '750ms';
set local statement_timeout = '5s';
create or replace function public.save_accepted_nutrition_goal_v1(
  p_expected_goal_id uuid, p_expected_updated_at timestamptz, p_request_id uuid,
  p_goal jsonb, p_profile jsonb, p_expected_user_id uuid,
  p_expected_profile_updated_at timestamptz, p_operation text
) returns jsonb
language sql
security invoker
set search_path to pg_catalog, pg_temp
as $function$
  select macrogoal_goal_write_private.replace_nutrition_goal(
    p_expected_goal_id, p_expected_updated_at, p_request_id, p_goal, p_profile,
    p_expected_user_id, p_expected_profile_updated_at, p_operation
  )
$function$;
commit;
