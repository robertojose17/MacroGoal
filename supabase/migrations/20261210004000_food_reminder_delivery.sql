-- Opt-in, account-owned food reminder settings. No schedule or live delivery is enabled here.
create table public.food_reminder_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default false,
  local_minute integer not null default 1140 check (local_minute between 0 and 1439),
  time_zone text not null default 'UTC' check (length(time_zone) between 1 and 80),
  updated_at timestamptz not null default now(),
  next_check_at timestamptz,
  check (enabled = (next_check_at is not null))
);

alter table public.food_reminder_preferences enable row level security;
revoke all on public.food_reminder_preferences from public, anon, authenticated;
grant select on public.food_reminder_preferences to authenticated;
grant insert (user_id,enabled,local_minute,time_zone,updated_at), update (user_id,enabled,local_minute,time_zone,updated_at)
  on public.food_reminder_preferences to authenticated;
grant select,update on public.food_reminder_preferences to service_role;

create policy food_reminder_preferences_read_own on public.food_reminder_preferences
  for select to authenticated using ((select auth.uid()) = user_id);
create policy food_reminder_preferences_add_own on public.food_reminder_preferences
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy food_reminder_preferences_edit_own on public.food_reminder_preferences
  for update to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create index food_reminder_preferences_due
  on public.food_reminder_preferences (next_check_at,user_id) where enabled;

create function public.food_reminder_settings_clock_v1()
returns trigger language plpgsql security invoker set search_path = ''
as $$
declare
  local_day date;
  first_due timestamptz;
begin
  if tg_op = 'UPDATE' then
    if (new.enabled,new.local_minute,new.time_zone) is not distinct from
       (old.enabled,old.local_minute,old.time_zone) then
      new.updated_at := old.updated_at;
      return new;
    end if;
  end if;

  if not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = new.time_zone) then
    raise exception 'Invalid time zone' using errcode = '22023';
  end if;
  new.updated_at := pg_catalog.clock_timestamp();

  if new.enabled then
    local_day := (new.updated_at at time zone new.time_zone)::date;
    first_due := (local_day::timestamp + pg_catalog.make_interval(mins => new.local_minute))
      at time zone new.time_zone;
    -- Changing settings after the scheduled minute starts the following day.
    if first_due < pg_catalog.date_trunc('minute',new.updated_at) then
      first_due := ((local_day+1)::timestamp + pg_catalog.make_interval(mins => new.local_minute))
        at time zone new.time_zone;
    end if;
    new.next_check_at := first_due;
  else
    new.next_check_at := null;
  end if;
  return new;
end;
$$;

revoke all on function public.food_reminder_settings_clock_v1() from public, anon, authenticated;
create trigger food_reminder_settings_clock
  before insert or update on public.food_reminder_preferences
  for each row execute function public.food_reminder_settings_clock_v1();

-- One attempt per account and local date, even across concurrent cron invocations.
create table public.food_reminder_deliveries (
  user_id uuid not null references auth.users(id) on delete cascade,
  local_date date not null,
  dispatch_id uuid not null unique default gen_random_uuid(),
  claimed_at timestamptz not null,
  expires_at timestamptz not null,
  preference_version timestamptz not null,
  result text not null default 'claimed'
    check (result in ('claimed','accepted','no_subscription','skipped','failed')),
  primary key (user_id,local_date)
);
alter table public.food_reminder_deliveries enable row level security;
revoke all on public.food_reminder_deliveries from public, anon, authenticated;
grant select,insert,update on public.food_reminder_deliveries to service_role;

-- A confirmed item, not merely a meal parent or scheduled/pending plan item, counts.
-- Reuses existing meals(user_id,date) and meal_items(meal_id,is_scheduled) indexes.
create function public.food_reminder_day_has_food_v1(p_owner uuid,p_day date)
returns boolean language sql stable security invoker set search_path = ''
as $$
  select exists (
    select 1 from public.meals m
    join public.meal_items i on i.meal_id = m.id
    where m.user_id = p_owner and m.date = p_day and i.is_scheduled is false
  );
