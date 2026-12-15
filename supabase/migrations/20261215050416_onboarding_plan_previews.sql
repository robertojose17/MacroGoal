begin;
create table public.onboarding_plan_previews_v1(
  user_id uuid primary key references auth.users(id) on delete cascade,
  preview_id uuid not null unique,
  context_hash text not null check (context_hash ~ '^[a-f0-9]{64}$'),
  state text not null check (state in ('building','ready','failed')),
  started_at timestamptz not null,
  attempt_window_at timestamptz not null,
  attempts smallint not null check (attempts between 1 and 2),
  plan jsonb,
  goal_snapshot jsonb,
  photo text,
  checkout_started_at timestamptz,
  check (case when state='ready' then plan is not null and jsonb_typeof(plan)='array' and jsonb_array_length(plan)=7
    and photo is not null and goal_snapshot is not null and jsonb_typeof(goal_snapshot)='object'
    else plan is null and photo is null and goal_snapshot is null end),
  check (photo is null or octet_length(photo)<=2600000)
);
alter table public.onboarding_plan_previews_v1 enable row level security;
revoke all on table public.onboarding_plan_previews_v1 from public, anon, authenticated;
grant select,insert,update,delete on public.onboarding_plan_previews_v1 to service_role;
commit;
