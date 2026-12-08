import type { RecipeResult } from '../hooks/useRecipeFinder';
import { formatRecipeUnit, parseRecipeAmount } from './recipeQuantity.ts';

export type PlanRecipeLine = {
  id?: string;
  date?: string;
  meal_type?: string;
  dish_description?: string | null;
  name: string;
  brand?: string | null;
  quantity?: number | null;
  grams?: number | null;
  unit?: string | null;
  preparation?: string | null;
  recipeUrl?: string | null;
  calories?: number | null;
  protein?: number | null;
  carbs?: number | null;
  fats?: number | null;
  fiber?: number | null;
};

export type SourceRecipe = {
  id: string;
  title: string;
  source_url: string | null;
  verified: boolean | null;
  usda_verified: boolean;
  servings: number | null;
  ingredients: unknown;
  instructions: unknown;
  image_url: string | null;
  prep_time_minutes: number | null;
};

const known = (number: unknown): number is number => typeof number === 'number' && Number.isFinite(number) && number >= 0;
const positive = (number: unknown): number is number => known(number) && number > 0;
const normalize = (value: string) => value.normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');
const unitGroups = [
  ['g','gram','grams','gramo','gramos'], ['kg','kilogram','kilograms','kilogramo','kilogramos'],
  ['ml','milliliter','milliliters','mililitro','mililitros'], ['oz','ounce','ounces','onza','onzas'],
  ['fl oz','fluid ounce','fluid ounces'], ['cup','cups','taza','tazas'],
  ['tbsp','tablespoon','tablespoons','cucharada','cucharadas'], ['tsp','teaspoon','teaspoons','cucharadita','cucharaditas'],
  ['slice','slices','rebanada','rebanadas'], ['piece','pieces','pieza','piezas'],
  ['serving','servings','porción','porciones'],
];
const canonicalUnit = (value: string) => {
  const unit = normalize(value).replace(/\.$/, '');
  return unitGroups.find(group => group.includes(unit))?.[0];
};
const record = (input: unknown) => input && typeof input === 'object' && !Array.isArray(input)
  ? input as Record<string, unknown> : {};
const string = (input: unknown) => typeof input === 'string' ? input.trim() : '';

function measuredLine(line: PlanRecipeLine): { quantity: number; unit: string } | null {
  const unit = string(line.unit);
  if (unit && (canonicalUnit(unit) === 'g' || !positive(line.quantity)) && positive(line.grams)) {
    return { quantity: line.grams, unit: 'g' };
  }
  if (unit && positive(line.quantity)) return { quantity: line.quantity, unit };
  if (positive(line.grams)) return { quantity: line.grams, unit: 'g' };
  return null;
}

export function selectPlanRecipeLines<T extends Pick<PlanRecipeLine,'id'|'date'|'meal_type'|'dish_description'>>(
  items: readonly T[], anchorId: string,
): T[] {
  const anchor = items.find(item => item.id === anchorId);
  if (!anchor) return [];
  // Disambiguate different menus and dates; do not borrow another meal's ingredients.
  return items.filter(item => item.date === anchor.date && item.meal_type === anchor.meal_type &&
    string(item.dish_description) === string(anchor.dish_description));
}

export function savedRecipeSourceUrl(lines: readonly PlanRecipeLine[]): string | null {
  const first = string(lines[0]?.recipeUrl);
  if (!first || !lines.every(line => string(line.recipeUrl) === first)) return null;
  try {
    const url = new URL(first);
    return url.protocol === 'https:' && !url.username && !url.password ? first : null;
  } catch { return null; }
}

