-- Only add canonical exclusion names for ingredients already present in these
-- three reviewed production records. Do not change meal history, nutrition,
-- portions, preference settings, review revisions, or recipe availability.
with expected(recipe_id, revision, legacy_key, canonical_key) as (values
 ('4ac59040-d6c6-4190-99c8-11af0c42507d'::uuid,'macrogoal-noah-tex-mex-chicken-salad-v1-20261220','black-bean','black-beans'),
 ('cad97ed6-2817-4174-ab44-2e6c63fccac5'::uuid,'macrogoal-foodnetwork-vegan-smash-burger-v1-20261220','lentil','lentils'),
 ('ae0ddd56-d0c6-4a9a-908c-6d46d8b9d6ee'::uuid,'macrogoal-seriouseats-chicken-shawarma-v1-20261220','chickpea','chickpeas')
), matched as materialized (
 select c.recipe_id,e.canonical_key
 from public.onboarding_recipe_catalog_v1 c
 join expected e on c.recipe_id=e.recipe_id and c.review_revision=e.revision
 join public.recipes r on r.id=c.recipe_id and r.nutrition_review_state='verified' and r.image_url=c.image_url
 where c.available and c.evidence#>>'{daily_review_v1,recipeRevision}'=e.revision
   and jsonb_typeof(c.evidence#>'{daily_review_v1,componentKeys}')='array'
   and (c.evidence#>'{daily_review_v1,componentKeys}') ? e.legacy_key
 for update of c
)
update public.onboarding_recipe_catalog_v1 c
set evidence=jsonb_set(c.evidence,'{daily_review_v1,componentKeys}',
  (c.evidence#>'{daily_review_v1,componentKeys}')||jsonb_build_array(m.canonical_key),false)
from matched m
where c.recipe_id=m.recipe_id and (select count(*) from matched)=3
  and not ((c.evidence#>'{daily_review_v1,componentKeys}') ? m.canonical_key)
returning c.recipe_id,m.canonical_key;
