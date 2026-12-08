import { recipeDiaryEditPortion } from '@/utils/recipeDiaryLog';
import { parsePlanPortion } from '@/utils/recipeQuantity';
import { nutritionForReuse } from '@/utils/nutritionContinuity';
import type { Json as NutritionSnapshotJson } from '@/lib/supabase/types';
import { DAILY_NUTRIENTS, catalogPer100Nutrition, measuredValue, normalizedValue } from '@/utils/dailyNutrition';
import NutritionDisclosure from '@/components/NutritionDisclosure';
import {canUseScanDiary,readScanDiaryOnlyPreview} from '@/utils/scanDiaryOnlyPreview';
import { convertScannedServingAmount, parseScannedPortion, readScannedServingDiary, scaleScannedPortion, scannedServingDiaryFields, scannedServingOptions, type ScannedServingKey } from '@/utils/scannedMeasuredPortion';
import { sourceReadonly, sourceRouteReadonly, sourceDisplayValue, sourceBasis, sourceNutrientRows, sourceIngredients } from '@/utils/barcodeSourcePreview';
import { usdaPortionOptions, dedupePracticalServingOptions } from '@/utils/usdaPortionOptions';
import { resolveCatalogUsdaPortions } from '@/utils/catalogUsdaPortions';
import { captureSelectedNutrition } from '@/utils/selectedNutritionCapture';
import { packageServingPickerLabel, positiveServingQuantity, requiresSearchGramQuantity, searchPackageServing } from '@/utils/searchServing';
import { preferredUsdaPortion, readProductPracticalPortions, selectableProductPracticalPortions } from '@/utils/preferredUsdaPortion';
import { persistUsdaSelection, usdaIdentityIsCurrent, type UsdaSelectionOutcome } from '@/utils/usdaSelectionPersistence';
import { foodJsonSnapshot, savedMealForFoodDetails, savedMealFoodUpdate, savedMealPortionForDetails } from '@/utils/foodPersistence';
import { catalogPackageBarcode, exactFdcId, readSavedPortion, readSavedPortionLabel, savedPortionSnapshot, portionDescription, type SavedPortion } from '@/utils/catalogSelection';
import type { SupabaseClient } from '@supabase/supabase-js';
import { readUsdaPortions } from '../supabase/functions/_shared/foodPortions.mjs';
import { normalizeUsdaProduct } from '@/utils/openFoodFacts';
import { recoveryRouteContext, macroDisplayGrams, recoveryProduct, preferRecoveryProduct, createLoadGeneration } from '@/utils/recoveryRouteContext';
import { optionalFiber, scaleOptionalFiber } from '@/utils/optionalFiber';
import i18n from '@/lib/i18n';
import {coachFoodDetailsPresentation,coachDisplayServingOptions} from '@/utils/coachFoodDetailsPresentation';
import {clearCoachPrivateMealDetails,hasCoachPrivateDetailsReference,loadCoachPrivateMealDetails,type CoachPrivateMealDetails} from '@/utils/coachPrivateMealDetails';
import {coachDailyServices} from '@/utils/coachDailyServices';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getAppLocale } from '@/lib/localization';

import { OpenFoodFactsProduct, extractServingSize, extractNutrition, extractUnitFromString } from '@/utils/openFoodFacts';
import { parseServingString } from '@/utils/servingParser';
import { singularizeUnit } from '@/utils/stringUtils';
import ServingPicker from '@/components/ServingPicker';
import { calcMacros } from '@/utils/macros';
import { formatServing } from '@/utils/servingFormat';
import { SafeAreaView } from 'react-native-safe-area-context';
import { supabase, SUPABASE_PROJECT_URL } from '@/lib/supabase/client';
import { toLocalDateString } from '@/utils/dateUtils';
import { IconSymbol } from '@/components/IconSymbol';
import { isFavorite, toggleFavorite } from '@/utils/favoritesDatabase';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { addToDraft } from '@/utils/myMealsDraft';

import { logFoodUsage, type FoodLogSource } from '@/utils/logFoodUsage';
import { View, Text, StyleSheet, TouchableOpacity, TextInput, ScrollView, Platform, ActivityIndicator, Alert, Animated } from 'react-native';

import { colors, spacing, borderRadius, typography } from '@/styles/commonStyles';
import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';

// ─── Micronutrient helpers ────────────────────────────────────────────────────

/** Scale a per-100g nutriment value to the current serving grams */
function scaleNutriment(per100g: number | undefined, servingGrams: number): number | null {
  if (per100g == null || !isFinite(per100g)) return null;
  return (per100g * servingGrams) / 100;
}

/** Format a scaled value with the given unit, rounding to 1 decimal */
function fmtNutrient(value: number | null, unit: string): string | null {
  if (value == null) return null;
  const rounded = Math.round(value * 10) / 10;
  return `${rounded.toLocaleString(getAppLocale(), { maximumFractionDigits: 1 })}${unit}`;
}

type NutrientRow = { label: string; value: string };

function buildExtendedMacroRows(n: Record<string, number | undefined>, servingGrams: number): NutrientRow[] {
  const rows: NutrientRow[] = [];
  const add = (label: string, key: string, unit: string, divisor = 1) => {
    const raw = n[key];
    const scaled = scaleNutriment(raw != null ? raw * divisor : undefined, servingGrams);
    const formatted = fmtNutrient(scaled, unit);
    if (formatted != null) rows.push({ label, value: formatted });
  };
  add(i18n.t('localization.shared.nutrient0'), 'saturated-fat_100g', 'g');
  add(i18n.t('localization.shared.nutrient1'), 'polyunsaturated-fat_100g', 'g');
  add(i18n.t('localization.shared.nutrient2'), 'monounsaturated-fat_100g', 'g');
  add(i18n.t('localization.shared.nutrient3'), 'trans-fat_100g', 'g');
  // cholesterol stored as kg in OFF (mg/1000), display in mg
  add(i18n.t('localization.shared.nutrient4'), 'cholesterol_100g', 'mg', 1000);
  add(i18n.t('localization.shared.nutrient5'), 'sugars_100g', 'g');
  // sodium stored as kg in OFF (mg/1000), display in mg
  add(i18n.t('localization.shared.nutrient6'), 'sodium_100g', 'mg', 1000);
  return rows;
}

function buildVitaminRows(n: Record<string, number | undefined>, servingGrams: number): NutrientRow[] {
  const rows: NutrientRow[] = [];
  const addMcg = (label: string, key: string) => {
    const raw = n[key];
    // stored as kg (mcg/1e6), display in mcg
    const scaled = scaleNutriment(raw != null ? raw * 1000000 : undefined, servingGrams);
    const formatted = fmtNutrient(scaled, 'mcg');
    if (formatted != null) rows.push({ label, value: formatted });
  };
  const addMg = (label: string, key: string) => {
    const raw = n[key];
    // stored as kg (mg/1000), display in mg
    const scaled = scaleNutriment(raw != null ? raw * 1000 : undefined, servingGrams);
    const formatted = fmtNutrient(scaled, 'mg');
    if (formatted != null) rows.push({ label, value: formatted });
  };
  addMcg(i18n.t('localization.shared.nutrient7'), 'vitamin-a_100g');
  addMg(i18n.t('localization.shared.nutrient8'), 'vitamin-c_100g');
  addMcg(i18n.t('localization.shared.nutrient9'), 'vitamin-d_100g');
  addMg(i18n.t('localization.shared.nutrient10'), 'vitamin-e_100g');
  addMcg(i18n.t('localization.shared.nutrient11'), 'vitamin-k_100g');
  addMg(i18n.t('localization.shared.nutrient12'), 'vitamin-b1_100g');
  addMg(i18n.t('localization.shared.nutrient13'), 'vitamin-b2_100g');
  addMg(i18n.t('localization.shared.nutrient14'), 'vitamin-b3_100g');
  addMg(i18n.t('localization.shared.nutrient15'), 'vitamin-b6_100g');
  addMcg(i18n.t('localization.shared.nutrient16'), 'vitamin-b12_100g');
  addMcg(i18n.t('localization.shared.nutrient17'), 'folate_100g');
  return rows;
}

function buildMineralRows(n: Record<string, number | undefined>, servingGrams: number): NutrientRow[] {
  const rows: NutrientRow[] = [];
  const addMg = (label: string, key: string) => {
    const raw = n[key];
    const scaled = scaleNutriment(raw != null ? raw * 1000 : undefined, servingGrams);
    const formatted = fmtNutrient(scaled, 'mg');
    if (formatted != null) rows.push({ label, value: formatted });
  };
  const addMcg = (label: string, key: string) => {
    const raw = n[key];
    const scaled = scaleNutriment(raw != null ? raw * 1000000 : undefined, servingGrams);
    const formatted = fmtNutrient(scaled, 'mcg');
    if (formatted != null) rows.push({ label, value: formatted });
  };
  addMg(i18n.t('localization.shared.nutrient18'), 'calcium_100g');
  addMg(i18n.t('localization.shared.nutrient19'), 'iron_100g');
  addMg(i18n.t('localization.shared.nutrient20'), 'magnesium_100g');
  addMg(i18n.t('localization.shared.nutrient21'), 'phosphorus_100g');
  addMg(i18n.t('localization.shared.nutrient22'), 'potassium_100g');
  addMg(i18n.t('localization.shared.nutrient23'), 'zinc_100g');
  addMg(i18n.t('localization.shared.nutrient24'), 'manganese_100g');
  addMcg(i18n.t('localization.shared.nutrient25'), 'selenium_100g');
  return rows;
}

/** Safely coerce any value to a finite number, defaulting to 0 on NaN/null/undefined */
function safeNum(value: unknown, fallback = 0): number {
  const n = Number(value);
  return isFinite(n) ? n : fallback;
}

// ─── USDA nutrient ID → food_items column mapping ────────────────────────────
const USDA_NUTRIENT_MAP: Record<number, string> = {
  1008: 'calories',
  1003: 'protein',
  1005: 'carbs',
  1004: 'fat',
  1079: 'fiber',
  2000: 'sugar_g',
  1258: 'saturated_fat_g',
  1257: 'trans_fat_g',
  1253: 'cholesterol_mg',
  1093: 'sodium_mg',
  1092: 'potassium_mg',
  1087: 'calcium_mg',
  1089: 'iron_mg',
  1090: 'magnesium_mg',
  1091: 'phosphorus_mg',
  1095: 'zinc_mg',
  1106: 'vitamin_a_mcg',
  1162: 'vitamin_c_mg',
  1114: 'vitamin_d_mcg',
  1109: 'vitamin_e_mg',
  1185: 'vitamin_k_mcg',
  1165: 'vitamin_b1_mg',
  1166: 'vitamin_b2_mg',
  1167: 'vitamin_b3_mg',
  1175: 'vitamin_b6_mg',
  1178: 'vitamin_b12_mcg',
  1177: 'folate_mcg',
  1180: 'choline_mg',
  1170: 'pantothenic_acid_mg',
};


/**
 * Background enrichment: fetches full micronutrient data from USDA and updates
 * the food_items row. Fire-and-forget — never throws, never blocks the UI.
 */



type ServingUnit = 'g' | 'oz' | 'ml' | 'fl oz' | 'cup' | 'tbsp' | 'tsp' | 'piece' | 'serving';

type ServingOption = {
  key: string;
  label: string;
  gramsPerUnit: number;
};

interface FoodDetailsLayoutProps {
  mode: 'view' | 'edit' | 'ingredient';
  offData?: string;
  mealType?: string;
  date?: string;
  context?: string;
  returnTo?: string;
  itemId?: string;
  itemTable?: 'meal_items' | 'saved_meal_items';
  planId?: string;
  source?: FoodLogSource;
  food_item_id?: string;
  onSaveComplete?: () => void;
  onMealPlanSave?: (foodData: {
    food_name: string;
    brand?: string;
    quantity: number;
    grams?: number;
    serving_description?: string;
    serving_unit?: string;
    nutrition_snapshot?: NutritionSnapshotJson | null;
    food_item_id?: string;
    calories: number;
    protein: number;
    carbs: number;
    fats: number;
    fiber?: number;
  }) => Promise<void>;
}

const UNIT_CONVERSIONS: Record<ServingUnit, number> = {
  'g': 1,
  'oz': 28.35,
  'ml': 1,
  'fl oz': 29.57,
  'cup': 240,
  'tbsp': 15,
  'tsp': 5,
  'piece': 1,
  'serving': 1,
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  backButton: {
    padding: spacing.xs,
    marginRight: spacing.sm,
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: '600',
    flex: 1,
  },
  favoriteButton: {
    padding: spacing.xs,
  },
  scrollContent: {
    padding: spacing.md,
  },
  section: {
    marginBottom: spacing.lg,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '600',
    marginBottom: spacing.sm,
  },
  foodName: {
    fontSize: 24,
    fontWeight: 'bold',
    marginBottom: spacing.xs,
  },
  brandName: {
    fontSize: 16,
    marginBottom: spacing.md,
  },
  servingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  servingInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: borderRadius.md,
    padding: spacing.sm,
    fontSize: 16,
    marginRight: spacing.sm,
  },
  servingAmountDisplay: {
    flex: 1,
    borderWidth: 1,
    borderRadius: borderRadius.md,
    padding: spacing.sm,
    marginRight: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
  },
  unitButton: {
    flex: 2,
    borderWidth: 1,
    borderRadius: borderRadius.md,
    padding: spacing.sm,
    alignItems: 'center',
  },
  unitButtonText: {
    fontSize: 16,
  },
  unitOptionsContainer: {
    marginTop: spacing.sm,
    borderRadius: borderRadius.md,
    borderWidth: 1,
    overflow: 'hidden',
    elevation: 4,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 6,
  },
  unitOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    minHeight: 48,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  unitOptionText: {
    fontSize: 16,
    flex: 1,
  },
  numberOfServingsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  numberOfServingsLabel: {
    fontSize: 16,
    marginRight: spacing.sm,
  },
  numberOfServingsInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: borderRadius.md,
    padding: spacing.sm,
    fontSize: 16,
  },
  macroCard: {
    padding: spacing.md,
    borderRadius: borderRadius.md,
    marginBottom: spacing.sm,
  },
  macroRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: spacing.sm,
  },
  macroLabel: {
    fontSize: 16,
  },
  macroValue: {
    fontSize: 16,
    fontWeight: '600',
  },
  saveButton: {
    padding: spacing.md,
    borderRadius: borderRadius.md,
    alignItems: 'center',
    marginTop: spacing.md,
  },
  saveButtonText: {
    fontSize: 18,
    fontWeight: '600',
    color: '#fff',
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  bannerContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 1000,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
  },
  banner: {
    padding: spacing.md,
    borderRadius: borderRadius.md,
    flexDirection: 'row',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 3.84,
    elevation: 5,
  },
  bannerIcon: {
    marginRight: spacing.sm,
  },
  bannerText: {
    flex: 1,
    fontSize: 14,
    fontWeight: '500',
  },
  microSection: {
    marginBottom: spacing.lg,
  },
  microCard: {
    borderRadius: borderRadius.md,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  microSubheading: {
    fontSize: 13,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginBottom: spacing.xs,
    marginTop: spacing.xs,
  },
  microRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 5,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  microLabel: {
    fontSize: 14,
  },
  microValue: {
    fontSize: 14,
    fontWeight: '500',
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: spacing.sm,
  },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  ingredientsText: {
    fontSize: 13,
    lineHeight: 19,
    marginTop: spacing.xs,
  },
  allergensText: {
    fontSize: 13,
    lineHeight: 19,
    marginTop: spacing.xs,
  },
});

