import {planGoogleDeferral,exactGoogleResponse,verifyRecordedGoogleReceipt,type GoogleIntent,type GoogleMonthlyPurchase} from './billing.ts';
export type DeferralResponse={itemExpiryTimeDetails?:{productId:string;expiryTime:string}[]};
export type GoogleAttempt = {state:'unreserved'|'unknown'|'review'|'confirmed'|'closed'} | {state:'receipt';orderHash:string;proofHash:string};
export type GoogleWorkerPort={
  // All attempt state is durable and keyed to the original, exact reservation.
  attempt(intent:GoogleIntent):Promise<GoogleAttempt>;
  read():Promise<GoogleMonthlyPurchase>;
  reserve(intent:GoogleIntent,orderHash:string):Promise<'reserved'|'already_reserved'|'closed'|'review'>;
  defer(body:{deferralContext:{etag:string;deferDuration:string;validateOnly:boolean}}):Promise<DeferralResponse>;
  record(intent:GoogleIntent,orderHash:string,proof:DeferralResponse):Promise<boolean>;
  confirm(intent:GoogleIntent,proofHash:string):Promise<boolean>;
};
const hashPattern=/^[a-f0-9]{64}$/;
// Read-only recovery. A generic webhook or a matching future date cannot produce a receipt.
async function reconcileRecorded(intent:GoogleIntent,attempt:GoogleAttempt,port:GoogleWorkerPort){
  if(attempt.state==='confirmed')return 'confirmed' as const; // previously committed exact receipt
  if(attempt.state!=='receipt')return 'ambiguous' as const;
  if(!hashPattern.test(attempt.orderHash)||!hashPattern.test(attempt.proofHash))return 'ambiguous' as const;
  try{
    const current=await port.read();
    if(!verifyRecordedGoogleReceipt(intent,attempt.orderHash,current))return 'ambiguous' as const;
    return await port.confirm(intent,attempt.proofHash)?'confirmed' as const:'ambiguous' as const;
  }catch{return 'ambiguous' as const;}
}
// Never reapply, even with a fresh ETag. A successful apply response must first be
// committed independently of confirmation. Unknown apply outcomes remain ambiguous.
export async function executeReservedGoogleReward(intent:GoogleIntent,port:GoogleWorkerPort,now:number){
  let attempt:GoogleAttempt;
  try{attempt=await port.attempt(intent);}catch{return 'review' as const;}
  if(attempt.state==='review'||attempt.state==='closed')return attempt.state;
  if(attempt.state!=='unreserved')return reconcileRecorded(intent,attempt,port);
  let before:GoogleMonthlyPurchase;
  try{before=await port.read();}catch{return 'review' as const;}
  const orderHash=before.latestOrderHash;
  if(!orderHash||!hashPattern.test(orderHash))return 'review' as const;
  const plan=planGoogleDeferral(intent,before,now);
  if(plan.outcome!=='ready'||!plan.validation||!plan.apply)return 'review' as const;
  try{
    if(!exactGoogleResponse(intent,await port.defer(plan.validation)))return 'review' as const;
  }catch{return 'review' as const;}
  let locked;
  try{locked=await port.reserve(intent,orderHash);}catch{return 'review' as const;}
  if(locked!=='reserved')return locked==='closed'?'closed' as const:'review' as const;
  try{
    const proof=await port.defer(plan.apply);
    if(!exactGoogleResponse(intent,proof))return 'ambiguous' as const;
    if(!await port.record(intent,orderHash,proof))return 'ambiguous' as const;
    // A lost receipt-write reply may be recovered on restart; absent durable
    // evidence is never re-created from readback or another mutation.
    return reconcileRecorded(intent,await port.attempt(intent),port);
  }catch{return 'ambiguous' as const;}
}

// Authenticated provider transport, not connected to an environment here.
// Token must come from verified provider/RevenueCat reconciliation; never from owner RPC.
export function createGoogleDeferralTransport({packageName,token,accessToken,fetcher=fetch}:{
  packageName:string;token:string;accessToken:string;fetcher?:typeof fetch;
}){
  if(!/^[A-Za-z0-9._]+$/.test(packageName)||!token||!accessToken)throw Error('provider_credentials_unavailable');
  const url='https://androidpublisher.googleapis.com/androidpublisher/v3/applications/'+encodeURIComponent(packageName)+'/purchases/subscriptionsv2/tokens/'+encodeURIComponent(token)+':defer';
  return async (body:{deferralContext:{etag:string;deferDuration:string;validateOnly:boolean}}):Promise<DeferralResponse>=>{
    const result=await fetcher(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),headers:{Authorization:'Bearer '+accessToken,'Content-Type':'application/json'},body:JSON.stringify(body)});
    if(!result.ok)throw Error('provider_deferral_http_'+result.status);
    return await result.json() as DeferralResponse;
  };
}
