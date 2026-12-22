import { useCallback, useContext } from 'react';
import { Platform } from 'react-native';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { OnboardingEntry } from '@/features/onboarding/entryContext';
import { mayOpenTabs } from '@/features/onboarding/entryGate';
import {usesNativeOnboarding} from '@/utils/onboardingSurfaceTheme';
import { firstMealAddFoodRoute, firstMealAutoOpen } from '@/features/onboarding/firstMealOffer';

export default function HomeLayout() {
  const router = useRouter();
  const entry = useContext(OnboardingEntry);
  useFocusEffect(useCallback(() => {
    // Native tab layouts present their own one-time chooser above Food.
    if (usesNativeOnboarding(Platform.OS)) return;
    const owner = entry.owner;
    firstMealAutoOpen.clearForDifferentOwner(owner);
    if (!owner || !mayOpenTabs(owner, entry.gate) || !firstMealAutoOpen.consume(owner)) return;
    // Web keeps its existing direct Add Food behavior.
    router.push(firstMealAddFoodRoute());
  }, [entry.owner, entry.gate, router]));
  return (
    <Stack>
      <Stack.Screen
        name="index"
        options={{
          headerShown: false,
        }}
      />
      <Stack.Screen name="reviewed-plan" options={{ headerShown: false }} />
    </Stack>
  );
}
