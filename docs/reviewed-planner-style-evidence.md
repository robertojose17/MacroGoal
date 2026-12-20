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
