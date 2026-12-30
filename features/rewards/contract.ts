export const REWARD_DAYS = 25;
export const REWARD_WINDOW = 30;
export const REWARD_SCORE = 85;

export type RewardStore = 'ios' | 'android';
export type RewardState = 'tracking' | 'earned' | 'awaiting_apple' | 'processing' | 'confirmed' | 'review';
export type RewardDay = {day:string;score:number|null;state:'closed'|'provisional'|'unavailable'};
export type RewardStatus = {
  owner: string; offerEnabled: boolean; offerProductId: string | null; eligible: boolean; store: RewardStore;
  renewalOptedOutAtEnrollment?: boolean; cycleId: string | null; qualifyingDays: number; windowDays: number; threshold: number;
  days: RewardDay[]; priorPendingRewards:number; priorConfirmedNextChargeAt:string|null; renewalAt: string | null; cycleEndsAt:string|null; claimCutoffAt:string|null; fullDays:number|null; immediateDays:number|null; rewardState: RewardState; confirmedNextChargeAt: string | null; claimReady: boolean;
};
export const isRewardStore = (platform: string): platform is RewardStore => platform === 'ios' || platform === 'android';
const states: RewardState[] = ['tracking','earned','awaiting_apple','processing','confirmed','review'];
const validDate = (x: unknown): x is string => typeof x === 'string' && Number.isFinite(Date.parse(x));
export function parseRewardStatus(value: unknown, owner: string, store: RewardStore): RewardStatus | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (v.owner !== owner || v.store !== store || typeof v.offerEnabled !== 'boolean' || typeof v.eligible !== 'boolean' ||
      typeof v.claimReady !== 'boolean' || (v.offerEnabled ? typeof v.offerProductId !== 'string' : v.offerProductId !== null) || v.windowDays !== REWARD_WINDOW || v.threshold !== REWARD_SCORE ||
      typeof v.qualifyingDays !== 'number' || !Number.isInteger(v.qualifyingDays) || v.qualifyingDays < 0 || v.qualifyingDays > REWARD_WINDOW ||
      !states.includes(v.rewardState as RewardState)) return null;
  if (typeof v.priorPendingRewards !== 'number' || !Number.isInteger(v.priorPendingRewards) || v.priorPendingRewards<0 || (v.priorConfirmedNextChargeAt!==null && !validDate(v.priorConfirmedNextChargeAt))) return null;
  if (!Array.isArray(v.days) || v.days.length > REWARD_WINDOW) return null;
  const seen=new Set<string>();
  for (const d of v.days) {
    if (!d || typeof d.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d.day) || !Number.isFinite(Date.parse(d.day)) || new Date(d.day+'T00:00:00Z').toISOString().slice(0,10)!==d.day || seen.has(d.day)) return null;
    seen.add(d.day);
    if (d.state === 'closed' ? typeof d.score !== 'number' || !Number.isFinite(d.score) || d.score < 0 || d.score > 100 : !['provisional','unavailable'].includes(d.state) || d.score !== null) return null;
  }
  if (v.renewalOptedOutAtEnrollment!==undefined && (typeof v.renewalOptedOutAtEnrollment!=='boolean'||(v.renewalOptedOutAtEnrollment&&store!=='android')))return null;
  if (v.eligible && v.days.filter(d=>d.state==='closed' && d.score>=REWARD_SCORE).length !== v.qualifyingDays) return null;
  if (v.eligible && (typeof v.cycleId !== 'string' || !validDate(v.renewalAt) || !validDate(v.cycleEndsAt) || !validDate(v.claimCutoffAt) ||
    typeof v.fullDays!=='number' || !Number.isInteger(v.fullDays) || v.fullDays<0 || v.fullDays>REWARD_WINDOW ||
    typeof v.immediateDays!=='number' || !Number.isInteger(v.immediateDays) || v.immediateDays<0 || v.immediateDays>v.fullDays ||
    v.days.length>v.fullDays || Date.parse(v.claimCutoffAt)>Date.parse(v.renewalAt))) return null;
  if (v.rewardState === 'confirmed' && !validDate(v.confirmedNextChargeAt)) return null;
  if (v.rewardState !== 'confirmed' && v.confirmedNextChargeAt !== null) return null;
  if (v.claimReady && (!v.eligible || store !== 'ios' || v.rewardState !== 'awaiting_apple')) return null;
  return v as unknown as RewardStatus;
}
export function mayAdvertiseReward(status: RewardStatus | null, period: unknown, productId: unknown) {
  return Boolean(status?.offerEnabled && period === 'P1M' && typeof productId === 'string' && productId === status.offerProductId);
}
export function remainingRewardDays(status: RewardStatus) { return Math.max(0, REWARD_DAYS - status.qualifyingDays); }
