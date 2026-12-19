import { toLocalDateString } from '@/utils/dateUtils';
import { diaryMealTypeForLocalTime } from '@/utils/diaryMealType';

const FIVE_MINUTES_MS = 5 * 60 * 1000;

/** Only an explicit, freshly verified onboarding exit can stage the offer. */
export function createFirstMealOffer() {
  let pending: { owner: string; expiresAt: number } | null = null;
  return {
    stage(owner: string, now = Date.now()) {
      if (owner) pending = { owner, expiresAt: now + FIVE_MINUTES_MS };
    },
    available(owner: string, now = Date.now()) {
      return pending?.owner === owner && pending.expiresAt > now;
    },
    consume(owner: string, now = Date.now()) {
      if (!pending || pending.owner !== owner || pending.expiresAt <= now) return false;
      pending = null;
      return true;
    },
    clearForDifferentOwner(owner: string | null) {
      if (pending && pending.owner !== owner) pending = null;
    },
  };
}

export const firstMealOffer = createFirstMealOffer();
export const firstMealAutoOpen = createFirstMealOffer();

/** Match regular Add Food for the same local moment; no scheduled meal is created. */
export function firstMealAddFoodRoute(now = new Date()) {
  return {
    pathname: '/add-food' as const,
    params: {
      date: toLocalDateString(now),
      meal: diaryMealTypeForLocalTime(now),
    },
  };
}
