const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),ts=require('typescript'),Module=require('node:module');
const root=path.resolve(__dirname,'..');
function load(file){const m=new Module(file,module);m.filename=file;m.require=id=>id.startsWith('.')?load(path.resolve(path.dirname(file),id)+(path.extname(id)?'':'.ts')):require(id);m._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file);return m.exports;}
const c=load(path.join(root,'features/rewards/contract.ts')), b=load(path.join(root,'release-candidates/rewards-v1/billing.ts')),s=load(path.join(root,'utils/consistencyMath.ts'));
const sample={owner:'owner',store:'ios',offerEnabled:true,offerProductId:'Monthly_MG',eligible:true,cycleId:'c',qualifyingDays:24,windowDays:30,threshold:85,renewalAt:'2027-02-01T00:00:00Z',cycleEndsAt:'2027-02-01T00:00:00Z',claimCutoffAt:'2027-01-31T00:00:00Z',fullDays:30,immediateDays:28,rewardState:'tracking',confirmedNextChargeAt:null,claimReady:false,days:Array.from({length:24},(_,i)=>({day:'2027-01-'+String(i+1).padStart(2,'0'),score:86,state:'closed'})),priorPendingRewards:0,priorConfirmedNextChargeAt:null};
test('owner and store are mandatory; invalid/inconsistent status fails closed',()=>{assert.ok(c.parseRewardStatus(sample,'owner','ios'));assert.equal(c.parseRewardStatus(sample,'other','ios'),null);assert.equal(c.parseRewardStatus(sample,'owner','android'),null);for(const patch of [{qualifyingDays:31},{threshold:80},{eligible:true,cycleId:null},{claimReady:true},{rewardState:'confirmed'},{confirmedNextChargeAt:'2027-03-01T00:00:00Z'},{offerEnabled:false},{offerProductId:null}])assert.equal(c.parseRewardStatus({...sample,...patch},'owner','ios'),null);});
test('advertising is exact verified monthly SKU only',()=>{assert.equal(c.mayAdvertiseReward(sample,'P1M','Monthly_MG'),true);assert.equal(c.mayAdvertiseReward(sample,'P1Y','Yearly_MG'),false);assert.equal(c.mayAdvertiseReward(sample,'P1M','other'),false);assert.equal(c.mayAdvertiseReward(null,'P1M','Monthly_MG'),false);});
test('85 threshold uses raw daily score and 25 daily records, not rounded period score',()=>{assert.equal(s.calcDailyScore(true,1700,2000,105,150),86);assert.equal(s.calcDailyScore(true,1400,2000,127.5,150),84);assert.equal(s.calcDailyScore(true,1400,2000,142.5,150),88);assert.equal(c.remainingRewardDays(sample),1);assert.equal(c.remainingRewardDays({...sample,qualifyingDays:25}),0);});
const intent={cycleId:'c',lineageHash:'h',productId:'p',basePlanId:'m',oldExpiry:'2027-02-01T00:00:00Z',newExpiry:'2027-03-01T00:00:00Z',expectedEtag:'e0'};
const live={lineageHash:'h',productId:'p',basePlanId:'m',expiry:intent.oldExpiry,etag:'e0',state:'SUBSCRIPTION_STATE_ACTIVE',autoRenew:true,lineItemCount:1,testPurchase:false};
const now=Date.parse('2027-01-28T00:00:00Z');
test('Google exact ETag, 28-day February extension, validate and apply distinct',()=>{const plan=b.planGoogleDeferral(intent,live,now);assert.equal(plan.outcome,'ready');assert.equal(plan.apply.deferralContext.deferDuration,2419200+'s');assert.equal(plan.validation.deferralContext.validateOnly,true);assert.equal(plan.apply.deferralContext.validateOnly,false);});
for(const patch of [{etag:'new'},{expiry:intent.newExpiry},{autoRenew:false},{lineItemCount:2},{testPurchase:true},{basePlanId:'annual'},{state:'SUBSCRIPTION_STATE_IN_GRACE_PERIOD'},{lineageHash:'other'}])test('Google refuses '+JSON.stringify(patch),()=>assert.equal(b.planGoogleDeferral(intent,{...live,...patch},now).outcome,'review'));
test('Google no stacking on timeout or generic extension webhook',()=>{const shifted={...live,expiry:intent.newExpiry,etag:'e1'};assert.equal(b.planGoogleDeferral(intent,shifted,now).outcome,'review');assert.equal(b.confirmGoogleDeferral(intent,null,shifted),false);assert.equal(b.confirmGoogleDeferral(intent,{itemExpiryTimeDetails:[{productId:'p',expiryTime:intent.newExpiry}]},shifted),true);assert.equal(b.confirmGoogleDeferral(intent,{itemExpiryTimeDetails:[{productId:'p',expiryTime:intent.newExpiry}]},live),false);});
test('Apple accepts only independently verified production zero-price matching lineage, offer and next period',()=>{const exp={productId:'p',offerId:'offer',lineage:'x',nextStart:intent.oldExpiry};const transaction={productId:'p',offerId:'offer',lineage:'x',startsAt:intent.oldExpiry,price:0,verified:true,environment:'Production'};assert.equal(b.classifyAppleConfirmation(exp,transaction),true);for(const patch of [{price:9.99},{verified:false},{environment:'Sandbox'},{offerId:'other'},{lineage:'other'},{startsAt:intent.newExpiry}])assert.equal(b.classifyAppleConfirmation(exp,{...transaction,...patch}),false);});
test('Dashboard above consistency; eligible Premium only; monthly paywall only; purchase function unchanged',()=>{const d=fs.readFileSync(path.join(root,'app/(tabs)/dashboard.tsx'),'utf8'),p=fs.readFileSync(path.join(root,'app/subscription.tsx'),'utf8');assert.match(d,/user && isPremium && \([\s\S]*?MonthlyRewardsCard[\s\S]*?ConsistencyScore key/);assert.match(p,/plan === 'monthly' && mayAdvertiseReward\(rewardOfferStatus/);assert.match(p,/sdk\.purchasePackage\(pkg\)/);});
test('Apple signing uses exact DER ECDSA fields and rejects expired or unverified claims',()=>{
 const crypto=require('node:crypto');const signer=load(path.join(root,'release-candidates/rewards-v1/apple-signature.ts'));
 const {privateKey,publicKey}=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 const key=privateKey.export({type:'pkcs8',format:'pem'});
 const token='00000000-0000-0000-0000-000000000001',nonce='00000000-0000-0000-0000-000000000002';
 const claim={owner:token,appAccountToken:token,lineage:'verified',cycleId:'c',bundleId:'com.test',productId:'p',offerId:'reward',state:'awaiting_apple',verifiedProductionMonthly:true,verifiedZeroOffer:true,claimDeadlineMs:2000};
 const result=signer.signReservedAppleOffer(claim,'KEY',key,1000,nonce);
 const payload=['com.test','KEY','p','reward',token,nonce,'1000'].join('\u2063');
 assert.equal(crypto.verify('sha256',Buffer.from(payload),publicKey,Buffer.from(result.signature,'base64')),true);
 assert.equal(crypto.verify('sha256',Buffer.from(payload.replace('reward','other')),publicKey,Buffer.from(result.signature,'base64')),false);
 assert.throws(()=>signer.signReservedAppleOffer(claim,'KEY',key,2000,nonce));assert.throws(()=>signer.signReservedAppleOffer({...claim,verifiedZeroOffer:false},'KEY',key,1000,nonce));
});
const lc=load(path.join(root,'release-candidates/rewards-v1/lifecycle.ts'));
const owner='00000000-0000-0000-0000-000000000003',lineage='a'.repeat(64);
const googlePlan={store:'android',rcProductId:'plan:monthly',storeProductId:'plan',basePlanId:'monthly',bundleOrPackage:'com.example'};
const rc={owner,store:'android',rcProductId:'plan:monthly',storeOrderId:'GPA.fixture',lineageHash:lineage,eventId:'paid-fixture',eventType:'INITIAL_PURCHASE',environment:'PRODUCTION',paidAmountMinor:999,currency:'USD',periodStart:'2027-01-01T00:00:00Z',periodEnd:'2027-02-01T00:00:00Z',authenticatedWebhook:true,recipientVerified:true,notRefunded:true};
const go={kind:'android',retrievedFromPlay:true,tokenHash:lineage,packageName:'com.example',latestSuccessfulOrderId:'GPA.fixture',storeProductId:'plan',basePlanId:'monthly',lineItemCount:1,expiry:rc.periodEnd,state:'SUBSCRIPTION_STATE_ACTIVE',autoRenew:true,testPurchase:false};
const current=Date.parse('2027-01-28T12:00:00Z');
test('trusted Google monthly enrollment needs paid webhook AND exact store evidence',()=>{const x=lc.acceptPaidMonthly(googlePlan,rc,go,current);assert.equal(x.ok,true);assert.equal(x.value.kind,'paid');for(const patch of [{paidAmountMinor:0},{authenticatedWebhook:false},{recipientVerified:false},{notRefunded:false},{environment:'SANDBOX'},{rcProductId:'plan:annual'}])assert.equal(lc.acceptPaidMonthly(googlePlan,{...rc,...patch},go,current).ok,false);for(const patch of [{retrievedFromPlay:false},{testPurchase:true},{state:'SUBSCRIPTION_STATE_IN_GRACE_PERIOD'},{autoRenew:false},{lineItemCount:2},{basePlanId:'annual'},{latestSuccessfulOrderId:'unrelated'},{tokenHash:'b'.repeat(64)},{expiry:'2027-03-01T00:00:00Z'}])assert.equal(lc.acceptPaidMonthly(googlePlan,rc,{...go,...patch},current).ok,false);});
test('Apple monthly enrollment binds verified transaction, production account token and actual positive payment',()=>{const ap={store:'ios',rcProductId:'Monthly_MG',storeProductId:'Monthly_MG',bundleOrPackage:'com.example'};const receipt={...rc,store:'ios',rcProductId:'Monthly_MG',storeOrderId:'apple-fixture'};const apple={kind:'ios',verifiedJws:true,bundleId:'com.example',productId:'Monthly_MG',transactionId:'apple-fixture',lineageHash:lineage,appAccountToken:owner,expiry:rc.periodEnd,environment:'Production',ownershipType:'PURCHASED',priceMinor:999,currency:'USD',revoked:false,renewalVerified:true,autoRenew:true};assert.equal(lc.acceptPaidMonthly(ap,receipt,apple,current).ok,true);for(const patch of [{verifiedJws:false},{appAccountToken:'00000000-0000-0000-0000-000000000004'},{priceMinor:0},{ownershipType:'FAMILY_SHARED'},{environment:'Sandbox'},{revoked:true},{renewalVerified:false}])assert.equal(lc.acceptPaidMonthly(ap,receipt,{...apple,...patch},current).ok,false);});
test('free-period rollover at original charge date requires confirmed award plus authoritative current entitlement',()=>{const a={owner,store:'android',productId:'plan:monthly',lineageHash:lineage,cycleId:'source',targetCycleId:'target',oldExpiry:'2027-02-01T00:00:00Z',newExpiry:'2027-03-01T00:00:00Z',confirmationRefHash:'b'.repeat(64),state:'confirmed'};const live={verified:true,production:true,active:true,autoRenew:true,lineageHash:lineage,productId:a.productId,owner,expiry:a.newExpiry,store:a.store,noRefundOrRevocation:true};assert.equal(lc.acceptEarnedFreePeriod(a,live,Date.parse('2027-01-31T23:59:59Z')).ok,false);assert.equal(lc.acceptEarnedFreePeriod(a,live,Date.parse(a.oldExpiry)).ok,true);for(const patch of [{verified:false},{production:false},{autoRenew:false},{owner:'another'},{noRefundOrRevocation:false},{expiry:'2027-03-02T00:00:00Z'}])assert.equal(lc.acceptEarnedFreePeriod(a,{...live,...patch},Date.parse(a.oldExpiry)).ok,false);});
const gw=load(path.join(root,'release-candidates/rewards-v1/google-worker.ts'));
function workerPort(patch={}){
 const calls=[],orderHash='d'.repeat(64),proofHash='e'.repeat(64),result={itemExpiryTimeDetails:[{productId:intent.productId,expiryTime:intent.newExpiry}]};
 let state={state:'unreserved'},applied=false;
 const port={attempt:async()=>{calls.push('attempt');return state;},read:async()=>{calls.push('read');return {...live,latestOrderHash:orderHash,...(applied?{expiry:intent.newExpiry,etag:'e1'}:{})};},
 reserve:async()=>{calls.push('reserve');state={state:'unknown'};return 'reserved';},
 defer:async body=>{calls.push(body.deferralContext.validateOnly?'dry':'apply');if(!body.deferralContext.validateOnly)applied=true;return result;},
 record:async()=>{calls.push('record');state={state:'receipt',orderHash,proofHash};return true;},
 confirm:async()=>{calls.push('confirm');state={state:'confirmed'};return true;},...patch};
 return {calls,port,result,orderHash,proofHash};
}
test('Google worker persists exact successful response before fresh readback and confirmation',async()=>{const f=workerPort();assert.equal(await gw.executeReservedGoogleReward(intent,f.port,now),'confirmed');assert.deepEqual(f.calls,['attempt','read','dry','reserve','apply','record','attempt','read','confirm']);});
test('Google worker already reserved or closed cannot mutate',async()=>{const f=workerPort({reserve:async()=> 'already_reserved'});assert.equal(await gw.executeReservedGoogleReward(intent,f.port,now),'review');assert.deepEqual(f.calls,['attempt','read','dry']);});
test('lost apply response never confirms or retries despite moved date',async()=>{const f=workerPort(),defer=f.port.defer;f.port.defer=async body=>{const p=await defer(body);if(!body.deferralContext.validateOnly)throw Error('lost apply');return p;};assert.equal(await gw.executeReservedGoogleReward(intent,f.port,now),'ambiguous');assert.equal(await gw.executeReservedGoogleReward(intent,f.port,now),'ambiguous');assert.equal(f.calls.filter(c=>c==='apply').length,1);assert.ok(!f.calls.includes('record'));assert.ok(!f.calls.includes('confirm'));});
test('dry-run unexpected item fails closed before any mutation or reservation',async()=>{const f=workerPort({defer:async()=>({itemExpiryTimeDetails:[{productId:'annual',expiryTime:intent.newExpiry}]})});assert.equal(await gw.executeReservedGoogleReward(intent,f.port,now),'review');assert.deepEqual(f.calls,['attempt','read']);});
for(const failure of ['readback','confirmation','receipt-reply','confirmation-reply'])test('Recover persisted deferral after '+failure+' without another apply',async()=>{
 const f=workerPort();const read=f.port.read,confirm=f.port.confirm,record=f.port.record;let reads=0;
 if(failure==='readback')f.port.read=async()=>{if(++reads===2)throw Error('read timeout');return read();};
 if(failure==='confirmation')f.port.confirm=async()=>{throw Error('DB not committed');};
 if(failure==='receipt-reply')f.port.record=async()=>{await record();throw Error('reply lost');};
 if(failure==='confirmation-reply')f.port.confirm=async()=>{await confirm();throw Error('reply lost');};
 assert.equal(await gw.executeReservedGoogleReward(intent,f.port,now),'ambiguous');
 f.port.read=read;f.port.confirm=confirm;f.port.record=record;
 assert.equal(await gw.executeReservedGoogleReward(intent,f.port,now),'confirmed');
 assert.equal(f.calls.filter(x=>x==='apply').length,1);
 assert.equal(f.calls.filter(x=>x==='dry').length,1);
});
for(const patch of [{latestOrderHash:'f'.repeat(64)},{autoRenew:false},{state:'SUBSCRIPTION_STATE_CANCELED'},{basePlanId:'annual'},{testPurchase:true},{expiry:intent.oldExpiry},{etag:intent.expectedEtag}])test('Durable response still requires fresh exact verified subscription '+JSON.stringify(patch),async()=>{
 const f=workerPort(),read=f.port.read;let count=0;f.port.read=async()=>{const row=await read();return ++count===1?row:{...row,...patch};};
 assert.equal(await gw.executeReservedGoogleReward(intent,f.port,now),'ambiguous');
 assert.equal(await gw.executeReservedGoogleReward(intent,f.port,now),'ambiguous');
 assert.equal(f.calls.filter(x=>x==='apply').length,1);assert.ok(!f.calls.includes('confirm'));
});
test('Google transport uses documented endpoint and JSON body; fake fetch only',async()=>{let args;const api=gw.createGoogleDeferralTransport({packageName:'com.example',token:'synthetic token',accessToken:'fixture',fetcher:async(url,options)=>{args={url,options};return{ok:true,json:async()=>({itemExpiryTimeDetails:[]})};}});const body={deferralContext:{etag:'fixture',deferDuration:'2592000s',validateOnly:true}};await api(body);assert.equal(args.url,'https://androidpublisher.googleapis.com/androidpublisher/v3/applications/com.example/purchases/subscriptionsv2/tokens/synthetic%20token:defer');assert.equal(args.options.method,'POST');assert.deepEqual(JSON.parse(args.options.body),body);});
const claimFlow=load(path.join(root,'release-candidates/rewards-v1/apple-claim-flow.ts'));
const claimLease={attemptId:'00000000-0000-0000-0000-000000000005',owner,cycleId:'c',productId:'Monthly_MG',offerId:'reward',keyIdentifier:'K',nonce:'00000000-0000-0000-0000-000000000006',signature:'fixture',timestamp:1000,appAccountToken:owner,originalTransactionId:'123',expiresAt:'2027-02-01T00:00:00Z'};
function applePort(){const calls=[];const port={isCurrentOwner:async()=>true,issue:async()=>{calls.push('issue');return claimLease;},redeem:async()=>{calls.push('redeem');return{state:'submitted',jws:'synthetic-jws',transactionId:'456'};},submit:async()=>{calls.push('submit');return{verified:true,receiptSyncPermitted:true};},syncRevenueCat:async()=>{calls.push('sync');}};return {calls,port};}
test('Apple client requires signed one-use claim and server verification before receipt sync; not confirmed by tap',async()=>{const f=applePort();assert.equal(await claimFlow.runAppleClaim(owner,'c',f.port,()=>2000),'awaiting_store_confirmation');assert.deepEqual(f.calls,['issue','redeem','submit','sync']);});
test('Apple owner switch after native sheet cannot submit JWS or sync another account',async()=>{const f=applePort();let n=0;f.port.isCurrentOwner=async()=>++n<3;assert.equal(await claimFlow.runAppleClaim(owner,'c',f.port,()=>2000),'account_changed');assert.deepEqual(f.calls,['issue','redeem']);});
test('Apple claim wrong owner, annual product, expired lease cannot show sheet',async()=>{for(const patch of [{owner:'x'},{productId:'Yearly_MG'},{expiresAt:'1970-01-01T00:00:00Z'},{appAccountToken:'x'}]){const f=applePort();f.port.issue=async()=>({...claimLease,...patch});assert.equal(await claimFlow.runAppleClaim(owner,'c',f.port,()=>2000),'review');assert.deepEqual(f.calls,[]);}});
const ws=load(path.join(root,'release-candidates/rewards-v1/worker-service.ts'));
test('worker paid enrollment calls only service RPC after exact verified facts; free/forged receipt never calls the database',async()=>{const calls=[];const port={rpc:async(name,args)=>{calls.push({name,args});return{data:'cycle',error:null};}};assert.equal(await ws.registerPaidMonthly(port,googlePlan,{...rc,paidAmountMinor:0},go,'UTC',current),null);assert.equal(calls.length,0);assert.equal(await ws.registerPaidMonthly(port,googlePlan,rc,go,'UTC',current),'cycle');assert.equal(calls[0].name,'rewards_worker_begin_v1');assert.equal(calls[0].args.p_kind,'paid');assert.equal(calls[0].args.p_owner,owner);});
test('Google authenticated GET normalization rejects add-ons, parser never exposes the raw token',()=>{const raw={etag:'e0',subscriptionState:'SUBSCRIPTION_STATE_ACTIVE',lineItems:[{productId:'p',expiryTime:intent.oldExpiry,offerDetails:{basePlanId:'m'},autoRenewingPlan:{autoRenewEnabled:true}}]};const x=ws.normalizeGoogleForDeferral(raw,'synthetic-token');assert.ok(x.lineageHash.match(/^[a-f0-9]{64}$/));assert.equal(JSON.stringify(x).includes('synthetic-token'),false);assert.equal(ws.normalizeGoogleForDeferral({...raw,lineItems:[raw.lineItems[0],raw.lineItems[0]]},'synthetic-token'),null);});
test('monthly deferral can represent DST shift without using a fixed 30 days',()=>{const i={...intent,oldExpiry:'2027-03-01T05:00:00Z',newExpiry:'2027-04-01T04:00:00Z'};const p=b.planGoogleDeferral(i,{...live,expiry:i.oldExpiry},Date.parse('2027-02-24T00:00:00Z'));assert.equal(p.outcome,'ready');assert.equal(p.apply.deferralContext.deferDuration,(31*86400-3600)+'s');});
test('accelerated sandbox or five-minute monthly evidence never enrolls production rewards',()=>{
 const accelerated={...rc,periodStart:'2027-01-28T12:00:00Z',periodEnd:'2027-01-28T12:05:00Z'};
 const observed={...go,expiry:accelerated.periodEnd};
 assert.equal(lc.acceptPaidMonthly(googlePlan,accelerated,observed,Date.parse(accelerated.periodStart)).ok,false);
 assert.equal(lc.acceptPaidMonthly(googlePlan,{...accelerated,environment:'SANDBOX'},observed,Date.parse(accelerated.periodStart)).ok,false);
 assert.equal(lc.acceptPaidMonthly(googlePlan,rc,{...go,testPurchase:true},current).ok,false);
});
test('calendar contract does not promise 5 misses in short cycle or accept invalid cutoff',()=>{
 const short={...sample,fullDays:27,immediateDays:26,claimCutoffAt:'2027-01-31T00:00:00Z'};
 assert.ok(c.parseRewardStatus(short,'owner','ios'));
 assert.equal(c.parseRewardStatus({...short,immediateDays:28},'owner','ios'),null);
 assert.equal(c.parseRewardStatus({...short,claimCutoffAt:'2027-02-02T00:00:00Z'},'owner','ios'),null);
});
const rolloverPlan={store:'ios',rcProductId:'Monthly_MG',storeProductId:'Monthly_MG',bundleOrPackage:'com.example'};
const rolloverReceipt={...rc,store:'ios',rcProductId:'Monthly_MG',storeOrderId:'apple-renewal',eventType:'RENEWAL'};
const rolloverApple={kind:'ios',verifiedJws:true,bundleId:'com.example',productId:'Monthly_MG',transactionId:'apple-renewal',lineageHash:lineage,appAccountToken:owner,expiry:rc.periodEnd,environment:'Production',ownershipType:'PURCHASED',priceMinor:999,currency:'USD',revoked:false,renewalVerified:true,autoRenew:true};
const retired={cycleId:'old',targetCycleId:'old',owner,productId:'Monthly_MG',lineageHash:lineage,expectedOldExpiry:rc.periodStart,expectedNewExpiry:rc.periodEnd,offerId:'free-month'};
const rolloverEvidence={verifiedTransactionHistory:true,completeTransactionHistory:true,signedRenewalVerified:true,observedAt:new Date(current).toISOString(),evidenceHash:'f'.repeat(64),owner,productId:'Monthly_MG',lineageHash:lineage,environment:'Production',offerIdentifier:null,renewalPriceMinor:999,appliedRewardInHistory:false,paidTransactionId:'apple-renewal'};
test('Apple signed scheduled discount is not a realized free transaction or a safe retarget',()=>{
 assert.equal(lc.classifyAppleRollover(retired,rolloverPlan,rolloverReceipt,rolloverApple,{...rolloverEvidence,offerIdentifier:'free-month',renewalPriceMinor:0},current),'scheduled');
 assert.equal(lc.classifyAppleRollover(retired,rolloverPlan,rolloverReceipt,rolloverApple,{...rolloverEvidence,appliedRewardInHistory:true},current),'applied');
 assert.equal(lc.classifyAppleRollover(retired,rolloverPlan,rolloverReceipt,rolloverApple,rolloverEvidence,current),'safe_to_retarget');
});
test('Apple rollover refuses partial history, stale/absent renewal terms, other offer, mismatched account or lineage',()=>{
 for(const patch of [{completeTransactionHistory:false},{verifiedTransactionHistory:false},{signedRenewalVerified:false},{observedAt:'2027-01-28T11:00:00Z'},{environment:'Sandbox'},{owner:'other'},{lineageHash:'b'.repeat(64)},{paidTransactionId:'other'},{offerIdentifier:'other'},{renewalPriceMinor:null},{renewalPriceMinor:0},{appliedRewardInHistory:undefined}]){
   assert.equal(lc.classifyAppleRollover(retired,rolloverPlan,rolloverReceipt,rolloverApple,{...rolloverEvidence,...patch},current),'review');
 }
});
test('Apple worker sends exact verified paid renewal and fresh negative evidence to atomic retarget only once per call',async()=>{
 const calls=[];const port={rpc:async(name,args)=>{calls.push({name,args});return{data:'retargeted',error:null}}};
 assert.equal(await ws.retargetAppleReward(port,retired,'next','2027-03-01T00:00:00Z',rolloverPlan,rolloverReceipt,rolloverApple,{...rolloverEvidence,offerIdentifier:'free-month',renewalPriceMinor:0},current),'scheduled');
 assert.equal(calls.length,0);
 assert.equal(await ws.retargetAppleReward(port,retired,'next','2027-03-01T00:00:00Z',rolloverPlan,rolloverReceipt,rolloverApple,rolloverEvidence,current),'retargeted');
 assert.equal(calls.length,1);assert.equal(calls[0].name,'rewards_worker_retarget_apple_v1');assert.equal(calls[0].args.p_paid_proof,rolloverReceipt.eventId);
});

const ingress=load(path.join(root,'release-candidates/rewards-v1/google-order-ingress.ts'));
const catalog=load(path.join(root,'release-candidates/rewards-v1/verified-catalog.ts'));
function ingressFixture(){
 const p=catalog.GOOGLE_MONTHLY,start=Date.parse('2027-01-01T00:00:00Z'),end=Date.parse('2027-02-01T00:00:00Z'),now=start+86400000;
 const owner='00000000-0000-0000-0000-000000000001',id='00000000-0000-0000-0000-000000000002',orderId='GPA.1234-1234-1234-12345..1',token='synthetic-private-purchase-token';
 const money={currencyCode:'USD',units:'9',nanos:990000000};
 const notice={authenticatedWebhook:true,event:{app_id:p.rcAppId,product_id:p.rcProductId,store:'PLAY_STORE',environment:'PRODUCTION',type:'RENEWAL',id,app_user_id:owner,transaction_id:orderId,purchased_at_ms:start,expiration_at_ms:end,price_in_purchased_currency:9.99,currency:'USD'}};
 const rc={object:'list',next_page:null,items:[{object:'subscription',customer_id:owner,original_customer_id:owner,product_id:p.rcCatalogProductId,store_subscription_identifier:orderId,store:'play_store',environment:'production',ownership:'purchased',pending_payment:false,gives_access:true,status:'active',auto_renewal_status:'will_renew',pending_changes:null,current_period_starts_at:start,current_period_ends_at:end}]};
 const order={orderId,state:'PROCESSED',purchaseToken:token,total:money,lineItems:[{productId:p.storeProductId,total:money,subscriptionDetails:{basePlanId:p.basePlanId,servicePeriodStartTime:new Date(start).toISOString(),servicePeriodEndTime:new Date(end).toISOString()}}],orderHistory:{processedEvent:{eventTime:new Date(start).toISOString()}}};
 const sub={kind:'androidpublisher#subscriptionPurchaseV2',subscriptionState:'SUBSCRIPTION_STATE_ACTIVE',acknowledgementState:'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',etag:'synthetic-etag',lineItems:[{productId:p.storeProductId,offerDetails:{basePlanId:p.basePlanId},expiryTime:new Date(end).toISOString(),latestSuccessfulOrderId:orderId,autoRenewingPlan:{autoRenewEnabled:true}}]};
 const requests=[],rpcs=[],responses=[rc,order,sub];
 const port={rpc:async(name,args)=>{rpcs.push({name,args});return {data:'cycle',error:null}}};
 const creds={rcReadKey:'synthetic-rc-key',playAccessToken:'synthetic-play-key',fetcher:async(url,init)=>{requests.push({url,init});const payload=responses[requests.length-1];if(payload instanceof Error)throw payload;if(typeof payload==='number')return {ok:false,status:payload};return {ok:true,json:async()=>payload}}};
 return {notice,rc,order,sub,requests,rpcs,token,responses,run:()=>ingress.enrollGoogleMonthlyOrder(port,notice,creds,'America/New_York',now)};
}
test('Google paid order joins exact current RC owner, paid Play order and current subscription, stores only token hash',async()=>{
 const f=ingressFixture();assert.equal(await f.run(),'cycle');assert.equal(f.requests.length,3);assert.equal(f.rpcs.length,1);
 assert.ok(f.requests.every(r=>r.init.method==='GET'&&r.init.redirect==='error'));
 assert.match(f.requests[0].url,/store_subscription_identifier=GPA/);
 assert.match(f.requests[1].url,/\/orders\/GPA/);
 assert.match(f.requests[2].url,/\/subscriptionsv2\/tokens\//);
 assert.equal(f.rpcs[0].name,'rewards_worker_begin_v1');
 assert.equal(f.rpcs[0].args.p_lineage,require('node:crypto').createHash('sha256').update(f.token).digest('hex'));
 assert.equal(f.rpcs[0].args.p_product,catalog.GOOGLE_MONTHLY.rcProductId);
 assert.ok(!JSON.stringify(f.rpcs).includes(f.token));assert.ok(!JSON.stringify(f.rpcs).includes('synthetic-rc-key'));
});
for(const [name,mutate] of [
 ['annual event',f=>f.notice.event.product_id='macrogoal_premium:02-yearly'],
 ['untrusted origin',f=>f.notice.authenticatedWebhook=false],
 ['sandbox',f=>f.notice.event.environment='SANDBOX'],
 ['zero-price event',f=>f.notice.event.price_in_purchased_currency=0],
 ['accelerated period',f=>f.notice.event.expiration_at_ms=f.notice.event.purchased_at_ms+300000]
])test('Google ingress rejects '+name+' before provider calls',async()=>{const f=ingressFixture();mutate(f);assert.equal(await f.run(),null);assert.equal(f.requests.length,0);assert.equal(f.rpcs.length,0);});
for(const [name,mutate] of [
 ['wrong owner',f=>f.rc.items[0].customer_id='different'],
 ['transferred original owner',f=>f.rc.items[0].original_customer_id='different'],
 ['historical order',f=>f.rc.items[0].store_subscription_identifier='older'],
 ['wrong catalog product',f=>f.rc.items[0].product_id='annual'],
 ['RC pending payment',f=>f.rc.items[0].pending_payment=true],
 ['ambiguous RC list',f=>f.rc.items.push({...f.rc.items[0]})],
 ['RC paginated result',f=>f.rc.next_page='next'],
 ['unprocessed order',f=>f.order.state='PENDING'],
 ['full refund',f=>f.order.orderHistory.refundEvent={eventTime:'later'}],
 ['partial refund',f=>f.order.orderHistory.partialRefundEvents=[{}]],
 ['cancellation',f=>f.order.orderHistory.cancellationEvent={}],
 ['wrong annual base plan',f=>f.order.lineItems[0].subscriptionDetails.basePlanId='02-yearly'],
 ['different order',f=>f.order.orderId='GPA.9876-9876-9876-98765'],
 ['missing token',f=>delete f.order.purchaseToken],
 ['zero money',f=>f.order.total={currencyCode:'USD',units:'0',nanos:0}],
 ['fractional cent',f=>f.order.total={currencyCode:'USD',units:'9',nanos:991000000}],
 ['current order mismatch',f=>f.sub.lineItems[0].latestSuccessfulOrderId='old'],
 ['current expiry mismatch',f=>f.sub.lineItems[0].expiryTime='2027-03-01T00:00:00Z'],
 ['cancelled auto renewal',f=>f.sub.lineItems[0].autoRenewingPlan.autoRenewEnabled=false],
 ['unacknowledged',f=>f.sub.acknowledgementState='ACKNOWLEDGEMENT_STATE_PENDING'],
 ['test purchase',f=>f.sub.testPurchase={}],
 ['replacement token',f=>f.sub.linkedPurchaseToken='old'],
 ['wrong current base plan',f=>f.sub.lineItems[0].offerDetails.basePlanId='02-yearly'],
 ['403',f=>f.responses[1]=403],
 ['timeout',f=>f.responses[2]=new Error('timeout')]
])test('Google ingress rejects '+name+' without registration',async()=>{const f=ingressFixture();mutate(f);assert.equal(await f.run(),null);assert.equal(f.rpcs.length,0);});

// New pilot preregistration and provenance: no real identity or provider access.
const pilot=load(path.join(root,'release-candidates/rewards-v1/pilot-preassignment.ts'));
const paidIngress=load(path.join(root,'release-candidates/rewards-v1/paid-webhook-worker.ts'));
const slot={store:'android',product:'macrogoal_premium:01-monthly'};
const stage=()=>{const calls=[];return {calls,ports:{authenticate:async()=>{calls.push('auth');return {id:owner,is_anonymous:false}},preflight:async()=>{calls.push('pre');return {decision:'eligible',version:'2'}},history:async()=>{calls.push('history');return {owner,checkedAt:1000,empty:true,complete:true}},assign:async(a,s,v,t)=>{calls.push('assign');assert.equal(a,owner);assert.deepEqual(s,slot);assert.equal(v,'2');assert.equal(t,1000);return 'treatment'},now:()=>1200}}};
test('pilot exact new owner authenticated before reads and assignment',async()=>{const f=stage();assert.deepEqual(await pilot.decidePilot('token',slot,f.ports),{owner,decision:'treatment'});assert.deepEqual(f.calls,['auth','pre','history','auth','assign']);});
test('pilot closed and control do not query provider',async()=>{for(const decision of ['closed','control']){const f=stage();f.ports.preflight=async()=>({decision,version:'0'});assert.equal((await pilot.decidePilot('token',slot,f.ports)).decision,decision);assert.deepEqual(f.calls,['auth'])}});
test('pilot assigned treatment still requires fresh history before advertising',async()=>{const f=stage();f.ports.preflight=async()=>({decision:'treatment',version:'2'});f.ports.history=async()=>null;assert.equal((await pilot.decidePilot('token',slot,f.ports)).decision,'closed')});
test('pilot owner changed before assignment denied',async()=>{const f=stage();let n=0;f.ports.authenticate=async()=>({id:++n===1?owner:'00000000-0000-0000-0000-000000000004',is_anonymous:false});assert.equal((await pilot.decidePilot('token',slot,f.ports)).decision,'closed');assert.ok(!f.calls.includes('assign'))});
test('pilot missing, stale, mismatched or incomplete history denied',async()=>{for(const h of [null,{owner:'other',checkedAt:1000,empty:true,complete:true},{owner,checkedAt:-9000,empty:true,complete:true},{owner,checkedAt:1000,empty:false,complete:true},{owner,checkedAt:1000,empty:true,complete:false}]){const f=stage();f.ports.history=async()=>h;assert.equal((await pilot.decidePilot('token',slot,f.ports)).decision,'closed');assert.ok(!f.calls.includes('assign'))}});
test('pilot forged owner, annual, raw invalid body and no bearer rejected',async()=>{const f=stage(),h=pilot.createPilotHandler(f.ports);const req=(body,auth='Bearer token')=>new Request('https://example.invalid',{method:'POST',headers:{'Content-Type':'application/json',Authorization:auth},body:JSON.stringify(body)});for(const b of [{...slot,owner},{store:'android',product:'macrogoal_premium:02-yearly'},{store:'android',product:'macrogoal_premium'},{store:'ios',product:'Yearly_MG'},'x'.repeat(300)])assert.equal((await h(req(b))).status,400);assert.equal((await h(req(slot,''))).status,401);assert.equal(f.calls.length,0)});
function historyFake(patch={}){let calls=[];const fetcher=async(url,opts)=>{calls.push({url,opts});const u=new URL(url),part=u.pathname.split('/').at(-1);const def=part===owner?{object:'customer',id:owner}:{object:'list',items:part==='aliases'?[{object:'customer.alias',id:owner}]:[],next_page:null};const response=patch[part]?.(u,def,calls)??{status:200,body:def};return {status:response.status,json:async()=>response.body}};return {calls,fetcher}}
test('history exact customer, all environments and aliases twice, no writes',async()=>{const f=historyFake();assert.deepEqual(await pilot.verifyEmptyRevenueCatHistory(owner,'fixture',f.fetcher,()=>1000),{owner,checkedAt:1000,complete:true,empty:true});assert.equal(f.calls.length,7);assert.ok(f.calls.every(x=>x.opts.method==='GET'&&x.url.startsWith('https://api.revenuecat.com/v2/projects/proj0d801cfa/customers/'+owner)));assert.equal(f.calls.filter(x=>x.url.includes('environment=production')).length,2);assert.equal(f.calls.filter(x=>x.url.includes('environment=sandbox')).length,2)});
for(const [label,patch] of [['expired annual',{subscriptions:(u,d)=>({status:200,body:{...d,items:[{id:'old',status:'expired'}]}})}],['prior non-renewing',{purchases:(u,d)=>({status:200,body:{...d,items:[{id:'old'}]}})}],['ambiguous alias',{aliases:(u,d)=>({status:200,body:{...d,items:[{object:'customer.alias',id:'$RCAnonymousID:abc'}]}})}],['paged alias',{aliases:(u,d)=>({status:200,body:{...d,next_page:'https://example.invalid'}})}],['404 customer',{[owner]:()=>({status:404,body:null})}],['denied',{subscriptions:()=>({status:403,body:null})}],['identity mismatch',{[owner]:()=>({status:200,body:{object:'customer',id:'other'}})}],['alias changed',{aliases:(u,d,calls)=>({status:200,body:{...d,items:calls.length>2?[]:d.items}})}]])test('history fails closed: '+label,async()=>{const f=historyFake(patch);assert.equal(await pilot.verifyEmptyRevenueCatHistory(owner,'key',f.fetcher,()=>1000),null)});
test('paid internal capture disabled/no annual/no unsupported event',async()=>{const calls=[];const port={rpc:async(n,a)=>{calls.push([n,a]);return {data:'captured',error:null}}};const e={id:'event',environment:'PRODUCTION',product_id:slot.product,type:'INITIAL_PURCHASE'};assert.equal(await paidIngress.captureAuthenticatedGooglePaid(port,e,false),'ignored');assert.equal(await paidIngress.captureAuthenticatedGooglePaid(port,{...e,product_id:'annual'},true),'ignored');assert.equal(await paidIngress.captureAuthenticatedGooglePaid(port,e,true),'captured');assert.deepEqual(calls,[['rewards_capture_google_paid_v2',{p_event:e}]])});
test('capture failure before legacy insert then retry and replay: exactly one durable reward item',async()=>{
 const set=new Set(),calls=[];const e={id:'event',environment:'PRODUCTION',product_id:slot.product,type:'INITIAL_PURCHASE'};let failure=true;
 const port={rpc:async(n,a)=>{calls.push(n);if(failure){failure=false;return {data:null,error:'transient'}};const k=a.p_event.id;if(set.has(k))return {data:'duplicate',error:null};set.add(k);return {data:'captured',error:null}}};
 assert.equal(await paidIngress.captureAuthenticatedGooglePaid(port,e,true),'retry');assert.equal(set.size,0);
 assert.equal(await paidIngress.captureAuthenticatedGooglePaid(port,e,true),'captured');
 assert.equal(await paidIngress.captureAuthenticatedGooglePaid(port,e,true),'duplicate');assert.equal(set.size,1);assert.equal(calls.length,3);
});
test('capture response lost after commit retry returns duplicate and keeps original item',async()=>{
 const e={id:'x',environment:'PRODUCTION',product_id:slot.product,type:'INITIAL_PURCHASE'};let stored=false;
 const port={rpc:async()=>{if(!stored){stored=true;throw Error('lost response')}return {data:'duplicate',error:null}}};
 assert.equal(await paidIngress.captureAuthenticatedGooglePaid(port,e,true),'retry');assert.equal(await paidIngress.captureAuthenticatedGooglePaid(port,e,true),'duplicate');
});
test('worker does not call provider without exact persisted claimed owner and event',async()=>{let called=0;const port={rpc:async()=>({data:{owner,event:{id:'different',app_user_id:owner},lease:'lease',timezone:'UTC'},error:null})};assert.equal(await paidIngress.processCapturedGooglePaid(port,'id',{rcReadKey:'key',playAccessToken:'tok',fetcher:async()=>{called++;throw Error('unexpected')}},1000),null);assert.equal(called,0)});
test('paid worker exact claimed event invokes 3 independent provider reads and lease-bound cycle RPC',async()=>{
 const f=ingressFixture(),calls=[];const e=f.notice.event,lease='00000000-0000-4000-8000-000000000098';
 let reads=0;const p={rpc:async(name,args)=>{calls.push({name,args});if(name==='rewards_claim_google_paid_v1')return {data:{event:e,owner:e.app_user_id,lease,timezone:'UTC'},error:null};return {data:'verified-cycle',error:null}}};
 const creds={rcReadKey:'fixture-rc',playAccessToken:'fixture-play',fetcher:async()=>({ok:true,json:async()=>f.responses[reads++]})};
 assert.equal(await paidIngress.processCapturedGooglePaid(p,e.id,creds,e.purchased_at_ms+86400000),'verified-cycle');
 assert.equal(reads,3);assert.equal(calls.length,2);assert.equal(calls[1].name,'rewards_begin_google_claimed_v1');assert.equal(calls[1].args.p_lease,lease);assert.equal(calls[1].args.p_event_id,e.id);assert.ok(!JSON.stringify(calls).includes(f.token));
});

test('paid user opt-out before worker enrollment retains paid challenge, no renewal mutation',async()=>{
 const f=ingressFixture();f.rc.items[0].auto_renewal_status='will_not_renew';f.sub.subscriptionState='SUBSCRIPTION_STATE_CANCELED';f.sub.lineItems[0].autoRenewingPlan.autoRenewEnabled=false;
 f.sub.canceledStateContext={userInitiatedCancellation:{cancelTime:new Date(f.notice.event.purchased_at_ms+1000).toISOString()}};
 assert.equal(await f.run(),'cycle');assert.equal(f.requests.length,3);assert.ok(f.requests.every(x=>x.init.method==='GET'));assert.equal(f.rpcs[0].name,'rewards_worker_begin_opted_out_v1');
 assert.equal(b.planGoogleDeferral(intent,{...live,state:'SUBSCRIPTION_STATE_CANCELED',autoRenew:false},now).outcome,'review');
});
for(const [name,modify] of [['system cancellation',f=>{f.sub.canceledStateContext={systemInitiatedCancellation:{}}}],['replacement',f=>{f.sub.canceledStateContext.replacementCancellation={}}],['not confirmed by RC',f=>{f.rc.items[0].auto_renewal_status='will_renew'}],['refund',f=>{f.order.orderHistory.refundEvent={}}],['future cancellation',f=>{f.sub.canceledStateContext.userInitiatedCancellation.cancelTime='2099-01-01T00:00:00Z'}]])test('paid opt-out excludes '+name,async()=>{
 const f=ingressFixture();f.rc.items[0].auto_renewal_status='will_not_renew';f.sub.subscriptionState='SUBSCRIPTION_STATE_CANCELED';f.sub.lineItems[0].autoRenewingPlan.autoRenewEnabled=false;f.sub.canceledStateContext={userInitiatedCancellation:{cancelTime:new Date(f.notice.event.purchased_at_ms+1000).toISOString()}};modify(f);assert.equal(await f.run(),null);assert.equal(f.rpcs.length,0);
});
test('acknowledgement lag defers enrollment without weakening receipt proof; retry after ack works',async()=>{
 const a=ingressFixture();a.sub.acknowledgementState='ACKNOWLEDGEMENT_STATE_PENDING';assert.equal(await a.run(),null);assert.equal(a.rpcs.length,0);
 const next=ingressFixture();assert.equal(await next.run(),'cycle');assert.equal(next.rpcs.length,1);
});
test('claimed opt-out event enrolls through the same lease-bound RPC, not a billing mutation',async()=>{
 const f=ingressFixture(),calls=[];const e=f.notice.event,lease='00000000-0000-4000-8000-000000000098';
 f.rc.items[0].auto_renewal_status='will_not_renew';f.sub.subscriptionState='SUBSCRIPTION_STATE_CANCELED';f.sub.lineItems[0].autoRenewingPlan.autoRenewEnabled=false;f.sub.canceledStateContext={userInitiatedCancellation:{cancelTime:new Date(e.purchased_at_ms+1000).toISOString()}};
 let reads=0;const p={rpc:async(name,args)=>{calls.push({name,args});return name==='rewards_claim_google_paid_v1'?{data:{event:e,owner:e.app_user_id,lease,timezone:'UTC'},error:null}:{data:'cycle',error:null}}};
 const creds={rcReadKey:'fixture-rc',playAccessToken:'fixture-play',fetcher:async(url,init)=>{assert.equal(init.method,'GET');return {ok:true,json:async()=>f.responses[reads++]}}};
 assert.equal(await paidIngress.processCapturedGooglePaid(p,e.id,creds,e.purchased_at_ms+86400000),'cycle');
 assert.equal(calls[1].name,'rewards_begin_google_claimed_v1');assert.equal(calls[1].args.p_renewal_opted_out,true);assert.equal(calls[1].args.p_lease,lease);
 assert.equal(reads,3);assert.equal(calls.length,2);
});
test('Android-first separate compile flags leave both platforms closed unless explicitly enabled',()=>{
 const code=fs.readFileSync(path.join(root,'features/rewards/useRewardStatus.ts'),'utf8');
 assert.match(code,/EXPO_PUBLIC_REWARDS_UI === 'true' &&/);
 assert.match(code,/Platform\.OS === 'android' \? process\.env\.EXPO_PUBLIC_REWARDS_ANDROID_UI === 'true'/);
 assert.match(code,/Platform\.OS === 'ios' \? process\.env\.EXPO_PUBLIC_REWARDS_IOS_UI === 'true'/);
});
const oauthReader=load(path.join(root,'release-candidates/rewards-v1/google-service-token.ts'));
const fixtureService=()=>{
 const {generateKeyPairSync}=require('node:crypto'),{privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 const email='macrogoal-rewards-worker@fixture-project.iam.gserviceaccount.com';
 return {email,expectedEmail:email,privateKey:privateKey.export({format:'pem',type:'pkcs8'}),publicKey};
};
test('service OAuth assertion uses exact credential, audience and limited Android Publisher scope; no client subject',async()=>{
 const k=fixtureService();let calls=0;const time=Date.parse('2027-01-01T00:00Z');
 const read=oauthReader.createGooglePlayAccessTokenReader(()=>k,async(url,init)=>{
  calls++;assert.equal(url,'https://oauth2.googleapis.com/token');assert.equal(init.method,'POST');assert.equal(init.redirect,'error');
  const p=new URLSearchParams(init.body);assert.equal(p.get('grant_type'),'urn:ietf:params:oauth:grant-type:jwt-bearer');
  const [a,b,sig]=p.get('assertion').split('.');const body=JSON.parse(Buffer.from(b,'base64url'));assert.equal(body.iss,k.email);assert.equal(body.scope,'https://www.googleapis.com/auth/androidpublisher');assert.equal(body.aud,url);assert.equal(body.exp-body.iat,300);assert.equal(body.sub,undefined);
  assert.ok(require('node:crypto').verify('RSA-SHA256',Buffer.from(a+'.'+b),k.publicKey,Buffer.from(sig,'base64url')));
  assert.ok(!String(init.body).includes('PRIVATE KEY'));return {status:200,json:async()=>({access_token:'synthetic-token',token_type:'Bearer',expires_in:3600})};
 },()=>time);
 assert.deepEqual(await Promise.all([read(),read(),read()]),['synthetic-token','synthetic-token','synthetic-token']);assert.equal(calls,1);assert.equal(await read(),'synthetic-token');assert.equal(calls,1);
});
test('OAuth wrong email, malformed key and provider rejection fail closed without exposing credentials',async()=>{
 const k=fixtureService();let calls=0;const fetcher=async()=>{calls++;return {status:403,json:async()=>({})}};
 assert.equal(await oauthReader.createGooglePlayAccessTokenReader(()=>({...k,expectedEmail:'wrong'}),fetcher)(),null);assert.equal(calls,0);
 assert.equal(await oauthReader.createGooglePlayAccessTokenReader(()=>({...k,privateKey:'invalid'}),fetcher)(),null);assert.equal(calls,0);
 assert.equal(await oauthReader.createGooglePlayAccessTokenReader(()=>k,fetcher)(),null);assert.equal(calls,1);
});
test('OAuth short-lived token expires and is not reused; invalid response never becomes authority',async()=>{
 const k=fixtureService();let t=Date.parse('2027-01-01T00:00Z'),n=0;
 const read=oauthReader.createGooglePlayAccessTokenReader(()=>k,async()=>({status:200,json:async()=>({access_token:'token-'+(++n),token_type:'Bearer',expires_in:120})}),()=>t);
 assert.equal(await read(),'token-1');t+=61000;assert.equal(await read(),'token-2');assert.equal(n,2);
 const invalid=oauthReader.createGooglePlayAccessTokenReader(()=>k,async()=>({status:200,json:async()=>({access_token:'x',token_type:'Basic',expires_in:3600})}),()=>t);assert.equal(await invalid(),null);
});
const paidRunner=load(path.join(root,'release-candidates/rewards-v1/google-paid-runner.ts'));
test('paid worker idle never requests OAuth credentials; queue bounded to 3',async()=>{
 let tokens=0;const rpc=async(n,a)=>{assert.equal(n,'rewards_due_google_paid_v1');assert.equal(a.p_limit,3);return {data:[],error:null}};
 assert.deepEqual(await paidRunner.runDueGooglePaid({rpc},{rcReadKey:'secret',readToken:async()=>{tokens++;return 'token'}}),{state:'idle',eligible:0,registered:0,pending:0});assert.equal(tokens,0);
});
test('malformed or oversized due queue and unavailable OAuth never claim events',async()=>{
 for(const rows of [['bad'],Array.from({length:4},(_,i)=>'00000000-0000-4000-8000-00000000000'+(i+1)),[owner,owner]]){
  let token=0,calls=0;const p={rpc:async()=>{calls++;return {data:rows,error:null}}};
  assert.equal((await paidRunner.runDueGooglePaid(p,{rcReadKey:'secret',readToken:async()=>{token++;return null}})).state,'unavailable');assert.equal(token,0);assert.equal(calls,1);
 }
 let calls=0;const p={rpc:async()=>{calls++;return {data:[owner],error:null}}};assert.equal((await paidRunner.runDueGooglePaid(p,{rcReadKey:'secret',readToken:async()=>null})).state,'unavailable');assert.equal(calls,1);
});
test('due paid runner binds exact single claim and only 3 provider reads; output aggregate only',async()=>{
 const f=ingressFixture(),e=f.notice.event,cycle='00000000-0000-4000-8000-000000000099',lease='00000000-0000-4000-8000-000000000098';
 let reads=0,tokens=0;const calls=[];const p={rpc:async(n,a)=>{calls.push(n);return n==='rewards_due_google_paid_v1'?{data:[e.id],error:null}:n==='rewards_claim_google_paid_v1'?{data:{event:e,owner:e.app_user_id,lease,timezone:'UTC'},error:null}:{data:cycle,error:null}}};
 const result=await paidRunner.runDueGooglePaid(p,{rcReadKey:'secret',readToken:async()=>{tokens++;return 'token'},fetcher:async(url,init)=>{assert.equal(init.method,'GET');return {ok:true,json:async()=>f.responses[reads++]}}},()=>e.purchased_at_ms+86400000);
 assert.deepEqual(result,{state:'checked',eligible:1,registered:1,pending:0});assert.equal(tokens,1);assert.equal(reads,3);assert.deepEqual(calls,['rewards_due_google_paid_v1','rewards_claim_google_paid_v1','rewards_begin_google_claimed_v1']);assert.ok(!JSON.stringify(result).includes(e.app_user_id));
});

test('uppercase RevenueCat ID survives capture, due claim, exact paid proof and duplicate delivery',async()=>{
 const f=ingressFixture(),e=f.notice.event,cycle='00000000-0000-4000-8000-000000000099',lease='00000000-0000-4000-8000-000000000098';
 e.id='ABCDEF12-AB34-4CD5-8EF6-ABCDEF123456';
 let stored=null,completed=false,reads=0,registrations=0;
 const p={rpc:async(name,args)=>{
  if(name==='rewards_capture_google_paid_v2'){
   assert.equal(args.p_event.id,e.id);
   if(stored)return {data:'duplicate',error:null};
   stored=structuredClone(args.p_event);return {data:'captured',error:null};
  }
  if(name==='rewards_due_google_paid_v1')return {data:stored&&!completed?[stored.id]:[],error:null};
  if(name==='rewards_claim_google_paid_v1'){
   assert.equal(args.p_event_id,e.id);
   return {data:{event:stored,owner:stored.app_user_id,lease,timezone:'UTC'},error:null};
  }
  assert.equal(name,'rewards_begin_google_claimed_v1');
  assert.equal(args.p_event_id,e.id);assert.equal(args.p_proof,e.id);
  assert.equal(args.p_lease,lease);assert.equal(args.p_owner,e.app_user_id);
  registrations++;completed=true;return {data:cycle,error:null};
 }};
 const creds={rcReadKey:'fixture-rc',readToken:async()=> 'fixture-play',fetcher:async()=>({ok:true,json:async()=>f.responses[reads++]})};
 const now=()=>e.purchased_at_ms+86400000;
 assert.equal(await paidIngress.captureAuthenticatedGooglePaid(p,e,true),'captured');
 assert.equal(await paidIngress.captureAuthenticatedGooglePaid(p,e,true),'duplicate');
 assert.deepEqual(await paidRunner.runDueGooglePaid(p,creds,now),{state:'checked',eligible:1,registered:1,pending:0});
 assert.equal(await paidIngress.captureAuthenticatedGooglePaid(p,e,true),'duplicate');
 assert.deepEqual(await paidRunner.runDueGooglePaid(p,creds,now),{state:'idle',eligible:0,registered:0,pending:0});
 assert.equal(reads,3);assert.equal(registrations,1);
});
test('non-hex RevenueCat event ID is rejected before provider reads',async()=>{
 const f=ingressFixture();f.notice.event.id='GBCDEF12-AB34-4CD5-8EF6-ABCDEF123456';
 assert.equal(await f.run(),null);assert.equal(f.requests.length,0);assert.equal(f.rpcs.length,0);
});

// Real candidate adapter with fake API/RPC ports: verify canonical receipt identity,
// provider order recheck and write ordering, without any real payment.
function recoveryFixture(){
 const crypto=require('node:crypto'),hash=x=>crypto.createHash('sha256').update(x).digest('hex');
 const token='synthetic_private_token',orderId='GPA.1234-1234-1234-12345..1',p=catalog.GOOGLE_MONTHLY;
 const i={...intent,productId:p.storeProductId,basePlanId:p.basePlanId,lineageHash:hash(token)};
 const calls=[],args=[],target='target',order={orderId,state:'PROCESSED',purchaseToken:token,total:{currencyCode:'USD',units:'9',nanos:990000000},lineItems:[{productId:p.storeProductId,subscriptionDetails:{basePlanId:p.basePlanId}}],orderHistory:{processedEvent:{eventTime:'fixture'}}};
 let state={state:'unreserved'},applied=false,failReadback=false,loseConfirm=false;
 const port={rpc:async(name,a)=>{
  calls.push(name);args.push({name,a});
  if(name==='rewards_worker_google_attempt_v1')return{data:state,error:null};
  if(name==='rewards_worker_reserve_google_v1'){assert.equal(a.p_order_hash,hash(orderId));state={state:'unknown'};return{data:'reserved',error:null};}
  if(name==='rewards_worker_record_google_v1'){assert.equal(a.p_order_hash,hash(orderId));state={state:'receipt',orderHash:a.p_order_hash,proofHash:a.p_ref_hash};return{data:true,error:null};}
  if(name==='rewards_worker_confirm_google_v1'){assert.equal(a.p_ref_hash,state.proofHash);state={...state,state:'confirmed'};if(loseConfirm){loseConfirm=false;throw Error('commit succeeded; response lost');}return{data:true,error:null};}
  throw Error('unexpected RPC');
 }};
 const creds={packageName:p.bundleOrPackage,token,accessToken:'fixture_secret',fetcher:async(url,init)=>{
  assert.equal(init.redirect,'error');assert.ok(init.signal);
  if(init.method==='POST'){const body=JSON.parse(init.body);calls.push(body.deferralContext.validateOnly?'dry':'apply');if(!body.deferralContext.validateOnly)applied=true;return{ok:true,json:async()=>({itemExpiryTimeDetails:[{productId:p.storeProductId,expiryTime:i.newExpiry}]})};}
  if(url.includes('/orders/')){calls.push('order');return{ok:true,json:async()=>order};}
  calls.push('subscription');if(applied&&failReadback){failReadback=false;throw Error('fixture timeout');}
  return {ok:true,json:async()=>({kind:'androidpublisher#subscriptionPurchaseV2',acknowledgementState:'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',subscriptionState:'SUBSCRIPTION_STATE_ACTIVE',etag:applied?'e1':i.expectedEtag,lineItems:[{productId:p.storeProductId,offerDetails:{basePlanId:p.basePlanId},expiryTime:applied?i.newExpiry:i.oldExpiry,autoRenewingPlan:{autoRenewEnabled:true},latestSuccessfulOrderId:orderId}]})};
 }};
 return {i,port,creds,order,calls,args,token,orderId,setReadFail:()=>{failReadback=true;},setConfirmLost:()=>{loseConfirm=true;},run:()=>ws.applyGoogleReward(port,i,target,creds,now)};
}
test('Actual service adapter preserves receipt across failed provider reread; no duplicate apply; no raw token/order or credential in RPC',async()=>{
 const f=recoveryFixture();f.setReadFail();assert.equal(await f.run(),'ambiguous');assert.equal(await f.run(),'confirmed');
 assert.equal(f.calls.filter(x=>x==='apply').length,1);assert.equal(f.calls.filter(x=>x==='dry').length,1);
 assert.ok(f.calls.indexOf('rewards_worker_record_google_v1')<f.calls.lastIndexOf('subscription'));
 assert.equal(f.calls.filter(x=>x==='order').length,2);
 for(const raw of [f.token,f.orderId,f.creds.accessToken])assert.ok(!JSON.stringify(f.args).includes(raw));
});
test('Actual service adapter does not repeat provider work after lost successful DB confirmation reply',async()=>{
 const f=recoveryFixture();f.setConfirmLost();assert.equal(await f.run(),'ambiguous');const count=f.calls.length;
 assert.equal(await f.run(),'confirmed');assert.deepEqual(f.calls.slice(count),['rewards_worker_google_attempt_v1']);
});
for(const badOrder of [{refundEvent:{}},{partialRefundEvents:[{}]},{cancellationEvent:{}}])test('Actual recovery refuses refunded or cancelled paid order '+JSON.stringify(badOrder),async()=>{
 const f=recoveryFixture();f.setReadFail();assert.equal(await f.run(),'ambiguous');Object.assign(f.order.orderHistory,badOrder);
 assert.equal(await f.run(),'ambiguous');assert.equal(f.calls.filter(x=>x==='apply').length,1);assert.ok(!f.calls.includes('rewards_worker_confirm_google_v1'));
});
test('Actual adapter rejects wrong token/base plan/package before provider or DB call',async()=>{
 const f=recoveryFixture();for(const [i,c] of [[{...f.i,basePlanId:'02-yearly'},f.creds],[f.i,{...f.creds,token:'other'}],[f.i,{...f.creds,packageName:'other'}]])assert.equal(await ws.applyGoogleReward(f.port,i,'target',c,now),'review');
 assert.deepEqual(f.calls,[]);
});

test('Disabled program short-circuits before provider calls',async()=>{const f=workerPort({attempt:async()=>({state:'closed'})});assert.equal(await gw.executeReservedGoogleReward(intent,f.port,now),'closed');assert.deepEqual(f.calls,[]);});
