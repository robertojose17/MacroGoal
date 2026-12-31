// Pure provider preflight/reconciliation contract. No network or secrets.
// A trusted store reader and durable per-cycle intent reservation must call this.
// Google API uses exact ETag and a duration, not a new date.
export type GoogleMonthlyPurchase = {
  lineageHash: string; productId: string; basePlanId: string; expiry: string;
  etag: string; state: string; autoRenew: boolean; lineItemCount: number;
  testPurchase: boolean;
  latestOrderHash?:string; // SHA-256 of independently verified current paid order
};
export type GoogleIntent = {
  cycleId: string; lineageHash: string; productId: string; basePlanId: string;
  oldExpiry: string; newExpiry: string; expectedEtag: string;
};
type Outcome = 'ready' | 'review';
const parse = (s: string) => Date.parse(s);
export function planGoogleDeferral(intent: GoogleIntent, live: GoogleMonthlyPurchase, now: number) {
  const old = parse(intent.oldExpiry), next = parse(intent.newExpiry);
  const seconds=(next-old)/1000;
  if (!intent.cycleId || !intent.expectedEtag || !Number.isFinite(now) ||
      !Number.isFinite(old) || !Number.isFinite(next) || old<=now ||
      !Number.isInteger(seconds) || seconds<28*86400-7200 || seconds>31*86400+7200 ||
      live.testPurchase || live.state!=='SUBSCRIPTION_STATE_ACTIVE' || !live.autoRenew || live.lineItemCount!==1 ||
      live.lineageHash!==intent.lineageHash || live.productId!==intent.productId || live.basePlanId!==intent.basePlanId ||
      parse(live.expiry)!==old || live.etag!==intent.expectedEtag) return {outcome:'review' as Outcome};
  const deferralContext={etag:intent.expectedEtag,deferDuration:`${seconds}s`};
  return {outcome:'ready' as Outcome, validation: {deferralContext:{...deferralContext,validateOnly:true}},
    apply:{deferralContext:{...deferralContext,validateOnly:false}}};
}
export function confirmGoogleDeferral(intent: GoogleIntent, result: {itemExpiryTimeDetails?: {productId:string;expiryTime:string}[]}|null, live: GoogleMonthlyPurchase) {
  const item=result?.itemExpiryTimeDetails;
  // An ambiguous timeout or unrelated normal billing delay never proves an award.
  // Leave it for reconciliation; do not manufacture a matching receipt or repeat.
  return Boolean(item?.length===1 && item[0].productId===intent.productId &&
    parse(item[0].expiryTime)===parse(intent.newExpiry) &&
    live.lineItemCount===1 && live.lineageHash===intent.lineageHash && live.productId===intent.productId &&
    live.basePlanId===intent.basePlanId && parse(live.expiry)===parse(intent.newExpiry) &&
    live.etag!==intent.expectedEtag && !live.testPurchase &&
    live.state==='SUBSCRIPTION_STATE_ACTIVE' && live.autoRenew);
}
export function classifyAppleConfirmation(expected:{productId:string;offerId:string;lineage:string;nextStart:string},
  transaction:{productId:string;offerId:string;lineage:string;startsAt:string;price:number;environment:string;verified:boolean}) {
  return transaction.verified && transaction.environment==='Production' && transaction.price===0 &&
    transaction.productId===expected.productId && transaction.offerId===expected.offerId &&
    transaction.lineage===expected.lineage && parse(transaction.startsAt)===parse(expected.nextStart);
}

export function exactGoogleResponse(intent:GoogleIntent,result:{itemExpiryTimeDetails?:{productId:string;expiryTime:string}[]}|null) {
  const items=result?.itemExpiryTimeDetails;
  return Boolean(Array.isArray(items)&&items.length===1&&items[0]?.productId===intent.productId&&Number.isFinite(parse(intent.newExpiry))&&parse(items[0].expiryTime)===parse(intent.newExpiry));
}
export function verifyRecordedGoogleReceipt(intent:GoogleIntent,orderHash:string,live:GoogleMonthlyPurchase){
  return /^[a-f0-9]{64}$/.test(orderHash)&&live.latestOrderHash===orderHash&&
    live.state==='SUBSCRIPTION_STATE_ACTIVE'&&live.autoRenew===true&&live.lineItemCount===1&&!live.testPurchase&&
    live.lineageHash===intent.lineageHash&&live.productId===intent.productId&&live.basePlanId===intent.basePlanId&&
    Number.isFinite(parse(intent.newExpiry))&&parse(live.expiry)===parse(intent.newExpiry)&&Boolean(live.etag)&&live.etag!==intent.expectedEtag;
}
