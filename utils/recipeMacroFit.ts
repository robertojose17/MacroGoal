type MacroPair = { calories: number; protein: number };
type Row = Record<string, unknown>;
const record = (value: unknown): value is Row =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const numeric = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

function eatenItemNutrition(row: Row): MacroPair | null {
  const { calories, protein, grams, food_items: food } = row;
  if ((calories != null && !numeric(calories)) || (protein != null && !numeric(protein))) return null;
  // Match Food's logged positive-calorie receipt, but never treat missing protein as a zero.
  if (numeric(calories) && calories > 0) {
    return numeric(protein) ? { calories, protein } : null;
  }

  // Food also resolves some legacy rows from their linked food and actual grams.
  // Only use a known gram basis, never an inferred 100g serving or a missing amount.
  if (record(food) && numeric(grams) && grams > 0) {
    const unit = typeof food.serving_unit === 'string' ? food.serving_unit.trim() : '';
    const volume = /^(?:ml|milliliters?|millilitres?|l|liters?|litres?|fl[ .]*oz)$/i.test(unit);
    const gramServing = /^(?:g|grams?)$/i.test(unit);
    const basis = food.macros_per === '100g' && !volume ? 100 :
      food.macros_per === 'serving' && gramServing && numeric(food.serving_size) && food.serving_size > 0 ? food.serving_size : null;
    if (basis && numeric(food.calories) && numeric(food.protein)) {
      const ratio = grams / basis;
      const linked = { calories: food.calories * ratio, protein: food.protein * ratio };
      if (numeric(linked.calories) && numeric(linked.protein)) {
        // An explicit nonzero logged protein is evidence; don't discard a conflict.
        if (numeric(protein) && protein > 0 && Math.abs(protein - linked.protein) > 1e-6) return null;
        return linked;
      }
    }
  }

  // A complete, explicit zero-calorie receipt is valid; missing values never become zero.
  return numeric(calories) && numeric(protein) ? { calories, protein } : null;
}

export function sumRecipeFitConsumed(meals: unknown): MacroPair | null {
  if (!Array.isArray(meals)) return null;
  const totals = { calories: 0, protein: 0 };
  for (const meal of meals) {
    if (!record(meal) || !Array.isArray(meal.meal_items)) return null;
    for (const row of meal.meal_items) {
      if (!record(row)) return null;
      if (row.is_scheduled === true) continue;
      // null is the legacy equivalent of consumed in Food. The query must explicitly select this field.
      if (row.is_scheduled !== false && row.is_scheduled !== null) return null;
      const item = eatenItemNutrition(row);
      if (!item) return null;
      totals.calories += item.calories;
      totals.protein += item.protein;
      if (!numeric(totals.calories) || !numeric(totals.protein)) return null;
    }
  }
  return totals;
}

export type RecipeFitResult = {
  servings: number | null;
  caloriesGap: number;
  proteinGap: number;
};

export function calculateRecipeFit(
  goals: MacroPair, consumed: MacroPair, perServing: MacroPair,
): RecipeFitResult | null {
  if (!numeric(goals.calories) || goals.calories === 0 || !numeric(goals.protein)
    || !numeric(consumed.calories) || !numeric(consumed.protein)) return null;

  const caloriesLeft = goals.calories - consumed.calories;
  const proteinLeft = goals.protein - consumed.protein;
  if (caloriesLeft <= 0) return { servings: null, caloriesGap: caloriesLeft, proteinGap: proteinLeft };
  if (!numeric(perServing.calories) || perServing.calories <= 0 || !numeric(perServing.protein)) return null;

  // Calories first. At equal distance choose the smaller compatible portion.
  let servings = 0.5;
  let bestError = Number.POSITIVE_INFINITY;
  for (let portion = 0.5; portion <= 20; portion += 0.5) {
    const error = Math.abs(caloriesLeft - perServing.calories * portion);
    if (error < bestError) {
      servings = portion;
      bestError = error;
    }
  }
  const caloriesGap = caloriesLeft - perServing.calories * servings;
  const proteinGap = proteinLeft - perServing.protein * servings;
  return Number.isFinite(caloriesGap) && Number.isFinite(proteinGap)
    ? { servings, caloriesGap, proteinGap } : null;
}

export function formatRecipeFit(result: RecipeFitResult, locale: string): string {
  const es = locale.startsWith('es');
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const gap = (value: number, unit: string) => {
    if (Math.abs(value) < 1e-8) return es ? 'justo en la meta' : 'on target';
    const quantity = Math.abs(value) < 0.1 ? '<' + number.format(0.1) : number.format(Math.abs(value));
    return value > 0
      ? (es ? `${quantity} ${unit} restantes` : `${quantity} ${unit} remaining`)
      : (es ? `${quantity} ${unit} sobre la meta` : `${quantity} ${unit} over target`);
  };
  const title = result.servings === null
    ? (es ? 'No quedan calorías para ajustar esta porción.' : 'No calories remain to fit a serving.')
    : (es ? `Porción sugerida para hoy: ${number.format(result.servings)}.` : `Suggested servings for today: ${number.format(result.servings)}.`);
  const prefix = result.servings === null ? (es ? 'Hoy' : 'Today') : (es ? 'Con esta porción' : 'With this portion');
  return `${title}\n${prefix}: ${gap(result.caloriesGap, 'kcal')} · ${es ? 'Proteína' : 'Protein'}: ${gap(result.proteinGap, 'g')}.`;
}
