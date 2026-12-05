# Search Library categories

Add Food and the dedicated Search Library start on **Generic**. The same typed
query is sent to the server again on switching to **Barcode Products** or
**Restaurants & Fast Food**; no results are carried across categories.

- Generic: catalog entries with non-branded evidence; USDA Foundation, SR Legacy
  and FNDDS results with no restaurant cue.
- Barcode: catalog UPC/GTINs with valid check digits; USDA Branded and Open Food
  Facts are fallback sources. An FDC ID/legacy UUID is not a barcode. USDA
  items still open by FDC ID, separate from UPC for matching/dedupe.
- Restaurants: trusted USDA catalog/USDA search entries whose source title
  identifies restaurant/fast-food preparation or an allowlisted restaurant.
  These are nutrition reference records, not proof of a current chain menu.
- Insufficient evidence: keep the original catalog record unchanged; do not
  guess which new category should expose it. An earlier client (no category)
  keeps the old search contract and provider ordering.

## Rollout and validation

1. Apply only the additive search catalog migration; both new functions use
   invoker rights and are executable through the service role only. Do not
   modify or backfill food rows, source labels or weights.
2. Deploy search-foods with the same JWT setting as before, then check legacy
   search and the three scoped requests. Retain the preceding function bundle
   for rollback; the additional RPC is inert for requests without a category.
3. Before shipping the app UI, exercise Generic pancakes, Barcode Products
   pan keto hawaiano / 024126018312 and Restaurants & Fast Food with a
   USDA-catalog McDonald's item. Confirm changing tabs retains the typed query
   and aborts stale responses. Verify in both device UI layouts, including
   English and Spanish. Do not interpret a database row as a current menu.

Focused tests: food-search, food-search-deadline, search-selection-safety and
search-practical-portions. The first suite exercises both current screen
callbacks and the categorized Edge handler through mocked providers.