$$;
revoke all on function public.food_reminder_day_has_food_v1(uuid,date) from public, anon, authenticated;
grant execute on function public.food_reminder_day_has_food_v1(uuid,date) to service_role;

create function public.claim_food_reminders_v1(
  p_limit integer default 24,
  p_only_owner uuid default null,
  p_as_of timestamptz default now()
)
returns table(recipient_owner uuid, local_date date, dispatch_id uuid, expires_at timestamptz, preferred_language text)
language plpgsql security invoker set search_path = ''
as $$
declare
  pref record;
  v_day date;
begin
  if p_as_of is null or not pg_catalog.isfinite(p_as_of) then
    raise exception 'Invalid reminder clock' using errcode = '22023';
  end if;

  for pref in
    select p.*
    from public.food_reminder_preferences p
    where p.enabled and p.next_check_at <= p_as_of
      and (p_only_owner is null or p.user_id = p_only_owner)
    order by p.next_check_at, p.user_id
    limit least(greatest(coalesce(p_limit,24),1),48)
    for update of p skip locked
  loop
    v_day := (p_as_of at time zone pref.time_zone)::date;

    -- Advance due rows even if there is nothing to send. Missed jobs never catch up
    -- with a stale message outside the small delivery window or on another date.
    update public.food_reminder_preferences p
      set next_check_at = ((v_day+1)::timestamp + pg_catalog.make_interval(mins => pref.local_minute))
        at time zone pref.time_zone
      where p.user_id = pref.user_id;

    if pref.next_check_at <= p_as_of - interval '10 minutes'
      or (pref.next_check_at at time zone pref.time_zone)::date <> v_day
      or public.food_reminder_day_has_food_v1(pref.user_id,v_day)
      or not public.food_reminder_day_has_food_v1(pref.user_id,v_day-1)
    then
      continue;
    end if;

    return query
    with claimed as (
      insert into public.food_reminder_deliveries as d (user_id,local_date,claimed_at,expires_at,preference_version)
      values (
        pref.user_id, v_day, p_as_of,
        least(pref.next_check_at + interval '10 minutes', (v_day+1)::timestamp at time zone pref.time_zone),
        pref.updated_at
      )
      on conflict on constraint food_reminder_deliveries_pkey do nothing
      returning d.user_id,d.local_date,d.dispatch_id,d.expires_at
    )
    select c.user_id,c.local_date,c.dispatch_id,c.expires_at,
      case when u.preferred_language in ('en','es') then u.preferred_language else null end
    from claimed c left join public.users u on u.id = c.user_id;
  end loop;
end;
$$;
revoke all on function public.claim_food_reminders_v1(integer,uuid,timestamptz) from public, anon, authenticated;
grant execute on function public.claim_food_reminders_v1(integer,uuid,timestamptz) to service_role;

create function public.food_reminder_can_send_v1(p_owner uuid,p_local_date date,p_dispatch_id uuid)
returns boolean language sql stable security invoker set search_path = ''
as $$
  select exists (
    select 1 from public.food_reminder_deliveries d
    join public.food_reminder_preferences p on p.user_id = d.user_id
    where d.user_id = p_owner and d.local_date = p_local_date and d.dispatch_id = p_dispatch_id
      and d.result = 'claimed' and statement_timestamp() < d.expires_at
      and p.enabled and p.updated_at = d.preference_version
      and (statement_timestamp() at time zone p.time_zone)::date = d.local_date
      and not public.food_reminder_day_has_food_v1(d.user_id,d.local_date)
      and public.food_reminder_day_has_food_v1(d.user_id,d.local_date-1)
  );
$$;
revoke all on function public.food_reminder_can_send_v1(uuid,date,uuid) from public, anon, authenticated;
grant execute on function public.food_reminder_can_send_v1(uuid,date,uuid) to service_role;
