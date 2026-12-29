import {planGoogleDeferral,confirmGoogleDeferral,type GoogleIntent,type GoogleMonthlyPurchase} from './billing.ts';
export type DeferralResponse={itemExpiryTimeDetails?:{productId:string;expiryTime:string}[]};
export type GoogleWorkerPort={
  // Read from Google using a server-held verified token bound to this lineage.
  read():Promise<GoogleMonthlyPurchase>;
  reserve(intent:GoogleIntent):Promise<'reserved'|'already_reserved'|'closed'|'review'>;
  defer(body:{deferralContext:{etag:string;deferDuration:string;validateOnly:boolean}}):Promise<DeferralResponse>;
  confirm(intent:GoogleIntent,proof:DeferralResponse):Promise<boolean>;
};
// No retries or fresh ETags in this side-effect path. A failed/ambiguous attempt
// requires a separate reconciliation path. No callback may trust client data.
export async function executeReservedGoogleReward(intent:GoogleIntent,port:GoogleWorkerPort,now:number){
  let before:GoogleMonthlyPurchase;
  try { before=await port.read(); } catch { return 'review' as const; }
  const plan=planGoogleDeferral(intent,before,now);
  if(plan.outcome!=='ready'||!plan.validation||!plan.apply)return 'review' as const;
  try {
    const validation=await port.defer(plan.validation);
    // Dry-run expected result must identify the exact item and future expiry.
    const item=validation?.itemExpiryTimeDetails;
    if(item?.length!==1||item[0].productId!==intent.productId||Date.parse(item[0].expiryTime)!==Date.parse(intent.newExpiry))return 'review' as const;
  }catch{return 'review' as const;}
  let locked;
  try {locked=await port.reserve(intent);}catch{return 'review' as const;}
  if(locked!=='reserved')return locked==='closed'?'closed' as const:'review' as const;
  let proof:DeferralResponse;
  try{proof=await port.defer(plan.apply);}
  catch{
    // A provider timeout might be a completed mutation, not a failed call.
    try{await port.read();}catch{/* keep the reservation for later reconciliation */}
    return 'ambiguous' as const;
  }
  try{
    const current=await port.read();
    if(!confirmGoogleDeferral(intent,proof,current))return 'ambiguous' as const;
    return await port.confirm(intent,proof)?'confirmed' as const:'ambiguous' as const;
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
    const result=await fetcher(url,{method:'POST',headers:{Authorization:'Bearer '+accessToken,'Content-Type':'application/json'},body:JSON.stringify(body)});
    if(!result.ok)throw Error('provider_deferral_http_'+result.status);
    return await result.json() as DeferralResponse;
  };
}
