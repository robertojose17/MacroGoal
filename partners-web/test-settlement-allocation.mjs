import assert from 'node:assert/strict';
import {reviewSettledAllocations as review} from './settlement-allocation.mjs';
import {reviewCommissionCandidates as commission} from './commission-policy.mjs';
const tx=(n,store='APP_STORE',more={})=>({store,statementScope:'settle-A',transactionId:'T'+n,originalTransactionId:'O'+n,environment:'PRODUCTION',kind:'INITIAL_PURCHASE',verified:true,entitlementVerified:true,periodType:'NORMAL',customerId:'user'+n,paidAt:'2026-11-01T00:00:00Z',grossUsdCents:999,localPriceMinor:999,productId:'Monthly_MG',country:'US',currency:'USD',cohortId:'verified-cohort1',...more});
const group={id:'cohort-row1',cohortId:'verified-cohort1',productId:'Monthly_MG',country:'US',currency:'USD',localPriceMinor:999,units:2,completeCohort:true,netUsdCents:1697};
const statement={reference:'settle-A',store:'APP_STORE',final:true,totalUsdCents:1697,groups:[group]};
const receipt={confirmedReceived:true,statementReference:'settle-A',currency:'USD',reference:'bank-receipt-fixture',receivedAt:'2026-12-15T00:00:00Z',amountUsdCents:1697};
const transactions=[tx(1),tx(2)];
const base={transactions,statement,receipt,approveAppleCohorts:true};
const held=(more,reason)=>assert.deepEqual(review({...base,...more}),{status:'held',reason,settlements:[]});
const cases=[
['Apple cohort exact complete statement allocates integer cents including organic sale',()=>{const r=review(base);assert.equal(r.status,'review_ready');assert.deepEqual(r.settlements.map(s=>s.netUsdCents),[849,848]);assert.equal(r.settlements.reduce((a,b)=>a+b.netUsdCents,0),1697)}],
['Apple method must be explicitly approved',()=>held({approveAppleCohorts:false},'apple_cohort_not_approved_or_incomplete')],
['No receipt means no cleared allocations',()=>held({receipt:{...receipt,confirmedReceived:false}},'cash_not_confirmed_or_mismatched')],
['Bank payout differs; hold, never invent net',()=>held({receipt:{...receipt,amountUsdCents:1696}},'cash_not_confirmed_or_mismatched')],
['Store estimate is not actual cash',()=>held({statement:{...statement,final:false}},'cash_not_confirmed_or_mismatched')],
['Missing organic transaction cannot inflate affiliate allocation',()=>held({transactions:[tx(1)]},'apple_unit_count_mismatch')],
['Extra unmatched same-store transaction held',()=>held({transactions:[...transactions,tx(3,'APP_STORE',{country:'CA'})]},'unmatched_statement_or_organic_sales')],
['Duplicate store transaction held',()=>held({transactions:[...transactions,tx(1)]},'duplicate_transaction')],
['Refunds and partial adjustments held for reconciliation',()=>{held({transactions:[tx(1,'APP_STORE',{refunded:true}),tx(2)]},'unresolved_store_event');held({transactions:[tx(1,'APP_STORE',{adjusted:true}),tx(2)]},'unresolved_store_event')}],
['Store statement rows must account for entire received amount',()=>held({statement:{...statement,groups:[{...group,netUsdCents:600}]}},'incomplete_statement')],
['Google exact order net confirmed',()=>{const s={...statement,store:'PLAY_STORE',totalUsdCents:840,groups:[{id:'g1',transactionId:'T1',netUsdCents:840}]};const r=review({transactions:[tx(1,'PLAY_STORE')],statement:s,receipt:{...receipt,amountUsdCents:840}});assert.equal(r.status,'review_ready');assert.equal(r.settlements[0].netUsdCents,840);assert.equal(r.settlements[0].method,'order_exact')}],
['Google unmatched order held',()=>held({transactions:[tx(1,'PLAY_STORE')],statement:{...statement,store:'PLAY_STORE',groups:[{id:'g1',transactionId:'WRONG',netUsdCents:1697}]}},'google_order_unmatched')],
['25% after true cash reconciliation; organic cannot earn',()=>{const settlements=review(base).settlements;const results=commission({claims:[{customerId:'user1',partnerId:'partner1',attributedAt:'2026-10-31T00:00:00Z',verified:true}],events:transactions,settlements});assert.equal(results.length,1);assert.equal(results[0].commissionUsdCents,212)}],
];
for(const [label,f] of cases){f();console.log('PASS',label)}console.log(cases.length+' settlement allocation checks passed; no production writes');
