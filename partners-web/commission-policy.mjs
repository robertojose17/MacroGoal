/** Pure review-only policy. No transfers, writes, or assumption of a store percentage. */
const stores=new Set(['APP_STORE','PLAY_STORE']);
const paidKinds=new Set(['INITIAL_PURCHASE','RENEWAL']);
const iso=t=>Number.isFinite(Date.parse(t));
const txKey=e=>[e.store,e.transactionId].join(':');
function utcAnniversary(date,months){const d=new Date(date);const day=d.getUTCDate();d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+months);const end=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();d.setUTCDate(Math.min(day,end));return d.getTime()}
const positive=e=>e.environment==='PRODUCTION'&&stores.has(e.store)&&paidKinds.has(e.kind)&&['NORMAL','INTRO'].includes(e.periodType)&&e.entitlementVerified===true&&e.grossUsdCents>0&&Number.isSafeInteger(e.grossUsdCents)&&!!e.transactionId&&!!e.originalTransactionId&&iso(e.paidAt);
/** Only a prior server-verified account attribution and duplicate-free store transaction qualify. */
export function reviewCommissionCandidates({claims,events,legacyTransactionKeys=[],legacyCustomerIds=[],settlements=[],rateBps=2500,months=12}){
 if(!Number.isInteger(rateBps)||rateBps<0||rateBps>10000||!Number.isInteger(months)||months<1)throw Error('Invalid proposed rate/window');
 const legacyTx=new Set(legacyTransactionKeys),legacyOwners=new Set(legacyCustomerIds),claimMap=new Map(),duplicateOwners=new Set(),byTx=new Map(),refunds=new Set(),transfers=new Set(),settleMap=new Map(),badSettlements=new Set();
 for(const c of claims){if(!c.customerId||!c.partnerId||c.customerId===c.partnerId||!iso(c.attributedAt)||c.verified!==true)continue;if(claimMap.has(c.customerId))duplicateOwners.add(c.customerId);claimMap.set(c.customerId,c)}
 for(const e of events){if(e.environment!=='PRODUCTION'||!stores.has(e.store))continue;if(e.kind==='TRANSFER'){for(const owner of (e.transferOwnerIds||[]))transfers.add(owner);if(e.customerId)transfers.add(e.customerId)}if((e.kind==='REFUND'||(e.kind==='CANCELLATION'&&e.grossUsdCents<0))&&e.transactionId)refunds.add(txKey(e));if(!positive(e))continue;const k=txKey(e);const old=byTx.get(k);if(!old)byTx.set(k,e);else if(old.customerId!==e.customerId||old.grossUsdCents!==e.grossUsdCents||old.paidAt!==e.paidAt||old.kind!==e.kind||old.originalTransactionId!==e.originalTransactionId)byTx.set(k,{...old,ambiguous:true});}
 for(const s of settlements){const k=s.transactionKey;if(settleMap.has(k))badSettlements.add(k);settleMap.set(k,s)}
 const first=new Map();for(const e of byTx.values()){if(e.ambiguous||e.kind!=='INITIAL_PURCHASE')continue;const old=first.get(e.customerId);if(!old||Date.parse(e.paidAt)<Date.parse(old.paidAt))first.set(e.customerId,e)}
 const results=[];for(const [k,e] of byTx){const c=claimMap.get(e.customerId),initial=first.get(e.customerId);if(!c||duplicateOwners.has(e.customerId)||legacyOwners.has(e.customerId)||transfers.has(e.customerId)||legacyTx.has(k)||e.ambiguous||refunds.has(k)||!initial||Date.parse(initial.paidAt)<Date.parse(c.attributedAt)||Date.parse(e.paidAt)<Date.parse(initial.paidAt)||Date.parse(e.paidAt)>=utcAnniversary(initial.paidAt,months))continue;
  if(e.store!==initial.store||e.originalTransactionId!==initial.originalTransactionId)continue; // platform/chain change requires human reconciliation
  const s=settleMap.get(k);const settled=s&&!badSettlements.has(k)&&s.cleared===true&&s.verifiedAllocation===true&&Number.isSafeInteger(s.netUsdCents)&&s.netUsdCents>=0&&s.netUsdCents<=e.grossUsdCents;
  results.push({transactionKey:k,partnerId:c.partnerId,purchasedAt:e.paidAt,kind:e.kind,state:settled?'reconciled_review':'pending_reconciliation',commissionUsdCents:settled?Number((BigInt(s.netUsdCents)*BigInt(rateBps)+5000n)/10000n):null});
 }
 return results.sort((a,b)=>a.purchasedAt.localeCompare(b.purchasedAt)||a.transactionKey.localeCompare(b.transactionKey));
}
