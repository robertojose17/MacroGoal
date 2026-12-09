import type { Json } from '../lib/supabase/types';
import type { RecipeResult } from '../hooks/useRecipeFinder';
import { isPlanningDate } from './planningCalendar.ts';
import { recipeDiaryRow, RECIPE_LOG_MEALS } from './recipeDiaryLog.ts';
import { parseRecipeAmount, scaleRecipeAmount } from './recipeQuantity.ts';

const snapshotKey = '_macrogoal_manual_recipe_v1';
export function manualPlanRecipeSnapshot(value: unknown): RecipeResult | null {
  if (!value || typeof value !== 'object' || !(snapshotKey in value)) return null;
  const recipe = value[snapshotKey] as RecipeResult | null;
  return recipe && typeof recipe.id === 'string' && typeof recipe.name === 'string'
    && Number.isFinite(recipe.servings) && recipe.servings > 0
    && Array.isArray(recipe.ingredients) && recipe.ingredients.length > 0
    && recipe.ingredients.every(ingredient => ingredient && typeof ingredient.name === 'string' && !!ingredient.name.trim() && typeof ingredient.amount === 'string')
    && Array.isArray(recipe.instructions) ? recipe : null;
}

export function makeManualPlanRecipe(recipe: RecipeResult, servings: number, description: string) {
  // Per-serving nutrition represents the whole dish. Ingredient quantities are
  // the original recipe yield. Never log both the dish and its components.
  const { is_scheduled: _, ...row } = recipeDiaryRow(recipe, servings, description);
  const value = { [snapshotKey]: recipe };
  if (!manualPlanRecipeSnapshot(value)) throw Error('invalid_plan_recipe');
  return { ...row, nutrition_snapshot: JSON.parse(JSON.stringify(value)) as Json };
}

export function manualRecipeTarget(planId: unknown, date: unknown, meal: unknown) {
  if (typeof planId !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(planId)
    || !isPlanningDate(date)) return null;
  const slot = RECIPE_LOG_MEALS.find(value => value === meal);
  return slot ? { planId, date, meal: slot } : null;
}

export function manualRecipeIngredients(recipe: RecipeResult, servings: number) {
  const ratio = servings / recipe.servings;
  return recipe.ingredients.map(ingredient => {
    const measure = parseRecipeAmount(ingredient.amount);
    const quantity = measure && measure.quantity * ratio;
    return { name: ingredient.name, amount: quantity && Number.isFinite(quantity) ? quantity : null,
      unit: measure?.unit ?? null, sourceAmount: ingredient.amount };
  });
}

export function savedManualRecipePreview(recipe: RecipeResult, servings: number, locale: string) {
  return { ...recipe, ingredients: recipe.ingredients.map(ing => ({
    ...ing, amount: scaleRecipeAmount(ing.amount, servings / recipe.servings, locale) ?? ing.amount,
  })) };
}
