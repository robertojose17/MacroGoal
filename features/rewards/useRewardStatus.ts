import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { supabase } from '@/lib/supabase/client';
import { isRewardStore, parseRewardStatus, type RewardStatus } from './contract';

// A release must opt in explicitly as well as enable the server-side gate.
// Android and iPhone can be released independently; no platform defaults on.
export const rewardsUiEnabled = process.env.EXPO_PUBLIC_REWARDS_UI === 'true' &&
  (Platform.OS === 'android' ? process.env.EXPO_PUBLIC_REWARDS_ANDROID_UI === 'true' :
   Platform.OS === 'ios' ? process.env.EXPO_PUBLIC_REWARDS_IOS_UI === 'true' : false);
type RewardReadRpc = { rpc(name: 'rewards_status_v1', args: {p_store:string;p_product_id:string|null}): PromiseLike<{data:unknown;error:unknown}> };
export function useRewardStatus(enabled: boolean, expectedOwner: string | null, productId: string | null = null) {
  const [status, setStatus] = useState<RewardStatus | null>(null);
  const generation = useRef(0);
  const focused = useRef(false);
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    setStatus(null);
    if (!focused.current || !rewardsUiEnabled || !enabled || !isRewardStore(Platform.OS)) return;
    const store = Platform.OS;
    try {
      const before = await supabase.auth.getUser();
      const owner = before.data.user?.id;
      if (before.error || !owner || (expectedOwner && expectedOwner !== owner)) return;
      // Only the monthly paywall asks for preassignment. Dashboard reads
      // never allocate a pilot slot. Ordinary checkout remains available.
      if (productId) {
        const session = await supabase.auth.getSession();
        if (session.error || session.data.session?.user.id !== owner) return;
        const {data:pilot,error:pilotError}=await supabase.functions.invoke('rewards-pilot',{body:{store,product:productId},headers:{Authorization:'Bearer '+session.data.session.access_token}});
        if (!focused.current || request!==generation.current || pilotError || pilot?.owner!==owner || pilot?.decision!=='treatment') return;
      }
      const {data,error} = await (supabase as unknown as RewardReadRpc).rpc('rewards_status_v1',{p_store:store,p_product_id:productId});
      const after = await supabase.auth.getUser();
      if (!focused.current || request !== generation.current || error || after.error || after.data.user?.id !== owner) return;
      setStatus(parseRewardStatus(data, owner, store));
    } catch { /* Read failure cannot imply marketing eligibility or a billing award. */ }
  }, [enabled,expectedOwner,productId]);
  useFocusEffect(useCallback(() => {
    focused.current = true; void refresh();
    return () => { focused.current = false; ++generation.current; };
  }, [refresh]));
  useEffect(() => {
    if (!enabled || !rewardsUiEnabled) return;
    const {data} = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT' || event === 'SIGNED_IN' || event === 'USER_UPDATED') {
        ++generation.current; setStatus(null);
        // Sign-in token changes are revalidated on next focus; never await auth in listener.
      }
    });
    return () => { data.subscription.unsubscribe(); ++generation.current; };
  }, [enabled]);
  return {status: enabled && (!expectedOwner || status?.owner === expectedOwner) ? status : null,refresh};
}
