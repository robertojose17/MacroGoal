# Air Fryer tofu: editorial QA candidate, not published

[Daisybeet's original recipe](https://www.daisybeet.com/the-easiest-crispy-air-fried-tofu/)
uses a real air fryer, yields four fractions of the finished batch, and links directly
to [Nasoya’s no-press super-firm tofu](https://www.nasoya.com/products/sf-vp/).
The 18-minute elapsed time applies to the published single-batch method and this
vacuum-packed tofu, not to pressed or multiple batches. Air Fryer has method evidence.
Under 30 is conditional on a single batch; no Meal Prep or Freezer Friendly claim.

## Reproducible quarter-batch input model

| Batch quantity | Exact modeled ingredient and source | Grams used |
| --- | --- | ---: |
| 1 package | Nasoya vacuum-packed super-firm tofu, GTIN 00025484006577, [USDA FDC 2412397](https://fdc.nal.usda.gov/food-details/2412397/nutrients), [current manufacturer's panel](https://www.nasoya.com/wp-content/uploads/2017/01/HP-NF.png) | 454 (declared package net, not drained or cooked) |
| 1 tbsp | [FDC 171413](https://fdc.nal.usda.gov/food-details/171413/nutrients), olive oil | 13.5 |
| 1 tbsp | [FDC 172473](https://fdc.nal.usda.gov/food-details/172473/nutrients), low-sodium brewed soy/wheat shoyu | 14.2 |
| 1½ tbsp | [FDC 169698](https://fdc.nal.usda.gov/food-details/169698/nutrients), cornstarch; USDA 128 g/cup × 1.5/16 | 12 |
| ½ tsp | [FDC 171325](https://fdc.nal.usda.gov/food-details/171325/nutrients), garlic powder | 1.55 |
| ½ tsp | [FDC 171329](https://fdc.nal.usda.gov/food-details/171329/nutrients), paprika | 1.15 |
| ¼ tsp | [Cargill Diamond Crystal panel](https://www.cargill.com/doc/1432219691815/doc-central-digital-hub-sheet-diamond-crystal-kosher-salt.pdf#page=1), specified salt variant | 0.7 |

USDA API resolved the exact Nasoya UPC (search with 12 digits) and confirmed package
identity, 91 g label, and core label values. It does **not** resolve a panel revision
conflict: USDA reports calcium 60.1 mg, iron 1.8 mg, potassium 70.1 mg per 91 g,
while the current Nasoya panel shows 90 mg, 1.7 mg, and 110 mg. Do not merge the
two. The model uses the current manufacturer's complete, internally coherent label
for nutrients it reports, with FDC as identity/provenance, not a substitution.
The salt brand is material: [Morton](https://www.mortonsalt.com/shop/kosher-salt/morton-coarse-kosher-salt/)
would add another 50 mg sodium per quarter at the same volume. Plain shoyu modeled
from USDA contains wheat and soy; a branded sauce would require its own panel.

Using the declared purchase inputs and no retention adjustment, the arithmetic
is ~208 kcal, 17.90 g protein, 5.87 g carbs, 12.16 g fat, 2.68 g fiber, and
211 mg sodium per quarter. These are reproducible **input-model estimates**, not a
certified cooking result or Daisybeet's 176 kcal estimate. The source says to pat
the tofu dry. Net package weight is not the consumed weight, oil/seasoning remaining
in the bowl is unquantified, and the source does not give finished mass. Leave
finished serving grams null; do not place 113.5 g on a recipe serving label.
Explicitly carry soy and wheat exclusions; do not certify gluten-free, soy-free,
Halal, or other restriction-by-absence claims.

## Admission holds

- Document a valid consumed-ingredient/portion basis without silently equating
  package mass to eaten mass, and verify which exact salt and tofu label revisions
  are supported by both production admission and runtime. The nutrition fixture
  is deliberately not an approved catalog record.
- No rights-cleared exact dish photograph established; do not import Daisybeet’s
  photography or substitute the USDA oven-baked tofu photograph. Require a
  separately licensed exact photo or a clearly labeled original illustration.
- Do not count one tofu component as a complete lunch or dinner or broad style
  coverage. Once an exact full recipe is approved, compare two feasible menus
  with Air Fryer off/on in onboarding and Planning, verify the soy and wheat
  exclusions still prevail, and verify an existing reservation still resumes.
