begin;
-- Service-only review register. Library/web intake must check recipe rights, image rights,
-- preparation, yield, exact USDA bindings, and maintain a revision separate from user data.
create table public.onboarding_recipe_catalog_v1 (
  recipe_id uuid primary key references public.recipes(id) on delete cascade,
  origin text not null check (origin in ('library','web')),
  canonical_source_url text not null unique check (canonical_source_url like 'https://%'),
  evidence jsonb not null check (jsonb_typeof(evidence)='object'),
  source_url text not null check (source_url like 'https://%'),
  image_url text not null check (image_url like 'https://%'),
  image_license_reference text not null check (length(trim(image_license_reference)) > 0),
  reviewed_at timestamptz not null,
  title_en text not null,
  title_es text,
  steps_en jsonb not null check (jsonb_typeof(steps_en)='array'),
  steps_es jsonb check (jsonb_typeof(steps_es)='array'),
  slots text[] not null check (cardinality(slots)>0 and slots <@ array['breakfast','lunch','dinner','snack']),
  styles text[] not null default '{}',
  ingredients jsonb not null check (jsonb_typeof(ingredients)='array'),
  available boolean not null default false,
  unique (source_url)
);
alter table public.onboarding_recipe_catalog_v1 enable row level security;
revoke all on public.onboarding_recipe_catalog_v1 from public,anon,authenticated;
grant select,insert,update on public.onboarding_recipe_catalog_v1 to service_role;
commit;
