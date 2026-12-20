import { exactProIllustration, proGoalFit } from '@/utils/proTemplatePresentation';
import { reviewedPlanningRoute } from '@/utils/reviewedPlanCalendar';
import {getAppLocale} from '@/lib/localization';
import {planningUpgrade,planningAccessFor} from '@/utils/weeklyPremiumAccess';
import { saveCompleteMealPlan, type CompletePlanInput, type CompletePlanItem } from '@/utils/saveCompleteMealPlan';
import { knownNonnegative } from '@/utils/savedMealDraftContract';
import { TEMPLATE_PLAN_CATALOG_SELECT, templatePlanNutrition } from '@/utils/templatePlanNutrition';

import React, { useState, useCallback, useRef } from 'react';
import {
  View,
  Image,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useRouter, useLocalSearchParams, useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, spacing, borderRadius, typography } from '@/styles/commonStyles';
import { useColorScheme } from '@/hooks/useColorScheme';
import { IconSymbol } from '@/components/IconSymbol';
import {
  getTemplatePlanDetail,
  type TemplatePlanDetail,
  type TemplateMealItem,
  type TemplateItem,
  type SelectedProteins,
} from '@/utils/templatePlansApi';
import { supabase } from '@/lib/supabase/client';
import { toLocalDateString } from '@/utils/dateUtils';
import { usePremium } from '@/hooks/usePremium';

const GOLD = '#F59E0B';

type MealKey = 'breakfast' | 'lunch' | 'dinner' | 'snack';

const MEAL_DEFS: { key: MealKey; label: string; emoji: string }[] = [
  { key: 'breakfast', label: 'Breakfast', emoji: '🌅' },
  { key: 'lunch', label: 'Lunch', emoji: '☀️' },
  { key: 'dinner', label: 'Dinner', emoji: '🌙' },
  { key: 'snack', label: 'Snack', emoji: '🍎' },
];

const REVIEWED_PRO_TEMPLATES = process.env.EXPO_PUBLIC_REVIEWED_PRO_TEMPLATES === 'true';
const DEFAULT_PROTEINS: SelectedProteins = {
  breakfast: ['Eggs'],
  lunch: ['Chicken'],
  dinner: ['Salmon'],
  snack: ['Halo Top Ice Cream'],
};

async function prepareMealPlanFromTemplate(plan: TemplatePlanDetail): Promise<CompletePlanInput> {
  const today = new Date();
  const nextWeek = new Date(today);
  nextWeek.setDate(today.getDate() + 6);
  const startDate = toLocalDateString(today);
  const endDate = toLocalDateString(nextWeek);
  const planName = plan.name;

  const meals = plan.day?.meals;
  if (!meals) {
    throw new Error('Template meals are unavailable. Nothing was saved.');
  }

  const ids = [...new Set(MEAL_DEFS.flatMap(({ key }) =>
    (meals[key] ?? []).flatMap(item => item.food_item_id ? [item.food_item_id] : [])))];
  const catalogById = new Map<string, Record<string, unknown>>();
  if (ids.length) {
    const { data, error } = await supabase.from('food_items').select(TEMPLATE_PLAN_CATALOG_SELECT).in('id', ids);
    if (!error) {
      for (const row of (data ?? []) as unknown as Record<string, unknown>[]) {
        if (typeof row.id === 'string') catalogById.set(row.id, row);
      }
    }
    // Catalog enrichment is optional. Unknown nutrients stay null if unavailable.
  }
  const preparedItems: CompletePlanItem[] = [];

  for (const mealDef of MEAL_DEFS) {
    const items: TemplateItem[] = meals[mealDef.key] ?? [];
    for (const item of items) {
      if (!knownNonnegative(item.grams) || ![item.calories, item.protein_g, item.carbs_g, item.fats_g].every(knownNonnegative)) {
        throw new Error('Template calories, macros or portion are incomplete. Nothing was saved.');
      }
      const { grams, calories, protein_g: protein, carbs_g: carbs, fats_g: fats } = item;
      const nutrition = templatePlanNutrition({...item, grams}, catalogById.get(item.food_item_id ?? ''));

      preparedItems.push({
        date: startDate,
        meal_type: mealDef.key,
        food_name: item.food_name,
        quantity: 1,
        grams: grams !== null && grams > 0 ? grams : null,
        serving_unit: grams !== null && grams > 0 ? 'g' : null,
        serving_description: grams !== null && grams > 0 ? grams + 'g' : null,
        calories,
        protein,
        carbs,
        fats,
        ...nutrition,
        food_item_id: item.food_item_id || null,
      });
    }
  }

  if (!preparedItems.length) throw new Error('Template is empty. Nothing was saved.');
  return {name:planName,description:plan.description || '',startDate,endDate,items:preparedItems};
}

