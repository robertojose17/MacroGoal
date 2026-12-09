import AsyncStorage from '@react-native-async-storage/async-storage';
import { readRecipeReview, reviewRecipeModel, addCoachRecipe } from '@/utils/coachRecipeReview';
import { getAppLocale } from '@/lib/localization';
import CoachMealReview from '@/components/CoachMealReview';
import { readMealReview, clearMealReview } from '@/utils/coachMealReview';
import { useTranslation } from 'react-i18next';
/**
 * Recipe Finder Detail Screen
 * Full recipe view with ingredients, instructions, reviews, and food diary logging
 */

import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  Linking,
  ActivityIndicator,
  TextInput,
  Modal,
  Platform,
  Animated,
} from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ChevronDown,
  ChevronUp,
  Bookmark,
  BookmarkCheck,
  Star,
  Clock,
  ExternalLink,
  Minus,
  Plus,
  ChevronLeft,
  Sparkles,
} from 'lucide-react-native';
import { Ionicons } from '@expo/vector-icons';
import { useColorScheme } from '@/hooks/useColorScheme';
import { colors, spacing, borderRadius, typography } from '@/styles/commonStyles';
import { useRecipeFinder, RecipeResult } from '@/hooks/useRecipeFinder';
import { readActiveGoal } from '@/utils/activeGoal';
import { calculateRecipeFit, formatRecipeFit, sumRecipeFitConsumed } from '@/utils/recipeMacroFit';
import { toLocalDateString } from '@/utils/dateUtils';
import { supabase } from '@/lib/supabase/client';
import { RecipeImage } from '@/components/RecipeImage';
import { scaleRecipeAmount } from '@/utils/recipeQuantity';
import { addManualPlanRecipe, getMealPlan, type MealPlanItem } from '@/utils/mealPlansApi';
import { manualPlanRecipeSnapshot, manualRecipeTarget, savedManualRecipePreview } from '@/utils/manualPlanRecipe';
import { usePremium } from '@/hooks/usePremium';
import { randomUUID } from 'expo-crypto';
import { writeDiaryFoods } from '@/utils/writeDiaryFoods';
import { completeRecipeMacros, knownRecipeNumber, recipeDiaryRow, recipeLogDestination, RECIPE_LOG_MEALS, type RecipeLogDestination } from '@/utils/recipeDiaryLog';
import { makePlanRecipePreview, readDraftPlanRecipe, savedRecipeSourceUrl, selectPlanRecipeLines, type PlanRecipeLine, type PlanRecipePreview, type SourceRecipe } from '@/utils/planRecipePreview';

// ── Shimmer box ───────────────────────────────────────────────────────────────
function ShimmerBox({ style, isDark }: { style: any; isDark: boolean }) {
  const shimmer = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(shimmer, { toValue: 1, duration: 900, useNativeDriver: true }),
        Animated.timing(shimmer, { toValue: 0, duration: 900, useNativeDriver: true }),
      ])
    );
    anim.start();
    return () => anim.stop();
  }, [shimmer]);
  const opacity = shimmer.interpolate({ inputRange: [0, 1], outputRange: [0.3, 0.7] });
  const shimmerBg = isDark ? '#3a3a3a' : '#E5E7EB';
  return <Animated.View style={[style, { backgroundColor: shimmerBg, opacity }]} />;
}

// ─── Tag color map ────────────────────────────────────────────────────────────
const TAG_COLORS: Record<string, string> = {
  'high-protein': colors.success,
  'low-carb': colors.primary,
  'low-calorie': '#8B5CF6',
  'quick': colors.warning,
  'vegetarian': '#10B981',
  'vegan': '#059669',
  'keto': '#F59E0B',
  'high-fiber': '#6366F1',
  'meal-prep': '#EC4899',
};

// ─── Star rating ──────────────────────────────────────────────────────────────
function StarRating({ rating, size = 14 }: { rating: number | null; size?: number }) {
  if (rating == null) return null;
  const stars = Math.round(rating);
  return (
    <View style={{ flexDirection: 'row', gap: 2 }}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star
          key={i}
          size={size}
          color={i <= stars ? '#F59E0B' : '#D1D5DB'}
          fill={i <= stars ? '#F59E0B' : 'transparent'}
        />
      ))}
    </View>
  );
}

// ─── Macro pill ───────────────────────────────────────────────────────────────
function MacroPill({
  label,
  value,
  unit,
  bgColor,
  isDark,
}: {
  label: string;
  value: number | null;
  unit: string;
  bgColor: string;
  isDark: boolean;
}) {
  const displayValue = value == null ? '—' : Math.round(value);
  return (
    <View style={[styles.macroPill, { backgroundColor: bgColor + '18', borderColor: bgColor + '40' }]}>
      <Text style={[styles.macroPillLabel, { color: bgColor }]}>{label}</Text>
      <Text style={[styles.macroPillValue, { color: bgColor }]}>
        {displayValue}
        <Text style={styles.macroPillUnit}>{value == null ? '' : unit}</Text>
      </Text>
    </View>
  );
}

// ─── Toast ────────────────────────────────────────────────────────────────────
function Toast({ message, visible }: { message: string; visible: boolean }) {
  const opacity = useRef(new Animated.Value(0)).current;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (visible) {
      Animated.sequence([
        Animated.timing(opacity, { toValue: 1, duration: 200, useNativeDriver: true }),
        Animated.delay(2000),
        Animated.timing(opacity, { toValue: 0, duration: 300, useNativeDriver: true }),
      ]).start();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);
  return (
    <Animated.View style={[styles.toast, { opacity }]} pointerEvents="none">
      <Text style={styles.toastText}>{message}</Text>
    </Animated.View>
  );
}



// ─── Main screen ──────────────────────────────────────────────────────────────
export default function RecipeFinderDetailScreen() {
  const params = useLocalSearchParams<{ coachMealReviewKey?: string; recipePlanId?: string; recipePlanItemId?: string; recipeDraftKey?: string; planAddId?: string; planAddDate?: string; planAddMeal?: string; planAddOwner?: string }>();
  const router = useRouter();
  const { i18n } = useTranslation();
  if (params.coachMealReviewKey) {
    const session = readMealReview(params.coachMealReviewKey);
    return <SafeAreaView style={{ flex: 1, backgroundColor: '#FFF' }}>
      <Stack.Screen options={{ headerShown: false }} />
      {session ? <CoachMealReview session={session} onCancel={() => { clearMealReview(); router.back(); }} /> : <View style={{ padding: 24 }}><Text>{i18n.language.startsWith('es') ? 'Esta revisión ya no está disponible. Vuelve al Coach.' : 'This review is no longer available. Return to Coach.'}</Text><Pressable accessibilityRole="button" style={{ minHeight: 44, padding: 12 }} onPress={() => router.back()}><Text>{i18n.language.startsWith('es') ? 'Volver' : 'Back'}</Text></Pressable></View>}
    </SafeAreaView>;
  }
  if (params.recipePlanId || params.recipePlanItemId || params.recipeDraftKey) {
    const planId = typeof params.recipePlanId === 'string' ? params.recipePlanId : undefined;
    const itemId = typeof params.recipePlanItemId === 'string' ? params.recipePlanItemId : undefined;
    const draftKey = typeof params.recipeDraftKey === 'string' ? params.recipeDraftKey : undefined;
    return <PlanRecipeDetail key={JSON.stringify([planId, itemId, draftKey])} planId={planId} itemId={itemId} draftKey={draftKey} />;
  }
  if (params.planAddId || params.planAddDate || params.planAddMeal || params.planAddOwner) {
    return <PlanAddRecipeDetail target={manualRecipeTarget(params.planAddId, params.planAddDate, params.planAddMeal)}
      expectedOwner={params.planAddOwner} />;
  }
  return <RecipeFinderDetailContent />;
}

