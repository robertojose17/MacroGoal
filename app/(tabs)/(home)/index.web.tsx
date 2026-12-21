import {OnboardingEntry} from '@/features/onboarding/entryContext';
import {mayOpenTabs} from '@/features/onboarding/entryGate';
import { getAppLocale } from '@/lib/localization';

import React, { useState, useCallback, useEffect, useRef } from 'react';
import { readActiveGoal, type ActiveGoal } from '@/utils/activeGoal';
import { subscribeGoalChanged } from '@/utils/goalChangeEvents';
import { createFoodsReadScope, foodsMacroPercentage } from '@/utils/foodsReadScope';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, RefreshControl, Alert, Platform } from 'react-native';
import { useRouter, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, spacing, borderRadius, typography } from '@/styles/commonStyles';
import { useColorScheme } from '@/hooks/useColorScheme';
import ProgressCircle from '@/components/ProgressCircle';
import { IconSymbol } from '@/components/IconSymbol';
import { supabase } from '@/lib/supabase/client';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { clearCoachPrivateMealDetails } from '@/utils/coachPrivateMealDetails';
import { formatServing } from '@/utils/servingFormat';
import { formatFoodRowServing } from '@/utils/servingDisplay';
import { calcMacros } from '@/utils/macros';

type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack';

interface FoodItem {
  id: string;
  quantity: number;
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
  fiber: number;
  serving_description: string | null;
  grams: number | null;
  food_item_id?: string | null;
  food_name?: string | null;
  food_brand?: string | null;
  name?: string;
  brand?: string;
  food_items?: {
    id: string;
    name: string;
    brand: string | null;
    calories: number;
    protein: number;
    carbs: number;
    fat: number;
    fiber: number;
    serving_size: number;
    macros_per: string | null;
  } | null;
}

interface MealData {
  type: MealType;
  label: string;
  items: FoodItem[];
  totalCalories: number;
}

const formatDateForStorage = (date: Date): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const getServingDisplayText = (item: FoodItem): string => {
  return formatFoodRowServing(item.serving_description, item.quantity ?? 1, item.grams ?? undefined);
};

