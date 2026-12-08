type Mealtime = 'breakfast' | 'lunch' | 'dinner' | 'snack';
type Fields = Record<string, unknown>;
const object = (raw: unknown): Fields | null => raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw as Fields : null;
const numeric = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1000000;
const text = (value: unknown, max: number) => typeof value === 'string' && !!value.trim() && value.length <= max;

/** Check before a model payload has been normalized with numeric fallbacks. */
export function validateAiPlanFood(raw: unknown) {
  const row = object(raw);
  if (!row || !text(row.name,300) || !text(row.serving_unit,64)
      || !numeric(row.serving_size) || row.serving_size <= 0) return false;
  return [row.calories, row.protein ?? row.protein_g, row.carbs ?? row.carbs_g, row.fats ?? row.fat ?? row.fat_g].every(numeric)
    && (row.fiber == null && row.fiber_g == null || numeric(row.fiber ?? row.fiber_g));
}

/** In keyed or legacy-list responses require exactly one nonempty selected meal. */
export function validateAiReplacement(raw: unknown, meal: Mealtime) {
  const plan = object(raw);
  if (!plan) return false;
  let section: unknown;
  if (['breakfast','lunch','dinner','snack'].some(key => !!plan[key])) {
    section = plan[meal];
  } else if (Array.isArray(plan.meals)) {
    const matches = plan.meals.filter(row => String(object(row)?.meal_type ?? '').toLowerCase() === meal);
    if (matches.length !== 1) return false;
    section = matches[0];
  }
  const items = Array.isArray(section) ? section : object(section)?.items;
  return Array.isArray(items) && items.length > 0 && items.length <= 100 && items.every(validateAiPlanFood);
}

/** Reject incomplete core nutrients before any full-plan draft is displayed or saved. */
export function validateAiPlanPayload(raw: unknown) {
  const plan = object(raw);
  if (!plan) return false;
  const keys = ['breakfast','lunch','dinner','snack'] as const;
  const sections = keys.filter(key => !!plan[key]);
  if (sections.length) {
    return sections.every(key => {
      const section = plan[key];
      const items = Array.isArray(section) ? section : object(section)?.items;
      return Array.isArray(items) && items.length <= 100 && items.every(validateAiPlanFood);
    }) && sections.some(key => validateAiReplacement(plan,key));
  }
  if (!Array.isArray(plan.meals) || !plan.meals.length || plan.meals.length > 4) return false;
  const seen = new Set<string>();
  let hasFood = false;
  for (const row of plan.meals) {
    const section = object(row);
    const key = String(section?.meal_type ?? '').toLowerCase() as Mealtime;
    const items = section?.items;
    if (!keys.includes(key) || seen.has(key) || !Array.isArray(items) || items.length > 100 || !items.every(validateAiPlanFood)) return false;
    seen.add(key);
    hasFood ||= items.length > 0;
  }
  return hasFood;
}
