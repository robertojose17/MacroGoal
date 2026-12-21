import { isReviewedPremiumRequired } from '@/utils/reviewedPlanAccessError.mjs';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { planningSurfacePalette } from '@/utils/planningSurfaceTheme';
import { recipeStyleOptions } from '@/utils/mealPreferenceCompatibility';
import { supabase } from '@/lib/supabase/client';
import { ReviewedSavedCalendar } from '@/components/ReviewedSavedCalendar';
import { readReviewedDay, type SetupMeal } from '@/utils/reviewedPlanCalendar';

// Leave off until the reviewed backend is installed. Old deployment must never
// receive this request and fall through to a legacy generator.
const enabled = process.env.EXPO_PUBLIC_REVIEWED_PLAN_SETUP_READ === 'true';

export function ReviewedPlanSetupGate({ dark, invalid, previewId, mode, goBack }: {
  mode: 'onboarding'|'planning';
  dark: boolean;
  invalid: boolean;
  previewId?: string;
  goBack: () => void;
}) {
  const { t, i18n } = useTranslation();
  const spanish = i18n.language?.toLowerCase().startsWith('es');
  const palette = planningSurfacePalette(dark);
  const foreground = palette.text;
  const muted = palette.secondaryText;
  const [view, setView] = useState<{ id: string; owner: string; meals: SetupMeal[]; saveReady: boolean } | null>(null);
  const [loading, setLoading] = useState(false);
  const [accessIssue,setAccessIssue]=useState<{owner:string;preview:string}|null>(null);
  const [serial, setSerial] = useState(0);
  const owner = useRef<string | null>(null);

  useEffect(() => {
    setView(null);
    setAccessIssue(null);
    if (!enabled || invalid || !previewId) { setLoading(false); return; }
    let current = true;
    setLoading(true);
    const auth = supabase.auth.onAuthStateChange((_event, session) => {
      const next = session?.user.id ?? null;
      if (owner.current !== null && owner.current !== next) {
        owner.current = next;
        setView(null);
        setAccessIssue(null);
        setSerial(x => x + 1);
      }
    });
    void (async () => {
      try {
        const { data: a, error: aError } = await supabase.auth.getUser();
        if (!current || aError || !a.user) return;
        const user = a.user.id;
        owner.current = user;
        const { data, error } = await supabase.functions.invoke('generate-meal-plan', {
          body: { reviewed_daily_contract: 1, entrypoint: 'onboarding_unlock', preview_id: previewId },
        });
        const { data: b, error: bError } = await supabase.auth.getUser();
        if (!current || bError || owner.current !== user || b.user?.id !== user) return;
        if (error) {
          const denied=await isReviewedPremiumRequired(error);
          if (denied && current && owner.current === user) setAccessIssue({owner:user,preview:previewId});
          return;
        }
        const meals = readReviewedDay(data, previewId);
        if (meals) setView({ id: previewId, owner: user, meals, saveReady: data?.readyToSave === true });
      } catch { /* Fail closed rather than show a different plan. */ }
      finally { if (current) setLoading(false); }
    })();
    return () => { current = false; auth.data.subscription.unsubscribe(); };
  }, [invalid, previewId, serial]);

  const plan = (view && view.id === previewId && view.owner === owner.current) ? view.meals : null;
  const premiumUnverified=!!accessIssue&&accessIssue.owner===owner.current&&accessIssue.preview===previewId;
  const language = spanish ? 'es' : 'en';
  const labels = spanish ? { breakfast:'Desayuno',lunch:'Almuerzo',dinner:'Cena',snack:'Merienda' } :
    { breakfast:'Breakfast',lunch:'Lunch',dinner:'Dinner',snack:'Snack' };
  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: palette.background }}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }}>
        <Text accessibilityRole="header" style={{ color: foreground, fontWeight: '700', fontSize: 22 }}>
          {spanish ? 'Mi plan' : 'My plan'}
        </Text>
        {loading && enabled && !invalid ? <ActivityIndicator color={palette.action} /> :
          plan ? <>
            {plan.map(meal => <View key={meal.recipeId} style={{gap:6,padding:14,borderRadius:16,backgroundColor:palette.card,borderColor:palette.border,borderWidth:1}}>
              <Image accessibilityLabel={meal.displayName} source={{ uri: meal.imageUrl }} style={{ width: '100%', height: 130, borderRadius: 10 }} />
              {meal.imageIllustrative===true && <Text style={{ color: foreground, fontSize:12 }}>{spanish?'Imagen ilustrativa':'Illustrative image'}</Text>}
              <Text style={{ color: foreground, fontWeight: '700' }}>{labels[meal.slot]} · {meal.displayName}</Text>
              <Text style={{ color: foreground }}>{[meal.nutrition.protein, meal.nutrition.carbs, meal.nutrition.fat]
                .map((amount, index) => `${['P', 'C', spanish ? 'G' : 'F'][index]} ${amount.toLocaleString(language, { maximumFractionDigits: 1 })} g`)
                .join(' · ')}</Text>
              {meal.matchedStyleKeys?.length ? <Text style={{ color: muted, fontSize: 13 }}>
                {spanish ? 'Estilo incluido:' : 'Style included:'} {recipeStyleOptions
                  .filter(([key]) => meal.matchedStyleKeys?.includes(key))
                  .map(([, label]) => t(`onboarding.${label}`)).join(' · ')}
              </Text> : null}
              <Text style={{ color: foreground }}>{meal.multiplier} {spanish ? 'porción(es)' : 'serving(s)'} · {meal.nutrition.calories.toLocaleString(language, { maximumFractionDigits: 0 })} kcal</Text>
            </View>)}
            {view && previewId && <ReviewedSavedCalendar key={view.owner + ':' + previewId}
              owner={view.owner} preview={previewId} mode={mode} saveReady={view.saveReady} es={!!spanish} color={foreground} />}
          </> : <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ color: foreground }}>
            {invalid ? (spanish ? 'Este enlace no es válido.' : 'This link is invalid.')
              : premiumUnverified
                ? (spanish ? 'No pudimos confirmar Premium para esta cuenta. No se asignó ningún día.'
                  : 'We couldn’t confirm Premium for this account. No days were assigned.')
                : (spanish ? 'No se pudo verificar este plan. No se asignó ningún día.' : 'This plan could not be verified. No days were assigned.')}
          </Text>}
        {!plan && !loading && !invalid && enabled && <TouchableOpacity accessibilityRole="button" onPress={() => setSerial(x => x + 1)} style={{minHeight:44,justifyContent:'center'}}>
          <Text style={{ color: palette.action }}>{spanish ? 'Intentar de nuevo' : 'Try again'}</Text>
        </TouchableOpacity>}
        <TouchableOpacity accessibilityRole="button" onPress={goBack} style={{minHeight:44,justifyContent:'center'}}>
          <Text style={{ color: palette.action }}>{t('common.back', { defaultValue: spanish ? 'Volver' : 'Go back' })}</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}
