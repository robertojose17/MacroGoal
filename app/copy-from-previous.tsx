import { knownNonnegative } from '@/utils/savedMealDraftContract';
import { getAppLocale } from '@/lib/localization';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, Platform, Alert, ActivityIndicator } from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { colors, spacing, borderRadius, typography } from '@/styles/commonStyles';
import { useColorScheme } from '@/hooks/useColorScheme';
import { IconSymbol } from '@/components/IconSymbol';
import { supabase } from '@/lib/supabase/client';
import { toLocalDateString } from '@/utils/dateUtils';
import { formatFoodRowServing } from '@/utils/servingDisplay';
import FoodItemRow from '@/components/FoodItemRow';

type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack';

interface FoodEntry {
  id: string;
  meal_id: string;
  meal_type: MealType;
  food_id: string;
  food_item_id: string | null;
  food_name: string | null;
  food_brand: string | null;
  quantity: number;
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
  fiber: number;
  serving_description: string | null;
  grams: number | null;
  logged_at: string | null;
  created_at: string | null;
  foods: {
    id: string;
    name: string;
    brand: string | null;
    calories: number;
    protein: number;
    carbs: number;
    fats: number;
    fiber: number;
  } | null;
  food_items: {
    name: string;
    brand: string | null;
  } | null;
}

interface HourGroup {
  hour: number;
  label: string;
  entries: FoodEntry[];
}

interface DateWithData {
  date: string;
  totalCalories: number;
  itemCount: number;
}

function getEntryTimestamp(entry: FoodEntry): string | null {
  return entry.logged_at ?? entry.created_at ?? null;
}

function formatHourLabel(hour: number): string {
  const date = new Date();
  date.setHours(hour, 0, 0, 0);
  return date.toLocaleTimeString(getAppLocale(), { hour: 'numeric', minute: '2-digit' });
}

function groupEntriesByHour(entries: FoodEntry[]): HourGroup[] {
  const hourMap = new Map<number, FoodEntry[]>();

  entries.forEach(entry => {
    const ts = getEntryTimestamp(entry);
    let hour = 0;
    if (ts) {
      const d = new Date(ts);
      hour = d.getHours();
    }
    const existing = hourMap.get(hour) ?? [];
    existing.push(entry);
    hourMap.set(hour, existing);
  });

  return Array.from(hourMap.entries())
    .sort(([a], [b]) => a - b)
    .map(([hour, groupEntries]) => ({
      hour,
      label: formatHourLabel(hour),
      entries: groupEntries.slice().sort((a, b) => {
        const ta = getEntryTimestamp(a);
        const tb = getEntryTimestamp(b);
        if (!ta && !tb) return 0;
        if (!ta) return 1;
        if (!tb) return -1;
        return ta.localeCompare(tb);
      }),
    }));
}

