import { isPlanningDate, selectPlanningDayItems } from './planningCalendar.ts';
import { manualPlanRecipeSnapshot, manualRecipeIngredients } from './manualPlanRecipe.ts';
import { formatRecipeUnit, parseRecipeAmount } from './recipeQuantity.ts';
import { readScannedServingDiary, scaleScannedPortion } from './scannedMeasuredPortion.ts';

export type GrocerySelection = { date: string; planId: string };

export type GrocerySourceRow = {
  id: string;
  plan_id: string;
  date: string;
  food_name: string;
  brand?: string | null;
  quantity?: number | null;
  grams?: number | null;
  serving_unit?: string | null;
  serving_description?: string | null;
  food_item_id?: string | null;
  food_id?: string | null;
  nutrition_snapshot?: unknown;
};

export type GroceryItem = {
  key: string;
  name: string;
  brand?: string;
  amount: number | null;
  unit: string | null;
  sourceAmount?: string;
};

export type GroceryCategory = { category: string; emoji: string; items: GroceryItem[] };
export type GroceryListResponse = {
  plan_name: string;
  categories: GroceryCategory[];
  scope: 'selected_dates' | 'one_menu' | 'full_plan';
  selected_dates: string[];
  unresolved_dates: string[];
};

const positive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

export function normalizeGrocerySelections(values: unknown): GrocerySelection[] {
  if (!Array.isArray(values) || !values.length || values.length > 366) throw new Error('invalid_grocery_dates');
  const byDate = new Map<string, string>();
  for (const entry of values) {
    if (!entry || typeof entry !== 'object' || !isPlanningDate(entry.date) ||
        typeof entry.planId !== 'string' || !/^[\w-]{1,64}$/.test(entry.planId)) {
      throw new Error('invalid_grocery_dates');
    }
    if (byDate.has(entry.date) && byDate.get(entry.date) !== entry.planId) {
      throw new Error('ambiguous_grocery_date');
    }
    byDate.set(entry.date, entry.planId);
  }
  return Array.from(byDate, ([date, planId]) => ({date, planId})).sort((a, b) => a.date.localeCompare(b.date));
}

export function parseGrocerySelections(value: unknown): GrocerySelection[] {
  if (typeof value !== 'string' || value.length > 40000) throw new Error('invalid_grocery_dates');
  return normalizeGrocerySelections(JSON.parse(value));
}

export function safeGroceryText(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim();
}