type AddTarget = NonNullable<ReturnType<typeof manualRecipeTarget>>;
type PlanAdd = { target: AddTarget; ownerId: string };
function PlanAddRecipeDetail({ target, expectedOwner }: { target: AddTarget | null; expectedOwner?: string }) {
  const { loading, ownerId, isPremium } = usePremium();
  const es = getAppLocale().startsWith('es');
  const dark = useColorScheme() === 'dark';
  if (target && ownerId && ownerId === expectedOwner && isPremium) {
    return <RecipeFinderDetailContent key={JSON.stringify([ownerId, target])} planAdd={{ target, ownerId }} />;
  }
  return <SafeAreaView style={[styles.container, { backgroundColor: dark ? colors.backgroundDark : colors.background }]}>
    <Stack.Screen options={{ title: es ? 'Añadir receta' : 'Add Recipe', headerShown: true }} />
    <View style={styles.centered}>{loading ? <ActivityIndicator color={colors.primary} />
      : <Text style={{ color: dark ? colors.textDark : colors.text }}>{es ? 'No pudimos abrir la receta para este plan.' : 'Could not open the recipe for this plan.'}</Text>}</View>
  </SafeAreaView>;
}

function PlanRecipeDetail({ planId, itemId, draftKey }: { planId?: string; itemId?: string; draftKey?: string }) {
  const [manual, setManual] = useState<{ recipe: RecipeResult; item: MealPlanItem } | null>(null);
  const [preview, setPreview] = useState<PlanRecipePreview | null>(null);
  const [loading, setLoading] = useState(true);
  const router = useRouter();
  const isDark = useColorScheme() === 'dark';
  const locale = getAppLocale();
  const es = locale.startsWith('es');
  const textColor = isDark ? colors.textDark : colors.text;
  const bgColor = isDark ? colors.backgroundDark : colors.background;

  useEffect(() => {
    let live = true;
    let owner: string | undefined;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (owner && session?.user.id !== owner) {
        live = false;
        setManual(null);
        setPreview(null);
        setLoading(false);
      }
    });
    const load = async () => {
      try {
        const auth = await supabase.auth.getUser();
        owner = auth.data.user?.id;
        if (auth.error || !owner || !live) return;

        let name: string;
        let lines: readonly PlanRecipeLine[];
        if (draftKey && !planId && !itemId) {
          const draft = readDraftPlanRecipe(draftKey, owner);
          if (!draft) return;
          ({ name, lines } = draft);
        } else if (!draftKey && planId && itemId) {
          const plan = await getMealPlan(planId);
          if (!live || plan.user_id !== owner) return;
          const selected = plan.items.find(item => item.id === itemId);
          const storedRecipe = manualPlanRecipeSnapshot(selected?.nutrition_snapshot);
          if (storedRecipe && selected) {
            const current = await supabase.auth.getUser();
            if (live && !current.error && current.data.user?.id === owner) setManual({ recipe: storedRecipe, item: selected });
            return;
          }
          const items = selectPlanRecipeLines(plan.items, itemId);
          const anchor = items.find(item => item.id === itemId);
          if (!anchor) return;
          name = anchor.dish_description || anchor.food_name;
          lines = items.map(item => ({ name: item.food_name, brand: item.brand, quantity: item.quantity, grams: item.grams,
            unit: item.serving_unit, preparation: item.serving_description, recipeUrl: item.recipe_url, calories: item.calories, protein: item.protein,
            carbs: item.carbs, fats: item.fats, fiber: item.fiber }));
        } else return;
        if (!lines.length || !live) return;

        let candidates: SourceRecipe[] = [];
        const sourceUrl = savedRecipeSourceUrl(lines);
        if (sourceUrl) {
          try {
            const result = await supabase.from('recipes').select('id,title,source_url,verified,usda_verified,servings,ingredients,instructions,image_url,prep_time_minutes')
              .eq('source_url', sourceUrl).limit(2);
            if (!result.error && result.data) candidates = result.data;
          } catch { /* The plan's original amounts remain available without the recipe catalog. */ }
        }

        const current = await supabase.auth.getUser();
        if (live && !current.error && current.data.user?.id === owner) {
          setPreview(makePlanRecipePreview(name, lines, candidates, locale));
        }
      } catch {
        if (live) setPreview(null);
      } finally {
        if (live) setLoading(false);
      }
    };
    void load();
    return () => { live = false; subscription.unsubscribe(); };
  }, [planId, itemId, draftKey, locale]);

  if (manual) {
    const { item, recipe } = manual;
    return <RecipeFinderDetailContent planPreview={{
      recipe: savedManualRecipePreview(recipe, item.quantity, locale),
      plannedServings: item.quantity, totals: { calories: item.calories, protein: item.protein, carbs: item.carbs, fats: item.fats, fiber: item.fiber ?? null },
      lineCalories: recipe.ingredients.map(() => null), sourceServings: recipe.servings,
    }} />;
  }
  if (preview) return <RecipeFinderDetailContent planPreview={preview} />;
  return <SafeAreaView style={[styles.container, { backgroundColor: bgColor }]}>
    <Stack.Screen options={{ headerShown: false }} />
    <Pressable accessibilityRole="button" accessibilityLabel={es ? 'Volver' : 'Back'}
      style={[styles.headerBackBtn, { alignSelf: 'flex-start' }]} onPress={() => router.back()}>
      <ChevronLeft size={24} color={textColor} />
    </Pressable>
    <View style={styles.centered}>
      {loading ? <ActivityIndicator color={colors.primary} /> :
        <Text style={[styles.emptyText, { color: textColor }]}>{es ? 'El plato no está disponible.' : 'This dish is unavailable.'}</Text>}
    </View>
  </SafeAreaView>;
}