export default function CopyFromPreviousScreen() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const { t } = useTranslation();
  const formatDisplayDate = (date: string) => {
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(today.getDate() - 1);
    if (date === toLocalDateString(today)) return t('common.today');
    if (date === toLocalDateString(yesterday)) return t('localization.screens.yesterday');
    return new Date(date + 'T00:00:00').toLocaleDateString(getAppLocale(), { weekday: 'short', month: 'short', day: 'numeric' });
  };


  const targetDate = (params.date as string) || toLocalDateString();
  const targetMealType = params.meal as MealType;

  const [loading, setLoading] = useState(true);
  const [copying, setCopying] = useState(false);
  const [copyUncertain, setCopyUncertain] = useState(false);
  const copyAttempt = useRef(false);
  const openDiary = () => router.dismissTo('/(tabs)/(home)/');
  const [datesWithData, setDatesWithData] = useState<DateWithData[]>([]);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [hourGroups, setHourGroups] = useState<HourGroup[]>([]);
  const [selectedEntries, setSelectedEntries] = useState<Set<string>>(new Set());

  const loadDatesWithData = useCallback(async () => {
    try {
      setLoading(true);
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        Alert.alert(t('common.error'), t('common.loggedIn'));
        router.back();
        return;
      }

      // Get dates with meal data from the last 30 days (excluding target date)
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
      const thirtyDaysAgoString = toLocalDateString(thirtyDaysAgo);

      const { data: mealsData, error } = await supabase
        .from('meals')
        .select(`
          id,
          date,
          meal_items (
            id,
            calories
          )
        `)
        .eq('user_id', user.id)
        .gte('date', thirtyDaysAgoString)
        .lt('date', targetDate)
        .order('date', { ascending: false });

      if (error) {
        console.error('[CopyFromPrevious] Error loading dates:', error);
        Alert.alert(t('common.error'), t('copyFromPrevious.failedToLoadDates'));
        return;
      }

      // Group by date and calculate totals
      const dateMap = new Map<string, { totalCalories: number; itemCount: number }>();
      
      if (mealsData) {
        mealsData.forEach((meal: any) => {
          const existing = dateMap.get(meal.date) || { totalCalories: 0, itemCount: 0 };
          const mealCalories = meal.meal_items?.reduce((sum: number, item: any) => sum + (item.calories || 0), 0) || 0;
          const mealItemCount = meal.meal_items?.length || 0;
          
          dateMap.set(meal.date, {
            totalCalories: existing.totalCalories + mealCalories,
            itemCount: existing.itemCount + mealItemCount,
          });
        });
      }

      // Convert to array and format
      const dates: DateWithData[] = Array.from(dateMap.entries())
        .map(([date, data]) => {
          return {
            date,
            totalCalories: data.totalCalories,
            itemCount: data.itemCount,
          };
        })
        .filter(d => d.itemCount > 0)
        .sort((a, b) => b.date.localeCompare(a.date));

      setDatesWithData(dates);
      console.log('[CopyFromPrevious] Loaded', dates.length, 'dates with data');
    } catch (error) {
      console.error('[CopyFromPrevious] Error in loadDatesWithData:', error);
      Alert.alert(t('common.error'), t('common.unexpectedError'));
    } finally {
      setLoading(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router, targetDate]);

  const loadMealsForDate = useCallback(async (date: string) => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      console.log('[CopyFromPrevious] Loading meals for date:', date);

      const { data: mealsData, error } = await supabase
        .from('meals')
        .select(`
          id,
          meal_type,
          meal_items (
            id,
            meal_id,
            food_id,
            food_item_id,
            food_name,
            food_brand,
            quantity,
            calories,
            protein,
            carbs,
            fats,
            fiber,
            serving_description,
            grams,
            logged_at,
            created_at,
            foods (
              id,
              name,
              brand,
              calories,
              protein,
              carbs,
              fats,
              fiber
            ),
            food_items!meal_items_food_item_id_fkey (
              name,
              brand
            )
          )
        `)
        .eq('user_id', user.id)
        .eq('date', date);

      if (error) {
        console.error('[CopyFromPrevious] Error loading meals:', error);
        Alert.alert(t('common.error'), t('copyFromPrevious.failedToLoadMeals'));
        return;
      }

      // Collect all entries across all meals, preserving meal_type on each entry
      const allEntries: FoodEntry[] = [];

      if (mealsData) {
        mealsData.forEach((meal: any) => {
          if (meal.meal_items) {
            meal.meal_items.forEach((item: any) => {
              allEntries.push({ ...item, meal_type: meal.meal_type as MealType });
            });
          }
        });
      }

      const groups = groupEntriesByHour(allEntries);
      setHourGroups(groups);
      setSelectedEntries(new Set());
      console.log('[CopyFromPrevious] Loaded hour groups:', groups.map(g => `${g.label}: ${g.entries.length}`));
    } catch (error) {
      console.error('[CopyFromPrevious] Error in loadMealsForDate:', error);
      Alert.alert(t('common.error'), t('common.unexpectedError'));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    loadDatesWithData();
  }, [loadDatesWithData]);

  useEffect(() => {
    if (selectedDate) {
      loadMealsForDate(selectedDate);
    }
  }, [selectedDate, loadMealsForDate]);

  const handleDateSelect = (date: string) => {
    setSelectedDate(date);
  };

  const handleHourGroupToggle = (hour: number) => {
    const group = hourGroups.find(g => g.hour === hour);
    if (!group) return;

    console.log('[CopyFromPrevious] Hour group toggled:', group.label);
    const newSelectedEntries = new Set(selectedEntries);
    const allSelected = group.entries.every(entry => selectedEntries.has(entry.id));

    if (allSelected) {
      group.entries.forEach(entry => newSelectedEntries.delete(entry.id));
    } else {
      group.entries.forEach(entry => newSelectedEntries.add(entry.id));
    }

    setSelectedEntries(newSelectedEntries);
  };

  const handleEntryToggle = (entryId: string) => {
    const newSelectedEntries = new Set(selectedEntries);
    if (newSelectedEntries.has(entryId)) {
      newSelectedEntries.delete(entryId);
    } else {
      newSelectedEntries.add(entryId);
    }
    setSelectedEntries(newSelectedEntries);
  };

  const handleCopy = async () => {
    if (copyAttempt.current || copyUncertain) return;
    if (selectedEntries.size === 0) {
      Alert.alert(t('copyFromPrevious.noSelection'), t('copyFromPrevious.noSelectionMessage'));
      return;
    }

    copyAttempt.current = true;
    let writeAttempted = false;
    let completed = false;
    try {
      setCopying(true);
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        Alert.alert(t('common.error'), t('common.loggedIn'));
        return;
      }

      console.log('[CopyFromPrevious] Copying', selectedEntries.size, 'entries to', targetDate);

      // Collect all selected entries from hour groups (each entry carries its meal_type)
      const entriesByMealType: Record<MealType, FoodEntry[]> = {
        breakfast: [],
        lunch: [],
        dinner: [],
        snack: [],
      };

      hourGroups.forEach(group => {
        group.entries.forEach(entry => {
          if (selectedEntries.has(entry.id)) {
            entriesByMealType[entry.meal_type].push(entry);
          }
        });
      });

      const selected = Object.values(entriesByMealType).flat();
      if (selected.length !== selectedEntries.size || !selected.every(entry => [entry.quantity, entry.calories, entry.protein, entry.carbs, entry.fats, entry.fiber].every(knownNonnegative) && entry.quantity > 0)) throw new Error('Some selected foods have unknown nutrition or quantity. Nothing was copied.');
      // For each meal type, log each entry via RPC
      for (const mealType of Object.keys(entriesByMealType) as MealType[]) {
        const entries = entriesByMealType[mealType];
        if (entries.length === 0) continue;

        console.log('[CopyFromPrevious] Processing', entries.length, 'entries for', mealType);

        for (const entry of entries) {
          console.log('[CopyFromPrevious] Calling log_food RPC for entry:', entry.foods?.name, 'mealType:', mealType);
          const current = await supabase.auth.getUser();
          if (current.error || current.data.user?.id !== user.id) throw new Error('Account changed. Review already copied items before continuing.');
          writeAttempted = true;
          const { data: receipt, error: rpcError } = await supabase.rpc('log_food', {
            p_user_id: user.id,
            p_date: targetDate,
            p_meal_type: mealType,
            p_food_id: entry.food_id || undefined,
            p_food_item_id: entry.food_item_id ?? undefined,
            p_food_name: entry.food_name?.trim() || entry.food_items?.name || entry.foods?.name || undefined,
            p_food_brand: entry.food_brand?.trim() || entry.food_items?.brand || entry.foods?.brand || undefined,
            p_quantity: entry.quantity,
            p_calories: entry.calories,
            p_protein: entry.protein,
            p_carbs: entry.carbs,
            p_fats: entry.fats,
            p_fiber: entry.fiber,
            p_serving_description: entry.serving_description ?? undefined,
            p_grams: entry.grams ?? undefined,
            p_logged_at: new Date().toISOString(),
          });

          if (rpcError) {
            console.error('[CopyFromPrevious] log_food RPC error for entry:', entry.foods?.name, rpcError);
            throw rpcError;
          }

          if (!receipt || typeof receipt !== 'object' || !('meal_item_id' in receipt) ||
              typeof receipt.meal_item_id !== 'string' || !receipt.meal_item_id) {
            throw new Error('Copy write receipt missing');
          }
          console.log('[CopyFromPrevious] log_food RPC completed');
        }

        console.log('[CopyFromPrevious] Logged', entries.length, 'items for', mealType);
      }

      console.log('[CopyFromPrevious] Copy completed successfully!');
      completed = true;
      if (Platform.OS === 'web') {
        openDiary();
        return;
      }
      const itemCount = selectedEntries.size;
      const itemWord = itemCount === 1 ? t('home.item') : t('home.items');
      const destLabel = targetDate === toLocalDateString() ? t('common.today') : targetDate;
      Alert.alert(
        t('common.success'),
        t('copyFromPrevious.copiedMessage', { count: itemCount, item: itemWord, date: destLabel }),
        [
          {
            text: t('common.ok'),
            onPress: () => {
              // Navigate back to diary
              openDiary();
            },
          },
        ]
      );
    } catch (error) {
      console.error('[CopyFromPrevious] Error copying entries:', error);
      if (writeAttempted) setCopyUncertain(true);
      else Alert.alert(t('common.error'), t('copyFromPrevious.failedToCopy'));
    } finally {
      if (!writeAttempted && !completed) copyAttempt.current = false;
      setCopying(false);
    }
  };

  const getSelectedCount = () => selectedEntries.size;

  const isHourGroupFullySelected = (hour: number): boolean => {
    const group = hourGroups.find(g => g.hour === hour);
    if (!group || group.entries.length === 0) return false;
    return group.entries.every(entry => selectedEntries.has(entry.id));
  };

  const isHourGroupPartiallySelected = (hour: number): boolean => {
    const group = hourGroups.find(g => g.hour === hour);
    if (!group || group.entries.length === 0) return false;
    const selectedCount = group.entries.filter(entry => selectedEntries.has(entry.id)).length;
    return selectedCount > 0 && selectedCount < group.entries.length;
  };

  if (loading) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: isDark ? colors.backgroundDark : colors.background }]} edges={['top']}>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={[styles.loadingText, { color: isDark ? colors.textDark : colors.text }]}>
            {t('copyFromPrevious.loadingDates')}
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: isDark ? colors.backgroundDark : colors.background }]} edges={['top']}>
      {/* Header */}
      <View style={[styles.header, { backgroundColor: isDark ? colors.backgroundDark : colors.background }]}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
          <IconSymbol
            ios_icon_name="chevron.left"
            android_material_icon_name="arrow-back"
            size={24}
            color={isDark ? colors.textDark : colors.text}
          />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: isDark ? colors.textDark : colors.text }]}>
          {t('copyFromPrevious.screenTitle')}
        </Text>
        <View style={{ width: 24 }} />
      </View>

      {!selectedDate ? (
        // Date Selection View
        <ScrollView 
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          <Text style={[styles.sectionTitle, { color: isDark ? colors.textDark : colors.text }]}>
            {t('copyFromPrevious.selectADate')}
          </Text>
          <Text style={[styles.sectionSubtitle, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
            {t('copyFromPrevious.selectDateSubtitle')}
          </Text>

          {datesWithData.length === 0 ? (
            <View style={styles.emptyState}>
              <IconSymbol
                ios_icon_name="calendar"
                android_material_icon_name="event"
                size={64}
                color={isDark ? colors.textSecondaryDark : colors.textSecondary}
              />
              <Text style={[styles.emptyText, { color: isDark ? colors.textDark : colors.text }]}>
                {t('copyFromPrevious.noPreviousDates')}
              </Text>
              <Text style={[styles.emptySubtext, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
                {t('copyFromPrevious.startLoggingToUse')}
              </Text>
            </View>
          ) : (
            datesWithData.map((dateData) => (
              <TouchableOpacity
                key={dateData.date}
                style={[
                  styles.dateCard,
                  { backgroundColor: isDark ? colors.cardDark : colors.card }
                ]}
                onPress={() => handleDateSelect(dateData.date)}
                activeOpacity={0.7}
              >
                <View style={styles.dateCardLeft}>
                  <Text style={[styles.dateCardTitle, { color: isDark ? colors.textDark : colors.text }]}>
                    {formatDisplayDate(dateData.date)}
                  </Text>
                  <Text style={[styles.dateCardSubtitle, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
                    {t('localization.completion.itemCount', { count: dateData.itemCount })} • {Math.round(dateData.totalCalories)} kcal
                  </Text>
                </View>
                <IconSymbol
                  ios_icon_name="chevron.right"
                  android_material_icon_name="chevron-right"
                  size={20}
                  color={isDark ? colors.textSecondaryDark : colors.textSecondary}
                />
              </TouchableOpacity>
            ))
          )}

          <View style={styles.bottomSpacer} />
        </ScrollView>
      ) : (
        // Meal Selection View
        <React.Fragment>
          <ScrollView 
            style={styles.scrollView}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            {/* Selected Date Header */}
            <TouchableOpacity
              style={[
                styles.selectedDateCard,
                { backgroundColor: isDark ? colors.cardDark : colors.card }
              ]}
              onPress={() => setSelectedDate(null)}
              activeOpacity={0.7}
            >
              <View style={styles.selectedDateLeft}>
                <Text style={[styles.selectedDateLabel, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
                  {t('copyFromPrevious.copyingFrom')}
                </Text>
                <Text style={[styles.selectedDateTitle, { color: isDark ? colors.textDark : colors.text }]}>
                  {selectedDate ? formatDisplayDate(selectedDate) : ''}
                </Text>
              </View>
              <View style={styles.selectedDateRight}>
                <Text style={[styles.changeText, { color: colors.primary }]}>
                  {t('copyFromPrevious.change')}
                </Text>
                <IconSymbol
                  ios_icon_name="chevron.right"
                  android_material_icon_name="chevron-right"
                  size={16}
                  color={colors.primary}
                />
              </View>
            </TouchableOpacity>

            <Text style={[styles.sectionTitle, { color: isDark ? colors.textDark : colors.text }]}>
              {t('copyFromPrevious.selectFoodsToCopy')}
            </Text>
            <Text style={[styles.sectionSubtitle, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
              {t('copyFromPrevious.selectFoodsSubtitle')}
            </Text>

            {hourGroups.length === 0 ? (
              <View style={styles.emptyState}>
                <Text style={[styles.emptyText, { color: isDark ? colors.textDark : colors.text }]}>
                  {t('copyFromPrevious.noPreviousData')}
                </Text>
              </View>
            ) : (
              hourGroups.map((group) => {
                const fullySelected = isHourGroupFullySelected(group.hour);
                const partiallySelected = isHourGroupPartiallySelected(group.hour);

                return (
                  <View
                    key={group.hour}
                    style={[
                      styles.mealCard,
                      { backgroundColor: isDark ? colors.cardDark : colors.card }
                    ]}
                  >
                    {/* Hour Header with Checkbox */}
                    <TouchableOpacity
                      style={styles.mealHeader}
                      onPress={() => handleHourGroupToggle(group.hour)}
                      activeOpacity={0.7}
                    >
                      <View style={styles.mealHeaderLeft}>
                        <View style={[
                          styles.checkbox,
                          { borderColor: isDark ? colors.borderDark : colors.border },
                          (fullySelected || partiallySelected) && { backgroundColor: colors.primary, borderColor: colors.primary }
                        ]}>
                          {fullySelected && (
                            <IconSymbol
                              ios_icon_name="checkmark"
                              android_material_icon_name="check"
                              size={16}
                              color="#FFFFFF"
                            />
                          )}
                          {partiallySelected && (
                            <View style={styles.partialCheckbox} />
                          )}
                        </View>
                        <View>
                          <Text style={[styles.mealTitle, { color: isDark ? colors.textDark : colors.text }]}>
                            {formatHourLabel(group.hour)}
                          </Text>
                          <Text style={[styles.mealSubtitle, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
                            {t('localization.completion.itemCount', { count: group.entries.length })}
                          </Text>
                        </View>
                      </View>
                      <Text style={[styles.selectAllText, { color: colors.primary }]}>
                        {fullySelected ? t('copyFromPrevious.deselectAll') : t('copyFromPrevious.selectAll')}
                      </Text>
                    </TouchableOpacity>

                    {/* Food Items */}
                    <View style={styles.foodList}>
                      {group.entries.map((entry, entryIndex) => {
                        const isSelected = selectedEntries.has(entry.id);
                        const servingText = formatFoodRowServing(entry.serving_description, entry.quantity ?? 1, entry.grams ?? undefined);
                        const entryName = entry.food_items?.name ?? entry.foods?.name ?? entry.food_name ?? 'Unknown';
                        const entryBrand = entry.food_items?.brand ?? entry.foods?.brand ?? entry.food_brand ?? undefined;

                        return (
                          <View
                            key={entry.id}
                            style={[
                              styles.foodItem,
                              entryIndex < group.entries.length - 1 && styles.foodItemBorder,
                              { flexDirection: 'row', alignItems: 'center' },
                            ]}
                          >
                            <TouchableOpacity
                              onPress={() => {
                                console.log('[CopyFromPrevious] Entry toggled:', entryName, 'selected:', !isSelected);
                                handleEntryToggle(entry.id);
                              }}
                              activeOpacity={0.7}
                              style={{ paddingRight: 8 }}
                            >
                              <View style={[
                                styles.checkbox,
                                styles.checkboxSmall,
                                { borderColor: isDark ? colors.borderDark : colors.border },
                                isSelected && { backgroundColor: colors.primary, borderColor: colors.primary }
                              ]}>
                                {isSelected && (
                                  <IconSymbol
                                    ios_icon_name="checkmark"
                                    android_material_icon_name="check"
                                    size={14}
                                    color="#FFFFFF"
                                  />
                                )}
                              </View>
                            </TouchableOpacity>
                            <View style={{ flex: 1 }}>
                              <FoodItemRow
                                name={entryName}
                                brand={entryBrand}
                                calories={entry.calories}
                                protein={entry.protein || 0}
                                carbs={entry.carbs || 0}
                                fats={entry.fats || 0}
                                servingText={servingText}
                                onPress={() => {
                                  console.log('[CopyFromPrevious] Entry toggled:', entryName, 'selected:', !isSelected);
                                  handleEntryToggle(entry.id);
                                }}
                                isDark={isDark}
                              />
                            </View>
                          </View>
                        );
                      })}
                    </View>
                  </View>
                );
              })
            )}

            <View style={styles.bottomSpacer} />
          </ScrollView>

          {/* Copy Button */}
          {copyUncertain && (
            <View accessibilityRole="alert" style={{ padding: 16, gap: 12 }}>
              <Text style={{ color: isDark ? colors.textDark : colors.text }}>
                {getAppLocale().startsWith('es')
                  ? 'No pudimos verificar si se copiaron todos los alimentos. Revisa el diario antes de volver a copiar.'
                  : 'We could not verify that all foods were copied. Check your diary before copying again.'}
              </Text>
              <TouchableOpacity accessibilityRole="button" onPress={openDiary}>
                <Text style={{ color: colors.primary }}>{getAppLocale().startsWith('es') ? 'Abrir diario' : 'Open diary'}</Text>
              </TouchableOpacity>
            </View>
          )}
          {!copyUncertain && getSelectedCount() > 0 && (
            <View style={[styles.copyButtonContainer, { backgroundColor: isDark ? colors.backgroundDark : colors.background }]}>
              <TouchableOpacity
                style={[
                  styles.copyButton,
                  { backgroundColor: colors.primary },
                  copying && { opacity: 0.7 }
                ]}
                onPress={handleCopy}
                disabled={copying}
                activeOpacity={0.7}
              >
                {copying ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <React.Fragment>
                    <Text style={styles.copyButtonText}>
                      {t('copyFromPrevious.copyCount', { count: getSelectedCount(), item: getSelectedCount() === 1 ? t('home.item') : t('home.items') })}
                    </Text>
                    <Text style={styles.copyButtonSubtext}>
                      {t('copyFromPrevious.copyTo', { date: targetDate === toLocalDateString() ? t('common.today') : targetDate })}
                    </Text>
                  </React.Fragment>
                )}
              </TouchableOpacity>
            </View>
          )}
        </React.Fragment>
      )}
    </SafeAreaView>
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
    gap: spacing.md,
  },
  loadingText: {
    ...typography.body,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingTop: Platform.OS === 'android' ? spacing.lg : 0,
    paddingBottom: spacing.md,
  },
  backButton: {
    padding: spacing.xs,
  },
  headerTitle: {
    ...typography.h3,
    fontSize: 18,
    flex: 1,
    textAlign: 'center',
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
  },
  sectionTitle: {
    ...typography.h2,
    fontSize: 24,
    marginBottom: spacing.xs,
  },
  sectionSubtitle: {
    ...typography.body,
    fontSize: 15,
    marginBottom: spacing.lg,
  },
  dateCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: spacing.lg,
    borderRadius: borderRadius.lg,
    marginBottom: spacing.sm,
    boxShadow: '0px 2px 6px rgba(0, 0, 0, 0.08)',
    elevation: 2,
  },
  dateCardLeft: {
    flex: 1,
  },
  dateCardTitle: {
    ...typography.bodyBold,
    fontSize: 18,
    marginBottom: 4,
  },
  dateCardSubtitle: {
    ...typography.caption,
    fontSize: 14,
  },
  selectedDateCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: spacing.md,
    borderRadius: borderRadius.md,
    marginBottom: spacing.lg,
    boxShadow: '0px 1px 4px rgba(0, 0, 0, 0.08)',
    elevation: 1,
  },
  selectedDateLeft: {
    flex: 1,
  },
  selectedDateLabel: {
    ...typography.caption,
    fontSize: 12,
    marginBottom: 2,
  },
  selectedDateTitle: {
    ...typography.bodyBold,
    fontSize: 16,
  },
  selectedDateRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  changeText: {
    ...typography.bodyBold,
    fontSize: 14,
  },
  mealCard: {
    borderRadius: borderRadius.lg,
    marginBottom: spacing.md,
    boxShadow: '0px 2px 6px rgba(0, 0, 0, 0.08)',
    elevation: 2,
    overflow: 'hidden',
  },
  mealHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(0, 0, 0, 0.05)',
  },
  mealHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    flex: 1,
  },
  mealTitle: {
    ...typography.bodyBold,
    fontSize: 17,
    marginBottom: 2,
  },
  mealSubtitle: {
    ...typography.caption,
    fontSize: 13,
  },
  selectAllText: {
    ...typography.bodyBold,
    fontSize: 14,
  },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: borderRadius.sm,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxSmall: {
    width: 20,
    height: 20,
  },
  partialCheckbox: {
    width: 12,
    height: 12,
    borderRadius: 2,
    backgroundColor: '#FFFFFF',
  },
  foodList: {
    padding: spacing.md,
  },
  foodItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm,
  },
  foodItemBorder: {
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(0, 0, 0, 0.05)',
  },
  foodInfo: {
    flex: 1,
  },
  foodName: {
    ...typography.bodyBold,
    fontSize: 15,
    marginBottom: 2,
  },
  foodBrand: {
    ...typography.caption,
    fontSize: 12,
    marginBottom: 2,
  },
  foodDetails: {
    ...typography.caption,
    fontSize: 12,
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.xxl * 2,
    gap: spacing.md,
  },
  emptyText: {
    ...typography.bodyBold,
    fontSize: 16,
    textAlign: 'center',
  },
  emptySubtext: {
    ...typography.body,
    fontSize: 14,
    textAlign: 'center',
    paddingHorizontal: spacing.xl,
  },
  copyButtonContainer: {
    padding: spacing.md,
    borderTopWidth: 1,
    borderTopColor: 'rgba(0, 0, 0, 0.1)',
  },
  copyButton: {
    borderRadius: borderRadius.lg,
    paddingVertical: spacing.md + spacing.xs,
    alignItems: 'center',
    justifyContent: 'center',
  },
  copyButtonText: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 2,
  },
  copyButtonSubtext: {
    color: '#FFFFFF',
    fontSize: 13,
    opacity: 0.9,
  },
  bottomSpacer: {
    height: 100,
  },
});
