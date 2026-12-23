/**
 * Review-only reconciliation. No money, rows, network calls, or estimate as cash.
 * Inputs must come from a trusted store statement matched to an actual bank receipt.
 * Apple statement rows without individual IDs are allocated only in a fully
 * matched, explicitly approved equal-unit cohort. Google uses exact order keys.
 */
const text=v=>typeof v==='string'&&v.trim().length>0;
const money=v=>Number.isSafeInteger(v)&&v>=0;
const ts=v=>typeof v==='string'&&Number.isFinite(Date.parse(v));
const key=e=>e.store+':'+e.transactionId;
const same=(a,b,fields)=>fields.every(f=>a[f]===b[f]);
const cohortFields=['productId','country','currency','localPriceMinor','cohortId'];
const eligible=e=>e.environment==='PRODUCTION'&&['APP_STORE','PLAY_STORE'].includes(e.store)&&['INITIAL_PURCHASE','RENEWAL'].includes(e.kind)&&e.verified===true&&!e.refunded&&!e.adjusted&&text(e.transactionId)&&text(e.originalTransactionId)&&money(e.grossUsdCents)&&e.grossUsdCents>0;
export function reviewSettledAllocations({transactions,statement,receipt,approveAppleCohorts=false}){
 const blocked=reason=>({status:'held',reason,settlements:[]});
 // Full statement and bank receipt must be matched before any group is allocated.
 if(!statement||statement.final!==true||!text(statement.reference)||!['APP_STORE','PLAY_STORE'].includes(statement.store)||!money(statement.totalUsdCents)||!statement.totalUsdCents||!receipt||receipt.confirmedReceived!==true||receipt.statementReference!==statement.reference||receipt.currency!=='USD'||!text(receipt.reference)||!ts(receipt.receivedAt)||receipt.amountUsdCents!==statement.totalUsdCents)return blocked('cash_not_confirmed_or_mismatched');
 if(!Array.isArray(statement.groups)||!statement.groups.length||!statement.groups.every(g=>money(g.netUsdCents)&&g.netUsdCents>0)||statement.groups.reduce((s,g)=>s+g.netUsdCents,0)!==receipt.amountUsdCents)return blocked('incomplete_statement');
 const txs=transactions.filter(e=>e.store===statement.store&&e.statementScope===statement.reference);
 const seenTx=new Set(),groupsSeen=new Set(),used=new Set(),settlements=[];
 for(const e of txs){if(!eligible(e))return blocked('unresolved_store_event');const k=key(e);if(seenTx.has(k))return blocked('duplicate_transaction');seenTx.add(k)}
 for(const g of statement.groups){
   if(!text(g.id)||groupsSeen.has(g.id))return blocked('duplicate_or_missing_statement_group');
   groupsSeen.add(g.id);
   let matches=[];
   if(statement.store==='PLAY_STORE'){
     if(!text(g.transactionId))return blocked('google_order_missing');
     matches=txs.filter(e=>e.transactionId===g.transactionId);
     if(matches.length!==1)return blocked('google_order_unmatched');
   }else{
     if(approveAppleCohorts!==true||g.completeCohort!==true||!text(g.productId)||!text(g.country)||!text(g.currency)||!text(g.cohortId)||!money(g.localPriceMinor)||!Number.isSafeInteger(g.units)||g.units<1)return blocked('apple_cohort_not_approved_or_incomplete');
     matches=txs.filter(e=>same(e,g,cohortFields));
     if(matches.length!==g.units)return blocked('apple_unit_count_mismatch');
   }
   matches.sort((a,b)=>key(a).localeCompare(key(b)));
   const units=matches.length,base=Math.floor(g.netUsdCents/units),remainder=g.netUsdCents%units;
   for(let i=0;i<units;i++){
      const e=matches[i],k=key(e),n=base+(i<remainder?1:0);
      if(used.has(k)||n>e.grossUsdCents||n<=0)return blocked('overlap_or_invalid_net');
      used.add(k);
      settlements.push({transactionKey:k,cleared:true,verifiedAllocation:true,netUsdCents:n,settlementReference:statement.reference,receiptReference:receipt.reference,cashReceivedAt:receipt.receivedAt,method:statement.store==='PLAY_STORE'?'order_exact':'approved_equal_unit_cohort'});
   }
 }
 if(used.size!==txs.length||settlements.reduce((s,x)=>s+x.netUsdCents,0)!==receipt.amountUsdCents)return blocked('unmatched_statement_or_organic_sales');
 return {status:'review_ready',settlements};
}
