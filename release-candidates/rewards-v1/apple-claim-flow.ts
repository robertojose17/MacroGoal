// Adapter contract for an authenticated iOS claim. Candidate only: the Swift bridge
// and server-issued claim endpoints must be compiled and verified before exposure.
export interface AppleClaimLease {
  attemptId:string; owner:string; cycleId:string; productId:string; offerId:string; keyIdentifier:string;
  nonce:string; signature:string; timestamp:number; appAccountToken:string; originalTransactionId:string; expiresAt:string;
}
type PurchaseOutcome={state:'cancelled'|'pending'}|{state:'submitted';jws:string;transactionId:string};
export interface AppleClaimPort {
  isCurrentOwner():Promise<boolean>;
  issue():Promise<AppleClaimLease|null>;
  redeem(lease:AppleClaimLease):Promise<PurchaseOutcome>;
  submit(lease:AppleClaimLease,outcome:Extract<PurchaseOutcome,{state:'submitted'}>):Promise<{verified:boolean;receiptSyncPermitted:boolean}>;
  syncRevenueCat():Promise<void>;
}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export async function runAppleClaim(owner:string,cycleId:string,port:AppleClaimPort,clock:()=>number=Date.now) {
  const current=async()=>await port.isCurrentOwner();
  if(!await current())return 'account_changed' as const;
  let lease:AppleClaimLease|null;
  try{lease=await port.issue();}catch{return 'review' as const;}
  if(!await current())return 'account_changed' as const;
  if(!lease||lease.owner!==owner||lease.cycleId!==cycleId||lease.productId!=='Monthly_MG'||lease.appAccountToken!==owner||
     !uuid.test(lease.nonce)||!uuid.test(lease.attemptId)||!lease.offerId||!lease.keyIdentifier||!lease.signature||
     !/^\d+$/.test(lease.originalTransactionId)||!Number.isFinite(Date.parse(lease.expiresAt))||
     Date.parse(lease.expiresAt)<=clock()||!Number.isSafeInteger(lease.timestamp))return 'review' as const;
  let outcome:PurchaseOutcome;
  try{outcome=await port.redeem(lease);}catch{return 'review' as const;}
  if(!await current())return 'account_changed' as const;
  if(outcome.state!=='submitted')return outcome.state;
  // Exact JWS is posted to backend for independent verification; no customer status
  // receives confirmation from client-side success or syncing alone.
  if(!outcome.jws||!/^\d+$/.test(outcome.transactionId))return 'review' as const;
  try{
    const verified=await port.submit(lease,outcome);
    if(!await current())return 'account_changed' as const;
    if(!verified.verified)return 'review' as const;
    // Backend permits SDK sync only after it prevents attribution to another owner.
    if(verified.receiptSyncPermitted){await port.syncRevenueCat();if(!await current())return 'account_changed' as const;}
    return 'awaiting_store_confirmation' as const;
  }catch{return 'review' as const;}
}
