import { planItemGroups, planningGroceryDates } from '@/utils/planningTotals';
import { getAppLocale } from '@/lib/localization';
import { parsePlanPortion } from '@/utils/recipeQuantity';
import { makeManualPlanRecipe, manualPlanRecipeSnapshot } from '@/utils/manualPlanRecipe';
import { resizedPlanFood } from '@/utils/scheduledNutrition';

import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  RefreshControl,
  TextInput,
  Modal,
  Pressable,
} from 'react-native';
import { useRouter, useLocalSearchParams, useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { colors, spacing, borderRadius, typography } from '@/styles/commonStyles';
import { useColorScheme } from '@/hooks/useColorScheme';
import { IconSymbol } from '@/components/IconSymbol';
import { getMealPlan, deleteMealPlanItem, updateMealPlanItem, updateMealPlan, type MealPlanDetail, type MealPlanItem } from '@/utils/mealPlansApi';
import { supabase } from '@/lib/supabase/client';
import { getTranslated } from '@/utils/getTranslated';

type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack';

const MEAL_TYPES_CONFIG: { type: MealType; labelKey: string; emoji: string }[] = [
  { type: 'breakfast', labelKey: 'mealPlanDetail.breakfast', emoji: '🌅' },
  { type: 'lunch', labelKey: 'mealPlanDetail.lunch', emoji: '☀️' },
  { type: 'dinner', labelKey: 'mealPlanDetail.dinner', emoji: '🌙' },
  { type: 'snack', labelKey: 'mealPlanDetail.snack', emoji: '🍎' },
];

type ItemEditState = {
  servings: string;
  selectedOptionKey: string;
  gramsPerUnit: number;
  servingOptions: { key: string; label: string; gramsPerUnit: number; isDefault: boolean }[];
  showOptions: boolean;
  baseCaloriesPerServing: number;
  baseProteinPerServing: number;
  baseCarbsPerServing: number;
  baseFatsPerServing: number;
  baseCaloriesPerGram: number;
  baseProteinPerGram: number;
  baseCarbsPerGram: number;
  baseFatsPerGram: number;
};

function buildInitialStates(items: MealPlanItem[]): Record<string, ItemEditState> {
  const initialStates: Record<string, ItemEditState> = {};
  for (const item of items) {
    // The DB stores the TOTAL macros for the item as saved.
    // quantity/grams represent the gram amount, not a "number of servings".
    // We always start with servings=1 and treat stored macros as the full amount for 1 serving.
    const baseCaloriesPerServing = Number(item.calories) || 0;
    const baseProteinPerServing  = Number(item.protein)  || 0;
    const baseCarbsPerServing    = Number(item.carbs)    || 0;
    const baseFatsPerServing     = Number(item.fats)     || 0;

    const manualRecipe = manualPlanRecipeSnapshot(item.nutrition_snapshot);
    if (manualRecipe) {
      const quantity = item.quantity;
      initialStates[item.id] = {
        servings: String(quantity), selectedOptionKey: 'default', gramsPerUnit: 0, showOptions: false,
        servingOptions: [{ key: 'default', label: getAppLocale().startsWith('es') ? 'porción' : 'serving', gramsPerUnit: 0, isDefault: true }],
        baseCaloriesPerServing: baseCaloriesPerServing / quantity,
        baseProteinPerServing: baseProteinPerServing / quantity, baseCarbsPerServing: baseCarbsPerServing / quantity,
        baseFatsPerServing: baseFatsPerServing / quantity,
        baseCaloriesPerGram: 0, baseProteinPerGram: 0, baseCarbsPerGram: 0, baseFatsPerGram: 0,
      };
      continue;
    }

    // Per-gram base (for unit switching to g/oz/lb)
    const totalGrams = item.grams != null && item.grams > 0 ? item.grams : null;
    const baseCaloriesPerGram = totalGrams != null ? baseCaloriesPerServing / totalGrams : 0;
    const baseProteinPerGram  = totalGrams != null ? baseProteinPerServing  / totalGrams : 0;
    const baseCarbsPerGram    = totalGrams != null ? baseCarbsPerServing    / totalGrams : 0;
    const baseFatsPerGram     = totalGrams != null ? baseFatsPerServing     / totalGrams : 0;

    // Default serving label
    const defaultLabel = totalGrams != null
      ? `${Math.round(totalGrams)}g`
      : item.serving_description || 'serving';

    // Serving options
    const servingOptions: ItemEditState['servingOptions'] = [
      { key: 'default', label: defaultLabel, gramsPerUnit: totalGrams ?? 0, isDefault: true },
    ];
    if (totalGrams != null) {
      servingOptions.push(
        { key: 'g',  label: '1 g',  gramsPerUnit: 1,       isDefault: false },
        { key: 'oz', label: '1 oz', gramsPerUnit: 28.35,   isDefault: false },
        { key: 'lb', label: '1 lb', gramsPerUnit: 453.592, isDefault: false },
      );
    }

    // If we have gram data, default to the 'g' unit with the gram amount as servings
    // so the input shows e.g. "150" and the dropdown shows "1 g"
    const useGramDefault = totalGrams != null && totalGrams > 0;

    initialStates[item.id] = {
      servings: useGramDefault ? String(totalGrams!) : '1',
      selectedOptionKey: useGramDefault ? 'g' : 'default',
      gramsPerUnit: useGramDefault ? 1 : (totalGrams ?? 0),
      servingOptions,
      showOptions: false,
      baseCaloriesPerServing,
      baseProteinPerServing,
      baseCarbsPerServing,
      baseFatsPerServing,
      baseCaloriesPerGram,
      baseProteinPerGram,
      baseCarbsPerGram,
      baseFatsPerGram,
    };
  }
  return initialStates;
}

function computeLiveMacros(es: ItemEditState, servingsStr: string) {
  const servings = parsePlanPortion(servingsStr) ?? 0;
  const isDefaultOption = es.selectedOptionKey === 'default';
  if (isDefaultOption) {
    return {
      calories: Math.round(es.baseCaloriesPerServing * servings),
      protein: Math.round(es.baseProteinPerServing * servings * 10) / 10,
      carbs: Math.round(es.baseCarbsPerServing * servings * 10) / 10,
      fats: Math.round(es.baseFatsPerServing * servings * 10) / 10,
      grams: es.gramsPerUnit * servings,
    };
  } else {
    const grams = es.gramsPerUnit * servings;
    return {
      calories: Math.round(es.baseCaloriesPerGram * grams),
      protein: Math.round(es.baseProteinPerGram * grams * 10) / 10,
      carbs: Math.round(es.baseCarbsPerGram * grams * 10) / 10,
      fats: Math.round(es.baseFatsPerGram * grams * 10) / 10,
      grams,
    };
  }
}


export default function MealPlanDetailScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const { planId, groceryDates, groceryRange } = useLocalSearchParams<{ planId: string; groceryDates?: string; groceryRange?: string }>();
  const colorScheme = useColorScheme();
  const es = getAppLocale().startsWith('es');
  const [addTarget, setAddTarget] = useState<{ meal: MealType; date: string } | null>(null);
  const isDark = colorScheme === 'dark';

  const [plan, setPlan] = useState<MealPlanDetail | null>(null);
  const [planName, setPlanName] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deletingItemId, setDeletingItemId] = useState<string | null>(null);
  const [itemEditStates, setItemEditStates] = useState<Record<string, ItemEditState>>({});

  const [goal, setGoal] = useState<{ daily_calories: number; protein_g: number; carbs_g: number; fats_g: number } | null>(null);

  const bgColor = isDark ? colors.backgroundDark : colors.background;
  const textColor = isDark ? colors.textDark : colors.text;
  const secondaryColor = isDark ? colors.textSecondaryDark : colors.textSecondary;
  const cardBg = isDark ? colors.cardDark : colors.card;
  const borderColor = isDark ? colors.borderDark : colors.border;
  const cardBorderColor = isDark ? colors.cardBorderDark : colors.cardBorder;

  const loadPlan = useCallback(async () => {
    if (!planId) return;
    console.log('[MealPlanDetail] Loading plan:', planId);
    try {
      const data = await getMealPlan(planId);
      console.log('[MealPlanDetail] Plan loaded:', data.name, 'items:', data.items?.length ?? 0);
      setPlan(data);
      setPlanName(data.name);
      setItemEditStates(buildInitialStates(data.items));
      setGoal(null);
      setError(null);
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        const { data: goalData } = await supabase
          .from('goals')
          .select('daily_calories, protein_g, carbs_g, fats_g')
          .eq('user_id', user.id)
          .eq('is_active', true)
          .maybeSingle();
        console.log('[MealPlanDetail] Goal loaded:', goalData);
        setGoal(goalData ?? null);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      console.error('[MealPlanDetail] Error loading plan:', msg);
      setError('mealPlanDetail.failedToLoad');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planId]);

  useFocusEffect(
    useCallback(() => {
      console.log('[MealPlanDetail] Screen focused');
      setLoading(true);
      loadPlan();
    }, [loadPlan])
  );

  const onRefresh = () => {
    setRefreshing(true);
    loadPlan();
  };

  const handleDeleteItem = (itemId: string) => {
    console.log('[MealPlanDetail] Delete item pressed:', itemId);
    Alert.alert(t('mealPlanDetail.removeItemTitle'), t('mealPlanDetail.removeItemMessage'), [
      { text: t('mealPlanDetail.cancel'), style: 'cancel' },
      {
        text: t('mealPlanDetail.remove'),
        style: 'destructive',
        onPress: async () => {
          setDeletingItemId(itemId);
          try {
            console.log('[MealPlanDetail] Deleting item:', itemId, 'from plan:', planId);
            await deleteMealPlanItem(planId, itemId);
            console.log('[MealPlanDetail] Item deleted successfully');
            setPlan(prev =>
              prev ? { ...prev, items: prev.items.filter(i => i.id !== itemId) } : prev
            );
            setItemEditStates(prev => {
              const next = { ...prev };
              delete next[itemId];
              return next;
            });
          } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Unknown error';
            console.error('[MealPlanDetail] Error deleting item:', msg);
            Alert.alert(t('mealPlanDetail.error'), t('mealPlanDetail.failedToRemoveItem'));
          } finally {
            setDeletingItemId(null);
          }
        },
      },
    ]);
  };

  const handleSaveItem = async (item: MealPlanItem) => {
    const state = itemEditStates[item.id];
    if (!state) return;
    const servings = parsePlanPortion(state.servings);
    const recipe = manualPlanRecipeSnapshot(item.nutrition_snapshot);
    if (servings === null || (recipe && (servings < .5 || servings > 20))) {
      Alert.alert(t('mealPlanDetail.invalidAmount'), t('mealPlanDetail.invalidAmountMessage'));
      return;
    }
    try {
      const factor=state.selectedOptionKey==='default'?servings:servings*state.gramsPerUnit/(item.grams??0);
      const updated=recipe ? makeManualPlanRecipe(recipe, servings, t('localization.screens.servingCount', {
        count: servings, quantity: servings.toLocaleString(getAppLocale()),
      })) : resizedPlanFood({
        ...item,grams:item.grams??null,serving_unit:item.serving_unit??null,
        serving_description:item.serving_description??null,brand:item.brand??null,fiber:item.fiber??null,
        food_id:item.food_id??null,food_item_id:item.food_item_id??null,nutrition_snapshot:item.nutrition_snapshot??null,
      },factor);
      await updateMealPlanItem(planId,item.id,updated);
      const viewItem: MealPlanItem={...item,...updated,grams:updated.grams??undefined,fiber:updated.fiber??undefined,
        serving_description:updated.serving_description??undefined,serving_unit:updated.serving_unit??undefined};
      setPlan(prev=>prev?{...prev,items:prev.items.map(i=>i.id===item.id?viewItem:i)}:prev);
      setItemEditStates(prev=>({...prev,...buildInitialStates([viewItem])}));
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      Alert.alert(t('mealPlanDetail.error'), t('mealPlanDetail.failedToUpdateItem'));
      console.error('[MealPlanDetail] Error updating item:', msg);
    }
  };

  const handleAddFood = (mealType: MealType, sourceDate: string) => {
    if (!plan) return;
    console.log('[MealPlanDetail] Add food pressed, meal:', mealType, 'planId:', planId);
    router.push({
      pathname: '/add-food',
      params: {
        meal: mealType,
        date: sourceDate,
        mode: 'meal-plan',
        planId,
      },
    });
  };

  const chooseAddType = (recipe: boolean) => {
    if (!addTarget) return;
    const { meal, date } = addTarget;
    setAddTarget(null);
    if (recipe) router.push({ pathname: '/plan-recipe-picker', params: { planId, date, meal } });
    else handleAddFood(meal, date);
  };

  const handleOpenRecipe = (itemId: string) => {
    router.push({ pathname: '/recipe-finder-detail', params: { recipePlanId: planId, recipePlanItemId: itemId } });
  };

  const handleGroceryList = () => {
    console.log('[MealPlanDetail] Grocery list button pressed, planId:', planId);
    const dates = planningGroceryDates(groceryDates);
    const selections = dates.map(date => ({ date, planId }));
    router.push({ pathname: '/meal-plan-grocery', params: selections.length
      ? { planId, selections: JSON.stringify(selections), ...(groceryRange ? { rangeLabel:groceryRange } : {}) }
      : { planId } });
  };

  const handleBack = () => {
    console.log('[MealPlanDetail] Back button pressed');
    router.back();
  };

  if (loading) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: bgColor }]} edges={['top']}>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      </SafeAreaView>
    );
  }

  if (error || !plan) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: bgColor }]} edges={['top']}>
        <View style={[styles.header, { borderBottomColor: borderColor }]}>
          <TouchableOpacity style={styles.backButton} onPress={handleBack}>
            <IconSymbol ios_icon_name="chevron.left" android_material_icon_name="arrow-back" size={24} color={textColor} />
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { color: textColor }]}>{t('mealPlanDetail.title')}</Text>
          <View style={styles.headerRight} />
        </View>
        <View style={styles.errorContainer}>
          <Text style={[styles.errorText, { color: textColor }]}>{error ? t(error) : t('localization.completion.planNotFound')}</Text>
          <TouchableOpacity style={[styles.retryButton, { backgroundColor: colors.primary }]} onPress={loadPlan}>
            <Text style={styles.retryButtonText}>{t('mealPlanDetail.retry')}</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const menuGroups = planItemGroups(plan.items);
  const visibleGroups = menuGroups.length ? menuGroups : [{date:plan.start_date,items:[]}];
  const dayAverage = (key: 'calories'|'protein'|'carbs'|'fats') => Math.round(
    plan.items.reduce((sum,item) => {
      const edit=itemEditStates[item.id];
      return sum + (edit && parsePlanPortion(edit.servings)!==null ? computeLiveMacros(edit,edit.servings)[key] : item[key]);
    },0) / visibleGroups.length);
  const dayCaloriesDisplay = dayAverage('calories');
  const dayProteinDisplay = dayAverage('protein');
  const dayCarbsDisplay = dayAverage('carbs');
  const dayFatsDisplay = dayAverage('fats');

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: bgColor }]} edges={['top']}>
      {/* Header */}
      <View style={[styles.header, { borderBottomColor: borderColor }]}>
        <TouchableOpacity style={styles.backButton} onPress={handleBack}>
          <IconSymbol ios_icon_name="chevron.left" android_material_icon_name="arrow-back" size={24} color={textColor} />
        </TouchableOpacity>
        <View style={styles.headerCenter}>
          <TextInput
            style={[styles.headerTitle, { color: textColor, flex: 1, borderWidth: 0, padding: 0 }]}
            value={planName}
            onChangeText={(val) => setPlanName(val)}
            onBlur={async () => {
              const trimmed = planName.trim();
              if (!plan || trimmed === plan.name) return;
              console.log('[MealPlanDetail] Plan name changed:', trimmed);
              try {
                await updateMealPlan(planId, { name: trimmed });
                setPlan(prev => prev ? { ...prev, name: trimmed } : prev);
              } catch (err) {
                console.error('[MealPlanDetail] Failed to update plan name:', err);
                setPlanName(plan.name);
              }
            }}
            selectTextOnFocus
          />
        </View>
        <TouchableOpacity style={styles.groceryButton} onPress={handleGroceryList} activeOpacity={0.7}>
          <Text style={styles.groceryButtonText}>🛒</Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        {/* Macros Summary Card */}
        <View style={[styles.macroCard, { backgroundColor: cardBg, borderColor: cardBorderColor }]}>
          {/* Goal row */}
          <View style={styles.macroRow}>
            <Text style={[styles.macroRowLabel, { color: secondaryColor }]}>{t('mealPlanDetail.goal')}</Text>
            <View style={styles.macroPills}>
              <View style={[styles.macroPill, { backgroundColor: colors.calories + '22' }]}>
                <Text style={[styles.macroPillValue, { color: colors.calories }]}>{goal?.daily_calories ?? '—'}</Text>
                <Text style={[styles.macroPillUnit, { color: colors.calories }]}>kcal</Text>
              </View>
              <View style={[styles.macroPill, { backgroundColor: colors.protein + '22' }]}>
                <Text style={[styles.macroPillValue, { color: colors.protein }]}>{goal?.protein_g ?? '—'}</Text>
                <Text style={[styles.macroPillUnit, { color: colors.protein }]}>P</Text>
              </View>
              <View style={[styles.macroPill, { backgroundColor: colors.carbs + '22' }]}>
                <Text style={[styles.macroPillValue, { color: colors.carbs }]}>{goal?.carbs_g ?? '—'}</Text>
                <Text style={[styles.macroPillUnit, { color: colors.carbs }]}>C</Text>
              </View>
              <View style={[styles.macroPill, { backgroundColor: colors.fats + '22' }]}>
                <Text style={[styles.macroPillValue, { color: colors.fats }]}>{goal?.fats_g ?? '—'}</Text>
                <Text style={[styles.macroPillUnit, { color: colors.fats }]}>F</Text>
              </View>
            </View>
          </View>

          {/* Thin divider */}
          <View style={{ height: 1, backgroundColor: isDark ? colors.borderDark : colors.border, marginHorizontal: 0 }} />

          {/* Plan Avg row */}
          <View style={styles.macroRow}>
            <Text style={[styles.macroRowLabel, { color: secondaryColor }]}>{t('mealPlanDetail.planAvg')}</Text>
            <View style={styles.macroPills}>
              <View style={[styles.macroPill, { backgroundColor: colors.calories + '22' }]}>
                <Text style={[styles.macroPillValue, { color: colors.calories }]}>{dayCaloriesDisplay}</Text>
                <Text style={[styles.macroPillUnit, { color: colors.calories }]}>kcal</Text>
              </View>
              <View style={[styles.macroPill, { backgroundColor: colors.protein + '22' }]}>
                <Text style={[styles.macroPillValue, { color: colors.protein }]}>{dayProteinDisplay}</Text>
                <Text style={[styles.macroPillUnit, { color: colors.protein }]}>P</Text>
              </View>
              <View style={[styles.macroPill, { backgroundColor: colors.carbs + '22' }]}>
                <Text style={[styles.macroPillValue, { color: colors.carbs }]}>{dayCarbsDisplay}</Text>
                <Text style={[styles.macroPillUnit, { color: colors.carbs }]}>C</Text>
              </View>
              <View style={[styles.macroPill, { backgroundColor: colors.fats + '22' }]}>
                <Text style={[styles.macroPillValue, { color: colors.fats }]}>{dayFatsDisplay}</Text>
                <Text style={[styles.macroPillUnit, { color: colors.fats }]}>F</Text>
              </View>
            </View>
          </View>
        </View>

        {/* Meal Sections */}
        {visibleGroups.map(({date,items}) => <View key={date}>
          {visibleGroups.length > 1 && <Text accessibilityRole="header" style={[styles.mealTitle,{color:textColor,marginVertical:spacing.md}]}>
            {new Date(date+'T12:00:00').toLocaleDateString(getAppLocale(),{weekday:'long',month:'short',day:'numeric'})}
          </Text>}
          {MEAL_TYPES_CONFIG.map((mealDef, mealIdx) => {
          const mealItems = items.filter(i => i.meal_type === mealDef.type);
          const isLast = mealIdx === MEAL_TYPES_CONFIG.length - 1;
          const dishAnchor = mealItems.find(item => !!item.dish_description);
          const dishDescription = dishAnchor?.dish_description;

          // Live meal totals
          const mealCalories = Math.round(mealItems.reduce((s, i) => {
            const es = itemEditStates[i.id];
            if (es) return s + computeLiveMacros(es, es.servings).calories;
            return s + (Number(i.calories) || 0);
          }, 0));
          const mealProtein = Math.round(mealItems.reduce((s, i) => {
            const es = itemEditStates[i.id];
            if (es) return s + computeLiveMacros(es, es.servings).protein;
            return s + (Number(i.protein) || 0);
          }, 0));
          const mealCarbs = Math.round(mealItems.reduce((s, i) => {
            const es = itemEditStates[i.id];
            if (es) return s + computeLiveMacros(es, es.servings).carbs;
            return s + (Number(i.carbs) || 0);
          }, 0));
          const mealFats = Math.round(mealItems.reduce((s, i) => {
            const es = itemEditStates[i.id];
            if (es) return s + computeLiveMacros(es, es.servings).fats;
            return s + (Number(i.fats) || 0);
          }, 0));

          return (
            <View
              key={mealDef.type}
              style={[
                styles.mealCard,
                { backgroundColor: cardBg, borderColor: cardBorderColor },
                !isLast && styles.mealCardSpacing,
              ]}
            >
              {/* Meal header */}
              <View style={styles.mealHeader}>
                <View style={styles.mealHeaderLeft}>
                  {mealDef.emoji === '☀️' ? (
                    <IconSymbol ios_icon_name="sun.max.fill" android_material_icon_name="wb_sunny" size={18} color="#F59E0B" />
                  ) : mealDef.emoji === '🌙' ? (
                    <IconSymbol ios_icon_name="moon.fill" android_material_icon_name="nightlight" size={18} color="#6366F1" />
                  ) : mealDef.emoji === '🍎' ? (
                    <IconSymbol ios_icon_name="leaf.fill" android_material_icon_name="eco" size={18} color="#22C55E" />
                  ) : (
                    <IconSymbol ios_icon_name="fork.knife" android_material_icon_name="restaurant" size={18} color={colors.primary} />
                  )}
                  <Text style={[styles.mealTitle, { color: textColor }]}>{t(mealDef.labelKey)}</Text>
                </View>
                <TouchableOpacity
                  style={styles.addFoodButton}
                  onPress={() => setAddTarget({ meal: mealDef.type, date })}
                  activeOpacity={0.7}
                >
                  <IconSymbol
                    ios_icon_name="plus.circle.fill"
                    android_material_icon_name="add-circle"
                    size={20}
                    color={colors.primary}
                  />
                  <Text style={[styles.addFoodText, { color: colors.primary }]}>{es ? 'Añadir' : 'Add'}</Text>
                </TouchableOpacity>
              </View>

              {/* Meal macro summary */}
              {mealItems.length > 0 && (
                <View style={styles.mealMacroRow}>
                  <View style={[styles.macroPill, { backgroundColor: colors.calories + '22' }]}>
                    <Text style={[styles.macroPillValue, { color: colors.calories }]}>{mealCalories}</Text>
                    <Text style={[styles.macroPillUnit, { color: colors.calories }]}>kcal</Text>
                  </View>
                  <View style={[styles.macroPill, { backgroundColor: colors.protein + '22' }]}>
                    <Text style={[styles.macroPillValue, { color: colors.protein }]}>{mealProtein}g</Text>
                    <Text style={[styles.macroPillUnit, { color: colors.protein }]}>P</Text>
                  </View>
                  <View style={[styles.macroPill, { backgroundColor: colors.carbs + '22' }]}>
                    <Text style={[styles.macroPillValue, { color: colors.carbs }]}>{mealCarbs}g</Text>
                    <Text style={[styles.macroPillUnit, { color: colors.carbs }]}>C</Text>
                  </View>
                  <View style={[styles.macroPill, { backgroundColor: colors.fats + '22' }]}>
                    <Text style={[styles.macroPillValue, { color: colors.fats }]}>{mealFats}g</Text>
                    <Text style={[styles.macroPillUnit, { color: colors.fats }]}>F</Text>
                  </View>
                </View>
              )}

              {/* Dish title row */}
              {!!dishAnchor && !!dishDescription && (
                <View style={styles.dishTitleRow}>
                  <Text style={[styles.dishTitleText, { color: secondaryColor }]} numberOfLines={2}>
                    {dishDescription}
                  </Text>
                  <TouchableOpacity
                    style={styles.recipeDotsBtn}
                    onPress={() => handleOpenRecipe(dishAnchor.id)}
                    accessibilityRole="button"
                    accessibilityLabel={t('mealPlanDetail.recipe')}
                    activeOpacity={0.7}
                  >
                    <Text style={[styles.recipeDotsText, { color: colors.primary }]}>•••</Text>
                  </TouchableOpacity>
                </View>
              )}

              {/* Items */}
              {mealItems.length === 0 ? (
                <Text style={[styles.emptyMealText, { color: secondaryColor }]}>{t('mealPlanDetail.noFoodsAdded')}</Text>
              ) : (
                mealItems.map((item, idx) => {
                  const isDeleting = deletingItemId === item.id;
                  const isLastItem = idx === mealItems.length - 1;
                  const editState = itemEditStates[item.id];

                  // Live macro values computed from edit state
                  const liveMacros = editState
                    ? computeLiveMacros(editState, editState.servings)
                    : { calories: Math.round(Number(item.calories) || 0), protein: Math.round(Number(item.protein) || 0), carbs: Math.round(Number(item.carbs) || 0), fats: Math.round(Number(item.fats) || 0), grams: 0 };
                  const liveCalories = liveMacros.calories;
                  const liveProtein = liveMacros.protein;
                  const liveCarbs = liveMacros.carbs;
                  const liveFats = liveMacros.fats;

                  const selectedOptionLabel = editState
                    ? (editState.servingOptions.find(o => o.key === editState.selectedOptionKey)?.label ?? '')
                    : '';

                  const proteinText = liveProtein + 'g';
                  const carbsText = liveCarbs + 'g';
                  const fatsText = liveFats + 'g';

                  return (
                    <View
                      key={item.id}
                      style={[
                        styles.foodItem,
                        idx === 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: borderColor },
                        !isLastItem && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: borderColor },
                      ]}
                    >
                      <View style={styles.foodItemInfo}>
                        {manualPlanRecipeSnapshot(item.nutrition_snapshot)
                          ? <TouchableOpacity accessibilityRole="button" onPress={() => handleOpenRecipe(item.id)}>
                              <Text style={[styles.foodItemName, { color: colors.primary }]}>{item.food_name} · {es ? 'Ver receta' : 'View recipe'}</Text>
                            </TouchableOpacity>
                          : <Text style={[styles.foodItemName, { color: textColor }]} numberOfLines={1}>
                              {getTranslated(item.translations, item.food_name)}
                            </Text>}
                        {!!item.brand && (
                          <Text style={[styles.foodItemMeta, { color: secondaryColor }]}>{item.brand}</Text>
                        )}

                        {/* Always-visible serving editor */}
                        <View style={styles.editServingRow}>
                          <TextInput
                            style={[styles.servingQtyInput, { color: textColor, borderColor: colors.primary }]}
                            value={editState ? editState.servings : String(item.quantity)}
                            onChangeText={(val) => {
                              console.log('[MealPlanDetail] Serving qty changed, item:', item.id, 'val:', val);
                              setItemEditStates(prev => ({
                                ...prev,
                                [item.id]: { ...prev[item.id], servings: val },
                              }));
                            }}
                            keyboardType="decimal-pad"
                            selectTextOnFocus
                            placeholder="1"
                            placeholderTextColor={secondaryColor}
                          />
                          <TouchableOpacity
                            style={[styles.servingDropdownBtn, { borderColor: colors.primary, backgroundColor: cardBg }]}
                            onPress={() => {
                              console.log('[MealPlanDetail] Serving dropdown toggled, item:', item.id);
                              setItemEditStates(prev => ({
                                ...prev,
                                [item.id]: { ...prev[item.id], showOptions: !prev[item.id].showOptions },
                              }));
                            }}
                            activeOpacity={0.7}
                          >
                            <Text style={[styles.servingDropdownText, { color: textColor }]} numberOfLines={1}>
                              {selectedOptionLabel}
                            </Text>
                            <IconSymbol ios_icon_name="chevron.down" android_material_icon_name="expand-more" size={12} color={textColor} />
                          </TouchableOpacity>

                        </View>

                        {/* Serving options dropdown */}
                        {editState?.showOptions && (
                          <View style={[styles.servingOptionsList, { backgroundColor: cardBg, borderColor }]}>
                            {editState.servingOptions.map((option, optIdx) => {
                              const isSelected = option.key === editState.selectedOptionKey;
                              const isLastOpt = optIdx === editState.servingOptions.length - 1;
                              return (
                                <TouchableOpacity
                                  key={option.key}
                                  style={[
                                    styles.servingOptionItem,
                                    { borderBottomColor: borderColor, backgroundColor: isSelected ? (isDark ? '#2a2a2a' : '#f0f0f0') : undefined },
                                    isLastOpt && { borderBottomWidth: 0 },
                                  ]}
                                  onPress={() => {
                                    console.log('[MealPlanDetail] Serving option selected, item:', item.id, 'option:', option.key, option.label, 'gramsPerUnit:', option.gramsPerUnit);
                                    setItemEditStates(prev => ({
                                      ...prev,
                                      [item.id]: {
                                        ...prev[item.id],
                                        selectedOptionKey: option.key,
                                        gramsPerUnit: option.gramsPerUnit,
                                        servings: '1',
                                        showOptions: false,
                                      },
                                    }));
                                  }}
                                  activeOpacity={0.7}
                                >
                                  <Text style={[styles.servingOptionText, { color: textColor }]}>{option.label}</Text>
                                </TouchableOpacity>
                              );
                            })}
                          </View>
                        )}

                        {/* Live P/C/F row */}
                        <View style={styles.macroPcfRow}>
                          <Text style={[styles.foodItemMeta, { color: secondaryColor }]}>
                            {'P: '}
                          </Text>
                          <Text style={[styles.foodItemMeta, { color: secondaryColor }]}>
                            {proteinText}
                          </Text>
                          <Text style={[styles.foodItemMeta, { color: secondaryColor }]}>
                            {' · C: '}
                          </Text>
                          <Text style={[styles.foodItemMeta, { color: secondaryColor }]}>
                            {carbsText}
                          </Text>
                          <Text style={[styles.foodItemMeta, { color: secondaryColor }]}>
                            {' · F: '}
                          </Text>
                          <Text style={[styles.foodItemMeta, { color: secondaryColor }]}>
                            {fatsText}
                          </Text>
                        </View>
                      </View>

                      <View style={styles.foodItemRight}>
                        <Text style={[styles.foodItemCalories, { color: textColor }]}>{liveCalories}</Text>
                        <Text style={[styles.foodItemKcal, { color: secondaryColor }]}>kcal</Text>
                      </View>

                      <TouchableOpacity
                        style={styles.deleteButton}
                        onPress={() => handleDeleteItem(item.id)}
                        disabled={isDeleting}
                        activeOpacity={0.7}
                      >
                        {isDeleting ? (
                          <ActivityIndicator size="small" color={colors.error} />
                        ) : (
                          <IconSymbol
                            ios_icon_name="trash"
                            android_material_icon_name="delete"
                            size={17}
                            color={colors.error}
                          />
                        )}
                      </TouchableOpacity>
                    </View>
                  );
                })
              )}
            </View>
          );
        })}
        </View>)}

        <View style={styles.bottomSpacer} />
      </ScrollView>

      <Modal transparent visible={!!addTarget} animationType="fade" onRequestClose={() => setAddTarget(null)}>
        <View style={styles.addBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setAddTarget(null)} accessibilityLabel={t('mealPlanDetail.cancel')} />
          <View style={[styles.addOptions, { backgroundColor: cardBg }]} accessibilityViewIsModal>
            <Text style={[styles.mealTitle, { color: textColor }]}>{es ? 'Añadir al plan' : 'Add to Plan'}</Text>
            <TouchableOpacity accessibilityRole="button" style={styles.addOption} onPress={() => chooseAddType(false)}>
              <Text style={[styles.addFoodText, { color: colors.primary }]}>{es ? 'Alimentos' : 'Foods'}</Text>
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" style={styles.addOption} onPress={() => chooseAddType(true)}>
              <Text style={[styles.addFoodText, { color: colors.primary }]}>{es ? 'Recetas' : 'Recipes'}</Text>
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" style={styles.addOption} onPress={() => setAddTarget(null)}>
              <Text style={{ color: secondaryColor }}>{t('mealPlanDetail.cancel')}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  addBackdrop: { flex: 1, backgroundColor: '#0008', justifyContent: 'center', padding: spacing.lg },
  addOptions: { padding: spacing.lg, borderRadius: borderRadius.lg, width: '100%', maxWidth: 440, alignSelf: 'center' },
  addOption: { minHeight: 48, justifyContent: 'center' },
  container: { flex: 1 },
  loadingContainer: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  errorContainer: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  errorText: { ...typography.body, textAlign: 'center', marginBottom: spacing.lg },
  retryButton: {
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xl,
    borderRadius: borderRadius.md,
  },
  retryButtonText: { color: '#fff', fontWeight: '600', fontSize: 16 },

  // Header
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backButton: { padding: spacing.xs, marginRight: spacing.sm },
  headerCenter: { flex: 1 },
  headerTitle: { ...typography.h3 },
  headerRight: { width: 40 },
  groceryButton: { padding: spacing.xs, minWidth: 40, alignItems: 'center' },
  groceryButtonText: { fontSize: 22 },

  // Scroll
  scrollContent: { padding: spacing.md, paddingBottom: 60 },

  // Macro card
  macroCard: {
    borderRadius: borderRadius.lg,
    borderWidth: 1,
    padding: spacing.md,
    marginBottom: spacing.lg,
    boxShadow: '0px 2px 8px rgba(0, 0, 0, 0.06)',
    elevation: 2,
  },
  macroCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.md,
  },
  macroCardTitle: { ...typography.bodyBold },
  macroCardSubtitle: { ...typography.small },
  macroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
  },
  macroRowLabel: { ...typography.caption, width: 70, flexShrink: 0 },
  macroPills: { flexDirection: 'row', gap: spacing.xs, flexWrap: 'nowrap', flexShrink: 1, justifyContent: 'flex-end' },
  macroPill: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 2,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: borderRadius.full,
  },
  macroPillValue: { fontSize: 13, fontWeight: '700' },
  macroPillUnit: { fontSize: 10, fontWeight: '600' },
  macroDivider: { height: StyleSheet.hairlineWidth, marginVertical: spacing.sm },

  // Meal card
  mealCard: {
    borderRadius: borderRadius.lg,
    borderWidth: 1,
    overflow: 'hidden',
    boxShadow: '0px 2px 8px rgba(0, 0, 0, 0.06)',
    elevation: 2,
  },
  mealCardSpacing: { marginBottom: spacing.md },
  mealHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
  },
  mealHeaderLeft: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  mealEmoji: { fontSize: 18 },
  mealTitle: { ...typography.bodyBold },
  addFoodButton: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  addFoodText: { fontSize: 13, fontWeight: '600' },
  emptyMealText: {
    ...typography.caption,
    fontStyle: 'italic',
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.md,
  },

  // Food item
  foodItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: spacing.sm,
  },
  foodItemInfo: { flex: 1 },
  foodItemName: { fontSize: 14, fontWeight: '600', lineHeight: 20 },
  foodItemMeta: { fontSize: 12, lineHeight: 16 },
  foodItemRight: { alignItems: 'flex-end', paddingTop: 2 },
  foodItemCalories: { fontSize: 15, fontWeight: '700' },
  foodItemKcal: { fontSize: 11 },
  deleteButton: { padding: spacing.xs, minWidth: 32, alignItems: 'center', paddingTop: 6 },

  // Inline edit
  editServingRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  servingQtyInput: {
    borderWidth: 1,
    borderRadius: borderRadius.sm,
    paddingHorizontal: 6,
    paddingVertical: 2,
    fontSize: 12,
    minWidth: 36,
    maxWidth: 48,
    textAlign: 'center',
  },
  servingDropdownBtn: {
    maxWidth: 110,
    borderWidth: 1,
    borderRadius: borderRadius.sm,
    paddingHorizontal: 6,
    paddingVertical: 2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 24,
  },
  servingDropdownText: { fontSize: 11, flex: 1 },
  servingOptionsList: {
    borderRadius: borderRadius.sm,
    overflow: 'hidden',
    marginTop: 2,
    borderWidth: 1,
  },
  servingOptionItem: {
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  servingOptionText: { fontSize: 12 },
  editActionBtn: { padding: 4 },
  editActionText: { fontSize: 16, fontWeight: '700' },

  macroPcfRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', marginTop: 2 },

  mealMacroRow: {
    flexDirection: 'row',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
    flexWrap: 'wrap',
  },

  bottomSpacer: { height: 40 },

  // Dish title row
  dishTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.xs,
    gap: spacing.sm,
  },
  dishTitleText: {
    fontSize: 13,
    fontStyle: 'italic',
    flex: 1,
  },
  recipeDotsBtn: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
  },
  recipeDotsText: {
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: 2,
  },

});
