// Provider observations are created only by the backend after verified provider
// requests and authenticated RevenueCat webhook reconciliation. Never decode or
// trust a client-supplied transaction payload in this module.
export type MonthlyPlan = {store:'ios'|'android'; rcProductId:string; storeProductId:string; basePlanId?:string; bundleOrPackage:string};
export type VerifiedReceipt = {
  owner:string; store:'ios'|'android'; rcProductId:string; storeOrderId:string;
  lineageHash:string; eventId:string; eventType:'INITIAL_PURCHASE'|'RENEWAL'|'PRODUCT_CHANGE';
  environment:'PRODUCTION'|'SANDBOX'; paidAmountMinor:number; currency:string;
  periodStart:string; periodEnd:string;
  authenticatedWebhook:boolean; recipientVerified:boolean; notRefunded:boolean;
};
export type GoogleObservation = {
  kind:'android'; retrievedFromPlay:boolean; tokenHash:string; packageName:string; latestSuccessfulOrderId:string;
  storeProductId:string; basePlanId:string; lineItemCount:number;
  expiry:string; state:string; autoRenew:boolean; testPurchase:boolean; userOptedOut?:boolean;
};
export type AppleObservation = {
  kind:'ios'; verifiedJws:boolean; bundleId:string; productId:string; transactionId:string;
  lineageHash:string; appAccountToken:string; expiry:string; environment:string;
  ownershipType:string; priceMinor:number; currency:string; revoked:boolean;
  renewalVerified:boolean; autoRenew:boolean;
};
export type VerifiedPaidPeriod = {
  owner:string;store:'ios'|'android';productId:string;lineageHash:string;proofId:string;
  startsAt:string;endsAt:string;kind:'paid';sourceRewardCycleId:null;renewalOptedOutAtEnrollment?:boolean;
};
type Pass<T> = {ok:true;value:T};
type Stop = {ok:false;reason:string};
const fail=(reason:string):Stop=>({ok:false,reason});
const hash=/^[a-f0-9]{64}$/;const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const day=86400000;
function period(start:string,end:string,now:number) {
  const a=Date.parse(start),b=Date.parse(end);
  return Number.isFinite(now)&&Number.isFinite(a)&&Number.isFinite(b)&&a<=now&&now<b&&b-a>=27*day&&b-a<=32*day;
}
export function acceptPaidMonthly(plan:MonthlyPlan,receipt:VerifiedReceipt,store:GoogleObservation|AppleObservation,now:number):Pass<VerifiedPaidPeriod>|Stop{
  if(!receipt.authenticatedWebhook||!receipt.recipientVerified||!receipt.notRefunded||receipt.environment!=='PRODUCTION'||
     !receipt.eventId||!receipt.storeOrderId||!uuid.test(receipt.owner)||!hash.test(receipt.lineageHash)||
     !Number.isSafeInteger(receipt.paidAmountMinor)||receipt.paidAmountMinor<=0||!/^([A-Z]{3})$/.test(receipt.currency)||
     !['INITIAL_PURCHASE','RENEWAL','PRODUCT_CHANGE'].includes(receipt.eventType))return fail('receipt_unverified');
  if(plan.store!==receipt.store||store.kind!==receipt.store||plan.rcProductId!==receipt.rcProductId)return fail('wrong_plan');
  if(!period(receipt.periodStart,receipt.periodEnd,now)||Date.parse(store.expiry)!==Date.parse(receipt.periodEnd))return fail('period_mismatch');
  if(store.kind==='android'){
    const active=store.state==='SUBSCRIPTION_STATE_ACTIVE'&&store.autoRenew===true;
    const optedOut=store.state==='SUBSCRIPTION_STATE_CANCELED'&&store.autoRenew===false&&store.userOptedOut===true;
    if(!plan.basePlanId||!store.retrievedFromPlay||store.testPurchase||store.packageName!==plan.bundleOrPackage||
       store.storeProductId!==plan.storeProductId||store.basePlanId!==plan.basePlanId||store.lineItemCount!==1||
       store.latestSuccessfulOrderId!==receipt.storeOrderId||store.tokenHash!==receipt.lineageHash||
       (!active&&!optedOut))return fail('google_purchase_unverified');
  }else{
    if(!store.verifiedJws||!store.renewalVerified||store.revoked||!store.autoRenew||store.environment!=='Production'||
       store.bundleId!==plan.bundleOrPackage||store.productId!==plan.storeProductId||store.transactionId!==receipt.storeOrderId||
       store.lineageHash!==receipt.lineageHash||store.appAccountToken.toLowerCase()!==receipt.owner||
       store.ownershipType!=='PURCHASED'||store.priceMinor!==receipt.paidAmountMinor||store.currency!==receipt.currency)return fail('apple_purchase_unverified');
  }
  return {ok:true,value:{owner:receipt.owner,store:receipt.store,productId:receipt.rcProductId,lineageHash:receipt.lineageHash,
    proofId:receipt.eventId,startsAt:receipt.periodStart,endsAt:receipt.periodEnd,kind:'paid',sourceRewardCycleId:null,...(store.kind==='android'&&store.userOptedOut===true&&store.autoRenew===false?{renewalOptedOutAtEnrollment:true}:{})}};
}

