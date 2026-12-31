import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {GOOGLE_MONTHLY as plan} from '../release-candidates/rewards-v1/verified-catalog.ts';
import {preflightGoogleAward,nextGoogleBillingMonth,googleAwardResponseHash,runGoogleAwardPreflight} from '../release-candidates/rewards-v1/google-award-preflight.ts';
const hash=s=>createHash('sha256').update(s).digest('hex');
const token='fixture-not-a-real-token',orderId='GPA.1234-1234-1234-12345';
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const now=Date.parse('2027-01-28T00:00:00Z'),start='2027-01-01T00:00:00.000Z',end='2027-02-01T00:00:00.000Z';
const fixture=(receipt=false)=>{
 const binding={awardCycleId:uuid(1),targetCycleId:uuid(2),owner:uuid(3),lineageHash:hash(token),targetStart:start,billingAt:end,periodKind:'paid',orderId,paidStart:start,paidEnd:end,mode:'earned',oldExpiry:null,newExpiry:null,originalEtagHash:null,orderHash:null,proofHash:null};
 if(receipt){Object.assign(binding,{mode:'receipt',oldExpiry:end,newExpiry:nextGoogleBillingMonth(end),originalEtagHash:hash('old-etag'),orderHash:hash(orderId)});binding.proofHash=googleAwardResponseHash(binding,binding.originalEtagHash,binding.newExpiry);}
 const expiry=receipt?binding.newExpiry:end;
 const rc={object:'list',next_page:null,items:[{object:'subscription',customer_id:binding.owner,original_customer_id:binding.owner,product_id:plan.rcCatalogProductId,store_subscription_identifier:orderId,store:'play_store',environment:'production',ownership:'purchased',pending_payment:false,gives_access:true,status:'active',auto_renewal_status:'will_renew',pending_changes:null,current_period_starts_at:Date.parse(start),current_period_ends_at:Date.parse(expiry)}]};
 const order={orderId,state:'PROCESSED',purchaseToken:token,total:{currencyCode:'USD',units:'9',nanos:990000000},lineItems:[{productId:plan.storeProductId,subscriptionDetails:{basePlanId:plan.basePlanId,servicePeriodStartTime:start,servicePeriodEndTime:end}}],orderHistory:{}};
 const play={kind:'androidpublisher#subscriptionPurchaseV2',etag:'new-etag',subscriptionState:'SUBSCRIPTION_STATE_ACTIVE',acknowledgementState:'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',lineItems:[{productId:plan.storeProductId,expiryTime:expiry,offerDetails:{basePlanId:plan.basePlanId},autoRenewingPlan:{autoRenewEnabled:true},latestSuccessfulOrderId:orderId}]};
 const calls=[];
 const fetcher=async(url,opts)=>{assert.equal(opts.method,'GET');calls.push(url);const data=url.includes('revenuecat.com')?rc:url.includes('/orders/')?order:play;return new Response(JSON.stringify(data));};
 return {binding,rc,order,play,calls,creds:{rcReadKey:'mock',playAccessToken:'mock',fetcher}};
};
test('monthly exact binding ready, only GET',async()=>{const f=fixture();assert.equal(await preflightGoogleAward(f.binding,f.creds,now),'ready');assert.equal(f.calls.length,3);});
test('recorded proof recovery read-only',async()=>{const f=fixture(true);assert.equal(await preflightGoogleAward(f.binding,f.creds,now),'verified_receipt');assert.equal(f.calls.length,3);});
for(const [name,mutate] of [
 ['annual',f=>f.rc.items[0].product_id='annual'],['transferred',f=>f.rc.items[0].original_customer_id=uuid(4)],['not production',f=>f.rc.items[0].environment='sandbox'],['RC lag',f=>f.rc.items[0].current_period_ends_at++],['wrong order',f=>f.order.orderId='GPA.0000-0000-0000-00000'],['refunded',f=>f.order.orderHistory.refundEvent={}],['zero order',f=>{f.order.total.units='0';f.order.total.nanos=0;}],['different token',f=>f.order.purchaseToken='else'],['wrong paid date',f=>f.order.lineItems[0].subscriptionDetails.servicePeriodEndTime=start],['canceled',f=>f.play.canceledStateContext={}],['sandbox',f=>f.play.testPurchase={}],['nonrenewing',f=>f.play.lineItems[0].autoRenewingPlan.autoRenewEnabled=false],['bad binding',f=>f.binding.billingAt=start]
 ])test(name,async()=>{const f=fixture();mutate(f);assert.equal(await preflightGoogleAward(f.binding,f.creds,now),'pending');});
test('receipt hash mismatch and unchanged original ETag denied',async()=>{const f=fixture(true);f.binding.proofHash=hash('invalid');assert.equal(await preflightGoogleAward(f.binding,f.creds,now),'pending');const g=fixture(true);g.play.etag='old-etag';assert.equal(await preflightGoogleAward(g.binding,g.creds,now),'pending');});
test('calendar month clamps nonleap leap preserving timestamp',()=>{assert.equal(nextGoogleBillingMonth('2027-01-31T03:01:00.123Z'),'2027-02-28T03:01:00.123Z');assert.equal(nextGoogleBillingMonth('2028-01-31T03:01:00Z'),'2028-02-29T03:01:00.000Z');});
test('disabled, closed, idle no credentials or external request',async()=>{const bad=()=>{throw Error('unexpected')};const creds={rcReadKey:'mock',readToken:bad,fetcher:bad};assert.equal((await runGoogleAwardPreflight({rpc:bad},false,creds)).state,'disabled');const rpc=data=>({rpc:async()=>({data,error:null})});assert.equal((await runGoogleAwardPreflight(rpc({state:'closed',candidates:[],unknown:0}),true,creds)).state,'closed');assert.equal((await runGoogleAwardPreflight(rpc({state:'ready',candidates:[],unknown:1}),true,creds)).unknown,1);});
test('bounded summary excludes identity and token, rejects duplicate',async()=>{const f=fixture();const rpc=candidates=>({rpc:async()=>({data:{state:'ready',candidates,unknown:0},error:null})});const creds={...f.creds,readToken:async()=> 'mock'};const v=await runGoogleAwardPreflight(rpc([f.binding]),true,creds,()=>now);assert.deepEqual(v,{state:'checked',candidates:1,ready:1,verifiedReceipts:0,pending:0,unknown:0});assert.equal((await runGoogleAwardPreflight(rpc([f.binding,f.binding]),true,creds,()=>now)).state,'unavailable');});

