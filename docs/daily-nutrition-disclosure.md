# Daily nutrition in Food Tracking

The disclosure immediately follows the calorie/macro card and shares the
control with Food Details. It loads only when opened, and reads only the
signed-in owner's meals for the exact diary date. No new tables, changes to
food logging, target calculations, or historical rewrites are needed.

Each nutrient is added once per logged food from the logged gram-normalized
snapshot, with a linked catalog fallback for an available value in a supported
unit/basis. Linked catalog data can change; this is disclosed instead of
presenting all values as an immutable historical record. Planned foods and
duplicate log IDs are not counted. Measured-label (volume-only) rows whose
extra nutrients were not captured and Quick Add rows without nutrient data do
not count as zero. Partial totals show the number of foods with a known value.
Salt and sodium remain separate label fields; neither is added to the other.

Before release, test a real owner session across Food > Tracking dates, food
addition/edit/deletion, logged and planned rows, empty days, and an account
switch on iPhone and Android. Do not call these historical values complete
where inputs are absent. Provider response evidence is separate from the
catalog, and arbitrary unknown nutrient keys/units are not summed.
