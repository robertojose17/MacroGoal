import {canonicalRateJson} from './rateProposalRecord.ts';
import {previewAutomaticRules14Decision} from './rules14Decision.ts';
import {previewRules14Nutrition} from './rules14Nutrition.ts';
import {adjustRules14Macros} from './smartMacroAdjustment.ts';
import {parseObservedSnapshot} from '../../supabase/functions/observed-snapshot-release/functions/observed-program/snapshot.ts';
/** Read-only projection. No proposal IDs, digests, receipts or write authority leave this seam. */
export function rules14PreviewFromSource(raw:unknown,owner:string,premium:boolean,now:number){
 const base={version:'rules14-preview-v1' as const,ownerId:owner,capturedAt:new Date(now).toISOString(),expiresAt:now+300000,premium,status:'unavailable' as 'available'|'hold'|'unavailable',reason:'unavailable',actionable:false as const,acceptanceAuthorized:false as const,preview:null as null|{current:any;target:any;allocationMode:string;evidence:Record<string,unknown>}};
 const hold=(reason:string)=>({...base,status:'hold' as const,reason});
 try{
  const r=raw as any;if(!r||r.ownerId!==owner||!r.snapshot)return base;
  const s=r.snapshot,o=parseObservedSnapshot(s.observation,owner),captured=Date.parse(o.capturedAt);
  if(!Number.isSafeInteger(now)||captured>now||now-captured>30000||o.context.analysisMode!=='automatic-v1'||o.context.premium!==premium||s.actor!==owner||s.capturedAt!==o.capturedAt)return base;
  if(premium&&(o.context.accessValidUntil??0)<=now)return base;
  base.capturedAt=o.capturedAt;base.expiresAt=captured+300000;
  if(base.expiresAt<=now)return {...base,reason:'source_expired'};
  if(r.version==='rules14-attention-setup-v1'&&r.actionable===false&&['baseline_required','baseline_reconfirmation_required'].includes(r.reason))return hold(r.reason);
  if(r.version!=='rules14-source-v1'||!r.history||!r.policy)return base;
  const h=r.history,a=h.anchorSnapshot;
  if(canonicalRateJson(s.policy)!==canonicalRateJson(r.policy))return hold('rules14_policy_mismatch');
  if(!a||a.contract!=='accepted-intake-rate-anchor-v1'||a.ownerId!==owner||a.initialGoalId!==h.anchorReference?.sourceGoalId||a.sourceReceipt?.requestId!==h.anchorReference?.sourceRequestId||a.acceptedAt!==h.baselineAcceptedAt||a.baselineIntakeKcal!==h.baselineIntakeKcal||a.profileBinding!==s.readiness?.profileBinding||a.journeyBinding!==s.readiness?.journeyBinding)return hold('rules14_anchor_mismatch');
  if(h.acceptedCount===0&&canonicalRateJson(a.baselineGoalSnapshot)!==canonicalRateJson(h.currentGoal))return hold('rules14_initial_goal_mismatch');
  const d=previewAutomaticRules14Decision(s,owner,h,r.policy,now);if(d.kind!=='rules14_candidate')return hold(d.reason);
  const weightDays=(d.coverage as {weightDays?:number}).weightDays;
  if(!Number.isSafeInteger(weightDays)||weightDays!<8||weightDays!>14)return hold('weight_days_insufficient');
  const n=previewRules14Nutrition(s,owner,r.policy,r.choice,now);if(n.kind!=='nutrition_policy_applied')return hold(n.reason);
  const m=adjustRules14Macros({current:n.request.current,newCalories:d.targetCalories,now,sourceFingerprint:d.sourceFingerprint,binding:n.request.binding,context:n.context});if(m.kind!=='candidate')return hold(m.reason);
  // Computation evidence is fresh now; display lease is not acceptance authority.
  if(n.context.policyEvidence.expiresAt<=now)return hold('source_expired');
  base.expiresAt=Math.min(base.expiresAt,Date.parse(r.policy.expires_at));
  if(!Number.isSafeInteger(base.expiresAt)||base.expiresAt<=now)return hold('source_expired');
  return {...base,status:'available' as const,reason:'review_needed',preview:{current:n.request.current,target:m.target,allocationMode:r.choice?.choice===null?'preview-policy-preserve-adequate-protein-v1':m.allocationMode,evidence:{windowStart:d.windowStart,windowEndExclusive:d.windowEndExclusive,averageWeightKg:d.averageWeightKg,averageLoggedCaloriesOnObservedDays:d.loggedIntake.averageLoggedCaloriesOnObservedDays,observedDayCount:d.loggedIntake.observedDayCount,weightDays,observedRateKgPerWeek:d.observedRateKgPerWeek,targetRateKgPerWeek:d.targetRateKgPerWeek,estimatedExpenditureKcal:d.estimatedExpenditureKcal,deltaKcal:d.deltaKcal,approximate:true,measuredExpenditure:false}}};
 }catch{return base;}
}
