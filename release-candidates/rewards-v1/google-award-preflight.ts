// Source-only first-stage Google award fulfillment preflight.
// No mutation endpoints, token output, store writes, scheduler or live activation.
// The bounded service-only selector provides an immutable, vetted receipt binding.
// Before any future deferral the caller must recheck the owner's erasure and the
// same exact intent in a private reservation; this read-only pass is not a grant.
import {createHash} from 'node:crypto';
import {GOOGLE_MONTHLY as plan,RC_PROJECT} from './verified-catalog.ts';
import {normalizeGoogleForDeferral,verifyGoogleOrderForReward,type ServiceRpc} from './worker-service.ts';
import {planGoogleDeferral,type GoogleIntent,type GoogleMonthlyPurchase} from './billing.ts';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const hashPattern=/^[a-f0-9]{64}$/;
const orderPattern=/^GPA\.\d{4}-\d{4}-\d{4}-\d{5}(?:\.\.\d+)?$/;
const hash=(s:string)=>createHash('sha256').update(s,'utf8').digest('hex');
const day=86400000;
type Base={
 awardCycleId:string;targetCycleId:string;owner:string;lineageHash:string;targetStart:string;billingAt:string;
 periodKind:'paid'|'free';orderId:string;paidStart:string;paidEnd:string;
};
export type AwardPreflightBinding=Base&({mode:'earned';oldExpiry:null;newExpiry:null;originalEtagHash:null;orderHash:null;proofHash:null}
 |{mode:'receipt';oldExpiry:string;newExpiry:string;originalEtagHash:string;orderHash:string;proofHash:string});
