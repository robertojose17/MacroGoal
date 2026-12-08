import { catalogPer100Nutrition, DAILY_NUTRIENTS } from './dailyNutrition.ts';
import { scaleOptionalFiber } from './optionalFiber.ts';

export const TEMPLATE_PLAN_CATALOG_SELECT = [
  'id', 'fiber', 'macros_per', 'serving_size', 'serving_unit', 'nutriments',
  ...new Set(DAILY_NUTRIENTS.flatMap(nutrient => nutrient.columns)),
].join(',');

type CatalogRow = Record<string, unknown>;
const known = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** Template amounts are grams. Only an exact linked catalog row with a
 * declared mass basis can supplement the original template response. */
export function templatePlanNutrition(
  item: { grams: number; fiber_g?: number | null; food_item_id?: string | null },
  linked?: CatalogRow,
) {
  const fiberFromTemplate = known(item.fiber_g) ? item.fiber_g : null;
  const missing = { fiber: fiberFromTemplate, nutrition_snapshot: null };
  if (!item.food_item_id || linked?.id !== item.food_item_id || !known(item.grams) || item.grams === 0) return missing;

  const unit = String(linked.serving_unit ?? '').trim();
  const isVolume = /^(?:ml|milliliters?|millilitres?|l|liters?|litres?|fl[ .]*oz)$/i.test(unit);
  const isGram = /^(?:g|grams?)$/i.test(unit);
  const basis = linked.macros_per === '100g' ? 100
    : linked.macros_per === 'serving' && isGram && known(linked.serving_size) ? linked.serving_size
    : 0;
  if (isVolume || !basis) return missing;

  const nutriments = catalogPer100Nutrition(linked);
  return {
    fiber: fiberFromTemplate ?? scaleOptionalFiber(linked.fiber, item.grams / basis),
    nutrition_snapshot: Object.keys(nutriments).length ? { _source: 'supabase', nutriments } : null,
  };
}
