import { diaryMealTypeForLocalTime, type DiaryMealSlot } from './diaryMealType.ts';
import { toLocalDateString } from './dateUtils.ts';
import { scaleOptionalFiber } from './optionalFiber.ts';

export const RECIPE_LOG_MEALS = ['breakfast', 'lunch', 'dinner', 'snack'] as const;
export type RecipeLogDestination = { date: string; meal: DiaryMealSlot };

export function knownRecipeNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

export function completeRecipeMacros(recipe: Record<string, unknown>) {
  return ['calories_per_serving','protein_per_serving','carbs_per_serving','fat_per_serving']
    .every(key => knownRecipeNumber(recipe[key]) !== null);
}

/** Explicit Food date/meal takes priority over the same local-time suggestion Food uses. */
export function recipeLogDestination(date: unknown, meal: unknown, now = new Date()): RecipeLogDestination | null {
  const today = toLocalDateString(now);
  const chosen = date === undefined ? today : date;
  if (typeof chosen !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(chosen) || chosen > today) return null;
  const localDate = new Date(chosen + 'T12:00:00');
  if (!Number.isFinite(localDate.valueOf()) || toLocalDateString(localDate) !== chosen) return null;
  const normalizedMeal = meal === 'snacks' ? 'snack' : meal;
  return {date: chosen, meal: RECIPE_LOG_MEALS.find(slot => slot === normalizedMeal) ?? diaryMealTypeForLocalTime(now)};
}

type RecipeMacroInput = {
  name: string;
  calories_per_serving: number;
  protein_per_serving: number;
  carbs_per_serving: number;
  fat_per_serving: number;
  fiber_per_serving: number | null;
  diary_nutrition_complete?: boolean;
};

/** Recipe Finder fields describe portions, not a measured cooked weight.
 * The canonical plans scheduler is separate and carries its exact ingredient snapshots. */
export function recipeDiaryRow(recipe: RecipeMacroInput, servings: number, description: string) {
  if (!recipe.name.trim() || !Number.isFinite(servings) || servings < .5 || servings > 20 ||
      recipe.diary_nutrition_complete === false || !completeRecipeMacros(recipe)) throw Error('incomplete_recipe_nutrition');
  const calories = recipe.calories_per_serving * servings;
  const protein = recipe.protein_per_serving * servings;
  const carbs = recipe.carbs_per_serving * servings;
  const fats = recipe.fat_per_serving * servings;
  if (![calories, protein, carbs, fats].every(n => knownRecipeNumber(n) !== null)) throw Error('invalid_recipe_portion');
  return {food_name:recipe.name.trim(),quantity:servings,grams:null,serving_unit:'serving',
    serving_description:description,calories,protein,carbs,fats,
    fiber:scaleOptionalFiber(recipe.fiber_per_serving,servings),is_scheduled:false};
}

/** A named diary item saved as a serving with no mass must reopen as a serving.
 * Do not reuse this for a food with an existing linked or measured basis. */
export function recipeDiaryEditPortion(row: Record<string, unknown>, label: string) {
  if (row.serving_unit !== 'serving' || row.grams !== null || row.food_id != null || row.food_item_id != null ||
      typeof row.food_name !== 'string' || !row.food_name.trim()) return null;
  const quantity = knownRecipeNumber(row.quantity);
  const calories = knownRecipeNumber(row.calories), protein = knownRecipeNumber(row.protein);
  const carbs = knownRecipeNumber(row.carbs), fat = knownRecipeNumber(row.fats), fiber = knownRecipeNumber(row.fiber);
  if (!quantity || calories === null || protein === null || carbs === null || fat === null) return null;
  return {quantity, portion:{
    name:row.food_name.trim(),brand:typeof row.food_brand === 'string' ? row.food_brand : '',
    label,basis:{amount:1,unit:'portion'},
    calories:calories/quantity,protein:protein/quantity,carbs:carbs/quantity,
    fat:fat/quantity,fiber:fiber === null ? null : fiber/quantity,
  }};
}