function compatibleRecipe(lines: readonly PlanRecipeLine[], candidates: readonly SourceRecipe[]) {
  const url = savedRecipeSourceUrl(lines);
  if (!url || candidates.length !== 1) return null;
  const row = candidates[0];
  // A shared URL does not prove that an edited or loosely generated meal has the same recipe.
  if ((!row.verified && !row.usda_verified) || row.source_url !== url || !positive(row.servings) || !Array.isArray(row.ingredients) || !Array.isArray(row.instructions)) return null;
  if (row.ingredients.length !== lines.length) return null;
  const instructions = row.instructions.map(step => {
    const obj = record(step);
    return string(step) || string(obj.text ?? obj.description ?? obj.instruction ?? obj.step_text);
  });
  if (!instructions.length || instructions.some(step => !step)) return null;

  const byIngredient = new Map<string, { quantity: number; unit: string; name: string; preparation: string }>();
  for (const ingredient of row.ingredients) {
    const obj = record(ingredient);
    const name = string(obj.name || obj.ingredient);
    const amount = parseRecipeAmount(string(obj.amount));
    if (!amount || !name) return null;
    const unit = canonicalUnit(amount.unit);
    const key = JSON.stringify([normalize(name), normalize(string(obj.brand))]);
    if (!unit || byIngredient.has(key)) return null;
    byIngredient.set(key, { quantity: amount.quantity, unit, name: normalize(name),
      preparation: normalize(string(obj.preparation ?? obj.preparation_method)) });
  }
  let ratio: number | null = null;
  for (const line of lines) {
    const key = JSON.stringify([normalize(line.name), normalize(string(line.brand))]);
    const source = byIngredient.get(key);
    const planned = measuredLine(line);
    if (!source || !planned || canonicalUnit(planned.unit) !== source.unit) return null;
    const description = normalize(string(line.preparation));
    const describedPortion = parseRecipeAmount(description);
    const repeatsPortion = describedPortion && canonicalUnit(describedPortion.unit) === source.unit
      && Math.abs(describedPortion.quantity - planned.quantity) <= 1e-6 * planned.quantity;
    if (description && !repeatsPortion && description !== source.preparation &&
        !(' ' + source.name + ' ').includes(' ' + description + ' ')) return null;
    const actualRatio = planned.quantity / source.quantity;
    if (!positive(actualRatio) || (ratio !== null && Math.abs(ratio - actualRatio) > 1e-6 * Math.max(ratio, actualRatio))) return null;
    ratio = actualRatio;
    byIngredient.delete(key);
  }
  if (ratio === null || !positive(ratio * row.servings) || byIngredient.size > 0) return null;
  return { row, instructions, plannedServings: ratio * row.servings, sourceServings: row.servings };
}

export type PlanRecipePreview = ReturnType<typeof makePlanRecipePreview>;

export function makePlanRecipePreview(
  name: string, lines: readonly PlanRecipeLine[], candidates: readonly SourceRecipe[], locale = 'en',
) {
  const matched = compatibleRecipe(lines, candidates);
  const formatter = new Intl.NumberFormat(locale, { useGrouping: false, maximumFractionDigits: 6 });
  const total = (key: 'calories'|'protein'|'carbs'|'fats'|'fiber') =>
    lines.length && lines.every(line => known(line[key])) ? lines.reduce((sum, line) => sum + (line[key] ?? 0), 0) : null;
  const totals = { calories: total('calories'), protein: total('protein'), carbs: total('carbs'), fats: total('fats'), fiber: total('fiber') };
  const recipe: RecipeResult = {
    id: matched?.row.id ?? '',
    name,
    description: '',
    image_url: matched?.row.image_url ?? null,
    source_name: '',
    source_url: matched?.row.source_url ?? null,
    prep_time_minutes: matched?.row.prep_time_minutes ?? null,
    servings: matched?.sourceServings ?? 1,
    // In Plan mode, read-only cards use the stored totals below, not recipe provider nutrition.
    calories_per_serving: 0,
    protein_per_serving: 0,
    carbs_per_serving: 0,
    fat_per_serving: 0,
    fiber_per_serving: 0,
    ingredients: lines.map(line => {
      const amount = measuredLine(line);
      return {
        name: line.brand ? line.name + ' (' + line.brand + ')' : line.name,
        amount: amount ? formatter.format(amount.quantity) + ' ' + formatRecipeUnit(amount.unit, amount.quantity) : '',
        calories: line.calories ?? 0,
        protein: line.protein ?? 0,
        carbs: line.carbs ?? 0,
        fat: line.fats ?? 0,
      };
    }),
    instructions: matched?.instructions ?? [],
    reviews: [],
    tags: [],
  };
  return { recipe, totals, plannedServings: matched?.plannedServings ?? null,
    sourceServings: matched?.sourceServings ?? null, lineCalories: lines.map(line => known(line.calories) ? line.calories : null) };
}

type DraftPlanRecipe = { owner: string; name: string; lines: readonly PlanRecipeLine[] };
const drafts = new Map<string, { draft: DraftPlanRecipe; expires: number }>();
let draftSeq = 0;
export function holdDraftPlanRecipe(draft: DraftPlanRecipe): string {
  const key = String(++draftSeq);
  const now = Date.now();
  for (const [id, entry] of drafts) if (entry.expires <= now) drafts.delete(id);
  drafts.set(key, { draft: { ...draft, lines: draft.lines.map(line => ({ ...line })) }, expires: now + 5 * 60_000 });
  if (drafts.size > 8) {
    const oldest = drafts.keys().next().value;
    if (oldest !== undefined) drafts.delete(oldest);
  }
  return key;
}

export function readDraftPlanRecipe(key: string, owner: string): DraftPlanRecipe | null {
  const entry = drafts.get(key);
  if (!entry) return null;
  if (entry.expires <= Date.now()) { drafts.delete(key); return null; }
  return entry.draft.owner === owner ? entry.draft : null;
}
