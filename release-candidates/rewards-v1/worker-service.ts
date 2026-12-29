import {createHash} from 'node:crypto';
import {executeReservedGoogleReward,createGoogleDeferralTransport,type DeferralResponse} from './google-worker.ts';
import type {GoogleIntent,GoogleMonthlyPurchase} from './billing.ts';
import {acceptPaidMonthly,acceptEarnedFreePeriod,type MonthlyPlan,type VerifiedReceipt,type GoogleObservation,type AppleObservation,type ConfirmedAwardPeriod,type CurrentStoreEvidence,classifyAppleRollover,type AppleRolloverEvidence,type AppleRetiredReservation} from './lifecycle.ts';

export type ServiceRpc = {rpc:(name:string,args:Record<string,unknown>)=>PromiseLike<{data:unknown;error:unknown}>};
const sha=(s:string)=>createHash('sha256').update(s,'utf8').digest('hex');
async function rpc(port:ServiceRpc,fn:string,args:Record<string,unknown>){
  const response=await port.rpc(fn,args);if(response.error)throw Error('rewards_worker_rpc_failed');return response.data;
}
// Only a service-role client and independently verified provider facts may enter.
export async function registerPaidMonthly(port:ServiceRpc,plan:MonthlyPlan,receipt:VerifiedReceipt,verified:GoogleObservation|AppleObservation,timezone:string,now:number){
  const result=acceptPaidMonthly(plan,receipt,verified,now);
  if(!result.ok)return null;
  const v=result.value;
  return await rpc(port,v.renewalOptedOutAtEnrollment?'rewards_worker_begin_opted_out_v1':'rewards_worker_begin_v1',{p_owner:v.owner,p_store:v.store,p_product:v.productId,p_lineage:v.lineageHash,p_proof:v.proofId,p_start:v.startsAt,p_end:v.endsAt,p_timezone:timezone,p_kind:v.kind,p_source_reward:null});
}
export async function registerFreeMonthly(port:ServiceRpc,award:ConfirmedAwardPeriod,verified:CurrentStoreEvidence,timezone:string,now:number){
  const result=acceptEarnedFreePeriod(award,verified,now);
  if(!result.ok)return null;
  const v=result.value;
  return await rpc(port,'rewards_worker_begin_v1',{p_owner:v.owner,p_store:v.store,p_product:v.productId,p_lineage:v.lineageHash,p_proof:v.proofId,p_start:v.startsAt,p_end:v.endsAt,p_timezone:timezone,p_kind:v.kind,p_source_reward:v.sourceRewardCycleId});
}
export const tickRewards = (port:ServiceRpc,max=50)=>rpc(port,'rewards_worker_tick_v1',{p_limit:Math.min(100,Math.max(1,max))});

type GoogleLineItem={productId:string;expiryTime:string;offerDetails?:{basePlanId?:string};autoRenewingPlan?:{autoRenewEnabled?:boolean};latestSuccessfulOrderId?:string};
type GoogleV2={etag:string;subscriptionState:string;lineItems?:GoogleLineItem[];testPurchase?:unknown};
// Returns a narrowly normalized store fact. Token hash must match durable binding
// from authenticated RTDN + exact RevenueCat order, never a user-supplied token.
export function normalizeGoogleForDeferral(raw:GoogleV2,token:string):GoogleMonthlyPurchase|null{
  if(!raw||typeof raw.etag!=='string'||!raw.etag||!Array.isArray(raw.lineItems)||raw.lineItems.length!==1)return null;
  const item=raw.lineItems[0];if(!item.productId||!item.offerDetails?.basePlanId||!item.expiryTime||!Number.isFinite(Date.parse(item.expiryTime))||!token)return null;
  return {lineageHash:sha(token),productId:item.productId,basePlanId:item.offerDetails.basePlanId,expiry:item.expiryTime,
    etag:raw.etag,state:raw.subscriptionState,autoRenew:item.autoRenewingPlan?.autoRenewEnabled===true,lineItemCount:1,testPurchase:raw.testPurchase!=null};
}
export async function applyGoogleReward(port:ServiceRpc,intent:GoogleIntent,targetCycleId:string,credentials:{packageName:string;token:string;accessToken:string;fetcher?:typeof fetch},now:number){
  const fetcher=credentials.fetcher??fetch;
  if(sha(credentials.token)!==intent.lineageHash)return 'review';
  const base='https://androidpublisher.googleapis.com/androidpublisher/v3/applications/'+encodeURIComponent(credentials.packageName)+'/purchases/subscriptionsv2/tokens/'+encodeURIComponent(credentials.token);
  const read=async()=>{
    const response=await fetcher(base,{method:'GET',headers:{Authorization:'Bearer '+credentials.accessToken}});
    if(!response.ok)throw Error('google_read_failed');
    const observation=normalizeGoogleForDeferral(await response.json() as GoogleV2,credentials.token);
    if(!observation)throw Error('google_purchase_unverified');return observation;
  };
  const defer=createGoogleDeferralTransport(credentials);
  return executeReservedGoogleReward(intent,{
    read,
    reserve:async i=>{
      const status=await rpc(port,'rewards_worker_reserve_google_v1',{p_cycle:i.cycleId,p_target:targetCycleId,p_old:i.oldExpiry,p_new:i.newExpiry,p_etag_hash:sha(i.expectedEtag)});
      return status==='reserved'||status==='already_reserved'||status==='closed'?status:'review';
    },
    defer,
    confirm:async(i,proof:DeferralResponse)=>await rpc(port,'rewards_worker_confirm_google_v1',{p_cycle:i.cycleId,p_expiry:i.newExpiry,p_ref_hash:sha(JSON.stringify({lineage:i.lineageHash,cycle:i.cycleId,target:targetCycleId,old:i.oldExpiry,next:i.newExpiry,proof}))})===true,
  },now);
}

// No live ingestion in this candidate: caller must supply independently verified
// Apple history and signed renewal terms for a paid renewal already registered.
export async function retargetAppleReward(port:ServiceRpc,reservation:AppleRetiredReservation,targetCycleId:string,
  nextExpiry:string,plan:MonthlyPlan,receipt:VerifiedReceipt,apple:AppleObservation,evidence:AppleRolloverEvidence,now:number){
  const result=classifyAppleRollover(reservation,plan,receipt,apple,evidence,now);
  if(result!=='safe_to_retarget')return result;
  return rpc(port,'rewards_worker_retarget_apple_v1',{p_cycle:reservation.cycleId,p_retired:reservation.targetCycleId,
    p_target:targetCycleId,p_paid_proof:receipt.eventId,p_observed:evidence.observedAt,p_evidence_hash:evidence.evidenceHash,
    p_no_scheduled:true,p_no_applied:true,p_new:nextExpiry});
}
