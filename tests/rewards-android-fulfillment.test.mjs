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
import {runAndroidFulfillment} from '../release-candidates/rewards-v1/google-fulfillment-runner.ts';
function setup(f=fixture()){
 f.binding.action='apply';
 let state='earned',receipt=null,applyCount=0,validateCount=0,reserved=0,freeCount=0,guard=true,failApply=false,release=0;
 let activeRaw=f.binding,lease=uuid(9),calls=[],coverage={enabled:true,busy:false,opened:0,settled:0,dueDays:0,missingTargets:0,readyRemaining:0};
 const port={rpc:async(name,args)=>{
  calls.push(name);
  const ok=data=>({data,error:null});
  if(name==='rewards_android_fulfillment_acquire_v1')return ok(lease);
  if(name==='rewards_android_fulfillment_release_v1'){release++;return ok(true)}
  if(name==='rewards_worker_tick_v1')return ok(coverage);
  if(name==='rewards_due_google_paid_v1')return ok([]);
  if(name==='rewards_due_google_award_preflight_v1')return ok({state:'ready',unknown:state==='processing'&&!receipt?1:0,candidates:state==='processing'&&!receipt?[]:[activeRaw]});
  if(name==='rewards_android_fulfillment_guard_v1')return ok(guard);
  if(name==='rewards_worker_google_attempt_v1')return ok(state==='earned'?{state:'unreserved'}:state==='processing'&&!receipt?{state:'unknown'}:state==='confirmed'?{state:'confirmed',orderHash:receipt.orderHash,proofHash:receipt.proofHash}:{state:'receipt',orderHash:receipt.orderHash,proofHash:receipt.proofHash});
  if(name==='rewards_worker_reserve_google_leased_v1'){assert.equal(args.p_lease,lease);if(state!=='earned')return ok('review');state='processing';reserved++;return ok('reserved');}
  if(name==='rewards_worker_record_google_v1'){receipt={orderHash:args.p_order_hash,proofHash:args.p_ref_hash};return ok(true)}
  if(name==='rewards_worker_confirm_google_leased_v1'){assert.equal(args.p_lease,lease);state='confirmed';return ok(true)}
  if(name==='rewards_worker_open_google_free_leased_v1'){freeCount++;return ok(uuid(8))}
  throw Error('Unexpected RPC '+name);
 }};
 const get=f.creds.fetcher;
 const fetcher=async(url,opts)=>{
  if(opts.method==='GET')return get(url,opts);
  assert.match(url,/:defer$/);const body=JSON.parse(opts.body).deferralContext;
  const next=nextGoogleBillingMonth(f.binding.billingAt);
  if(body.validateOnly===true)validateCount++;
  else if(body.validateOnly===false){applyCount++;f.play.etag='after-apply';f.play.lineItems[0].expiryTime=next;f.rc.items[0].current_period_ends_at=Date.parse(next);if(failApply)throw Error('provider timeout after effect');}
  else throw Error('invalid');
  return new Response(JSON.stringify({itemExpiryTimeDetails:[{productId:plan.storeProductId,expiryTime:next}]}));
 };
 const creds={rcReadKey:'mock',readToken:async()=> 'mock',fetcher};
 return {f,port,creds,calls,stats:()=>({state,applyCount,validateCount,reserved,freeCount,release}),fail:()=>{failApply=true},deny:()=>{guard=false},setRaw:r=>activeRaw=r,setCoverage:r=>coverage=r};
}
test('fulfillment disabled before any RPC or token',async()=>{const x=setup();assert.equal((await runAndroidFulfillment(x.port,false,true,x.creds,()=>now)).state,'disabled');assert.equal(x.calls.length,0)});
test('dry-run only validateOnly, no tick/paid/record/reserve or charge',async()=>{const x=setup();const r=await runAndroidFulfillment(x.port,true,false,x.creds,()=>now);assert.equal(r.award,'validated');assert.deepEqual(x.stats(),{state:'earned',applyCount:0,validateCount:1,reserved:0,freeCount:0,release:1});assert.ok(!x.calls.includes('rewards_worker_tick_v1'));});
test('one exact deferral records before confirmed; no token/owner result',async()=>{const x=setup();const r=await runAndroidFulfillment(x.port,true,true,x.creds,()=>now);assert.equal(r.award,'confirmed');assert.deepEqual(x.stats(),{state:'confirmed',applyCount:1,validateCount:1,reserved:1,freeCount:0,release:1});assert.ok(x.calls.indexOf('rewards_worker_record_google_v1')<x.calls.indexOf('rewards_worker_confirm_google_leased_v1'));assert.ok(!JSON.stringify(r).includes(token));});
test('timeout after apply remains unknown, no duplicate on restart',async()=>{const x=setup();x.fail();assert.equal((await runAndroidFulfillment(x.port,true,true,x.creds,()=>now)).award,'ambiguous');const retry=await runAndroidFulfillment(x.port,true,true,x.creds,()=>now);assert.equal(retry.unknown,1);assert.equal(x.stats().applyCount,1);});
test('closed erasure guard prevents any validate or apply',async()=>{const x=setup();x.deny();assert.equal((await runAndroidFulfillment(x.port,true,true,x.creds,()=>now)).award,'pending');assert.equal(x.stats().applyCount,0);assert.equal(x.stats().validateCount,0);});
test('free starts only at boundary and never invokes deferral or commission',async()=>{const x=setup(fixture(true));x.setRaw({...x.f.binding,action:'free'});const r=await runAndroidFulfillment(x.port,true,true,x.creds,()=>Date.parse(end)+1000);assert.equal(r.award,'free_started');assert.equal(x.stats().freeCount,1);assert.equal(x.stats().applyCount,0);});

