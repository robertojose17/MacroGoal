import { useCallback, useContext } from 'react';
import { Platform } from 'react-native';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { OnboardingEntry } from '@/features/onboarding/entryContext';
import { mayOpenTabs } from '@/features/onboarding/entryGate';
import { firstMealAddFoodRoute, firstMealAutoOpen } from '@/features/onboarding/firstMealOffer';

export default function HomeLayout() {
  const router = useRouter();
  const entry = useContext(OnboardingEntry);
  useFocusEffect(useCallback(() => {
    // The iPhone tab presents its own one-time chooser above Food.
    if (Platform.OS === 'ios') return;
    const owner = entry.owner;
    firstMealAutoOpen.clearForDifferentOwner(owner);
    if (!owner || !mayOpenTabs(owner, entry.gate) || !firstMealAutoOpen.consume(owner)) return;
    // The shared Food layout is focused below the modal on every platform.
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
