-- Reviewed backend hotfix. Do not add to automatic deployments.
begin;
set local lock_timeout = '750ms';
set local statement_timeout = '5s';

create or replace function public.save_accepted_nutrition_goal_v1(
  p_expected_goal_id uuid, p_expected_updated_at timestamptz, p_request_id uuid,
  p_goal jsonb, p_profile jsonb, p_expected_user_id uuid,
  p_expected_profile_updated_at timestamptz, p_operation text
) returns jsonb
language plpgsql
security invoker
set search_path to pg_catalog, pg_temp
as $function$
declare
  conflict_message text;
begin
  return macrogoal_goal_write_private.replace_nutrition_goal(
    p_expected_goal_id, p_expected_updated_at, p_request_id, p_goal, p_profile,
    p_expected_user_id, p_expected_profile_updated_at, p_operation
  );
exception when serialization_failure then
  get stacked diagnostics conflict_message = message_text;
  -- These exact messages are intentional business conflicts. Do not relabel a
  -- real database serialization error or change any goal/version validations.
  if conflict_message not in (
    'active_goal_conflict', 'goal_changed_review_again', 'profile_changed_review_again'
  ) then
    raise;
  end if;
  -- Preserve the installed clients' definitive conflict code in the API
  -- response without sending a retryable database SQLSTATE to PostgREST.
  raise sqlstate 'PGRST' using
    message = jsonb_build_object(
      'code','40001','message',conflict_message,'details',null,'hint',null
    )::text,
    detail = '{"status":409,"headers":{}}';
end
$function$;

commit;