export type ConfirmedAwardPeriod={owner:string;store:'ios'|'android';productId:string;lineageHash:string;
  cycleId:string;targetCycleId:string;oldExpiry:string;newExpiry:string;confirmationRefHash:string;state:'confirmed'};
export type CurrentStoreEvidence={verified:boolean;production:boolean;active:boolean;autoRenew:boolean;lineageHash:string;
  productId:string;owner:string;expiry:string;store:'ios'|'android';noRefundOrRevocation:boolean};
// Google deferral has no zero-dollar order. Apple has signed zero purchase/renewal.
// Both require a confirmed existing award and independently verified current store
// entitlement; a raw SUBSCRIPTION_EXTENDED webhook alone is not accepted.
export function acceptEarnedFreePeriod(award:ConfirmedAwardPeriod,live:CurrentStoreEvidence,now:number):
  Pass<Omit<VerifiedPaidPeriod,'kind'|'sourceRewardCycleId'>&{kind:'free';sourceRewardCycleId:string}>|Stop{
  if(award.state!=='confirmed'||!hash.test(award.confirmationRefHash)||!uuid.test(award.owner)||!hash.test(award.lineageHash)||
     !period(award.oldExpiry,award.newExpiry,now)||!award.cycleId||!award.targetCycleId)return fail('reward_unconfirmed');
  if(!live.verified||!live.production||!live.active||!live.autoRenew||!live.noRefundOrRevocation||live.owner!==award.owner||
     live.store!==award.store||live.productId!==award.productId||live.lineageHash!==award.lineageHash||
     Date.parse(live.expiry)!==Date.parse(award.newExpiry))return fail('free_period_unverified');
  return {ok:true,value:{owner:award.owner,store:award.store,productId:award.productId,lineageHash:award.lineageHash,
    proofId:award.confirmationRefHash,startsAt:award.oldExpiry,endsAt:award.newExpiry,kind:'free',sourceRewardCycleId:award.cycleId}};
}

// Normalized exclusively by trusted Apple Server API verifier (signed transaction
// AND signed renewal terms AND complete history, including revoked/refunded items).
// A scheduled zero-price renewal is NOT an applied/realized reward.
export type AppleRolloverEvidence = {
  verifiedTransactionHistory:boolean; completeTransactionHistory:boolean;
  signedRenewalVerified:boolean; observedAt:string; evidenceHash:string;
  owner:string; productId:string; lineageHash:string; environment:'Production'|'Sandbox';
  offerIdentifier:string|null; renewalPriceMinor:number|null;
  appliedRewardInHistory:boolean; paidTransactionId:string;
};
export type AppleRetiredReservation = {cycleId:string;targetCycleId:string;owner:string;productId:string;lineageHash:string;
  expectedOldExpiry:string;expectedNewExpiry:string;offerId:string};
export function classifyAppleRollover(reservation:AppleRetiredReservation,plan:MonthlyPlan,receipt:VerifiedReceipt,
  apple:AppleObservation,evidence:AppleRolloverEvidence,now:number):'safe_to_retarget'|'scheduled'|'applied'|'review'{
  const paid=acceptPaidMonthly(plan,receipt,apple,now);
  const observed=Date.parse(evidence.observedAt);
  if(!paid.ok||receipt.eventType!=='RENEWAL'||plan.store!=='ios'||!reservation.offerId||
    !evidence.verifiedTransactionHistory||!evidence.completeTransactionHistory||!evidence.signedRenewalVerified||
    evidence.environment!=='Production'||!hash.test(evidence.evidenceHash)||!Number.isFinite(observed)||
    observed>now||observed<now-300000||observed<Date.parse(receipt.periodStart)||
    reservation.owner!==receipt.owner||reservation.productId!==receipt.rcProductId||reservation.lineageHash!==receipt.lineageHash||
    evidence.owner!==reservation.owner||evidence.productId!==reservation.productId||evidence.lineageHash!==reservation.lineageHash||
    evidence.paidTransactionId!==receipt.storeOrderId||Date.parse(receipt.periodStart)!==Date.parse(reservation.expectedOldExpiry))return 'review';
  if(evidence.appliedRewardInHistory===true)return 'applied';
  if(evidence.appliedRewardInHistory!==false)return 'review';
  if(evidence.offerIdentifier===reservation.offerId && evidence.renewalPriceMinor===0)return 'scheduled';
  // No verified offer data or a competing scheduled discount must fail closed.
  if(evidence.offerIdentifier!==null||typeof evidence.renewalPriceMinor!=='number'||
    !Number.isSafeInteger(evidence.renewalPriceMinor)||evidence.renewalPriceMinor<=0)return 'review';
  return 'safe_to_retarget';
}