type Preflight='ready'|'verified_receipt'|'pending';
// Private in-memory observation for service worker only; never returned to clients.
export type AwardObservation={binding:AwardPreflightBinding;token:string;intent:GoogleIntent;live:GoogleMonthlyPurchase};
const date=(x:unknown)=>typeof x==='string'?Date.parse(x):NaN;
function parseBinding(raw:unknown,now:number):AwardPreflightBinding|null {
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||!Number.isFinite(now))return null;
 const b=raw as Record<string,unknown>;
 if(typeof b.awardCycleId!=='string'||!uuid.test(b.awardCycleId)||typeof b.targetCycleId!=='string'||!uuid.test(b.targetCycleId)
  ||typeof b.owner!=='string'||!uuid.test(b.owner)||typeof b.lineageHash!=='string'||!hashPattern.test(b.lineageHash)
  ||typeof b.orderId!=='string'||!orderPattern.test(b.orderId)||!['paid','free'].includes(String(b.periodKind)))return null;
 const start=date(b.targetStart),billing=date(b.billingAt),ps=date(b.paidStart),pe=date(b.paidEnd);
 if(![start,billing,ps,pe].every(Number.isFinite)||start>now||billing<=start||
  billing-start<27*day||billing-start>32*day||pe-ps<27*day||pe-ps>32*day)return null;
 if(b.periodKind==='paid'&&(ps!==start||pe!==billing)||b.periodKind==='free'&&pe>start)return null;
 if(b.mode==='earned'){
  if(billing<=now||[b.oldExpiry,b.newExpiry,b.originalEtagHash,b.orderHash,b.proofHash].some(v=>v!==null))return null;
 }else if(b.mode==='receipt'){
  if(date(b.oldExpiry)!==billing||!Number.isFinite(date(b.newExpiry))||date(b.newExpiry)<=now
   ||date(b.newExpiry)-billing<28*day-7200000||date(b.newExpiry)-billing>31*day+7200000
   ||typeof b.originalEtagHash!=='string'||!hashPattern.test(b.originalEtagHash)
   ||typeof b.orderHash!=='string'||!hashPattern.test(b.orderHash)||b.orderHash!==hash(b.orderId)
   ||typeof b.proofHash!=='string'||!hashPattern.test(b.proofHash))return null;
 }else return null;
 return b as AwardPreflightBinding;
}
// One calendar month from the actual billing instant. Clamp short months, and
// preserve UTC time/milliseconds. Real store validateOnly must confirm the
// intended resulting expiry before a live extension can ever be attempted.
export function nextGoogleBillingMonth(iso:string):string|null{
 const prev=new Date(iso);if(!Number.isFinite(prev.getTime()))return null;
 const next=new Date(prev);
 const wanted=prev.getUTCDate();next.setUTCDate(1);next.setUTCMonth(next.getUTCMonth()+1);
 const max=new Date(Date.UTC(next.getUTCFullYear(),next.getUTCMonth()+1,0)).getUTCDate();
 next.setUTCDate(Math.min(wanted,max));
 return next.toISOString();
}
// Same canonical proof as the durable apply adapter, using stored hash only.
// No need to recover the raw original ETag after a successful Google mutation.
export function googleAwardResponseHash(b:AwardPreflightBinding,etagHash:string,newExpiry:string){
 return hash(JSON.stringify({version:1,package:plan.bundleOrPackage,product:plan.storeProductId,basePlan:plan.basePlanId,
 lineage:b.lineageHash,cycle:b.awardCycleId,target:b.targetCycleId,old:date(b.billingAt),next:date(newExpiry),etagHash,orderHash:hash(b.orderId)}));
}
type Credentials={rcReadKey:string;playAccessToken:string;fetcher?:typeof fetch};
async function getJson(fetcher:typeof fetch,url:string,secret:string,signal:AbortSignal):Promise<any|null>{
 if(!secret.trim())return null;
 const response=await fetcher(url,{method:'GET',redirect:'error',signal,headers:{Authorization:'Bearer '+secret,Accept:'application/json'}});
 if(!response.ok)return null;
 const raw=await response.json();
 return raw&&typeof raw==='object'&&!Array.isArray(raw)?raw:null;
}
// Independently re-read current RevenueCat owner and exact paid order, then
// Google current subscription. A generic extension event/date alone is never
// sufficient. Nothing mutable, no secret or provider data is returned.
export async function preflightGoogleAward(raw:unknown,credentials:Credentials,now:number,onVerified?:(v:AwardObservation)=>void):Promise<Preflight>{
 const b=parseBinding(raw,now);if(!b||typeof credentials.rcReadKey!=='string'||typeof credentials.playAccessToken!=='string'
  ||!credentials.rcReadKey.trim()||!credentials.playAccessToken.trim())return 'pending';
 const expectedExpiry=b.mode==='receipt'?b.newExpiry:b.billingAt;
 const next=b.mode==='receipt'?b.newExpiry:nextGoogleBillingMonth(b.billingAt);
 if(!next)return 'pending';
 const fetcher=credentials.fetcher??fetch,signal=AbortSignal.timeout(8000);
 try{
  const rcUrl=new URL('https://api.revenuecat.com/v2/projects/'+RC_PROJECT+'/subscriptions');
  rcUrl.searchParams.set('store_subscription_identifier',b.orderId);
  const rc=await getJson(fetcher,rcUrl.href,credentials.rcReadKey,signal);
  if(!rc||rc.object!=='list'||rc.next_page!=null||!Array.isArray(rc.items)||rc.items.length!==1)return 'pending';
  const s=rc.items[0];
  if(!s||s.object!=='subscription'||s.customer_id!==b.owner||s.original_customer_id!==b.owner||
    s.product_id!==plan.rcCatalogProductId||s.store_subscription_identifier!==b.orderId||s.store!=='play_store'||
    s.environment!=='production'||s.ownership!=='purchased'||s.pending_payment!==false||s.gives_access!==true||
    s.status!=='active'||s.auto_renewal_status!=='will_renew'||s.pending_changes!=null||
    !Number.isSafeInteger(s.current_period_starts_at)||s.current_period_starts_at>(b.mode==='receipt'&&now>=date(b.billingAt)?date(b.billingAt):date(b.targetStart))||
    s.current_period_ends_at!==date(expectedExpiry))return 'pending';
  if(b.periodKind==='paid'&&s.current_period_starts_at!==date(b.targetStart)&&!(b.mode==='receipt'&&now>=date(b.billingAt)&&s.current_period_starts_at===date(b.billingAt)))return 'pending';
  const app='https://androidpublisher.googleapis.com/androidpublisher/v3/applications/'+encodeURIComponent(plan.bundleOrPackage);
  const order=await getJson(fetcher,app+'/orders/'+encodeURIComponent(b.orderId),credentials.playAccessToken,signal);
  const token=order?.purchaseToken;
  if(typeof token!=='string'||token.length<1||token.length>4096||hash(token)!==b.lineageHash)return 'pending';
  const detail=order?.lineItems?.[0]?.subscriptionDetails;
  if(date(detail?.servicePeriodStartTime)!==date(b.paidStart)||date(detail?.servicePeriodEndTime)!==date(b.paidEnd))return 'pending';
  const play=await getJson(fetcher,app+'/purchases/subscriptionsv2/tokens/'+encodeURIComponent(token),credentials.playAccessToken,signal);
  const item=play?.lineItems?.[0];
  const live=normalizeGoogleForDeferral(play,token);
  if(!live||play.kind!=='androidpublisher#subscriptionPurchaseV2'||play.acknowledgementState!=='ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED'
   ||play.linkedPurchaseToken!=null||play.canceledStateContext!=null||item?.deferredItemReplacement!=null||item?.prepaidPlan!=null
   ||item?.latestSuccessfulOrderId!==b.orderId||live.testPurchase||live.state!=='SUBSCRIPTION_STATE_ACTIVE'||!live.autoRenew
   ||live.lineageHash!==b.lineageHash||live.productId!==plan.storeProductId||live.basePlanId!==plan.basePlanId||
   live.lineItemCount!==1||date(live.expiry)!==date(expectedExpiry))return 'pending';
  const intent:GoogleIntent={cycleId:b.awardCycleId,lineageHash:b.lineageHash,productId:plan.storeProductId,
   basePlanId:plan.basePlanId!,oldExpiry:b.billingAt,newExpiry:next,expectedEtag:live.etag};
  if(!verifyGoogleOrderForReward(order,b.orderId,token,intent))return 'pending';
  if(b.mode==='receipt'){
   // Do not reapply; validate the persisted exact provider response and readback.
   if(b.originalEtagHash===hash(live.etag)||googleAwardResponseHash(b,b.originalEtagHash,next)!==b.proofHash)return 'pending';
   onVerified?.({binding:b,token,intent,live});return 'verified_receipt';
  }
  // Pure planning only. Never invokes even validateOnly here.
  if(planGoogleDeferral(intent,{...live,latestOrderHash:hash(b.orderId)},now).outcome!=='ready')return 'pending';
  onVerified?.({binding:b,token,intent,live});return 'ready';
 }catch{return 'pending';}
}
type Summary={state:'disabled'|'closed'|'idle'|'checked'|'unavailable';candidates:number;ready:number;verifiedReceipts:number;pending:number;unknown:number};
const blank=(state:Summary['state']):Summary=>({state,candidates:0,ready:0,verifiedReceipts:0,pending:0,unknown:0});
// Bounded no-op unless explicitly enabled. No OAuth acquisition when idle,
// and read-only provider preflight is never confused with an applied award.
export async function runGoogleAwardPreflight(port:ServiceRpc,enabled:boolean,creds:{rcReadKey:string;readToken:()=>Promise<string|null>;fetcher?:typeof fetch},now=Date.now):Promise<Summary>{
 if(enabled!==true)return blank('disabled');
 try{
  const q=await port.rpc('rewards_due_google_award_preflight_v1',{p_limit:3});
  if(q.error||!q.data||typeof q.data!=='object')return blank('unavailable');
  const v=q.data as {state?:unknown;candidates?:unknown;unknown?:unknown};
  if(!Array.isArray(v.candidates)||v.candidates.length>3||typeof v.unknown!=='number'||!Number.isSafeInteger(v.unknown)||v.unknown<0)return blank('unavailable');
  if(v.state==='closed'&&!v.candidates.length&&v.unknown===0)return blank('closed');
  if(v.state!=='ready')return blank('unavailable');
  if(!v.candidates.length)return {...blank('idle'),unknown:v.unknown};
  const bindings=v.candidates.map(b=>parseBinding(b,now()));
  if(bindings.some(b=>b===null)||new Set(bindings.map(b=>b?.awardCycleId)).size!==bindings.length||
   new Set(bindings.map(b=>b?.owner)).size!==bindings.length)return blank('unavailable');
  if(!creds.rcReadKey?.trim())return blank('unavailable');
  const token=await creds.readToken();if(!token)return blank('unavailable');
  const summary:Summary={...blank('checked'),unknown:v.unknown,candidates:bindings.length};
  for(const b of bindings){
   const status=await preflightGoogleAward(b,{rcReadKey:creds.rcReadKey,playAccessToken:token,fetcher:creds.fetcher},now());
   if(status==='ready')summary.ready++;else if(status==='verified_receipt')summary.verifiedReceipts++;else summary.pending++;
  }
  return summary;
 }catch{return blank('unavailable');}
}
