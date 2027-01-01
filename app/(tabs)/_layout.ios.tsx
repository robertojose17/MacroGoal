
import React, { useCallback, useContext, useEffect, useReducer, useRef } from 'react';
import { OnboardingEntry } from '@/features/onboarding/entryContext';
import { mayOpenTabs } from '@/features/onboarding/entryGate';
import { useFirstAppNotificationPrompt } from '@/hooks/useFirstAppNotificationPrompt';
import { useFirstMealOfferExpiry } from '@/hooks/useFirstMealOfferExpiry';
import { ActivityIndicator, View } from 'react-native';
import { Redirect, Tabs, useRouter, useSegments } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { IconSymbol } from '@/components/IconSymbol';
import { colors } from '@/styles/commonStyles';
import { useColorScheme } from '@/hooks/useColorScheme';
import { AdBannerFooter } from '@/components/AdBannerFooter';
import FirstMealFoodPrompt from '@/components/FirstMealFoodPrompt';
import { firstMealAutoOpen, firstMealFoodActionRoute, type FirstMealFoodAction } from '@/features/onboarding/firstMealOffer';

export default function TabLayout() {
  const {owner,gate} = useContext(OnboardingEntry);
  useEffect(() => { firstMealAutoOpen.clearForDifferentOwner(owner); }, [owner]);
  if (!mayOpenTabs(owner,gate)) {
    if (!owner && gate.state==='unauthenticated') return <Redirect href="/auth/signup" />;
    if (owner && gate.owner === owner && gate.state !== 'checking') return <Redirect href="/onboarding/complete" />;
    return <View style={{flex:1,justifyContent:'center'}}><ActivityIndicator /></View>;
  }
  return <VerifiedTabs key={owner!} owner={owner!} />;
}
function VerifiedTabs({ owner }: { owner: string }) {
  const router = useRouter();
  const segments: readonly string[] = useSegments();
  const [, refreshFirstMeal] = useReducer((n: number) => n + 1, 0);
  const foodTab = segments[0] === '(tabs)' && segments[1] === '(home)' &&
    (segments.length === 2 || (segments.length === 3 && segments[2] === 'index'));
  const showFirstMeal = foodTab && firstMealAutoOpen.available(owner);
  useFirstMealOfferExpiry(owner, showFirstMeal ? firstMealAutoOpen.expiresAt(owner) : null, refreshFirstMeal);
  const pendingAction = useRef<FirstMealFoodAction | null>(null);
  const hasCurrentOwner = useRef(false);
  useEffect(() => {
    hasCurrentOwner.current = true;
    return () => { hasCurrentOwner.current = false; pendingAction.current = null; };
  }, [owner]);
  const chooseFirstMeal = useCallback((action: FirstMealFoodAction) => {
    if (!hasCurrentOwner.current) return;
    if (!foodTab || !firstMealAutoOpen.consume(owner)) {
      refreshFirstMeal();
      return;
    }
    pendingAction.current = action;
    refreshFirstMeal();
  }, [foodTab, owner]);
  const finishFirstMeal = useCallback(() => {
    const action = pendingAction.current;
    pendingAction.current = null;
    if (!hasCurrentOwner.current) return;
    refreshFirstMeal();
    // Present the search or camera only after iOS dismisses the native modal.
    if (!foodTab || !action) return;
    const route = firstMealFoodActionRoute(action);
    if (route) router.push(route);
  }, [foodTab, router]);
  useFirstAppNotificationPrompt(showFirstMeal || pendingAction.current !== null);
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const { t } = useTranslation();

  const tabBarInactiveTintColor = isDark ? colors.textSecondaryDark : colors.textSecondary;
  const tabBarBackgroundColor = isDark ? colors.cardDark : colors.card;
  const tabBarBorderColor = isDark ? colors.borderDark : colors.border;

  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1 }} pointerEvents={showFirstMeal ? 'none' : 'auto'} importantForAccessibility={showFirstMeal ? 'no-hide-descendants' : 'auto'} accessibilityElementsHidden={showFirstMeal}>
      <Tabs
        screenOptions={{
          headerShown: false,
          tabBarActiveTintColor: colors.primary,
          tabBarInactiveTintColor: tabBarInactiveTintColor,
          tabBarStyle: {
            backgroundColor: tabBarBackgroundColor,
            borderTopColor: tabBarBorderColor,
            paddingBottom: 15,
            height: 65,
          },
        }}
      >
        <Tabs.Screen
          name="dashboard"
          options={{
            title: t('tabs.dashboard'),
            tabBarIcon: ({ color, focused }) => (
              <IconSymbol
                ios_icon_name={focused ? 'chart.bar.fill' : 'chart.bar'}
                android_material_icon_name="analytics"
                size={28}
                color={color}
              />
            ),
          }}
        />
        <Tabs.Screen
          name="(home)"
          options={{
            title: t('tabs.food'),
            tabBarIcon: ({ color, focused }) => (
              <IconSymbol
                ios_icon_name={focused ? 'fork.knife.circle.fill' : 'fork.knife.circle'}
                android_material_icon_name="restaurant"
                size={28}
                color={color}
              />
            ),
          }}
        />
        <Tabs.Screen
          name="coach"
          options={{
            title: t('tabs.coach'),
            tabBarIcon: ({ color, focused }) => (
              <IconSymbol
                ios_icon_name={focused ? 'brain.head.profile.fill' : 'brain.head.profile'}
                android_material_icon_name="psychology"
                size={28}
                color={color}
              />
            ),
          }}
        />
        <Tabs.Screen
          name="check-ins"
          options={{
            title: t('tabs.social'),
            tabBarIcon: ({ color, focused }) => (
              <IconSymbol
                ios_icon_name={focused ? 'person.2.fill' : 'person.2'}
                android_material_icon_name="group"
                size={28}
                color={color}
              />
            ),
          }}
        />
        <Tabs.Screen
          name="profile"
          options={{
            title: t('tabs.profile'),
            tabBarIcon: ({ color, focused }) => (
              <IconSymbol
                ios_icon_name={focused ? 'person.fill' : 'person'}
                android_material_icon_name="person"
                size={28}
                color={color}
              />
            ),
          }}
        />
        <Tabs.Screen name="premium" options={{ href: null }} />
        <Tabs.Screen name="recipes" options={{ href: null }} />
        <Tabs.Screen name="settings" options={{ href: null }} />
        <Tabs.Screen name="profile.shared" options={{ href: null }} />
      </Tabs>
      <AdBannerFooter />
      </View>
      <FirstMealFoodPrompt visible={showFirstMeal} onChoose={chooseFirstMeal} onDismiss={finishFirstMeal} />
    </View>
  );
}