export default function TemplatePlanDetailScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { templateId } = useLocalSearchParams<{ templateId: string }>();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const planAccess=usePremium();
  const {isPremium,loading:premiumLoading,refreshPremiumStatus}=planAccess;
  useFocusEffect(useCallback(()=>{void refreshPremiumStatus();},[refreshPremiumStatus]));

  const [plan, setPlan] = useState<TemplatePlanDetail | null>(null);
  const loaded = useRef<{ plan: TemplatePlanDetail; owner: string } | null>(null);
  const prepared = useRef<{ plan: TemplatePlanDetail; input: CompletePlanInput } | null>(null);
  const loadRevision = useRef(0);
  const saveClaim = useRef(false);
  const saved = useRef(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedProteins, setSelectedProteins] = useState<Record<string, string[]>>(REVIEWED_PRO_TEMPLATES ? {} : DEFAULT_PROTEINS);
  const [proteinLoadingMeal, setProteinLoadingMeal] = useState<string | null>(null);

  const bgColor = isDark ? colors.backgroundDark : colors.background;
  const textColor = isDark ? colors.textDark : colors.text;
  const secondaryColor = isDark ? colors.textSecondaryDark : colors.textSecondary;
  const cardBg = isDark ? colors.cardDark : colors.card;
  const borderColor = isDark ? colors.borderDark : colors.border;
  const cardBorderColor = isDark ? colors.cardBorderDark : colors.cardBorder;

  const loadPlan = useCallback(async (proteins?: SelectedProteins) => {
    if (!templateId) return;
    const revision = ++loadRevision.current;
    const proteinsToUse = proteins ?? selectedProteins;
    console.log('[TemplatePlanDetail] Loading template plan:', templateId, 'proteins:', proteinsToUse);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const userId = session?.user?.id;
      if (!userId) throw new Error('Not authenticated');
      const result = await getTemplatePlanDetail(templateId, userId, undefined, proteinsToUse, REVIEWED_PRO_TEMPLATES);
      if (!result) throw new Error('No data returned');
      const current = await supabase.auth.getUser();
      if (revision !== loadRevision.current) return;
      if (current.error || current.data.user?.id !== userId) throw Error('account_changed');
      loaded.current = {plan: result,owner: userId};
      console.log('[TemplatePlanDetail] Plan loaded:', result?.name, 'selected_proteins:', result?.selected_proteins);
      setPlan(result);
      if (REVIEWED_PRO_TEMPLATES) {
        setSelectedProteins(result.selected_protein_option_ids ?? {});
      } else if (result.selected_proteins && Object.keys(result.selected_proteins).length > 0) {
        setSelectedProteins(result.selected_proteins as Record<string, string[]>);
      }
      setError(null);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      console.error('[TemplatePlanDetail] Error loading plan:', msg);
      if (revision === loadRevision.current) {
        loaded.current = null;
        setError(t('templatePlanDetail.failedToLoad'));
      }
    } finally {
      if (revision === loadRevision.current) {
        setLoading(false);
        setProteinLoadingMeal(null);
      }
    }
  }, [templateId]); // eslint-disable-line react-hooks/exhaustive-deps

  useFocusEffect(
    useCallback(() => {
      console.log('[TemplatePlanDetail] Screen focused');
      setLoading(true);
      loadPlan(REVIEWED_PRO_TEMPLATES ? {} : DEFAULT_PROTEINS);
    }, [loadPlan])
  );

  const handleBack = () => {
    console.log('[TemplatePlanDetail] Back button pressed');
    router.back();
  };

  const handleProteinSelect = (mealKey: string, proteinName: string) => {
    if (proteinLoadingMeal !== null || saveClaim.current || saved.current) return;
    console.log('[TemplatePlanDetail] Protein chip pressed — meal:', mealKey, 'protein:', proteinName);
    const current = selectedProteins[mealKey] ?? [];
    let updated: string[];
    if (current.includes(proteinName)) {
      // deselect — but keep at least 1
      if (!REVIEWED_PRO_TEMPLATES && current.length <= 1) return;
      updated = current.filter(p => p !== proteinName);
    } else {
      // select — max 2, replace oldest if already at 2
      updated = current.length >= 2 ? [current[1], proteinName] : [...current, proteinName];
    }
    console.log('[TemplatePlanDetail] Updated proteins for', mealKey, ':', updated);
    const newProteins = { ...selectedProteins, [mealKey]: updated };
    setSelectedProteins(newProteins);
    setProteinLoadingMeal(mealKey);
    loadPlan(newProteins);
  };

  const handleAddToMyPlans = async () => {
    const preview = loaded.current;
    if (!plan || !preview || preview.plan !== plan || proteinLoadingMeal !== null || saveClaim.current || saved.current) return;
    try{
      if(!planningAccessFor(planAccess,preview.owner)){router.push(planningUpgrade('week'));return;}
    }catch{Alert.alert(t('common.error'),t('templatePlanDetail.failedToLoad'));return;}

    saveClaim.current = true;
    setSaving(true);
    try {
      const auth = await supabase.auth.getUser();
      if (auth.error || auth.data.user?.id !== preview.owner) throw Error('account_changed');
      if (REVIEWED_PRO_TEMPLATES) {
        if(plan.reviewed_template_contract!==1||plan.ready_to_save!==true||!plan.preview_id||
          loaded.current!==preview)throw Error('reviewed_snapshot_not_save_ready');
        const expectedPreview=plan.preview_id;
        const {data,error}=await supabase.functions.invoke('generate-meal-plan',{body:{
          entrypoint:'reviewed_daily_save_for_calendar',reviewed_daily_contract:1,preview_id:expectedPreview,confirmed:true,
        }});
        const nowOwner=await supabase.auth.getUser();
        if(nowOwner.error||nowOwner.data.user?.id!==preview.owner||loaded.current!==preview)return;
        if(error||data?.reviewed_daily_contract!==1||data.preview_id!==expectedPreview||data.scheduled!==false||
          typeof data.plan_id!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(data.plan_id))
          throw Error('reviewed_save_unverified');
        saved.current=true;
        router.replace(reviewedPlanningRoute(expectedPreview,'planning'));
        return;
      }
      if (prepared.current?.plan !== plan) {
        prepared.current = {plan,input:await prepareMealPlanFromTemplate(plan)};
      }
      const current = () => loaded.current === preview;
      const receipt = await saveCompleteMealPlan(preview.owner,prepared.current.input,undefined,current);
      if (!current()) return;
      saved.current = true;
      Alert.alert(
        t('templatePlanDetail.addedTitle'),
        t('templatePlanDetail.addedMessage'),
        [{ text: t('common.ok'), onPress: () => router.back() }]
      );
      void receipt.acknowledge().catch(() => {});
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      console.error('[TemplatePlanDetail] Save error:', msg);
      Alert.alert(t('common.error'), t('templatePlanDetail.failedToSave'));
    } finally {
      saveClaim.current = false;
      setSaving(false);
    }
  };

  if (premiumLoading) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: bgColor }]} edges={['top']}>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      </SafeAreaView>
    );
  }

  if (loading) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: bgColor }]} edges={['top']}>
        <View style={[styles.header, { borderBottomColor: borderColor }]}>
          <TouchableOpacity style={styles.backButton} onPress={handleBack}>
            <IconSymbol ios_icon_name="chevron.left" android_material_icon_name="arrow-back" size={24} color={textColor} />
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { color: textColor }]}>{t('templatePlanDetail.title')}</Text>
          <View style={styles.headerRight} />
        </View>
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
          <Text style={[styles.headerTitle, { color: textColor }]}>{t('templatePlanDetail.title')}</Text>
          <View style={styles.headerRight} />
        </View>
        <View style={styles.errorContainer}>
          <Text style={[styles.errorText, { color: textColor }]}>{error ?? t('templatePlanDetail.planNotFound')}</Text>
          <TouchableOpacity
            style={[styles.retryButton, { backgroundColor: colors.primary }]}
            onPress={() => {
              console.log('[TemplatePlanDetail] Retry button pressed');
              setLoading(true);
              loadPlan(selectedProteins);
            }}
          >
            <Text style={styles.retryButtonText}>{t('common.retry')}</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const caloriesGoal = plan.user_calories_goal;
  const proteinGoal = plan.user_protein_goal;
  const carbsGoal = plan.user_carbs_goal;
  const fatsGoal = plan.user_fats_goal;

  const dayMeals = plan.day?.meals;

  // Calculate plan day totals across all meals
  const allItems = dayMeals
    ? [...(dayMeals.breakfast ?? []), ...(dayMeals.lunch ?? []), ...(dayMeals.dinner ?? []), ...(dayMeals.snack ?? [])]
    : [];
  const goalValues = { calories:caloriesGoal,protein_g:proteinGoal,carbs_g:carbsGoal,fats_g:fatsGoal };
  const actualTotals = allItems.reduce((sum,item) => ({
    calories:sum.calories+(item.calories ?? NaN),protein_g:sum.protein_g+(item.protein_g ?? NaN),
    carbs_g:sum.carbs_g+(item.carbs_g ?? NaN),fats_g:sum.fats_g+(item.fats_g ?? NaN),
  }),{calories:0,protein_g:0,carbs_g:0,fats_g:0});
  const goalFit = allItems.length ? proGoalFit(actualTotals,goalValues) : 'unknown';
  const planAvgCalories = Math.round(allItems.reduce((s, i) => s + (Number(i.calories) || 0), 0));
  const planAvgProtein = Math.round(allItems.reduce((s, i) => s + (Number(i.protein_g) || 0), 0));
  const planAvgCarbs = Math.round(allItems.reduce((s, i) => s + (Number(i.carbs_g) || 0), 0));
  const planAvgFats = Math.round(allItems.reduce((s, i) => s + (Number(i.fats_g) || 0), 0));

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: bgColor }]} edges={['top', 'bottom']}>
      {/* Header */}
      <View style={[styles.header, { borderBottomColor: borderColor }]}>
        <TouchableOpacity style={styles.backButton} onPress={handleBack}>
          <IconSymbol ios_icon_name="chevron.left" android_material_icon_name="arrow-back" size={24} color={textColor} />
        </TouchableOpacity>
        <View style={styles.headerCenter}>
          <Text style={styles.headerEmoji}>{plan.emoji}</Text>
          <Text style={[styles.headerTitle, { color: textColor }]} numberOfLines={1}>
            {plan.name}
          </Text>
        </View>
        <View style={styles.headerRight} />
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Summary card */}
        <View style={[styles.summaryCard, { backgroundColor: cardBg, borderColor: cardBorderColor }]}>
          <Text style={[styles.summaryCardTitle, { color: textColor }]}>{t(goalFit==='near'?'templatePlanDetail.adjustedToGoals':'templatePlanDetail.proPlanTotals')}</Text>

          {goalFit==='different' && <Text style={[styles.foodItemMeta, { color: secondaryColor, marginTop: 6 }]}>
            {t('templatePlanDetail.proPlanDiffersFromGoals')}
          </Text>}

          {/* Divider */}
          <View style={[styles.summaryDivider, { backgroundColor: isDark ? colors.borderDark : colors.border }]} />

          {/* Goal row */}
          <View style={styles.summaryTableRow}>
            <Text style={[styles.summaryTableLabel, { color: secondaryColor }]}>{t('templatePlanDetail.goal')}</Text>
            <View style={styles.summaryTablePills}>
              <View style={[styles.macroPill, { backgroundColor: colors.calories + '22' }]}>
                <Text style={[styles.macroPillValue, { color: colors.calories }]}>{caloriesGoal}</Text>
                <Text style={[styles.macroPillUnit, { color: colors.calories }]}>kcal</Text>
              </View>
              <View style={[styles.macroPill, { backgroundColor: colors.protein + '22' }]}>
                <Text style={[styles.macroPillValue, { color: colors.protein }]}>{proteinGoal}</Text>
                <Text style={[styles.macroPillUnit, { color: colors.protein }]}>P</Text>
              </View>
              <View style={[styles.macroPill, { backgroundColor: colors.carbs + '22' }]}>
                <Text style={[styles.macroPillValue, { color: colors.carbs }]}>{carbsGoal}</Text>
                <Text style={[styles.macroPillUnit, { color: colors.carbs }]}>C</Text>
              </View>
              <View style={[styles.macroPill, { backgroundColor: colors.fats + '22' }]}>
                <Text style={[styles.macroPillValue, { color: colors.fats }]}>{fatsGoal}</Text>
                <Text style={[styles.macroPillUnit, { color: colors.fats }]}>F</Text>
              </View>
            </View>
          </View>

          {/* Plan Avg row */}
          <View style={[styles.summaryTableRow, styles.summaryTableRowLast]}>
            <Text style={[styles.summaryTableLabel, { color: secondaryColor }]}>{t('templatePlanDetail.planAvg')}</Text>
            <View style={styles.summaryTablePills}>
              <View style={[styles.macroPill, { backgroundColor: colors.calories + '22' }]}>
                <Text style={[styles.macroPillValue, { color: colors.calories }]}>{planAvgCalories}</Text>
                <Text style={[styles.macroPillUnit, { color: colors.calories }]}>kcal</Text>
              </View>
              <View style={[styles.macroPill, { backgroundColor: colors.protein + '22' }]}>
                <Text style={[styles.macroPillValue, { color: colors.protein }]}>{planAvgProtein}</Text>
                <Text style={[styles.macroPillUnit, { color: colors.protein }]}>P</Text>
              </View>
              <View style={[styles.macroPill, { backgroundColor: colors.carbs + '22' }]}>
                <Text style={[styles.macroPillValue, { color: colors.carbs }]}>{planAvgCarbs}</Text>
                <Text style={[styles.macroPillUnit, { color: colors.carbs }]}>C</Text>
              </View>
              <View style={[styles.macroPill, { backgroundColor: colors.fats + '22' }]}>
                <Text style={[styles.macroPillValue, { color: colors.fats }]}>{planAvgFats}</Text>
                <Text style={[styles.macroPillUnit, { color: colors.fats }]}>F</Text>
              </View>
            </View>
          </View>
        </View>

        {/* Meal sections */}
        {MEAL_DEFS.map((mealDef, mealIdx) => {
          const items: TemplateItem[] = dayMeals?.[mealDef.key] ?? [];
          const isLast = mealIdx === MEAL_DEFS.length - 1;
          const illustration=exactProIllustration(plan.id,mealDef.key,items.map(i=>i.food_item_id));

          const mealCalories = Math.round(items.reduce((s, i) => s + (Number(i.calories) || 0), 0));
          const mealProtein = Math.round(items.reduce((s, i) => s + (Number(i.protein_g) || 0), 0));
          const mealCarbs = Math.round(items.reduce((s, i) => s + (Number(i.carbs_g) || 0), 0));
          const mealFats = Math.round(items.reduce((s, i) => s + (Number(i.fats_g) || 0), 0));

          const mealProteinOptions = plan.protein_options_by_meal?.[mealDef.key] ?? [];
          const isMealLoading = proteinLoadingMeal === mealDef.key;

          return (
            <View
              key={mealDef.key}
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
                  <Text style={[styles.mealTitle, { color: textColor }]}>{t('localization.screens.meal' + mealDef.key)}</Text>
                </View>
                {items.length > 0 && (
                  <Text style={[styles.mealCaloriesLabel, { color: secondaryColor }]}>
                    {mealCalories}
                    {' kcal'}
                  </Text>
                )}
              </View>

              {illustration && (
                <View style={{ marginHorizontal: 12, marginVertical: 8 }}>
                  <Image accessibilityLabel={/^es/i.test(getAppLocale())?illustration.es:illustration.en}
                    source={{uri:illustration.uri}}
                    style={{ width:'100%', height:170, borderRadius:10 }} resizeMode="cover" />
                  <Text style={[styles.foodItemMeta, { color:secondaryColor, marginTop:4 }]}>
                    {t('templatePlanDetail.illustrativeImage')}
                  </Text>
                </View>
              )}

              {/* Per-meal protein selector */}
              {mealProteinOptions.length > 0 && (
                <View style={styles.mealProteinRow}>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.mealProteinChipsContent}
                  >
                    {mealProteinOptions.map((option) => {
                      const isSelected = (selectedProteins[mealDef.key] ?? []).includes(REVIEWED_PRO_TEMPLATES ? option.id : option.protein_name);
                      return (
                        <TouchableOpacity
                          key={REVIEWED_PRO_TEMPLATES ? option.id : option.protein_name}
                          style={[
                            styles.mealProteinChip,
                            isSelected
                              ? { backgroundColor: colors.primary, borderColor: colors.primary }
                              : { backgroundColor: cardBg, borderColor: isDark ? colors.borderDark : colors.border },
                          ]}
                          onPress={() => handleProteinSelect(mealDef.key, REVIEWED_PRO_TEMPLATES ? option.id : option.protein_name)}
                          activeOpacity={0.7}
                          disabled={proteinLoadingMeal !== null}
                        >
                          <Text style={[
                            styles.mealProteinChipText,
                            { color: isSelected ? '#fff' : textColor },
                          ]}>
                            {option.protein_name}
                          </Text>
                          {isMealLoading && isSelected && (
                            <ActivityIndicator size="small" color="#fff" style={{ marginLeft: 4 }} />
                          )}
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                </View>
              )}

              {/* Meal macro summary */}
              {items.length > 0 && (
                <View style={styles.mealMacroRow}>
                  <View style={[styles.macroPill, { backgroundColor: colors.protein + '22' }]}>
                    <Text style={[styles.macroPillValue, { color: colors.protein }]}>{mealProtein}</Text>
                    <Text style={[styles.macroPillUnit, { color: colors.protein }]}>P</Text>
                  </View>
                  <View style={[styles.macroPill, { backgroundColor: colors.carbs + '22' }]}>
                    <Text style={[styles.macroPillValue, { color: colors.carbs }]}>{mealCarbs}</Text>
                    <Text style={[styles.macroPillUnit, { color: colors.carbs }]}>C</Text>
                  </View>
                  <View style={[styles.macroPill, { backgroundColor: colors.fats + '22' }]}>
                    <Text style={[styles.macroPillValue, { color: colors.fats }]}>{mealFats}</Text>
                    <Text style={[styles.macroPillUnit, { color: colors.fats }]}>F</Text>
                  </View>
                </View>
              )}

              {/* Items */}
              {items.length === 0 ? (
                <Text style={[styles.emptyMealText, { color: secondaryColor }]}>{t('templatePlanDetail.noFoods')}</Text>
              ) : (
                items.map((item, idx) => {
                  const isLastItem = idx === items.length - 1;
                  const itemCalories = Math.round(Number(item.calories) || 0);
                  const itemProtein = Math.round(Number(item.protein_g) || 0);
                  const itemCarbs = Math.round(Number(item.carbs_g) || 0);
                  const itemFats = Math.round(Number(item.fats_g) || 0);
                  const itemGrams = Math.round(Number(item.grams) || 0);
                  const portionText = plan.reviewed_template_contract===1 && typeof item.multiplier==='number' &&
                    Number.isFinite(item.multiplier) && item.multiplier>0
                    ? `${item.multiplier.toLocaleString(getAppLocale(), {maximumFractionDigits:2})} ${t(item.multiplier===1?'common.serving':'common.servings')}` : '';
                  const gramsText = itemGrams > 0 ? `${itemGrams} g` : portionText;
                  const proteinText = itemProtein + 'g';
                  const carbsText = itemCarbs + 'g';
                  const fatsText = itemFats + 'g';
                  const isProteinItem = item.protein_role != null;

                  return (
                    <View
                      key={idx}
                      style={[
                        styles.foodItem,
                        idx === 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: borderColor },
                        !isLastItem && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: borderColor },
                      ]}
                    >
                      {plan.reviewed_template_contract===1 && item.image_url && <Image
                        accessibilityLabel={item.food_name} source={{uri:item.image_url}}
                        style={{width:52,height:52,borderRadius:8,marginRight:8}} />}
                      <View style={styles.foodItemInfo}>
                        <View style={styles.foodItemNameRow}>
                          <Text style={[styles.foodItemName, { color: textColor }]} numberOfLines={2}>
                            {item.food_name}
                          </Text>
                        </View>
                        {plan.reviewed_template_contract===1 && item.image_url && item.image_illustrative===true &&
                          <Text style={[styles.foodItemMeta, {color:secondaryColor}]}>{t('templatePlanDetail.illustrativeImage')}</Text>}
                        <View style={styles.foodItemMetaRow}>
                          {gramsText !== '' && (
                            <Text style={[styles.foodItemMeta, { color: secondaryColor }]}>
                              {gramsText}
                            </Text>
                          )}
                          {gramsText !== '' && (
                            <Text style={[styles.foodItemMeta, { color: secondaryColor }]}>
                              {'  ·  '}
                            </Text>
                          )}
                          <Text style={[styles.foodItemMeta, { color: secondaryColor }]}>
                            {'P: '}
                          </Text>
                          <Text style={[styles.foodItemMeta, { color: secondaryColor }]}>
                            {proteinText}
                          </Text>
                          <Text style={[styles.foodItemMeta, { color: secondaryColor }]}>
                            {'  ·  C: '}
                          </Text>
                          <Text style={[styles.foodItemMeta, { color: secondaryColor }]}>
                            {carbsText}
                          </Text>
                          <Text style={[styles.foodItemMeta, { color: secondaryColor }]}>
                            {'  ·  F: '}
                          </Text>
                          <Text style={[styles.foodItemMeta, { color: secondaryColor }]}>
                            {fatsText}
                          </Text>
                        </View>
                      </View>
                      <View style={styles.foodItemRight}>
                        <Text style={[styles.foodItemCalories, { color: textColor }]}>{itemCalories}</Text>
                        <Text style={[styles.foodItemKcal, { color: secondaryColor }]}>kcal</Text>
                      </View>
                    </View>
                  );
                })
              )}
            </View>
          );
        })}

        <View style={styles.bottomSpacer} />
      </ScrollView>

      {/* Sticky Add to My Plans button */}
      <View style={[styles.stickyFooter, { backgroundColor: bgColor, borderTopColor: borderColor }]}>
        <TouchableOpacity
          style={[
            styles.addButton,
            { backgroundColor: colors.primary },
            saving && styles.addButtonDisabled,
          ]}
          onPress={handleAddToMyPlans}
          activeOpacity={0.85}
          disabled={saving}
        >
          {saving ? (
            <ActivityIndicator size="small" color="#fff" />
          ) : (
            <Text style={styles.addButtonText}>{isPremium?t('templatePlanDetail.addToMyPlans'):(/^es/i.test(getAppLocale())?'Añadir con Premium':'Add with Premium')}</Text>
          )}
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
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
  headerCenter: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  headerEmoji: { fontSize: 22 },
  headerTitle: { ...typography.h3, flex: 1 },
  headerRight: { width: 40 },

  // Scroll
  scrollContent: { padding: spacing.md, paddingBottom: 24 },

  // Summary card
  summaryCard: {
    borderRadius: borderRadius.lg,
    borderWidth: 1,
    padding: spacing.md,
    marginBottom: spacing.lg,
    elevation: 2,
  },
  summaryCardTitle: { ...typography.bodyBold, marginBottom: 4 },

  summaryDivider: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 12,
  },
  summaryTableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  summaryTableRowLast: {
    marginBottom: 0,
  },
  summaryTableLabel: {
    fontSize: 13,
    fontWeight: '500',
    width: 64,
  },
  summaryTablePills: {
    flexDirection: 'row',
    gap: 6,
    flexWrap: 'nowrap',
  },

  // Macro pills
  macroPills: { flexDirection: 'row', gap: spacing.xs, flexWrap: 'wrap' },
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

  // Meal card
  mealCard: {
    borderRadius: borderRadius.lg,
    borderWidth: 1,
    overflow: 'hidden',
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
  mealCaloriesLabel: { fontSize: 13, fontWeight: '600' },

  // Per-meal protein chips
  mealProteinRow: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 4,
  },
  mealProteinChipsContent: {
    gap: 6,
    paddingRight: 16,
  },
  mealProteinChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
  },
  mealProteinChipText: {
    fontSize: 13,
    fontWeight: '500',
  },

  mealMacroRow: {
    flexDirection: 'row',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
    flexWrap: 'wrap',
  },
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
  foodItemNameRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 2 },
  foodItemName: { fontSize: 14, fontWeight: '600', lineHeight: 20, flexShrink: 1 },

  foodItemMetaRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  foodItemMeta: { fontSize: 12, lineHeight: 16 },
  foodItemRight: { alignItems: 'flex-end', paddingTop: 2 },
  foodItemCalories: { fontSize: 15, fontWeight: '700' },
  foodItemKcal: { fontSize: 11 },

  // Sticky footer
  stickyFooter: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  addButton: {
    borderRadius: borderRadius.lg,
    paddingVertical: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addButtonDisabled: { opacity: 0.6 },
  addButtonText: { color: '#fff', fontSize: 16, fontWeight: '700' },

  bottomSpacer: { height: 16 },
});
