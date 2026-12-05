-- Correct normalized USDA restaurant names without requiring a comma. Existing grants remain unchanged.
CREATE OR REPLACE FUNCTION public.catalog_food_category_v1(
  p_name text, p_brand text, p_barcode text, p_source text, p_fdc_id text
) RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO '' AS $fn$
  WITH candidate AS (
    SELECT btrim(coalesce(p_barcode, '')) AS barcode,
      lower(regexp_replace(btrim(coalesce(p_name,'')),'[’‘]','''','g')) AS name,
      lower(btrim(coalesce(p_source,''))) AS source,
      nullif(btrim(p_brand),'') AS brand
  ), evidence AS (
    SELECT c.*, (c.barcode ~ '^(?:[0-9]{8}|[0-9]{12,14})$'
      AND c.barcode ~ '[1-9]' AND c.barcode IS DISTINCT FROM nullif(btrim(p_fdc_id),'')
      AND (SELECT sum((CASE WHEN (length(c.barcode)-i)%2=1 THEN 3 ELSE 1 END)
                    * ascii(substr(c.barcode,i,1)) - (CASE WHEN (length(c.barcode)-i)%2=1 THEN 144 ELSE 48 END))
           FROM generate_series(1,least(length(c.barcode),14)) AS i) % 10 = 0) AS has_gtin
    FROM candidate c
  )
  SELECT CASE
    WHEN has_gtin THEN 'barcode'
    WHEN source = 'usda' AND nullif(btrim(p_fdc_id),'') IS NOT NULL AND name ~
      $regex$(^|,\s*)(restaurant(?:[- ]prepared)?|fast[- ]foods?|as served in (?:a )?restaurant)([ ,.-]|$)|(^|,\s*)(mcdonald'?s|burger king|wendy'?s|taco bell|chick[- ]fil[- ]a|kfc|pizza hut|domino'?s|sonic|dairy queen|popeyes|ihop|jack in the box|arby'?s|white castle)([[:space:],]|$)$regex$
      THEN 'restaurant'
    WHEN brand IS NULL AND (
      (source = 'usda' AND nullif(btrim(p_fdc_id),'') IS NOT NULL AND (
        barcode = '' OR barcode = btrim(p_fdc_id) OR barcode ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      )) OR (source IN ('foods','manual','user') AND barcode = '')
    ) THEN 'generic'
    ELSE NULL
  END FROM evidence;
$fn$;
