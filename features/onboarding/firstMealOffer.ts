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
    expiresAt(owner: string) {
      return pending?.owner === owner ? pending.expiresAt : null;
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

export type FirstMealFoodAction = 'search' | 'scan' | 'skip';

export function firstMealFoodActionRoute(action: FirstMealFoodAction, now = new Date()) {
  if (action === 'skip') return null;
  const search = firstMealAddFoodRoute(now);
  return action === 'scan'
    ? { pathname: '/barcode-scanner' as const, params: { ...search.params, mode: 'diary' } }
    : { ...search, params: { ...search.params, firstMealSearch: '1' } };
}
