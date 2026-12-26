import { retryPendingPartner } from '@/utils/partnerInstallAttribution';
import { OnboardingEntry } from "@/features/onboarding/entryContext";
import { mayOpenTabs, type EntryGate } from "@/features/onboarding/entryGate";
import { authEntryDeadline } from "@/utils/authEntryDeadline";
import { initializeAds } from "@/utils/mobileAds";
import { syncProfileTimezone } from '@/utils/profileTimezoneSync';
import { initializeFoodReminderPreference } from "@/utils/foodReminderPreferences";
import { revalidateCommunityPrivacyOwner, useCommunityPrivacyRolloutLifecycle } from '@/features/communityPrivacyV2/communityPrivacyRollout';

import '@/lib/i18n';
import { languageReady } from '@/lib/i18n';
import { startLanguagePreferenceSync } from '@/lib/languagePreferenceSync';
import { useTranslation } from 'react-i18next';
import React, { useEffect, useState } from "react";
import { Stack, router, usePathname } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import {
  AppState,
  AppStateStatus,
  InteractionManager,
  Platform,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { SafeAreaProvider } from "react-native-safe-area-context";
import * as Linking from "expo-linking";
import {
  DarkTheme,
  DefaultTheme,
  Theme,
  ThemeProvider,
} from "@react-navigation/native";
import { StatusBar } from "expo-status-bar";
import { WidgetProvider } from "@/contexts/WidgetContext";
import { NotificationProvider } from "@/contexts/NotificationContext";
import { initializeFoodDatabase } from "@/utils/foodDatabase";
import { supabase } from "@/lib/supabase/client";
import { reportTodaySteps } from "@/utils/stepsReporter";

import type { Session } from "@supabase/supabase-js";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import GoPremiumFloatingBadge from "@/components/GoPremiumFloatingBadge";
import Constants from "expo-constants";
import { trackOnboardingEvent } from "@/utils/onboardingAnalytics";
import { toLocalDateString } from "@/utils/dateUtils";
import { parseFoodReminderDelivery, priorLocalDate, type FoodReminderDelivery } from "@/utils/foodReminderReview";
import WelcomeBackModal from "@/components/WelcomeBackModal";
import Purchases, { LOG_LEVEL, isPurchasesAvailable, loginRevenueCat, logoutRevenueCat } from "@/utils/purchases";
import { syncPremiumMembership } from "@/utils/premiumSync";
import { AFFILIATE_CODE_STORAGE_KEY, setRevenueCatAffiliateCode } from "@/utils/affiliateApi";

// GestureHandlerRootView — native only
let GestureHandlerRootView: any = null;
if (Platform.OS !== "web") {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    GestureHandlerRootView = require("react-native-gesture-handler").GestureHandlerRootView;
  } catch {}
}

// isExpoGo — used by the deferred OneSignal click-listener below
const isExpoGo = Constants.appOwnership === "expo";


function loadPurchases(): { Purchases: any; LOG_LEVEL: any } {
  return { Purchases, LOG_LEVEL };
}

// Prevent auto-hide — we will call hideAsync() immediately on mount.
try {
  SplashScreen.preventAutoHideAsync();
} catch {
  // Already hidden or not available — ignore
}

/** The isolated web demo must not mount real-app startup writers or navigation. */
export default function RootLayout() {
  const pathname = usePathname();
  if (Platform.OS === 'web' && pathname === '/tdee-simulation') {
    return <IsolatedSimulationLayout />;
  }
  return <NormalRootLayout />;
}

function IsolatedSimulationLayout() {
  useEffect(() => { void SplashScreen.hideAsync().catch(() => {}); }, []);
  return <SafeAreaProvider><Stack screenOptions={{ headerShown: false }} /></SafeAreaProvider>;
}

