import React, { useCallback, useContext } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { OnboardingEntry } from '@/features/onboarding/entryContext';
import { mayOpenTabs } from '@/features/onboarding/entryGate';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { retryCommunityPrivacyRollout, revalidateCommunityPrivacyOwner, getCommunityPrivacyActivation, useCommunityPrivacyRollout } from './communityPrivacyRollout';
import type { CommunityPrivacyActivation } from './communityPrivacyRollout';

/** Branch factories are never evaluated before per-session eligibility settles. */
export function CommunityPrivacyRolloutBoundary({ children, unavailable }: {
  unavailable?: (activation: CommunityPrivacyActivation) => React.ReactNode;
  children: (activation: CommunityPrivacyActivation) => React.ReactNode;
}) {
  const activation = useCommunityPrivacyRollout();
  const { owner, gate } = useContext(OnboardingEntry);
  const hasOwnerSurface = Boolean(unavailable);
  useFocusEffect(useCallback(() => {
    if (hasOwnerSurface && owner && mayOpenTabs(owner, gate) && getCommunityPrivacyActivation().status === 'error') {
      revalidateCommunityPrivacyOwner(owner);
    }
  }, [hasOwnerSurface, owner, gate]));
  if (unavailable && activation.mode === null) return <>{unavailable(activation)}</>;
  if (activation.status === 'pending') return <View accessibilityRole="summary"><ActivityIndicator /></View>;
  if (activation.status === 'signed_out' || activation.status === 'error') return <RolloutUnavailable status={activation.status} />;
  return <React.Fragment key={activation.scopeKey}>{children(activation)}</React.Fragment>;
}

function RolloutUnavailable({ status }: { status: 'signed_out' | 'error' }) {
  const { i18n } = useTranslation();
  const spanish = (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('es');
  if (status === 'signed_out') return <View accessibilityRole="summary">
    <Text>{spanish ? 'Inicia sesión para ver este contenido.' : 'Sign in to view this content.'}</Text>
  </View>;
  return <View accessibilityRole="summary">
    <Text>{spanish ? 'Los datos de la comunidad no están disponibles.' : 'Community data is unavailable.'}</Text>
    <Pressable accessibilityRole="button" onPress={retryCommunityPrivacyRollout}>
      <Text>{spanish ? 'Intentar de nuevo' : 'Try again'}</Text>
    </Pressable>
  </View>;
}
