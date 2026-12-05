# Nutrition continuity QA

Rule: preserve existing known values, portion and unit whenever food is saved or reused; use the saved entry before newer catalog nutrition. Keep unknown different from zero. Do not infer grams from a measured volume, merge entries by name alone, or carry provider payloads, photos or private Coach notes into reused foods.

- Recent Foods: read the owned logged entry instead of a newer catalog snapshot; preserve a null weight for measured products, and honor the exact logged portion. Hiding a recent entry must not delete it from the diary.
- My Meals: persist facts from the draft, keep them on edits and log from either quick add or Details. Check multiple/fractional servings, a direct USDA food without a catalog link, and a meal combining more than one source.
- Favorites: keep known facts alongside the default portion; check opening, quick adding, adding to a meal and adding to a plan. Weight-based favorites are supported; volume-only favorites and volume-only saved-meal templates are not enabled by this change.
- Plans: preserve label/USDA facts when adding foods; verify grams or mL when editing, then schedule on iOS/Android. A scheduled entry must not contribute to daily nutrition until marked consumed. Meals with the same name but a different item ID are not silently discarded.
- Recipes: preserve verified ingredient facts and optional fiber on create/edit without sharing provider metadata. External recipes, Quick Add and generated plans cannot contribute nutrients their source did not provide. Existing historical records cannot be backfilled when no original evidence survives.
- Catalog: reconcile typed and normalized nutrient fields without turning missing values into zero. Confirm a source declaring a measured volume is not interpreted as a gram serving.

Before release, install the candidate and exercise these paths with an actual package and a new direct USDA result. The gram-label recovery change retains exact values already read and agreed on by the two supplemental label reads. It does not add model calls or alter shared catalog permissions. Check the device with a clear weighed printed label; confirm the same amounts survive saving, changing the portion, and reuse. Provider-specific recipe or Coach fields cannot be called complete unless their source supplies them. No paid build or submission is included in this change.

The gram reader patch applies to the complete v104 production function bundle. Pair the overlay in `supabase/function-overlays/vision-104-gram-nutrients.patch` with the updated shared `measuredNutrients.mjs` at the existing bundle path. Preserve the other live files and JWT verification.

For the half-serving tests in My Meals (quick and Details), Favorites, and copy: run one source that does not report fiber, and another with an explicit zero. The new diary row must carry SQL NULL for the former and 0 for the latter, with the same distinction on reopen. No historical estimate or bulk backfill is warranted.
