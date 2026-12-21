import { supabase } from '@/lib/supabase/client';
import { checkFoodExclusions } from './foodExclusionInput';
import { compatibleProteins, eligibleRecipeStyle, selectableRecipeStyleOptions } from './mealPreferenceCompatibility';

type FoodPreferences = {
  dietary_restrictions: string[];
  protein_preferences: string[];
  recipe_styles?: string[];
  disliked_foods: string;
};

export async function saveFoodPreferences(owner: string, preferences: FoodPreferences) {
  const exclusions = checkFoodExclusions(preferences.disliked_foods);
  if (!exclusions.ok) throw new Error('invalid_food_exclusions');
  const update = {
    dietary_restrictions: [...preferences.dietary_restrictions],
    protein_preferences: compatibleProteins(preferences.protein_preferences, preferences.dietary_restrictions, exclusions.keys),
    ...(preferences.recipe_styles===undefined?{}:{recipe_styles:eligibleRecipeStyle(preferences.recipe_styles,selectableRecipeStyleOptions.map(([key])=>key))}),
    disliked_foods: exclusions.text,
    updated_at: new Date().toISOString(),
  };
  const before = await supabase.auth.getUser();
  if (!owner || before.error || before.data.user?.id !== owner) throw new Error('food_preferences_owner_changed');
  const {data,error} = await supabase.from('users').update(update).eq('id',owner).select('id').maybeSingle();
  if (error || data?.id !== owner) throw new Error('food_preferences_save_unverified');
  const after = await supabase.auth.getUser();
  if (after.error || after.data.user?.id !== owner) throw new Error('food_preferences_owner_changed');
}