const normalize = (v: string | null | undefined) => safeGroceryText(v ?? '').normalize('NFKC').toLowerCase();
const unitAliases: Record<string, string> = {
  g:'g', gram:'g', grams:'g', gramo:'g', gramos:'g', kg:'kg', kilogram:'kg', kilograms:'kg',
  ml:'mL', milliliter:'mL', milliliters:'mL', mililitro:'mL', mililitros:'mL',
  l:'L', liter:'L', liters:'L', litro:'L', litros:'L',
  oz:'oz', ounce:'oz', ounces:'oz', onza:'oz', onzas:'oz',
  lb:'lb', pound:'lb', pounds:'lb', libra:'lb', libras:'lb',
  'fl oz':'fl oz', 'fluid ounce':'fl oz', 'fluid ounces':'fl oz',
  cup:'cup', cups:'cup', taza:'cup', tazas:'cup',
  tbsp:'tbsp', tablespoon:'tbsp', tablespoons:'tbsp', cucharada:'tbsp', cucharadas:'tbsp',
  tsp:'tsp', teaspoon:'tsp', teaspoons:'tsp', cucharadita:'tsp', cucharaditas:'tsp',
  slice:'slice', slices:'slice', rebanada:'slice', rebanadas:'slice',
  can:'can', cans:'can', lata:'can', latas:'can',
  clove:'clove', cloves:'clove', diente:'clove', dientes:'clove',
  piece:'piece', pieces:'piece', pieza:'piece', piezas:'piece',
  unit:'piece', units:'piece', unidad:'piece', unidades:'piece',
  serving:'serving', servings:'serving', 'porción':'serving', porciones:'serving',
};
const knownUnit = (unit: string) => {
  const key = normalize(unit).replace(/\./g, '');
  return Object.prototype.hasOwnProperty.call(unitAliases, key) ? unitAliases[key] : undefined;
};
const distinctPart = (value: string | null | undefined) => normalize(value);
const usableUnit = (value: string | null | undefined) => {
  const unit = normalize(value);
  return knownUnit(unit) ?? (/^\p{L}[\p{L} \p{M}.'-]{0,30}$/u.test(unit) && !/^(?:raw|cooked|grilled|unknown|n\/a|unspecified)$/.test(unit) ? unit : undefined);
};

function printedPortion(description: string | null | undefined, explicit: string | undefined) {
  const parsed = description ? parseRecipeAmount(description) : null;
  const unit = parsed && knownUnit(parsed.unit);
  return parsed && unit && (!explicit || explicit === 'serving' || explicit === unit)
    ? { amount: parsed.quantity, printedUnit: parsed.unit, unit } : null;
}

// The saved description can be the only physical measure. Scale it at the
// moment of editing; the row quantity may be a multiplier, not mL or slices.
export function resizePrintedPlanningPortion(
  description: string | null, servingUnit: string | null, factor: number,
): string | null {
  const printed = printedPortion(description, usableUnit(servingUnit));
  if (!printed || factor === 1) return description;
  const amount = printed.amount * factor;
  if (!positive(amount)) throw new Error('invalid_plan_portion');
  // No locale grouping or exponent; the next edit must be able to parse it.
  const shown = new Intl.NumberFormat('en-US', {
    useGrouping: false, maximumSignificantDigits: 16,
  }).format(amount);
  return shown + ' ' + formatRecipeUnit(printed.printedUnit, amount);
}

function portion(row: GrocerySourceRow): { amount: number | null; unit: string | null } {
  const snapshot = row.nutrition_snapshot;
  if (snapshot && typeof snapshot === 'object' && '_macrogoal_scan_volume_v1' in snapshot) {
    const entry = readScannedServingDiary(snapshot._macrogoal_scan_volume_v1);
    const scaled = entry && scaleScannedPortion(entry.portion, entry.text, entry.key);
    const unit = scaled && usableUnit(scaled.unit);
    // This snapshot records the consumed measure in its actual basis. Its quantity
    // field alone is a serving multiplier, not a number of mL or slices.
    if (scaled && unit && positive(scaled.amount)) return {amount: scaled.amount, unit};
    // If a measured unit failed validation, don't reinterpret its multiplier.
    return positive(row.grams) ? {amount: row.grams, unit: 'g'} : {amount: null, unit: null};
  }
  const explicit = usableUnit(row.serving_unit);
  const printed = printedPortion(row.serving_description, explicit);
  if (explicit === 'g' && positive(row.grams)) return {amount: row.grams, unit: 'g'};
  if (printed) {
    // Some detail writers store the physical amount only in the known description.
    // Prefer the stored gram amount for a gram portion, not stale rounded UI text.
    if (printed.unit === 'g' && positive(row.grams)) return {amount: row.grams, unit: 'g'};
    if (printed.unit !== 'serving' || !positive(row.grams)) return {amount: printed.amount, unit: printed.unit};
  }
  if (explicit && explicit !== 'serving' && positive(row.quantity)) return {amount: row.quantity, unit: explicit};
  if (positive(row.grams)) return {amount: row.grams, unit: 'g'};
  if (explicit && positive(row.quantity)) return {amount: row.quantity, unit: explicit};
  return {amount: null, unit: null};
}

const CATEGORIES = [
  ['Proteins', '🥩', ['chicken','beef','pork','fish','salmon','tuna','turkey','egg','shrimp','tofu','meat','steak','lamb']],
  ['Vegetables', '🥦', ['broccoli','spinach','carrot','lettuce','tomato','cucumber','pepper','onion','garlic','kale','zucchini','celery','asparagus']],
  ['Fruits', '🍎', ['apple','banana','orange','berry','strawberry','mango','grape','peach','pear','melon','blueberry','raspberry']],
  ['Dairy', '🥛', ['milk','cheese','yogurt','butter','cream','whey','cottage']],
  ['Grains', '🌾', ['rice','oat','bread','pasta','quinoa','wheat','flour','cereal','tortilla','bagel','wrap','noodle']],
  ['Other','🛒',[]],
] as const;

function collect(rows: readonly GrocerySourceRow[]): GroceryCategory[] {
  const grouped = new Map<string, GroceryItem>();
  type GroceryEntry = { row: GrocerySourceRow; fromRecipe: false } | {
    row: GrocerySourceRow; fromRecipe: true; ingredient: ReturnType<typeof manualRecipeIngredients>[number];
  };
  const expanded = rows.flatMap<GroceryEntry>(row => {
    const recipe = manualPlanRecipeSnapshot(row.nutrition_snapshot);
    if (!recipe || !positive(row.quantity)) return [{ row, fromRecipe: false as const }];
    return manualRecipeIngredients(recipe, row.quantity).map(ingredient => ({
      row: {...row, food_name: ingredient.name, brand: null, food_id: null, food_item_id: null},
      fromRecipe: true as const, ingredient,
    }));
  });
  for (const entry of expanded) {
    const { row } = entry;
    const name = safeGroceryText(row.food_name);
    if (!name) continue;
    const brand = safeGroceryText(row.brand ?? '');
    const recipeUnit = entry.fromRecipe && entry.ingredient.unit != null
      ? (entry.ingredient.unit === '' ? 'piece' : knownUnit(entry.ingredient.unit)) : undefined;
    const { amount, unit } = entry.fromRecipe
      ? { amount: recipeUnit ? entry.ingredient.amount : null, unit: recipeUnit ?? null }
      : portion(row);
    const sourceAmount = entry.fromRecipe && amount === null ? safeGroceryText(entry.ingredient.sourceAmount) : undefined;
    const source = row.food_item_id ? ['catalog', row.food_item_id] : row.food_id ? ['food', row.food_id] : ['unlinked'];
    // Same display name is not identity: keep separate brands, catalog ids and
    // incomparable units. A truly unknown amount never pollutes a known sum.
    const key = JSON.stringify([distinctPart(name), distinctPart(brand), source, unit, ...(sourceAmount ? [sourceAmount] : [])]);
    const previous = grouped.get(key);
    if (!previous) grouped.set(key, {key, name, brand: brand || undefined, amount, unit, sourceAmount});
    else if (amount !== null && previous.amount !== null) {
      const total = previous.amount + amount;
      if (!positive(total)) throw new Error('invalid_grocery_amount');
      previous.amount = total;
    }
  }
  return CATEGORIES.map(([category, emoji]) => ({
    category, emoji,
    items: [...grouped.values()].filter(entry => {
      const lower = normalize(entry.name);
      const label = CATEGORIES.find(([, , keywords]) => keywords.some(keyword => lower.includes(keyword)));
      return (label?.[0] ?? 'Other') === category;
    }),
  })).filter(category => category.items.length);
}

export function buildSelectedGroceryList(
  planName: string, rows: readonly GrocerySourceRow[], selections: readonly GrocerySelection[],
): GroceryListResponse {
  const dates = normalizeGrocerySelections(selections);
  const byPlan = new Map<string, GrocerySourceRow[]>();
  for (const item of rows) {
    const group = byPlan.get(item.plan_id) ?? [];
    group.push(item);
    byPlan.set(item.plan_id, group);
  }
  const selectedRows: GrocerySourceRow[] = [];
  const unresolved_dates: string[] = [];
  for (const {date, planId} of dates) {
    const selected = selectPlanningDayItems(byPlan.get(planId) ?? [], date);
    if (selected.length) selectedRows.push(...selected);
    else unresolved_dates.push(date);
  }
  return {plan_name: planName, categories: collect(selectedRows), scope:'selected_dates',
    selected_dates: dates.map(value => value.date), unresolved_dates};
}

export function buildReferenceGroceryList(planName: string, rows: readonly GrocerySourceRow[]): GroceryListResponse {
  if (rows.some(row => !isPlanningDate(row.date))) throw new Error('invalid_grocery_source_date');
  const dates = new Set(rows.map(row => row.date));
  // Every stored ingredient line counts once. Do not repeat the source menu
  // across the (frequently seven-day) metadata range.
  return {plan_name: planName, categories: collect(rows), scope: dates.size > 1 ? 'full_plan' : 'one_menu',
    selected_dates: [], unresolved_dates: []};
}

const COUNT_LABELS: Record<string, [string, string, string, string]> = {
  cup:['cup','cups','taza','tazas'],
  slice:['slice','slices','rebanada','rebanadas'],
  can:['can','cans','lata','latas'],
  clove:['clove','cloves','diente','dientes'],
  serving:['serving','servings','porción','porciones'],
  piece:['piece','pieces','pieza','piezas'],
};
export function formatGroceryAmount(item: GroceryItem, locale: string, missing: string): string {
  if (item.amount === null || !item.unit) return item.sourceAmount ? missing + ' · ' + item.sourceAmount : missing;
  const amount = new Intl.NumberFormat(locale, { maximumSignificantDigits: 12 }).format(item.amount);
  const words = Object.prototype.hasOwnProperty.call(COUNT_LABELS, item.unit) ? COUNT_LABELS[item.unit] : undefined;
  const offset = locale.toLowerCase().startsWith('es') ? 2 : 0;
  return amount + ' ' + (words ? words[offset + (item.amount === 1 ? 0 : 1)] : item.unit);
}