test('snapshot coverage returns distinct aggregate counters without identifiers',async()=>{
 const x=setup();const gauge={enabled:true,busy:false,opened:20,settled:2,dueDays:87,missingTargets:60,readyRemaining:7};
 x.setCoverage({...gauge,owner:uuid(3),raw:'private'});const r=await runAndroidFulfillment(x.port,true,true,x.creds,()=>now);
 assert.equal(r.tick,true);assert.deepEqual(r.coverage,gauge);assert.ok(!JSON.stringify(r).includes(uuid(3)));
 assert.equal(x.stats().applyCount,0);assert.equal(x.stats().release,1);
 assert.ok(!x.calls.includes('rewards_due_google_paid_v1'));
});
test('overlapping snapshot tick stops provider work and releases lease',async()=>{
 const x=setup();x.setCoverage({enabled:true,busy:true,opened:0,settled:0,dueDays:0,missingTargets:0,readyRemaining:0});
 const r=await runAndroidFulfillment(x.port,true,true,x.creds,()=>now);
 assert.equal(r.state,'unavailable');assert.equal(r.tick,false);assert.equal(r.coverage.busy,true);assert.equal(x.stats().applyCount,0);assert.equal(x.stats().release,1);
});
test('malformed or inconsistent snapshot count fails closed before provider work',async()=>{
 for(const bad of [{enabled:true},{enabled:true,busy:false,opened:20,settled:0,dueDays:60,missingTargets:60,readyRemaining:0}]){
  const x=setup();x.setCoverage(bad);const r=await runAndroidFulfillment(x.port,true,true,x.creds,()=>now);
  assert.equal(r.state,'unavailable');assert.equal(r.coverage,null);assert.equal(x.stats().applyCount,0);assert.equal(x.stats().release,1);
 }
});

test('invalid goals without a ready snapshot backlog do not starve verified earlier awards',async()=>{
 const x=setup();x.setCoverage({enabled:true,busy:false,opened:0,settled:0,dueDays:49,missingTargets:49,readyRemaining:0});
 const r=await runAndroidFulfillment(x.port,true,true,x.creds,()=>now);
 assert.equal(r.coverage.missingTargets,49);assert.equal(r.award,'confirmed');assert.equal(x.stats().applyCount,1);
});
