# Reviewed Planner style coverage (pre-release, no production writes)

Production baseline: all 18 reviewed recipes have empty style arrays. Style IDs are soft
preferences; dietary exclusions are hard. Do not represent a rated style as supported
until there is reviewed catalog evidence and a full-day selection comparison.

## First evidence-backed metadata candidates

These four already-approved recipes are simple measured assembly, not newly invented
dishes. Proposed style: `easy-recipes` only. Do not infer freezer, meal prep, or
elapsed duration here. Preserve the exact review revision, existing serving basis,
nutrition, photos and ingredient IDs.

| Recipe ID | Exact review revision | Published method evidence |
| --- | --- | --- |
| 0223de88-1876-56cf-a952-97fb1f239d90 | macrogoal-apple-almond-butter-v1 | Slice apple and serve with the measured plain almond butter. [Exact source](https://raw.githubusercontent.com/robertojose17/MacroGoal/e128e00cda6ccd20dd388b180da73ec75a77df73/assets/reviewed-recipes/apple-almond-butter-v1.md). Contains almonds. |
| a8755269-2a28-55bc-ac60-348c8eebc28c | macrogoal-vanilla-blueberries-v1 | Scoop and add the measured blueberries. [Exact source](https://raw.githubusercontent.com/robertojose17/MacroGoal/e128e00cda6ccd20dd388b180da73ec75a77df73/assets/reviewed-recipes/vanilla-blueberries-v1.md). Contains dairy. |
| 5372d1df-8831-5341-a7d1-cba5358d1415 | macrogoal-fat-loss-yogurt-blueberries-v1 | Plate two already prepared ingredients as measured. [Exact source](https://raw.githubusercontent.com/robertojose17/MacroGoal/a8133baa544e0bfaa36fc611ebfbf84fdc3b6589/assets/reviewed-pro-gallery/dishes.md#fat-loss-yogurt-blueberries). Contains dairy. |
| 80404a31-8286-5dfd-a4f4-ff347e5c62e8 | macrogoal-high-protein-yogurt-almonds-v1 | Plate two already prepared ingredients as measured. [Exact source](https://raw.githubusercontent.com/robertojose17/MacroGoal/a8133baa544e0bfaa36fc611ebfbf84fdc3b6589/assets/reviewed-pro-gallery/dishes.md#high-protein-yogurt-almonds). Contains dairy and almonds. |

These are all snacks, therefore not enough to represent broad meal-style coverage.
Next: breakfast and main dishes. Do not tag the Air Fryer option on a roasted meal.
[University of Maine General Tso’s tofu](https://extension.umaine.edu/food-health/recipes/general-tsos-tofu/)
is a real air-fryer lead; pressing is required, so do not label under 30 minutes.
[Kansas State salmon](https://www.johnson.k-state.edu/programs/health-food-safety/recipes/air-fryer-salmon/index.html)
is another lead for an unrestricted main. These are not approved app recipes; resolve
exact quantities/yield, locally verified source panels, and asset rights or exact
illustrations before intake.

## Gates

- Air Fryer, One Pan, Slow Cooker, Instant Pot: the exact published cooking method
  must demonstrate the named appliance or a single cooking vessel for the full dish.
- Under 30 Minutes: documented total elapsed time strictly below 30 minutes, including
  required resting, chilling, batch limits, and carried-over cooked components if any.
- Meal Prep and Freezer Friendly: exact dish has stated make-ahead or freezing,
  handling and reheating guidance; no unsupported inference from ingredients.
- Easy: weighed assembly or a simple sequence with no specialized technique.
- Run style-on versus style-off twice on the same owner and targets, once after an
  existing reservation. Verify meaningful ranking or honest no-match, separately in
  onboarding and Planning. Verify no style overrides any dietary restriction or
  involved portion/coherent USDA or verified label nutrition and no old diary edits.
- Do not start another build until the release gates and physical-device validation
  plan are reviewed. No deployment authorized by this document.

## Reproducible release check

Run the actual approved-registry validator and daily selector against an authorized
read-only export of the 18 recipe rows, without account data:

\`node scripts/qa-reviewed-style-coverage.mjs CATALOG_EXPORT compare-easy-candidates\`

The input is a JSON array, or a directory with one JSON record per file. Project
only \`recipe_id, review_revision, available, reviewed_at, canonical_source_url,
image_url, image_license_reference, title_en, title_es, slots, styles, ingredients,
evidence\` from the reviewed planner catalog. Do not commit a database export.

This compares a live snapshot to an offline metadata candidate, never writes or
reads user profiles, and checks the real four-slot contract, photo identity,
calorie/macro thresholds, recipe restrictions and exclusions, and English/Spanish
parity across 18 goals. The candidate also proposes \`easy-recipes\` for the existing
[turkey and romaine wrap](https://raw.githubusercontent.com/robertojose17/MacroGoal/e128e00cda6ccd20dd388b180da73ec75a77df73/assets/reviewed-recipes/turkey-romaine-wrap-v1.md)
(\`macrogoal-turkey-romaine-wrap-v1\`), using its weighed pre-cooked turkey and an
unchanged serving and illustration. This is assembly evidence only, not a time,
appliance, freezing, or dietary claim. The candidate can cover lunch or dinner,
not two copies in one plan.

Dec 20 QA replay (read only; 18 synthetic goal combinations per profile and
language, not accounts): all 18 unrestricted goals produced menus, 8 of 18
Vegetarian, 0 of 18 Vegan, and 4 of 18 Vegetarian with almond excluded. None
of the Gluten-Free, Dairy-Free, Halal or Nut-Free scenarios produced menus:
the snapshot contained no approved recipes with those explicit diet keys.
All eight requested styles had zero matching recipes in the live snapshot.
With all five Easy candidates in the offline comparison, 18 of 18 unrestricted
menus matched Easy and 12 changed compared with no selected style; all 8
feasible Vegetarian menus included a matching Easy item, but none changed.
Availability, exclusions, portion caps, photos and macro tolerances stayed
intact. This is not blanket proof that every selected style improves every menu.

Highest priority: two distinct vegetarian mains besides the current two. With
soy excluded, only one eligible main remains for both lunch and dinner, so four
unique meals are structurally impossible regardless of goals. Vegan without
exclusions has only one snack and the same two eligible mains; the latter both
must appear. Validate additional distinct, appropriately portioned mains and
snacks before promising coverage. Never loosen hard exclusions to improve fit.