export function RecipeFinderDetailContent({ planPreview, planAdd }: { planPreview?: PlanRecipePreview; planAdd?: PlanAdd } = {}) {
  const { t } = useTranslation();
  const params = useLocalSearchParams<{ recipe: string; coachReviewKey?: string; date?: string; meal?: string; mealType?: string }>();
  const router = useRouter();
  const coachReview = readRecipeReview(params.coachReviewKey);
  const isPlanPreview = !!planPreview;
  const isCoachReview = !isPlanPreview && !!params.coachReviewKey;
  const [reviewValid, setReviewValid] = useState(false);
  const [reviewMessage, setReviewMessage] = useState('');
  const addClaim = useRef(false);
  const es = getAppLocale().startsWith('es');
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const insets = useSafeAreaInsets();

  const { saveRecipe, unsaveRecipe } = useRecipeFinder();

  // Parse recipe from params
  const recipe: RecipeResult | null = planPreview?.recipe ?? (() => {
    try {
      if (isCoachReview) return coachReview ? reviewRecipeModel(coachReview) as RecipeResult : null;
      if (!params.recipe) return null;
      const parsed = JSON.parse(params.recipe);
      console.log('[RecipeDetail] Parsed recipe from params — id:', parsed?.id, 'name:', parsed?.name || parsed?.title);

      // Normalize instructions: can be strings OR objects like { step: 1, text: "..." }
      const normalizeInstruction = (s: any): string => {
        if (typeof s === 'string') return s;
        if (s && typeof s === 'object') return String(s.text ?? s.description ?? s.instruction ?? s.step_text ?? JSON.stringify(s));
        return String(s ?? '');
      };

      // Normalize ingredients: ensure all fields are primitives
      const normalizeIngredient = (ing: any) => ({
        name: String(ing?.name ?? ''),
        amount: String(ing?.amount ?? ''),
        calories: Number(ing?.calories ?? 0),
        protein: Number(ing?.protein ?? 0),
        carbs: Number(ing?.carbs ?? 0),
        fat: Number(ing?.fat ?? 0),
      });

      return {
        ...parsed,
        name: String(parsed.name ?? parsed.title ?? t('localization.screens.recipe6')),
        description: String(parsed.description ?? ''),
        source_name: String(parsed.source_name ?? ''),
        tags: Array.isArray(parsed.tags) ? parsed.tags.map((t: any) => String(t)) : [],
        ingredients: Array.isArray(parsed.ingredients) ? parsed.ingredients.map(normalizeIngredient) : [],
        instructions: Array.isArray(parsed.instructions) ? parsed.instructions.map(normalizeInstruction) : [],
        reviews: Array.isArray(parsed.reviews) ? parsed.reviews : [],
        calories_per_serving: Number(parsed.calories_per_serving ?? 0),
        protein_per_serving: Number(parsed.protein_per_serving ?? 0),
        carbs_per_serving: Number(parsed.carbs_per_serving ?? 0),
        fat_per_serving: Number(parsed.fat_per_serving ?? 0),
        fiber_per_serving: knownRecipeNumber(parsed.fiber_per_serving),
        diary_nutrition_complete: parsed.diary_nutrition_complete !== false && completeRecipeMacros(parsed),
        servings: Number(parsed.servings ?? (planAdd ? 0 : 1)),
      };
    } catch {
      return null;
    }
  })();

  const planRecipeReady = !!recipe && recipe.diary_nutrition_complete !== false &&
    completeRecipeMacros(recipe) && Number.isFinite(recipe.servings) && recipe.servings > 0 &&
    recipe.ingredients.length > 0 && recipe.ingredients.every(ing => !!ing.name.trim());
  const [servings, setServings] = useState(coachReview?.option.source_servings ?? 1);
  const [isSaved, setIsSaved] = useState(recipe?.is_saved ?? false);
  const [ingredientsExpanded, setIngredientsExpanded] = useState(true);
  const [instructionsExpanded, setInstructionsExpanded] = useState(true);
  const [reviewsExpanded, setReviewsExpanded] = useState(true);

  // Log sheet state
  const [logSheetVisible, setLogSheetVisible] = useState(false);
  const [logServings, setLogServings] = useState(1);
  const [logDestination, setLogDestination] = useState<RecipeLogDestination | null>(null);
  const [logOwner, setLogOwner] = useState<string | null>(null);
  const [logging, setLogging] = useState(false);

  // Fit is calculated from fresh Food data on demand, not from a cached diary total.
  const [macroFitNote, setMacroFitNote] = useState<string | null>(null);
  const planAttempt = useRef<{ id: string; servings: number } | null>(null);
  const planLive = useRef(false);
  const [planMessage, setPlanMessage] = useState('');
  useEffect(() => {
    if (!planAdd) return;
    planLive.current = true;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event !== 'INITIAL_SESSION' && session?.user.id !== planAdd.ownerId) planLive.current = false;
    });
    return () => { planLive.current = false; subscription.unsubscribe(); };
  }, [planAdd?.ownerId]);
  const [fitLoading, setFitLoading] = useState(false);
  const fitRequest = useRef<{ owner: string | null } | null>(null);
  const fitResultOwner = useRef<string | null>(null);

  // Toast
  const [toastMsg, setToastMsg] = useState('');
  const [toastVisible, setToastVisible] = useState(false);

  const bg = isDark ? colors.backgroundDark : colors.background;
  const textColor = isDark ? colors.textDark : colors.text;
  const subColor = isDark ? colors.textSecondaryDark : colors.textSecondary;
  const cardBg = isDark ? colors.cardDark : '#FFFFFF';
  const borderColor = isDark ? colors.cardBorderDark : colors.cardBorder;

  // ─── Track popular recipe click on mount ────────────────────────────────────
  useEffect(() => {
    if (planAdd || isCoachReview || isPlanPreview || !recipe?.id) return;
    console.log('[RecipeDetail] Tracking click for recipe id:', recipe.id);
    supabase.functions.invoke('popular-recipes', {
      method: 'POST',
      body: { id: recipe.id },
    }).catch((e: any) => {
      console.warn('[RecipeDetail] Click tracking failed (silent):', e?.message);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (isCoachReview || isPlanPreview) return;
    setMacroFitNote(null);
    setFitLoading(false);
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'INITIAL_SESSION') return;
      const owner = fitRequest.current?.owner ?? fitResultOwner.current;
      if (event === 'SIGNED_OUT' || (owner && session?.user.id !== owner)) {
        fitRequest.current = null;
        fitResultOwner.current = null;
        setMacroFitNote(null);
        setFitLoading(false);
      }
    });
    return () => {
      fitRequest.current = null;
      fitResultOwner.current = null;
      subscription.unsubscribe();
    };
  }, [isCoachReview, isPlanPreview, params.recipe]);

  useEffect(() => {
    if (!isCoachReview) return;
    let live = true, revision = 0;
    const check = async () => {
      const id = ++revision;
      const auth = await supabase.auth.getUser();
      if (live && id === revision) setReviewValid(!!coachReview && !auth.error && auth.data.user?.id === coachReview.owner && toLocalDateString() === coachReview.date);
    };
    void check();
    const { data: { subscription } } = supabase.auth.onAuthStateChange(() => { setReviewValid(false); void check(); });
    return () => { live = false; subscription.unsubscribe(); };
  }, [isCoachReview, coachReview]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setToastVisible(true);
    setTimeout(() => setToastVisible(false), 2800);
  }, []);

  // ─── Save / unsave ──────────────────────────────────────────────────────────
  const handleToggleSave = useCallback(async () => {
    if (isCoachReview || isPlanPreview || !recipe) return;
    console.log('[RecipeDetail] Toggle save — currently saved:', isSaved, 'recipe:', recipe.name);
    if (isSaved) {
      setIsSaved(false);
      await unsaveRecipe(recipe.id);
      showToast(t('localization.screens.recipe0'));
    } else {
      setIsSaved(true);
      await saveRecipe({ ...recipe, is_saved: true });
      showToast(t('localization.screens.recipe1'));
    }
  }, [isSaved, recipe, saveRecipe, unsaveRecipe, showToast, t]);

  // ─── Make it fit my macros ──────────────────────────────────────────────────
  const handleMacroFit = useCallback(async () => {
    if (isCoachReview || isPlanPreview || !recipe || !params.recipe || fitRequest.current) return;
    const request: { owner: string | null } = { owner: null };
    fitRequest.current = request;
    fitResultOwner.current = null;
    setFitLoading(true);
    setMacroFitNote(null);
    const today = toLocalDateString();
    const unavailable = es
      ? 'No pude verificar tus metas y el diario de hoy. No se cambió la porción.'
      : 'Could not verify your targets and today’s diary. The portion was not changed.';
    try {
      const initialAuth = await supabase.auth.getUser();
      const owner = initialAuth.data.user?.id;
      if (fitRequest.current !== request) return;
      if (initialAuth.error || !owner) throw Error('recipe_fit_owner_unavailable');
      request.owner = owner;
      const [goal, diary] = await Promise.all([
        readActiveGoal(owner),
        supabase
          .from('meals')
          .select('meal_items(calories,protein,grams,is_scheduled,food_items!meal_items_food_item_id_fkey(calories,protein,serving_size,serving_unit,macros_per))')
          .eq('user_id', owner)
          .eq('date', today),
      ]);
      const currentAuth = await supabase.auth.getUser();
      if (fitRequest.current !== request) return;
      if (currentAuth.error || currentAuth.data.user?.id !== owner || toLocalDateString() !== today) {
        throw Error('recipe_fit_context_changed');
      }
      const consumed = diary.error ? null : sumRecipeFitConsumed(diary.data);
      if (!consumed) throw Error('recipe_fit_diary_unavailable');
      // Recipe display has a legacy fallback to 0. A missing protein value is not a verified zero.
      const input = JSON.parse(params.recipe);
      if (input?.diary_nutrition_complete === false || typeof input?.calories_per_serving !== 'number' || typeof input?.protein_per_serving !== 'number') {
        throw Error('recipe_fit_recipe_nutrition_unavailable');
      }
      const result = calculateRecipeFit(
        { calories: goal.daily_calories, protein: goal.protein_g },
        consumed,
        { calories: input.calories_per_serving, protein: input.protein_per_serving },
      );
      if (!result) throw Error('recipe_fit_recipe_nutrition_unavailable');
      if (result.servings !== null) setServings(result.servings);
      fitResultOwner.current = owner;
      setMacroFitNote(formatRecipeFit(result, getAppLocale()));
    } catch {
      if (fitRequest.current === request) showToast(unavailable);
    } finally {
      if (fitRequest.current === request) {
        fitRequest.current = null;
        setFitLoading(false);
      }
    }
  }, [params.recipe, recipe, showToast, es, isCoachReview, isPlanPreview]);

  // ─── Log to food diary ──────────────────────────────────────────────────────
  const handleLogToDiary = useCallback(async () => {
    if (planAdd || isPlanPreview || !recipe || addClaim.current) return;
    if (isCoachReview) {
      if (!coachReview || !reviewValid) return;
      addClaim.current = true; setLogging(true);
      try {
        const outcome = await addCoachRecipe(coachReview, logServings, {
          owner: async () => { const auth = await supabase.auth.getUser(); return auth.error ? undefined : auth.data.user?.id; },
          today: toLocalDateString, store: AsyncStorage,
          write: async body => { const { error } = await (supabase as any).rpc('log_food', body); if (error) throw error; },
        });
        setLogSheetVisible(false);
        setReviewMessage(outcome.status === 'complete' ? (es ? 'Añadida al diario.' : 'Added to diary.') : (es ? 'Revisa el diario antes de continuar; no se reintentó el registro.' : 'Review your diary before continuing; the entry was not retried.'));
      } finally { addClaim.current = false; setLogging(false); }
      return;
    }
    if (!logDestination || !logOwner) return;
    addClaim.current = true;
    setLogging(true);
    try {
      const description = t('localization.screens.servingCount', {
        count: logServings, quantity: logServings.toLocaleString(getAppLocale()),
      });
      const row = recipeDiaryRow(recipe, logServings, description);
      await writeDiaryFoods(logOwner, logDestination.date, logDestination.meal, [{ ...row, logged_at: new Date().toISOString() }]);
      fitRequest.current = null;
      fitResultOwner.current = null;
      setFitLoading(false);
      setMacroFitNote(null);
      setLogSheetVisible(false);
      showToast(t('localization.screens.recipeLogged', { name: recipe.name }));
    } catch {
      setLogSheetVisible(false);
      showToast(es ? 'No pude confirmar el registro. Revisa Food antes de reintentar.' :
        'Could not confirm the log. Check Food before trying again.');
    } finally {
      addClaim.current = false;
      setLogging(false);
    }
  }, [recipe, logServings, logDestination, logOwner, showToast, t, coachReview, isCoachReview, isPlanPreview, reviewValid, es, planAdd]);

  const handleOpenLogSheet = useCallback(async () => {
    if (!recipe || isPlanPreview || addClaim.current) return;
    if (isCoachReview) {
      setLogServings(servings);
      setLogSheetVisible(true);
      return;
    }
    if (recipe.diary_nutrition_complete === false || !completeRecipeMacros(recipe)) {
      showToast(es ? 'Faltan datos de nutrición para registrar esta receta.' : 'This recipe is missing nutrition needed to log it.');
      return;
    }
    const destination = recipeLogDestination(params.date, params.mealType ?? params.meal);
    if (!destination) {
      showToast(es ? 'Elige hoy o una fecha anterior en Food.' : 'Choose today or an earlier date in Food.');
      return;
    }
    addClaim.current = true;
    try {
      const auth = await supabase.auth.getUser();
      if (auth.error || !auth.data.user) throw Error('recipe_log_requires_owner');
      setLogOwner(auth.data.user.id);
      setLogDestination(destination);
      setLogServings(servings);
      setLogSheetVisible(true);
    } catch {
      showToast(t('localization.screens.recipe4'));
    } finally {
      addClaim.current = false;
    }
  }, [recipe, isPlanPreview, isCoachReview, params.date, params.mealType, params.meal, servings, showToast, es, t]);

  const saveToPlan = async () => {
    if (!planLive.current || !planAdd || !recipe || addClaim.current) return;
    if (!planRecipeReady) return;
    const attempt = planAttempt.current ?? { id: randomUUID(), servings };
    planAttempt.current = attempt;
    addClaim.current = true;
    setLogging(true);
    setPlanMessage('');
    try {
      const description = t('localization.screens.servingCount', {
        count: attempt.servings, quantity: attempt.servings.toLocaleString(getAppLocale()),
      });
      await addManualPlanRecipe(planAdd.target, attempt.id, recipe, attempt.servings, description,
        { expectedUserId: planAdd.ownerId, isCurrent: () => planLive.current });
      if (planLive.current) router.dismissTo({ pathname: '/meal-plan-detail', params: { planId: planAdd.target.planId } });
    } catch {
      if (planLive.current) setPlanMessage(es
        ? 'No pudimos confirmar que se añadió. Reintenta sin duplicar la receta.'
        : 'Could not confirm the recipe was added. Retry without duplicating it.');
    } finally {
      if (planLive.current) { addClaim.current = false; setLogging(false); }
    }
  };

  if (!recipe || (isCoachReview && !reviewValid)) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: bg }]}>
        <Stack.Screen options={{ title: t('localization.screens.recipe6'), headerShown: true }} />
        <View style={styles.centered}>
          <Text style={[styles.emptyText, { color: subColor }]}>{t('localization.screens.recipe7')}</Text>
        </View>
      </SafeAreaView>
    );
  }

  // ─── Computed macro values ──────────────────────────────────────────────────
  const scaledCalories = planPreview ? planPreview.totals.calories : Math.round(recipe.calories_per_serving * servings);
  const scaledProtein = planPreview ? planPreview.totals.protein : Math.round(recipe.protein_per_serving * servings);
  const scaledCarbs = planPreview ? planPreview.totals.carbs : Math.round(recipe.carbs_per_serving * servings);
  const scaledFat = planPreview ? planPreview.totals.fats : Math.round(recipe.fat_per_serving * servings);

  // Log sheet macros
  const logCalories = Math.round(recipe.calories_per_serving * logServings);
  const logProtein = Math.round(recipe.protein_per_serving * logServings);
  const logCarbs = Math.round(recipe.carbs_per_serving * logServings);
  const logFat = Math.round(recipe.fat_per_serving * logServings);
  const mealLabels = es ? { breakfast: 'Desayuno', lunch: 'Almuerzo', dinner: 'Cena', snack: 'Merienda' }
    : { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack' };

  const prepTimeText = recipe.prep_time_minutes != null ? `${recipe.prep_time_minutes} min` : null;

  // ─── Scaled ingredients ──────────────────────────────────────────────────────
  const scalingRatio = servings / (recipe.servings || 1);
  const scaledIngredients = (recipe.ingredients ?? []).map((ing, index) => {
    if (planPreview) return { ...ing, scaledCalories: planPreview.lineCalories[index] };
    if (isCoachReview) return { ...ing, scaledCalories: null };
    const amount = scaleRecipeAmount(ing.amount, scalingRatio, getAppLocale());
    return {
      ...ing,
      amount: amount ?? ing.amount,
      // Don't double an ingredient's displayed nutrition while its quantity is still unknown.
      scaledCalories: (amount !== null || scalingRatio === 1) && Number.isFinite(ing.calories)
        ? Math.round(ing.calories * scalingRatio)
        : null,
    };
  });

  return (
    <>
      <Stack.Screen
        options={{
          headerShown: true,
          title: '',
          headerTransparent: true,
          headerLeft: () => (
            <Pressable
              onPress={() => {
                console.log('[RecipeDetail] Back button pressed');
                router.back();
              }}
              style={styles.headerBackBtn}
              accessibilityRole="button"
            >
              <ChevronLeft size={24} color="#fff" />
            </Pressable>
          ),
        }}
      />

      <View style={[styles.container, { backgroundColor: bg }]}>
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: 120 + insets.bottom }}
        >
          {/* Hero image */}
          {!isCoachReview && (!isPlanPreview || !!recipe.id) && <RecipeImage
            recipeId={recipe.id}
            initialUrl={recipe.image_url}
            style={styles.heroImage}
            iconSize={56}
          />}

          {isPlanPreview && !recipe.id && <View style={[styles.heroImage, { backgroundColor: colors.primary + '25', alignItems: 'center', justifyContent: 'center' }]}>
            <Ionicons name="restaurant-outline" size={56} color={colors.primary} />
          </View>}
          {isCoachReview && <View style={{ padding: spacing.md, paddingTop: 90 }}><Text style={{ color: textColor }}>{es ? 'Revisión de Coach · ' : 'Coach review · '}{coachReview ? (es ? { breakfast: 'Desayuno', lunch: 'Almuerzo', dinner: 'Cena', snack: 'Snack' } : { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack' })[coachReview.meal] : ''} · {coachReview?.date}</Text><Text style={{ color: subColor }}>{es ? 'Las macros corresponden a la porción seleccionada. Ingredientes e instrucciones conservan la receta original de ' : 'Macros describe the selected portion. Ingredients and instructions remain the original recipe for '}{coachReview?.option.recipe?.source_servings}{es ? ' porciones. Confirma abajo antes de añadir al diario.' : ' servings. Confirm below before adding to your diary.'}</Text>{recipe.source_url && <Pressable accessibilityRole="link" onPress={() => { void Linking.openURL(recipe.source_url!); }}><Text style={{ color: colors.primary }}>{es ? 'Abrir fuente publicada' : 'Open published source'} · {recipe.source_name}</Text></Pressable>}</View>}
          {reviewMessage ? <Text accessibilityRole="alert" style={{ padding: spacing.md, color: textColor }}>{reviewMessage}</Text> : null}
          {/* Header section */}
          <View style={[styles.section, { paddingTop: spacing.md }]}>
            <Text style={[styles.recipeName, { color: textColor }]}>{recipe.name}</Text>

            {planPreview && <Text style={[styles.metaText, { color: subColor }]}>
              {es ? 'Cantidades y nutrición del plan. Abrir esta ficha no registra nada en Food.' : 'Plan amounts and nutrition. Opening this dish does not log anything in Food.'}
            </Text>}
            {planPreview && recipe.source_url && <Pressable accessibilityRole="link" onPress={() => { void Linking.openURL(recipe.source_url!); }}>
              <Text style={[styles.metaText, { color: colors.primary }]}>{es ? 'Ver receta original' : 'View original recipe'}</Text>
            </Pressable>}
            {/* Source row */}
            <View style={styles.sourceRow}>
              {prepTimeText && (
                <View style={styles.metaItem}>
                  <Clock size={13} color={subColor} />
                  <Text style={[styles.metaText, { color: subColor }]}>{prepTimeText}</Text>
                </View>
              )}
            </View>

            {/* Tags */}
            {(recipe.tags ?? []).length > 0 && (
              <View style={styles.tagsRow}>
                {(recipe.tags ?? []).map((tag) => {
                  const tagColor = TAG_COLORS[tag] || colors.primary;
                  return (
                    <View key={tag} style={[styles.tagPill, { backgroundColor: tagColor + '18', borderColor: tagColor + '40' }]}>
                      <Text style={[styles.tagText, { color: tagColor }]}>{tag}</Text>
                    </View>
                  );
                })}
              </View>
            )}
          </View>

          {/* Macro pills */}
          <View style={[styles.macroPillsRow, { paddingHorizontal: spacing.md }]}>
            <MacroPill label={t('localization.screens.recipe8')} value={scaledCalories} unit=" kcal" bgColor={colors.calories} isDark={isDark} />
            <MacroPill label={t('localization.screens.recipe9')} value={scaledProtein} unit="g" bgColor={colors.protein} isDark={isDark} />
            <MacroPill label={t('localization.screens.recipe10')} value={scaledCarbs} unit="g" bgColor={colors.carbs} isDark={isDark} />
            <MacroPill label={t('localization.screens.recipe11')} value={scaledFat} unit="g" bgColor={colors.fats} isDark={isDark} />
          </View>

          {planAdd && (planMessage || !planRecipeReady) &&
            <Text accessibilityLiveRegion="polite" style={{ color: textColor, padding: spacing.md }}>
              {planMessage || (es ? 'Esta receta no tiene datos suficientes para añadirla al plan.' : 'This recipe does not have enough information to add it to a plan.')}
            </Text>}

          {/* Servings selector */}
          <View style={[styles.card, { backgroundColor: cardBg, borderColor, marginHorizontal: spacing.md, marginTop: spacing.sm }]}>
            <Text style={[styles.sectionTitle, { color: textColor }]}>{t('localization.screens.recipe12')}</Text>
            {planPreview ? <Text style={[styles.servingsValue, { color: textColor, marginTop: spacing.sm }]}>
              {planPreview.plannedServings != null
                ? planPreview.plannedServings.toLocaleString(getAppLocale(), { maximumFractionDigits: 3 })
                : (es ? 'Según las cantidades del plan' : 'See planned amounts')}
            </Text> : <View style={styles.servingsRow}>
              <Pressable
                onPress={() => {
                  const next = Math.max(0.5, servings - 0.5);
                  console.log('[RecipeDetail] Servings decreased to:', next);
                  setServings(next);
                  setMacroFitNote(null);
                }}
                style={[styles.servingsBtn, { backgroundColor: isDark ? colors.backgroundDark : colors.background }]}
                accessibilityRole="button"
                accessibilityLabel={t('localization.screens.decreaseServings')}
                disabled={fitLoading || !!planAttempt.current}
              >
                <Minus size={18} color={colors.primary} />
              </Pressable>
              <Text style={[styles.servingsValue, { color: textColor }]}>{servings.toLocaleString(getAppLocale())}</Text>
              <Pressable
                onPress={() => {
                  const next = Math.min(20, servings + 0.5);
                  console.log('[RecipeDetail] Servings increased to:', next);
                  setServings(next);
                  setMacroFitNote(null);
                }}
                style={[styles.servingsBtn, { backgroundColor: isDark ? colors.backgroundDark : colors.background }]}
                accessibilityRole="button"
                accessibilityLabel={t('localization.screens.increaseServings')}
                disabled={fitLoading || !!planAttempt.current}
              >
                <Plus size={18} color={colors.primary} />
              </Pressable>
            </View>}
          </View>

          {/* Make it fit my macros */}
          {!planAdd && !isCoachReview && !isPlanPreview && <View style={{ paddingHorizontal: spacing.md, marginTop: spacing.sm }}>
            <Pressable
              onPress={handleMacroFit}
              style={[styles.macroFitBtn, { borderColor: colors.primary + '60' }]}
              disabled={fitLoading}
              accessibilityRole="button"
            >
              {fitLoading ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Sparkles size={16} color={colors.primary} />
              )}
              <Text style={[styles.macroFitBtnText, { color: colors.primary }]}>
                {fitLoading ? t('localization.screens.recipe13') : t('localization.screens.recipe14')}
              </Text>
            </Pressable>
            {macroFitNote && (
              <View style={[styles.macroFitNote, { backgroundColor: colors.primary + '12', borderColor: colors.primary + '30' }]}>
                <Text accessibilityLiveRegion="polite" style={[styles.macroFitNoteText, { color: colors.primary }]}>{macroFitNote}</Text>
              </View>
            )}
          </View>}

          {/* Ingredients */}
          <View style={[styles.card, { backgroundColor: cardBg, borderColor, marginHorizontal: spacing.md, marginTop: spacing.md }]}>
            <Pressable
              onPress={() => {
                console.log('[RecipeDetail] Ingredients section toggled');
                setIngredientsExpanded((v) => !v);
              }}
              style={styles.sectionHeader}
              accessibilityRole="button"
            >
              <Text style={[styles.sectionTitle, { color: textColor }]}>
                {t('localization.screens.ingredients', { count: (recipe.ingredients ?? []).length })}
              </Text>
              {ingredientsExpanded
                ? <ChevronUp size={18} color={subColor} />
                : <ChevronDown size={18} color={subColor} />}
            </Pressable>
            {ingredientsExpanded && scaledIngredients.map((ing, idx) => (
              <View
                key={idx}
                style={[
                  styles.ingredientRow,
                  idx < scaledIngredients.length - 1 && { borderBottomWidth: 1, borderBottomColor: borderColor },
                ]}
              >
                <Text style={[styles.ingredientName, { color: textColor }]}>{String(ing.name ?? '')}</Text>
                <View style={styles.ingredientRight}>
                  <Text style={[styles.ingredientAmount, { color: subColor }]}>{ing.amount || (isPlanPreview ? (es ? 'Sin cantidad verificada' : 'No verified amount') : '')}</Text>
                  {ing.scaledCalories != null && <Text style={[styles.ingredientCals, { color: subColor }]}>{Math.round(ing.scaledCalories)} cal</Text>}
                </View>
              </View>
            ))}
          </View>

          {/* Instructions */}
          <View style={[styles.card, { backgroundColor: cardBg, borderColor, marginHorizontal: spacing.md, marginTop: spacing.md }]}>
            <Pressable
              onPress={() => {
                console.log('[RecipeDetail] Instructions section toggled');
                setInstructionsExpanded((v) => !v);
              }}
              style={styles.sectionHeader}
              accessibilityRole="button"
            >
              <Text style={[styles.sectionTitle, { color: textColor }]}>
                {t('localization.screens.instructions', { count: (recipe.instructions ?? []).length })}
              </Text>
              {instructionsExpanded
                ? <ChevronUp size={18} color={subColor} />
                : <ChevronDown size={18} color={subColor} />}
            </Pressable>
            {instructionsExpanded && planPreview && <Text style={[styles.metaText, { color: subColor, marginHorizontal: spacing.md, marginBottom: spacing.sm }]}>
              {planPreview.sourceServings == null
                ? (es ? 'Este plato no tiene una receta vinculada con cantidades que coincidan.' : 'This dish has no linked recipe with matching amounts.')
                : (es ? 'Los pasos son los de la receta original para ' : 'These are the original recipe steps for ')
                  + planPreview.sourceServings.toLocaleString(getAppLocale()) + (es ? ' porciones.' : ' servings.')}
            </Text>}
            {instructionsExpanded && (recipe.instructions ?? []).map((step, idx) => (
              <View key={idx} style={styles.instructionRow}>
                <View style={[styles.stepCircle, { backgroundColor: colors.primary }]}>
                  <Text style={styles.stepNumber}>{idx + 1}</Text>
                </View>
                <Text style={[styles.stepText, { color: textColor }]}>{String(step)}</Text>
              </View>
            ))}
          </View>

          {/* Reviews */}
          {(recipe.reviews ?? []).length > 0 && (
            <View style={[styles.card, { backgroundColor: cardBg, borderColor, marginHorizontal: spacing.md, marginTop: spacing.md }]}>
              <Pressable
                onPress={() => {
                  console.log('[RecipeDetail] Reviews section toggled');
                  setReviewsExpanded((v) => !v);
                }}
                style={styles.sectionHeader}
                accessibilityRole="button"
              >
                <Text style={[styles.sectionTitle, { color: textColor }]}>
                  {t('localization.screens.reviews', { count: (recipe.reviews ?? []).length })}
                </Text>
                {reviewsExpanded
                  ? <ChevronUp size={18} color={subColor} />
                  : <ChevronDown size={18} color={subColor} />}
              </Pressable>
              {reviewsExpanded && (recipe.reviews ?? []).map((review, idx) => (
                <View
                  key={idx}
                  style={[
                    styles.reviewCard,
                    { backgroundColor: isDark ? colors.backgroundDark : colors.background },
                    idx < recipe.reviews.length - 1 && { marginBottom: spacing.sm },
                  ]}
                >
                  <View style={styles.reviewHeader}>
                    <Text style={[styles.reviewAuthor, { color: textColor }]}>{review.author}</Text>
                    <StarRating rating={review.rating} />
                  </View>
                  <Text style={[styles.reviewText, { color: subColor }]}>"{review.text}"</Text>
                </View>
              ))}
            </View>
          )}
        </ScrollView>

        {/* Bottom bar */}
        {!isPlanPreview && <View
          style={[
            styles.bottomBar,
            {
              backgroundColor: cardBg,
              borderTopColor: borderColor,
              paddingBottom: insets.bottom + 8,
            },
          ]}
        >
          {!planAdd && !isCoachReview && <Pressable
            onPress={handleToggleSave}
            style={[styles.bookmarkBtn, { borderColor }]}
            accessibilityRole="button"
            accessibilityLabel={isSaved ? t('localization.screens.recipe15') : t('localization.screens.recipe16')}
          >
            {isSaved
              ? <BookmarkCheck size={22} color={colors.primary} fill={colors.primary} />
              : <Bookmark size={22} color={subColor} />}
          </Pressable>}
          <Pressable
            onPress={planAdd ? saveToPlan : handleOpenLogSheet}
            disabled={!!planAdd && (logging || !planRecipeReady)}
            style={[styles.logBtn, { backgroundColor: colors.primary }]}
            accessibilityRole="button"
          >
            <Text style={styles.logBtnText}>{planAdd ? (logging ? (es ? 'Añadiendo…' : 'Adding…') : (es ? 'Añadir al plan' : 'Add to Plan')) : t('localization.screens.recipe17')}</Text>
          </Pressable>
        </View>}
      </View>

      {/* Log sheet modal */}
      {!planAdd && !isPlanPreview && <Modal
        visible={logSheetVisible}
        transparent
        animationType="slide"
        onRequestClose={() => {
          console.log('[RecipeDetail] Log sheet dismissed');
          setLogSheetVisible(false);
        }}
      >
        <Pressable
          style={styles.modalOverlay}
          onPress={() => setLogSheetVisible(false)}
        />
        <View
          style={[
            styles.logSheet,
            {
              backgroundColor: cardBg,
              paddingBottom: insets.bottom + 16,
            },
          ]}
        >
          <View style={[styles.logSheetHandle, { backgroundColor: borderColor }]} />
          <Text style={[styles.logSheetTitle, { color: textColor }]}>{recipe.name}</Text>

          {!isCoachReview && logDestination && <View style={styles.logDestination}>
            <Text style={[styles.logSheetLabel, { color: subColor }]}>
              {es ? 'Registrar el' : 'Log on'} {new Date(logDestination.date + 'T12:00:00').toLocaleDateString(getAppLocale(), {
                month: 'short', day: 'numeric', year: 'numeric',
              })}
            </Text>
            <View style={styles.logMealChoices}>
              {RECIPE_LOG_MEALS.map(meal => {
                const selected = logDestination.meal === meal;
                return <Pressable key={meal} accessibilityRole="button" accessibilityState={{ selected }}
                  disabled={logging} onPress={() => setLogDestination(current => current ? { ...current, meal } : current)}
                  style={[styles.logMealChoice, { borderColor: selected ? colors.primary : borderColor }]}>
                  <Text style={{ color: selected ? colors.primary : textColor }}>{mealLabels[meal]}</Text>
                </Pressable>;
              })}
            </View>
          </View>}

          {/* Servings */}
          <View style={styles.logSheetRow}>
            <Text style={[styles.logSheetLabel, { color: subColor }]}>{t('localization.screens.recipe12')}</Text>
            <View style={styles.servingsRow}>
              <Pressable
                onPress={() => {
                  const next = Math.max(0.5, logServings - 0.5);
                  console.log('[RecipeDetail] Log servings decreased to:', next);
                  setLogServings(next);
                }}
                style={[styles.servingsBtn, { backgroundColor: isDark ? colors.backgroundDark : colors.background }]}
                accessibilityRole="button"
                accessibilityLabel={t('localization.screens.decreaseServings')}
              >
                <Minus size={16} color={colors.primary} />
              </Pressable>
              <Text style={[styles.servingsValue, { color: textColor }]}>{logServings.toLocaleString(getAppLocale())}</Text>
              <Pressable
                onPress={() => {
                  const next = Math.min(20, logServings + 0.5);
                  console.log('[RecipeDetail] Log servings increased to:', next);
                  setLogServings(next);
                }}
                style={[styles.servingsBtn, { backgroundColor: isDark ? colors.backgroundDark : colors.background }]}
                accessibilityRole="button"
                accessibilityLabel={t('localization.screens.increaseServings')}
              >
                <Plus size={16} color={colors.primary} />
              </Pressable>
            </View>
          </View>

          {/* Macro preview */}
          <View style={[styles.logMacroRow, { backgroundColor: isDark ? colors.backgroundDark : colors.background, borderColor }]}>
            <View style={styles.logMacroItem}>
              <Text style={[styles.logMacroValue, { color: colors.calories }]}>{logCalories}</Text>
              <Text style={[styles.logMacroLabel, { color: subColor }]}>cal</Text>
            </View>
            <View style={[styles.logMacroDivider, { backgroundColor: borderColor }]} />
            <View style={styles.logMacroItem}>
              <Text style={[styles.logMacroValue, { color: colors.protein }]}>{logProtein}g</Text>
              <Text style={[styles.logMacroLabel, { color: subColor }]}>{t('localization.screens.recipe19')}</Text>
            </View>
            <View style={[styles.logMacroDivider, { backgroundColor: borderColor }]} />
            <View style={styles.logMacroItem}>
              <Text style={[styles.logMacroValue, { color: colors.carbs }]}>{logCarbs}g</Text>
              <Text style={[styles.logMacroLabel, { color: subColor }]}>{t('localization.screens.recipe20')}</Text>
            </View>
            <View style={[styles.logMacroDivider, { backgroundColor: borderColor }]} />
            <View style={styles.logMacroItem}>
              <Text style={[styles.logMacroValue, { color: colors.fats }]}>{logFat}g</Text>
              <Text style={[styles.logMacroLabel, { color: subColor }]}>{t('localization.screens.recipe21')}</Text>
            </View>
          </View>

          {/* Add to log button */}
          <Pressable
            onPress={handleLogToDiary}
            style={[styles.addToLogBtn, { backgroundColor: colors.primary }]}
            disabled={logging || (isCoachReview ? (!reviewValid || !!coachReview?.stopped) : !logDestination || !logOwner)}
            accessibilityRole="button"
          >
            {logging
              ? <ActivityIndicator color="#fff" />
              : <Text style={styles.addToLogBtnText}>{t('localization.screens.recipe18')}</Text>}
          </Pressable>
        </View>
      </Modal>}

      {/* Toast */}
      <Toast message={toastMsg} visible={toastVisible} />
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  emptyText: { fontSize: 16 },
  headerBackBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(0,0,0,0.4)',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 4,
  },
  heroImage: {
    width: '100%',
    height: 250,
    overflow: 'hidden',
  },

  section: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
  },
  recipeName: {
    fontSize: 22,
    fontWeight: '700',
    marginBottom: spacing.sm,
    lineHeight: 28,
  },
  sourceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  sourceLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  sourceName: {
    fontSize: 13,
    fontWeight: '500',
  },
  metaItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  metaText: {
    fontSize: 13,
  },
  tagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    marginTop: spacing.xs,
  },
  tagPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: borderRadius.full,
    borderWidth: 1,
  },
  tagText: {
    fontSize: 11,
    fontWeight: '600',
  },
  macroPillsRow: {
    flexDirection: 'row',
    gap: spacing.xs,
    marginTop: spacing.sm,
  },
  macroPill: {
    flex: 1,
    borderRadius: borderRadius.md,
    borderWidth: 1,
    paddingVertical: spacing.sm,
    alignItems: 'center',
  },
  macroPillLabel: {
    fontSize: 10,
    fontWeight: '500',
    marginBottom: 2,
    textTransform: 'uppercase',
    letterSpacing: 0.3,
  },
  macroPillValue: {
    fontSize: 15,
    fontWeight: '700',
  },
  macroPillUnit: {
    fontSize: 10,
    fontWeight: '400',
  },
  card: {
    borderRadius: borderRadius.lg,
    borderWidth: 1,
    padding: spacing.md,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.sm,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  servingsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  servingsBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  servingsValue: {
    fontSize: 18,
    fontWeight: '700',
    minWidth: 40,
    textAlign: 'center',
  },
  macroFitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingVertical: 12,
    borderRadius: borderRadius.md,
    borderWidth: 1.5,
  },
  macroFitBtnText: {
    fontSize: 14,
    fontWeight: '600',
  },
  macroFitNote: {
    marginTop: spacing.sm,
    padding: spacing.sm,
    borderRadius: borderRadius.sm,
    borderWidth: 1,
  },
  macroFitNoteText: {
    fontSize: 13,
    lineHeight: 18,
  },
  ingredientRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
  },
  ingredientName: {
    fontSize: 14,
    flex: 1,
    marginRight: spacing.sm,
  },
  ingredientRight: {
    alignItems: 'flex-end',
    gap: 2,
  },
  ingredientAmount: {
    fontSize: 13,
    fontWeight: '500',
  },
  ingredientCals: {
    fontSize: 11,
  },
  instructionRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginBottom: spacing.md,
    alignItems: 'flex-start',
  },
  stepCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginTop: 1,
  },
  stepNumber: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '700',
  },
  stepText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
  },
  reviewCard: {
    borderRadius: borderRadius.md,
    padding: spacing.sm,
  },
  reviewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  reviewAuthor: {
    fontSize: 13,
    fontWeight: '600',
  },
  reviewText: {
    fontSize: 13,
    lineHeight: 18,
    fontStyle: 'italic',
  },
  bottomBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
  },
  bookmarkBtn: {
    width: 48,
    height: 48,
    borderRadius: borderRadius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logBtn: {
    flex: 1,
    height: 48,
    borderRadius: borderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logBtnText: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '700',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.4)',
  },
  logSheet: {
    borderTopLeftRadius: borderRadius.xl,
    borderTopRightRadius: borderRadius.xl,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
  },
  logSheetHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: spacing.md,
  },
  logSheetTitle: {
    fontSize: 17,
    fontWeight: '700',
    marginBottom: spacing.md,
  },
  logDestination: { gap: 8, marginBottom: 12 },
  logMealChoices: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  logMealChoice: { borderWidth: 1, borderRadius: 8, minHeight: 40, justifyContent: 'center', paddingHorizontal: 8 },
  logSheetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.md,
  },
  logSheetLabel: {
    fontSize: 14,
    fontWeight: '500',
  },
  logMacroRow: {
    flexDirection: 'row',
    borderRadius: borderRadius.md,
    borderWidth: 1,
    marginBottom: spacing.md,
    overflow: 'hidden',
  },
  logMacroItem: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: spacing.sm,
  },
  logMacroDivider: {
    width: 1,
  },
  logMacroValue: {
    fontSize: 16,
    fontWeight: '700',
  },
  logMacroLabel: {
    fontSize: 11,
    marginTop: 2,
  },
  addToLogBtn: {
    height: 50,
    borderRadius: borderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addToLogBtnText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
  },
  toast: {
    position: 'absolute',
    bottom: 100,
    left: spacing.xl,
    right: spacing.xl,
    backgroundColor: 'rgba(0,0,0,0.8)',
    borderRadius: borderRadius.md,
    paddingVertical: 12,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
  },
  toastText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '500',
  },
});