export default function HomeScreen() {
  const router = useRouter();
  const {tab}=useLocalSearchParams<{tab?:string}>();
  const planningEntry=React.useContext(OnboardingEntry);
  const planningOwner=mayOpenTabs(planningEntry.owner,planningEntry.gate)?planningEntry.owner:null;
  const [savedPlans,setSavedPlans]=useState<{owner:string;plans:{id:string;name:string}[];failed:boolean}|null>(null);
  useFocusEffect(useCallback(()=>{
    if(tab!=='planning'||!planningOwner)return;
    let active=true;
    setSavedPlans(null);
    void (async()=>{
      try {
        const before=await supabase.auth.getUser();
        if(!active||before.error||before.data.user?.id!==planningOwner)return;
        const {data,error}=await supabase.from('meal_plans').select('id,name').eq('user_id',planningOwner).order('created_at',{ascending:false}).limit(50);
        const after=await supabase.auth.getUser();
        if(!active||after.error||after.data.user?.id!==planningOwner)return;
        if(error)throw error;
        setSavedPlans({owner:planningOwner,plans:data??[],failed:false});
      }catch{if(active)setSavedPlans({owner:planningOwner,plans:[],failed:true});}
    })();
    return ()=>{active=false;};
  },[tab,planningOwner]));

  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const { t, i18n } = useTranslation();

  const [goal, setGoal] = useState<ActiveGoal | null>(null);
  const readScope = useRef(createFoodsReadScope()).current;
  const [meals, setMeals] = useState<MealData[]>([
    { type: 'breakfast', label: 'Breakfast', items: [], totalCalories: 0 },
    { type: 'lunch', label: 'Lunch', items: [], totalCalories: 0 },
    { type: 'dinner', label: 'Dinner', items: [], totalCalories: 0 },
    { type: 'snack', label: 'Snacks', items: [], totalCalories: 0 },
  ]);
  // Note: meal labels are set from static initializer; they are overridden in JSX via t()
  const [totalCalories, setTotalCalories] = useState(0);
  const [totalMacros, setTotalMacros] = useState({ protein: 0, carbs: 0, fats: 0, fiber: 0 });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    const revision = readScope.begin();
    if (revision === null) return;
    try {
      setLoading(true);
      setError(null);
      setGoal(null);

      const { data: { user }, error: userError } = await supabase.auth.getUser();

      if (!readScope.current(revision)) return;
      if (userError) {
        console.error('[Home Web] Error getting user:', userError);
        setError('localization.screens.homeAuthFailed');
        setLoading(false);
        return;
      }

      if (!user) {
        console.log('[Home Web] No user found');
        setError('home.noUserSession');
        setLoading(false);
        return;
      }

      if (!readScope.bind(revision, user.id)) return;
      // Same authenticated accepted-goal reader used by native Foods. No invented targets.
      const goalData = await readActiveGoal(user.id).catch(() => null);
      if (!readScope.current(revision, user.id)) return;

      const dateString = formatDateForStorage(selectedDate);
      console.log('[Home Web] Loading meals for date:', dateString);

      const { data: mealsData, error: mealsError } = await supabase
        .from('meals')
        .select(`
          id,
          meal_type,
          date,
          meal_items (
            id,
            food_id,
            food_item_id,
            quantity,
            calories,
            protein,
            carbs,
            fats,
            fiber,
            serving_description,
            grams,
            food_name,
            food_brand,
            food_items!meal_items_food_item_id_fkey (
              id,
              name,
              brand,
              calories,
              protein,
              carbs,
              fat,
              fiber,
              serving_size,
              macros_per
            )
          )
        `)
        .eq('user_id', user.id)
        .eq('date', dateString);

      const verifiedOwner = await supabase.auth.getUser();
      if (!readScope.current(revision, user.id)) return;
      if (verifiedOwner.error || verifiedOwner.data.user?.id !== user.id) throw new Error('account_changed');
      setGoal(goalData);

      if (mealsError) {
        console.error('[Home Web] Error loading meals:', mealsError);
        setError('localization.screens.homeLoadFailed');
      } else {
        console.log('[Home Web] Meals loaded for', dateString, ':', mealsData?.length || 0, 'meals');

        const mealsByType: Record<MealType, FoodItem[]> = {
          breakfast: [],
          lunch: [],
          dinner: [],
          snack: [],
        };

        let totalCals = 0;
        let totalP = 0;
        let totalC = 0;
        let totalF = 0;
        let totalFib = 0;

        if (mealsData && mealsData.length > 0) {
          mealsData.forEach((meal: any) => {
            if (meal.meal_items) {
              meal.meal_items.forEach((item: any) => {
                const fi = item.food_items;
                const grams = item.grams ?? 0;
                const rawMacros = fi ? calcMacros(fi, grams) : null;
                const macros = rawMacros
                  ? { calories: rawMacros.calories, protein: rawMacros.protein, carbs: rawMacros.carbs, fats: rawMacros.fat, fiber: rawMacros.fiber }
                  : { calories: item.calories ?? 0, protein: item.protein ?? 0, carbs: item.carbs ?? 0, fats: item.fats ?? 0, fiber: item.fiber ?? 0 };
                console.log('[Home Web] calcMacros for item', item.id, ':', macros);
                const enriched = {
                  ...item,
                  ...macros,
                  name: item.food_name ?? item.food_items?.name ?? 'Unknown Food',
                  brand: item.food_brand ?? item.food_items?.brand ?? undefined,
                };
                mealsByType[meal.meal_type as MealType].push(enriched);
                totalCals += macros.calories;
                totalP    += macros.protein;
                totalC    += macros.carbs;
                totalF    += macros.fats;
                totalFib  += macros.fiber;
              });
            }
          });
        }

        const updatedMeals: MealData[] = [
          {
            type: 'breakfast',
            label: 'Breakfast',
            items: [...mealsByType.breakfast],
            totalCalories: mealsByType.breakfast.reduce((sum, item) => sum + (item.calories || 0), 0),
          },
          {
            type: 'lunch',
            label: 'Lunch',
            items: [...mealsByType.lunch],
            totalCalories: mealsByType.lunch.reduce((sum, item) => sum + (item.calories || 0), 0),
          },
          {
            type: 'dinner',
            label: 'Dinner',
            items: [...mealsByType.dinner],
            totalCalories: mealsByType.dinner.reduce((sum, item) => sum + (item.calories || 0), 0),
          },
          {
            type: 'snack',
            label: 'Snacks',
            items: [...mealsByType.snack],
            totalCalories: mealsByType.snack.reduce((sum, item) => sum + (item.calories || 0), 0),
          },
        ];
        // meal labels are translated in JSX

        setMeals(updatedMeals);
        setTotalCalories(totalCals);
        setTotalMacros({ protein: totalP, carbs: totalC, fats: totalF, fiber: totalFib });
      }
    } catch (err: any) {
      if (!readScope.current(revision)) return;
      setGoal(null);
      console.error('[Home Web] Error in loadData:', err);
      setError('home.unexpectedError');
    } finally {
      if (readScope.current(revision)) { setLoading(false); setRefreshing(false); }
    }
  }, [selectedDate, readScope]);

  useEffect(() => {
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    const clearPrivateView = () => {
      setGoal(null);
      setMeals(previous => previous.map(meal => ({ ...meal, items: [], totalCalories: 0 })));
      setTotalCalories(0); setTotalMacros({ protein: 0, carbs: 0, fats: 0, fiber: 0 });
    };
    const changed = subscribeGoalChanged(owner => {
      if (owner && owner !== readScope.owner()) return;
      readScope.invalidate(); setGoal(null);
      if (readScope.focused()) void loadData();
    });
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      const next = session?.user.id ?? null;
      if (next === readScope.owner()) return;
      readScope.account(next); clearPrivateView();
      // Defer outside the auth callback; never await another auth request under its lock.
      if (refreshTimer !== null) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        refreshTimer = null;
        if (readScope.focused()) void loadData();
      }, 0);
    });
    return () => { changed(); data.subscription.unsubscribe(); if (refreshTimer !== null) clearTimeout(refreshTimer); };
  }, [loadData, readScope]);

  useFocusEffect(
    useCallback(() => {
      readScope.focus();
      void loadData();
      return () => { readScope.blur(); };
    }, [loadData, readScope])
  );

  const onRefresh = () => {
    setRefreshing(true);
    loadData();
  };

  const handleAddFood = (mealType: MealType) => {
    console.log('[Home Web] Opening add food for meal:', mealType);
    const dateString = formatDateForStorage(selectedDate);
    router.push(`/add-food?meal=${mealType}&date=${dateString}`);
  };

  const handleEditFood = (item: FoodItem) => {
    console.log('[Home Web] Opening edit food:', item.id);
    const dateString = formatDateForStorage(selectedDate);
    router.push({
      pathname: '/edit-food',
      params: { itemId: item.id, date: dateString },
    });
  };

  const handleDeleteFood = useCallback(async (itemId: string) => {
    console.log('[Home Web] Delete requested for item:', itemId);

    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('No authenticated user found');

      let deletedItem: FoodItem | null = null;

      setMeals(prevMeals => {
        const newMeals = prevMeals.map(meal => {
          const itemToDelete = meal.items.find(i => i.id === itemId);
          if (itemToDelete) deletedItem = itemToDelete;
          const filteredItems = meal.items.filter(i => i.id !== itemId);
          return {
            ...meal,
            items: filteredItems,
            totalCalories: filteredItems.reduce((sum, i) => sum + (i.calories || 0), 0),
          };
        });
        return newMeals;
      });

      if (deletedItem) {
        setTotalCalories(prev => prev - ((deletedItem as FoodItem).calories || 0));
        setTotalMacros(prev => ({
          protein: prev.protein - ((deletedItem as FoodItem).protein || 0),
          carbs: prev.carbs - ((deletedItem as FoodItem).carbs || 0),
          fats: prev.fats - ((deletedItem as FoodItem).fats || 0),
          fiber: prev.fiber - ((deletedItem as FoodItem).fiber || 0),
        }));
      }

      const { error } = await supabase.from('meal_items').delete().eq('id', itemId);

      if (error) {
        console.error('[Home Web] Database delete error:', error);
        throw error;
      }

      console.log('[Home Web] Successfully deleted from database');
      const { data: { user: cacheOwner } } = await supabase.auth.getUser();
      if (cacheOwner) await clearCoachPrivateMealDetails(AsyncStorage, cacheOwner.id, itemId);
    } catch (err: any) {
      console.error('[Home Web] Error in handleDeleteFood:', err);
      Alert.alert(t('localization.screens.deleteFailed'), t('localization.screens.deleteEntryFailed'), [{ text: 'OK' }]);
      loadData();
    }
  }, [loadData, t]);

  const goToPreviousDay = () => {
    console.log('[Home Web] Navigating to previous day');
    const newDate = new Date(selectedDate);
    newDate.setDate(newDate.getDate() - 1);
    setSelectedDate(newDate);
  };

  const goToNextDay = () => {
    console.log('[Home Web] Navigating to next day');
    const newDate = new Date(selectedDate);
    newDate.setDate(newDate.getDate() + 1);
    setSelectedDate(newDate);
  };

  const goToToday = () => {
    console.log('[Home Web] Navigating to today');
    setSelectedDate(new Date());
  };

  const todayDate = new Date();
  const isTodayBool = selectedDate.toDateString() === todayDate.toDateString();

  const todayMidnight = new Date();
  todayMidnight.setHours(0, 0, 0, 0);
  const selectedMidnight = new Date(selectedDate);
  selectedMidnight.setHours(0, 0, 0, 0);
  const isTodayOrFutureBool = selectedMidnight >= todayMidnight;

  const leftArrowDisabled = false;
  const rightArrowDisabled = isTodayOrFutureBool;

  const todayLabel = isTodayBool ? t('common.today') : selectedDate.toLocaleDateString(getAppLocale(), { weekday: 'short' });
  const dateLabel = selectedDate.toLocaleDateString(getAppLocale(), { month: 'short', day: 'numeric', year: 'numeric' });

  if(tab==='planning'){
    const es=/^es/i.test(getAppLocale());
    const scoped=savedPlans?.owner===planningOwner?savedPlans:null;
    const label=isDark?colors.textDark:colors.text;
    return <SafeAreaView style={{flex:1,backgroundColor:isDark?colors.backgroundDark:colors.background}}><ScrollView contentContainerStyle={{padding:24,gap:18}}>
      <Text accessibilityRole="header" style={{fontSize:24,fontWeight:'700',color:isDark?colors.textDark:colors.text}}>{es?'Planificación':'Planning'}</Text>
      <TouchableOpacity accessibilityRole="button" onPress={()=>router.push('/ai-meal-planner')}><Text style={{color:'#08796C'}}>{es?'Generar con IA':'Generate with AI'}</Text></TouchableOpacity>
      <TouchableOpacity accessibilityRole="button" onPress={()=>router.push('/meal-plan-create')}><Text style={{color:'#08796C'}}>{es?'Crear un plan manualmente':'Create a plan manually'}</Text></TouchableOpacity>
      <Text accessibilityRole="header" style={{fontSize:18,fontWeight:'700',color:label}}>{es?'Planes guardados':'Saved plans'}</Text>
      {scoped?.failed?<Text style={{color:label}}>{es?'No se pudieron cargar los planes.':'Could not load saved plans.'}</Text>:scoped?.plans.map(plan=>
        <TouchableOpacity accessibilityRole="button" key={plan.id} onPress={()=>router.push({pathname:'/meal-plan-detail',params:{planId:plan.id}})}>
          <Text style={{color:label}}>{plan.name}</Text>
        </TouchableOpacity>)}
      {scoped&&!scoped.failed&&!scoped.plans.length&&<Text style={{color:label}}>{es?'No tienes planes guardados.':'You have no saved plans.'}</Text>}
      <TouchableOpacity accessibilityRole="button" onPress={()=>router.replace('/(tabs)/(home)')}><Text style={{color:'#08796C'}}>{es?'Volver al diario':'Back to food diary'}</Text></TouchableOpacity>
    </ScrollView></SafeAreaView>;
  }

  if (loading) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: isDark ? colors.backgroundDark : colors.background }]} edges={['top']}>
        <View style={styles.loadingContainer}>
          <Text style={[styles.loadingText, { color: isDark ? colors.textDark : colors.text }]}>
            {t('common.loading')}
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  if (error) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: isDark ? colors.backgroundDark : colors.background }]} edges={['top']}>
        <View style={styles.errorContainer}>
          <IconSymbol
            ios_icon_name="exclamationmark.triangle"
            android_material_icon_name="warning"
            size={48}
            color={colors.error}
          />
          <Text style={[styles.errorText, { color: isDark ? colors.textDark : colors.text }]}>
            {error ? t(error) : null}
          </Text>
          <TouchableOpacity
            style={[styles.retryButton, { backgroundColor: colors.primary }]}
            onPress={() => { console.log('[Home Web] Retry pressed'); loadData(); }}
          >
            <Text style={styles.retryButtonText}>{t('common.retry')}</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }


  return (
    <SafeAreaView style={[styles.container, { backgroundColor: isDark ? colors.backgroundDark : colors.background }]} edges={['top']}>
      <TouchableOpacity accessibilityRole="button" style={{paddingHorizontal:16,paddingVertical:8}}
        onPress={()=>router.push({pathname:'/(tabs)/(home)',params:{tab:'planning'}})}>
        <Text style={{color:'#08796C',fontWeight:'700'}}>{/^es/i.test(getAppLocale())?'Planificación':'Planning'}</Text>
      </TouchableOpacity>
      <ScrollView
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        contentContainerStyle={styles.scrollContent}
      >
        {/* Date Navigation */}
        <View style={[styles.dateNavigation, { backgroundColor: isDark ? colors.cardDark : colors.card }]}>
          <TouchableOpacity
            onPress={goToPreviousDay}
            style={styles.dateButton}
            disabled={leftArrowDisabled}
            activeOpacity={leftArrowDisabled ? 1 : 0.7}
          >
            <IconSymbol
              ios_icon_name="arrow.left"
              android_material_icon_name="arrow-back"
              size={24}
              color={isDark ? colors.textDark : colors.text}
              style={{ opacity: leftArrowDisabled ? 0.4 : 1 }}
            />
          </TouchableOpacity>

          <View style={styles.dateCenter}>
            <Text style={[styles.dateLabel, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
              {todayLabel}
            </Text>
            <Text style={[styles.dateText, { color: isDark ? colors.textDark : colors.text }]}>
              {dateLabel}
            </Text>
          </View>

          <TouchableOpacity
            onPress={goToNextDay}
            style={styles.dateButton}
            disabled={rightArrowDisabled}
            activeOpacity={rightArrowDisabled ? 1 : 0.7}
          >
            <IconSymbol
              ios_icon_name="arrow.right"
              android_material_icon_name="arrow-forward"
              size={24}
              color={isDark ? colors.textDark : colors.text}
              style={{ opacity: rightArrowDisabled ? 0.4 : 1 }}
            />
          </TouchableOpacity>
        </View>

        {!isTodayBool && (
          <TouchableOpacity
            style={[styles.todayButton, { backgroundColor: colors.primary }]}
            onPress={goToToday}
          >
            <Text style={styles.todayButtonText}>{t('home.goToToday')}</Text>
          </TouchableOpacity>
        )}

        {/* Calories Card */}
        <View style={[styles.caloriesCard, { backgroundColor: isDark ? colors.cardDark : colors.card }]}>
          <Text style={[styles.cardTitle, { color: isDark ? colors.textDark : colors.text }]}>
            {t('common.calories')}
          </Text>

          <View style={styles.caloriesContent}>
            {goal ? <ProgressCircle
              current={totalCalories}
              target={goal.daily_calories}
              size={140}
              strokeWidth={12}
              color={colors.calories}
              label="kcal"
            /> : <View accessibilityLiveRegion="polite" style={{ width: 140, gap: 8 }}>
              <Text style={{ color: isDark ? colors.textDark : colors.text }}>{Math.round(totalCalories)} kcal</Text>
              <Text style={{ color: isDark ? colors.textSecondaryDark : colors.textSecondary }}>{i18n.language.startsWith('es') ? 'Sin objetivo verificado' : 'No verified target'}</Text>
            </View>}

            <View style={styles.macroSummaryCompact}>
              <MacroSummaryRowCompact
                label={t('common.protein')}
                eaten={Math.round(totalMacros.protein)}
                goal={goal?.protein_g ?? null}
                color={colors.protein}
                isDark={isDark}
              />
              <MacroSummaryRowCompact
                label={t('common.carbs')}
                eaten={Math.round(totalMacros.carbs)}
                goal={goal?.carbs_g ?? null}
                color={colors.carbs}
                isDark={isDark}
              />
              <MacroSummaryRowCompact
                label={t('common.fats')}
                eaten={Math.round(totalMacros.fats)}
                goal={goal?.fats_g ?? null}
                color={colors.fats}
                isDark={isDark}
              />
              <MacroSummaryRowCompact
                label={t('common.fiber')}
                eaten={Math.round(totalMacros.fiber)}
                goal={goal?.fiber_g ?? null}
                color={colors.fiber}
                isDark={isDark}
              />
            </View>
          </View>
        </View>

        {/* Meal Cards */}
        {meals.map((meal) => (
          <View
            key={meal.type}
            style={[styles.mealCard, { backgroundColor: isDark ? colors.cardDark : colors.card }]}
          >
            <View style={styles.mealHeader}>
              <View>
                <Text style={[styles.mealTitle, { color: isDark ? colors.textDark : colors.text }]}>
                  {meal.type === 'breakfast' ? t('home.breakfast') : meal.type === 'lunch' ? t('home.lunch') : meal.type === 'dinner' ? t('home.dinner') : t('home.snacks')}
                </Text>
                <Text style={[styles.mealCalories, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
                  {Math.round(meal.totalCalories)} kcal
                </Text>
              </View>
              <TouchableOpacity
                style={styles.addMealButton}
                onPress={() => handleAddFood(meal.type)}
              >
                <IconSymbol
                  ios_icon_name="plus.circle.fill"
                  android_material_icon_name="add"
                  size={28}
                  color={colors.info}
                />
              </TouchableOpacity>
            </View>

            {meal.items.length === 0 ? (
              <TouchableOpacity
                style={styles.emptyMeal}
                onPress={() => handleAddFood(meal.type)}
              >
                <Text style={[styles.emptyMealText, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
                  {t('home.tapToAddFood')}
                </Text>
              </TouchableOpacity>
            ) : (
              <View>
                {meal.items.map((item, index) => (
                  <View key={item.id}>
                    {index > 0 && <View style={styles.itemSeparator} />}
                    <View style={styles.foodItemRow}>
                      <TouchableOpacity
                        style={styles.foodItem}
                        onPress={() => handleEditFood(item)}
                        activeOpacity={0.7}
                      >
                        <View style={styles.foodInfo}>
                          <Text style={[styles.foodName, { color: isDark ? colors.textDark : colors.text }]}>
                            {item.name ?? item.food_name ?? item.food_items?.name ?? 'Unknown Food'}
                          </Text>
                          {(item.brand ?? item.food_brand ?? item.food_items?.brand) && (
                            <Text style={[styles.foodBrand, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
                              {item.brand ?? item.food_brand ?? item.food_items?.brand}
                            </Text>
                          )}
                          <Text style={[styles.foodDetails, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
                            {getServingDisplayText(item)}
                          </Text>
                        </View>
                        <View style={styles.foodCalories}>
                          <Text style={[styles.foodCaloriesValue, { color: isDark ? colors.textDark : colors.text }]}>
                            {Math.round(item.calories)}
                          </Text>
                          <Text style={[styles.foodCaloriesLabel, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
                            kcal
                          </Text>
                        </View>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.deleteButton}
                        onPress={() => { console.log('[Home Web] Delete button pressed for item:', item.id); handleDeleteFood(item.id); }}
                        activeOpacity={0.7}
                      >
                        <IconSymbol
                          ios_icon_name="trash"
                          android_material_icon_name="delete"
                          size={18}
                          color={colors.error}
                        />
                      </TouchableOpacity>
                    </View>
                  </View>
                ))}
              </View>
            )}
          </View>
        ))}

        <View style={styles.bottomSpacer} />
      </ScrollView>
    </SafeAreaView>
  );
}

function MacroSummaryRowCompact({ label, eaten, goal, color, isDark }: any) {
  const percentage = foodsMacroPercentage(eaten, goal);
  const percentageStr: `${number}%` = `${percentage ?? 0}%`;

  return (
    <View style={styles.macroSummaryRowCompact}>
      <Text style={[styles.macroSummaryLabelCompact, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
        {label}
      </Text>
      <View style={styles.macroSummaryBarContainer}>
        <View style={[styles.macroSummaryBarBackground, { backgroundColor: isDark ? colors.borderDark : colors.border }]}>
          <View
            style={[
              styles.macroSummaryBarFill,
              { width: percentageStr, backgroundColor: color },
            ]}
          />
        </View>
        <Text style={[styles.macroSummaryProgressCompact, { color: isDark ? colors.textDark : colors.text }]}>
          {eaten}
        </Text>
        <Text style={[styles.macroSummaryProgressCompact, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
          /
        </Text>
        <Text style={[styles.macroSummaryProgressCompact, { color: isDark ? colors.textDark : colors.text }]}>
          {goal === null ? '—' : `${goal}g`}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingText: {
    ...typography.body,
  },
  errorContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  errorText: {
    ...typography.body,
    textAlign: 'center',
    marginTop: spacing.md,
    marginBottom: spacing.lg,
  },
  retryButton: {
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xl,
    borderRadius: borderRadius.md,
  },
  retryButtonText: {
    color: '#FFFFFF',
    fontWeight: '600',
    fontSize: 16,
  },
  scrollContent: {
    paddingHorizontal: spacing.md,
    paddingBottom: 120,
  },
  dateNavigation: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: borderRadius.lg,
    padding: spacing.md,
    marginBottom: spacing.md,
    boxShadow: '0px 2px 8px rgba(0, 0, 0, 0.08)',
  },
  dateButton: {
    padding: spacing.sm,
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dateCenter: {
    alignItems: 'center',
    flex: 1,
  },
  dateLabel: {
    ...typography.caption,
    marginBottom: 2,
  },
  dateText: {
    ...typography.h3,
  },
  todayButton: {
    borderRadius: borderRadius.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  todayButtonText: {
    color: '#FFFFFF',
    fontWeight: '600',
    fontSize: 14,
  },
  caloriesCard: {
    borderRadius: borderRadius.lg,
    padding: spacing.lg,
    marginBottom: spacing.md,
    boxShadow: '0px 2px 8px rgba(0, 0, 0, 0.08)',
  },
  cardTitle: {
    ...typography.h3,
    marginBottom: spacing.md,
  },
  caloriesContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
  },
  macroSummaryCompact: {
    flex: 1,
    gap: spacing.sm,
  },
  macroSummaryRowCompact: {
    gap: 4,
  },
  macroSummaryLabelCompact: {
    fontSize: 12,
    fontWeight: '500',
  },
  macroSummaryBarContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  macroSummaryBarBackground: {
    flex: 1,
    height: 6,
    borderRadius: borderRadius.full,
    overflow: 'hidden',
  },
  macroSummaryBarFill: {
    height: '100%',
    borderRadius: borderRadius.full,
  },
  macroSummaryProgressCompact: {
    fontSize: 11,
    fontWeight: '500',
  },
  mealCard: {
    borderRadius: borderRadius.lg,
    padding: spacing.lg,
    marginBottom: spacing.md,
    boxShadow: '0px 2px 8px rgba(0, 0, 0, 0.08)',
  },
  mealHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  mealTitle: {
    ...typography.h3,
  },
  mealCalories: {
    ...typography.caption,
    marginTop: 2,
  },
  addMealButton: {
    padding: spacing.xs,
  },
  emptyMeal: {
    paddingVertical: spacing.lg,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: borderRadius.md,
    borderStyle: 'dashed',
  },
  emptyMealText: {
    ...typography.body,
  },
  itemSeparator: {
    height: 1,
    backgroundColor: 'rgba(0,0,0,0.05)',
    marginVertical: spacing.xs,
  },
  foodItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  foodItem: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.sm,
  },
  foodInfo: {
    flex: 1,
  },
  foodName: {
    ...typography.bodyBold,
    marginBottom: 2,
  },
  foodBrand: {
    ...typography.caption,
    marginBottom: 2,
  },
  foodDetails: {
    ...typography.caption,
  },
  foodCalories: {
    alignItems: 'flex-end',
  },
  foodCaloriesValue: {
    ...typography.bodyBold,
    fontSize: 18,
  },
  foodCaloriesLabel: {
    ...typography.caption,
  },
  deleteButton: {
    padding: spacing.sm,
    marginLeft: spacing.xs,
  },
  bottomSpacer: {
    height: 40,
  },
});

