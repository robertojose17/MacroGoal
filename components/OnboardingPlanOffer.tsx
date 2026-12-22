import React,{useState} from 'react';
import {Platform, StyleSheet, Text, TouchableOpacity,useColorScheme} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {OnboardingReviewedPreview, useOnboardingReviewedPreview} from '@/components/OnboardingReviewedPreview';
import {PremiumCheckpointInline} from '@/components/PremiumCheckpointInline';
import {PremiumCheckpointScrollView} from '@/components/PremiumCheckpointViewport';
import {OnboardingBreakfastTeaser} from '@/components/OnboardingBreakfastTeaser';
import {planningSurfacePalette,type PlanningSurfacePalette} from '@/utils/planningSurfaceTheme';
import {usesNativeOnboarding} from '@/utils/onboardingSurfaceTheme';
import type {PremiumFlow} from '@/utils/premiumCheckpointContract';

type Props = {
  reviewed: ReturnType<typeof useOnboardingReviewedPreview>;
  owner: string | null;
  es: boolean;
  canChooseDays: boolean;
  premiumReady: boolean;
  manualLabel: string;
  palette: PlanningSurfacePalette;
  onBack: () => void;
  onManual: () => void;
  onChooseDays: () => void;
  onPlan: (flow: PremiumFlow) => void;
};

export function OnboardingPlanOffer({
  reviewed, owner, es, canChooseDays, premiumReady, manualLabel, palette:onboardingPalette, onBack, onManual, onChooseDays, onPlan,
}: Props) {
  const legacyPalette = planningSurfacePalette(useColorScheme() === 'dark');
  const nativeOnboarding = usesNativeOnboarding(Platform.OS);
  const palette = nativeOnboarding ? onboardingPalette : legacyPalette;
  const [breakfastKey,setBreakfastKey] = useState<string|null>(null);
  const preview = owner && reviewed.preview?.owner === owner ? reviewed.preview : null;
  const previewKey = preview ? `${preview.owner}:${preview.id}` : null;
  const showBreakfast = nativeOnboarding && !!previewKey && previewKey === breakfastKey;
  return <SafeAreaView style={[styles.root, {backgroundColor:palette.background}]}>
    <PremiumCheckpointScrollView key={showBreakfast?'breakfast':'daily-plan'} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <TouchableOpacity accessibilityRole="button" style={styles.back} onPress={showBreakfast?()=>setBreakfastKey(null):onBack}>
        <Text style={[styles.link, {color:palette.action}]}>{es ? 'Volver' : 'Back'}</Text>
      </TouchableOpacity>
      {showBreakfast && preview
        ? <OnboardingBreakfastTeaser meal={preview.firstMeal} es={es} palette={palette} />
        : <OnboardingReviewedPreview {...reviewed} es={es} owner={owner} palette={palette}
            onSeeBreakfast={nativeOnboarding?()=>setBreakfastKey(previewKey):undefined} />}
      {premiumReady && reviewed.preview && reviewed.preview.owner === owner && (canChooseDays
        ? <TouchableOpacity accessibilityRole="button" style={[styles.cta, {backgroundColor:palette.action}]} onPress={onChooseDays}>
            <Text style={[styles.ctaText, {color:palette.onAction}]}>{es ? 'Elegir mis días' : 'Choose my days'}</Text>
          </TouchableOpacity>
        : <PremiumCheckpointInline source="onboarding_complete" enabled={true}>{flow =>
          <TouchableOpacity accessibilityRole="button" style={[styles.cta, {backgroundColor:palette.action}]} onPress={() => onPlan(flow)}>
            <Text style={[styles.ctaText, {color:palette.onAction}]}>{es ? 'Desbloquear mi plan' : 'Unlock my plan'}</Text>
          </TouchableOpacity>}
        </PremiumCheckpointInline>)}
      {!showBreakfast && <TouchableOpacity accessibilityRole="button" style={styles.manual} onPress={onManual}>
        <Text style={nativeOnboarding
          ? [styles.manualLabel, {color:palette.secondaryText}]
          : [styles.link, {color:palette.action}]}>{manualLabel}</Text>
      </TouchableOpacity>}
    </PremiumCheckpointScrollView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  root: {flex:1},
  content: {flexGrow:1,paddingHorizontal:20,paddingVertical:12,gap:14,width:'100%',maxWidth:540,alignSelf:'center'},
  back: {alignSelf:'flex-start',minHeight:44,justifyContent:'center'},
  manual: {alignItems:'center',justifyContent:'center',minHeight:44},
  manualLabel: {fontSize:13,fontWeight:'500',textAlign:'center'},
  link: {fontSize:15,fontWeight:'600'},
  cta: {minHeight:48,borderRadius:14,padding:12,justifyContent:'center',alignItems:'center'},
  ctaText: {fontSize:16,fontWeight:'700',textAlign:'center'},
});
