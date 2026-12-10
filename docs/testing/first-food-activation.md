# First-food activation QA and measurement

Do not infer a meal from a CTA tap, the legacy `first_meal_logged` event,
a meal header without entries, or insertion of a pending plan.

For QA on the first iOS and Android test builds:
- Complete onboarding on a fresh Free account; also verify the activated Premium
  exit. The existing Coach destination stays behind the optional prompt. Tap
  Not now to verify it stays in Coach. Returning and incomplete accounts must
  not receive a first-food offer.
- On disposable accounts, use ordinary search and a measured barcode, set a
  portion, save, and verify the persisted item in Food. Repeat after 00:00 in
  a non-UTC zone. A canceled or failed save must not count.
- Turn on Food Reminder in Settings at the default 19:00, edit the time, reopen
  Settings, and verify the persisted choice. A local PostgreSQL fixture covers
  today's confirmed item, yesterday's pending food, old notifications, another
  account, adjusted quantity/time, and a duplicate confirmation. Follow
  [the delivery runbook](../food-reminder-delivery.md) to test native delivery
  on only a disposable authorized account before any broader rollout.

For first-save reporting, use an aggregate produced from diary writes, not the
client event. Restrict to account creation windows with a full 24 hours of
observation, count once per account, and use the same definition on both
sides. Compare directionally before/after unless there are actual randomized
groups and a verified assignment source. Confirm that legacy scheduled paths
can be identified on the builds being compared before attributing any lift;
the query excludes the current scheduling markers and stores no user or
food details in the report. Plan check-offs have no universally usable actual
confirmation timestamp and are outside this direct-save measure.

```sql
-- Bind a reviewed, bounded reporting interval as timestamptz parameters.
with cohort as (
  select u.id, u.created_at
  from auth.users u
  where u.created_at >= $1::timestamptz
    and u.created_at < $2::timestamptz
    and u.created_at <= now() - interval '24 hours'
), outcome as (
  select exists (
    select 1 from public.meals m
    join public.meal_items i on i.meal_id=m.id
    where m.user_id=c.id and i.is_scheduled is false
      and i.created_at >= c.created_at
      and i.created_at < c.created_at + interval '24 hours'
      and not (coalesce(i.off_data,'{}'::jsonb) ?| array['_macrogoal_plan_item_v1','_macrogoal_planning_v2'])
  ) as first_food
  from cohort c
)
select count(*) as eligible_accounts,
       count(*) filter (where first_food) as accounts_with_food_in_24h
from outcome;
```
