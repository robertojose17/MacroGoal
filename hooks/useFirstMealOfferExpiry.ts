import { useEffect } from 'react';
import { AppState } from 'react-native';

/** Refresh the visible one-time native prompt at its actual owner-bound deadline.
 * Foreground checks cover timers suspended by the operating system.
 * Expiration is UI-only: it does not consume, stage or navigate.
 */
export function useFirstMealOfferExpiry(
  owner: string,
  expiresAt: number | null,
  refresh: () => void,
) {
  useEffect(() => {
    if (expiresAt === null) return;
    let active = true;
    let expired = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const recheck = () => {
      if (!active || expired) return;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      const remaining = expiresAt - Date.now();
      if (remaining <= 0) {
        expired = true;
        refresh();
      } else {
        // Never extend the offer; if the clock or timer moved, target the same deadline.
        timer = setTimeout(recheck, remaining);
      }
    };
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') recheck();
    });
    recheck();
    return () => {
      active = false;
      if (timer !== undefined) clearTimeout(timer);
      subscription.remove();
    };
  }, [owner, expiresAt, refresh]);
}
