import {toLocalDateString} from '@/utils/dateUtils';
import {diaryMealTypeForLocalTime} from '@/utils/diaryMealType';
import {useReviewedStyleEligibility} from '@/hooks/useReviewedStyleEligibility';
import {checkFoodExclusions,foodExclusionMessage} from '@/utils/foodExclusionInput';
import {compatibleProteins,isProteinCompatible,recipeStyleForSave,selectableRecipeStyleOptions} from '@/utils/mealPreferenceCompatibility';
import {useOnboardingReviewedPreview,onboardingReviewedEnabled} from '@/components/OnboardingReviewedPreview';
import {OnboardingEntry} from '@/features/onboarding/entryContext';
import {reviewedPlanningRoute} from '@/utils/reviewedPlanCalendar';
import {OnboardingPlanOffer} from '@/components/OnboardingPlanOffer';
import {usePremium} from '@/hooks/usePremium';
import { metricLossRateLabel } from '@/utils/weightUnits';
import { PremiumCheckpointInline } from '@/components/PremiumCheckpointInline';
import type { PremiumFlow } from '@/utils/premiumCheckpointContract';
import { PremiumCheckpointScrollView } from '@/components/PremiumCheckpointViewport';
import { premiumEntry } from '@/utils/premiumCheckpoints';
import { getAppLocale } from '@/lib/localization';
import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  Animated,
  Dimensions,
  Platform,
  Alert,
  ActivityIndicator,
  ImageBackground,
  Image,
  KeyboardAvoidingView,
  ScrollView,
} from 'react-native';
import { IconSymbol } from '@/components/IconSymbol';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import Constants from 'expo-constants';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { supabase } from '@/lib/supabase/client';
import { trackEvent } from '@/utils/analytics';
import { trackOnboardingEvent, trackPaywallActionOnce, getOrCreateSessionId } from '@/utils/onboardingAnalytics';
import { prepareOnboardingNutrition, recoveredOnboardingPresentation } from '@/utils/onboardingNutrition';
import { useInitialOnboarding } from '@/hooks/useInitialOnboarding';
import { Sex, GoalType, ActivityLevel } from '@/types';
import Purchases, { isPurchasesAvailable } from '@/utils/purchases';
import AsyncStorage from '@react-native-async-storage/async-storage';


const BG_IMAGE = require('../../assets/images/3ce4e800-3062-4acc-9a7a-16575bc5185c.jpeg');
const PRIMARY = '#4CAF50';
const DARK_BG = '#0A0A0A';

const DIETARY_OPTIONS = [
  { label: 'Vegetarian', value: 'vegetarian' },
  { label: 'Vegan', value: 'vegan' },
  { label: 'Gluten-Free', value: 'gluten-free' },
  { label: 'Dairy-Free', value: 'dairy-free' },
  { label: 'Halal', value: 'halal' },
  { label: 'Nut-Free', value: 'nut-free' },
];

const PROTEIN_OPTIONS = [
  { label: 'Chicken', value: 'chicken' },
  { label: 'Turkey', value: 'turkey' },
  { label: 'Beef', value: 'beef' },
  { label: 'Pork', value: 'pork' },
  { label: 'Salmon', value: 'salmon' },
  { label: 'Tuna', value: 'tuna' },
  { label: 'Shrimp', value: 'shrimp' },
  { label: 'Cod', value: 'cod' },
  { label: 'Tilapia', value: 'tilapia' },
  { label: 'Eggs', value: 'eggs' },
  { label: 'Greek Yogurt', value: 'greek-yogurt' },
  { label: 'Cottage Cheese', value: 'cottage-cheese' },
  { label: 'Whey Protein', value: 'whey-protein' },
  { label: 'Tofu', value: 'tofu' },
  { label: 'Tempeh', value: 'tempeh' },
  { label: 'Edamame', value: 'edamame' },
  { label: 'Lentils', value: 'lentils' },
  { label: 'Chickpeas', value: 'chickpeas' },
  { label: 'Black Beans', value: 'black-beans' },
];

const RECIPE_STYLE_OPTIONS = [
  { label: 'Air Fryer', value: 'air-fryer' },
  { label: 'Meal Prep', value: 'meal-prep' },
  { label: 'Under 30 Minutes', value: 'under-30-minutes' },
  { label: 'One Pan Meals', value: 'one-pan-meals' },
  { label: 'Slow Cooker', value: 'slow-cooker' },
  { label: 'Instant Pot', value: 'instant-pot' },
  { label: 'Easy Recipes', value: 'easy-recipes' },
  { label: 'Freezer Friendly', value: 'freezer-friendly' },
];

