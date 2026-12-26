/**
 * OneSignal Push Notification Context (Supabase Auth Mode)
 *
 * Provides push notification management for Expo + React Native apps.
 * Reads OneSignal App ID from app.json (expo.extra) automatically.
 * Links OneSignal external_id to Supabase user ID for targeted notifications.
 *
 * SETUP:
 * 1. Wrap your app with <NotificationProvider>
 * 2. Run: npx expo install onesignal-expo-plugin react-native-onesignal && npx expo prebuild
 */

import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
  ReactNode,
} from "react";
import { Platform, InteractionManager } from "react-native";
import Constants from "expo-constants";
import { supabase } from "@/lib/supabase/client";
import {getOneSignalReady} from "@/utils/oneSignalReady";

// Check if running on web
const isWeb = Platform.OS === "web";

// Detect Expo Go — OneSignal native module is not available there
const isExpoGo = Constants.appOwnership === "expo";

interface NotificationContextType {
  /** Whether the user has granted notification permission */
  hasPermission: boolean;
  /** Whether permission has been requested but not yet granted */
  permissionDenied: boolean;
  /** Loading state during initialization */
  loading: boolean;
  /** Whether running on web (notifications not available) */
  isWeb: boolean;
  /** Request notification permission from the user */
  requestPermission: () => Promise<boolean>;
  /** Set a tag for user segmentation */
  sendTag: (key: string, value: string) => void;
  /** Set multiple tags at once */
  sendTags: (tags: Record<string, string>) => void;
  /** Remove a tag */
  deleteTag: (key: string) => void;
  /** Last received notification data */
  lastNotification: Record<string, unknown> | null;
}

const NotificationContext = createContext<NotificationContextType | undefined>(
  undefined
);

interface NotificationProviderProps {
  children: ReactNode;
}

