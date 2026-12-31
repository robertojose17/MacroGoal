import {createHash} from 'node:crypto';
import {GOOGLE_MONTHLY as plan,RC_PROJECT} from './verified-catalog.ts';
import {acceptPaidMonthly,type GoogleObservation,type VerifiedReceipt} from './lifecycle.ts';
import {registerPaidMonthly,type ServiceRpc} from './worker-service.ts';

// Accept only an internal authenticated RevenueCat paid event. No client endpoint
// or user-supplied order/token. The authenticated production webhook's persistent
// event/owner provenance and an active pilot membership gate must be wired first.
type Notice={authenticatedWebhook:boolean;event:unknown};
type Credentials={rcReadKey:string;playAccessToken:string;fetcher?:typeof fetch};
type Bound={receipt:VerifiedReceipt;observation:GoogleObservation;token:string};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// RevenueCat event IDs are exact retry keys; allow hex in either case without normalizing.
const eventIdPattern=/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const orderPattern=/^GPA\.\d{4}-\d{4}-\d{4}-\d{5}(?:\.\.\d+)?$/;
const hash=(s:string)=>createHash('sha256').update(s,'utf8').digest('hex');
const object=(v:unknown):Record<string,any>|null=>typeof v==='object'&&v!==null&&!Array.isArray(v)?v as Record<string,any>:null;
const validTime=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0;
const matchTime=(s:unknown,ms:number)=>typeof s==='string'&&Date.parse(s)===ms;
function positiveMoneyMinor(raw:unknown,currency:string):number|null{
 const m=object(raw);if(!m||m.currencyCode!==currency||!/^([A-Z]{3})$/.test(currency))return null;
 // Google Money uses signed units + nanos. Reject negative/fractional minor
 // amounts instead of coercing a rounding discrepancy or zero into paid.
 const units=m.units??'0',nanos=m.nanos??0;
 if(typeof units!=='string'||!/^\d{1,10}$/.test(units)||!Number.isInteger(nanos)||nanos<0||nanos>=1e9)return null;
 let digits:number|undefined;
 try {digits=new Intl.NumberFormat('en',{style:'currency',currency}).resolvedOptions().maximumFractionDigits;}
 catch{return null;}
 if(typeof digits!=='number'||!Number.isInteger(digits)||digits<0||digits>3)return null;
 const scaled=(BigInt(units)*1000000000n+BigInt(nanos));
 const divisor=10n**BigInt(9-digits);
 if(scaled<=0n||scaled%divisor!==0n)return null;
 const minor=Number(scaled/divisor);return Number.isSafeInteger(minor)&&minor>0?minor:null;
}
function preflight(n:Notice,now:number){
 const e=object(n.event);if(n.authenticatedWebhook!==true||!e||e.app_id!==plan.rcAppId||e.product_id!==plan.rcProductId||
   e.store!=='PLAY_STORE'||e.environment!=='PRODUCTION'||!['INITIAL_PURCHASE','RENEWAL'].includes(e.type)||
   typeof e.id!=='string'||!eventIdPattern.test(e.id)||typeof e.app_user_id!=='string'||!uuid.test(e.app_user_id)||
   typeof e.transaction_id!=='string'||!orderPattern.test(e.transaction_id)||
   !validTime(e.purchased_at_ms)||!validTime(e.expiration_at_ms)||!Number.isFinite(now)||
   e.purchased_at_ms>now||e.expiration_at_ms<=now||e.expiration_at_ms-e.purchased_at_ms<27*86400000||
   e.expiration_at_ms-e.purchased_at_ms>32*86400000||typeof e.price_in_purchased_currency!=='number'||
   !Number.isFinite(e.price_in_purchased_currency)||e.price_in_purchased_currency<=0||
   typeof e.currency!=='string'||!/^([A-Z]{3})$/.test(e.currency))return null;
 return e;
}
async function getJson(fetcher:typeof fetch,url:string,secret:string,signal:AbortSignal){
 if(!secret.trim())return null;
 const response=await fetcher(url,{method:'GET',redirect:'error',signal,headers:{Authorization:'Bearer '+secret,Accept:'application/json'}});
 if(!response.ok)return null;
 return object(await response.json());
}
// Exact current RC order ownership, independently processed Play order (which
// includes purchaseToken), then current Play subscription. This can obtain the
// token without replacing RevenueCat's existing RTDN subscription. Token never
// leaves the server-side call or gets logged; ledger receives only its hash.
async function bind(n:Notice,credentials:Credentials,now:number):Promise<Bound|null>{
 const e=preflight(n,now);if(!e)return null;
 const fetcher=credentials.fetcher??fetch,signal=AbortSignal.timeout(8000);
 try{
  const rcUrl=new URL('https://api.revenuecat.com/v2/projects/'+RC_PROJECT+'/subscriptions');
  rcUrl.searchParams.set('store_subscription_identifier',e.transaction_id);
  const rc=await getJson(fetcher,rcUrl.href,credentials.rcReadKey,signal);
  if(!rc||rc.object!=='list'||rc.next_page!=null||!Array.isArray(rc.items)||rc.items.length!==1)return null;
  const s=object(rc.items[0]);
  if(!s||s.object!=='subscription'||s.customer_id!==e.app_user_id||s.original_customer_id!==e.app_user_id||
     s.product_id!==plan.rcCatalogProductId||s.store_subscription_identifier!==e.transaction_id||
     s.store!=='play_store'||s.environment!=='production'||s.ownership!=='purchased'||s.pending_payment!==false||
     s.gives_access!==true||s.status!=='active'||!['will_renew','will_not_renew'].includes(s.auto_renewal_status)||s.pending_changes!=null||
     s.current_period_starts_at!==e.purchased_at_ms||s.current_period_ends_at!==e.expiration_at_ms)return null;
  const base='https://androidpublisher.googleapis.com/androidpublisher/v3/applications/'+encodeURIComponent(plan.bundleOrPackage);
  const order=await getJson(fetcher,base+'/orders/'+encodeURIComponent(e.transaction_id),credentials.playAccessToken,signal);
  if(!order||order.orderId!==e.transaction_id||order.state!=='PROCESSED'||
     typeof order.purchaseToken!=='string'||order.purchaseToken.length<1||order.purchaseToken.length>4096||
     !Array.isArray(order.lineItems)||order.lineItems.length!==1||
     order.orderHistory?.refundEvent!=null||order.orderHistory?.cancellationEvent!=null||
     (order.orderHistory?.partialRefundEvents!=null&&(!Array.isArray(order.orderHistory.partialRefundEvents)||order.orderHistory.partialRefundEvents.length>0)))return null;
  const line=object(order.lineItems[0]),details=object(line?.subscriptionDetails);
  const paidAmountMinor=positiveMoneyMinor(order.total,e.currency);
  if(!line||!details||line.productId!==plan.storeProductId||details.basePlanId!==plan.basePlanId||
     !matchTime(details.servicePeriodStartTime,e.purchased_at_ms)||!matchTime(details.servicePeriodEndTime,e.expiration_at_ms)||
     paidAmountMinor===null||positiveMoneyMinor(line.total,e.currency)!==paidAmountMinor)return null;
  const token=order.purchaseToken;
  const sub=await getJson(fetcher,base+'/purchases/subscriptionsv2/tokens/'+encodeURIComponent(token),credentials.playAccessToken,signal);
  if(!sub||sub.kind!=='androidpublisher#subscriptionPurchaseV2'||sub.testPurchase!=null||sub.linkedPurchaseToken!=null||
     !['SUBSCRIPTION_STATE_ACTIVE','SUBSCRIPTION_STATE_CANCELED'].includes(sub.subscriptionState)||sub.acknowledgementState!=='ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED'||typeof sub.etag!=='string'||!sub.etag||
     !Array.isArray(sub.lineItems)||sub.lineItems.length!==1)return null;
  const currentLine=object(sub.lineItems[0]);if(!currentLine||currentLine.productId!==plan.storeProductId||
     currentLine.offerDetails?.basePlanId!==plan.basePlanId||currentLine.latestSuccessfulOrderId!==e.transaction_id||
     !matchTime(currentLine.expiryTime,e.expiration_at_ms)||
     currentLine.deferredItemReplacement!=null||currentLine.prepaidPlan!=null)return null;
  const cancel=sub.canceledStateContext;
  const userCancel=object(cancel?.userInitiatedCancellation);
  const cancelTime=typeof userCancel?.cancelTime==='string'?Date.parse(userCancel.cancelTime):NaN;
  const optedOut=s.auto_renewal_status==='will_not_renew'&&sub.subscriptionState==='SUBSCRIPTION_STATE_CANCELED'&&
      currentLine.autoRenewingPlan?.autoRenewEnabled===false&&userCancel!==null&&
      Number.isFinite(cancelTime)&&cancelTime>=e.purchased_at_ms&&cancelTime<=now&&
      cancel?.systemInitiatedCancellation==null&&cancel?.developerInitiatedCancellation==null&&cancel?.replacementCancellation==null;
  const renewing=s.auto_renewal_status==='will_renew'&&sub.subscriptionState==='SUBSCRIPTION_STATE_ACTIVE'&&currentLine.autoRenewingPlan?.autoRenewEnabled===true&&cancel==null;
  if(!renewing&&!optedOut)return null;

  const lineageHash=hash(token);
  const receipt:VerifiedReceipt={owner:e.app_user_id,store:'android',rcProductId:plan.rcProductId,storeOrderId:e.transaction_id,
     lineageHash,eventId:e.id,eventType:e.type,environment:'PRODUCTION',paidAmountMinor,currency:e.currency,
     periodStart:new Date(e.purchased_at_ms).toISOString(),periodEnd:new Date(e.expiration_at_ms).toISOString(),
     authenticatedWebhook:true,recipientVerified:true,notRefunded:true};
  const observation:GoogleObservation={kind:'android',retrievedFromPlay:true,tokenHash:lineageHash,packageName:plan.bundleOrPackage,
     latestSuccessfulOrderId:e.transaction_id,storeProductId:plan.storeProductId,basePlanId:plan.basePlanId,lineItemCount:1,
     expiry:currentLine.expiryTime,state:sub.subscriptionState,autoRenew:renewing,userOptedOut:optedOut,testPurchase:false};
  if(!acceptPaidMonthly(plan,receipt,observation,now).ok)return null;
  return {receipt,observation,token};
 } catch{return null;}
}
// Enrollment candidate, not a deployed endpoint: callers must independently
// resolve active nonerasing pilot owner + authoritative timezone before invoking.
// The sole persistent result is the existing private cycle, not the raw token.
export async function enrollGoogleMonthlyOrder(port:ServiceRpc,notice:Notice,credentials:Credentials,timezone:string,now:number){
 const trusted=await bind(notice,credentials,now);
 if(!trusted)return null;
 return registerPaidMonthly(port,plan,trusted.receipt,trusted.observation,timezone,now);
}
// Do not store token in general event rows. A future billing worker may redeem
// a fresh authenticated order lookup in-memory only, after exact approved cycle,
// lineage & target revalidation; no client-facing token retrieval.
