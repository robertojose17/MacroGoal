
import React from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Alert } from 'react-native';
import { useTranslation } from 'react-i18next';
import FoodDetailsLayout from '@/components/FoodDetailsLayout';
import { toLocalDateString } from '@/utils/dateUtils';
import { addMealPlanItem } from '@/utils/mealPlansApi';
import type { FoodLogSource } from '@/utils/logFoodUsage';
export default function FoodDetailsScreen() {
  const { t } = useTranslation();
  const params = useLocalSearchParams();
  const router = useRouter();

  const rawMode = params.mode as string;
  const layoutMode = rawMode === 'edit' ? 'edit' : rawMode === 'ingredient' ? 'ingredient' : 'view';
  const isMealPlanMode = rawMode === 'meal-plan';
  const context = (params.context as string) || undefined;
  const mealType = (params.meal as string) || 'breakfast';
  const date = (params.date as string) || toLocalDateString();
  const offDataString = params.offData as string;
  const returnTo = (params.returnTo as string) || undefined;
  const itemId = (params.itemId as string) || undefined;
  const itemTable = params.itemTable === 'saved_meal_items' ? 'saved_meal_items' : 'meal_items';
  const planId = (params.planId as string) || undefined;
  const source = (params.source as FoodLogSource) || 'search';
  const food_item_id = (params.food_item_id as string) || undefined;

  console.log('[FoodDetails] Screen mounted, layoutMode:', layoutMode, 'isMealPlanMode:', isMealPlanMode, 'mealType:', mealType, 'date:', date, 'context:', context, 'planId:', planId, 'source:', source);

  if (isMealPlanMode && planId) {
    // Meal-plan mode: intercept save to POST to meal plan items API
    const handleMealPlanSave = async (foodData: {
      food_name: string;
      brand?: string;
      quantity: number;
      grams?: number;
      serving_description?: string;
      serving_unit?: string;
      nutrition_snapshot?: import('@/lib/supabase/types').Json | null;
      food_item_id?: string;
      calories: number;
      protein: number;
      carbs: number;
      fats: number;
      fiber?: number;
    }) => {
      console.log('[FoodDetails] Meal plan mode save, planId:', planId, 'date:', date, 'meal:', mealType);

      try {
        const body = {
          date,
          meal_type: mealType,
          ...foodData,
        };

        const newItem = await addMealPlanItem(planId, body);
        console.log('[FoodDetails] Food added to meal plan successfully:', newItem.id);
        Alert.alert(t('foodDetails.addedToMealPlan'), '', [
          {
            text: t('common.ok'),
            onPress: () => {
              console.log('[FoodDetails] Navigating back to meal plan detail');
              router.dismiss();
              router.dismiss();
            },
          },
        ]);
      } catch (err: any) {
        console.error('[FoodDetails] Error adding to meal plan:', err);
        Alert.alert(t('common.error'), t('foodDetails.failedToAddToMealPlan'));
      }
    };

    return (
      <FoodDetailsLayout
        mode="view"
        offData={offDataString}
        mealType={mealType}
        date={date}
        context={context}
        returnTo={returnTo}
        itemId={itemId}
        itemTable={itemTable}
        planId={planId}
        source={source}
        food_item_id={food_item_id}
        onMealPlanSave={handleMealPlanSave}
      />
    );
  }

  return (
    <FoodDetailsLayout
      mode={layoutMode}
      offData={offDataString}
      mealType={mealType}
      date={date}
      context={context}
      returnTo={returnTo}
      itemId={itemId}
      itemTable={itemTable}
      source={source}
      food_item_id={food_item_id}
    />
  );
}