export function NotificationProvider({ children }: NotificationProviderProps) {
  const [hasPermission, setHasPermission] = useState(false);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [loading, setLoading] = useState(true);
  const [lastNotification, setLastNotification] = useState<Record<string, unknown> | null>(null);

  // Refs to hold cleanup handles across the async interaction boundary
  const interactionTaskRef = useRef<ReturnType<typeof InteractionManager.runAfterInteractions> | null>(null);
  const removeListenersRef = useRef<(() => void) | null>(null);

  // Initialize OneSignal on mount, deferred until after initial render interactions
  useEffect(() => {
    if (isWeb) {
      setLoading(false);
      return;
    }

    if (isExpoGo) {
      console.log("[OneSignal] Skipped — running in Expo Go (native module unavailable)");
      setLoading(false);
      return;
    }

    let live=true;
    interactionTaskRef.current = InteractionManager.runAfterInteractions(async () => {
      const os = await getOneSignalReady();
      if (!live) return;
      if (!os) { setLoading(false); return; }

      try {
        // SDK is initialized by the shared native gate.
        // Check current permission status
        const permissionStatus = await os.OneSignal.Notifications.getPermissionAsync();
        if (!live) return;
        setHasPermission(permissionStatus);

        // Permission is requested only on the first eligible Food/Coach entry.
        // optIn may prompt if permission is absent, so never call it in that case.
        if (permissionStatus) {
          try {
            await os.OneSignal.User.pushSubscription.optIn();
          } catch (error) {
            console.warn("[OneSignal] optIn unavailable", error);
          }
        }

        if (!live) return;
        // Let the SDK display by default after all listeners have run.
        // The root's recipient/date checks may legitimately prevent display.
        const foregroundHandler = (event: any) => {
          if (!live) return;
          console.log("[OneSignal] Foreground notification received:", event.getNotification().title);
          const notification = event.getNotification();
          setLastNotification({
            title: notification.title,
            body: notification.body,
            additionalData: notification.additionalData,
          });
        };
        os.OneSignal.Notifications.addEventListener("foregroundWillDisplay", foregroundHandler);

        // Listen for permission changes
        const permissionHandler = (granted: boolean) => {
          if (!live) return;
          console.log("[OneSignal] Permission changed:", granted);
          setHasPermission(granted);
          setPermissionDenied(!granted);
        };
        os.OneSignal.Notifications.addEventListener("permissionChange", permissionHandler);

        // Store listener cleanup so the useEffect cleanup can call it
        removeListenersRef.current = () => {
          os.OneSignal.Notifications.removeEventListener("foregroundWillDisplay", foregroundHandler);
          os.OneSignal.Notifications.removeEventListener("permissionChange", permissionHandler);
        };
      } catch (error) {
        console.error("[OneSignal] Failed to initialize:", error);
      } finally {
        if(live)setLoading(false);
      }
    });

    return () => {
      live=false;
      // Cancel the pending task if the component unmounts before it fires
      interactionTaskRef.current?.cancel();
      // Remove event listeners if initialization already completed
      removeListenersRef.current?.();
    };
  }, []);

  // Link/unlink OneSignal to Supabase user ID on auth state changes
  useEffect(() => {
    if (isWeb || isExpoGo) return;

    let live=true,revision=0;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!["SIGNED_IN","INITIAL_SESSION","TOKEN_REFRESHED","SIGNED_OUT"].includes(event)) return;
      const captured=++revision;
      const current=()=>live&&revision===captured;
      const owner=session?.user?.id;
      const email=session?.user?.email;
      void getOneSignalReady().then(async os=>{
        if(!os||!current())return;
        try{
          if(event==="SIGNED_OUT"){os.OneSignal.logout();return;}
          if(!owner)return;
          os.OneSignal.login(owner);
          if(email)os.OneSignal.User.addEmail(email);
          const hasPerm=await os.OneSignal.Notifications.getPermissionAsync();
          if(!current())return;
          setHasPermission(hasPerm);
          if(hasPerm)await os.OneSignal.User.pushSubscription.optIn();
        }catch(error){console.warn("[OneSignal] auth synchronization failed",error);}
      });
    });
    return () => {live=false;revision+=1;subscription.unsubscribe();};
  }, []);


  const requestPermission = useCallback(async (): Promise<boolean> => {
    if (isWeb || isExpoGo) return false;

    const os = await getOneSignalReady();
    if (!os) return false;

    try {
      console.log("[OneSignal] Requesting notification permission");
      const granted = await os.OneSignal.Notifications.requestPermission(true);
      console.log("[OneSignal] Permission granted:", granted);
      setHasPermission(granted);
      setPermissionDenied(!granted);
      return granted;
    } catch (error) {
      console.error("[OneSignal] Permission request failed:", error);
      return false;
    }
  }, []);

  const sendTag = useCallback(async (key: string, value: string) => {
    if (isWeb || isExpoGo) return;
    const os = await getOneSignalReady();
    if (!os) return;
    try {
      os.OneSignal.User.addTag(key, value);
    } catch (error) {
      console.error("[OneSignal] Failed to send tag:", error);
    }
  }, []);

  const sendTags = useCallback(async (tags: Record<string, string>) => {
    if (isWeb || isExpoGo) return;
    const os = await getOneSignalReady();
    if (!os) return;
    try {
      os.OneSignal.User.addTags(tags);
    } catch (error) {
      console.error("[OneSignal] Failed to send tags:", error);
    }
  }, []);

  const deleteTag = useCallback(async (key: string) => {
    if (isWeb || isExpoGo) return;
    const os = await getOneSignalReady();
    if (!os) return;
    try {
      os.OneSignal.User.removeTag(key);
    } catch (error) {
      console.error("[OneSignal] Failed to delete tag:", error);
    }
  }, []);

  return (
    <NotificationContext.Provider
      value={{
        hasPermission,
        permissionDenied,
        loading,
        isWeb,
        requestPermission,
        sendTag,
        sendTags,
        deleteTag,
        lastNotification,
      }}
    >
      {children}
    </NotificationContext.Provider>
  );
}

/**
 * Hook to access notification state and methods.
 *
 * @example
 * const { hasPermission, requestPermission } = useNotifications();
 *
 * if (!hasPermission) {
 *   return <Button onPress={requestPermission}>Enable Notifications</Button>;
 * }
 */
export function useNotifications() {
  const context = useContext(NotificationContext);
  if (context === undefined) {
    throw new Error(
      "useNotifications must be used within NotificationProvider"
    );
  }
  return context;
}
