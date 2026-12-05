-- Existing RLS policies remain unchanged. Older clients may leave these fields empty.
set local lock_timeout='5s';
alter table public.saved_meal_items add column nutrition_snapshot jsonb;
alter table public.meal_plan_items add column nutrition_snapshot jsonb;
alter table public.favorites add column nutrition_snapshot jsonb;
