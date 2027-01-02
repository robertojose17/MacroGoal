/**
 * Preview only. Do not advertise an inactivity deletion policy until the
 * published terms, notice delivery, server eligibility and erasure are verified.
 * No remote flag or client data can turn this on in this candidate.
 */
export const FREE_RETENTION_COPY_VERIFIED = false;
export const FREE_RETENTION_DAY_MS = 86_400_000;
export const FREE_RETENTION_INACTIVE_DAYS = 90;

// Server-assigned opaque identifiers, never email addresses or other raw PII.
// Stages are separate durable receipts, not two copies of a provider timestamp.
type NoticeBinding = {
  accountKey: string;
  inactivityEpisode: string;
  policyVersion: string;
  recipientVersion: string;
};
export type FreeRetentionNotice = NoticeBinding & {
  stage: 'initial' | 'final';
  providerMessageId: string;
  dispatchedAt: number;
  deliveredAt: number;
  // Must reflect the latest reconciled provider status, including later bounce.
  deliveryState: 'delivered' | 'accepted' | 'bounced' | 'delayed' | 'unknown';
  // Final notice must use the deletion date calculated from initial delivery.
  plannedDeletionAt?: number;
};
export type FreeRetentionEvidence = NoticeBinding & {
  lastVerifiedActivityAt?: number | null;
  freeSince?: number | null;
  noticePolicyEffectiveAt?: number | null;
  initialNotice?: FreeRetentionNotice | null;
  finalNotice?: FreeRetentionNotice | null;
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
const valid=(n: unknown, now:number): n is number => typeof n==='number' && Number.isSafeInteger(n) && n>0 && n<=now;
const opaque=(s:unknown):s is string=> typeof s==='string' && /^[A-Za-z0-9_-]{8,128}$/.test(s);
const bindingKeys=['accountKey','inactivityEpisode','policyVersion','recipientVersion'] as const;
function verifiedNotice(n: FreeRetentionNotice, stage: 'initial'|'final', e: FreeRetentionEvidence, now:number):boolean {
  return n.stage===stage && bindingKeys.every(k=>opaque(e[k]) && n[k]===e[k]) &&
    opaque(n.providerMessageId) && n.deliveryState==='delivered' &&
    valid(n.dispatchedAt,now) && valid(n.deliveredAt,now) && n.deliveredAt>=n.dispatchedAt;
}
export function evaluateFreeRetention(e: FreeRetentionEvidence, now:number):FreeRetentionDecision {
  const hold=(reason:string):FreeRetentionDecision=>({eligible:false,reason});
  if(!valid(now,now)||e.activeErasurePolicyVerified!==true) return hold('policy_not_live');
  if(e.protectedIdentity!==false||e.admin!==false||e.billingOrAffiliateUnresolved!==false || e.accountClass!=='free') return hold('protected_or_unknown');
  if(e.activityEvidenceComplete!==true||!valid(e.lastVerifiedActivityAt,now)||!valid(e.freeSince,now)||!valid(e.noticePolicyEffectiveAt,now))return hold('insufficient_evidence');
  const initial=e.initialNotice, final=e.finalNotice;
  if(!initial||!final)return hold('notice_missing');
  if(!verifiedNotice(initial,'initial',e,now)||!verifiedNotice(final,'final',e,now))return hold('notice_unverified');
  if(initial.providerMessageId===final.providerMessageId)return hold('notice_duplicate');
  // New policy and the start of the latest genuinely Free period cannot
  // retroactively age an account into deletion. Activity or Premium resets.
  const baseline=Math.max(e.lastVerifiedActivityAt,e.freeSince);
  const policyEarliest=e.noticePolicyEffectiveAt+30*FREE_RETENTION_DAY_MS;
  if(initial.dispatchedAt<Math.max(baseline,e.noticePolicyEffectiveAt)||final.dispatchedAt<=initial.deliveredAt)return hold('notice_stale');
  const planned=Math.max(baseline+FREE_RETENTION_INACTIVE_DAYS*FREE_RETENTION_DAY_MS,policyEarliest,initial.deliveredAt+30*FREE_RETENTION_DAY_MS);
  // Reminders must not be dispatched together. A delayed final delivery moves
  // the actual deadline forward, never backward.
  if(final.plannedDeletionAt!==planned||final.dispatchedAt<planned-7*FREE_RETENTION_DAY_MS)return hold('final_notice_too_early_or_stale_deadline');
  const earliest=Math.max(planned,final.deliveredAt+7*FREE_RETENTION_DAY_MS);
  if(now<earliest)return hold('grace_period');
  return {eligible:true,earliestDeletionAt:earliest};
}