export default function CompleteOnboardingScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const { width } = Dimensions.get('window');

  const [step, setStep] = useState(0);
  const slideAnim = useRef(new Animated.Value(0)).current;
  const trackedStepRef = useRef<number>(-1);
  const sessionIdRef = React.useRef<string | null>(null);

  useEffect(() => {
    getOrCreateSessionId().then(id => {
      sessionIdRef.current = id;
      console.log('[Onboarding] Session ID captured at mount:', id);
    });
  }, []);

  // Body data
  const [sex, setSex] = useState<Sex | null>(null);
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [units, setUnits] = useState<'metric' | 'imperial'>('metric');
  const [heightFeet, setHeightFeet] = useState('');
  const [heightInches, setHeightInches] = useState('');
  const [heightCm, setHeightCm] = useState('');
  const [weight, setWeight] = useState('');
  const [goalWeight, setGoalWeight] = useState('');
  const [goalType, setGoalType] = useState<GoalType>('lose');
  const [lossRateLbsPerWeek, setLossRateLbsPerWeek] = useState<number>(1.0);
  const [activityLevel, setActivityLevel] = useState<ActivityLevel | null>(null);

  // Pain point
  const [painPoint, setPainPoint] = useState<number | null>(null);

  // Food preferences
  const [dietaryRestrictions, setDietaryRestrictions] = useState<string[]>([]);
  const [proteinPreferences, setProteinPreferences] = useState<string[]>([]);
  const [recipeStyles, setRecipeStyles] = useState<string[]>([]);
  const [dislikedFoods, setDislikedFoods] = useState('');

  const onboarding = useInitialOnboarding();
  const entry=React.useContext(OnboardingEntry);
  const es=/^es/i.test(getAppLocale());
  const reviewedOnboarding=onboardingReviewedEnabled;
  const reviewed=useOnboardingReviewedPreview(reviewedOnboarding&&onboarding.saved&&step>=10?entry.owner:null,es);
  const premium=usePremium();
  const canChooseDays=premium.isPremium&&!premium.loading&&!premium.error&&premium.ownerId===entry.owner;

  // Preview is read-only. The user must explicitly accept these targets before
  // the atomic production RPC can write profile + goal together.
  const previewResult = useMemo(() => {
    if (step < (reviewedOnboarding?8:9) || !onboarding.snapshot) return { prepared: null, error: null };
    const exclusions=checkFoodExclusions(dislikedFoods);
    if(reviewedOnboarding&&!exclusions.ok)return {prepared:null,error:foodExclusionMessage(exclusions,es)};
    try {
      return { prepared: prepareOnboardingNutrition({ dateOfBirth, sex, units, heightFeet, heightInches, heightCm,
        weight, goalWeight, goalType, lossRateLbsPerWeek, activityLevel, dietaryRestrictions,
        proteinPreferences:reviewedOnboarding?compatibleProteins(proteinPreferences,dietaryRestrictions,exclusions.ok?exclusions.keys:[]):proteinPreferences, recipeStyles, dislikedFoods }, onboarding.snapshot, new Date()), error: null };
    } catch (failure) {
      return { prepared: null, error: failure instanceof Error ? failure.message : 'Please review your information.' };
    }
  }, [step, onboarding.snapshot, dateOfBirth, sex, units, heightFeet, heightInches, heightCm, weight, goalWeight,
    goalType, lossRateLbsPerWeek, activityLevel, dietaryRestrictions, proteinPreferences, recipeStyles, dislikedFoods,reviewedOnboarding,es]);
  const draftGoal=previewResult.prepared?.preview;
  const style=useReviewedStyleEligibility(reviewedOnboarding&&(step===8||step===9)?entry.owner:null,es,{
    dietary_restrictions:dietaryRestrictions,protein_preferences:proteinPreferences,disliked_foods:dislikedFoods,
  },draftGoal?{calories:draftGoal.calories,protein:draftGoal.protein,carbs:draftGoal.carbs,fat:draftGoal.fats}:null);
  const resolvedRecipeStyles=reviewedOnboarding?recipeStyleForSave(recipeStyles,style.availableStyles):recipeStyles;
  const recoveredPresentation = useMemo(() => {
    try { return { value: recoveredOnboardingPresentation(onboarding.recoveredInput), error: null }; }
    catch { return { value: null, error: 'The saved request needs review before continuing.' }; }
  }, [onboarding.recoveredInput]);
  const calcWeeks = recoveredPresentation.value?.weeks ?? previewResult.prepared?.preview.weeks ?? 0;
  // A cold start goes directly to the existing recovery controls, never through
  // new body-data entry or an automatic replay of the original request.
  useEffect(() => { if (onboarding.pending && !onboarding.loading && step < 9) setStep(9); }, [onboarding.pending, onboarding.loading, step]);

  // Animated bullets for step 2
  const bullet1Anim = useRef(new Animated.Value(0)).current;
  const bullet2Anim = useRef(new Animated.Value(0)).current;
  const bullet3Anim = useRef(new Animated.Value(0)).current;
  const bullet4Anim = useRef(new Animated.Value(0)).current;
  const bullet5Anim = useRef(new Animated.Value(0)).current;


  // ─── Navigation ────────────────────────────────────────────────────────────

  const goToStep = (nextStep: number) => {
    const direction = nextStep > step ? 1 : -1;
    slideAnim.setValue(direction * width);
    setStep(nextStep);
    Animated.spring(slideAnim, {
      toValue: 0,
      useNativeDriver: true,
      tension: 65,
      friction: 11,
    }).start();
  };

  const goNext = () => {
    console.log(`[Onboarding] Advancing from step ${step} to step ${step + 1}`);
    if (step === 9) {
      trackEvent('onboarding_completed');
    }
    trackOnboardingEvent('onboarding_step_completed', step);
    goToStep(step + 1);
  };

  const goBack = () => {
    if (step > 0 && !onboarding.saving && !onboarding.pending && !onboarding.saved) {
      console.log(`[Onboarding] Going back from step ${step} to step ${step - 1}`);
      trackOnboardingEvent('onboarding_back_tapped', step);
      goToStep(step - 1);
    }
  };

  // ─── Bullet animations (step 2) ────────────────────────────────────────────

  useEffect(() => {
    if (step === 2) {
      bullet1Anim.setValue(0);
      bullet2Anim.setValue(0);
      bullet3Anim.setValue(0);
      bullet4Anim.setValue(0);
      bullet5Anim.setValue(0);
      Animated.sequence([
        Animated.timing(bullet1Anim, { toValue: 1, duration: 400, useNativeDriver: true }),
        Animated.delay(200),
        Animated.timing(bullet2Anim, { toValue: 1, duration: 400, useNativeDriver: true }),
        Animated.delay(200),
        Animated.timing(bullet3Anim, { toValue: 1, duration: 400, useNativeDriver: true }),
        Animated.delay(200),
        Animated.timing(bullet4Anim, { toValue: 1, duration: 400, useNativeDriver: true }),
        Animated.delay(200),
        Animated.timing(bullet5Anim, { toValue: 1, duration: 400, useNativeDriver: true }),
      ]).start();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  // ─── Step viewed tracking ──────────────────────────────────────────────────

  useEffect(() => {
    if (trackedStepRef.current === step) return; // already tracked this step
    trackedStepRef.current = step;
    console.log(`[Onboarding] Step ${step} viewed`);
    trackOnboardingEvent('onboarding_step_viewed', step);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  const acceptPreparedGoal = async () => {
    if (!previewResult.prepared || onboarding.pending || onboarding.saving) return;
    if(reviewedOnboarding&&recipeStyles.length&&resolvedRecipeStyles===undefined){
      Alert.alert(es?'Estilo no verificado':'Cooking style not verified',es?'Vuelve a verificarlo o escoge Sin preferencia.':'Recheck availability or choose No preference.');
      goToStep(8);
      return;
    }
    if (await onboarding.run({goal:previewResult.prepared.goal,profile:{...previewResult.prepared.profile,recipe_styles:resolvedRecipeStyles??recipeStyles}})) goNext();
  };
  const retryOriginalRequest = async () => {
    if (!onboarding.canRetry || onboarding.saving || recoveredPresentation.error) return;
    if (await onboarding.run()) goNext();
  };
  const reviewFromStart = async () => {
    if (recoveredPresentation.error) { Alert.alert('Request needs review', 'The original request cannot be replaced while its result is uncertain. Please contact support to reconcile it.'); return; }
    if (onboarding.saving || (onboarding.pending && onboarding.canRetry)) return;
    // A newly read CAS must not silently legitimize an old form. Review begins
    // with explicit inputs again, never an automatic recalculation/retry.
    setSex(null); setDateOfBirth(''); setHeightFeet(''); setHeightInches(''); setHeightCm('');
    setWeight(''); setGoalWeight(''); setActivityLevel(null); setDietaryRestrictions([]);
    setProteinPreferences([]); setRecipeStyles([]); setDislikedFoods('');
    goToStep(3);
    await onboarding.review();
  };

  // ─── Purchase / finish ─────────────────────────────────────────────────────

  const handleStartTrial = async (premiumFlow: PremiumFlow) => {
    console.log('[Onboarding] Start Free Trial pressed');
    await trackPaywallActionOnce('trial', sessionIdRef.current ?? undefined);
    const route=premiumEntry('onboarding_complete',false,premiumFlow);
    if(reviewedOnboarding){
      if(!reviewed.preview||reviewed.preview.owner!==entry.owner||!await entry.confirmOnboarding(reviewed.preview.owner))return;
      if(canChooseDays)router.replace(reviewedPlanningRoute(reviewed.preview.id));
      else router.push({...route,params:{...route.params,reviewedPreview:reviewed.preview.id,reviewedOwner:reviewed.preview.owner}});
      return;
    }
    router.push(route);
  };

  const handleSkipTrial = async () => {
    console.log('[Onboarding] Skip trial pressed');
    await trackPaywallActionOnce('skip', sessionIdRef.current ?? undefined);
    console.log('[Onboarding] Skip trial → navigating to coach tab for first launch');
    const { data: { user } } = await supabase.auth.getUser();
    if(reviewedOnboarding){
      if(!user||user.id!==entry.owner||!await entry.confirmOnboarding(user.id))return;
      const now=new Date();
      void AsyncStorage.setItem(`first_launch_done_${user.id}`,'true').catch(()=>{});
      router.replace({pathname:'/add-food',params:{date:toLocalDateString(now),meal:diaryMealTypeForLocalTime(now)}});
      return;
    }
    if (user) await AsyncStorage.setItem(`first_launch_done_${user.id}`, 'true');
    router.replace('/(tabs)/coach');
  };

  // ─── Helpers ───────────────────────────────────────────────────────────────

  const toggleItem = (item: string, list: string[], setList: (v: string[]) => void) => {
    setList(list.includes(item) ? list.filter(i => i !== item) : [...list, item]);
  };

  const weightUnit = units === 'metric' ? 'kg' : 'lbs';

  // ─── Step 4 validation ─────────────────────────────────────────────────────

  const step4Valid = (() => {
    const number = (value: string) => /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value.trim()) : NaN;
    const height = units === 'imperial' ? (number(heightFeet) * 12 + number(heightInches)) * 2.54 : number(heightCm);
    const kilos = number(weight) * (units === 'imperial' ? 0.453592 : 1);
    const target = number(goalWeight) * (units === 'imperial' ? 0.453592 : 1);
    return height >= 100 && height <= 250 && kilos >= 20 && kilos <= 500 && target >= 20 && target <= 500
      && (units !== 'imperial' || (Number.isInteger(number(heightFeet)) && number(heightInches) < 12));
  })();

  // ─── Goal projection text ──────────────────────────────────────────────────

  const goalProjectionText = t('onboarding.reviewEstimate', {
    defaultValue: 'Review this initial estimate. It is not a measured Daily Burn or a guaranteed timeline. No adaptive recommendations are enabled.',
  });

  // ─── Progress bar ──────────────────────────────────────────────────────────

  const progress = Math.min(step / 10, 1);

  // ─── Render ────────────────────────────────────────────────────────────────

  if (onboarding.loading || onboarding.blocked || (!onboarding.snapshot && onboarding.error)) {
    return <View style={[styles.fullScreen, { backgroundColor: DARK_BG, justifyContent: 'center', padding: 24 }]}>
      {onboarding.loading ? <ActivityIndicator size="large" color={PRIMARY} /> : <>
        <Text style={styles.s9ErrorText}>{onboarding.error}</Text>
        <TouchableOpacity style={styles.primaryBtn} onPress={() => onboarding.blocked ? router.replace('/settings') : void onboarding.review()}>
          <Text style={styles.primaryBtnText}>{onboarding.blocked ? 'Open Settings' : 'Verify account again'}</Text>
        </TouchableOpacity>
      </>}
    </View>;
  }

  return (
    <View style={styles.root}>
      {/* Progress bar — steps 1–10 */}
      {step > 0 && (
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${progress * 100}%` }]} />
        </View>
      )}

      {/* Back button — steps 1–9 */}
      {step > 0 && step < 10 && (
        <TouchableOpacity style={styles.backBtn} onPress={goBack} disabled={onboarding.saving || onboarding.pending || onboarding.saved}>
          <Text style={styles.backBtnText}>‹</Text>
        </TouchableOpacity>
      )}

      <Animated.View style={[styles.stepContainer, { transform: [{ translateX: slideAnim }] }]}>
        {step === 0 && <Step0 onNext={goNext} />}
        {step === 1 && (
          <Step1
            painPoint={painPoint}
            setPainPoint={setPainPoint}
            onNext={goNext}
          />
        )}
        {step === 2 && (
          <Step2
            bullet1Anim={bullet1Anim}
            bullet2Anim={bullet2Anim}
            bullet3Anim={bullet3Anim}
            bullet4Anim={bullet4Anim}
            bullet5Anim={bullet5Anim}
            onNext={goNext}
          />
        )}
        {step === 3 && (
          <Step3
            sex={sex}
            setSex={setSex}
            dateOfBirth={dateOfBirth}
            setDateOfBirth={setDateOfBirth}
            units={units}
            setUnits={setUnits}
            onNext={goNext}
          />
        )}
        {step === 4 && (
          <Step4
            units={units}
            heightFeet={heightFeet}
            setHeightFeet={setHeightFeet}
            heightInches={heightInches}
            setHeightInches={setHeightInches}
            heightCm={heightCm}
            setHeightCm={setHeightCm}
            weight={weight}
            setWeight={setWeight}
            goalWeight={goalWeight}
            setGoalWeight={setGoalWeight}
            weightUnit={weightUnit}
            isValid={step4Valid}
            onNext={goNext}
          />
        )}
        {step === 5 && (
          <Step5
            goalType={goalType}
            setGoalType={setGoalType}
            lossRateLbsPerWeek={lossRateLbsPerWeek}
            setLossRateLbsPerWeek={setLossRateLbsPerWeek}
            units={units}
            onNext={goNext}
          />
        )}
        {step === 6 && (
          <Step6
            activityLevel={activityLevel}
            setActivityLevel={setActivityLevel}
            onNext={goNext}
          />
        )}
        {step === 7 && (
          <Step7
            dietaryRestrictions={dietaryRestrictions}
            proteinPreferences={proteinPreferences}
            filterReviewedProteins={reviewedOnboarding}
            toggleDietary={(item) => toggleItem(item, dietaryRestrictions, setDietaryRestrictions)}
            toggleProtein={(item) => toggleItem(item, proteinPreferences, setProteinPreferences)}
            onNext={goNext}
          />
        )}
        {step === 8 && (
          <Step8
            recipeStyles={recipeStyles}
            toggleRecipeStyle={(item) => reviewedOnboarding?setRecipeStyles(item?[item]:[]):toggleItem(item, recipeStyles, setRecipeStyles)}
            availableStyles={reviewedOnboarding?style.availableStyles:null}
            dislikedFoods={dislikedFoods}
            setDislikedFoods={setDislikedFoods}
            onNext={goNext}
          />
        )}
        {step === 9 && (
          <Step9
            saving={onboarding.saving}
            saveError={onboarding.error ?? recoveredPresentation.error ?? (onboarding.pending ? null : previewResult.error)}
            calories={previewResult.prepared?.preview.calories ?? null}
            protein={previewResult.prepared?.preview.protein ?? null}
            carbs={previewResult.prepared?.preview.carbs ?? null}
            fats={previewResult.prepared?.preview.fats ?? null}
            goalProjectionText={goalProjectionText}
            pending={onboarding.pending}
            canRetry={onboarding.canRetry && !recoveredPresentation.error}
            onRetry={retryOriginalRequest}
            onReview={reviewFromStart}
            onNext={acceptPreparedGoal}
          />
        )}
        {step === 10 && (
          <Step10
            onStartTrial={handleStartTrial}
            onViewPlan={reviewedOnboarding ? goNext : undefined}
            viewPlanLabel={es ? 'Ver mi plan' : 'See my plan'}
            onSkip={handleSkipTrial}
            totalWeeks={calcWeeks}
            goalWeight={recoveredPresentation.value?.goalWeight ?? goalWeight}
            weightUnit={recoveredPresentation.value?.weightUnit ?? weightUnit}
            currentWeight={recoveredPresentation.value?.weight ?? weight}
            lossRateLbsPerWeek={recoveredPresentation.value?.lossRateLbsPerWeek ?? lossRateLbsPerWeek}
            units={recoveredPresentation.value?.units ?? units}
            goalType={recoveredPresentation.value?.goalType ?? goalType}
          />
        )}
        {reviewedOnboarding && step === 11 && <OnboardingPlanOffer
          reviewed={reviewed} owner={entry.owner} es={es} canChooseDays={canChooseDays}
          premiumReady={!premium.loading} manualLabel={t('onboarding.doEverythingManually')}
          onBack={() => goToStep(10)} onPlan={handleStartTrial} onManual={handleSkipTrial}
        />}
      </Animated.View>
    </View>
  );
}

// ─── STEP 0 — EMOTION ────────────────────────────────────────────────────────

function Step0({ onNext }: { onNext: () => void }) {
  const { t } = useTranslation();
  return (
    <ImageBackground source={BG_IMAGE} style={styles.fullScreen} resizeMode="cover">
      <LinearGradient
        colors={['transparent', 'transparent', 'rgba(0,0,0,0.6)', 'rgba(0,0,0,0.95)', '#000000']}
        locations={[0, 0.35, 0.55, 0.75, 1]}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
        <SafeAreaView style={styles.step0Safe} edges={['top', 'bottom']}>
          <View style={styles.step0Content}>
            <Text style={styles.step0Headline}>{t('onboarding.step0Headline')}</Text>
            <Text style={styles.step0Sub}>
              {t('onboarding.step0Sub')}
            </Text>
            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={() => {
                console.log('[Onboarding] Step 0: Build My Plan pressed');
                onNext();
              }}
            >
              <Text style={styles.primaryBtnText}>{t('onboarding.buildMyPlan')}</Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
    </ImageBackground>
  );
}

// ─── ICON HELPER ─────────────────────────────────────────────────────────────

const renderOnboardingIcon = (iconValue: string, size = 24) => {
  const iconMap: Record<string, { ios: string; android: React.ComponentProps<typeof IconSymbol>['android_material_icon_name']; color: string }> = {
    '📊': { ios: 'chart.bar.fill', android: 'bar_chart', color: PRIMARY },
    '🔄': { ios: 'arrow.clockwise', android: 'refresh', color: PRIMARY },
    '⚡': { ios: 'bolt.fill', android: 'bolt', color: '#F59E0B' },
    '❤️': { ios: 'heart.fill', android: 'favorite', color: '#EF4444' },
    '📉': { ios: 'arrow.down.circle.fill', android: 'trending_down', color: '#EF4444' },
    '⚖️': { ios: 'scalemass.fill', android: 'balance', color: PRIMARY },
    '📈': { ios: 'arrow.up.circle.fill', android: 'trending_up', color: '#22C55E' },
    '🚶': { ios: 'figure.walk', android: 'directions_walk', color: PRIMARY },
    '🏃': { ios: 'figure.run', android: 'directions_run', color: PRIMARY },
    '💪': { ios: 'bolt.fill', android: 'bolt', color: PRIMARY },
    '🪑': { ios: 'chair.fill', android: 'chair', color: PRIMARY },
    '😩': { ios: 'face.dashed', android: 'sentiment_dissatisfied', color: PRIMARY },
    '😍': { ios: 'face.smiling', android: 'sentiment_very_satisfied', color: PRIMARY },
    '👕': { ios: 'tshirt.fill', android: 'checkroom', color: PRIMARY },
    '🧒': { ios: 'figure.child', android: 'child_care', color: PRIMARY },
  };
  const icon = iconMap[iconValue];
  if (!icon) return null;
  return <IconSymbol ios_icon_name={icon.ios} android_material_icon_name={icon.android} size={size} color={icon.color} />;
};

// ─── STEP 1 — PAIN ───────────────────────────────────────────────────────────

const PAIN_CARDS = [
  {
    emoji: '😩',
    title: "I don't know what to eat",
    subtitle: 'Guessing every meal is exhausting',
  },
  {
    emoji: '📊',
    title: 'I track but never see results',
    subtitle: 'Logging without progress is demoralizing',
  },
  {
    emoji: '🔄',
    title: 'I start strong, then fall off',
    subtitle: 'Consistency has always been the problem',
  },
];

function Step1({
  painPoint,
  setPainPoint,
  onNext,
}: {
  painPoint: number | null;
  setPainPoint: (v: number) => void;
  onNext: () => void;
}) {
  const { t } = useTranslation();
  const ctaDisabled = painPoint === null;
  const painCards = [
    {
      emoji: '😩',
      title: t('onboarding.pain0Title'),
      subtitle: t('onboarding.pain0Sub'),
    },
    {
      emoji: '📊',
      title: t('onboarding.pain1Title'),
      subtitle: t('onboarding.pain1Sub'),
    },
    {
      emoji: '🔄',
      title: t('onboarding.pain2Title'),
      subtitle: t('onboarding.pain2Sub'),
    },
  ];
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.flex1}>
      <PremiumCheckpointScrollView
        contentContainerStyle={styles.stepScroll}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <SafeAreaView edges={['top']} style={styles.safeTop} />
        <Text style={styles.stepTitle}>{t('onboarding.step1Title')}</Text>
        <Text style={styles.stepSubtitle}>{t('onboarding.step1Sub')}</Text>

        <View style={styles.cardList}>
          {painCards.map((card, idx) => {
            const selected = painPoint === idx;
            return (
              <TouchableOpacity
                key={idx}
                style={[styles.selectionCard, selected && styles.selectionCardSelected]}
                onPress={() => {
                  console.log(`[Onboarding] Pain point selected: ${card.title}`);
                  setPainPoint(idx);
                }}
              >
                {renderOnboardingIcon(card.emoji)}
                <View style={styles.cardTextBlock}>
                  <Text style={[styles.cardTitle, selected && styles.cardTitleSelected]}>{card.title}</Text>
                  <Text style={[styles.cardSubtitle, selected && styles.cardSubtitleSelected]}>{card.subtitle}</Text>
                </View>
              </TouchableOpacity>
            );
          })}
        </View>

        <TouchableOpacity
          style={[styles.primaryBtn, ctaDisabled && styles.primaryBtnDisabled]}
          onPress={() => {
            console.log('[Onboarding] Step 1: This is me pressed');
            onNext();
          }}
          disabled={ctaDisabled}
        >
          <Text style={styles.primaryBtnText}>{t('onboarding.thisIsMe')}</Text>
        </TouchableOpacity>
      </PremiumCheckpointScrollView>
    </KeyboardAvoidingView>
  );
}

// ─── STEP 2 — HOPE ───────────────────────────────────────────────────────────

const HOPE_BULLETS = [
  { icon: '😍', title: 'People will notice the difference before you mention it', body: '' },
  { icon: '👕', title: "You'll choose clothes because you love them—not because they hide you", body: '' },
  { icon: '⚡', title: "You'll wake up with more energy, confidence, and momentum", body: '' },
  { icon: '🧒', title: "You'll become the parent who plays, runs, and keeps up", body: '' },
  { icon: '❤️', title: "And you'll build a healthier body that stays with the people who need you", body: '' },
];

function Step2({
  bullet1Anim,
  bullet2Anim,
  bullet3Anim,
  bullet4Anim,
  bullet5Anim,
  onNext,
}: {
  bullet1Anim: Animated.Value;
  bullet2Anim: Animated.Value;
  bullet3Anim: Animated.Value;
  bullet4Anim: Animated.Value;
  bullet5Anim: Animated.Value;
  onNext: () => void;
}) {
  const { t } = useTranslation();
  const anims = [bullet1Anim, bullet2Anim, bullet3Anim, bullet4Anim, bullet5Anim];
  const hopeBullets = [
    { icon: '😍', title: t('onboarding.hope0') },
    { icon: '👕', title: t('onboarding.hope1') },
    { icon: '⚡', title: t('onboarding.hope2') },
    { icon: '🧒', title: t('onboarding.hope3') },
    { icon: '❤️', title: t('onboarding.hope4') },
  ];
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.flex1}>
      <PremiumCheckpointScrollView
        contentContainerStyle={styles.stepScroll}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <SafeAreaView edges={['top']} style={styles.safeTop} />
        <Text style={styles.stepTitle}>{t('onboarding.step2Title')}</Text>
        <Text style={styles.stepSubtitle}>{t('onboarding.step2Sub')}</Text>

        <View style={styles.cardList}>
          {hopeBullets.map((bullet, idx) => {
            const anim = anims[idx];
            const opacity = anim;
            const translateY = anim.interpolate({ inputRange: [0, 1], outputRange: [20, 0] });
            return (
              <Animated.View
                key={idx}
                style={[styles.hopeBullet, { opacity, transform: [{ translateY }] }]}
              >
                {renderOnboardingIcon(bullet.icon)}
                <View style={styles.hopeBulletText}>
                  <Text style={styles.hopeBulletTitle}>{bullet.title}</Text>
                </View>
              </Animated.View>
            );
          })}
        </View>

        <TouchableOpacity
          style={styles.primaryBtn}
          onPress={() => {
            console.log('[Onboarding] Step 2: I want this pressed');
            onNext();
          }}
        >
          <Text style={styles.primaryBtnText}>{t('onboarding.iWantThis')}</Text>
        </TouchableOpacity>
      </PremiumCheckpointScrollView>
    </KeyboardAvoidingView>
  );
}

// ─── STEP 3 — BODY DATA part 1 ───────────────────────────────────────────────

function Step3({
  sex,
  setSex,
  dateOfBirth,
  setDateOfBirth,
  units,
  setUnits,
  onNext,
}: {
  sex: Sex | null;
  setSex: (v: Sex) => void;
  dateOfBirth: string;
  setDateOfBirth: (v: string) => void;
  units: 'metric' | 'imperial';
  setUnits: (v: 'metric' | 'imperial') => void;
  onNext: () => void;
}) {
  const { t } = useTranslation();
  const ctaDisabled = !sex || !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth);
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.flex1}>
      <PremiumCheckpointScrollView
        contentContainerStyle={styles.stepScroll}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <SafeAreaView edges={['top']} style={styles.safeTop} />
        <Text style={styles.stepTitle}>{t('onboarding.step3Title')}</Text>
        <Text style={styles.stepSubtitle}>{t('onboarding.step3Sub')}</Text>

        {/* Sex */}
        <Text style={styles.fieldLabel}>{t('onboarding.biologicalSex')}</Text>
        <View style={styles.twoCardRow}>
          {([['male', '👨', t('onboarding.male')], ['female', '👩', t('onboarding.female')]] as const).map(([val, emoji, label]) => {
            const selected = sex === val;
            return (
              <TouchableOpacity
                key={val}
                style={[styles.twoCard, selected && styles.twoCardSelected]}
                onPress={() => {
                  console.log(`[Onboarding] Sex selected: ${val}`);
                  setSex(val);
                }}
              >
                <Text style={styles.twoCardEmoji}>{emoji}</Text>
                <Text style={[styles.twoCardLabel, selected && styles.twoCardLabelSelected]}>{label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Exact date of birth, never a fabricated January 1 from age */}
        <Text style={styles.fieldLabel}>{t('onboarding.dateOfBirth', { defaultValue: 'Date of birth (YYYY-MM-DD)' })}</Text>
        <TextInput
          style={styles.bigInput}
          placeholder="YYYY-MM-DD"
          placeholderTextColor="rgba(255,255,255,0.3)"
          keyboardType="numbers-and-punctuation"
          maxLength={10}
          value={dateOfBirth}
          onChangeText={setDateOfBirth}
          returnKeyType="done"
        />

        {/* Units */}
        <Text style={styles.fieldLabel}>{t('onboarding.preferredUnits')}</Text>
        <View style={styles.twoCardRow}>
          {([['metric', t('onboarding.metric'), 'kg / cm'], ['imperial', t('onboarding.imperial'), 'lbs / ft']] as const).map(([val, label, sub]) => {
            const selected = units === val;
            return (
              <TouchableOpacity
                key={val}
                style={[styles.twoCard, selected && styles.twoCardSelected]}
                onPress={() => {
                  console.log(`[Onboarding] Units selected: ${val}`);
                  setUnits(val);
                }}
              >
                <Text style={[styles.twoCardLabel, selected && styles.twoCardLabelSelected]}>{label}</Text>
                <Text style={[styles.twoCardSub, selected && styles.twoCardSubSelected]}>{sub}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <TouchableOpacity
          style={[styles.primaryBtn, ctaDisabled && styles.primaryBtnDisabled]}
          onPress={() => {
            console.log('[Onboarding] Step 3: Continue pressed');
            onNext();
          }}
          disabled={ctaDisabled}
        >
          <Text style={styles.primaryBtnText}>{t('onboarding.continueArrow')}</Text>
        </TouchableOpacity>
      </PremiumCheckpointScrollView>
    </KeyboardAvoidingView>
  );
}

// ─── STEP 4 — BODY DATA part 2 ───────────────────────────────────────────────

function Step4({
  units,
  heightFeet,
  setHeightFeet,
  heightInches,
  setHeightInches,
  heightCm,
  setHeightCm,
  weight,
  setWeight,
  goalWeight,
  setGoalWeight,
  weightUnit,
  isValid,
  onNext,
}: {
  units: 'metric' | 'imperial';
  heightFeet: string;
  setHeightFeet: (v: string) => void;
  heightInches: string;
  setHeightInches: (v: string) => void;
  heightCm: string;
  setHeightCm: (v: string) => void;
  weight: string;
  setWeight: (v: string) => void;
  goalWeight: string;
  setGoalWeight: (v: string) => void;
  weightUnit: string;
  isValid: boolean;
  onNext: () => void;
}) {
  const { t } = useTranslation();
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.flex1}>
      <PremiumCheckpointScrollView
        contentContainerStyle={styles.stepScroll}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <SafeAreaView edges={['top']} style={styles.safeTop} />
        <Text style={styles.stepTitle}>{t('onboarding.step4Title')}</Text>
        <Text style={styles.stepSubtitle}>{t('onboarding.step4Sub')}</Text>

        {/* Height */}
        <Text style={styles.fieldLabel}>{t('onboarding.yourHeight')}</Text>
        {units === 'imperial' ? (
          <View style={styles.twoInputRow}>
            <View style={styles.twoInputItem}>
              <TextInput
                style={styles.bigInput}
                placeholder="5"
                placeholderTextColor="rgba(255,255,255,0.3)"
                keyboardType="number-pad"
                value={heightFeet}
                onChangeText={setHeightFeet}
                returnKeyType="next"
              />
              <Text style={styles.inputSuffix}>ft</Text>
            </View>
            <View style={styles.twoInputItem}>
              <TextInput
                style={styles.bigInput}
                placeholder="9"
                placeholderTextColor="rgba(255,255,255,0.3)"
                keyboardType="number-pad"
                value={heightInches}
                onChangeText={setHeightInches}
                returnKeyType="next"
              />
              <Text style={styles.inputSuffix}>in</Text>
            </View>
          </View>
        ) : (
          <View style={styles.inputWithSuffix}>
            <TextInput
              style={[styles.bigInput, styles.flex1]}
              placeholder={t('localization.screens.exampleHeight')}
              placeholderTextColor="rgba(255,255,255,0.3)"
              keyboardType="number-pad"
              value={heightCm}
              onChangeText={setHeightCm}
              returnKeyType="next"
            />
            <Text style={styles.inputSuffix}>cm</Text>
          </View>
        )}

        {/* Current Weight */}
        <Text style={styles.fieldLabel}>{t('onboarding.currentWeight')}</Text>
        <View style={styles.inputWithSuffix}>
          <TextInput
            style={[styles.bigInput, styles.flex1]}
            placeholder={units === 'metric' ? 'e.g. 75' : 'e.g. 165'}
            placeholderTextColor="rgba(255,255,255,0.3)"
            keyboardType="decimal-pad"
            value={weight}
            onChangeText={setWeight}
            returnKeyType="next"
          />
          <Text style={styles.inputSuffix}>{weightUnit}</Text>
        </View>

        {/* Goal Weight */}
        <Text style={styles.fieldLabel}>{t('onboarding.goalWeight')}</Text>
        <Text style={styles.fieldHelper}>{t('onboarding.goalWeightHelper')}</Text>
        <View style={styles.inputWithSuffix}>
          <TextInput
            style={[styles.bigInput, styles.flex1]}
            placeholder={units === 'metric' ? 'e.g. 70' : 'e.g. 155'}
            placeholderTextColor="rgba(255,255,255,0.3)"
            keyboardType="decimal-pad"
            value={goalWeight}
            onChangeText={setGoalWeight}
            returnKeyType="done"
          />
          <Text style={styles.inputSuffix}>{weightUnit}</Text>
        </View>

        <TouchableOpacity
          style={[styles.primaryBtn, !isValid && styles.primaryBtnDisabled]}
          onPress={() => {
            console.log('[Onboarding] Step 4: Continue pressed');
            onNext();
          }}
          disabled={!isValid}
        >
          <Text style={styles.primaryBtnText}>{t('onboarding.continueArrow')}</Text>
        </TouchableOpacity>
      </PremiumCheckpointScrollView>
    </KeyboardAvoidingView>
  );
}

// ─── STEP 5 — GOAL + SPEED ───────────────────────────────────────────────────

const GOAL_CARDS = [
  { value: 'lose' as GoalType, emoji: '📉', title: 'Lose Weight', subtitle: 'Burn fat, keep muscle' },
  { value: 'maintain' as GoalType, emoji: '⚖️', title: 'Maintain', subtitle: 'Stay where you are, feel better' },
  { value: 'gain' as GoalType, emoji: '📈', title: 'Gain', subtitle: 'Build strength and size' },
];

function getSpeedOptions(units: 'metric' | 'imperial') {
  if (units === 'metric') {
    return [
      { value: 0.5, label: `${metricLossRateLabel(0.5)} kg/week`, sub: 'Slow & steady' },
      { value: 1.0, label: `${metricLossRateLabel(1.0)} kg/week`,  sub: 'Moderate' },
      { value: 1.5, label: `${metricLossRateLabel(1.5)} kg/week`, sub: 'Fast' },
      { value: 2.0, label: `${metricLossRateLabel(2.0)} kg/week`,  sub: 'Aggressive' },
    ];
  }
  return [
    { value: 0.5, label: '0.5 lb/week', sub: 'Slow & steady' },
    { value: 1.0, label: '1.0 lb/week', sub: 'Moderate' },
    { value: 1.5, label: '1.5 lb/week', sub: 'Fast' },
    { value: 2.0, label: '2.0 lb/week', sub: 'Aggressive' },
  ];
}

function Step5({
  goalType,
  setGoalType,
  lossRateLbsPerWeek,
  setLossRateLbsPerWeek,
  units,
  onNext,
}: {
  goalType: GoalType;
  setGoalType: (v: GoalType) => void;
  lossRateLbsPerWeek: number;
  setLossRateLbsPerWeek: (v: number) => void;
  units: 'metric' | 'imperial';
  onNext: () => void;
}) {
  const { t } = useTranslation();
  const goalCards = [
    { value: 'lose' as GoalType, emoji: '📉', title: t('onboarding.loseWeight'), subtitle: t('onboarding.loseWeightSub') },
    { value: 'maintain' as GoalType, emoji: '⚖️', title: t('onboarding.maintain'), subtitle: t('onboarding.maintainSub') },
    { value: 'gain' as GoalType, emoji: '📈', title: t('onboarding.gainWeight'), subtitle: t('onboarding.gainWeightSub') },
  ];
  const speedOptions = units === 'metric'
    ? [
        { value: 0.5, label: metricLossRateLabel(0.5).toLocaleString(getAppLocale()) + ' ' + t('localization.screens.kgWeek'), sub: t('onboarding.speedSlow') },
        { value: 1.0, label: metricLossRateLabel(1.0).toLocaleString(getAppLocale()) + ' ' + t('localization.screens.kgWeek'), sub: t('onboarding.speedModerate') },
        { value: 1.5, label: metricLossRateLabel(1.5).toLocaleString(getAppLocale()) + ' ' + t('localization.screens.kgWeek'), sub: t('onboarding.speedFast') },
        { value: 2.0, label: metricLossRateLabel(2.0).toLocaleString(getAppLocale()) + ' ' + t('localization.screens.kgWeek'), sub: t('onboarding.speedAggressive') },
      ]
    : [
        { value: 0.5, label: Number(0.5).toLocaleString(getAppLocale()) + ' ' + t('localization.screens.lbsWeek'), sub: t('onboarding.speedSlow') },
        { value: 1.0, label: Number(1.0).toLocaleString(getAppLocale()) + ' ' + t('localization.screens.lbsWeek'), sub: t('onboarding.speedModerate') },
        { value: 1.5, label: Number(1.5).toLocaleString(getAppLocale()) + ' ' + t('localization.screens.lbsWeek'), sub: t('onboarding.speedFast') },
        { value: 2.0, label: Number(2.0).toLocaleString(getAppLocale()) + ' ' + t('localization.screens.lbsWeek'), sub: t('onboarding.speedAggressive') },
      ];
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.flex1}>
      <PremiumCheckpointScrollView
        contentContainerStyle={styles.stepScroll}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <SafeAreaView edges={['top']} style={styles.safeTop} />
        <Text style={styles.stepTitle}>{t('onboarding.step5Title')}</Text>

        <View style={styles.cardList}>
          {goalCards.map((card) => {
            const selected = goalType === card.value;
            return (
              <TouchableOpacity
                key={card.value}
                style={[styles.selectionCard, selected && styles.selectionCardSelected]}
                onPress={() => {
                  console.log(`[Onboarding] Goal selected: ${card.value}`);
                  setGoalType(card.value);
                }}
              >
                {renderOnboardingIcon(card.emoji)}
                <View style={styles.cardTextBlock}>
                  <Text style={[styles.cardTitle, selected && styles.cardTitleSelected]}>{card.title}</Text>
                  <Text style={[styles.cardSubtitle, selected && styles.cardSubtitleSelected]}>{card.subtitle}</Text>
                </View>
              </TouchableOpacity>
            );
          })}
        </View>

        {goalType === 'lose' && (
          <View style={styles.speedSection}>
            <Text style={styles.fieldLabel}>{t('onboarding.howFast')}</Text>
            <View style={styles.speedGrid}>
              {speedOptions.map((opt) => {
                const selected = lossRateLbsPerWeek === opt.value;
                return (
                  <TouchableOpacity
                    key={opt.value}
                    style={[styles.speedChip, selected && styles.speedChipSelected]}
                    onPress={() => {
                      console.log(`[Onboarding] Loss rate selected: ${opt.value} lb/week`);
                      setLossRateLbsPerWeek(opt.value);
                    }}
                  >
                    <Text style={[styles.speedChipLabel, selected && styles.speedChipLabelSelected]}>{opt.label}</Text>
                    <Text style={[styles.speedChipSub, selected && styles.speedChipSubSelected]}>{opt.sub}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        )}

        <TouchableOpacity
          style={styles.primaryBtn}
          onPress={() => {
            console.log('[Onboarding] Step 5: Continue pressed');
            onNext();
          }}
        >
          <Text style={styles.primaryBtnText}>{t('onboarding.continueArrow')}</Text>
        </TouchableOpacity>
      </PremiumCheckpointScrollView>
    </KeyboardAvoidingView>
  );
}

// ─── STEP 6 — ACTIVITY LEVEL ─────────────────────────────────────────────────

const ACTIVITY_CARDS = [
  { value: 'sedentary' as ActivityLevel, emoji: '🪑', title: 'Sedentary', subtitle: 'Desk job, little movement' },
  { value: 'light' as ActivityLevel, emoji: '🚶', title: 'Lightly Active', subtitle: 'Light exercise 1–3 days/week' },
  { value: 'moderate' as ActivityLevel, emoji: '🏃', title: 'Moderately Active', subtitle: 'Exercise 3–5 days/week' },
  { value: 'very_active' as ActivityLevel, emoji: '💪', title: 'Very Active', subtitle: 'Hard training 6–7 days/week' },
];

function Step6({
  activityLevel,
  setActivityLevel,
  onNext,
}: {
  activityLevel: ActivityLevel | null;
  setActivityLevel: (v: ActivityLevel) => void;
  onNext: () => void;
}) {
  const { t } = useTranslation();
  const activityCards = [
    { value: 'sedentary' as ActivityLevel, emoji: '🪑', title: t('onboarding.sedentary'), subtitle: t('onboarding.sedentarySub') },
    { value: 'light' as ActivityLevel, emoji: '🚶', title: t('onboarding.lightlyActive'), subtitle: t('onboarding.lightlyActiveSub') },
    { value: 'moderate' as ActivityLevel, emoji: '🏃', title: t('onboarding.moderatelyActive'), subtitle: t('onboarding.moderatelyActiveSub') },
    { value: 'very_active' as ActivityLevel, emoji: '💪', title: t('onboarding.veryActive'), subtitle: t('onboarding.veryActiveSub') },
  ];
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.flex1}>
      <PremiumCheckpointScrollView
        contentContainerStyle={styles.stepScroll}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <SafeAreaView edges={['top']} style={styles.safeTop} />
        <Text style={styles.stepTitle}>{t('onboarding.step6Title')}</Text>
        <Text style={styles.stepSubtitle}>{t('onboarding.step6Sub')}</Text>

        <View style={styles.cardList}>
          {activityCards.map((card) => {
            const selected = activityLevel === card.value;
            return (
              <TouchableOpacity
                key={card.value}
                style={[styles.selectionCard, selected && styles.selectionCardSelected]}
                onPress={() => {
                  console.log(`[Onboarding] Activity level selected: ${card.value}`);
                  setActivityLevel(card.value);
                }}
              >
                {renderOnboardingIcon(card.emoji)}
                <View style={styles.cardTextBlock}>
                  <Text style={[styles.cardTitle, selected && styles.cardTitleSelected]}>{card.title}</Text>
                  <Text style={[styles.cardSubtitle, selected && styles.cardSubtitleSelected]}>{card.subtitle}</Text>
                </View>
              </TouchableOpacity>
            );
          })}
        </View>

        <TouchableOpacity
          style={[styles.primaryBtn, !activityLevel && styles.primaryBtnDisabled]}
          disabled={!activityLevel}
          onPress={() => {
            console.log('[Onboarding] Step 6: Continue pressed');
            onNext();
          }}
        >
          <Text style={styles.primaryBtnText}>{t('onboarding.continueArrow')}</Text>
        </TouchableOpacity>
      </PremiumCheckpointScrollView>
    </KeyboardAvoidingView>
  );
}

// ─── STEP 7 — FOOD PREFERENCES part 1 ───────────────────────────────────────

function Step7({
  dietaryRestrictions,
  proteinPreferences,
  filterReviewedProteins,
  toggleDietary,
  toggleProtein,
  onNext,
}: {
  dietaryRestrictions: string[];
  proteinPreferences: string[];
  filterReviewedProteins:boolean;
  toggleDietary: (item: string) => void;
  toggleProtein: (item: string) => void;
  onNext: () => void;
}) {
  const { t } = useTranslation();
  const dietaryOptions = [
    { label: t('onboarding.vegetarian'), value: 'vegetarian' },
    { label: t('onboarding.vegan'), value: 'vegan' },
    { label: t('onboarding.glutenFree'), value: 'gluten-free' },
    { label: t('onboarding.dairyFree'), value: 'dairy-free' },
    { label: t('onboarding.halal'), value: 'halal' },
    { label: t('onboarding.nutFree'), value: 'nut-free' },
  ];
  const proteinOptions = [
    { label: t('onboarding.chicken'), value: 'chicken' },
    { label: t('onboarding.turkey'), value: 'turkey' },
    { label: t('onboarding.beef'), value: 'beef' },
    { label: t('onboarding.pork'), value: 'pork' },
    { label: t('onboarding.salmon'), value: 'salmon' },
    { label: t('onboarding.tuna'), value: 'tuna' },
    { label: t('onboarding.shrimp'), value: 'shrimp' },
    { label: t('onboarding.cod'), value: 'cod' },
    { label: t('onboarding.tilapia'), value: 'tilapia' },
    { label: t('onboarding.eggs'), value: 'eggs' },
    { label: t('onboarding.greekYogurt'), value: 'greek-yogurt' },
    { label: t('onboarding.cottageCheese'), value: 'cottage-cheese' },
    { label: t('onboarding.wheyProtein'), value: 'whey-protein' },
    { label: t('onboarding.tofu'), value: 'tofu' },
    { label: t('onboarding.tempeh'), value: 'tempeh' },
    { label: t('onboarding.edamame'), value: 'edamame' },
    { label: t('onboarding.lentils'), value: 'lentils' },
    { label: t('onboarding.chickpeas'), value: 'chickpeas' },
    { label: t('onboarding.blackBeans'), value: 'black-beans' },
  ];
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.flex1}>
      <PremiumCheckpointScrollView
        contentContainerStyle={styles.stepScroll}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <SafeAreaView edges={['top']} style={styles.safeTop} />
        <Text style={styles.stepTitle}>{t('onboarding.step7Title')}</Text>
        <Text style={styles.stepSubtitle}>{t('onboarding.step7Sub')}</Text>

        <View style={styles.chipWrap}>
          {dietaryOptions.map((opt) => {
            const selected = dietaryRestrictions.includes(opt.value);
            return (
              <TouchableOpacity
                key={opt.value}
                style={[styles.chip, selected && styles.chipSelected]}
                onPress={() => {
                  console.log(`[Onboarding] Dietary restriction toggled: ${opt.value}`);
                  toggleDietary(opt.value);
                }}
              >
                <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{opt.label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <Text style={styles.sectionTitle}>{t('onboarding.chooseProteins')}</Text>

        <View style={styles.chipWrap}>
          {proteinOptions.filter(opt=>!filterReviewedProteins||isProteinCompatible(opt.value,dietaryRestrictions)).map((opt) => {
            const selected = proteinPreferences.includes(opt.value);
            return (
              <TouchableOpacity
                key={opt.value}
                style={[styles.chip, selected && styles.chipSelected]}
                onPress={() => {
                  console.log(`[Onboarding] Protein preference toggled: ${opt.value}`);
                  toggleProtein(opt.value);
                }}
              >
                <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{opt.label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <TouchableOpacity
          style={styles.primaryBtn}
          onPress={() => {
            console.log('[Onboarding] Step 7: Continue pressed');
            onNext();
          }}
        >
          <Text style={styles.primaryBtnText}>{t('onboarding.continueArrow')}</Text>
        </TouchableOpacity>
      </PremiumCheckpointScrollView>
    </KeyboardAvoidingView>
  );
}

// ─── STEP 8 — FOOD PREFERENCES part 2 ───────────────────────────────────────

function Step8({
  recipeStyles,
  toggleRecipeStyle,
  availableStyles,
  dislikedFoods,
  setDislikedFoods,
  onNext,
}: {
  recipeStyles: string[];
  toggleRecipeStyle: (item: string) => void;
  availableStyles:string[]|null;
  dislikedFoods: string;
  setDislikedFoods: (v: string) => void;
  onNext: () => void;
}) {
  const { t } = useTranslation();
  const recipeStyleOptions = availableStyles!==null?[{value:'',label:/^es/i.test(getAppLocale())?'Sin preferencia':'No preference'},...selectableRecipeStyleOptions.filter(([key])=>availableStyles.includes(key)).map(([value,key])=>({value,label:t(`onboarding.${key}`)}))]:[
    { label: t('onboarding.airFryer'), value: 'air-fryer' },
    { label: t('onboarding.mealPrep'), value: 'meal-prep' },
    { label: t('onboarding.under30Minutes'), value: 'under-30-minutes' },
    { label: t('onboarding.onePanMeals'), value: 'one-pan-meals' },
    { label: t('onboarding.slowCooker'), value: 'slow-cooker' },
    { label: t('onboarding.instantPot'), value: 'instant-pot' },
    { label: t('onboarding.easyRecipes'), value: 'easy-recipes' },
    { label: t('onboarding.freezerFriendly'), value: 'freezer-friendly' },
  ];
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.flex1}>
      <PremiumCheckpointScrollView
        contentContainerStyle={styles.stepScroll}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <SafeAreaView edges={['top']} style={styles.safeTop} />
        <Text style={styles.stepTitle}>{t('onboarding.step8Title')}</Text>

        <View style={styles.chipWrap}>
          {recipeStyleOptions.map((opt) => {
            const selected = opt.value?recipeStyles.includes(opt.value):!recipeStyles.length;
            return (
              <TouchableOpacity
                key={opt.value}
                style={[styles.chip, selected && styles.chipSelected]}
                onPress={() => {
                  console.log(`[Onboarding] Recipe style toggled: ${opt.value}`);
                  toggleRecipeStyle(opt.value);
                }}
              >
                <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{opt.label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <Text style={styles.fieldLabel}>{t('onboarding.neverWantInPlan')}</Text>
        <TextInput
          style={styles.multilineInput}
          placeholder={t('onboarding.dislikedFoodsPlaceholder')}
          placeholderTextColor="rgba(255,255,255,0.3)"
          multiline
          value={dislikedFoods}
          onChangeText={setDislikedFoods}
        />

        <TouchableOpacity
          style={styles.primaryBtn}
          onPress={() => {
            console.log('[Onboarding] Step 8: Build My Plan pressed');
            onNext();
          }}
        >
          <Text style={styles.primaryBtnText}>{t('onboarding.buildMyPlanArrow')}</Text>
        </TouchableOpacity>
      </PremiumCheckpointScrollView>
    </KeyboardAvoidingView>
  );
}

// ─── STEP 9 — RESULTS ────────────────────────────────────────────────────────

function Step9({
  saving,
  saveError,
  calories,
  protein,
  carbs,
  fats,
  goalProjectionText,
  pending,
  canRetry,
  onRetry,
  onReview,
  onNext,
}: {
  saving: boolean;
  saveError: string | null;
  calories: number | null;
  protein: number | null;
  carbs: number | null;
  fats: number | null;
  pending: boolean;
  canRetry: boolean;
  goalProjectionText: string;
  onRetry: () => void;
  onReview: () => void;
  onNext: () => void;
}) {
  const { t } = useTranslation();
  return (
    <View style={[styles.fullScreen, { backgroundColor: '#000000' }]}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.flex1}>
        <PremiumCheckpointScrollView
          contentContainerStyle={styles.stepScroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <SafeAreaView edges={['top']} style={styles.safeTop} />

          {saving ? (
            <View style={styles.s9LoadingBlock}>
              <ActivityIndicator size="large" color={PRIMARY} />
              <Text style={styles.s9LoadingText}>{t('onboarding.buildingPlan')}</Text>
            </View>
          ) : saveError || pending ? (
            <View style={styles.s9ErrorBlock}>
              <Text style={styles.s9ErrorText}>{saveError ?? 'The previous result is unresolved. Verify that same request before continuing.'}</Text>
              {canRetry ? <TouchableOpacity style={styles.primaryBtn} onPress={onRetry}>
                <Text style={styles.primaryBtnText}>Retry original request</Text>
              </TouchableOpacity> : <TouchableOpacity style={styles.primaryBtn} onPress={onReview}>
                <Text style={styles.primaryBtnText}>Review information again</Text>
              </TouchableOpacity>}
            </View>
          ) : (
            <>
              <Text style={styles.stepTitle}>{t('onboarding.reviewTargets', { defaultValue: 'Review your targets' })}</Text>
              <Text style={styles.stepSubtitle}>{goalProjectionText}</Text>

              <View style={styles.s9Grid}>
                <View style={styles.s9StatCard}>
                  <IconSymbol ios_icon_name="flame.fill" android_material_icon_name="local_fire_department" size={24} color={PRIMARY} />
                  <Text style={styles.s9StatValue}>{calories?.toLocaleString(getAppLocale()) ?? '--'}</Text>
                  <Text style={styles.s9StatUnit}>kcal</Text>
                  <Text style={styles.s9StatLabel}>{t('onboarding.dailyCalories')}</Text>
                </View>
                <View style={styles.s9StatCard}>
                  <IconSymbol ios_icon_name="fork.knife" android_material_icon_name="restaurant" size={24} color={PRIMARY} />
                  <Text style={styles.s9StatValue}>{protein ?? '--'}g</Text>
                  <Text style={styles.s9StatUnit}> </Text>
                  <Text style={styles.s9StatLabel}>{t('common.protein')}</Text>
                </View>
                <View style={styles.s9StatCard}>
                  <Text style={styles.s9StatEmoji}>🍚</Text>
                  <Text style={styles.s9StatValue}>{carbs ?? '--'}g</Text>
                  <Text style={styles.s9StatUnit}> </Text>
                  <Text style={styles.s9StatLabel}>{t('common.carbs')}</Text>
                </View>
                <View style={styles.s9StatCard}>
                  <Text style={styles.s9StatEmoji}>🥑</Text>
                  <Text style={styles.s9StatValue}>{fats ?? '--'}g</Text>
                  <Text style={styles.s9StatUnit}> </Text>
                  <Text style={styles.s9StatLabel}>{t('onboarding.fat')}</Text>
                </View>
              </View>

              <TouchableOpacity
                style={styles.primaryBtn}
                disabled={calories === null || protein === null || carbs === null || fats === null}
                onPress={onNext}
              >
                <Text style={styles.primaryBtnText}>{t('onboarding.acceptTargets', { defaultValue: 'Accept and save these targets' })}</Text>
              </TouchableOpacity>
            </>
          )}
        </PremiumCheckpointScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

// ─── STEP 10 — PURCHASE ───────────────────────────────────────────────────────

const MILESTONE_PCTS = [0.15, 0.50, 0.70, 1.00] as const;

function computeMilestoneWeeks(totalWeeks: number): number[] {
  const raw = MILESTONE_PCTS.map((p) => Math.max(1, Math.round(totalWeeks * p)));
  const adjusted: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    const min = i === 0 ? 1 : adjusted[i - 1] + 1;
    adjusted.push(Math.max(raw[i], min));
  }
  adjusted[adjusted.length - 1] = totalWeeks;
  for (let i = adjusted.length - 2; i >= 0; i--) {
    if (adjusted[i] >= adjusted[i + 1]) {
      adjusted[i] = adjusted[i + 1] - 1;
    }
  }
  return adjusted;
}

function Step10({
  onStartTrial,
  onViewPlan,
  viewPlanLabel,
  onSkip,
  totalWeeks,
  goalWeight,
  weightUnit,
  currentWeight,
  lossRateLbsPerWeek,
  units,
  goalType,
}: {
  onStartTrial: (premiumFlow: PremiumFlow) => void;
  onViewPlan?: () => void;
  viewPlanLabel: string;
  onSkip: () => void;
  totalWeeks: number;
  goalWeight: string;
  weightUnit: string;
  currentWeight: string;
  lossRateLbsPerWeek: number;
  units: 'metric' | 'imperial';
  goalType: 'lose' | 'gain' | 'maintain';
}) {
  const milestoneWeeks = totalWeeks > 0 ? computeMilestoneWeeks(totalWeeks) : [];

  const { t } = useTranslation();

  useEffect(() => {
    console.log('[Onboarding] Step 10: timeline rendered with weeks', milestoneWeeks);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const currentWeightNum = parseFloat(currentWeight) || 0;
  const goalWeightNum = parseFloat(goalWeight) || 0;
  const goalWeightInt = Math.round(goalWeightNum);

  const rateInUserUnit = units === 'imperial'
    ? lossRateLbsPerWeek
    : lossRateLbsPerWeek * 0.453592;
  const gainRateInUserUnit = units === 'imperial' ? 0.5 : 0.5 * 0.453592;

  const estimatedWeights: number[] = milestoneWeeks.slice(0, 3).map((week, i) => {
    if (currentWeightNum === 0 || goalWeightNum === 0) return 0;
    let est: number;
    if (goalType === 'lose') {
      est = currentWeightNum - rateInUserUnit * milestoneWeeks[i];
      est = Math.max(est, goalWeightNum);
    } else if (goalType === 'gain') {
      est = currentWeightNum + gainRateInUserUnit * milestoneWeeks[i];
      est = Math.min(est, goalWeightNum);
    } else {
      est = currentWeightNum;
    }
    return Math.round(est);
  });
  // Pad to length 3 in case milestoneWeeks has fewer entries
  while (estimatedWeights.length < 3) estimatedWeights.push(0);

  const TIMELINE_NODES = [
    {
      weekLabel: t('common.today'),
      title: t('onboarding.timelineNode0Title', { goalWeight: goalWeightInt, unit: weightUnit }),
      lines: [
        t('onboarding.timelineNode0Line0'),
        t('onboarding.timelineNode0Line1'),
      ],
      isToday: true,
      isFinal: false,
      pctIndex: -1,
    },
    {
      weekLabel: '',
      title: t('onboarding.timelineNode1Title'),
      lines: [
        t('onboarding.estimatedWeight', { weight: estimatedWeights[0], unit: weightUnit }),
        t('onboarding.timelineNode1Line1'),
      ],
      isToday: false,
      isFinal: false,
      pctIndex: 0,
    },
    {
      weekLabel: '',
      title: t('onboarding.timelineNode2Title'),
      lines: [
        t('onboarding.estimatedWeight', { weight: estimatedWeights[1], unit: weightUnit }),
        t('onboarding.timelineNode2Line1'),
      ],
      isToday: false,
      isFinal: false,
      pctIndex: 1,
    },
    {
      weekLabel: '',
      title: t('onboarding.timelineNode3Title'),
      lines: [
        t('onboarding.estimatedWeight', { weight: estimatedWeights[2], unit: weightUnit }),
        t('onboarding.timelineNode3Line1'),
      ],
      isToday: false,
      isFinal: false,
      pctIndex: 2,
    },
    {
      weekLabel: '',
      title: t('onboarding.timelineNode4Title'),
      lines: [
        t('onboarding.reached', { goalWeight: goalWeightInt, unit: weightUnit }),
        t('onboarding.timelineNode4Line1'),
      ],
      isToday: false,
      isFinal: true,
      pctIndex: 3,
    },
  ];

  return (
    <View style={[styles.fullScreen, { backgroundColor: '#000000' }]}>
      <SafeAreaView style={styles.step10Safe} edges={['top', 'bottom']}>
        <PremiumCheckpointScrollView
            contentContainerStyle={styles.step10Scroll}
            showsVerticalScrollIndicator={false}
          >
            {/* Header */}
            <Text style={styles.step10Title}>{t('onboarding.step10Title')}</Text>
            <Text style={styles.step10Sub}>
              {t('onboarding.step10Sub')}
            </Text>

            {/* Timeline or fallback */}
            {totalWeeks <= 0 ? (
              <View style={styles.timelineFallback}>
                <Text style={styles.timelineFallbackTitle}>{t('onboarding.alreadyAtGoal')}</Text>
                <Text style={styles.timelineFallbackSub}>{t('onboarding.keepYouThere')}</Text>
              </View>
            ) : (
              <View style={styles.timelineContainer}>
                {/* Vertical connecting line */}
                <View style={styles.timelineLineTrack} />

                {TIMELINE_NODES.map((node, idx) => {
                  const isToday = node.isToday;
                  const isFinal = node.isFinal;
                  const weekLabel = isToday
                    ? t('common.today')
                    : node.pctIndex >= 0 && milestoneWeeks[node.pctIndex] !== undefined
                      ? t('onboarding.weekNum', { num: milestoneWeeks[node.pctIndex] })
                      : '';
                  const weekLabelColor = isToday || isFinal
                    ? PRIMARY
                    : 'rgba(255,255,255,0.55)';
                  const titleStyle = node.title.startsWith('"')
                    ? [styles.timelineTitle, styles.timelineTitleItalic]
                    : [styles.timelineTitle];

                  return (
                    <View key={idx} style={styles.timelineRow}>
                      {/* Dot column */}
                      <View style={styles.timelineDotCol}>
                        {isToday ? (
                          <View style={styles.timelineDotToday} />
                        ) : isFinal ? (
                          <View style={styles.timelineDotFinal} />
                        ) : (
                          <View style={styles.timelineDotMid} />
                        )}
                      </View>

                      {/* Text block */}
                      <View style={styles.timelineTextBlock}>
                        <View style={styles.timelineWeekRow}>
                          <Text style={[styles.timelineWeekLabel, { color: weekLabelColor }]}>
                            {weekLabel}
                          </Text>
                          {isFinal && (
                            <View style={styles.timelineGoalPill}>
                              <Text style={styles.timelineGoalPillText}>{t('onboarding.goalPill')}</Text>
                            </View>
                          )}
                        </View>
                        <Text style={titleStyle}>{node.title}</Text>
                        {node.lines.map((line, li) => (
                          <Text key={li} style={styles.timelineSubLine}>{line}</Text>
                        ))}
                      </View>
                    </View>
                  );
                })}
              </View>
            )}

            {/* The timeline never embeds the recipe preview. */}
            {onViewPlan
              ? <TouchableOpacity accessibilityRole="button" style={styles.purchaseBtn} onPress={onViewPlan}>
                  <Text style={styles.purchaseBtnText}>{viewPlanLabel}</Text>
                </TouchableOpacity>
              : <PremiumCheckpointInline source="onboarding_complete" enabled={true}>{premiumFlow => (<TouchableOpacity
              style={styles.purchaseBtn}
              onPress={() => {
                console.log('[Onboarding] Step 10: Start My Personalized Plan pressed');
                onStartTrial(premiumFlow);
              }}
            >
              <Text style={styles.purchaseBtnText}>{t('onboarding.startPersonalizedPlan')}</Text>
            </TouchableOpacity>)}</PremiumCheckpointInline>}

            {/* Skip */}
            <TouchableOpacity
              onPress={() => {
                console.log('[Onboarding] Step 10: I\'ll do everything manually pressed');
                onSkip();
              }}
              style={styles.skipLink}
            >
              <Text style={styles.skipLinkText}>{t('onboarding.doEverythingManually')}</Text>
            </TouchableOpacity>
        </PremiumCheckpointScrollView>
      </SafeAreaView>
    </View>
  );
}

// ─── STYLES ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: DARK_BG,
  },
  flex1: {
    flex: 1,
  },
  stepContainer: {
    flex: 1,
  },
  fullScreen: {
    flex: 1,
  },

  // Progress bar
  progressTrack: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 3,
    backgroundColor: 'rgba(255,255,255,0.1)',
    zIndex: 10,
  },
  progressFill: {
    height: 3,
    backgroundColor: PRIMARY,
  },

  // Back button
  backBtn: {
    position: 'absolute',
    top: 8,
    left: 0,
    zIndex: 20,
    padding: 16,
  },
  backBtnText: {
    color: '#FFFFFF',
    fontSize: 28,
    lineHeight: 32,
  },

  // Safe area spacer for steps
  safeTop: {
    height: 56,
  },

  // Step scroll container
  stepScroll: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingBottom: 40,
  },

  // Step 0
  step0Safe: {
    flex: 1,
    justifyContent: 'center',
  },
  step0Content: {
    paddingHorizontal: 24,
    paddingBottom: 0,
  },
  step0Headline: {
    fontSize: 34,
    fontWeight: '800',
    color: '#FFFFFF',
    textAlign: 'center',
    lineHeight: 42,
  },
  step0Sub: {
    fontSize: 16,
    color: 'rgba(255,255,255,0.75)',
    textAlign: 'center',
    marginTop: 12,
    lineHeight: 24,
  },

  // Step 9
  s9LoadingBlock: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 80,
    gap: 16,
  },
  s9LoadingText: {
    color: 'rgba(255,255,255,0.6)',
    fontSize: 16,
  },
  s9ErrorBlock: {
    flex: 1,
    alignItems: 'center',
    paddingTop: 60,
    gap: 16,
    paddingHorizontal: 8,
  },
  s9ErrorText: {
    color: '#FF6B6B',
    fontSize: 15,
    textAlign: 'center',
    lineHeight: 22,
  },
  s9Grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    marginBottom: 24,
  },
  s9StatCard: {
    flex: 1,
    minWidth: '45%',
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    padding: 16,
    alignItems: 'center',
  },
  s9StatEmoji: {
    fontSize: 24,
    marginBottom: 6,
  },
  s9StatValue: {
    fontSize: 28,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  s9StatUnit: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.5)',
    marginTop: 1,
  },
  s9StatLabel: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.45)',
    marginTop: 4,
    textAlign: 'center',
  },

  // Step 10
  step10Safe: {
    flex: 1,
  },
  step10Scroll: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingTop: 12,
    paddingBottom: 32,
  },
  step10Label: {
    fontSize: 11,
    letterSpacing: 2,
    color: 'rgba(255,255,255,0.5)',
    textAlign: 'center',
    textTransform: 'uppercase',
    marginBottom: 8,
  },
  step10Title: {
    fontSize: 26,
    fontWeight: '800',
    color: '#FFFFFF',
    textAlign: 'center',
    lineHeight: 34,
    marginBottom: 6,
  },
  step10Sub: {
    fontSize: 14,
    color: 'rgba(255,255,255,0.7)',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 20,
  },
  skipLink: {
    paddingVertical: 16,
    alignItems: 'center',
  },
  skipLinkText: {
    color: 'rgba(255,255,255,0.45)',
    fontSize: 14,
    textAlign: 'center',
  },
  purchaseBtn: {
    backgroundColor: PRIMARY,
    borderRadius: 16,
    height: 60,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: PRIMARY,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.45,
    shadowRadius: 12,
    elevation: 8,
  },
  purchaseBtnText: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '700',
  },
  trialNote: {
    color: 'rgba(255,255,255,0.5)',
    fontSize: 13,
    textAlign: 'center',
    marginTop: 10,
    marginBottom: 4,
  },

  // Timeline
  timelineContainer: {
    position: 'relative',
    marginBottom: 24,
    paddingLeft: 0,
  },
  timelineLineTrack: {
    position: 'absolute',
    left: 13,
    top: 14,
    bottom: 14,
    width: 1.5,
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  timelineRow: {
    flexDirection: 'row',
    marginBottom: 22,
  },
  timelineDotCol: {
    width: 28,
    alignItems: 'center',
    paddingTop: 2,
  },
  timelineDotToday: {
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: PRIMARY,
    shadowColor: PRIMARY,
    shadowOpacity: 0.5,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 0 },
    elevation: 4,
  },
  timelineDotMid: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: 'transparent',
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.4)',
  },
  timelineDotFinal: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: PRIMARY,
    shadowColor: PRIMARY,
    shadowOpacity: 0.55,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 0 },
    elevation: 6,
  },
  timelineTextBlock: {
    flex: 1,
    paddingLeft: 10,
  },
  timelineWeekRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 3,
  },
  timelineWeekLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.2,
    textTransform: 'uppercase',
  },
  timelineGoalPill: {
    backgroundColor: PRIMARY,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  timelineGoalPillText: {
    fontSize: 9,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: 1,
  },
  timelineTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#FFFFFF',
    lineHeight: 22,
    marginBottom: 4,
  },
  timelineTitleItalic: {
    fontStyle: 'italic',
  },
  timelineSubLine: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.65)',
    lineHeight: 18,
    marginBottom: 2,
  },
  timelineFallback: {
    alignItems: 'center',
    paddingVertical: 24,
    paddingHorizontal: 8,
    marginBottom: 24,
  },
  timelineFallbackTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#FFFFFF',
    textAlign: 'center',
    marginBottom: 10,
    lineHeight: 26,
  },
  timelineFallbackSub: {
    fontSize: 14,
    color: 'rgba(255,255,255,0.65)',
    textAlign: 'center',
    lineHeight: 20,
  },

  // Shared step titles
  stepTitle: {
    fontSize: 26,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 8,
    marginTop: 8,
  },
  stepSubtitle: {
    fontSize: 15,
    color: 'rgba(255,255,255,0.55)',
    marginBottom: 28,
    lineHeight: 22,
  },
  sectionTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#FFFFFF',
    marginTop: 28,
    marginBottom: 16,
  },
  fieldLabel: {
    fontSize: 15,
    fontWeight: '600',
    color: 'rgba(255,255,255,0.7)',
    marginBottom: 10,
    marginTop: 20,
  },
  fieldHelper: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.4)',
    marginBottom: 8,
    marginTop: -6,
  },

  // Primary button
  primaryBtn: {
    backgroundColor: PRIMARY,
    borderRadius: 16,
    height: 60,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 28,
  },
  primaryBtnDisabled: {
    opacity: 0.4,
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '700',
  },

  // Selection cards
  cardList: {
    gap: 12,
    marginBottom: 8,
  },
  selectionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 20,
    borderRadius: 16,
    borderWidth: 1.5,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderColor: 'rgba(255,255,255,0.12)',
    gap: 16,
  },
  selectionCardSelected: {
    backgroundColor: 'rgba(76,175,80,0.15)',
    borderColor: PRIMARY,
  },
  cardEmoji: {
    fontSize: 28,
  },
  cardTextBlock: {
    flex: 1,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#FFFFFF',
    marginBottom: 3,
  },
  cardTitleSelected: {
    color: '#FFFFFF',
  },
  cardSubtitle: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.5)',
  },
  cardSubtitleSelected: {
    color: 'rgba(255,255,255,0.7)',
  },

  // Two-card row (sex, units)
  twoCardRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 4,
  },
  twoCard: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
    borderRadius: 16,
    borderWidth: 1.5,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderColor: 'rgba(255,255,255,0.12)',
    gap: 6,
  },
  twoCardSelected: {
    backgroundColor: 'rgba(76,175,80,0.15)',
    borderColor: PRIMARY,
  },
  twoCardEmoji: {
    fontSize: 28,
  },
  twoCardLabel: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  twoCardLabelSelected: {
    color: PRIMARY,
  },
  twoCardSub: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.45)',
  },
  twoCardSubSelected: {
    color: 'rgba(76,175,80,0.8)',
  },

  // Inputs
  bigInput: {
    height: 56,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)',
    color: '#FFFFFF',
    fontSize: 20,
    textAlign: 'center',
    paddingHorizontal: 16,
  },
  inputWithSuffix: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  inputSuffix: {
    color: 'rgba(255,255,255,0.5)',
    fontSize: 16,
    fontWeight: '600',
    minWidth: 32,
  },
  twoInputRow: {
    flexDirection: 'row',
    gap: 12,
  },
  twoInputItem: {
    flex: 1,
    gap: 6,
  },
  multilineInput: {
    height: 80,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)',
    color: '#FFFFFF',
    fontSize: 15,
    padding: 14,
    textAlignVertical: 'top',
  },

  // Speed chips (2x2 grid)
  speedSection: {
    marginTop: 8,
  },
  speedGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  speedChip: {
    width: '47%',
    padding: 14,
    borderRadius: 12,
    borderWidth: 1.5,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
  },
  speedChipSelected: {
    backgroundColor: 'rgba(76,175,80,0.15)',
    borderColor: PRIMARY,
  },
  speedChipLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
    marginBottom: 2,
  },
  speedChipLabelSelected: {
    color: PRIMARY,
  },
  speedChipSub: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.45)',
  },
  speedChipSubSelected: {
    color: 'rgba(76,175,80,0.7)',
  },

  // Chips (dietary, protein, recipe)
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 8,
  },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderColor: 'rgba(255,255,255,0.15)',
  },
  chipSelected: {
    backgroundColor: 'rgba(76,175,80,0.2)',
    borderColor: PRIMARY,
  },
  chipText: {
    fontSize: 14,
    color: '#FFFFFF',
  },
  chipTextSelected: {
    color: PRIMARY,
    fontWeight: '600',
  },

  // Hope bullets
  hopeBullet: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 14,
    padding: 16,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderLeftWidth: 3,
    borderLeftColor: PRIMARY,
    marginBottom: 12,
  },
  hopeBulletIcon: {
    fontSize: 20,
    marginTop: 1,
  },
  hopeBulletText: {
    flex: 1,
  },
  hopeBulletTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
    marginBottom: 4,
  },
  hopeBulletBody: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.55)',
    lineHeight: 19,
  },


});