function NormalRootLayout() {
  const { t, i18n } = useTranslation();
  const [languageHydrated, setLanguageHydrated] = useState(false);
  useEffect(() => {
    let mounted = true;
    let stopLanguageSync: (() => void) | undefined;
    languageReady.then(() => {
      if (!mounted) return;
      setLanguageHydrated(true);
      // Notification preference sync must never block app startup or change UI language.
      try {
        stopLanguageSync = startLanguagePreferenceSync({
          getLanguage: () => i18n.resolvedLanguage || i18n.language,
          subscribeLanguage: (listener) => {
            i18n.on('languageChanged', listener);
            return () => { i18n.off('languageChanged', listener); };
          },
        });
      } catch {
        console.warn('[Language] Notification preference sync could not start.');
      }
    });
    return () => { mounted = false; stopLanguageSync?.(); };
  }, [i18n]);
  useCommunityPrivacyRolloutLifecycle();
  const [session, setSession] = useState<Session | null>(null);
  const [isReady, setIsReady] = useState(false);
  const referralOwner=session?.user?.id;
  useEffect(()=>{
    if(!referralOwner||Platform.OS==='web')return;
    void retryPendingPartner(referralOwner);
    const subscription=AppState.addEventListener('change',state=>{if(state==='active')void retryPendingPartner(referralOwner)});
    return ()=>subscription.remove();
  },[referralOwner]);
  const [gate, setGate] = useState<EntryGate>({owner:null,state:'checking'});
  const pathAtEntry = usePathname();
  const pathRef = React.useRef(pathAtEntry);
  pathRef.current = pathAtEntry;
  const activeOwner = React.useRef<string | null>(null);
  const gateRef = React.useRef(gate);
  gateRef.current = gate;
  const confirmOnboarding = React.useCallback(async (owner: string) => {
    try {
      if (!owner || activeOwner.current !== owner) return false;
      const result = await authEntryDeadline(supabase.from('users').select('id,onboarding_completed').eq('id',owner).maybeSingle(), 7000);
      if (!result || result.error || result.data?.id !== owner || result.data.onboarding_completed !== true || activeOwner.current !== owner) return false;
      revalidateCommunityPrivacyOwner(owner);
      setGate({owner,state:'verified'});
      return true;
    } catch { return false; }
  }, []);
  const hasNavigatedRef = React.useRef(false);
  const [entryNavigationEpoch, setEntryNavigationEpoch] = useState(0);
  const [pendingFoodReminder, setPendingFoodReminder] = useState<(FoodReminderDelivery & {foreground?: boolean}) | null>(null);
  const digestShown = React.useRef<string | null>(null);
  const appOpenedTrackedRef = React.useRef(false);
  const [showWelcomeBack, setShowWelcomeBack] = useState(false);
  const [welcomeBackUserId, setWelcomeBackUserId] = useState('');

  // ─── Issue 1 fix: hide splash immediately on mount, no waiting ───────────
  useEffect(() => {
    console.log("[SplashScreen] Hiding splash screen immediately on mount");
    SplashScreen.hideAsync().catch((e) =>
      console.warn("[SplashScreen] hideAsync error (non-fatal):", e)
    );
  }, []);

  // ─── Auth init ────────────────────────────────────────────────────────────
  useEffect(() => {
    let mounted = true;

    const pending = new Set<ReturnType<typeof setTimeout>>();
    function defer(work: () => void, check = () => true) {
      const timer = setTimeout(() => {
        pending.delete(timer);
        if (!mounted || !check()) return;
        try { work(); } catch (error) { console.warn('[App] Optional startup failed:', error); }
      }, 0);
      pending.add(timer);
    }

    const runPostInitSideEffects = () => {
      defer(() => { void initializeFoodDatabase().catch(console.warn); });
      defer(() => { void initializeAds().catch(console.warn); });
    };

    function identify(session: Session) {
      const user = session.user;
      defer(() => {
        if (!isPurchasesAvailable) return;
        const rc = Constants.expoConfig?.extra?.revenueCat;
        const apiKey = Platform.select({ ios: rc?.iosApiKey, android: rc?.androidApiKey });
        if (!apiKey || apiKey.includes("YOUR")) return;
        void loginRevenueCat(user.id, apiKey, { email: user.email ?? undefined }).then(async () => {
          if (!mounted || authOwner !== user.id) return;
          const code = await AsyncStorage.getItem(AFFILIATE_CODE_STORAGE_KEY);
          if (!mounted || authOwner !== user.id) return;
          if (code) await setRevenueCatAffiliateCode(code);
        }).then(() => {
          if (mounted && authOwner === user.id) return syncPremiumMembership();
        }).catch(console.warn);
        if (__DEV__) { try { Purchases.setLogLevel(LOG_LEVEL.DEBUG); } catch {} }
      }, () => authOwner === user.id);
    }

    // hasResolved prevents double-calls when both INITIAL_SESSION and
    // getSession() resolve before the 800ms timeout fires.
    let hasResolved = false;
    let authOwner: string | null = null;

    const resolve = (resolvedSession: Session | null, source: string) => {
      if (!mounted || hasResolved) return;
      hasResolved = true;
      console.log(
        `[App] Auth init complete (via ${source}). User:`,
        resolvedSession?.user?.id ?? "none"
      );
      authOwner = resolvedSession?.user?.id ?? null;
      activeOwner.current = authOwner;
      setSession(resolvedSession);
      setIsReady(true);
      if (!appOpenedTrackedRef.current) {
        appOpenedTrackedRef.current = true;
        defer(() => { void trackOnboardingEvent('app_opened'); });
      }
      runPostInitSideEffects();
      if (resolvedSession) {
        identify(resolvedSession);
        const owner = resolvedSession.user.id;
        defer(() => {
          void AsyncStorage.getItem('backfill_translations_done').then(async done => {
            if (done || !mounted || authOwner !== owner) return;
            const result = await supabase.functions.invoke('backfill-translations');
            if (!result.error && mounted && authOwner === owner) await AsyncStorage.setItem('backfill_translations_done', '1');
          }).catch(console.warn);
        }, () => authOwner === owner);
      }
    };

    // Hard timeout — 800ms max wait regardless of what else resolves.
    const timeoutId = setTimeout(() => {
      console.warn("[App] Auth init 800ms timeout — proceeding without session");
      resolve(null, "timeout");
    }, 800);

    // Parallel fallback: getSession() — resolves before timeout on a warm network.
    supabase.auth
      .getSession()
      .then(({ data, error }) => {
        if (error)
          console.warn("[App] getSession error (non-fatal):", error.message);
        resolve(data?.session ?? null, "getSession");
      })
      .catch(() => resolve(null, "getSession-catch"));

    // Primary: onAuthStateChange INITIAL_SESSION fires synchronously on iOS
    // when a cached session exists — this is the fastest path.
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, newSession) => {
      if (!mounted) return;
      console.log(
        "[App] Auth event:",
        event,
        "User:",
        newSession?.user?.id || "none"
      );

      if (event === "INITIAL_SESSION") {
        clearTimeout(timeoutId);
        if (!hasResolved) { resolve(newSession, "INITIAL_SESSION"); return; }
        if (!newSession || authOwner) return;
        authOwner = newSession.user.id;
        activeOwner.current = authOwner;
        hasNavigatedRef.current = false;
        setSession(newSession);
        identify(newSession);
        return;
      }

      if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED" || event === "USER_UPDATED") {
        const nextOwner = newSession?.user?.id ?? null;
        // Reauthentication of the same account must not eject an active screen.
        const changed = nextOwner !== authOwner;
        if (!hasResolved) { resolve(newSession, event); return; }
        if (changed) hasNavigatedRef.current = false;
        authOwner = nextOwner;
        activeOwner.current = authOwner;
        setSession(newSession);
        if (changed && newSession) identify(newSession);
        return;
      }

      if (event === "SIGNED_OUT") {
        console.log("[Navigation] SIGNED_OUT → /auth/signup");
        authOwner = null;
        activeOwner.current = null;
        setGate({owner:null,state:'unauthenticated'});
        setSession(null);
        hasNavigatedRef.current = true;
        defer(() => { void logoutRevenueCat().catch(console.warn); }, () => authOwner === null);
        defer(() => router.replace("/auth/signup"), () => authOwner === null);
        return;
      }
    });

    return () => {
      mounted = false;
      clearTimeout(timeoutId);
      for (const timer of pending) clearTimeout(timer);
      subscription.unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Owner-scoped timezone writes use the actual users table. Repeated token
  // refreshes do not rebase an open goal form or share a cache across accounts.
  useEffect(() => {
    const owner = session?.user.id;
    if (!owner || !mayOpenTabs(owner,gate)) return;
    let active = true, busy = false;
    const sync = async () => {
      if (!active || busy) return;
      busy = true;
      try { await syncProfileTimezone(owner, () => active); }
      catch (failure) { console.warn('[Layout] timezone sync could not be verified', failure instanceof Error ? failure.message : 'unknown'); }
      finally { busy = false; }
    };
    void sync();
    const subscription = AppState.addEventListener('change', (nextState: AppStateStatus) => { if (nextState === 'active') void sync(); });
    return () => { active = false; subscription.remove(); };
  }, [session?.user.id, gate]);

  // Initialize the 7 PM default after authenticated native app entry, even if
  // Settings is never opened. Neither this nor Settings requests permission
  // automatically; the actual device opt-in and server rollout are separate.
  useEffect(() => {
    const owner = session?.user.id;
    if (Platform.OS === 'web' || !owner || !mayOpenTabs(owner, gate)) return;
    let live = true, busy = false, initialized = false;
    const isCurrent = () => live && activeOwner.current === owner;
    const initialize = async () => {
      if (!isCurrent() || busy || initialized) return;
      busy = true;
      try {
        const preference = await initializeFoodReminderPreference(owner, isCurrent);
        initialized = isCurrent() && preference.timeZone !== null;
      } catch {
        // Retry on foreground; never block app entry on a reminder setting.
      } finally {
        busy = false;
      }
    };
    void initialize();
    const subscription = AppState.addEventListener('change', (state: AppStateStatus) => {
      if (state === 'active') void initialize();
    });
    return () => { live = false; subscription.remove(); };
  }, [session?.user.id, gate]);

  // One owner-scoped entry decision, with no dashboard fallback on failures.
  const entryOwner = session?.user.id ?? null;
  useEffect(() => {
    if (!isReady || !languageHydrated || hasNavigatedRef.current) return;
    let mounted = true;
    const current = () => mounted && activeOwner.current === entryOwner;
    const navigate = async () => {
      if (!entryOwner) {
        if (!current()) return;
        hasNavigatedRef.current = true;
        setGate({owner:null,state:'unauthenticated'});
        if (!['/auth/verify','/auth/signup','/auth/login','/auth/welcome'].includes(pathRef.current)) router.replace('/auth/signup');
        return;
      }
      let profileVerified = false;
      try {
        const result = await authEntryDeadline(supabase.from('users').select('id,onboarding_completed,last_app_open').eq('id',entryOwner).maybeSingle(), 7000);
        if (!current()) return;
        profileVerified = !!result && !result.error && result.data?.id === entryOwner;
        if (!result || result.error || result.data?.id !== entryOwner || result.data.onboarding_completed !== true) {
          setGate({owner:entryOwner,state:profileVerified?'incomplete':'unavailable'});
          hasNavigatedRef.current = true;
          router.replace('/onboarding/complete');
          return;
        }
        setGate({owner:entryOwner,state:'verified'});
        const lastOpen = result.data.last_app_open;
        if (lastOpen) {
          const last = new Date(lastOpen + 'T00:00:00');
          const today = new Date(); today.setHours(0,0,0,0);
          if (Math.floor((today.getTime()-last.getTime())/86400000)>=30) {
            setWelcomeBackUserId(entryOwner);
            setShowWelcomeBack(true);
          }
        }
        void Promise.resolve(supabase.from('users').update({last_app_open:toLocalDateString(new Date())}).eq('id',entryOwner)).catch(() => {});
        const firstLaunchDone = await authEntryDeadline(AsyncStorage.getItem(`first_launch_done_${entryOwner}`), 1000).catch(() => undefined);
        if (!current()) return;
        hasNavigatedRef.current = true;
        // Missing local state can also mean reinstall. Only confirmed onboarding
        // can open the first-meal action; a verified returning owner opens Food.
        if (firstLaunchDone === null) {
          void AsyncStorage.setItem(`first_launch_done_${entryOwner}`,'true').catch(() => {});
        }
        router.replace('/(tabs)/(home)/');
        setEntryNavigationEpoch(x => x+1);
      } catch {
        if (!current()) return;
        setGate({owner:entryOwner,state:'unavailable'});
        hasNavigatedRef.current = true;
        router.replace('/onboarding/complete');
      }
    };
    void navigate();
    return () => { mounted = false; };
  }, [isReady, entryOwner, languageHydrated]);

  useEffect(() => {
    if (!pendingFoodReminder || !isReady || !hasNavigatedRef.current) return;
    if (pendingFoodReminder.localDate !== toLocalDateString()) { setPendingFoodReminder(null); return; }
    if (activeOwner.current !== pendingFoodReminder.recipientOwner) { setPendingFoodReminder(null); return; }
    if (!mayOpenTabs(activeOwner.current, gate)) return;
    const {recipientOwner, localDate, foreground} = pendingFoodReminder;
    const key = recipientOwner+':'+localDate;
    if (digestShown.current === key) { setPendingFoodReminder(null); return; }
    let live = true;
    const open = async () => {
      try {
        if (foreground) {
          const hasFood = (date: string) => supabase.from('meals').select('id,meal_items!inner(id)')
            .eq('user_id', recipientOwner).eq('date',date).eq('meal_items.is_scheduled',false).limit(1);
          const [prefs,today,yesterday] = await Promise.all([
            supabase.from('food_reminder_preferences').select('enabled').eq('user_id',recipientOwner).maybeSingle(),
            hasFood(localDate),hasFood(priorLocalDate(new Date())),
          ]);
          if (prefs.error || !prefs.data?.enabled || today.error || today.data?.length !== 0 ||
              yesterday.error || !yesterday.data?.length || pathRef.current !== '/') return;
        }
        if (!live || recipientOwner !== activeOwner.current || localDate !== toLocalDateString() ||
            !mayOpenTabs(activeOwner.current,gateRef.current) || digestShown.current===key) return;
        digestShown.current = key;
        router.push({pathname:"/food-reminder-review",params:{date:localDate,owner:recipientOwner}});
      } catch {
        // A stale/uncertain reading is not a reason to interrupt Food.
      } finally {
        if (live) setPendingFoodReminder(null);
      }
    };
    void open();
    return () => { live=false; };
  }, [pendingFoodReminder, isReady, gate, pathAtEntry, entryNavigationEpoch]);

  // ─── OneSignal notification click handler ────────────────────────────────
  // Deferred to ensure OneSignal.initialize() (called in NotificationContext)
  // has completed before addEventListener is called — prevents the Android
  // IllegalStateException: Must call 'initWithContext' before use crash.
  useEffect(() => {
    if (Platform.OS === "web" || isExpoGo) return;

    let removeListener: (() => void) | null = null;
    const task = InteractionManager.runAfterInteractions(() => {
      const timer = setTimeout(() => {
        try {
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          const { OneSignal: OS } = require("react-native-onesignal");
          const clickHandler = (event: any) => {
            const data = event?.notification?.additionalData as
              | { screen?: string; action?: string }
              | undefined;
            const reminder = parseFoodReminderDelivery(data);
            if (reminder) { setPendingFoodReminder(reminder); return; }
            if (!data || !mayOpenTabs(activeOwner.current,gateRef.current)) return;
            if (data.screen === "dashboard" || data.screen === "missions") {
              console.log("[OneSignal] Deep linking to dashboard");
              router.push("/(tabs)/dashboard");
            }
          };
          const foregroundHandler = (event: any) => {
            const reminder = parseFoodReminderDelivery(event?.getNotification?.()?.additionalData);
            if (!reminder || !mayOpenTabs(activeOwner.current, gateRef.current)) return;
            if (reminder.recipientOwner !== activeOwner.current || reminder.localDate !== toLocalDateString()) {
              event.preventDefault?.();
              return;
            }
            // Food's tab is the root index route; never interrupt another screen.
            if (pathRef.current === '/') {
              event.preventDefault?.();
              setPendingFoodReminder({...reminder,foreground:true});
            }
          };
          OS.Notifications.addEventListener("click", clickHandler);
          OS.Notifications.addEventListener("foregroundWillDisplay", foregroundHandler);
          removeListener = () => {
            OS.Notifications.removeEventListener("click", clickHandler);
            OS.Notifications.removeEventListener("foregroundWillDisplay", foregroundHandler);
          };
        } catch (e) {
          console.warn("[OneSignal] click listener setup failed:", e);
        }
      }, 500);
      // Store timer cleanup on the task so the outer cleanup can reach it
      (task as any)._timer = timer;
    });

    return () => {
      task.cancel();
      clearTimeout((task as any)._timer);
      removeListener?.();
    };
  }, []);

  // ─── Deep link handler ────────────────────────────────────────────────────
  useEffect(() => {
    console.log("[DeepLink] Setting up deep link listener");

    Linking.getInitialURL().then((url) => {
      if (url) {

        handleDeepLink(url);
      }
    });

    const subscription = Linking.addEventListener("url", (event) => {

      handleDeepLink(event.url);
    });

    return () => {
      subscription.remove();
    };
  }, []);

  const handleDeepLink = async (url: string) => {
    try {

      const { hostname, path } = Linking.parse(url);

      // Widget quick-action deep links
      // macrogoal://food-search  → hostname="food-search"
      // macrogoal://barcode-scanner → hostname="barcode-scanner"
      // macrogoal://quick-add → hostname="quick-add"
      const action = hostname || path?.replace(/^\//, "");
      if (!mayOpenTabs(activeOwner.current, gateRef.current)) return;

      if (action === "food-search") {
        console.log("[DeepLink] Navigating to /food-search");
        router.push("/food-search");
      } else if (action === "barcode-scanner") {
        console.log("[DeepLink] Navigating to /barcode-scanner");
        router.push("/barcode-scanner");
      } else if (action === "quick-add") {
        console.log("[DeepLink] Navigating to /my-foods-create");
        router.push("/my-foods-create");
      }
    } catch (error) {
      console.error("[DeepLink] Error handling deep link:", error);
    }
  };

  // ─── App state listener (subscription sync on foreground) ─────────────────
  useEffect(() => {
    console.log("[AppState] Setting up app state listener");
    let previousAppState: AppStateStatus = AppState.currentState;

    const subscription = AppState.addEventListener(
      "change",
      async (nextAppState: AppStateStatus) => {
        const wasBackground =
          previousAppState === "background" ||
          previousAppState === "inactive";
        const isNowActive = nextAppState === "active";
        previousAppState = nextAppState;

        if (!wasBackground || !isNowActive) return;

        console.log(
          "[AppState] App foregrounded, checking for subscription updates..."
        );

        // Non-blocking: report today's steps to the XP system (throttled to once/30 min)
        reportTodaySteps().catch((e) =>
          console.warn("[AppState] reportTodaySteps error (non-fatal):", e)
        );
      }
    );

    return () => {
      subscription.remove();
    };
  }, []);

  // ─── Theme ────────────────────────────────────────────────────────────────
  const CustomDefaultTheme: Theme = {
    ...DefaultTheme,
    dark: false,
    colors: {
      primary: "rgb(15, 76, 129)",
      background: "rgb(255, 255, 255)",
      card: "rgb(248, 250, 252)",
      text: "rgb(30, 41, 59)",
      border: "rgb(226, 232, 240)",
      notification: "rgb(239, 68, 68)",
    },
  };

  if (!languageHydrated) return null;

  const content = (
    <NotificationProvider>
      <ErrorBoundary>
      <SafeAreaProvider>
        <StatusBar style="dark" animated />
        <ThemeProvider value={CustomDefaultTheme}>
          <WidgetProvider>
            <OnboardingEntry.Provider value={{owner:entryOwner,gate,confirmOnboarding}}>
            <Stack screenOptions={{ headerShown: false }}>
                <Stack.Screen name="index" options={{ headerShown: false }} />

                <Stack.Screen
                  name="auth/signup"
                  options={{ headerShown: false }}
                />
                <Stack.Screen
                  name="auth/login"
                  options={{ headerShown: false }}
                />
                <Stack.Screen
                  name="auth/verify"
                  options={{ headerShown: false }}
                />
                <Stack.Screen
                  name="auth/welcome"
                  options={{ headerShown: false }}
                />

                <Stack.Screen
                  name="(tabs)"
                  options={{ headerShown: false }}
                />

                <Stack.Screen
                  name="onboarding/complete"
                  options={{ headerShown: false, presentation: "card" }}
                />


                <Stack.Screen
                  name="add-food"
                  options={{ headerShown: false, presentation: "modal" }}
                />
                <Stack.Screen
                  name="food-details"
                  options={{ headerShown: false, presentation: "modal" }}
                />
                <Stack.Screen
                  name="food-search"
                  options={{ headerShown: false, presentation: "modal" }}
                />
                <Stack.Screen
                  name="my-foods"
                  options={{ headerShown: false, presentation: "modal" }}
                />
                <Stack.Screen
                  name="barcode-lookup"
                  options={{ headerShown: false, presentation: "modal" }}
                />
                <Stack.Screen
                  name="copy-from-previous"
                  options={{ headerShown: false, presentation: "modal" }}
                />
                <Stack.Screen
                  name="food-reminder-review"
                  options={{ headerShown: false, presentation: "modal" }}
                />
                <Stack.Screen
                  name="my-foods-edit"
                  options={{ headerShown: false, presentation: "modal" }}
                />
                <Stack.Screen
                  name="edit-saved-meal-item"
                  options={{ headerShown: false, presentation: "modal" }}
                />
                <Stack.Screen
                  name="my-foods-create"
                  options={{ headerShown: false, presentation: "modal" }}
                />
                <Stack.Screen
                  name="barcode-scanner"
                  options={{
                    headerShown: false,
                    presentation: "fullScreenModal",
                  }}
                />
                <Stack.Screen
                  name="custom-macros"
                  options={{ headerShown: false, presentation: "modal" }}
                />
                <Stack.Screen
                  name="subscription"
                  options={{ headerShown: false, presentation: "modal" }}
                />

                <Stack.Screen
                  name="meal-plan-create"
                  options={{ headerShown: false, presentation: "fullScreenModal" }}
                />

                <Stack.Screen
                  name="tracker/[id]"
                  options={{
                    headerShown: true,
                    headerBackButtonDisplayMode: "minimal",
                    title: "",
                  }}
                />
                <Stack.Screen
                  name="tracker/log"
                  options={{
                    presentation: "formSheet",
                    sheetGrabberVisible: true,
                    sheetAllowedDetents: [0.5, 0.75],
                    headerShown: true,
                    title: t('tracker.logEntry'),
                  }}
                />
                <Stack.Screen
                  name="tracker/create"
                  options={{
                    presentation: "formSheet",
                    sheetGrabberVisible: true,
                    sheetAllowedDetents: [0.75, 1.0],
                    headerShown: true,
                    title: t('tracker.newTracker'),
                  }}
                />
                <Stack.Screen
                  name="consistency-detail"
                  options={{
                    headerShown: true,
                    headerBackButtonDisplayMode: 'minimal',
                    title: t('nav.consistencyScore'),
                  }}
                />
                <Stack.Screen
                  name="progress-detail"
                  options={{
                    headerShown: true,
                    headerBackButtonDisplayMode: 'minimal',
                    title: t('nav.weightProgress'),
                  }}
                />
                <Stack.Screen
                  name="social-profile"
                  options={{
                    headerShown: true,
                    headerBackButtonDisplayMode: 'minimal',
                    title: t('localization.settings.profileTitle'),
                  }}
                />
                <Stack.Screen
                  name="social-profile-view"
                  options={{ headerShown: false }}
                />
                <Stack.Screen
                  name="social-post-detail"
                  options={{
                    headerShown: true,
                    headerBackButtonDisplayMode: 'minimal',
                    title: t('localization.settings.postTitle'),
                  }}
                />
              </Stack>
            </OnboardingEntry.Provider>
          </WidgetProvider>
        </ThemeProvider>

        <GoPremiumFloatingBadge />
        <WelcomeBackModal
          visible={showWelcomeBack}
          userId={welcomeBackUserId}
          onDismiss={() => {
            console.log('[Layout] WelcomeBackModal dismissed');
            setShowWelcomeBack(false);
          }}
        />
      </SafeAreaProvider>
    </ErrorBoundary>
    </NotificationProvider>
  );

  return GestureHandlerRootView ? (
    <GestureHandlerRootView style={{ flex: 1 }}>{content}</GestureHandlerRootView>
  ) : content;
}

