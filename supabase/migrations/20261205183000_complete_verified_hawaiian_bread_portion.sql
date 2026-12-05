-- Lewis Bake Shop reports one slice (28 g):
-- https://lewisbakeshop.com/product/better-way-hawaiian-keto-bread/
-- USDA FDC 2793520 links this declared serving to GTIN 00024126018312.
-- Fill only the missing unit name/count on the matching existing product.
-- Do not change any nutrient amount, mass, source, identity, or diary entry.
update public.food_items
set serving_description = 'slice', serving_count = 1
where id = 'e9934385-9d31-4123-a41c-9923447c6e66'::uuid
  and barcode = '024126018312'
  and name = 'Healthy Life Hawaiian Keto Bread'
  and source = 'openfoodfacts'
  and serving_unit = 'g' and serving_size = 28
  and serving_description is null and serving_count is null;
