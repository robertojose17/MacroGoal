/**
 * Preview only. Do not advertise an inactivity deletion policy until the
 * published terms, notice delivery, server eligibility and erasure are verified.
 * No remote flag or client data can turn this on in this candidate.
 */
export const FREE_RETENTION_COPY_VERIFIED = false;

export const FREE_RETENTION_DAY_MS = 86_400_000;
export const FREE_RETENTION_INACTIVE_DAYS = 90;

export type FreeRetentionEvidence = {
  lastVerifiedActivityAt?: number | null;
  freeSince?: number | null;
  noticePolicyEffectiveAt?: number | null;
  noticeDeliveredAt?: number | null;
  finalNoticeDeliveredAt?: number | null;
  // All values below must be established server-side by authenticated records;
  // "unknown" fails closed, not assumed Free.
  accountClass: 'free' | 'premium' | 'unknown';
  protectedIdentity: boolean;
  admin: boolean;
  billingOrAffiliateUnresolved: boolean;
  activityEvidenceComplete: boolean;
  activeErasurePolicyVerified: boolean;
};
export type FreeRetentionDecision = {eligible:false;reason:string}|{eligible:true;earliestDeletionAt:number};
const valid=(n: unknown, now:number): n is number => typeof n==='number' && Number.isFinite(n) && n>0 && n<=now;
export function evaluateFreeRetention(e: FreeRetentionEvidence, now:number):FreeRetentionDecision {
  const hold=(reason:string):FreeRetentionDecision=>({eligible:false,reason});
  if(!Number.isFinite(now)||!e.activeErasurePolicyVerified) return hold('policy_not_live');
  if(e.protectedIdentity!==false||e.admin!==false||e.billingOrAffiliateUnresolved!==false || e.accountClass!=='free') return hold('protected_or_unknown');
  if(e.activityEvidenceComplete!==true||!valid(e.lastVerifiedActivityAt,now)||!valid(e.freeSince,now)||!valid(e.noticePolicyEffectiveAt,now))return hold('insufficient_evidence');
  if(!valid(e.noticeDeliveredAt,now)||!valid(e.finalNoticeDeliveredAt,now))return hold('notice_missing');
  // New policy and the start of the latest genuinely Free period cannot
  // retroactively age an account into deletion. Activity or Premium resets.
  const baseline=Math.max(e.lastVerifiedActivityAt,e.freeSince);
  const policyEarliest=e.noticePolicyEffectiveAt+30*FREE_RETENTION_DAY_MS;
  if(e.noticeDeliveredAt<Math.max(baseline,e.noticePolicyEffectiveAt)||e.finalNoticeDeliveredAt<e.noticeDeliveredAt)return hold('notice_stale');
  const earliest=Math.max(baseline+FREE_RETENTION_INACTIVE_DAYS*FREE_RETENTION_DAY_MS,policyEarliest,e.noticeDeliveredAt+30*FREE_RETENTION_DAY_MS,e.finalNoticeDeliveredAt+7*FREE_RETENTION_DAY_MS);
  if(now<earliest)return hold('grace_period');
  return {eligible:true,earliestDeletionAt:earliest};
}
