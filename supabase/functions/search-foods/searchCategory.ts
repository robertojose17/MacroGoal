export type SearchCategory = 'generic' | 'barcode' | 'restaurant';

export function isSearchCategory(value: unknown): value is SearchCategory {
  return value === 'generic' || value === 'barcode' || value === 'restaurant';
}

// Keep the catalog rule aligned with catalog_food_category_v1. No inference
// from a brand alone, result query, ingredient name, or a bare FDC number.
const RESTAURANT_NAME = /(^|,\s*)(restaurant(?:[- ]prepared)?|fast[- ]foods?|as served in (?:a )?restaurant)([ ,.-]|$)|(^|,\s*)(mcdonald'?s|burger king|wendy'?s|taco bell|chick[- ]fil[- ]a|kfc|pizza hut|domino'?s|sonic|dairy queen|popeyes|ihop|jack in the box|arby'?s|white castle|subway)(?=\s|,|$)/i;
const INTERNAL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const clean = (v: unknown) => typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '';
const restaurantName = (v: unknown) => RESTAURANT_NAME.test(clean(v).replace(/[’‘]/g, "'"));

export function validGTIN(value: unknown): string | undefined {
  const code = clean(value);
  if (!/^(?:[0-9]{8}|[0-9]{12,14})$/.test(code) || !/[1-9]/.test(code)) return;
  let sum = 0;
  for (let i = 0; i < code.length; i++) sum += Number(code[i]) * ((code.length - 1 - i) % 2 === 1 ? 3 : 1);
  if (sum % 10 === 0) return code;
}

export function catalogCategory(row: Record<string, unknown>): SearchCategory | undefined {
  const barcode = clean(row.barcode), fdc = clean(row.usda_fdc_id);
  const source = clean(row.source).toLowerCase();
  if (barcode !== fdc && validGTIN(barcode)) return 'barcode';
  if (source === 'usda' && fdc && restaurantName(clean(row.name) || clean(row.product_name) || row.generic_name)) return 'restaurant';
  if (clean(row.brand) || clean(row.brands)) return;
  if (source === 'usda' && fdc && (!barcode || barcode === fdc || INTERNAL_ID.test(barcode))) return 'generic';
  if (['foods','manual','user'].includes(source) && !barcode) return 'generic';
}

export const USDA_SEARCH_DATA_TYPES = ['Foundation','SR Legacy','Survey (FNDDS)'];

export function usdaCategory(row: Record<string, unknown>): SearchCategory | undefined {
  const type = clean(row.dataType ?? row.datatype).toLowerCase();
  if (type === 'branded') return validGTIN(row.gtinUpc) ? 'barcode' : undefined;
  if (!USDA_SEARCH_DATA_TYPES.some(value => value.toLowerCase() === type) || !/^\d+$/.test(clean(row.fdcId ?? row.fdcid))) return;
  return restaurantName(row.description) ? 'restaurant' : 'generic';
}
