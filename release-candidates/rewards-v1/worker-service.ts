import {createHash} from 'node:crypto';
import {executeReservedGoogleReward,createGoogleDeferralTransport,type DeferralResponse} from './google-worker.ts';
import {exactGoogleResponse,type GoogleIntent,type GoogleMonthlyPurchase} from './billing.ts';
import {GOOGLE_MONTHLY} from './verified-catalog.ts';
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

type GoogleLineItem={productId:string;expiryTime:string;offerDetails?:{basePlanId?:string};autoRenewingPlan?:{autoRenewEnabled?:boolean};latestSuccessfulOrderId?:string;deferredItemReplacement?:unknown;prepaidPlan?:unknown};
type GoogleV2={kind?:string;etag:string;subscriptionState:string;acknowledgementState?:string;linkedPurchaseToken?:unknown;canceledStateContext?:unknown;lineItems?:GoogleLineItem[];testPurchase?:unknown};
// Returns a narrowly normalized store fact. Token hash must match durable binding
// from authenticated RTDN + exact RevenueCat order, never a user-supplied token.
export function normalizeGoogleForDeferral(raw:GoogleV2,token:string):GoogleMonthlyPurchase|null{
  if(!raw||typeof raw.etag!=='string'||!raw.etag||!Array.isArray(raw.lineItems)||raw.lineItems.length!==1)return null;
  const item=raw.lineItems[0];if(!item.productId||!item.offerDetails?.basePlanId||!item.expiryTime||!Number.isFinite(Date.parse(item.expiryTime))||!token)return null;
  return {lineageHash:sha(token),productId:item.productId,basePlanId:item.offerDetails.basePlanId,expiry:item.expiryTime,
    etag:raw.etag,state:raw.subscriptionState,autoRenew:item.autoRenewingPlan?.autoRenewEnabled===true,lineItemCount:1,testPurchase:raw.testPurchase!=null};
}
const orderPattern=/^GPA\.\d{4}-\d{4}-\d{4}-\d{5}(?:\.\.\d+)?$/;
const hashPattern=/^[a-f0-9]{64}$/;
type GoogleOrder={orderId?:string;state?:string;purchaseToken?:string;total?:{currencyCode?:string;units?:string;nanos?:number};lineItems?:{productId?:string;subscriptionDetails?:{basePlanId?:string}}[];orderHistory?:{refundEvent?:unknown;cancellationEvent?:unknown;partialRefundEvents?:unknown}};
export function verifyGoogleOrderForReward(raw:GoogleOrder,id:string,token:string,intent:GoogleIntent){
  const line=raw?.lineItems;
  const units=raw?.total?.units??'0',nanos=raw?.total?.nanos??0;
  return Boolean(raw&&orderPattern.test(id)&&raw.orderId===id&&raw.state==='PROCESSED'&&raw.purchaseToken===token&&
    /^[A-Z]{3}$/.test(raw.total?.currencyCode??'')&&typeof units==='string'&&/^\d{1,10}$/.test(units)&&
    Number.isInteger(nanos)&&nanos>=0&&nanos<1e9&&(BigInt(units)>0n||nanos>0)&&
    Array.isArray(line)&&line.length===1&&line[0]?.productId===intent.productId&&line[0]?.subscriptionDetails?.basePlanId===intent.basePlanId&&
    raw.orderHistory&&raw.orderHistory.refundEvent==null&&raw.orderHistory.cancellationEvent==null&&
    (raw.orderHistory.partialRefundEvents==null||(Array.isArray(raw.orderHistory.partialRefundEvents)&&raw.orderHistory.partialRefundEvents.length===0)));
}
export async function applyGoogleReward(port:ServiceRpc,intent:GoogleIntent,targetCycleId:string,credentials:{packageName:string;token:string;accessToken:string;fetcher?:typeof fetch},now:number){
  // Caller must still reverify the current owner, erasure state and RevenueCat
  // lineage against the private reservation; no client endpoint is wired here.
  if(credentials.packageName!==GOOGLE_MONTHLY.bundleOrPackage||intent.productId!==GOOGLE_MONTHLY.storeProductId||
     intent.basePlanId!==GOOGLE_MONTHLY.basePlanId||!credentials.token||!credentials.accessToken||sha(credentials.token)!==intent.lineageHash)return 'review';
  const fetcher=credentials.fetcher??fetch;
  const app='https://androidpublisher.googleapis.com/androidpublisher/v3/applications/'+encodeURIComponent(credentials.packageName);
  const base=app+'/purchases/subscriptionsv2/tokens/'+encodeURIComponent(credentials.token);
  const read=async()=>{
    const signal=AbortSignal.timeout(8000);
    const get=async(url:string)=>{
      const response=await fetcher(url,{method:'GET',redirect:'error',signal,headers:{Authorization:'Bearer '+credentials.accessToken}});
      if(!response.ok)throw Error('google_read_failed');
      return await response.json();
    };
    const raw=await get(base) as GoogleV2;
    const observation=normalizeGoogleForDeferral(raw,credentials.token);
    const item=raw?.lineItems?.[0],orderId=item?.latestSuccessfulOrderId;
    if(!observation||raw.kind!=='androidpublisher#subscriptionPurchaseV2'||raw.acknowledgementState!=='ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED'||
       raw.linkedPurchaseToken!=null||raw.canceledStateContext!=null||item?.deferredItemReplacement!=null||item?.prepaidPlan!=null||
       typeof orderId!=='string'||!orderPattern.test(orderId))throw Error('google_purchase_unverified');
    const order=await get(app+'/orders/'+encodeURIComponent(orderId)) as GoogleOrder;
    if(!verifyGoogleOrderForReward(order,orderId,credentials.token,intent))throw Error('google_paid_order_unverified');
    return {...observation,latestOrderHash:sha(orderId)};
  };
  const defer=createGoogleDeferralTransport(credentials);
  const args=(i:GoogleIntent)=>({p_cycle:i.cycleId,p_target:targetCycleId,p_old:i.oldExpiry,p_new:i.newExpiry,p_etag_hash:sha(i.expectedEtag),p_lineage:i.lineageHash});
  const proofHash=(i:GoogleIntent,orderHash:string)=>sha(JSON.stringify({version:1,package:credentials.packageName,product:i.productId,basePlan:i.basePlanId,lineage:i.lineageHash,cycle:i.cycleId,target:targetCycleId,old:Date.parse(i.oldExpiry),next:Date.parse(i.newExpiry),etagHash:sha(i.expectedEtag),orderHash}));
  return executeReservedGoogleReward(intent,{
    read,
    attempt:async i=>{
      const status=await rpc(port,'rewards_worker_google_attempt_v1',args(i)) as {state?:string;orderHash?:string;proofHash?:string}|null;
      if(status?.state==='unreserved'||status?.state==='unknown'||status?.state==='closed')return {state:status.state};
      if((status?.state==='receipt'||status?.state==='confirmed')&&typeof status.orderHash==='string'&&hashPattern.test(status.orderHash)&&typeof status.proofHash==='string'&&status.proofHash===proofHash(i,status.orderHash)){
        return status.state==='confirmed'?{state:'confirmed'}:{state:'receipt',orderHash:status.orderHash,proofHash:status.proofHash};
      }
      return {state:'review'};
    },
    reserve:async(i,orderHash)=>{
      const status=await rpc(port,'rewards_worker_reserve_google_v1',{...args(i),p_order_hash:orderHash});
      return status==='reserved'||status==='already_reserved'||status==='closed'?status:'review';
    },
    defer,
    record:async(i,orderHash,proof:DeferralResponse)=>{
      if(!exactGoogleResponse(i,proof))return false;
      return await rpc(port,'rewards_worker_record_google_v1',{...args(i),p_order_hash:orderHash,p_ref_hash:proofHash(i,orderHash)})===true;
    },
    confirm:async(i,ref)=>await rpc(port,'rewards_worker_confirm_google_v1',{p_cycle:i.cycleId,p_expiry:i.newExpiry,p_ref_hash:ref})===true,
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