export default function FoodDetailsLayout({
  mode,
  offData,
  mealType,
  date,
  context,
  returnTo,
  itemId,
  itemTable,
  planId,
  source = 'search',
  food_item_id,
  onSaveComplete,
  onMealPlanSave,
}: FoodDetailsLayoutProps) {
  // Match the app's fixed light-palette policy without an impossible dark comparison.
  const isDark = false;
  const router = useRouter();
  const routeContext = useLocalSearchParams();
  const hasScanDiaryKey = routeContext.scanDiaryKey!==undefined;
  const scanDiaryKey = routeContext.scanDiaryKey;
  const scanDiarySaveLock = useRef(false);
  const usdaHydrationActive = useRef(true);
  const viewGeneration = useRef(createLoadGeneration());
  const viewLoadComplete = useRef(false);
  const viewSelectionRequest = useRef<{ route: string; promise: Promise<UsdaSelectionOutcome> } | null>(null);
  const latestOffData = useRef(offData);
  latestOffData.current = offData;
  const viewRouteKey = JSON.stringify([mode, itemId, offData, routeContext.recoverySaved]);
  const latestViewRoute = useRef(viewRouteKey);
  if (latestViewRoute.current !== viewRouteKey) {
    latestViewRoute.current = viewRouteKey;
    viewGeneration.current.invalidate();
    viewLoadComplete.current = false;
    viewSelectionRequest.current = null;
  }
  const editGeneration = useRef(createLoadGeneration());
  const editRouteKey = JSON.stringify([itemId,itemTable,offData,routeContext.recoverySaved]);
  const latestEditRoute = useRef(editRouteKey);
  latestEditRoute.current = editRouteKey;
  const { t } = useTranslation();

  const [product, setProduct] = useState<OpenFoodFactsProduct | null>(null);
  const [loading, setLoading] = useState(true);
  const [isFav, setIsFav] = useState(false);

  const [servingAmount, setServingAmount] = useState(1);
  const [servingUnit, setServingUnit] = useState<ServingUnit>('serving');
  const [numberOfServings, setNumberOfServings] = useState('1');
  const [measuredUnit, setMeasuredUnit] = useState<ScannedServingKey>('serving');
  const measuredSaving=useRef(false);
  const [isMeasuredSaving,setIsMeasuredSaving]=useState(false);
  const [savedMeasuredEntry,setSavedMeasuredEntry]=useState<{
    route:string; owner:string; entry:NonNullable<ReturnType<typeof readScannedServingDiary>>;
    offData:Record<string,unknown>;
    recipeQuantity?:number;
  }|null>(null);
  const measuredEdit=savedMeasuredEntry?.route===editRouteKey ? savedMeasuredEntry : null;
  const measuredPreview = useMemo(() => {
    if (source!=='barcode' || mode!=='view' || itemId || !offData) return null;
    try {return parseScannedPortion(JSON.parse(offData)?._macrogoal_measured_portion_v1);} catch {return null;}
  }, [source, mode, itemId, offData]);
  const measured=measuredEdit?.entry.portion??measuredPreview;
  const recipeQuantity=measuredEdit?.recipeQuantity;
  const measuredValues=measured && (recipeQuantity===undefined || parsePlanPortion(numberOfServings)!==null)
    ? scaleScannedPortion(measured,numberOfServings,measuredUnit) : null;
  const measuredCanSave=!!measuredEdit||(mode==='view'&&!['my_meals_builder','my-meals'].includes(context??''));
  const [selectedServingOptionKey, setSelectedServingOptionKey] = useState('default');
  // In edit mode, the 'default' option gramsPerUnit is derived from the saved DB grams,
  // NOT from extractServingSize — so they stay in sync.
  const [editDefaultGramsPerUnit, setEditDefaultGramsPerUnit] = useState<number | null>(null);
  const [savedPortion, setSavedPortion] = useState<SavedPortion | null>(null);
  const savedOffDataRef = useRef<Record<string, unknown> | null>(null);

  // Resolve the authoritative gram value from a product, with full fallback chain.
  // Priority: serving_quantity → parse "(Xg)" from serving_size string → plain "Xg" → 100
  const resolveProductGrams = (prod: OpenFoodFactsProduct): number => {
    const qty = prod.serving_quantity != null ? parseFloat(String(prod.serving_quantity)) : NaN;
    if (isFinite(qty) && qty > 0) return qty;
    // Parse "(Xg)" or "(X g)" from serving_size string
    const ss = typeof prod.serving_size === 'string' ? prod.serving_size : '';
    const m = ss.match(/\((\d+\.?\d*)\s*(?:g|ml)\)/i);
    if (m) return parseFloat(m[1]);
    // Parse plain "Xg" or "X g" serving_size
    const m2 = ss.match(/^(\d+\.?\d*)\s*(?:g|ml)$/i);
    if (m2) return parseFloat(m2[1]);
    return 100;
  };

  // Memoized serving options — must be declared before any early returns to satisfy Rules of Hooks.
  // `product` may be null during loading; we guard with a fallback so the array is always valid.
  const servingOptions = useMemo<ServingOption[]>(() => {
    const options: ServingOption[] = [];
    if (sourceReadonly(product)) return options;

    if (product) {
      // ── Natural unit (cookie, egg, slice, etc.) ──────────────────────────
      const totalGrams = resolveProductGrams(product);

      const servingSizeStr = typeof product.serving_size === 'string' ? product.serving_size.trim() : '';
      const { unitName: rawUnitName, unitCount } = extractUnitFromString(servingSizeStr);

      // Normalize unit name to lowercase for display
      const unitName = rawUnitName ? rawUnitName.toLowerCase() : null;

      const defGrams =
        mode === 'edit' && editDefaultGramsPerUnit !== null
          ? editDefaultGramsPerUnit
          : totalGrams;

      if (totalGrams > 0 && unitName) {
        const singular = singularizeUnit(unitName);
        // Capitalize first letter for display
        const singularDisplay = singular.charAt(0).toUpperCase() + singular.slice(1);
        const pluralDisplay = singularDisplay + 's';

        if (unitCount > 1) {
          // Case A: unitName exists AND unitCount > 1
          // → "N unitNames (Xg)" — the full standard serving
          options.push({
            key: 'natural_serving',
            label: `${unitCount} ${pluralDisplay} (${totalGrams}g)`,
            gramsPerUnit: totalGrams,
          });
          // → "1 unitName (Yg)" — individual unit
          const gramsPerUnit = totalGrams / unitCount;
          options.push({
            key: 'natural_unit',
            label: `1 ${singularDisplay} (${Number(gramsPerUnit.toFixed(2))}g)`,
            gramsPerUnit: gramsPerUnit,
          });
          // SKIP default — would be a 3rd duplicate
        } else {
          // Case B: unitName exists AND unitCount === 1
          // → "1 unitName (Xg)" as the only named option
          options.push({
            key: 'default',
            label: `1 ${singularDisplay} (${defGrams}g)`,
            gramsPerUnit: defGrams,
          });
        }
      } else {
        // Case C: no unitName — plain grams product
        const defLabel = (servingSizeStr && !/^\d+(\.\d+)?\s*(g|ml)$/i.test(servingSizeStr) && !/^\d+\s+\d/.test(servingSizeStr) && /[a-zA-Z]/.test(servingSizeStr))
          ? servingSizeStr
          : t('localization.shared.servingGrams', { grams: defGrams.toLocaleString(getAppLocale()) });

        options.push({
          key: 'default',
          label: defLabel,
          gramsPerUnit: defGrams,
        });
      }
    } else {
      options.push({ key: 'default', label: t('localization.shared.serving100'), gramsPerUnit: 100 });
    }

    if (mode !== 'edit' && !itemId && product) {
      const preferred = preferredUsdaPortion(product, mode, itemId);
      // Drop legacy reference servings, not the independently verified choices.
      const sourceChoicesOnly = requiresSearchGramQuantity(product, false);
      if (sourceChoicesOnly) options.length = 0;
      const measuredChoices = sourceChoicesOnly ? selectableProductPracticalPortions(product) : readProductPracticalPortions(product);
      options.unshift(...usdaPortionOptions(measuredChoices, i18n.language, preferred?.key, product.product_name || product.generic_name));
      const declared = searchPackageServing(product);
      if (declared) {
        const labelKey = (text: string) => text.toLowerCase().replace(/\s+/g,'');
        const same = options.findIndex(o => o.gramsPerUnit === declared.grams && labelKey(o.label) === labelKey(declared.label));
        if (same >= 0) options.splice(same,1);
        options.unshift({key:'package_serving',label:packageServingPickerLabel(declared,i18n.language),gramsPerUnit:declared.grams});
      }
    }
    if(savedPortion)options.push({key:'saved_portion',label:portionDescription(savedPortion.description,1,savedPortion.gramsPerUnit),gramsPerUnit:savedPortion.gramsPerUnit});
    // ── Standard measurement units (always present) ──────────────────────
    options.push(
      { key: 'g',     label: '1 g',     gramsPerUnit: 1 },
      { key: 'oz',    label: '1 oz',    gramsPerUnit: 28.35 },
      { key: 'lb',    label: '1 lb',    gramsPerUnit: 453.592 },
    );
    // Historical edits retain their saved unit choices. New foods need a verified mass/volume relationship.
    if (mode === 'edit' || itemId) options.push(
      { key: 'ml',    label: '1 ml',    gramsPerUnit: 1 },
      { key: 'tsp',   label: t('localization.shared.teaspoon'),   gramsPerUnit: 5 },
      { key: 'tbsp',  label: t('localization.shared.tablespoon'),  gramsPerUnit: 15 },
      { key: 'cup',   label: t('localization.shared.cup'),   gramsPerUnit: 240 },
      { key: 'fl oz', label: '1 fl oz', gramsPerUnit: 29.57 },
    );

    return mode==='edit'||itemId ? options : dedupePracticalServingOptions(options,selectedServingOptionKey);
  }, [product, editDefaultGramsPerUnit, savedPortion, mode, itemId, t, i18n.language, selectedServingOptionKey]);

  // Per-100g macros from the foods table — the immutable calculation reference
  const [per100Macros, setPer100Macros] = useState<{ calories: number; protein: number; carbs: number; fats: number; fiber: number } | null>(null);
  // Reference for serving_size and macros_per so calculateMacros can use calcMacros correctly
  const [foodItemRef, setFoodItemRef] = useState<{ serving_size: number; macros_per: string | null } | null>(null);

  const [bannerQueue, setBannerQueue] = useState<{ id: number; message: string; timestamp: number }[]>([]);
  const bannerOpacity = useRef(new Animated.Value(0)).current;
  const [showMicroDetails, setShowMicroDetails] = useState(false);
  const [showCoachDetails, setShowCoachDetails] = useState(false);
  // Keep the persisted Coach label for display only: the generic product adapter
  // wraps serving descriptions and must retain its existing calculation behavior.
  const [savedCoachServing, setSavedCoachServing] = useState<{owner:string;itemId:string;description:string|null;details:CoachPrivateMealDetails|null}|null>(null);
  const [coachDetailsOwner,setCoachDetailsOwner]=useState<string|null>(null);
  const coachDetailsOwnerRef=useRef<string|null>(null);
  useEffect(()=>{
    let mounted=true;
    const adoptOwner=(owner:string|null)=>{
      if(!mounted)return;
      const previous=coachDetailsOwnerRef.current;
      coachDetailsOwnerRef.current=owner;
      setCoachDetailsOwner(owner);
      if(!owner||previous&&previous!==owner){
        setSavedCoachServing(null);
        if(previous&&previous!==owner)void clearCoachPrivateMealDetails(AsyncStorage,previous);
      }
    };
    const {data:{subscription}}=supabase.auth.onAuthStateChange((_event,session)=>adoptOwner(session?.user?.id??null));
    void supabase.auth.getUser().then(({data})=>adoptOwner(data.user?.id??null)).catch(()=>adoptOwner(null));
    return()=>{mounted=false;subscription.unsubscribe();};
  },[]);
  useEffect(()=>{setSavedCoachServing(null);},[itemId]);
  const coachDetails = coachFoodDetailsPresentation(mode==='edit'&&savedCoachServing?.owner===coachDetailsOwner&&savedCoachServing?.itemId===itemId?savedCoachServing.description:null, i18n.language.startsWith('es'))
    ?? coachFoodDetailsPresentation(product?.serving_size, i18n.language.startsWith('es'));


  const backgroundColor = isDark ? colors.backgroundDark : colors.background;
  const textColor = isDark ? colors.textDark : colors.text;
  const borderColor = isDark ? colors.borderDark : colors.border;
  const cardBackground = isDark ? colors.cardDark : colors.card;

  const loadViewData = useCallback(async () => {
    const generationCurrent = viewGeneration.current.begin();
    const isCurrent = () => generationCurrent() && usdaHydrationActive.current && latestViewRoute.current === viewRouteKey;
    if (!offData) {
      console.log('No offData provided');
      if (isCurrent()) setLoading(false);
      return;
    }

    try {
      let parsedProduct: OpenFoodFactsProduct = JSON.parse(offData);
      if (measured) {
        if (!isCurrent()) return;
        setProduct(parsedProduct);
        setPer100Macros(null);
        setIsFav(false);
        const recent=String(source)==='recent'?readScannedServingDiary((JSON.parse(offData) as Record<string, unknown>)._macrogoal_initial_measure_v1):null;
        setMeasuredUnit(recent?.key??'serving');
        setNumberOfServings(recent?.text??'1');
        viewLoadComplete.current = true;
        return;
      }
      // Provider-only records must never pass through canonical capture, gram inference or logging.
      if (sourceReadonly(parsedProduct)) {
        if (!isCurrent()) return;
        setProduct(parsedProduct);
        setPer100Macros(null);
        setIsFav(false);
        viewLoadComplete.current = true;
        return;
      }
      if(routeContext.recoverySaved==='1')parsedProduct._serving_authority='confirmed_correction';
      if(mode!=='edit'&&!itemId)void captureSelectedNutrition(parsedProduct,food_item_id).catch(()=>{});
      if(mode!=='edit'&&!itemId&&!searchPackageServing(parsedProduct)&&!preferredUsdaPortion(parsedProduct,mode,itemId)&&!exactFdcId(parsedProduct._usda_fdc_id)&&parsedProduct._db_id&&parsedProduct._serving_authority!=='confirmed_correction'&&!parsedProduct._manual_food_id){
        const catalogPortions=await resolveCatalogUsdaPortions(parsedProduct._db_id);
        if(!isCurrent())return;
        const identityName=(value:unknown)=>typeof value==='string'?value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' '):'';
        if(catalogPortions&&identityName(catalogPortions.foodDescription)===identityName(parsedProduct.product_name||parsedProduct.generic_name)){
          parsedProduct={...parsedProduct,_usda_fdc_id:catalogPortions.fdcId,_portion_evidence:catalogPortions.portionEvidence};
        }
      }
      const fdcId=exactFdcId(parsedProduct._usda_fdc_id);
      if (fdcId && !searchPackageServing(parsedProduct) && parsedProduct._serving_authority!=='confirmed_correction') {
        parsedProduct._usda_fdc_id=fdcId;
        if (!readUsdaPortions(parsedProduct._portion_evidence,parsedProduct._usda_fdc_id).length) {
          // Refocus resumes this route's initial hydration, not a new explicit capture.
          if (!viewSelectionRequest.current || viewSelectionRequest.current.route !== viewRouteKey) {
            viewSelectionRequest.current = { route: viewRouteKey, promise: persistUsdaSelection(parsedProduct) };
          }
          const selection = await viewSelectionRequest.current.promise;
          if (!isCurrent()) return;
          if (selection.status !== 'not_applicable' && selection.identity && await usdaIdentityIsCurrent(selection.identity)) {
            if (!isCurrent()) return;
            // Only the initial response may populate portions; late completion never resets edits.
            if (selection.portionEvidence !== undefined) parsedProduct._portion_evidence = selection.portionEvidence;
            if (selection.status === 'persisted') parsedProduct._db_id = selection.foodItemId;
          }
        }
        parsedProduct=normalizeUsdaProduct(parsedProduct);
      }
      if (!isCurrent()) return;
      // Ensure product_name is always populated — some OFacts entries have it in generic_name only
      if (!parsedProduct.product_name && parsedProduct.generic_name) {
        parsedProduct.product_name = parsedProduct.generic_name;
      }
      console.log('[FoodDetailsLayout] loadViewData — product_name:', parsedProduct.product_name, '| generic_name:', parsedProduct.generic_name);
      setProduct(parsedProduct);

      const nutrition = extractNutrition(parsedProduct);
      setPer100Macros({
        calories: safeNum(nutrition.calories),
        protein: safeNum(nutrition.protein),
        carbs: safeNum(nutrition.carbs),
        fats: safeNum(nutrition.fat),
        fiber: safeNum(nutrition.fiber),
      });
      const servingInfo = extractServingSize(parsedProduct);
      setFoodItemRef({ serving_size: servingInfo.grams, macros_per: '100g' });
      setServingUnit('serving');

      const totalGrams = resolveProductGrams(parsedProduct);
      console.log('[FoodDetails] loadViewData: totalGrams=', totalGrams, '| serving_quantity=', parsedProduct.serving_quantity, '| serving_size=', parsedProduct.serving_size);

      // Extract unit name and count from the serving_size string (display only)
      const servingSizeStr = typeof parsedProduct.serving_size === 'string' ? parsedProduct.serving_size.trim() : '';
      const { unitName, unitCount } = extractUnitFromString(servingSizeStr);

      const declared = searchPackageServing(parsedProduct);
      const practicalPortion=preferredUsdaPortion(parsedProduct,mode,itemId);
      if (declared && mode!=='edit' && !itemId) {
        setServingAmount(declared.grams);
        setNumberOfServings('1');
        setSelectedServingOptionKey('package_serving');
      } else if(practicalPortion){
        setServingAmount(practicalPortion.gramsPerUnit);
        setNumberOfServings('1');
        setSelectedServingOptionKey(practicalPortion.key);
      } else if (mode!=='edit' && !itemId && requiresSearchGramQuantity(parsedProduct, false)) {
        setServingAmount(1);
        setNumberOfServings('');
        setSelectedServingOptionKey('g');
      } else if (unitName && totalGrams > 0) {
        // We have a real unit — select natural_unit, set quantity to unitCount
        const gramsPerUnit = unitCount > 1 ? totalGrams / unitCount : totalGrams;
        const singular = singularizeUnit(unitName);
        console.log('[FoodDetails] loadViewData: natural unit detected from serving_size=', parsedProduct.serving_size, '→ singular=', singular, 'gramsPerUnit=', gramsPerUnit, 'unitCount=', unitCount, 'totalGrams=', totalGrams);
        setServingAmount(gramsPerUnit);
        setNumberOfServings('1');
        setSelectedServingOptionKey('natural_unit');
      } else {
        // No natural unit — default serving
        console.log('[FoodDetails] loadViewData: no natural unit, using default. totalGrams=', totalGrams);
        setServingAmount(totalGrams);
        setNumberOfServings('1');
        setSelectedServingOptionKey('default');
      }

      await checkFavoriteStatus(parsedProduct, isCurrent);
      if (isCurrent()) viewLoadComplete.current = true;
    } catch (error) {
      if (!isCurrent()) return;
      console.error('Error loading view data:', error);
      Alert.alert(t('common.error'), t('foodDetails.failedToAdd'));
    } finally {
      if (isCurrent()) setLoading(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offData, viewRouteKey]);

  // Helper: build a minimal OpenFoodFactsProduct from a food_items row
  const buildMockProductFromFoodItem = (
    foodItem: { name?: string; brand?: string; serving_size?: string | number; serving_quantity?: number; serving_unit?: string; serving_description?: string | null; serving_count?: number | null; nutriments?: Record<string, number> | null },
    food: { name: string; brand?: string; calories: number; protein: number; carbs: number; fats: number; fiber?: number; serving_amount: number; serving_unit: string }
  ): OpenFoodFactsProduct => {
    // serving_size is now TOTAL grams of one standard serving (new architecture).
    // serving_count tells how many units make up that total (e.g. 4 cookies = 29g total).
    let servingSize: string;
    const totalGrams = Number(foodItem.serving_size ?? foodItem.serving_quantity ?? food.serving_amount);
    const sc = Number(foodItem.serving_count) || 1;
    if (foodItem.serving_description) {
      const isNumericDesc = /^\d+(\.\d+)?\s*[a-z]*$/i.test(foodItem.serving_description.trim());
      if (isNumericDesc) {
        // serving_description is just a number+unit like "63g" — treat as no description
        servingSize = `1 serving (${totalGrams}g)`;
      } else if (sc > 1) {
        servingSize = `${sc} ${foodItem.serving_description} (${totalGrams} g)`;
      } else {
        servingSize = `1 ${foodItem.serving_description} (${totalGrams} g)`;
      }
    } else {
      // No serving_description — use a "1 serving (Xg)" format so extractUnitFromString
      // detects "serving" as the unit (Case B → key 'default') instead of treating it
      // as a continuous weight unit.
      servingSize = `1 serving (${totalGrams}g)`;
    }
    const servingQty = totalGrams;
    const n = (foodItem.nutriments ?? {}) as Record<string, number>;
    return {
      // Presentation-only legacy product: no package barcode has been resolved.
      code: '',
      product_name: foodItem.name ?? food.name,
      brands: foodItem.brand ?? food.brand ?? '',
      nutriments: {
        'energy-kcal_100g': n['energy-kcal_100g'] ?? n['energy-kcal'] ?? food.calories,
        proteins_100g: n['proteins_100g'] ?? n['proteins'] ?? food.protein,
        carbohydrates_100g: n['carbohydrates_100g'] ?? n['carbohydrates'] ?? food.carbs,
        fat_100g: n['fat_100g'] ?? n['fat'] ?? food.fats,
        fiber_100g: n['fiber_100g'] ?? n['fiber'] ?? food.fiber ?? undefined,
      },
      serving_size: servingSize,
      serving_quantity: servingQty,
    };
  };

  // Helper: build a minimal OpenFoodFactsProduct from a foods row (legacy path)
  const buildMockProductFromFoods = (
    food: { name: string; brand?: string | null; calories: number; protein: number; carbs: number; fats: number; fiber?: number | null; serving_amount: number; serving_unit: string },
    opts?: { serving_description?: string | null; serving_count?: number | null; quantity?: number | null; gramsPerUnit?: number | null }
  ): OpenFoodFactsProduct => {
    // Use gramsPerUnit when provided (e.g. from copy-from-previous where foods table stores per-100g)
    // so that servingOptions shows the correct "1 serving (Xg)" label instead of "1 serving (100g)".
    const servingAmount = opts?.gramsPerUnit ?? food.serving_amount ?? 100;
    const sc = opts?.serving_count ?? opts?.quantity ?? 1;
    const desc = opts?.serving_description ?? null;
    const servingSize = desc
      ? (sc > 1 ? `${sc} ${desc}s (${servingAmount}g)` : `1 ${desc} (${servingAmount}g)`)
      : `${servingAmount} ${food.serving_unit}`;
    return {
      // Presentation-only legacy product: do not invent a package identity.
      code: '',
      product_name: food.name,
      brands: food.brand ?? '',
      nutriments: {
        'energy-kcal_100g': food.calories,
        proteins_100g: food.protein,
        carbohydrates_100g: food.carbs,
        fat_100g: food.fats,
        fiber_100g: food.fiber ?? undefined,
      },
      serving_size: servingSize,
      serving_quantity: servingAmount,
    };
  };

  // Helper: extract per-100g values from a nutriments JSONB object and call setter
  const extractPer100FromNutriments = (
    nutriments: Record<string, number> | null | undefined,
    setter: (cals: number, protein: number, carbs: number, fats: number, fiber: number) => void
  ) => {
    if (!nutriments) return;
    const n = nutriments as Record<string, number>;
    setter(
      safeNum(n['energy-kcal_100g'] ?? n['energy-kcal'] ?? 0),
      safeNum(n['proteins_100g'] ?? n['proteins'] ?? 0),
      safeNum(n['carbohydrates_100g'] ?? n['carbohydrates'] ?? 0),
      safeNum(n['fat_100g'] ?? n['fat'] ?? 0),
      safeNum(n['fiber_100g'] ?? n['fiber'] ?? 0),
    );
  };

  const loadEditItem = useCallback(async () => {
    const generationCurrent = editGeneration.current.begin();
    const isCurrent = () => generationCurrent() && latestEditRoute.current === editRouteKey;
    const approvedProduct = recoveryProduct(offData, routeContext.recoverySaved === '1');
    if (!itemId) {
      setLoading(false);
      return;
    }

    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!isCurrent()) return;
      if (!user) {
        Alert.alert(t('common.error'), t('common.loggedIn'));
        router.back();
        return;
      }

      // Keep each query tied to its real table so joins and nullable fields stay typed.
      const result = itemTable === 'saved_meal_items'
        ? await supabase.from('saved_meal_items').select('*, foods!left(*)').eq('id', itemId).single()
        : await supabase.from('meal_items').select('*, foods!left(*)').eq('id', itemId).single();
      const { error } = result;
      const mealItem = result.data && ('saved_meal_id' in result.data
        ? savedMealForFoodDetails(result.data)
        : result.data);

      if (!isCurrent()) return;
      if (error || !mealItem) {
        console.error('Error loading meal item:', error);
        Alert.alert(t('common.error'), t('foodDetails.failedToAdd'));
        router.back();
        return;
      }

      const { data: { user: currentOwner } } = await supabase.auth.getUser();
      if (!isCurrent()) return;
      if (!currentOwner || currentOwner.id !== user.id) {
        setSavedCoachServing(null);
        return;
      }

      const savedData = 'off_data' in mealItem && mealItem.off_data && typeof mealItem.off_data==='object' && !Array.isArray(mealItem.off_data)
        ? mealItem.off_data as Record<string,unknown> : null;
      if (itemTable!=='saved_meal_items' && savedData && Object.prototype.hasOwnProperty.call(savedData,'_macrogoal_scan_volume_v1')) {
        const entry=readScannedServingDiary(savedData._macrogoal_scan_volume_v1);
        if (!entry) {
          // A broken measured snapshot must not fall through to the weighted-food editor.
          setProduct(null);
          Alert.alert(t('common.error'), t('foodDetails.failedToAdd'));
          router.back();
          return;
        }
        setSavedMeasuredEntry({route:editRouteKey,owner:user.id,entry,offData:savedData});
        setProduct({product_name:entry.portion.name,brands:entry.portion.brand} as OpenFoodFactsProduct);
        setPer100Macros(null);
        setIsFav(false);
        setMeasuredUnit(entry.key);
        setNumberOfServings(entry.text);
        return;
      }
      const recipeServing = itemTable !== 'saved_meal_items'
        ? recipeDiaryEditPortion(mealItem, i18n.language.startsWith('es') ? 'Porción' : 'Serving')
        : null;
      if (recipeServing) {
        const { portion, quantity } = recipeServing;
        const text=quantity.toLocaleString('en-US',{useGrouping:false,maximumSignificantDigits:15});
        setSavedMeasuredEntry({route:editRouteKey,owner:user.id,recipeQuantity:quantity,
          entry:{portion,rawPortion:null,key:'serving',text},offData:savedData??{}});
        setProduct({product_name:portion.name,brands:portion.brand} as OpenFoodFactsProduct);
        setPer100Macros(null);
        setIsFav(false);
        setMeasuredUnit('serving');
        setNumberOfServings(text);
        return;
      }
      setSavedMeasuredEntry(null);

      // Validate saved mass/count before exposing a product that could be saved again.
      const savedTablePortion = 'saved_meal_id' in mealItem ? savedMealPortionForDetails(mealItem) : null;

      // Use food_name/food_brand columns as fallback when foods JOIN is null
      const food = mealItem.foods ?? (
        mealItem.food_name
          ? {
              name: mealItem.food_name,
              brand: mealItem.food_brand ?? undefined,
              calories: mealItem.calories ?? 0,
              protein: mealItem.protein ?? 0,
              carbs: mealItem.carbs ?? 0,
              fats: mealItem.fats ?? 0,
              fiber: mealItem.fiber ?? 0,
              serving_amount: mealItem.grams ?? 100,
              serving_unit: mealItem.serving_description ?? 'g',
              user_created: false,
            }
          : mealItem.food_item_id
            ? {
                // food_item_id is present — real data will be loaded from food_items below
                // Use stored macro values as placeholder; they'll be overridden by the food_items fetch
                name: 'Loading...',
                brand: undefined,
                calories: mealItem.calories ?? 0,
                protein: mealItem.protein ?? 0,
                carbs: mealItem.carbs ?? 0,
                fats: mealItem.fats ?? 0,
                fiber: mealItem.fiber ?? 0,
                serving_amount: mealItem.grams ?? 100,
                serving_unit: mealItem.serving_description ?? 'g',
                user_created: false,
              }
            : null
      ) ?? (approvedProduct ? {name:approvedProduct.product_name,brand:approvedProduct.brands,calories:mealItem.calories??0,protein:mealItem.protein??0,carbs:mealItem.carbs??0,fats:mealItem.fats??0,fiber:mealItem.fiber??0,serving_amount:mealItem.grams??100,serving_unit:'g'} : null);
      if (!food) {
        Alert.alert(t('common.error'), t('foodDetails.failedToAdd'));
        router.back();
        return;
      }

      // Try to fetch richer serving/nutriment data from food_items when available
      let mockProduct: OpenFoodFactsProduct;
      let per100Cals = safeNum(food.calories);
      let per100Protein = safeNum(food.protein);
      let per100Carbs = safeNum(food.carbs);
      let per100Fats = safeNum(food.fats);
      let per100Fiber = safeNum(food.fiber || 0);

      let foodItem: any = null;
      if (mealItem.food_item_id) {
        const { data: fetchedFoodItem } = await supabase
          .from('food_items')
          .select('id, name, brand, barcode, calories, protein, carbs, fat, fiber, serving_size, serving_unit, serving_quantity, serving_description, serving_count, macros_per, nutriments, sugar_g, saturated_fat_g, polyunsaturated_fat_g, monounsaturated_fat_g, trans_fat_g, cholesterol_mg, sodium_mg, potassium_mg, calcium_mg, iron_mg, magnesium_mg, phosphorus_mg, zinc_mg, vitamin_a_mcg, vitamin_c_mg, vitamin_d_mcg, vitamin_e_mg, vitamin_k_mcg, vitamin_b1_mg, vitamin_b2_mg, vitamin_b3_mg, vitamin_b6_mg, vitamin_b12_mcg, folate_mcg, choline_mg, pantothenic_acid_mg, selenium_mcg, source, usda_fdc_id, data_quality_score, ingredients_text, allergens, off_data')
          .eq('id', mealItem.food_item_id)
          .single();
        if (!isCurrent()) return;
        foodItem = fetchedFoodItem;

        if (foodItem) {
          // Build mockProduct from individual columns
          const n = foodItem;
          // Prefer columns when serving_description is present (columns are source of truth)
          // Fall back to off_data.serving_size only when columns lack a description
          // Last resort: reconstruct from serving_size alone
          const servingSize = (n.serving_description && n.serving_size)
            ? (() => {
                const sc = Number(n.serving_count) || 1;
                const totalG = Number(n.serving_size);
                return `${sc} ${n.serving_description} (${totalG} g)`;
              })()
            : n.off_data?.serving_size
              ? String(n.off_data.serving_size)
              : n.serving_size ? `${n.serving_size} g` : undefined;
          mockProduct = {
            code: typeof n.barcode === 'string' ? n.barcode : '',
            product_name: n.name,
            brands: n.brand || undefined,
            serving_size: servingSize,
            serving_quantity: n.serving_size, // total grams
            _source: n.source,
            _usda_fdc_id: n.usda_fdc_id,
            _data_quality_score: n.data_quality_score,
            ingredients_text: n.ingredients_text,
            allergens_tags: n.allergens,
            nutriments: (() => {
              const totalGrams = Number(n.serving_size); // already total grams
              return {
                'energy-kcal_100g': n.macros_per === '100g' ? n.calories : (totalGrams ? (n.calories / totalGrams) * 100 : n.calories),
                'proteins_100g': n.macros_per === '100g' ? n.protein : (totalGrams ? (n.protein / totalGrams) * 100 : n.protein),
                'carbohydrates_100g': n.macros_per === '100g' ? n.carbs : (totalGrams ? (n.carbs / totalGrams) * 100 : n.carbs),
                'fat_100g': n.macros_per === '100g' ? n.fat : (totalGrams ? (n.fat / totalGrams) * 100 : n.fat),
                'fiber_100g': n.fiber == null ? undefined : n.macros_per === '100g' ? n.fiber : (totalGrams ? (n.fiber / totalGrams) * 100 : n.fiber),
                ...catalogPer100Nutrition(n),
              };
            })(),
          };
          // Derive per-100g macros from the built nutriments
          const nm = mockProduct.nutriments as Record<string, number | undefined>;
          per100Cals = safeNum(nm['energy-kcal_100g'] ?? food.calories);
          per100Protein = safeNum(nm['proteins_100g'] ?? food.protein);
          per100Carbs = safeNum(nm['carbohydrates_100g'] ?? food.carbs);
          per100Fats = safeNum(nm['fat_100g'] ?? food.fats);
          per100Fiber = safeNum(nm['fiber_100g'] ?? food.fiber ?? 0);
        } else {
          // food_item_id present but row not found — fall back to foods table
          // Compute gramsPerUnit from the saved grams/quantity so the mock product
          // reflects the actual serving size (not the per-100g foods table value).
          const fbGrams = mealItem.grams ?? 0;
          const fbQty = mealItem.quantity || 1;
          const fbGramsPerUnit = fbGrams > 0 ? fbGrams / fbQty : null;
          mockProduct = buildMockProductFromFoods(food, {
            serving_description: mealItem.serving_description ?? null,
            serving_count: mealItem.quantity ?? null,
            quantity: mealItem.quantity ?? null,
            gramsPerUnit: fbGramsPerUnit,
          });
        }
      } else {
        // No food_item_id — use foods table (legacy path)
        // Compute gramsPerUnit from the saved grams/quantity so the mock product
        // reflects the actual serving size (not the per-100g foods table value).
        const legacyGrams = mealItem.grams ?? 0;
        const legacyQty = mealItem.quantity || 1;
        const legacyGramsPerUnit = legacyGrams > 0 ? legacyGrams / legacyQty : null;
        mockProduct = buildMockProductFromFoods(food, {
          serving_description: mealItem.serving_description ?? null,
          serving_count: mealItem.quantity ?? null,
          quantity: mealItem.quantity ?? null,
          gramsPerUnit: legacyGramsPerUnit,
        });
      }

      // Approved recovery nutrition wins even when this diary item has an old/missing catalog link.
      // The diary item and its quantity/grams below are read-only and remain unchanged.
      const savedUsda = (savedData?._source === 'usda' && savedData._usda_mass_basis_v1 === '100g'||savedData?._source==='supabase') && !approvedProduct && savedData.nutriments &&
        typeof savedData.nutriments === 'object' && !Array.isArray(savedData.nutriments)
        ? savedData.nutriments as NonNullable<OpenFoodFactsProduct['nutriments']> : null;
      const validSavedUsdaMacros = savedUsda && ['energy-kcal_100g','proteins_100g','carbohydrates_100g','fat_100g']
        .every(key => typeof (savedUsda as Record<string, unknown>)[key] === 'number' &&
          Number.isFinite((savedUsda as Record<string, number>)[key]) && (savedUsda as Record<string, number>)[key] >= 0);
      if (savedUsda) {
        mockProduct = {...mockProduct, _source:savedData?._source==='usda'?'usda':'supabase', nutriments:{...mockProduct.nutriments, ...savedUsda}};
        if (validSavedUsdaMacros) {
          per100Cals=safeNum(savedUsda['energy-kcal_100g']);per100Protein=safeNum(savedUsda.proteins_100g);
          per100Carbs=safeNum(savedUsda.carbohydrates_100g);per100Fats=safeNum(savedUsda.fat_100g);per100Fiber=safeNum(savedUsda.fiber_100g);
        }
      }
      if (!approvedProduct && mealItem.fiber===null) {
        const clean={...mockProduct.nutriments};delete clean.fiber_100g;delete clean.fiber;
        mockProduct={...mockProduct,nutriments:clean};
        per100Fiber=0; // Display/scaling only; the missing datum is not persisted as zero.
      } else if (!approvedProduct && optionalFiber(mockProduct.nutriments)===null &&
          typeof mealItem.fiber==='number' && typeof mealItem.grams==='number' && mealItem.grams>0) {
        const originalFiber=scaleOptionalFiber(mealItem.fiber,100/mealItem.grams);
        if(originalFiber!==null){
          mockProduct={...mockProduct,nutriments:{...mockProduct.nutriments,fiber_100g:originalFiber}};
          per100Fiber=originalFiber;
        }
      }
      mockProduct = preferRecoveryProduct(mockProduct, approvedProduct);
      if (approvedProduct) {
        const nm = approvedProduct.nutriments;
        per100Cals=safeNum(nm['energy-kcal_100g']);per100Protein=safeNum(nm.proteins_100g);
        per100Carbs=safeNum(nm.carbohydrates_100g);per100Fats=safeNum(nm.fat_100g);per100Fiber=safeNum(nm.fiber_100g);
      }
      const privateDataItem=mealItem as any;
      const savedMealId=String(privateDataItem.id);
      const localCoachDetails=await loadCoachPrivateMealDetails(AsyncStorage,user.id,savedMealId);
      if (!isCurrent()) return;
      const privateLink=privateDataItem.off_data&&typeof privateDataItem.off_data==='object'?privateDataItem.off_data.coach_private_details:null;
      const hasPrivateLink=hasCoachPrivateDetailsReference(privateLink);
      const {data:{user:latestOwner}}=await supabase.auth.getUser();
      if (!isCurrent()) return;
      if(!latestOwner||latestOwner.id!==user.id){setSavedCoachServing(null);return;}
      setProduct(mockProduct);
      coachDetailsOwnerRef.current=user.id;setCoachDetailsOwner(user.id);setSavedCoachServing({owner:user.id,itemId:itemId!,description:typeof privateDataItem.serving_description==='string'?privateDataItem.serving_description:null,details:localCoachDetails});
      const mealDetailsService=coachDailyServices.experience;
       if(hasPrivateLink&&mealDetailsService){void mealDetailsService.savedDetails(savedMealId).then(async (resolved: CoachPrivateMealDetails | null)=>{if(!resolved)return;const {data:{user:resolvedOwner}}=await supabase.auth.getUser();if(!isCurrent()||!resolvedOwner||resolvedOwner.id!==user.id||coachDetailsOwnerRef.current!==user.id)return;const crossDeviceDetails={...resolved,ingredients:localCoachDetails?.ingredients??[],instructions:localCoachDetails?.instructions?.length?localCoachDetails.instructions:resolved.instructions,portion:localCoachDetails?.portion||resolved.portion,source:resolved.source??localCoachDetails?.source??null};setSavedCoachServing(current=>current!==null&&current.owner===user.id&&current.itemId===itemId?{...current,details:crossDeviceDetails}:current);}).catch(()=>{});}

      setPer100Macros({
        calories: per100Cals,
        protein: per100Protein,
        carbs: per100Carbs,
        fats: per100Fats,
        fiber: per100Fiber,
      });

      // Set foodItemRef so calculateMacros can use calcMacros with correct serving_size/macros_per
      if (!validSavedUsdaMacros && mealItem.food_item_id && foodItem?.serving_size) {
        setFoodItemRef({
          serving_size: safeNum(foodItem.serving_size, 100),
          macros_per: foodItem.macros_per ?? null,
        });
      } else {
        setFoodItemRef({ serving_size: 100, macros_per: '100g' });
      }

      // Both row contracts now expose total saved grams and the original count.
      const isSavedMealTable = (itemTable ?? 'meal_items') === 'saved_meal_items';
      let totalGrams: number;
      let rawQuantity: number;
      if ('saved_meal_id' in mealItem) {
        totalGrams = mealItem.grams;
        rawQuantity = mealItem.quantity;
      } else if (mealItem.grams != null && mealItem.grams > 0) {
        totalGrams = mealItem.grams;
        rawQuantity = mealItem.quantity || 1;
      } else if ((mealItem.calories ?? 0) > 0 && food.calories > 0) {
        // foods.calories is per-100g; invert: totalGrams = (item_calories / per100_calories) * 100
        totalGrams = ((mealItem.calories ?? 0) / food.calories) * 100;
        rawQuantity = mealItem.quantity || 1;
      } else {
        totalGrams = (mealItem.quantity || 1) * (food.serving_amount || 100);
        rawQuantity = mealItem.quantity || 1;
      }
      setServingUnit('serving');

      const desc = (mealItem.serving_description || '').toLowerCase().trim();
      const isContinuousUnit = /^\d+(\.\d+)?\s*(g|oz|lb|ml|tsp|tbsp|cup|fl\s*oz|teaspoon|tablespoon)\b/i.test(desc);

      savedOffDataRef.current = (mealItem as any).off_data && typeof (mealItem as any).off_data === 'object' ? (mealItem as any).off_data : null;
      const snapshot = readSavedPortion(savedOffDataRef.current?._macrogoal_selected_portion_v1,rawQuantity,totalGrams)
        || (isSavedMealTable ? readSavedPortionLabel(mealItem.serving_unit,rawQuantity,totalGrams) : null)
        || savedTablePortion;
      setSavedPortion(snapshot);
      if(snapshot){
        setServingAmount(snapshot.gramsPerUnit);
        setNumberOfServings(String(rawQuantity));
        setSelectedServingOptionKey('saved_portion');
        setEditDefaultGramsPerUnit(null);
      } else if (isContinuousUnit) {
        // Saved with a continuous unit (g/oz/lb/ml/tsp/tbsp/cup/fl oz) — servingAmount = gramsPerUnit,
        // numberOfServings = how many of those units were consumed.
        if (/\bg\b/.test(desc)) {
          setServingAmount(1);
          setNumberOfServings(totalGrams.toString());
          setSelectedServingOptionKey('g');
        } else if (/\boz\b/.test(desc) && !/fl\s*oz/i.test(desc)) {
          setServingAmount(28.35);
          setNumberOfServings((totalGrams / 28.35).toFixed(2));
          setSelectedServingOptionKey('oz');
        } else if (/\blb\b/.test(desc)) {
          setServingAmount(453.592);
          setNumberOfServings((totalGrams / 453.592).toFixed(2));
          setSelectedServingOptionKey('lb');
        } else if (/\bml\b/.test(desc)) {
          setServingAmount(1);
          setNumberOfServings(totalGrams.toString());
          setSelectedServingOptionKey('ml');
        } else if (/\btbsp\b|\btablespoon/i.test(desc)) {
          setServingAmount(15);
          setNumberOfServings((totalGrams / 15).toFixed(2));
          setSelectedServingOptionKey('tbsp');
        } else if (/\btsp\b|\bteaspoon/i.test(desc)) {
          setServingAmount(5);
          setNumberOfServings((totalGrams / 5).toFixed(2));
          setSelectedServingOptionKey('tsp');
        } else if (/\bcup\b/i.test(desc)) {
          setServingAmount(240);
          setNumberOfServings((totalGrams / 240).toFixed(2));
          setSelectedServingOptionKey('cup');
        } else if (/fl\s*oz/i.test(desc)) {
          setServingAmount(29.57);
          setNumberOfServings((totalGrams / 29.57).toFixed(2));
          setSelectedServingOptionKey('fl oz');
        } else {
          // unknown continuous — fall back to grams
          setServingAmount(1);
          setNumberOfServings(totalGrams.toString());
          setSelectedServingOptionKey('g');
        }
        setEditDefaultGramsPerUnit(null);
      } else {
        // Saved with a discrete unit (serving / cookie / slice / etc.)
        // gramsPerUnit = totalGrams / quantity — this is the canonical value.
        const gramsPerUnit = rawQuantity > 0 ? totalGrams / rawQuantity : totalGrams;
        setServingAmount(gramsPerUnit);
        setNumberOfServings(Math.max(1, rawQuantity).toString());

        // Try to extract the unit token from serving_description (e.g. "4 slices" → "slice")
        const unitMatch = desc.match(/^\d+(\.\d+)?\s+(.+)$/) || desc.match(/^(.+)$/);
        const rawUnit = unitMatch ? (unitMatch[2] || unitMatch[1] || '').trim() : '';
        const singularUnit = rawUnit ? singularizeUnit(rawUnit) : '';

        if (singularUnit && singularUnit !== 'serving' && singularUnit !== 'g') {
          // Natural unit detected — determine which key servingOptions will produce.
          // food_items path: check serving_count to distinguish Case A (>1 → natural_unit) vs Case B (===1 → default)
          const fiServingCount = foodItem?.serving_count ? Number(foodItem.serving_count) : 1;
          if (mealItem.food_item_id && fiServingCount > 1) {
            // Case A: servingOptions produces 'natural_serving' + 'natural_unit'
            setSelectedServingOptionKey('natural_unit');
            setEditDefaultGramsPerUnit(null);
          } else {
            // Case B (food_items, unitCount===1) or foods-table path: servingOptions produces 'default'
            setSelectedServingOptionKey('default');
            setEditDefaultGramsPerUnit(gramsPerUnit);
          }
        } else {
          // Default serving — CRITICAL: store gramsPerUnit so the 'default' picker option
          // is built with this value, keeping servingAmount and gramsPerUnit in sync.
          setSelectedServingOptionKey('default');
          setEditDefaultGramsPerUnit(gramsPerUnit);
        }
      }

      await checkFavoriteStatus(mockProduct, isCurrent);
    } catch (error) {
      if (!isCurrent()) return;
      if (itemTable === 'saved_meal_items') setProduct(null);
      console.error('Error in loadEditItem:', error);
      Alert.alert(t('common.error'), t('foodDetails.failedToAdd'));
      router.back();
    } finally {
      if (isCurrent()) setLoading(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemId, router, itemTable, offData, editRouteKey, routeContext.recoverySaved]);

  useFocusEffect(useCallback(() => {
    usdaHydrationActive.current = true;
    if (!itemId && mode === 'view' && !viewLoadComplete.current) void loadViewData();
    const generation = viewGeneration.current;
    return () => { usdaHydrationActive.current = false; generation.invalidate(); };
  }, [itemId, mode, loadViewData]));

  useEffect(() => {
    if (itemId) {
      // itemId always means edit/load from DB — mode may be empty when coming from Recent Foods
      console.log('[FoodDetailsLayout] loadEditItem triggered', { itemId, mode });
      loadEditItem();
    } else if (mode === 'edit') {
      loadEditItem();
    }
    return () => { editGeneration.current.invalidate(); };
  }, [mode, itemId, loadViewData, loadEditItem]);

  useEffect(() => {
    if (bannerQueue.length > 0) {
      Animated.sequence([
        Animated.timing(bannerOpacity, {
          toValue: 1,
          duration: 300,
          useNativeDriver: true,
        }),
        Animated.delay(2000),
        Animated.timing(bannerOpacity, {
          toValue: 0,
          duration: 300,
          useNativeDriver: true,
        }),
      ]).start(() => {
        setBannerQueue((prev) => prev.slice(1));
      });
    }
  }, [bannerQueue, bannerOpacity]);

  // Re-fetch food item data from DB when screen regains focus (e.g. after returning from
  // the correction flow in food-photo-capture). Only runs in view mode with a food_item_id.
  const isMountedRef = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (!isMountedRef.current) {
        // Skip the initial mount — data is already loaded by the useEffect above
        isMountedRef.current = true;
        return;
      }
      if (!food_item_id || mode !== 'view') return;
      // Search/scan already carries a coherent USDA snapshot; do not replace its selected grams.
      if(offData){try{if(JSON.parse(offData)._usda_fdc_id)return;}catch{}}

      let active = true;
      const requestedOffData = offData;
      console.log('[FoodDetailsLayout] useFocusEffect: re-fetching food_item id=', food_item_id);
      (async () => {
        try {
          const { data: fi } = await supabase
            .from('food_items')
            .select('id, name, brand, barcode, calories, protein, carbs, fat, fiber, serving_size, serving_unit, serving_quantity, serving_description, serving_count, macros_per, nutriments, sugar_g, saturated_fat_g, trans_fat_g, cholesterol_mg, sodium_mg, potassium_mg, calcium_mg, iron_mg, magnesium_mg, phosphorus_mg, zinc_mg, vitamin_a_mcg, vitamin_c_mg, vitamin_d_mcg, vitamin_e_mg, vitamin_k_mcg, vitamin_b1_mg, vitamin_b2_mg, vitamin_b3_mg, vitamin_b6_mg, vitamin_b12_mcg, folate_mcg, off_data, source, usda_fdc_id, data_quality_score, ingredients_text, allergens')
            .eq('id', food_item_id)
            .single();

          if (!active || latestOffData.current !== requestedOffData) return;
          if (!fi) {
            console.warn('[FoodDetailsLayout] useFocusEffect: food_item not found for id=', food_item_id);
            return;
          }

          console.log('[FoodDetailsLayout] useFocusEffect: refreshed food_item name=', fi.name, 'calories=', fi.calories);

          const n = fi as any;
          const totalGrams = Number(n.serving_size) || 100;
          const servingSize = (n.serving_description && n.serving_size)
            ? (() => {
                const sc = Number(n.serving_count) || 1;
                return `${sc} ${n.serving_description} (${totalGrams} g)`;
              })()
            : n.off_data?.serving_size
              ? String(n.off_data.serving_size)
              : n.serving_size ? `${n.serving_size} g` : undefined;

          const refreshedProduct: OpenFoodFactsProduct = {
            code: typeof n.barcode === 'string' ? n.barcode : '',
            product_name: n.name,
            brands: n.brand || undefined,
            serving_size: servingSize,
            serving_quantity: n.serving_size,
            _source: n.source,
            _usda_fdc_id: n.usda_fdc_id,
            _data_quality_score: n.data_quality_score,
            ingredients_text: n.ingredients_text,
            allergens_tags: n.allergens,
            nutriments: {
              'energy-kcal_100g': n.macros_per === '100g' ? n.calories : (totalGrams ? (n.calories / totalGrams) * 100 : n.calories),
              'proteins_100g': n.macros_per === '100g' ? n.protein : (totalGrams ? (n.protein / totalGrams) * 100 : n.protein),
              'carbohydrates_100g': n.macros_per === '100g' ? n.carbs : (totalGrams ? (n.carbs / totalGrams) * 100 : n.carbs),
              'fat_100g': n.macros_per === '100g' ? n.fat : (totalGrams ? (n.fat / totalGrams) * 100 : n.fat),
              'fiber_100g': n.fiber == null ? undefined : n.macros_per === '100g' ? n.fiber : (totalGrams ? (n.fiber / totalGrams) * 100 : n.fiber),
              'sugars_100g': n.sugar_g != null ? (n.macros_per === '100g' ? n.sugar_g : (totalGrams ? (n.sugar_g / totalGrams) * 100 : n.sugar_g)) : undefined,
              'saturated-fat_100g': n.saturated_fat_g != null ? (n.macros_per === '100g' ? n.saturated_fat_g : (totalGrams ? (n.saturated_fat_g / totalGrams) * 100 : n.saturated_fat_g)) : undefined,
              'sodium_100g': n.sodium_mg != null ? n.sodium_mg / 1000 : undefined,
              'potassium_100g': n.potassium_mg != null ? n.potassium_mg / 1000 : undefined,
              'calcium_100g': n.calcium_mg != null ? n.calcium_mg / 1000 : undefined,
              'iron_100g': n.iron_mg != null ? n.iron_mg / 1000 : undefined,
              'vitamin-c_100g': n.vitamin_c_mg != null ? n.vitamin_c_mg / 1000 : undefined,
              'vitamin-a_100g': n.vitamin_a_mcg != null ? n.vitamin_a_mcg / 1000000 : undefined,
              'vitamin-d_100g': n.vitamin_d_mcg != null ? n.vitamin_d_mcg / 1000000 : undefined,
              'vitamin-e_100g': n.vitamin_e_mg != null ? n.vitamin_e_mg / 1000 : undefined,
              'vitamin-k_100g': n.vitamin_k_mcg != null ? n.vitamin_k_mcg / 1000000 : undefined,
              'vitamin-b6_100g': n.vitamin_b6_mg != null ? n.vitamin_b6_mg / 1000 : undefined,
              'vitamin-b12_100g': n.vitamin_b12_mcg != null ? n.vitamin_b12_mcg / 1000000 : undefined,
              'folate_100g': n.folate_mcg != null ? n.folate_mcg / 1000000 : undefined,
              'magnesium_100g': n.magnesium_mg != null ? n.magnesium_mg / 1000 : undefined,
              'phosphorus_100g': n.phosphorus_mg != null ? n.phosphorus_mg / 1000 : undefined,
              'zinc_100g': n.zinc_mg != null ? n.zinc_mg / 1000 : undefined,
              'cholesterol_100g': n.cholesterol_mg != null ? n.cholesterol_mg / 1000 : undefined,
            },
          };

          setProduct(refreshedProduct);

          const nm = refreshedProduct.nutriments as Record<string, number | undefined>;
          setPer100Macros({
            calories: safeNum(nm['energy-kcal_100g']),
            protein: safeNum(nm['proteins_100g']),
            carbs: safeNum(nm['carbohydrates_100g']),
            fats: safeNum(nm['fat_100g']),
            fiber: safeNum(nm['fiber_100g']),
          });
          setFoodItemRef({
            serving_size: safeNum(n.serving_size, 100),
            macros_per: n.macros_per ?? '100g',
          });

          // Reset serving selection to default based on refreshed data
          const { unitName, unitCount } = extractUnitFromString(servingSize ?? '');
          if (unitName && totalGrams > 0) {
            const gramsPerUnit = unitCount > 1 ? totalGrams / unitCount : totalGrams;
            setServingAmount(gramsPerUnit);
            setNumberOfServings(unitCount > 1 ? String(unitCount) : '1');
            setSelectedServingOptionKey('natural_unit');
          } else {
            setServingAmount(totalGrams);
            setNumberOfServings('1');
            setSelectedServingOptionKey('default');
          }
        } catch (err) {
          if (active && latestOffData.current === requestedOffData) console.warn('[FoodDetailsLayout] useFocusEffect: refresh error (silenced):', err);
        }
      })();
      return () => { active = false; };
    }, [food_item_id, mode, offData])
  );

  const checkFavoriteStatus = async (prod: OpenFoodFactsProduct, isCurrent = () => true) => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const foodCode = catalogPackageBarcode(prod) || undefined;
      const foodSource = foodCode ? 'barcode' : 'library';
      const favStatus = await isFavorite(user.id, foodSource, foodCode, prod.product_name, prod.brands || undefined)
        || (!foodCode && !!prod.code && await isFavorite(user.id, 'barcode', prod.code, prod.product_name, prod.brands || undefined));
      console.log('[FoodDetails] checkFavoriteStatus result:', favStatus, 'for', prod.product_name);
      if (isCurrent()) setIsFav(favStatus);
    } catch (error) {
      console.error('[FoodDetails] Error checking favorite status:', error);
    }
  };

  const handleToggleFavorite = async () => {
    if (sourceRouteReadonly(offData) || sourceReadonly(product)) return;
    console.log('[FoodDetails] Favorite button pressed, current isFav:', isFav);
    if (!product) {
      console.log('[FoodDetails] handleToggleFavorite: no product, aborting');
      return;
    }

    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        Alert.alert(t('common.error'), t('common.loggedIn'));
        return;
      }

      const nutrition = extractNutrition(product);
      const servingInfo = extractServingSize(product);
      const foodCode = catalogPackageBarcode(product) || undefined;
      const foodSource = foodCode ? 'barcode' : 'library';

      console.log('[FoodDetails] Toggling favorite for:', product.product_name, 'source:', foodSource, 'code:', foodCode);

      // Legacy internal-code favorites can still be removed, but new saves never create one.
      const legacyFavorite = !foodCode && !!product.code && await isFavorite(user.id,'barcode',product.code,product.product_name,product.brands || undefined);
      const newFavStatus = await toggleFavorite(
        user.id,
        legacyFavorite ? 'barcode' : foodSource,
        legacyFavorite ? product.code : foodCode,
        {
          food_name: product.product_name || product.generic_name || 'Unknown Product',
          brand: product.brands || undefined,
          per100_calories: safeNum(nutrition.calories),
          per100_protein: safeNum(nutrition.protein),
          per100_carbs: safeNum(nutrition.carbs),
          per100_fat: safeNum(nutrition.fat),
          per100_fiber: optionalFiber(product.nutriments),
          serving_size: servingInfo.description,
          serving_unit: 'g',
          default_grams: servingInfo.grams,
          food_item_id: product._db_id||undefined,
          nutrition_snapshot: nutritionForReuse(product),
        }
      );

      console.log('[FoodDetails] toggleFavorite returned:', newFavStatus);
      setIsFav(newFavStatus);

      const message = newFavStatus ? t('foodDetails.addedToFavorites') : t('foodDetails.removedFromFavorites');
      setBannerQueue((prev) => [...prev, { id: Date.now(), message, timestamp: Date.now() }]);
    } catch (error) {
      console.error('[FoodDetails] Error toggling favorite:', error);
      Alert.alert(t('common.error'), t('foodDetails.failedToAdd'));
    }
  };

  const handleServingOptionChange = (option: ServingOption) => {
    // Use the currently selected option's gramsPerUnit (not stale servingAmount state)
    // to accurately compute total grams before switching units.
    const currentOption =
      servingOptions.find((o) => o.key === selectedServingOptionKey) ?? servingOptions[0];
    const currentGramsPerUnit = currentOption?.gramsPerUnit ?? servingAmount;
    const quantity = positiveServingQuantity(numberOfServings);
    if (quantity === null) {
      setServingAmount(option.gramsPerUnit);
      setNumberOfServings('');
      setSelectedServingOptionKey(option.key);
      return;
    }
    const totalGrams = currentGramsPerUnit * quantity;
    const newNumberOfServings = totalGrams / option.gramsPerUnit;
    console.log('[FoodDetails] Serving unit changed to:', option.label, 'gramsPerUnit=', option.gramsPerUnit, 'currentGramsPerUnit=', currentGramsPerUnit, 'totalGrams=', totalGrams, 'newNumberOfServings=', newNumberOfServings);
    setServingAmount(option.gramsPerUnit);
    // Switching units preserves the amount eaten, including fractions of a slice.
    setNumberOfServings(newNumberOfServings.toLocaleString('en-US', {useGrouping:false, maximumSignificantDigits:15}));
    setSelectedServingOptionKey(option.key);
  };

  const handleNumberOfServingsChange = (newServings: string) => {
    console.log('[FoodDetails] Number of servings changed to:', newServings);
    setNumberOfServings(newServings);
  };

  const getTotalGrams = (): number => {
    const servings = positiveServingQuantity(numberOfServings) ?? 0;
    return servingAmount * servings;
  };

  const calculateMacros = (forDisplay = false) => {
    if (!per100Macros) {
      return { calories: 0, protein: 0, carbs: 0, fats: 0, fiber: 0 };
    }
    const totalGrams = getTotalGrams();
    const fi = {
      calories: per100Macros.calories,
      protein: per100Macros.protein,
      carbs: per100Macros.carbs,
      fat: per100Macros.fats,
      fiber: per100Macros.fiber,
      // These values are already normalized by every loader. Never reuse the DB basis.
      serving_size: 100,
      macros_per: '100g',
    };
    const result = calcMacros(fi, totalGrams);
    return {
      calories: forDisplay ? Math.round(result.calories) : result.calories,
      protein: forDisplay ? macroDisplayGrams(result.protein) : result.protein,
      carbs: forDisplay ? macroDisplayGrams(result.carbs) : result.carbs,
      fats: forDisplay ? macroDisplayGrams(result.fat) : result.fat,
      fiber: forDisplay ? macroDisplayGrams(result.fiber) : result.fiber,
    };
  };

  /**
   * Upsert an OFacts product into food_items and return its id.
   * Uses select-then-insert/update to avoid relying on a unique constraint.
   * Returns null if the product has no usable name.
   */
  const upsertFoodItem = async (prod: OpenFoodFactsProduct): Promise<string | null> => {
    if (sourceRouteReadonly(offData) || sourceReadonly(prod)) return null;
    // USDA IDs are not barcodes. Existing provider rows are never overwritten by a client snapshot.
    if(prod._usda_fdc_id){
      const {data}=await (supabase as SupabaseClient).from('food_items').select('id').eq('usda_fdc_id',prod._usda_fdc_id).maybeSingle();
      return data?.id??null;
    }
    const barcode = catalogPackageBarcode(prod);
    const pName = (prod.product_name || prod.generic_name || '').trim();
    const pBrand = (prod.brands || '').trim() || null;
    if (!pName) return null;

    // food_items is exclusively for externally verified foods.
    // Only save if the product has a real external identifier.
    const hasExternalSource =
      !!(prod.code?.trim()) ||          // barcode from scan or OFacts
      !!(prod._usda_fdc_id?.trim()) ||  // came from USDA search
      !!(prod._off_id?.trim());         // came from OFacts with explicit id

    if (!hasExternalSource) {
      console.log('[FoodDetails] upsertFoodItem: skipped — no external source (user-created or AI-estimated food)');
      return null;
    }

    const servingInfo = extractServingSize(prod);
    const { description: servingDesc, count: servingCountVal } = parseServingString(prod.serving_size);
    // serving_quantity is the authoritative gram value — use it directly if available
    const totalServingGrams = prod.serving_quantity
      ? parseFloat(String(prod.serving_quantity))
      : servingInfo.grams * (servingCountVal ?? 1);
    // Macros must be per 100g — food_items.macros_per is always "100g"
    const nutrition = extractNutrition(prod);

    console.log('[FoodDetails] upsertFoodItem: serving_description=', servingDesc, 'serving_count=', servingCountVal, 'totalServingGrams=', totalServingGrams, 'for', pName);

    let payload = {
      name: pName,
      brand: pBrand,
      barcode: barcode,
      macros_per: '100g',
      serving_size: totalServingGrams,  // TOTAL grams of one standard serving (not per-unit)
      serving_unit: 'g',
      serving_quantity: null as null,
      serving_description: servingDesc,
      serving_count: servingCountVal,
      calories: safeNum(nutrition.calories),
      protein: safeNum(nutrition.protein),
      carbs: safeNum(nutrition.carbs),
      fat: safeNum(nutrition.fat),
      fiber: optionalFiber(prod.nutriments),
      nutriments: prod.nutriments || null,
      nutriscore_grade: (prod.nutriscore_grade || prod.nutrition_grade_fr || null)?.toLowerCase() || null,
      off_data: (() => {
        // Build canonical serving_size to avoid storing corrupted strings (e.g. "1 4 cookies (7.25 g)")
        const canonicalServingSize = servingDesc && servingCountVal && servingCountVal > 1
          ? `${servingCountVal} ${servingDesc} (${totalServingGrams} g)`
          : servingDesc
            ? `1 ${servingDesc} (${totalServingGrams} g)`
            : `${totalServingGrams} g`;
        console.log('[FoodDetails] upsertFoodItem: canonical serving_size=', canonicalServingSize);
        return foodJsonSnapshot({ ...prod, serving_size: canonicalServingSize });
      })(),
    };

    // ── Pre-save validation: catch corrupted values before they reach the DB ──
    const validationErrors: string[] = [];

    // serving_description must not contain digits
    if (payload.serving_description && /\d/.test(payload.serving_description)) {
      validationErrors.push(`serving_description contains digits: "${payload.serving_description}"`);
      // Strip leading number+space from description (e.g. "4 cookies" → "cookies")
      payload.serving_description = payload.serving_description.replace(/^\d+(\.\d+)?\s+/, '').trim() || null;
    }

    // serving_size must be total grams (reasonable range: 0.1g – 2000g)
    if (payload.serving_size <= 0 || payload.serving_size > 2000) {
      validationErrors.push(`serving_size out of range: ${payload.serving_size}`);
      // Clamp to totalServingGrams as fallback
      payload.serving_size = totalServingGrams;
    }

    // serving_count must be positive integer if set
    if (payload.serving_count !== null && (payload.serving_count < 1 || !Number.isFinite(payload.serving_count))) {
      validationErrors.push(`serving_count invalid: ${payload.serving_count}`);
      payload.serving_count = null;
    }

    // macros must be non-negative finite numbers
    const macroFields = ['calories', 'protein', 'carbs', 'fat'] as const;
    for (const field of macroFields) {
      const val = payload[field] as number;
      if (val < 0 || !Number.isFinite(val)) {
        validationErrors.push(`${field} invalid: ${val}`);
        (payload as Record<string, unknown>)[field] = 0;
      }
    }

    if (validationErrors.length > 0) {
      console.warn('[FoodDetails] upsertFoodItem: validation corrections applied:', validationErrors);
    }
    // ── End validation ──

    // 1. Try to find by barcode first (most reliable dedup key)
    if (barcode) {
      const { data: existing } = await supabase
        .from('food_items')
        .select('id')
        .eq('barcode', barcode)
        .maybeSingle();
      if (existing) {
        console.log('[FoodDetails] upsertFoodItem: found by barcode, id=', existing.id);
        // Normal selection never overwrites catalog evidence or confirmed corrections.
        return existing.id;
      }
    }

    // Names do not establish provider identity or an equivalent formulation.
    if (!barcode) return null;

    // 3. Insert new row
    const { data: inserted, error: insertErr } = await supabase
      .from('food_items')
      .insert(payload)
      .select('id')
      .single();
    if (insertErr || !inserted) {
      console.error('[FoodDetails] upsertFoodItem: insert error:', insertErr);
      return null;
    }
    console.log('[FoodDetails] upsertFoodItem: inserted new food_item, id=', inserted.id);
    return inserted.id;
  };


  const assertScanDiaryOwner=(owner:string)=>{
    if(hasScanDiaryKey&&(source!=='barcode'||!canUseScanDiary(routeContext)||!readScanDiaryOnlyPreview(scanDiaryKey,owner,offData)))throw Error('scan_diary_preview_invalid');
  };
  const saveMeasuredToMeal=async()=>{
    if (!measured || !measuredValues || !measuredCanSave || measuredSaving.current) return;
    const diaryFields=scannedServingDiaryFields(measured,numberOfServings,measuredUnit);
    if(!diaryFields)return;
    const {serving_description,serving_unit,...consumption}=diaryFields;
    measuredSaving.current=true;
    setIsMeasuredSaving(true);
    const {quantity,grams,calories,protein,carbs,fats,fiber}=measuredValues;
    let saved=false;
    try {
      const {data:{user}}=await supabase.auth.getUser();
      if(!user)throw Error('auth');
      assertScanDiaryOwner(user.id);
      if(measuredEdit){
        if(!itemId||user.id!==measuredEdit.owner||latestEditRoute.current!==measuredEdit.route)throw Error('scan_diary_preview_invalid');
        if (measuredEdit.recipeQuantity !== undefined) {
          const {error}=await supabase.from('meal_items').update({
            grams:null,quantity,calories,protein,carbs,fats,fiber,serving_unit:'serving',
            serving_description:t('localization.screens.servingCount',{count:quantity,quantity:quantity.toLocaleString(getAppLocale())}),
          }).eq('id',itemId).eq('quantity',measuredEdit.recipeQuantity).is('grams',null).select('id').single();
          if(error)throw error;
          saved=true;
          if(latestEditRoute.current===measuredEdit.route){onSaveComplete?.();router.back();}
          return;
        }
        const {error}=await supabase.from('meal_items').update({
          grams,quantity,serving_description,serving_unit,calories,protein,carbs,fats,
          fiber,
          off_data:foodJsonSnapshot({...measuredEdit.offData,_macrogoal_scan_volume_v1:{portion:measuredEdit.entry.rawPortion,...consumption}}),
        }).eq('id',itemId);
        if(error)throw error;
        saved=true;
        if(latestEditRoute.current===measuredEdit.route){onSaveComplete?.();router.back();}
        return;
      }
      if(onMealPlanSave){
        if(hasScanDiaryKey)throw Error('scan_diary_preview_invalid');
        const rawPortion=JSON.parse(offData??'{}')._macrogoal_measured_portion_v1;
        const nutrition_snapshot=nutritionForReuse({_macrogoal_scan_volume_v1:{portion:rawPortion,...consumption}});
        await onMealPlanSave({food_name:measured.name,brand:measured.brand,quantity,...(grams===null?{}:{grams}),serving_description,serving_unit,
          nutrition_snapshot,calories,protein,carbs,fats,...(fiber===null?{}:{fiber})});
        saved=true;
        return;
      }
      const targetDate=date||toLocalDateString(new Date());
      const meal_type=mealType||'breakfast';
      const mealLookup=()=>supabase.from('meals').select('id').eq('user_id',user.id).eq('date',targetDate).eq('meal_type',meal_type).maybeSingle();
      const {data:existing,error:lookupError}=await mealLookup();
      if(lookupError)throw lookupError;
      let mealId=existing?.id;
      if(!mealId){
        const {data,error}=await supabase.from('meals').insert([{user_id:user.id,date:targetDate,meal_type}]).select('id').single();
        if(error&&error.code!=='23505')throw error;
        mealId=data?.id??(await mealLookup()).data?.id;
      }
      if(!mealId)throw Error('meal_not_found');
      const rawPortion=JSON.parse(offData??'{}')._macrogoal_measured_portion_v1;
      const {error}=await supabase.from('meal_items').insert([{
        meal_id:mealId,food_name:measured.name,food_brand:measured.brand||null,
        grams,quantity,serving_description,serving_unit,calories,protein,carbs,fats,
        fiber,
        off_data:{_macrogoal_scan_volume_v1:{portion:rawPortion,...consumption}},
      }]);
      if(error)throw error;
      saved=true;
      router.back();
    }catch {
      Alert.alert(t('common.error'), t('foodDetails.failedToAdd'));
    }finally{
      if(!saved)measuredSaving.current=false;
      setIsMeasuredSaving(false);
    }
  };

  const handleSave = async () => {
    if (sourceRouteReadonly(offData) || sourceReadonly(product)) return;
    if (measured) {await saveMeasuredToMeal();return;}
    if(hasScanDiaryKey&&(scanDiarySaveLock.current||source!=='barcode'||itemId||onMealPlanSave||mode!=='view'||!canUseScanDiary({...routeContext,context})))return;
    console.log('[FoodDetails] Save button pressed');
    if (!product || positiveServingQuantity(numberOfServings) === null || !Number.isFinite(getTotalGrams()) || getTotalGrams() <= 0) return;

    // ── Ingredient mode: save to global bridge and go back ──
    if (mode === 'ingredient') {
      const totalGrams = getTotalGrams();
      const macros = calculateMacros();
      const foodName = (product.product_name || product.generic_name || 'Unknown Product').trim();
      const ingredient = {
        name: foodName,
        grams: totalGrams,
        kcal: macros.calories,
        protein: macros.protein,
        carbs: macros.carbs,
        fat: macros.fats,
        fiber:optionalFiber(product.nutriments)==null?null:macros.fiber,
        nutrition_snapshot:nutritionForReuse(product),
      };
      (globalThis as any).__pendingIngredient = ingredient;
      router.back();
      return;
    }

    if(hasScanDiaryKey)scanDiarySaveLock.current=true;
    let previewSaved=false;
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        Alert.alert(t('common.error'), t('common.loggedIn'));
        return;
      }
      assertScanDiaryOwner(user.id);

      const totalGrams = getTotalGrams();
      const macros = calculateMacros();
      // per-100g nutrition for the foods table (never scaled)
      const nutrition = extractNutrition(product);
      const servingInfo = extractServingSize(product);

      // Build a human-readable serving description using formatServing for proper pluralization.
      // - For 'default' (discrete unit e.g. "slice", "cookie"): multiply numberOfServings by the
      //   food's base serving amount and format with the base unit. E.g. 6 × "1 slice" → "6 slices".
      // - For continuous units (g/oz/lb): show the total amount in the selected unit.
      const baseServing = extractServingSize(product);
      const servingsCountForDisplay = positiveServingQuantity(numberOfServings) ?? 0;

      const verifiedPortions = product._serving_authority==='confirmed_correction' ? [] : readProductPracticalPortions(product);
      const declared = searchPackageServing(product);
      const selectedPortion = selectedServingOptionKey === 'package_serving' && declared
        ? {description:declared.description,gramsPerUnit:declared.grams}
        : selectedServingOptionKey === 'saved_portion' ? savedPortion
        : selectedServingOptionKey.startsWith('portion:') ? (()=>{const p=readProductPracticalPortions(product).find(p=>'portion:'+p.key===selectedServingOptionKey);return p?{description:p.description,gramsPerUnit:p.grams/p.amount}:null;})()
        : ['default','natural_unit'].includes(selectedServingOptionKey) && verifiedPortions.length===1 ? {description:verifiedPortions[0].description,gramsPerUnit:verifiedPortions[0].grams/verifiedPortions[0].amount} : null;
      const portionSnapshot = selectedPortion ? savedPortionSnapshot(selectedPortion.description,servingsCountForDisplay,totalGrams) : null;
      const saveOffData = foodJsonSnapshot({...(mode==='edit'?savedOffDataRef.current:product),_macrogoal_selected_portion_v1:portionSnapshot});
      let servingDescription: string;
      if (selectedPortion) {
        servingDescription=portionDescription(selectedPortion.description,servingsCountForDisplay,totalGrams);
      } else if (selectedServingOptionKey === 'default') {
        // Use the label from the 'default' servingOption to extract the unit name.
        // This is more reliable than baseServing.description in edit mode because
        // buildMockProductFromFoodItem may produce a plain-grams description (e.g. "50 g")
        // when food_items.serving_description is null, causing the wrong unit to be saved.
        const defaultOpt = servingOptions.find((o) => o.key === 'default');
        const defaultLabel = defaultOpt ? defaultOpt.label : '';
        // Strip trailing "(Xg)" or "(X g)" from the label, then extract the unit word.
        // e.g. "1 Egg (50g)" → "1 Egg" → unit = "Egg"
        //      "1 Slice (13g)" → "1 Slice" → unit = "Slice"
        //      "1 serving (100g)" → "1 serving" → unit = "serving"
        const labelWithoutGrams = defaultLabel.replace(/\s*\(\d+(\.\d+)?\s*g\)$/i, '').trim();
        const labelUnitMatch = labelWithoutGrams.match(/^[\d.]+\s+(.+)$/);
        let defaultUnit = labelUnitMatch ? labelUnitMatch[1].trim() : '';
        // Singularize so formatServing can re-pluralize correctly
        if (defaultUnit.length > 2 && defaultUnit.endsWith('s') && !['oz', 'lbs', 'tbs'].includes(defaultUnit.toLowerCase())) {
          defaultUnit = defaultUnit.slice(0, -1);
        }
        // Fall back to baseServing.description logic only when unit is empty or looks like a plain
        // weight string (e.g. "50 g"). Do NOT fall back when unit is "serving" — after Fix 1,
        // "serving" is a valid discrete unit that formatServing handles correctly.
        const weightUnitPattern = /^(g|oz|ml|kg|lb|lbs)$/i;
        const useFallback = !defaultUnit || weightUnitPattern.test(defaultUnit) || /^\d+\s*g$/i.test(defaultLabel);
        if (useFallback) {
          const baseDescMatch = (baseServing.description || '').match(/^([\d.]+)\s*(.+)$/);
          const baseAmount = baseDescMatch ? parseFloat(baseDescMatch[1]) : 1;
          let baseUnit = baseDescMatch ? baseDescMatch[2].trim() : 'serving';
          if (baseUnit.length > 2 && baseUnit.endsWith('s') && !['oz', 'lbs', 'tbs'].includes(baseUnit.toLowerCase())) {
            baseUnit = baseUnit.slice(0, -1);
          }
          const totalUnits = servingsCountForDisplay * baseAmount;
          servingDescription = formatServing(totalUnits, baseUnit);
        } else {
          servingDescription = formatServing(servingsCountForDisplay, defaultUnit);
        }
      } else if (selectedServingOptionKey === 'natural_unit' || selectedServingOptionKey === 'natural_serving') {
        // Natural unit (e.g. "1 cookie", "4 cookies") — extract unit word from the option label
        const currentOpt = servingOptions.find((o) => o.key === selectedServingOptionKey);
        const optLabel = currentOpt ? currentOpt.label : '1 serving';
        const naturalMatch = optLabel.match(/^([\d.]+)\s+(.+)$/);
        let naturalUnit = naturalMatch ? naturalMatch[2].trim() : 'serving';
        // Singularize if already plural so formatServing can re-pluralize correctly
        if (naturalUnit.length > 2 && naturalUnit.endsWith('s') && !['oz', 'lbs', 'tbs'].includes(naturalUnit.toLowerCase())) {
          naturalUnit = naturalUnit.slice(0, -1);
        }
        servingDescription = formatServing(servingsCountForDisplay, naturalUnit);
      } else {
        // Continuous unit (g/oz/lb/ml/tsp/tbsp/cup/fl oz). numberOfServings is the count in the selected unit.
        const unitSuffix =
          selectedServingOptionKey === 'oz'    ? 'oz' :
          selectedServingOptionKey === 'lb'    ? 'lb' :
          selectedServingOptionKey === 'ml'    ? 'ml' :
          selectedServingOptionKey === 'tsp'   ? 'tsp' :
          selectedServingOptionKey === 'tbsp'  ? 'tbsp' :
          selectedServingOptionKey === 'cup'   ? 'cup' :
          selectedServingOptionKey === 'fl oz' ? 'fl oz' :
          'g';
        servingDescription = formatServing(servingsCountForDisplay, unitSuffix);
      }

      // Meal-plan mode: delegate to onMealPlanSave callback
      if (onMealPlanSave) {
        const foodName = (product.product_name || product.generic_name || 'Unknown Product').trim();
        const foodBrand = (product.brands || '').trim() || undefined;
        const safeMacros = {
          calories: safeNum(macros.calories),
          protein: safeNum(macros.protein),
          carbs: safeNum(macros.carbs),
          fats: safeNum(macros.fats),
          fiber: scaleOptionalFiber(optionalFiber(product.nutriments),totalGrams/100) ?? undefined,
        };
        await onMealPlanSave({
          food_name: foodName,
          brand: foodBrand,
          quantity: positiveServingQuantity(numberOfServings) ?? 0,
          grams: totalGrams,
          serving_description: servingDescription,
          nutrition_snapshot:nutritionForReuse(saveOffData,servingsCountForDisplay,totalGrams),
          food_item_id:product._db_id || undefined,
          calories: safeMacros.calories,
          protein: safeMacros.protein,
          carbs: safeMacros.carbs,
          fats: safeMacros.fats,
          fiber: safeMacros.fiber,
        });
        return;
      }

      // Ensure all macro values sent to DB are finite numbers, never NaN/null
      const safeMacros = {
        calories: safeNum(macros.calories),
        protein: safeNum(macros.protein),
        carbs: safeNum(macros.carbs),
        fats: safeNum(macros.fats),
        fiber: scaleOptionalFiber(optionalFiber(product.nutriments),totalGrams/100),
      };

      if (mode === 'edit' && itemId) {
        const quantity = positiveServingQuantity(numberOfServings) ?? 0;
        const { error } = itemTable === 'saved_meal_items'
          ? await supabase.from('saved_meal_items').update({...savedMealFoodUpdate({
              ...safeMacros, quantity, grams: totalGrams, servingDescription,
            }),nutrition_snapshot:nutritionForReuse(saveOffData,quantity,totalGrams)}).eq('id', itemId)
          : await supabase.from('meal_items').update({
              quantity,
              ...safeMacros,
              serving_description: servingDescription,
              grams: totalGrams,
              ...(portionSnapshot || savedOffDataRef.current?._macrogoal_selected_portion_v1 ? {off_data:saveOffData} : {}),
            }).eq('id', itemId);

        if (error) {
          console.error('Error updating meal item:', error);
          Alert.alert(t('common.error'), t('foodDetails.failedToAdd'));
          return;
        }

        setBannerQueue((prev) => [...prev, { id: Date.now(), message: t('foodDetails.foodUpdated'), timestamp: Date.now() }]);

        if (onSaveComplete) {
          onSaveComplete();
        }

        setTimeout(() => {
          router.back();
        }, 500);
      } else {
        // Sanitize food name — product_name can be undefined from OpenFoodFacts
        const foodName = (product.product_name || product.generic_name || 'Unknown Product').trim();
        const foodBrand = (product.brands || '').trim();
        // barcode may be undefined for search results; only include when present
        const foodBarcode = catalogPackageBarcode(product);
        let manualFoodId: string | null = null;
        if(!hasScanDiaryKey&&product._manual_food_id){
          if(product._manual_owner_id!==user.id)throw Error('manual_owner_changed');
          const {data:owned,error}=await supabase.from('foods').select('id,serving_amount,serving_unit,calories,protein,carbs,fats,fiber').eq('id',product._manual_food_id).eq('created_by',user.id).maybeSingle();
          if(error||!owned||owned.serving_amount!==100||owned.serving_unit!=='g'||owned.calories!==nutrition.calories||owned.protein!==nutrition.protein||owned.carbs!==nutrition.carbs||owned.fats!==nutrition.fat||owned.fiber!==nutrition.fiber)throw Error('manual_food_changed');
          manualFoodId=owned.id;
        }

        // CRITICAL: foods table stores per-100g values, NOT scaled serving values.
        // Using macros (scaled) here was the root cause of the null constraint violation
        // when serving size was 0 or NaN, and caused wrong nutrition data in the foods table.
        const foodData = {
          name: foodName,
          brand: foodBrand,
          serving_amount: 100,
          serving_unit: 'g',
          calories: safeNum(nutrition.calories),
          protein: safeNum(nutrition.protein),
          carbs: safeNum(nutrition.carbs),
          fats: safeNum(nutrition.fat),   // extractNutrition returns `fat`, foods table uses `fats`
          fiber: safeNum(nutrition.fiber),
          ...(foodBarcode ? { barcode: foodBarcode } : {}),
          user_created: false,
        };

        if (context === 'my_meals_builder' || context === 'my-meals') {
          // Step 1: Find or create the food record so we have a real food_id for the draft
          const { data: existingFoodForDraft, error: searchErrorForDraft } = manualFoodId ? {data:{id:manualFoodId},error:null} : await supabase
            .from('foods')
            .select('id')
            .eq('name', foodName)
            .eq('brand', foodBrand)
            .maybeSingle();

          if (searchErrorForDraft) {
            console.error('[FoodDetails] handleSave (my_meals_builder): food search error:', searchErrorForDraft);
          }

          let draftFoodId: string;

          if (existingFoodForDraft) {
            draftFoodId = existingFoodForDraft.id;
          } else {
            const { data: newFoodForDraft, error: insertErrorForDraft } = await supabase
              .from('foods')
              .insert([{ ...foodData, created_by: user.id }])
              .select('id')
              .single();

            if (insertErrorForDraft || !newFoodForDraft) {
              console.error('[FoodDetails] handleSave (my_meals_builder): food insert error:', insertErrorForDraft);
              Alert.alert(t('common.error'), t('localization.shared.foodSaveFailed'));
              return;
            }

            draftFoodId = newFoodForDraft.id;
          }

          // Step 1b: Upsert to food_items when product is present so food_item_id is always set
          let draftFoodItemId: string | null = null;
          if (product) {
            console.log('[FoodDetailsLayout] upsertFoodItem (my_meals_builder)', product.code ?? product.product_name);
            draftFoodItemId = await upsertFoodItem(product);
          }

          // Step 2: Add to draft with the correct DraftItem shape
          const servingsCount = positiveServingQuantity(numberOfServings) ?? 0;
          await addToDraft({
            food_id: draftFoodId,
            ...(draftFoodItemId ? { food_item_id: draftFoodItemId } : {}),
            food_name: foodName,
            food_brand: foodBrand || undefined,
            serving_amount: servingAmount || 100,
            serving_unit: portionSnapshot ? servingDescription : servingUnit,
            serving_description: servingDescription,
            servings_count: servingsCount,
            nutrition_snapshot:nutritionForReuse(saveOffData,servingsCount,totalGrams),
            calories: safeMacros.calories,
            protein: safeMacros.protein,
            carbs: safeMacros.carbs,
            fats: safeMacros.fats,
            fiber: safeMacros.fiber,
          });

          setBannerQueue((prev) => [...prev, { id: Date.now(), message: t('foodDetails.addedToMeal'), timestamp: Date.now() }]);

          setTimeout(() => {
            router.back();
          }, 500);
        } else {
          // ── Upsert to food_items (global catalog) when product present — always populate food_item_id ──
          let foodItemId: string | null = null;
          if (product&&!hasScanDiaryKey) {
            console.log('[FoodDetailsLayout] upsertFoodItem (main branch)', product.code ?? product.product_name);
            foodItemId = await upsertFoodItem(product);
          }

          // Step 1: Find or create the food record
          const { data: existingFood, error: searchError } = hasScanDiaryKey ? {data:null,error:null} : manualFoodId ? {data:{id:manualFoodId},error:null} : await supabase
            .from('foods')
            .select('id')
            .eq('name', foodName)
            .eq('brand', foodBrand)
            .maybeSingle();

          if (searchError) {
            console.error('[FoodDetails] handleSave: food search error:', searchError);
          }

          let foodId: string|undefined;

          if (hasScanDiaryKey) { /* The diary keeps a nutrition snapshot, not a catalog link. */ }
          else if (existingFood) {
            foodId = existingFood.id;
          } else {
            const { data: newFood, error: insertError } = await supabase
              .from('foods')
              .insert([{ ...foodData, created_by: user.id }])
              .select('id')
              .single();

            if (insertError || !newFood) {
              console.error('[FoodDetails] handleSave: food insert error:', insertError);
              Alert.alert(t('common.error'), t('localization.shared.foodSaveFailed'));
              return;
            }

            foodId = newFood.id;
          }

          // Step 2: Find or create the meal record for this date + meal type
          const targetDate = date || toLocalDateString(new Date());
          const targetMealType = mealType || 'breakfast';

          const { data: existingMeal, error: mealSearchError } = await supabase
            .from('meals')
            .select('id')
            .eq('user_id', user.id)
            .eq('date', targetDate)
            .eq('meal_type', targetMealType)
            .maybeSingle();

          if (mealSearchError) {
            console.error('[FoodDetails] handleSave: meal search error:', mealSearchError);
          }

          let mealId: string;

          if (existingMeal) {
            mealId = existingMeal.id;
          } else {
            const { data: newMeal, error: mealInsertError } = await supabase
              .from('meals')
              .insert([{
                user_id: user.id,
                date: targetDate,
                meal_type: targetMealType,
              }])
              .select('id')
              .single();

            if (mealInsertError || !newMeal) {
              console.error('[FoodDetails] handleSave: meal insert error:', mealInsertError);
              Alert.alert(t('common.error'), t('localization.shared.mealCreateFailed'));
              return;
            }

            mealId = newMeal.id;
          }

          // Step 3: Insert the meal item linking food → meal
          console.log('[FoodDetails] Inserting meal_item with off_data present:', !!offData);
          const { error: mealItemError } = await supabase
            .from('meal_items')
            .insert([{
              meal_id: mealId,
              ...(foodId ? {food_id:foodId} : {}),
              ...(foodItemId ? { food_item_id: foodItemId } : {}),
              food_name: foodName,
              food_brand: foodBrand || undefined,
              quantity: positiveServingQuantity(numberOfServings) ?? 0,
              calories: safeMacros.calories,
              protein: safeMacros.protein,
              carbs: safeMacros.carbs,
              fats: safeMacros.fats,
              fiber: safeMacros.fiber,
              serving_description: servingDescription,
              grams: totalGrams,
              off_data: saveOffData,
            }]);

          if (mealItemError) {
            console.error('[FoodDetails] handleSave: meal_item insert error:', mealItemError);
            Alert.alert(t('common.error'), t('foodDetails.failedToAdd'));
            return;
          }

          if(hasScanDiaryKey)previewSaved=true;
          setBannerQueue((prev) => [...prev, { id: Date.now(), message: t('foodDetails.foodAddedToMeal'), timestamp: Date.now() }]);

          // ── Log food usage (fire-and-forget) — only when food came from catalog ──
          if (offData && foodItemId) {
            logFoodUsage(foodItemId, source);
          }

          console.log('[FoodDetailsLayout] Meal item logged — mealId:', mealId, 'date:', targetDate);

          setTimeout(() => {
            router.back();
          }, 500);
        }
      }
    } catch (error) {
      console.error('Error in handleSave:', error);
      Alert.alert(t('common.error'), t('common.unexpectedError'));
    } finally {
      if(hasScanDiaryKey&&!previewSaved)scanDiarySaveLock.current=false;
    }
  };

  if (loading) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor }]} edges={['top']}>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      </SafeAreaView>
    );
  }

  if (!product) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor }]} edges={['top']}>
        <View style={styles.loadingContainer}>
          <Text style={{ color: textColor }}>{t('foodDetails.noProductData')}</Text>
        </View>
      </SafeAreaView>
    );
  }

  const macros = calculateMacros(true);
  const saveDisabled=measured ? (!measuredValues||!measuredCanSave||isMeasuredSaving)
    : positiveServingQuantity(numberOfServings) === null || !Number.isFinite(getTotalGrams()) || getTotalGrams() <= 0;
  const formatMeasured=(value:number|null|undefined,unit:string)=>value==null?'—':String(Math.round(value*100)/100)+unit;
  const providerOnly = sourceRouteReadonly(offData) || sourceReadonly(product);

  const currentBanner = bannerQueue[0];

  return (
    <SafeAreaView style={[styles.container, { backgroundColor }]} edges={['top']}>
      {currentBanner && (
        <Animated.View style={[styles.bannerContainer, { opacity: bannerOpacity }]}>
          <View style={[styles.banner, { backgroundColor: colors.primary }]}>
            <IconSymbol
              ios_icon_name="checkmark.circle.fill"
              android_material_icon_name="check-circle"
              size={20}
              color="#fff"
              style={styles.bannerIcon}
            />
            <Text style={[styles.bannerText, { color: '#fff' }]}>{currentBanner.message}</Text>
          </View>
        </Animated.View>
      )}

      <View style={[styles.header, { borderBottomColor: borderColor }]}>
        <View style={styles.headerLeft}>
          <TouchableOpacity style={styles.backButton} onPress={() => router.back()}>
            <IconSymbol ios_icon_name="chevron.left" android_material_icon_name="arrow-back" size={24} color={textColor} />
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { color: textColor }]}>
            {mode === 'ingredient' ? t('foodDetails.addIngredient') : t('foodDetails.title')}
          </Text>
        </View>
        <TouchableOpacity style={[styles.favoriteButton, (providerOnly||!!measured||hasScanDiaryKey) && {opacity:0.4}]} disabled={providerOnly||!!measured||hasScanDiaryKey} accessibilityState={{disabled:providerOnly||!!measured||hasScanDiaryKey}} onPress={handleToggleFavorite}>
          <IconSymbol
            ios_icon_name={isFav ? 'heart.fill' : 'heart'}
            android_material_icon_name={isFav ? 'favorite' : 'favorite-border'}
            size={24}
            color={isFav ? '#FF6B6B' : textColor}
          />
        </TouchableOpacity>
      </View>

      <ScrollView style={styles.scrollContent}>
        {(() => {
          const displayName = (product.product_name || product.generic_name || (product as any).name || '').trim();
          const displayBrand = (product.brands || '').trim();
          if (!displayName) return null;
          return (
            <View style={[styles.section, { paddingBottom: 4 }]}>
              <Text style={[styles.foodName, { color: textColor }]} numberOfLines={3}>
                {displayName}
              </Text>
              {displayBrand ? (
                <Text style={[styles.brandName, { color: isDark ? '#aaa' : '#666' }]}>{displayBrand}</Text>
              ) : null}
            </View>
          );
        })()}

        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: textColor }]}>{t('foodDetails.servingSize')}</Text>

          {measured ? <>
          <ServingPicker
            options={scannedServingOptions(measured, i18n.language.startsWith('es')).filter(option=>recipeQuantity===undefined||option.key==='serving')}
            selectedKey={measuredUnit}
            quantity={numberOfServings}
            onOptionChange={option=>{
              const selected=scannedServingOptions(measured).find(entry=>entry.key===option.key)?.key;
              if(!selected||selected===measuredUnit)return;
              const converted=convertScannedServingAmount(measured,numberOfServings,measuredUnit,selected);
              // When the old entry is incomplete/out of range, never treat it as another unit's quantity.
              setNumberOfServings(converted??'');
              setMeasuredUnit(selected);
            }}
            onQuantityChange={setNumberOfServings}
            isDark={isDark}
          />
          {measured.basis.unit.toLowerCase()==='ml'&&!scannedServingOptions(measured).some(option=>option.key==='grams')&&
            <Text style={{color:textColor,marginTop:6}}>{i18n.language.startsWith('es')?'Los gramos no están disponibles: la etiqueta indica el volumen, no el peso.':'Grams are unavailable: this label lists volume, not weight.'}</Text>}
          </> : providerOnly ? <Text style={{color:textColor}}>{sourceBasis(product, i18n.language.startsWith('es'))}</Text> : <ServingPicker
            options={coachDisplayServingOptions(servingOptions, selectedServingOptionKey, coachDetails)}
            selectedKey={selectedServingOptionKey}
            quantity={numberOfServings}
            quantityPlaceholder={product && requiresSearchGramQuantity(product, !!preferredUsdaPortion(product,mode,itemId)) && mode!=='edit' && !itemId
              ? (i18n.language.startsWith('es') ? 'Cantidad' : 'Amount') : undefined}
            onOptionChange={(option) => {
              console.log('[FoodDetails] ServingPicker option changed:', option.key, option.label);
              handleServingOptionChange(servingOptions.find(original => original.key === option.key) ?? option);
            }}
            onQuantityChange={(value) => {
              console.log('[FoodDetails] ServingPicker quantity changed:', value);
              handleNumberOfServingsChange(value);
            }}
            isDark={isDark}
          />}
        </View>

        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: textColor }]}>{t('foodDetails.nutritionFacts')}</Text>
          <View style={[styles.macroCard, { backgroundColor: cardBackground }]}>
            <View style={styles.macroRow}>
              <Text style={[styles.macroLabel, { color: textColor }]}>{t('common.calories')}</Text>
              <Text style={[styles.macroValue, { color: textColor }]}>{measured ? formatMeasured(measuredValues?.calories, ' '+t('common.kcal')) : providerOnly ? sourceDisplayValue(product, 'energy-kcal') : macros.calories + ' ' + t('common.kcal')}</Text>
            </View>
            <View style={styles.macroRow}>
              <Text style={[styles.macroLabel, { color: textColor }]}>{t('common.protein')}</Text>
              <Text style={[styles.macroValue, { color: textColor }]}>{measured ? formatMeasured(measuredValues?.protein, t('common.grams')) : providerOnly ? sourceDisplayValue(product, 'proteins') : macros.protein + t('common.grams')}</Text>
            </View>
            <View style={styles.macroRow}>
              <Text style={[styles.macroLabel, { color: textColor }]}>{t('common.carbs')}</Text>
              <Text style={[styles.macroValue, { color: textColor }]}>{measured ? formatMeasured(measuredValues?.carbs, t('common.grams')) : providerOnly ? sourceDisplayValue(product, 'carbohydrates') : macros.carbs + t('common.grams')}</Text>
            </View>
            <View style={styles.macroRow}>
              <Text style={[styles.macroLabel, { color: textColor }]}>{t('common.fats')}</Text>
              <Text style={[styles.macroValue, { color: textColor }]}>{measured ? formatMeasured(measuredValues?.fats, t('common.grams')) : providerOnly ? sourceDisplayValue(product, 'fat') : macros.fats + t('common.grams')}</Text>
            </View>
            <View style={styles.macroRow}>
              <Text style={[styles.macroLabel, { color: textColor }]}>{t('common.fiber')}</Text>
              <Text style={[styles.macroValue, { color: textColor }]}>{measured ? formatMeasured(measuredValues?.fiber, t('common.grams')) : providerOnly ? sourceDisplayValue(product, 'fiber') : product?.nutriments?.['fiber_100g'] == null && product?.nutriments?.['fiber'] == null ? '\u2014' : macros.fiber + t('common.grams')}</Text>
            </View>
          </View>
        </View>

        {/* ── Micronutrients section ── */}
        {(() => {
          if (measured || product?._source === 'usda' || product?._source==='supabase' || product?._macrogoal_catalog_mass_v1==='100g') {
            const grams = measured ? 0 : getTotalGrams();
            const rows = DAILY_NUTRIENTS.flatMap(row => {
              const amount = measured ? measuredValue(measured.additionalNutrients,row,measuredValues?.quantity ?? 0)
                : grams > 0 ? normalizedValue(product?.nutriments,row,grams) : undefined;
              return amount === undefined || !Number.isFinite(amount) ? [] : [{...row, amount}];
            });
            if (measured || rows.length) return rows.length ? <View style={styles.microSection}>
              <NutritionDisclosure open={showMicroDetails} toggle={()=>setShowMicroDetails(v=>!v)} background={cardBackground} textColor={textColor}>
                <View style={[styles.microCard,{backgroundColor:cardBackground}]}>
                {rows.map(row=><View key={row.key} style={styles.macroRow}>
                  <Text style={[styles.macroLabel,{color:textColor}]}>{i18n.language.startsWith('es') ? row.es : row.en}</Text>
                  <Text style={[styles.macroValue,{color:textColor}]}>{row.amount.toLocaleString(getAppLocale(),{maximumSignificantDigits:5})} {row.unit}</Text>
                </View>)}
                </View>
              </NutritionDisclosure>
            </View> : null;
          }
          if (providerOnly) {
            const rows = sourceNutrientRows(product).rows.filter(row => row.amount !== null && !['energy-kcal','proteins','carbohydrates','fat','fiber'].includes(row.key));
            const ingredients = sourceIngredients(product);
            if (!rows.length && !ingredients) return null;
            return <View style={styles.microSection}>
              <NutritionDisclosure open={showMicroDetails} toggle={()=>setShowMicroDetails(v=>!v)} background={cardBackground} textColor={textColor}>
              <View style={[styles.microCard,{backgroundColor:cardBackground}]}>
                {rows.map(row=><View key={row.key} style={styles.macroRow}>
                  <Text style={[styles.macroLabel,{color:textColor}]}>{i18n.language.startsWith('es')?row.es:row.en}</Text>
                  <Text style={[styles.macroValue,{color:textColor}]}>{sourceDisplayValue(product,row.key)}</Text>
                </View>)}
                {ingredients ? <Text style={{color:textColor}}>{ingredients}</Text> : null}
              </View>
              </NutritionDisclosure>
            </View>;
          }
          const n = (product.nutriments ?? {}) as Record<string, number | undefined>;
          const servingGrams = getTotalGrams();
          const extMacroRows = buildExtendedMacroRows(n, servingGrams);
          const vitaminRows = buildVitaminRows(n, servingGrams);
          const mineralRows = buildMineralRows(n, servingGrams);
          const hasAnyMicro = extMacroRows.length > 0 || vitaminRows.length > 0 || mineralRows.length > 0;
          const ingredientsText = (product as any).ingredients_text as string | undefined;
          const allergensTags = (product as any).allergens_tags as string[] | undefined;
          const dataSource = (product as any)._source as string | undefined;
          const qualityScore = (product as any)._data_quality_score as number | undefined;

          if (!hasAnyMicro && !ingredientsText && !(allergensTags && allergensTags.length > 0)) return null;

          const sourceLabel =
            dataSource === 'usda' ? 'USDA' :
            dataSource === 'openfoodfacts' ? 'Open Food Facts' :
            dataSource === 'ai' ? t('localization.shared.aiEstimated') :
            dataSource === 'manual' ? t('localization.shared.manualEntry') :
            null;

          const qualityBadgeColor =
            qualityScore != null && qualityScore >= 80 ? '#22c55e' :
            qualityScore != null && qualityScore >= 50 ? '#f59e0b' :
            null;
          const qualityBadgeLabel =
            qualityScore != null && qualityScore >= 80 ? t('localization.shared.verified') :
            qualityScore != null && qualityScore >= 50 ? t('localization.shared.partialData') :
            null;

          return (
            <View style={styles.microSection}>
              <NutritionDisclosure open={showMicroDetails} toggle={()=>setShowMicroDetails(v=>!v)} background={cardBackground} textColor={textColor}>
                <View style={[styles.microCard, { backgroundColor: cardBackground }]}>
                  {/* Extended macros */}
                  {extMacroRows.length > 0 && (
                    <>
                      <Text style={[styles.microSubheading, { color: isDark ? '#aaa' : '#666' }]}>
                        {t('foodDetails.extendedMacros')}
                      </Text>
                      {extMacroRows.map((row, i) => (
                        <View
                          key={row.label}
                          style={[styles.microRow, { borderBottomColor: borderColor, borderBottomWidth: i < extMacroRows.length - 1 ? StyleSheet.hairlineWidth : 0 }]}
                        >
                          <Text style={[styles.microLabel, { color: textColor }]}>{row.label}</Text>
                          <Text style={[styles.microValue, { color: textColor }]}>{row.value}</Text>
                        </View>
                      ))}
                    </>
                  )}

                  {/* Vitamins */}
                  {vitaminRows.length > 0 && (
                    <>
                      <Text style={[styles.microSubheading, { color: isDark ? '#aaa' : '#666', marginTop: extMacroRows.length > 0 ? spacing.md : spacing.xs }]}>
                        {t('foodDetails.vitaminsLabel')}
                      </Text>
                      {vitaminRows.map((row, i) => (
                        <View
                          key={row.label}
                          style={[styles.microRow, { borderBottomColor: borderColor, borderBottomWidth: i < vitaminRows.length - 1 ? StyleSheet.hairlineWidth : 0 }]}
                        >
                          <Text style={[styles.microLabel, { color: textColor }]}>{row.label}</Text>
                          <Text style={[styles.microValue, { color: textColor }]}>{row.value}</Text>
                        </View>
                      ))}
                    </>
                  )}

                  {/* Minerals */}
                  {mineralRows.length > 0 && (
                    <>
                      <Text style={[styles.microSubheading, { color: isDark ? '#aaa' : '#666', marginTop: (extMacroRows.length > 0 || vitaminRows.length > 0) ? spacing.md : spacing.xs }]}>
                        {t('foodDetails.mineralsLabel')}
                      </Text>
                      {mineralRows.map((row, i) => (
                        <View
                          key={row.label}
                          style={[styles.microRow, { borderBottomColor: borderColor, borderBottomWidth: i < mineralRows.length - 1 ? StyleSheet.hairlineWidth : 0 }]}
                        >
                          <Text style={[styles.microLabel, { color: textColor }]}>{row.label}</Text>
                          <Text style={[styles.microValue, { color: textColor }]}>{row.value}</Text>
                        </View>
                      ))}
                    </>
                  )}

                  {/* Ingredients */}
                  {ingredientsText && (
                    <>
                      <Text style={[styles.microSubheading, { color: isDark ? '#aaa' : '#666', marginTop: spacing.md }]}>{t('foodDetails.ingredientsLabel')}</Text>
                      <Text style={[styles.ingredientsText, { color: isDark ? '#ccc' : '#444' }]}>{ingredientsText}</Text>
                    </>
                  )}

                  {/* Allergens */}
                  {allergensTags && allergensTags.length > 0 && (
                    <>
                      <Text style={[styles.microSubheading, { color: isDark ? '#fca5a5' : '#b91c1c', marginTop: spacing.md }]}>{t('foodDetails.allergensLabel')}</Text>
                      <Text style={[styles.allergensText, { color: isDark ? '#fca5a5' : '#b91c1c' }]}>
                        {allergensTags.join(', ')}
                      </Text>
                    </>
                  )}
                </View>
              </NutritionDisclosure>
            </View>
          );
        })()}

        {coachDetails && <View style={styles.section}>
          <TouchableOpacity accessibilityRole="button" accessibilityState={{expanded:showCoachDetails}} onPress={()=>setShowCoachDetails(value=>!value)} style={{minHeight:44,justifyContent:'center'}}>
            <Text style={[styles.sectionTitle,{color:textColor}]}>{i18n.language.startsWith('es')?'Detalles':'Details'} {showCoachDetails?'−':'+'}</Text>
          </TouchableOpacity>
          {showCoachDetails&&<><Text style={{color:textColor,lineHeight:22}}>{coachDetails.description}</Text>{savedCoachServing?.owner===coachDetailsOwner&&savedCoachServing?.itemId===itemId&&savedCoachServing.details&&<><Text style={{color:textColor,lineHeight:22,marginTop:8}}>{savedCoachServing.details.portion}{savedCoachServing.details.confirmedMass?` · ${savedCoachServing.details.confirmedMass} g`:''}</Text>{savedCoachServing.details.ingredients.length>0&&<><Text style={{color:textColor,fontWeight:'600',marginTop:8}}>{i18n.language.startsWith('es')?'Ingredientes':'Ingredients'}</Text>{savedCoachServing.details.ingredients.map((x,i)=><Text key={'i'+i} style={{color:textColor,lineHeight:22}}>{x}</Text>)}</>}{savedCoachServing.details.instructions.length>0&&<><Text style={{color:textColor,fontWeight:'600',marginTop:8}}>{i18n.language.startsWith('es')?'Preparación':'Preparation'}</Text>{savedCoachServing.details.instructions.map((x,i)=><Text key={'s'+i} style={{color:textColor,lineHeight:22}}>{i+1}. {x}</Text>)}</>}{savedCoachServing.details.assumptions.length>0&&<><Text style={{color:textColor,fontWeight:'600',marginTop:8}}>{i18n.language.startsWith('es')?'Notas':'Notes'}</Text>{savedCoachServing.details.assumptions.map((x,i)=><Text key={'a'+i} style={{color:textColor,lineHeight:22}}>{x}</Text>)}</>}{savedCoachServing.details.components.length>0&&<><Text style={{color:textColor,fontWeight:'600',marginTop:8}}>{i18n.language.startsWith('es')?'Componentes revisados':'Reviewed components'}</Text>{savedCoachServing.details.components.map((x,i)=><Text key={'c'+i} style={{color:textColor,lineHeight:22}}>{x.quantity} {x.unit} {x.name}{x.grams?` (${x.grams} g)`:''}</Text>)}</>}{savedCoachServing.details.source&&<Text style={{color:isDark?colors.textSecondaryDark:colors.textSecondary,fontSize:13,lineHeight:20}}>{savedCoachServing.details.source}</Text>}</>}<Text style={{color:isDark?colors.textSecondaryDark:colors.textSecondary,fontSize:13,lineHeight:20,marginTop:8}}>{coachDetails.note}</Text></>}
        </View>}

        {source === 'barcode' && !hasScanDiaryKey && !itemId && !onMealPlanSave && canUseScanDiary({...routeContext,context}) && (
          <TouchableOpacity testID="barcode-wrong-product-photo" accessibilityRole="button"
            style={{minHeight:44,justifyContent:'center',alignItems:'center'}}
            onPress={()=>router.push({pathname:'/food-photo-capture',params:{...recoveryRouteContext(routeContext),type:'package_photo'}})}>
            <Text style={{color:isDark?colors.textSecondaryDark:colors.textSecondary,fontSize:14}}>
              {i18n.language.startsWith('es')?'No es mi producto · Tomar foto del frente':'Not my product · Take a photo of the front'}
            </Text>
          </TouchableOpacity>
        )}

        {source === 'barcode' && !measured && !hasScanDiaryKey && (
          <View style={{ marginTop: 8, marginBottom: 16, alignItems: 'center' }}>
            <TouchableOpacity onPress={() => {
              console.log('[FoodDetails] "Report incorrect data" pressed, navigating to food-photo-capture');
              const barcodeFromOffData = (() => {
                try {
                  const parsed = offData ? JSON.parse(offData) : null;
                  return (parsed?.code as string | undefined) || (parsed?.barcode as string | undefined) || '';
                } catch { return ''; }
              })();
              router.push({
                pathname: '/food-photo-capture',
                params: {
                  ...recoveryRouteContext(routeContext),
                  barcode: barcodeFromOffData,
                  name: product?.product_name || product?.generic_name || '',
                  brand: product?.brands || '',
                  type: 'correction',
                  food_item_id: food_item_id || '',
                  meal: mealType,
                  date: date,
                  mode: typeof routeContext.mode === 'string' ? routeContext.mode : (planId && onMealPlanSave ? 'meal-plan' : mode),
                  itemId: itemId || '',
                  itemTable: itemTable || '',
                  planId: planId || '',
                  context: context || '',
                  returnTo: returnTo || '',
                },
              });
            }}>
              <Text style={{ color: isDark ? colors.textSecondaryDark : colors.textSecondary, fontSize: 13 }}>
                {t('foodDetails.reportIncorrect')} →
              </Text>
            </TouchableOpacity>
          </View>
        )}

        <TouchableOpacity
          disabled={providerOnly||saveDisabled}
          accessibilityState={{disabled:providerOnly||saveDisabled}}
          style={[styles.saveButton, { backgroundColor: colors.primary, opacity:providerOnly||saveDisabled?0.4:1 }]}
          onPress={() => {
            console.log('[FoodDetails] Add to Meal / Update button pressed, mode=', mode);
            handleSave();
          }}
        >
          <Text style={styles.saveButtonText}>{mode === 'ingredient' ? t('foodDetails.addIngredient') : mode === 'edit' ? t('common.save') : t('foodDetails.addToMeal')}</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}



